//! Enumerate git tree modes before reading any raw bytes. No archive is extracted.
use super::*;
use std::{io::Read, time::Duration};
use tauri::Url;

pub(super) enum Reply {
    Redirect(String),
    Bytes(Vec<u8>),
}
pub(super) trait Network {
    fn request(&mut self, url: &Url, limit: usize) -> Result<Reply>;
}
pub(super) struct Github(ureq::Agent);
impl Default for Github {
    fn default() -> Self {
        Self(
            ureq::AgentBuilder::new()
                .try_proxy_from_env(false)
                .redirects(0)
                .timeout(Duration::from_secs(10))
                .user_agent("Aphrodite-Skill-Book")
                .build(),
        )
    }
}
impl Network for Github {
    fn request(&mut self, url: &Url, limit: usize) -> Result<Reply> {
        let error = || vec![reason("network", url.path())];
        let response = self.0.get(url.as_str()).call().map_err(|_| error())?;
        match response.status() {
            301 | 302 | 303 | 307 | 308 => {
                return response
                    .header("location")
                    .map(|s| Reply::Redirect(s.into()))
                    .ok_or_else(error)
            }
            200 => {}
            _ => return Err(error()),
        }
        if response
            .header("content-length")
            .and_then(|s| s.parse::<u64>().ok())
            .is_some_and(|n| n > limit as u64)
        {
            return fail("response_limit", url.path());
        }
        let mut body = Vec::new();
        response
            .into_reader()
            .take(limit as u64 + 1)
            .read_to_end(&mut body)
            .map_err(|_| error())?;
        Ok(Reply::Bytes(body))
    }
}
fn get(net: &mut impl Network, mut url: Url, limit: usize, commit: &str) -> Result<Vec<u8>> {
    for _ in 0..=5 {
        if url.scheme() != "https"
            || !matches!(
                url.host_str(),
                Some("api.github.com" | "raw.githubusercontent.com" | "codeload.github.com")
            )
            || !url.username().is_empty()
            || url.password().is_some()
            || url.port().is_some()
        {
            return fail("host", url.path());
        }
        if !url
            .path_segments()
            .into_iter()
            .flatten()
            .any(|p| p.split(':').next() == Some(commit))
        {
            return fail("pin", url.path());
        }
        match net.request(&url, limit)? {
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
}
fn tree(net: &mut impl Network, skill: &Skill, folder: bool) -> Result<Vec<Node>> {
    let path = format!(
        "https://api.github.com/repos/{}/git/trees/{}",
        skill.repository, skill.commit
    );
    let mut url = Url::parse(&path).map_err(|_| vec![reason("path", &skill.repository)])?;
    if folder {
        url.set_path(&format!("{}:{}", url.path(), skill.folder));
        url.set_query(Some("recursive=1"));
    }
    let bytes = get(net, url, TOTAL_LIMIT, &skill.commit)?;
    let data: Tree =
        serde_json::from_slice(&bytes).map_err(|_| vec![reason("network", &skill.folder)])?;
    if data.truncated || (folder && data.tree.len() > COUNT_LIMIT * DEPTH) {
        return fail("skill_limit", &skill.folder);
    }
    Ok(data.tree)
}
pub(super) fn snapshot(net: &mut impl Network, s: &Skill) -> Result<Files> {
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
    let mut total = 0;
    for root in [false, true] {
        if root
            && inventory.keys().any(|p: &String| {
                licence(p) && p.rsplit('/').next().unwrap_or("").starts_with("LICENSE")
            })
        {
            break;
        }
        for node in tree(net, s, !root)? {
            let p = node.path;
            if root && (p.contains('/') || !(p.starts_with("LICENSE") || p.starts_with("NOTICE"))) {
                continue;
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
        let bytes = get(net, url, size, &s.commit)?;
        if bytes.len() != size {
            return fail("inventory", &path);
        }
        files.insert(path, bytes);
    }
    judge(&s.name, &files)?;
    Ok(files)
}
