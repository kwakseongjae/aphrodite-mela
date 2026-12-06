use super::{dir as d, *};
use fs2::FileExt;
use rustix::fs::FileType;
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeSet,
    fs::File,
    os::unix::fs::MetadataExt,
    path::Path,
    time::{Duration, Instant, SystemTime},
};
use xattr::FileExt as Xattr;

const INDEX_MARKER: &str = "user.studio.aphrodite.skill-index";
const STAGE_MARKER: &str = "user.studio.aphrodite.skill-stage";
const STAGE_PARENT: &str = "user.studio.aphrodite.skill-stage-parent";
const STAGED_COPY: &str = "copy";
const INDEX: &str = ".aphrodite-skills.json";
// Moves with the published directory. Copying it to a different inode does not transfer ownership.
const RECEIPT: &str = "user.studio.aphrodite.skill-receipt";
type Digests = BTreeMap<String, String>;
pub type Edits = BTreeMap<String, Option<String>>;

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Record {
    name: String,
    repository: String,
    folder: String,
    commit: String,
    installed_at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    device: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    copy_id: Option<String>,
    inode: u64,
    files: Digests,
    licence: Licence,
    kind: String,
    description: String,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}
#[derive(Default, Deserialize, Serialize)]
struct Index {
    skills: BTreeMap<String, Record>,
    #[serde(flatten)]
    extra: BTreeMap<String, serde_json::Value>,
}
#[derive(Debug, Serialize)]
struct Recovery {
    #[serde(skip)]
    reasons: Vec<Reason>,
    folder: String,
    original: Option<String>,
    restored: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    #[serde(skip_serializing_if = "Option::is_none")]
    recovery: Option<Recovery>,
    pub copy_id: Option<String>,
    pub name: String,
    pub state: &'static str,
    pub edits: Edits,
    pub integrity: Option<&'static str>,
    pub reasons: Vec<Reason>,
    pub description: Option<String>,
    pub kind: Option<String>,
    pub licence: Option<serde_json::Value>,
    pub bytes: usize,
    pub commit: Option<String>,
    pub installed_at: Option<u64>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    pub code: &'static str,
    pub index_saved: bool,
}
#[derive(Debug, Serialize)]
pub struct Read {
    pub text: String,
    pub licence: Option<serde_json::Value>,
}

fn is_code(err: &[Reason], code: &str) -> bool {
    err.first().is_some_and(|r| r.code == code)
}
fn write_receipt(dir: &File, record: &Record) -> Result<()> {
    let bytes = serde_json::to_vec(record).map_err(|_| vec![reason("io", RECEIPT)])?;
    dir.set_xattr(RECEIPT, &bytes).map_err(d::io(RECEIPT))?;
    d::sync(dir)
}

fn bound_receipt(root: &File, dir: &File, name: &str) -> Result<Option<Record>> {
    let Some(bytes) = dir.get_xattr(RECEIPT).map_err(d::io(name))? else {
        return Ok(None);
    };
    let Some(mut r) = serde_json::from_slice::<Record>(&bytes)
        .ok()
        .filter(|r| valid_name(&r.name))
    else {
        return Ok(None);
    };
    let id = d::copy_id(dir, name)?;
    if let Some(saved) = &r.copy_id {
        if saved != &id {
            return Ok(None);
        }
    } else {
        let meta = dir.metadata().map_err(d::io(name))?;
        if r.inode != meta.ino() || r.device.is_none() {
            return Ok(None);
        }
        if r.device != Some(meta.dev() as u64) {
            // An old receipt lacks both UUID and birth time. Corroborate it
            // against the old index and the time window of the original install.
            let previous = d::read(root, INDEX, 8 * 1024 * 1024)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Index>(&bytes).ok())
                .and_then(|mut index| index.skills.remove(&r.name));
            let created = meta
                .created()
                .map_err(d::io(name))?
                .duration_since(SystemTime::UNIX_EPOCH)
                .map_err(|_| vec![reason("io", name)])?
                .as_secs();
            if !previous.is_some_and(|mut old| {
                old.extra.clone_from(&r.extra);
                old == r
            }) || !r
                .installed_at
                .checked_sub(created)
                .is_some_and(|s| s <= INSTALL_TIMEOUT.as_secs())
            {
                return Ok(None);
            }
        }
        r.copy_id = Some(id);
        r.device = None;
        write_receipt(dir, &r)?;
    }
    // Receipts from the first catalogue predate source paths and README statements.
    if r.licence.evidence.is_none() {
        if let Some(skill) = CATALOGUE.skills.iter().find(|s| {
            s.name == r.name
                && s.repository == r.repository
                && s.folder == r.folder
                && s.commit == r.commit
                && s.licence.spdx == r.licence.spdx
                && s.licence.file == r.licence.file
                && s.licence.location == r.licence.location
        }) {
            r.licence = skill.licence.clone();
        }
    }
    Ok(Some(r))
}
fn receipt(root: &File, dir: &File, name: &str) -> Result<Option<Record>> {
    Ok(bound_receipt(root, dir, name)?.filter(|r| r.name == name))
}
fn locked(home: &Path, create: bool) -> Result<File> {
    let root = d::root(home, create)?;
    FileExt::lock_exclusive(&root).map_err(d::io("skills"))?;
    Ok(root)
}
fn install_lock(home: &Path, create: bool, deadline: Instant) -> Result<File> {
    let root = d::root(home, create)?;
    loop {
        let budget = remaining(deadline)?;
        match FileExt::try_lock_exclusive(&root) {
            Ok(()) => return Ok(root),
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                std::thread::sleep(budget.min(Duration::from_millis(10)));
            }
            Err(e) => return Err(d::io("skills")(e)),
        }
    }
}
fn check_name(name: &str) -> Result<()> {
    if valid_name(name) {
        Ok(())
    } else {
        fail("name", name)
    }
}
fn exists(root: &File, name: &str) -> Result<bool> {
    match d::kind(root, name) {
        Ok(_) => Ok(true),
        Err(e) if is_code(&e, "missing") => Ok(false),
        Err(e) => Err(e),
    }
}
fn case_twin(root: &File, name: &str) -> Result<Option<String>> {
    Ok(d::names(root, usize::MAX)?
        .into_iter()
        .find(|other| other != name && folded(other) == name))
}
fn occupied(root: &File, name: &str) -> Result<bool> {
    if exists(root, name)? {
        return Ok(true);
    }
    match case_twin(root, name)? {
        Some(other) => exists(root, &other),
        None => Ok(false),
    }
}
fn temp(prefix: &str) -> String {
    format!(".{prefix}-{}", uuid::Uuid::new_v4())
}
fn save(root: &File, index: &Index) -> Result<()> {
    let bytes = serde_json::to_vec(index).map_err(|_| vec![reason("io", INDEX)])?;
    let tmp = temp("index");
    let file = d::write(root, &tmp, &bytes)?;
    let id = d::copy_id(&file, &tmp)?;
    let result = (|| {
        file.set_xattr(INDEX_MARKER, id.as_bytes())
            .map_err(d::io(&tmp))?;
        d::sync(&file)?;
        d::rename(root, &tmp, INDEX, false)?;
        d::sync(root)
    })();
    if result.is_err() {
        let _ = d::unlink_same(root, &tmp, false, &id);
    }
    result
}
fn index(root: &File) -> Result<Index> {
    let previous = match d::read(root, INDEX, 8 * 1024 * 1024) {
        Ok(b) => serde_json::from_slice::<Index>(&b).ok(),
        Err(e) if is_code(&e, "missing") || is_code(&e, "file_limit") => None,
        Err(e) => return Err(e),
    };
    // A crash can leave a healthy but stale index on either side of publication or removal.
    let mut entries = BTreeMap::new();
    for name in d::names(root, usize::MAX)?
        .into_iter()
        .filter(|n| valid_name(n))
    {
        if let Ok(dir) = d::open(root, &name, true) {
            if let Some(mut r) = receipt(root, &dir, &name)? {
                if let Some(old) = previous.as_ref().and_then(|i| i.skills.get(&name)) {
                    if old.copy_id == r.copy_id
                        || (old.copy_id.is_none()
                            && old.inode == r.inode
                            && old.installed_at == r.installed_at)
                    {
                        r.extra = old.extra.clone();
                    }
                }
                entries.insert(name, r);
            }
        }
    }
    let damaged = previous.is_none() && exists(root, INDEX)?;
    let mut index = previous.unwrap_or_default();
    if damaged || index.skills != entries {
        index.skills = entries;
        save(root, &index)?;
    }
    Ok(index)
}

#[derive(Default)]
struct Snapshot {
    files: Files,
    dirs: BTreeSet<String>,
    bytes: usize,
    entries: usize,
    reasons: Vec<Reason>,
}
impl Snapshot {
    fn inspect(dir: &File) -> Result<Self> {
        let mut snapshot = Self::default();
        snapshot.walk(dir, "")?;
        Ok(snapshot)
    }
    fn scan(dir: &File) -> Result<Self> {
        let snapshot = Self::inspect(dir)?;
        if snapshot.reasons.is_empty() {
            Ok(snapshot)
        } else {
            Err(snapshot.reasons)
        }
    }
    fn walk(&mut self, dir: &File, prefix: &str) -> Result<()> {
        for name in d::names(dir, COUNT_LIMIT * DEPTH)? {
            let path = format!("{prefix}{name}");
            self.entries += 1;
            if self.entries > COUNT_LIMIT * DEPTH {
                return fail("skill_limit", &path);
            }
            if let Err(mut errors) = self.entry(dir, &name, &path) {
                if is_code(&errors, "skill_limit") {
                    return Err(errors);
                }
                for r in &mut errors {
                    if r.file == name {
                        r.file = path.clone();
                    }
                }
                self.reasons.extend(errors);
            }
        }
        Ok(())
    }
    fn entry(&mut self, dir: &File, name: &str, path: &str) -> Result<()> {
        let directory = d::kind(dir, name)? == FileType::Directory;
        checked_path(path, directory)?;
        if directory {
            self.dirs.insert(path.into());
            return self.walk(&d::open(dir, name, true)?, &format!("{path}/"));
        }
        if self.entries - self.dirs.len() > COUNT_LIMIT {
            return fail("skill_limit", path);
        }
        check_type(path)?;
        let remaining = TOTAL_LIMIT - self.bytes;
        let bytes = d::read(dir, name, FILE_LIMIT.min(remaining)).map_err(|e| {
            if remaining < FILE_LIMIT && is_code(&e, "file_limit") {
                vec![reason("skill_limit", path)]
            } else {
                e
            }
        })?;
        self.bytes += bytes.len();
        self.files.insert(path.into(), bytes);
        Ok(())
    }
}
fn digests(files: &Files) -> Digests {
    files
        .iter()
        .map(|(p, b)| (p.clone(), format!("{:x}", Sha256::digest(b))))
        .collect()
}
fn changes(original: &Digests, now: &Digests) -> Edits {
    original
        .keys()
        .chain(now.keys())
        .filter(|k| original.get(*k) != now.get(*k))
        .map(|k| (k.clone(), now.get(k).cloned()))
        .collect()
}
fn status_row(name: &str, record: Option<&Record>) -> Status {
    Status {
        recovery: None,
        copy_id: None,
        name: name.to_owned(),
        state: if record.is_some() {
            "installed"
        } else {
            "personal"
        },
        edits: Edits::new(),
        integrity: record.map(|_| "unreadable"),
        reasons: vec![],
        bytes: 0,
        description: record.map(|r| r.description.clone()),
        kind: record.map(|r| r.kind.clone()),
        licence: record.map(|r| serde_json::json!(r.licence)),
        commit: record.map(|r| r.commit.clone()),
        installed_at: record.map(|r| r.installed_at),
    }
}
fn describe(root: &File, name: String, record: Option<&Record>, selected: bool) -> Option<Status> {
    let mut row = status_row(&name, record);
    let mut scan = || -> Result<bool> {
        let dir = d::open(root, &name, true)?;
        if !selected && record.is_none() && !exists(&dir, "SKILL.md")? {
            return Ok(false);
        }
        row.copy_id = Some(d::copy_id(&dir, &name)?);
        let snapshot = Snapshot::inspect(&dir)?;
        row.bytes = snapshot.bytes;
        if let Some(r) = record {
            row.edits = changes(&r.files, &digests(&snapshot.files));
            row.integrity = Some(if !snapshot.reasons.is_empty() {
                "unreadable"
            } else if row.edits.is_empty() {
                "intact"
            } else {
                "edited"
            });
        }
        if !snapshot.reasons.is_empty() {
            return Err(snapshot.reasons);
        }
        let header = judge(&name, &snapshot.files)?;
        if record.is_none() {
            row.description = header.description;
            row.licence = header.licence.map(Into::into);
        }
        Ok(true)
    };
    match scan() {
        Ok(false) => None,
        Err(e) => {
            row.reasons = e;
            Some(row)
        }
        _ => Some(row),
    }
}
// Inspect the whole tree before the first unlink. A depth, type, ownership or
// entry-limit failure must leave the person's recovery folder intact.
#[derive(Default)]
struct StagePaths {
    files: BTreeSet<String>,
    dirs: BTreeSet<String>,
}
impl StagePaths {
    fn inspect(
        &mut self,
        dir: &File,
        prefix: &str,
        depth: usize,
        expected: &Digests,
    ) -> Result<()> {
        let limit = COUNT_LIMIT * DEPTH;
        for name in d::names(dir, limit)? {
            let path = format!("{prefix}{name}");
            if self.files.len() + self.dirs.len() >= limit {
                return fail("skill_limit", &path);
            }
            match d::kind(dir, &name) {
                Ok(FileType::Directory) => {
                    if depth >= DEPTH {
                        return fail("skill_limit", &path);
                    }
                    if expected.contains_key(&path) {
                        return fail("file_type", &path);
                    }
                    self.dirs.insert(path.clone());
                    self.inspect(
                        &d::open(dir, &name, true)?,
                        &format!("{path}/"),
                        depth + 1,
                        expected,
                    )?;
                }
                Ok(FileType::RegularFile) => {
                    self.files.insert(path);
                }
                Ok(_) => return fail("file_type", &path),
                Err(e) => return Err(e),
            }
        }
        Ok(())
    }
    fn verify(&self, dir: &File, expected: &Digests, mismatch: &str) -> Result<()> {
        if let Some(path) = self.dirs.difference(&directories(expected.keys())).next() {
            return fail("untracked", path);
        }
        for path in &self.files {
            verified_stage_file(dir, path, expected, mismatch)?;
        }
        Ok(())
    }
    fn discard(&self, dir: &File, expected: &Digests, mismatch: &str) -> Result<()> {
        // Check again at each unlink in case a file changed during preflight.
        for path in &self.files {
            let (parent, id) = verified_stage_file(dir, path, expected, mismatch)?;
            d::unlink_same(&parent, path.rsplit('/').next().unwrap(), false, &id)?;
        }
        for path in self.dirs.iter().rev() {
            let parent = d::parent(dir, path, false)?;
            d::unlink(&parent, path.rsplit('/').next().unwrap(), true)?;
        }
        Ok(())
    }
}
fn verified_stage_file(
    dir: &File,
    path: &str,
    expected: &Digests,
    mismatch: &str,
) -> Result<(File, String)> {
    let hash = expected
        .get(path)
        .ok_or_else(|| vec![reason("untracked", path)])?;
    let parent = d::parent(dir, path, false)?;
    let file = d::open(&parent, path.rsplit('/').next().unwrap(), false)?;
    let bytes = d::read_file(&file, path, FILE_LIMIT)?;
    if format!("{:x}", Sha256::digest(bytes)) != *hash {
        return fail(mismatch, path);
    }
    Ok((parent, d::copy_id(&file, path)?))
}
fn recover_stage(root: &File, folder: &str, resume_publication: bool) -> Result<()> {
    let install = folder.starts_with(".install-");
    let file = d::open(root, folder, install)?;
    let id = d::copy_id(&file, folder)?;
    if install {
        let identity = file
            .get_xattr(STAGE_PARENT)
            .map_err(d::io(folder))?
            .and_then(|bytes| serde_json::from_slice::<StageIdentity>(&bytes).ok())
            .filter(|identity| identity.container == id)
            .ok_or_else(|| vec![reason("stage_unverified", folder)])?;
        let names = d::names(&file, COUNT_LIMIT * DEPTH)?;
        if let Some(extra) = names.iter().find(|name| name.as_str() != STAGED_COPY) {
            return fail("untracked", extra);
        }
        if !names.is_empty() {
            let copy = d::open(&file, STAGED_COPY, true)?;
            if d::copy_id(&copy, STAGED_COPY)? != identity.copy {
                return fail("stage_unverified", folder);
            }
            let receipt = bound_receipt(root, &copy, folder)?
                .ok_or_else(|| vec![reason("stage_unverified", folder)])?;
            let marked = match copy.get_xattr(STAGE_MARKER).map_err(d::io(folder))? {
                Some(id) if id == identity.copy.as_bytes() => true,
                None if resume_publication => false,
                _ => return fail("stage_unverified", folder),
            };
            let mut paths = StagePaths::default();
            paths.inspect(&copy, "", 0, &receipt.files)?;
            if marked {
                paths.verify(&copy, &receipt.files, "stage_incomplete")?;
                paths.discard(&copy, &receipt.files, "stage_incomplete")?;
                d::unlink_same(&file, STAGED_COPY, true, &identity.copy)?;
            } else {
                paths.verify(&copy, &receipt.files, "edited")?;
                // The installer relinquished deletion authority. Only finish
                // the exclusive publication of a complete, matching copy.
                if paths.files.len() != receipt.files.len() {
                    return fail("edited", folder);
                }
                if occupied(root, &receipt.name)? {
                    return fail("exists", &receipt.name);
                }
                d::rename_exclusive(&file, STAGED_COPY, root, &receipt.name)?;
                d::sync(root)?;
            }
        }
    } else if file
        .get_xattr(INDEX_MARKER)
        .map_err(d::io(folder))?
        .as_deref()
        != Some(id.as_bytes())
    {
        return fail("stage_unverified", folder);
    }
    d::unlink_same(root, folder, install, &id)
}
fn sweep(root: &File) -> Result<Vec<Recovery>> {
    let mut reports = Vec::new();
    for folder in d::names(root, usize::MAX)? {
        if folder.starts_with(".install-") || folder.starts_with(".index-") {
            if let Err(reasons) = recover_stage(root, &folder, true) {
                reports.push(Recovery {
                    folder,
                    original: None,
                    restored: false,
                    reasons,
                });
            }
        } else if folder.starts_with(".remove-") {
            // The receipt travels with the renamed directory. A forged index or copied
            // receipt must never designate a destination for an automatic restore.
            let original = d::open(root, &folder, true)
                .and_then(|dir| bound_receipt(root, &dir, &folder))
                .ok()
                .flatten()
                .map(|r| r.name);
            let restored = original.as_ref().is_some_and(|name| {
                matches!(occupied(root, name), Ok(false))
                    && d::rename(root, &folder, name, true).is_ok()
            });
            let reasons = if restored {
                d::sync(root).err().unwrap_or_default()
            } else {
                vec![reason("remove_pending", &folder)]
            };
            reports.push(Recovery {
                reasons,
                folder,
                original,
                restored,
            });
        }
    }
    Ok(reports)
}
#[cfg(test)]
pub(super) fn status(home: &Path) -> Result<Vec<Status>> {
    board_status(home, &[])
}
pub(super) fn board_status(home: &Path, selected: &[String]) -> Result<Vec<Status>> {
    let root = match locked(home, false) {
        Ok(r) => r,
        Err(e) if is_code(&e, "missing") => return Ok(vec![]),
        Err(e) => return Err(e),
    };
    let reports = sweep(&root)?;
    let idx = index(&root)?;
    let mut rows = vec![];
    for name in d::names(&root, usize::MAX)?
        .into_iter()
        .filter(|n| valid_name(&folded(n)))
    {
        let chosen = selected.contains(&name);
        if !chosen && matches!(d::kind(&root, &name), Ok(FileType::RegularFile)) {
            continue;
        }
        if !valid_name(&name) {
            let mut row = status_row(&name, None);
            row.reasons.push(reason("name", &name));
            rows.push(row);
            continue;
        }
        let r = idx.skills.get(&name);
        if let Some(row) = describe(&root, name, r, chosen) {
            rows.push(row);
        }
    }
    for mut report in reports {
        if report.restored {
            if let Some(row) = rows
                .iter_mut()
                .find(|r| Some(&r.name) == report.original.as_ref())
            {
                row.reasons.append(&mut report.reasons);
                row.recovery = Some(report);
                continue;
            }
        }
        let mut row = status_row(&report.folder, None);
        row.state = "recovery";
        row.reasons = std::mem::take(&mut report.reasons);
        row.recovery = Some(report);
        rows.push(row);
    }
    Ok(rows)
}
pub(super) fn read(
    home: &Path,
    name: &str,
    file: &str,
    expected_copy_id: Option<&str>,
) -> Result<Read> {
    check_name(name)?;
    checked_path(file, false)?;
    if !file.ends_with(".md") {
        return fail("file_type", file);
    }
    let root = locked(home, false).map_err(|e| {
        if is_code(&e, "missing") {
            vec![reason("missing", name)]
        } else {
            e
        }
    })?;
    // On case-insensitive volumes openat accepts an alias. Only serve the listed spelling.
    if !d::names(&root, usize::MAX)?
        .iter()
        .any(|listed| listed == name)
    {
        return fail("missing", name);
    }
    let dir = d::open(&root, name, true)?;
    if let Some(expected) = expected_copy_id {
        if d::copy_id(&dir, name)? != expected {
            return fail("replaced", name);
        }
    }
    let mut snap = Snapshot::scan(&dir)?;
    let header = judge(name, &snap.files)?;
    let licence = receipt(&root, &dir, name)?
        .map(|r| serde_json::json!(r.licence))
        .or_else(|| header.licence.map(Into::into));
    let bytes = snap
        .files
        .remove(file)
        .ok_or_else(|| vec![reason("missing", file)])?;
    Ok(Read {
        text: String::from_utf8(bytes).map_err(|_| vec![reason("text", file)])?,
        licence,
    })
}
fn directories<'a>(paths: impl Iterator<Item = &'a String>) -> BTreeSet<String> {
    paths
        .flat_map(|p| p.match_indices('/').map(move |(i, _)| p[..i].to_owned()))
        .collect()
}
// Remove only the enumerated paths. A new file makes rmdir fail and stays on disk.
fn clear_tree(dir: &File, paths: &BTreeSet<String>, dirs: &BTreeSet<String>) -> Result<()> {
    for (name, directory) in paths
        .iter()
        .map(|p| (p, false))
        .chain(dirs.iter().rev().map(|p| (p, true)))
    {
        let parent = d::parent(dir, name, false)?;
        d::unlink(&parent, name.rsplit('/').next().unwrap(), directory)?;
    }
    Ok(())
}
// The parent proof identifies this transaction across a crash. Only the
// separate mark on the child grants permission to discard its receipt files.
#[derive(Serialize, Deserialize)]
struct StageIdentity {
    container: String,
    copy: String,
}
#[cfg(test)]
type StageSetupHook = Box<dyn FnMut(&File, &File, &str) -> Option<Result<()>>>;

#[cfg(test)]
thread_local! {
    static STAGE_SETUP_HOOK: std::cell::RefCell<Option<StageSetupHook>> =
        std::cell::RefCell::new(None);
}

#[cfg(test)]
pub(super) fn with_stage_setup_hook<T>(
    hook: impl FnMut(&File, &File, &str) -> Option<Result<()>> + 'static,
    run: impl FnOnce() -> T,
) -> T {
    struct Guard;
    impl Drop for Guard {
        fn drop(&mut self) {
            STAGE_SETUP_HOOK.with(|h| *h.borrow_mut() = None);
        }
    }
    STAGE_SETUP_HOOK.with(|h| *h.borrow_mut() = Some(Box::new(hook)));
    let _guard = Guard;
    run()
}

pub(super) struct InstallStage {
    container: File,
    identity: StageIdentity,
    record: Record,
}
impl InstallStage {
    pub(super) fn prepare(root: &File, folder: &str, skill: &Skill, files: &Files) -> Result<Self> {
        d::mkdir(root, folder, false)?;
        let container = d::open(root, folder, true)?;
        let container_id = d::copy_id(&container, folder)?;
        let mut copy_id = None;
        let setup = (|| -> Result<(File, StageIdentity, Record)> {
            d::mkdir(&container, STAGED_COPY, false)?;
            let copy = d::open(&container, STAGED_COPY, true)?;
            let child_id = d::copy_id(&copy, STAGED_COPY)?;
            copy_id = Some(child_id.clone());
            let identity = StageIdentity {
                container: container_id.clone(),
                copy: child_id,
            };
            let record = Record {
                name: skill.name.clone(),
                repository: skill.repository.clone(),
                folder: skill.folder.clone(),
                commit: skill.commit.clone(),
                installed_at: SystemTime::now()
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs(),
                device: None,
                copy_id: Some(identity.copy.clone()),
                inode: copy.metadata().map_err(d::io(folder))?.ino(),
                files: digests(files),
                licence: skill.licence.clone(),
                kind: skill.kind.clone(),
                description: skill.description.clone(),
                extra: Default::default(),
            };
            copy.set_xattr(STAGE_MARKER, identity.copy.as_bytes())
                .map_err(d::io(folder))?;
            write_receipt(&copy, &record)?;
            #[cfg(test)]
            {
                let mut hook = STAGE_SETUP_HOOK.with(|h| h.borrow_mut().take());
                if let Some(mut f) = hook.take() {
                    let res = f(&container, &copy, folder);
                    STAGE_SETUP_HOOK.with(|h| *h.borrow_mut() = Some(f));
                    if let Some(res) = res {
                        res?;
                    }
                }
            }
            let proof = serde_json::to_vec(&identity).map_err(|_| vec![reason("io", folder)])?;
            container
                .set_xattr(STAGE_PARENT, &proof)
                .map_err(d::io(folder))?;
            d::sync(&container)?;
            Ok((copy, identity, record))
        })();
        let (copy, identity, record) = match setup {
            Ok(stage) => stage,
            Err(err) => {
                if let Some(id) = copy_id {
                    let _ = d::unlink_same(&container, STAGED_COPY, true, &id);
                }
                let _ = d::unlink_same(root, folder, true, &container_id);
                return Err(err);
            }
        };
        for (path, bytes) in files {
            let parent = d::parent(&copy, path, true)?;
            d::write(&parent, path.rsplit('/').next().unwrap(), bytes)?;
            d::sync(&parent)?;
        }
        Ok(Self {
            container,
            identity,
            record,
        })
    }

    pub(super) fn release_for_publication(&self) -> Result<File> {
        let copy = d::open(&self.container, STAGED_COPY, true)?;
        if d::copy_id(&copy, STAGED_COPY)? != self.identity.copy
            || copy
                .get_xattr(STAGE_MARKER)
                .map_err(d::io(STAGED_COPY))?
                .as_deref()
                != Some(self.identity.copy.as_bytes())
        {
            return fail("stage_unverified", STAGED_COPY);
        }
        copy.remove_xattr(STAGE_MARKER)
            .map_err(d::io(STAGED_COPY))?;
        d::sync(&copy)?;
        Ok(copy)
    }
    pub(super) fn publish(&self, root: &File) -> Result<()> {
        if occupied(root, &self.record.name)? {
            return fail("exists", &self.record.name);
        }
        let copy = self.release_for_publication()?;
        if let Err(err) = d::rename_exclusive(&self.container, STAGED_COPY, root, &self.record.name)
        {
            // This process knows the exclusive rename failed. Its original copy
            // can go through the same checked rollback as a partial write.
            copy.set_xattr(STAGE_MARKER, self.identity.copy.as_bytes())
                .map_err(d::io(STAGED_COPY))?;
            d::sync(&copy)?;
            return Err(err);
        }
        Ok(())
    }
}
pub(super) fn install(home: &Path, s: &Skill, net: &mut impl fetch::Network) -> Result<Outcome> {
    install_until(home, s, net, Instant::now() + INSTALL_TIMEOUT)
}
pub(super) fn install_until(
    home: &Path,
    s: &Skill,
    net: &mut impl fetch::Network,
    deadline: Instant,
) -> Result<Outcome> {
    check_name(&s.name)?;
    // No directory or receipt is created until the fetched skill passes every rule.
    match install_lock(home, false, deadline) {
        Ok(root) if occupied(&root, &s.name)? => {
            return Ok(Outcome {
                code: "exists",
                index_saved: true,
            })
        }
        Err(e) if !is_code(&e, "missing") => return Err(e),
        _ => {}
    }
    let files = fetch::snapshot(net, s, deadline)?;
    let root = install_lock(home, true, deadline)?;
    // The exclusive rename arbitrates the original spelling, including a race
    // after preflight. A case variant needs an explicit check on case-sensitive volumes.
    if let Some(twin) = case_twin(&root, &s.name)? {
        d::kind(&root, &twin)?;
        return Ok(Outcome {
            code: "exists",
            index_saved: true,
        });
    }
    let mut idx = index(&root)?;
    let stage = temp("install");
    let result: Result<Outcome> = (|| {
        let staged = InstallStage::prepare(&root, &stage, s, &files)?;
        remaining(deadline)?;
        staged.publish(&root)?;
        // A crash here leaves an empty marked parent. Status can finish this rmdir.
        let _ = d::unlink_same(&root, &stage, true, &staged.identity.container);
        idx.skills.insert(s.name.clone(), staged.record);
        Ok(Outcome {
            code: "installed",
            index_saved: save(&root, &idx).is_ok(),
        })
    })();
    if result.is_err() {
        let _ = recover_stage(&root, &stage, false);
        if result.as_ref().is_err_and(|e| is_code(e, "exists")) && exists(&root, &s.name)? {
            return Ok(Outcome {
                code: "exists",
                index_saved: true,
            });
        }
    }
    result
}
fn removable(root: &File, dir: &File, record: &Record, known: &Edits) -> Result<Snapshot> {
    if receipt(root, dir, &record.name)?
        .as_ref()
        .and_then(|r| r.copy_id.as_ref())
        != record.copy_id.as_ref()
    {
        return fail("personal", &record.name);
    }
    let s = Snapshot::scan(dir)?;
    if let Some(p) = s.files.keys().find(|p| !record.files.contains_key(*p)) {
        return fail("untracked", p);
    }
    if let Some(p) = s.dirs.difference(&directories(record.files.keys())).next() {
        return fail("untracked", p);
    }
    if changes(&record.files, &digests(&s.files)) != *known {
        return fail("edited", &record.name);
    }
    Ok(s)
}
pub(super) fn remove(home: &Path, name: &str, known: &Edits) -> Result<Outcome> {
    check_name(name)?;
    let root = locked(home, false)?;
    let mut idx = index(&root)?;
    let dir = d::open(&root, name, true)?;
    let record = idx
        .skills
        .get(name)
        .ok_or_else(|| vec![reason("personal", name)])?;
    removable(&root, &dir, record, known)?;
    let trash = temp("remove");
    d::rename(&root, name, &trash, true)?;
    let result = (|| {
        let moved = d::open(&root, &trash, true)?;
        let s = removable(&root, &moved, record, known)?;
        clear_tree(&moved, &s.files.into_keys().collect(), &s.dirs)?;
        d::unlink(&root, &trash, true)
    })();
    if let Err(e) = result {
        d::rename(&root, &trash, name, true)?;
        return Err(e);
    }
    idx.skills.remove(name);
    Ok(Outcome {
        code: "removed",
        index_saved: save(&root, &idx).is_ok(),
    })
}
