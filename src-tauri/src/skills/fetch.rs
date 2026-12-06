//! Enumerate git tree modes before reading any raw bytes. No archive is extracted.
use super::*;
use sha1::{Digest, Sha1};
use std::time::{Duration, Instant};
use tauri::Url;

#[derive(Debug)]
pub(super) enum Reply {
    Redirect(String),
    Bytes(Vec<u8>),
}
pub(super) trait Network {
    fn request(&mut self, url: &Url, limit: usize, deadline: Instant) -> Result<Reply>;
}
pub(super) struct Github(reqwest::Client);
impl Github {
    pub(super) fn new() -> Result<Self> {
        Self::builder()?
            .build()
            .map(Self)
            .map_err(|_| vec![reason("network", "GitHub")])
    }
    fn builder() -> Result<reqwest::ClientBuilder> {
        // Bundled trust roots keep certificate verification offline, without a client identity.
        use ureq::rustls;
        let roots = rustls::RootCertStore {
            roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
        };
        let tls = rustls::ClientConfig::builder_with_provider(
            rustls::crypto::ring::default_provider().into(),
        )
        .with_safe_default_protocol_versions()
        .map_err(|_| vec![reason("network", "TLS")])?
        .with_root_certificates(roots)
        .with_no_client_auth();
        Ok(reqwest::Client::builder()
            .tls_backend_preconfigured(tls)
            .https_only(true)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .user_agent("Aphrodite-Skill-Book"))
    }
}
impl Network for Github {
    fn request(&mut self, url: &Url, limit: usize, deadline: Instant) -> Result<Reply> {
        // Called in the Tauri blocking worker. The async client's deadline spans DNS through body EOF.
        tauri::async_runtime::block_on(async {
            let error = || vec![reason("network", url.path())];
            let remaining = remaining(deadline)?;
            let request = self
                .0
                .get(url.clone())
                .timeout(remaining.min(Duration::from_secs(10)));
            let network_error = || {
                if Instant::now() >= deadline {
                    vec![reason("deadline", "GitHub")]
                } else {
                    error()
                }
            };
            let mut response = request.send().await.map_err(|_| network_error())?;
            match response.status().as_u16() {
                301 | 302 | 303 | 307 | 308 => {
                    return response
                        .headers()
                        .get(reqwest::header::LOCATION)
                        .and_then(|v| v.to_str().ok())
                        .map(|s| Reply::Redirect(s.into()))
                        .ok_or_else(error)
                }
                200 => {}
                _ => return Err(error()),
            }
            if response.content_length().is_some_and(|n| n > limit as u64) {
                return fail("response_limit", url.path());
            }
            let mut body = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|_| network_error())? {
                if chunk.len() > limit - body.len() {
                    return fail("response_limit", url.path());
                }
                body.extend_from_slice(&chunk);
            }
            Ok(Reply::Bytes(body))
        })
    }
}
fn pinned_url(url: &Url, commit: &str) -> bool {
    let path: Vec<_> = url.path().trim_start_matches('/').split('/').collect();
    match (url.host_str(), path.as_slice()) {
        (Some("api.github.com"), ["repos", _, _, "git", "trees", reference, ..]) => {
            reference.split(':').next() == Some(commit)
        }
        (Some("raw.githubusercontent.com"), [_, _, reference, _, ..]) => *reference == commit,
        _ => false,
    }
}
fn get(
    net: &mut impl Network,
    mut url: Url,
    limit: usize,
    commit: &str,
    deadline: Instant,
) -> Result<Vec<u8>> {
    for _ in 0..=5 {
        if url.scheme() != "https"
            || !matches!(
                url.host_str(),
                Some("api.github.com" | "raw.githubusercontent.com")
            )
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return fail("host", url.path());
        }
        if url.host_str() == Some("api.github.com")
            && url
                .path()
                .strip_prefix("/repositories/")
                .and_then(|rest| rest.split_once('/'))
                .is_some_and(|(id, _)| !id.is_empty() && id.bytes().all(|b| b.is_ascii_digit()))
        {
            return fail("renamed", url.path());
        }
        if !pinned_url(&url, commit) {
            return fail("pin", url.path());
        }
        remaining(deadline)?;
        let reply = net.request(&url, limit, deadline)?;
        remaining(deadline)?;
        match reply {
            Reply::Redirect(next) => {
                url = url
                    .join(&next)
                    .map_err(|_| vec![reason("host", "redirect")])?
            }
            Reply::Bytes(bytes) if bytes.len() <= limit => return Ok(bytes),
            _ => return fail("response_limit", url.path()),
        }
    }
    fail("network", "redirect")
}

#[derive(Deserialize)]
struct Tree {
    truncated: bool,
    tree: Vec<Node>,
}
#[derive(Deserialize)]
struct Node {
    path: String,
    mode: String,
    #[serde(rename = "type")]
    kind: String,
    size: Option<u64>,
    sha: String,
}
fn tree(
    net: &mut impl Network,
    skill: &Skill,
    folder: bool,
    deadline: Instant,
) -> Result<Vec<Node>> {
    let path = format!(
        "https://api.github.com/repos/{}/git/trees/{}",
        skill.repository, skill.commit
    );
    let mut url = Url::parse(&path).map_err(|_| vec![reason("path", &skill.repository)])?;
    if folder {
        url.set_path(&format!("{}:{}", url.path(), skill.folder));
        url.set_query(Some("recursive=1"));
    }
    let bytes = get(net, url, TOTAL_LIMIT, &skill.commit, deadline)?;
    let data: Tree =
        serde_json::from_slice(&bytes).map_err(|_| vec![reason("network", &skill.folder)])?;
    if data.truncated || (folder && data.tree.len() > COUNT_LIMIT * DEPTH) {
        return fail("skill_limit", &skill.folder);
    }
    Ok(data.tree)
}
pub(super) fn snapshot(net: &mut impl Network, s: &Skill, deadline: Instant) -> Result<Files> {
    if !s.installable {
        return Err(s.refusals.clone());
    }
    if s.pin != "verified" || !full_pin(&s.commit) {
        return fail("pin", &s.name);
    }
    if !valid_name(&s.name) {
        return fail("name", &s.name);
    }
    checked_path(&s.folder, true)?;
    let mut inventory = BTreeMap::new();
    let mut spellings = BTreeMap::new();
    let mut blob_ids = BTreeMap::new();
    let mut total = 0;
    for root in [false, true] {
        let folder_licensed = root
            && inventory.keys().any(|p: &String| {
                licence(p) && p.rsplit('/').next().unwrap_or("").starts_with("LICENSE")
            });
        for node in tree(net, s, !root, deadline)? {
            let p = node.path;
            if root {
                let wanted =
                    p.starts_with("NOTICE") || (!folder_licensed && p.starts_with("LICENSE"));
                if p.contains('/') || !wanted {
                    continue;
                }
            }
            let dir = node.mode == "040000" && node.kind == "tree";
            checked_path(&p, dir)?;
            if spellings.insert(folded(&p), p.clone()).is_some() {
                return fail("collision", &p);
            }
            if dir {
                continue;
            }
            if node.mode == "120000" {
                return fail("symlink", &p);
            }
            if node.mode != "100644" || node.kind != "blob" {
                return fail("file_type", &p);
            }
            check_type(&p)?;
            let bytes = node
                .size
                .filter(|n| *n <= FILE_LIMIT as u64)
                .ok_or_else(|| vec![reason("file_limit", &p)])? as usize;
            total += bytes;
            blob_ids.insert(p.clone(), node.sha);
            inventory.insert(p, (bytes, if root { "root" } else { "folder" }));
            if total > TOTAL_LIMIT || inventory.len() > COUNT_LIMIT {
                return fail("skill_limit", &s.name);
            }
        }
    }
    let expected: BTreeMap<_, _> = s
        .files
        .iter()
        .map(|f| (f.path.clone(), (f.bytes, f.source.as_str())))
        .collect();
    if inventory != expected {
        let p = inventory
            .keys()
            .chain(expected.keys())
            .find(|p| inventory.get(*p) != expected.get(*p))
            .unwrap();
        return fail("inventory", p);
    }
    let mut files = Files::new();
    for (path, (size, source)) in inventory {
        let mut url = Url::parse("https://raw.githubusercontent.com/").unwrap();
        let mut segments = url.path_segments_mut().unwrap();
        segments.extend(s.repository.split('/')).push(&s.commit);
        if source == "folder" {
            segments.extend(s.folder.split('/'));
        }
        segments.extend(path.split('/'));
        drop(segments);
        let bytes = get(net, url, size, &s.commit, deadline)?;
        let mut blob = Sha1::new();
        blob.update(format!("blob {}\0", bytes.len()).as_bytes());
        blob.update(&bytes);
        if bytes.len() != size || format!("{:x}", blob.finalize()) != blob_ids[&path] {
            return fail("inventory", &path);
        }
        files.insert(path, bytes);
    }
    judge(&s.name, &files)?;
    Ok(files)
}

#[cfg(test)]
mod tests;
