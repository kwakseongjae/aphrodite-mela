// A tree or a multi-selection has one deadline and one byte budget. Each project reads
// from its own pinned directory, including when two projects have identically named assets.
use super::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

const MAX_SCAN: usize = 4096;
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
        read: 128 << 20,
        copy: 100 << 20,
    }))
}
impl Grant {
    pub(super) fn new(dir: Dir, handed_path: PathBuf, budget: Arc<Mutex<Budget>>) -> Arc<Self> {
        Arc::new(Self {
            dir,
            handed_path,
            budget,
            previews: Mutex::default(),
        })
    }
    fn label(&self) -> String {
        self.handed_path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned()
    }

    // Keep only content actually read through this grant. Reading a preview neither writes a
    // private copy nor publishes a hash. The second pass needs no fresh filesystem access.
    fn inspect(&self, name: &str, limit: u64) -> Result<crate::board::Stored, Code> {
        let (mut file, size) = self.reader(name, Kind::Media, limit)?;
        let mut bytes = Vec::with_capacity(size as usize);
        file.read_to_end(&mut bytes).map_err(io_code)?;
        if bytes.len() as u64 != size {
            return Err("changed");
        }
        if bytes.is_empty() {
            return Err("empty");
        }
        let mime = crate::board::page_asset(&bytes).ok_or("unsupported")?;
        let sha = format!("{:x}", Sha256::digest(&bytes));
        self.previews
            .lock()
            .unwrap()
            .entry(sha.clone())
            .or_insert_with(|| Arc::new(bytes));
        Ok(crate::board::Stored {
            sha,
            bytes: size,
            mime: mime.into(),
        })
    }
    fn publish(&self, base: &Path, hashes: &[String]) -> Result<(), Code> {
        let bytes: Vec<_> = {
            let previews = self.previews.lock().unwrap();
            hashes
                .iter()
                .collect::<BTreeSet<_>>()
                .into_iter()
                .map(|sha| previews.get(sha).cloned().ok_or("invalid_grant"))
                .collect::<Result<_, _>>()?
        };
        let mut receipts = vec![];
        for data in bytes {
            match crate::board::stage_page_asset(base, data.as_slice(), data.len() as u64) {
                Ok(asset) => {
                    if let Some(ticket) = asset.receipt {
                        receipts.push(ticket);
                    }
                }
                Err(code) => {
                    let _ = crate::board::finish_imports(
                        base,
                        receipts.into_iter().map(|s| (s, false)).collect(),
                    );
                    return Err(code);
                }
            }
        }
        crate::board::finish_imports(base, receipts.into_iter().map(|s| (s, true)).collect())
            .map_err(|_| "io")
    }
}

fn folder(grant: String, root: &Grant, mut names: Vec<String>, issues: Vec<Issue>) -> Folder {
    names.sort();
    names.dedup();
    let overflow = names.len().saturating_sub(MAX_NAMES);
    names.truncate(MAX_NAMES);
    Folder {
        grant,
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
    grant: String,
    children: bool,
    diagnostics: &mut usize,
) -> Result<(Folder, Vec<String>), Code> {
    let mut names = vec![];
    let mut dirs = vec![];
    let mut issues = vec![];
    for (index, entry) in root.dir.entries().map_err(io_code)?.enumerate() {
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

impl Entry {
    fn catalog(&mut self, tree: bool) -> Result<ProjectSelection, Code> {
        if let Some(cached) = self.catalogs.get(&tree) {
            return Ok(cached.clone());
        }
        let mut result = ProjectSelection::default();
        if self.directory {
            let mut diagnostics = MAX_NAMES;
            let (top, children) = scan(
                &self.root,
                self.chosen.grant.clone(),
                tree,
                &mut diagnostics,
            )?;
            result.folders.push(top);
            for name in children {
                let picked =
                    selected_in(self.root.dir.try_clone().map_err(io_code)?, name.as_ref());
                let dir = match picked {
                    Ok((dir, true)) => dir,
                    Ok(_) => {
                        result.issues.push(issue(name, "changed"));
                        continue;
                    }
                    Err(code) => {
                        result.issues.push(issue(name, code));
                        continue;
                    }
                };
                let group = Grant::new(
                    dir,
                    self.root.handed_path.join(&name),
                    self.root.budget.clone(),
                );
                let id = token()?;
                match scan(&group, id.clone(), false, &mut diagnostics) {
                    Ok((child, _)) => {
                        if !child.names.is_empty() {
                            self.groups.insert(id, group);
                        }
                        result.folders.push(child);
                    }
                    Err(code) => result.issues.push(issue(name, code)),
                }
            }
        } else {
            result.folders.push(folder(
                self.chosen.grant.clone(),
                &self.root,
                self.chosen.names.clone(),
                vec![],
            ));
        }
        self.catalogs.insert(tree, result.clone());
        Ok(result)
    }
}

impl Grants {
    fn describe(&mut self, id: &str, tree: bool, now: Instant) -> Result<ProjectSelection, Code> {
        let entry = self
            .0
            .iter_mut()
            .find(|e| e.chosen.grant == id)
            .ok_or("invalid_grant")?;
        if now >= entry.until {
            return Err("expired_grant");
        }
        entry.catalog(tree)
    }
    fn choose(
        &mut self,
        paths: &[PathBuf],
        folder_mode: Option<bool>,
        now: Instant,
    ) -> Result<ProjectSelection, Code> {
        let mut result = ProjectSelection::default();
        let budget = project_budget();
        let mut parents = BTreeMap::new();
        let mut groups = HashMap::new();
        for path in paths {
            let (dir, directory, root) = match selected_root(path, true) {
                Ok(held) => held,
                Err(code) => {
                    result.issues.push(issue(
                        path.file_name().unwrap_or_default().to_string_lossy(),
                        code,
                    ));
                    continue;
                }
            };
            if directory != folder_mode.is_some() {
                result.issues.push(issue(
                    path.file_name().unwrap_or_default().to_string_lossy(),
                    "changed",
                ));
                continue;
            }
            if let Some(tree) = folder_mode {
                let held = Grant::new(dir, root, budget.clone());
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
                match entry.catalog(tree) {
                    Ok(catalog) => {
                        self.insert(entry, now);
                        return Ok(catalog);
                    }
                    Err(code) => {
                        result.issues.push(issue(entry.root.label(), code));
                        return Ok(result);
                    }
                }
            }
            let parent = parents
                .entry(root.clone())
                .or_insert_with(|| (Grant::new(dir, root, budget.clone()), vec![]));
            parent.1.push(
                path.file_name()
                    .and_then(|n| n.to_str())
                    .ok_or("invalid_name")?
                    .to_owned(),
            );
        }
        for (_, (held, names)) in parents {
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
            .lock()
            .unwrap()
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
            .lock()
            .unwrap()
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
    state
        .grants
        .lock()
        .unwrap()
        .get(&grant, Instant::now())
        .map(|_| ())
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
    let held = state.grants.lock().unwrap().get(&grant, Instant::now())?;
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
    let held = state.grants.lock().unwrap().get(&grant, Instant::now())?;
    let base = window.path().app_data_dir().map_err(|_| "io")?;
    crate::disk::write(move || held.publish(&base, &hashes).map_err(String::from)).await
}

#[cfg(test)]
mod tests;
