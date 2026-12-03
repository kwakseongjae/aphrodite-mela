// A selection has one deadline and read allowance. Each tree project has its own copy allowance.
use super::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const MAX_SCAN: usize = 4096;
const MAX_PROJECTS: usize = 200;
const MAX_NAMES: usize = 128;

#[derive(Clone, Serialize)]
struct Issue {
    name: String,
    code: Code,
}
fn issue(name: impl Into<String>, code: Code) -> Issue {
    Issue {
        name: name.into(),
        code,
    }
}

#[derive(Clone, Serialize)]
struct Folder {
    grant: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    directory: Option<String>,
    name: String,
    names: Vec<String>,
    overflow: usize,
    issues: Vec<Issue>,
    unlisted: BTreeMap<Code, usize>,
}
#[derive(Clone, Default, Serialize)]
pub struct ProjectSelection {
    folders: Vec<Folder>,
    issues: Vec<Issue>,
}

pub(super) fn project_budget() -> Arc<Mutex<Budget>> {
    Arc::new(Mutex::new(Budget {
        read: Arc::new(Mutex::new(128 << 20)),
        copy: COPY_BYTES,
    }))
}
#[derive(Default)]
pub(super) struct Previews {
    text: HashMap<(PathBuf, u64), Vec<u8>>,
    inspected: HashMap<(PathBuf, u64), Result<String, Code>>,
    media: HashMap<String, Arc<Vec<u8>>>,
}

pub(super) struct ProjectAsset {
    bytes: Arc<Vec<u8>>,
    published: bool,
}

impl Grant {
    pub(super) fn new(
        source: GrantSource,
        handed_path: PathBuf,
        budget: Arc<Mutex<Budget>>,
    ) -> Arc<Self> {
        Arc::new(Self {
            source,
            handed_path,
            budget,
            previews: Arc::default(),
            media: Mutex::default(),
        })
    }
    fn label(&self) -> String {
        self.handed_path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    }

    // Files picks reopen their parent for this read. Tree children reopen beneath the held root.
    pub(super) fn project_dir(&self) -> Result<Arc<Dir>, Code> {
        let (root, expected) = match &self.source {
            GrantSource::Directory(dir) => return Ok(dir.clone()),
            GrantSource::Files(files) => {
                return open_root(&self.handed_path, files.parent_id).map(Arc::new)
            }
            GrantSource::Child { root, id } => (root, *id),
        };
        let name = self.handed_path.file_name().ok_or("invalid_name")?;
        let Selected::Directory(dir) = selected_in(root.try_clone().map_err(io_code)?, name)?
        else {
            return Err("changed");
        };
        use cap_std::fs::MetadataExt;
        let meta = dir.dir_metadata().map_err(io_code)?;
        if (meta.dev(), meta.ino()) != expected {
            return Err("changed");
        }
        Ok(Arc::new(dir))
    }

    fn preview_key(&self, name: &str, size: u64) -> (PathBuf, u64) {
        let path = match (self.child_name(), name.strip_prefix("../")) {
            (Some(_), Some(shared)) => PathBuf::from(shared),
            (Some(child), None) => child.join(name),
            (None, _) => PathBuf::from(name),
        };
        (path, size)
    }

    pub(super) fn preview_text(&self, name: &str, kind: Kind, limit: u64) -> Result<Vec<u8>, Code> {
        let (file, size) = self.open_kind(name, kind, MAX_TEXT_BYTES)?;
        if size > limit {
            return Err("read_limit");
        }
        let mut previews = self.previews.lock().unwrap();
        let key = self.preview_key(name, size);
        if let Some(bytes) = previews.text.get(&key) {
            return Ok(bytes.clone());
        }
        self.budget.lock().unwrap().charge_read(size)?;
        let bytes = read_text(file.take(size))?;
        if bytes.len() as u64 != size {
            return Err("changed");
        }
        previews.text.insert(key, bytes.clone());
        Ok(bytes)
    }

    fn inspect(&self, name: &str, limit: u64) -> Result<crate::board::Stored, Code> {
        let (file, size) = self.open_kind(name, Kind::Media, crate::board::MAX_MEDIA_BYTES)?;
        if size > limit {
            return Err("read_limit");
        }
        if size == 0 {
            return Err("empty");
        }
        let mut previews = self.previews.lock().unwrap();
        let key = self.preview_key(name, size);
        let sha = if let Some(result) = previews.inspected.get(&key) {
            result.clone()?
        } else {
            self.budget.lock().unwrap().charge_read(size)?;
            let mut bytes = Vec::with_capacity(size as usize);
            file.take(size).read_to_end(&mut bytes).map_err(io_code)?;
            if bytes.len() as u64 != size {
                return Err("changed");
            }
            if crate::board::page_asset(&bytes).is_none() {
                previews.inspected.insert(key, Err("unsupported"));
                return Err("unsupported");
            }
            let sha = format!("{:x}", Sha256::digest(&bytes));
            previews
                .media
                .entry(sha.clone())
                .or_insert_with(|| Arc::new(bytes));
            previews.inspected.insert(key, Ok(sha.clone()));
            sha
        };
        let bytes = previews.media[&sha].clone();
        let mime = crate::board::page_asset(&bytes).ok_or("unsupported")?;
        self.media
            .lock()
            .unwrap()
            .entry(sha.clone())
            .or_insert(ProjectAsset {
                bytes,
                published: false,
            });
        Ok(crate::board::Stored {
            sha,
            bytes: size,
            mime: mime.into(),
        })
    }

    fn publish(&self, base: &Path, hashes: &[String]) -> Result<(), Code> {
        let mut media = self.media.lock().unwrap();
        let unique: BTreeSet<_> = hashes.iter().collect();
        let mut fresh = vec![];
        let mut total = 0;
        for sha in unique {
            let asset = media.get(sha).ok_or("invalid_grant")?;
            if !asset.published {
                total += asset.bytes.len() as u64;
                fresh.push(sha);
            }
        }
        let mut budget = self.budget.lock().unwrap();
        if total > budget.copy {
            return Err("copy_limit");
        }
        for sha in fresh {
            let asset = media.get_mut(sha).unwrap();
            let size = asset.bytes.len() as u64;
            let staged = crate::board::stage_page_asset(base, asset.bytes.as_slice(), size)?;
            if let Some(ticket) = staged.receipt {
                crate::board::finish_import(base, &ticket, true).map_err(|_| "io")?;
            }
            budget.copy -= size;
            asset.published = true;
        }
        Ok(())
    }
}

fn folder(grant: String, root: &Grant, mut names: Vec<String>, issues: Vec<Issue>) -> Folder {
    names.sort();
    names.dedup();
    let overflow = names.len().saturating_sub(MAX_NAMES);
    names.truncate(MAX_NAMES);
    Folder {
        grant,
        directory: None,
        name: root.label(),
        names,
        issues,
        overflow,
        unlisted: BTreeMap::new(),
    }
}

// Count each directory independently. Bound the names sent for discovery issues across the tree.
fn scan(
    root: &Grant,
    dir: &Dir,
    grant: String,
    children: bool,
    diagnostics: &mut usize,
) -> Result<(Folder, Vec<String>), Code> {
    let mut names = vec![];
    let mut dirs = vec![];
    let mut issues = vec![];
    for (index, entry) in dir.entries().map_err(io_code)?.enumerate() {
        if index == MAX_SCAN {
            return Err("folder_limit");
        }
        let entry = entry.map_err(io_code)?;
        let native = entry.file_name();
        let Ok(name) = native.clone().into_string() else {
            issues.push(issue(native.to_string_lossy(), "invalid_name"));
            continue;
        };
        let kind = entry.file_type().map_err(io_code)?;
        let ext = Path::new(&name)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        let code = if name.starts_with('.') {
            "hidden"
        } else if kind.is_dir() && children {
            dirs.push(name);
            continue;
        } else if kind.is_dir() {
            "depth_limit"
        } else if html_name(Path::new(&name)) {
            names.push(name);
            continue;
        } else if (kind.is_file() || kind.is_symlink())
            && (matches!(ext.as_str(), "css" | "js" | "mjs" | "cjs")
                || crate::board::media_extension(&ext))
        {
            "unreferenced"
        } else if kind.is_symlink() {
            "symlink"
        } else if !kind.is_file() {
            "not_file"
        } else {
            "not_html"
        };
        issues.push(issue(name, code));
    }
    dirs.sort();
    issues.sort_by(|a, b| a.name.cmp(&b.name));
    let mut group = folder(grant, root, names, issues);
    let retained = (*diagnostics).min(group.issues.len());
    for issue in group.issues.drain(retained..) {
        *group.unlisted.entry(issue.code).or_default() += 1;
    }
    *diagnostics -= retained;
    Ok((group, dirs))
}

type ProjectGrants = HashMap<String, Arc<Grant>>;

fn discover(
    root: &Arc<Grant>,
    chosen: &Chosen,
    directory: bool,
    tree: bool,
) -> Result<(ProjectSelection, ProjectGrants), Code> {
    let mut groups = HashMap::new();
    let mut result = ProjectSelection::default();
    if directory {
        let mut diagnostics = MAX_NAMES;
        let root_dir = root.project_dir()?;
        let (top, children) = scan(
            root,
            &root_dir,
            chosen.grant.clone(),
            tree,
            &mut diagnostics,
        )?;
        result.folders.push(top);
        for name in children {
            let picked = selected_in(root_dir.try_clone().map_err(io_code)?, name.as_ref());
            let dir = match picked {
                Ok(Selected::Directory(dir)) => dir,
                Ok(_) => {
                    result.issues.push(issue(name, "changed"));
                    continue;
                }
                Err(code) => {
                    result.issues.push(issue(name, code));
                    continue;
                }
            };
            use cap_std::fs::MetadataExt;
            let meta = dir.dir_metadata().map_err(io_code)?;
            let group = Arc::new(Grant {
                source: GrantSource::Child {
                    root: root_dir.clone(),
                    id: (meta.dev(), meta.ino()),
                },
                handed_path: root.handed_path.join(&name),
                budget: Arc::new(Mutex::new(Budget {
                    read: root.budget.lock().unwrap().read.clone(),
                    copy: COPY_BYTES,
                })),
                previews: root.previews.clone(),
                media: Mutex::default(),
            });
            let id = token()?;
            match scan(&group, &dir, id.clone(), false, &mut diagnostics) {
                Ok((mut child, _)) => {
                    child.directory = Some(name);
                    if !child.names.is_empty() {
                        if groups.len() == MAX_PROJECTS {
                            return Err("project_limit");
                        }
                        groups.insert(id, group);
                    }
                    result.folders.push(child);
                }
                Err(code) => result.issues.push(issue(name, code)),
            }
        }
    } else {
        result.folders.push(folder(
            chosen.grant.clone(),
            root,
            chosen.names.clone(),
            vec![],
        ));
    }
    Ok((result, groups))
}

fn refused(label: String, code: Code) -> ProjectSelection {
    ProjectSelection {
        folders: vec![],
        issues: vec![issue(label, code)],
    }
}

impl Grants {
    fn describe(&self, id: &str, tree: bool, now: Instant) -> Result<ProjectSelection, Code> {
        let (root, chosen, directory) = {
            let entries = self.0.lock().unwrap();
            let entry = entries
                .iter()
                .find(|e| e.chosen.grant == id)
                .ok_or("invalid_grant")?;
            if now >= entry.until {
                return Err("expired_grant");
            }
            if let Some(selection) = entry.catalogs.get(&tree) {
                return Ok(selection.clone());
            }
            (entry.root.clone(), entry.chosen.clone(), entry.directory)
        };
        let (selection, groups) = discover(&root, &chosen, directory, tree)
            .unwrap_or_else(|code| (refused(root.label(), code), HashMap::new()));
        let mut entries = self.0.lock().unwrap();
        let entry = entries
            .iter_mut()
            .find(|e| e.chosen.grant == id)
            .ok_or("invalid_grant")?;
        if Instant::now().max(now) >= entry.until {
            return Err("expired_grant");
        }
        if let Some(cached) = entry.catalogs.get(&tree) {
            return Ok(cached.clone());
        }
        entry.groups.extend(groups);
        entry.catalogs.insert(tree, selection.clone());
        Ok(selection)
    }
    fn choose(
        &self,
        paths: &[PathBuf],
        folder_mode: Option<bool>,
        now: Instant,
    ) -> Result<ProjectSelection, Code> {
        let mut result = ProjectSelection::default();
        let budget = project_budget();
        let mut parents = BTreeMap::new();
        let mut groups = HashMap::new();
        for path in paths {
            let (selected, root) = match selected_root(path, true) {
                Ok(held) => held,
                Err(code) => {
                    result.issues.push(issue(
                        path.file_name().unwrap_or_default().to_string_lossy(),
                        code,
                    ));
                    continue;
                }
            };
            let (parent, id) = match (folder_mode, selected) {
                (Some(tree), Selected::Directory(dir)) => {
                    let held =
                        Grant::new(GrantSource::Directory(Arc::new(dir)), root, budget.clone());
                    let mut entry = Entry {
                        chosen: Chosen {
                            grant: token()?,
                            names: vec![],
                            overflow: 0,
                        },
                        directory: true,
                        root: held,
                        until: now + LIFETIME,
                        waiting: false,
                        groups: HashMap::new(),
                        catalogs: HashMap::new(),
                    };
                    // A folder pick yields exactly one native path. Catalog it before installing the grant.
                    match discover(&entry.root, &entry.chosen, true, tree) {
                        Ok((catalog, groups)) => {
                            if Instant::now() >= entry.until {
                                return Err("expired_grant");
                            }
                            entry.groups = groups;
                            entry.catalogs.insert(tree, catalog.clone());
                            self.insert(entry, now);
                            return Ok(catalog);
                        }
                        Err(code) => {
                            result.issues.push(issue(entry.root.label(), code));
                            return Ok(result);
                        }
                    }
                }
                (None, Selected::Document { parent, id }) => (parent, id),
                _ => {
                    result.issues.push(issue(
                        path.file_name().unwrap_or_default().to_string_lossy(),
                        "changed",
                    ));
                    continue;
                }
            };
            if parents.len() == MAX_PROJECTS && !parents.contains_key(&root) {
                return Ok(refused(String::new(), "project_limit"));
            }
            use cap_std::fs::MetadataExt;
            let meta = parent.dir_metadata().map_err(io_code)?;
            let parent_id = (meta.dev(), meta.ino());
            let name = path.file_name().ok_or("invalid_name")?;
            let files = parents.entry(root).or_insert_with(|| PickedFiles {
                parent_id,
                documents: BTreeMap::new(),
            });
            if files.parent_id != parent_id {
                result.issues.push(issue(name.to_string_lossy(), "changed"));
                continue;
            }
            files.documents.entry(name.into()).or_insert(id);
        }
        for (path, files) in parents {
            let names = files
                .documents
                .keys()
                .map(|name| name.to_str().map(str::to_owned).ok_or("invalid_name"))
                .collect::<Result<_, _>>()?;
            let held = Grant::new(GrantSource::Files(files), path, budget.clone());
            let id = token()?;
            result
                .folders
                .push(folder(id.clone(), &held, names, vec![]));
            groups.insert(id, held);
        }
        if let Some(root) = groups.values().next().cloned() {
            self.insert(
                Entry {
                    chosen: Chosen {
                        grant: token()?,
                        names: vec![],
                        overflow: 0,
                    },
                    root,
                    until: now + LIFETIME,
                    waiting: false,
                    directory: false,
                    groups,
                    catalogs: HashMap::new(),
                },
                now,
            );
        }
        Ok(result)
    }
}

#[tauri::command]
pub async fn html_project_pick(
    window: WebviewWindow,
    state: tauri::State<'_, ImportState>,
    shell: String,
    folder: bool,
    tree: bool,
) -> Result<Option<ProjectSelection>, Code> {
    state.shell(&window, &shell)?;
    let dialog = window.app_handle().dialog().file().set_parent(&window);
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let paths = if folder {
            dialog.blocking_pick_folder().map(|p| vec![p])
        } else {
            dialog.blocking_pick_files()
        };
        let Some(paths) = paths else {
            return Ok(None);
        };
        let paths: Vec<_> = paths
            .into_iter()
            .map(|p| p.into_path().map_err(|_| "outside"))
            .collect::<Result<_, _>>()?;
        app.state::<ImportState>()
            .grants
            .choose(&paths, folder.then_some(tree), Instant::now())
            .map(Some)
    })
    .await
    .map_err(|_| "io")?
}

#[tauri::command]
pub async fn html_project_describe(
    window: WebviewWindow,
    state: tauri::State<'_, ImportState>,
    shell: String,
    grant: String,
    tree: bool,
) -> Result<ProjectSelection, Code> {
    state.shell(&window, &shell)?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<ImportState>()
            .grants
            .describe(&grant, tree, Instant::now())
    })
    .await
    .map_err(|_| "io")?
}

#[tauri::command]
pub fn html_project_check(
    window: WebviewWindow,
    state: tauri::State<'_, ImportState>,
    shell: String,
    grant: String,
) -> Result<(), Code> {
    state.shell(&window, &shell)?;
    state.grants.get(&grant, Instant::now()).map(|_| ())
}

#[tauri::command]
pub async fn html_project_inspect(
    window: WebviewWindow,
    state: tauri::State<'_, ImportState>,
    shell: String,
    grant: String,
    name: String,
    limit: u64,
) -> Result<crate::board::Stored, Code> {
    state.shell(&window, &shell)?;
    let held = state.grants.get(&grant, Instant::now())?;
    tauri::async_runtime::spawn_blocking(move || held.inspect(&name, limit))
        .await
        .map_err(|_| "io")?
}

#[tauri::command]
pub async fn html_project_publish(
    window: WebviewWindow,
    state: tauri::State<'_, ImportState>,
    shell: String,
    grant: String,
    hashes: Vec<String>,
) -> Result<(), String> {
    state.shell(&window, &shell)?;
    let held = state.grants.get(&grant, Instant::now())?;
    let base = window.path().app_data_dir().map_err(|_| "io")?;
    crate::disk::write(move || held.publish(&base, &hashes).map_err(String::from)).await
}

#[cfg(test)]
mod tests;
