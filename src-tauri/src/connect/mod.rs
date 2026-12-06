//! Person-facing commands only. The loopback bridge and the MCP command table have no route here.
mod camps;
mod claude;
mod claude_record;
mod cli_process;
mod commands;
mod edit;
mod files;
mod limits;
mod spawn;
mod volume;
pub use commands::*;
#[cfg(test)]
mod tests;

use cap_std::fs::Dir;
use edit::{Change, Layout};
use files::FileState;
use fs2::FileExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    ffi::OsStr,
    path::{Path, PathBuf},
};

type Result<T> = std::result::Result<T, Code>;
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Code {
    InvalidConfig,
    ConfigTooLarge,
    Unverified,
    StagingCleanupFailed,
    UnsupportedLayout,
    DirectoryMissing,
    NoExtendedAttributes,
    Ambiguous,
    OutsideHome,
    InvalidPath,
    NotWritable,
    Io,
    Changed,
    CopyOnly,
    ConfirmationRequired,
    ForeignEntry,
    NoEntry,
    BackupExists,
    MoveToApplications,
    SidecarMissing,
    UnknownLocation,
    WorkerFailed,
    WindowDestroyed,
    CliNotFound,
    CliUntrusted,
    CliStartFailed,
    CliTimeout,
    CliOutputLimit,
    CliGetFailed,
    CliUnrecognized,
    CliScopeUnknown,
    Registered,
    AlreadyConnected,
    Removed,
    CliAddFailed,
    CliRemoveFailed,
    RepointRestored,
    RepointRestoreFailed,
    ForeignRemovedAddFailed,
    RecordFailed,
    RegisteredRecordMissing,
    CliBusy,
    BackupUnavailable,
    ToolMissing,
    PersonOnly,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Tool {
    ClaudeCode,
    Codex,
    Cursor,
    GrokTerminal,
    Antigravity,
    GeminiCli,
    ClaudeDesktop,
}
impl Tool {
    fn file_snippet(self, exe: &str) -> String {
        match self {
            Tool::ClaudeCode => unreachable!("Claude Code uses its invocation builder"),
            Tool::Codex | Tool::GrokTerminal => edit::toml_entry(exe, "\n"),
            _ => format!(
                r#"{{"mcpServers":{{"aphrodite":{}}}}}"#,
                edit::json_entry(self, exe)
            ),
        }
    }
}
const TOOLS: [Tool; 4] = [
    Tool::ClaudeCode,
    Tool::Codex,
    Tool::Cursor,
    Tool::ClaudeDesktop,
];
#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Connect,
    Remove,
}
#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum Location {
    Installed,
    Development,
    NotInApplications,
    DiskImage,
    ReadOnly,
    Translocated,
    Unknown,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    tool: Tool,
    installed: bool,
    path: Option<PathBuf>,
    executable: PathBuf,
    location: Location,
    copy_only: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    unavailable: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    program: Option<PathBuf>,
    #[serde(skip_serializing_if = "Option::is_none")]
    trusted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    unfinished_repoint: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit_status: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    record_error: Option<Code>,
    #[serde(skip_serializing_if = "Option::is_none")]
    scope: Option<claude::Scope>,
    config_exists: Option<bool>,
    entry_exists: Option<bool>,
    points_here: Option<bool>,
    owned: Option<bool>,
    other_installation: Option<bool>,
    error: Option<Code>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    tool: Tool,
    action: Action,
    path: PathBuf,
    target: PathBuf,
    #[serde(skip)]
    changes: Vec<Change>,
    text: String,
    line: usize,
    creates_file: bool,
    backup: Option<PathBuf>,
    deletes_file: bool,
    replacement_required: bool,
    confirmation_required: bool,
    fingerprint: String,
}
impl Preview {
    fn edited(&self, source: &str) -> Result<String> {
        edit::edited(source, &self.changes)
    }
}

fn hash(bytes: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(bytes.as_ref()))
}
fn entry_hash(layout: &Layout, source: &str) -> Option<String> {
    let [range] = layout.entry.as_slice() else {
        return None;
    };
    Some(hash(source.get(range.clone())?.as_bytes()))
}

// This receipt is an extended attribute of the new inode. The config and the proof we wrote it
// become visible in the same rename. The only copy of replaced text is the person's adjacent backup.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
struct Receipt {
    tool: Tool,
    path: PathBuf,
    exe: String,
    stamp: u128,
    original: Option<String>,
    // Delimiters and whitespace inserted around a newly created entry.
    // A replacement of an existing definition has no wrapper.
    wrapper: Option<(String, String)>,
    entry: String,
}

// Claude collapses ".." in its profile/filename join before following any symlinks.
fn claude_textual_dir(dir: &Path) -> PathBuf {
    let mut joined = PathBuf::new();
    for part in dir.components() {
        if part == std::path::Component::ParentDir {
            joined.pop();
        } else {
            joined.push(part);
        }
    }
    joined
}

#[cfg_attr(test, derive(Clone))]
struct Engine {
    app_data: PathBuf,
    receipt_key: String,
    home: PathBuf,
    exe: PathBuf,
    location: Location,
    codex_home: PathBuf,
    claude_config_dir: Option<PathBuf>,
    cli_timeout: std::time::Duration,
    cli_dirs: Vec<PathBuf>,
    claude_dirs: Vec<PathBuf>,
    grok_bin: Option<PathBuf>,
    app_dirs: Vec<PathBuf>,
}
impl Engine {
    fn new(home: PathBuf, exe: PathBuf, identifier: &str) -> Self {
        Self {
            app_data: home.join("Library/Application Support").join(identifier),
            receipt_key: files::receipt_key(identifier),
            codex_home: home.join(".codex"),
            claude_config_dir: None,
            cli_timeout: std::time::Duration::from_secs(10),
            home,
            exe,
            location: Location::Installed,
            cli_dirs: vec![],
            claude_dirs: vec![],
            grok_bin: None,
            app_dirs: vec![],
        }
    }
    fn path(&self, tool: Tool) -> PathBuf {
        match tool {
            Tool::ClaudeCode => self
                .claude_config_dir
                .as_ref()
                .unwrap_or(&self.home)
                .join(".claude.json"),
            Tool::Codex => self.codex_home.join("config.toml"),
            Tool::GrokTerminal => self.home.join(".grok/config.toml"),
            Tool::Antigravity => self.home.join(".gemini/config/mcp_config.json"),
            Tool::GeminiCli => self.home.join(".gemini/settings.json"),
            Tool::Cursor => self.home.join(".cursor/mcp.json"),
            Tool::ClaudeDesktop => self
                .home
                .join("Library/Application Support/Claude/claude_desktop_config.json"),
        }
    }
    fn claude_settings(&self) -> Vec<PathBuf> {
        let mut paths = Vec::new();
        // Protect Claude's textual join as well as the filesystem spelling.
        let mut profiles: Vec<_> = self.claude_config_dir.iter().cloned().collect();
        if let Some(dir) = &self.claude_config_dir {
            let joined = claude_textual_dir(dir);
            if &joined != dir {
                profiles.push(joined);
            }
        }
        for dir in std::iter::once(&self.home).chain(&profiles) {
            for name in [
                ".claude.json",
                ".claude-custom-oauth.json",
                ".claude-local-oauth.json",
                ".claude-staging-oauth.json",
            ] {
                paths.push(dir.join(name));
            }
        }
        paths.extend([
            self.codex_home.join("auth.json"),
            self.home.join(".claude/.credentials.json"),
            self.home.join(".gemini/oauth_creds.json"),
            self.home.join(".gemini/google_accounts.json"),
            self.home.join(".gemini/.env"),
            self.home.join(".grok/auth.json"),
        ]);
        paths.push(self.home.join(".claude/.config.json"));
        paths.extend(profiles.iter().map(|dir| dir.join(".config.json")));
        paths
    }
    fn excluded_configs(&self, tool: Tool) -> Vec<PathBuf> {
        let mut paths = self.claude_settings();
        paths.extend(
            [
                Tool::Codex,
                Tool::Cursor,
                Tool::ClaudeDesktop,
                Tool::Antigravity,
                Tool::GeminiCli,
                Tool::GrokTerminal,
            ]
            .into_iter()
            .filter(|t| *t != tool)
            .map(|t| self.path(t)),
        );
        paths
    }
    fn relative_config(&self, root: &Dir, tool: Tool) -> Result<PathBuf> {
        let path = self.path(tool);
        let resolved = files::resolve(root, &self.home, &path)?;
        if matches!(
            tool,
            Tool::GrokTerminal | Tool::GeminiCli | Tool::Antigravity
        ) && self.home.join(&resolved) != path
        {
            return Err(Code::InvalidPath);
        }
        Ok(resolved)
    }
    fn profile(&self) -> Result<Option<&str>> {
        self.claude_config_dir
            .as_ref()
            .map(|path| {
                path.to_str()
                    .filter(|s| path.is_absolute() && !s.contains(char::is_control))
                    .ok_or(Code::InvalidPath)
            })
            .transpose()
    }
    fn executable(&self) -> &str {
        self.exe.to_str().unwrap_or("")
    }
    fn installed(&self, tool: Tool) -> bool {
        let (cli, app) = match tool {
            Tool::ClaudeCode => (Some("claude"), None),
            Tool::Codex => (Some("codex"), Some("Codex.app")),
            Tool::GrokTerminal => (Some("grok"), None),
            Tool::Antigravity => (Some("agy"), Some("Antigravity.app")),
            Tool::GeminiCli => (Some("gemini"), None),
            Tool::Cursor => (Some("cursor"), Some("Cursor.app")),
            Tool::ClaudeDesktop => (None, Some("Claude.app")),
        };
        cli.is_some_and(|c| {
            self.cli_dirs
                .iter()
                .any(|p| std::fs::symlink_metadata(p.join(c)).is_ok())
        }) || app.is_some_and(|a| {
            self.app_dirs
                .iter()
                .any(|p| std::fs::symlink_metadata(p.join(a)).is_ok())
        })
    }
    fn owner<'a>(
        &self,
        tool: Tool,
        path: &Path,
        f: &'a FileState,
        layout: &Layout,
    ) -> Option<&'a Receipt> {
        let receipt = f.receipt.as_ref()?;
        let source = f.text.as_deref()?;
        (receipt.tool == tool
            && receipt.path == path
            && !layout.entry.is_empty()
            && Some(&receipt.entry) == entry_hash(layout, source).as_ref())
        .then_some(receipt)
    }
    fn other_file_owner(
        &self,
        tool: Tool,
        path: &Path,
        file: &FileState,
        layout: &Layout,
    ) -> Result<bool> {
        let Some(id) = self.app_data.file_name().and_then(|s| s.to_str()) else {
            return Ok(false);
        };
        let other = id
            .strip_suffix(".preview")
            .map_or_else(|| format!("{id}.preview"), str::to_owned);
        let receipt = file.receipt_for(&files::receipt_key(&other))?;
        Ok(receipt.is_some_and(|r| {
            r.tool == tool
                && r.path == path
                && Some(r.entry) == file.text.as_ref().and_then(|text| entry_hash(layout, text))
                && layout.command.as_ref() == Some(&r.exe)
        }))
    }
    fn status(&self, tool: Tool) -> Result<Status> {
        self.tool_status(tool, false)
    }
    fn ask_claude(&self) -> Result<Status> {
        self.tool_status(Tool::ClaudeCode, true)
    }
    fn tool_status(&self, tool: Tool, ask: bool) -> Result<Status> {
        let path = self.path(tool);
        let mut out = Status {
            tool,
            installed: tool != Tool::ClaudeCode && self.installed(tool),
            path: Some(path.clone()),
            executable: self.exe.clone(),
            location: self.location,
            copy_only: tool == Tool::ClaudeCode,
            unavailable: (tool == Tool::ClaudeCode).then_some(false),
            program: None,
            trusted: None,
            unfinished_repoint: None,
            exit_status: None,
            record_error: None,
            scope: None,
            config_exists: None,
            entry_exists: None,
            points_here: None,
            owned: None,
            other_installation: None,
            error: None,
        };
        if tool == Tool::ClaudeCode {
            claude::status(self, &mut out, ask)?;
            return Ok(out);
        }
        let inspect = || -> Result<(bool, bool, bool, bool, bool)> {
            let root = files::root(&self.home)?;
            let relative = self.relative_config(&root, tool)?;
            files::parent(&root, &relative)?;
            let f = FileState::read(
                &root,
                &relative,
                &self.receipt_key,
                &self.excluded_configs(tool),
            )?;
            let layout = edit::layout(tool, f.text.as_deref(), self.executable())?;
            Ok((
                f.text.is_some(),
                !layout.entry.is_empty(),
                layout.command.as_deref() == Some(self.executable()),
                self.owner(tool, &relative, &f, &layout).is_some(),
                self.other_file_owner(tool, &relative, &f, &layout)?,
            ))
        };
        match inspect() {
            Ok((seen, exists, points, owned, other)) => {
                out.config_exists = Some(seen);
                out.entry_exists = Some(exists);
                out.points_here = Some(points);
                out.owned = Some(owned);
                out.other_installation = Some(other);
            }
            Err(Code::DirectoryMissing) => {
                out.error = Some(Code::DirectoryMissing);
                out.config_exists = Some(false);
                out.entry_exists = Some(false);
                out.points_here = Some(false);
                out.owned = Some(false);
            }
            Err(code) => out.error = Some(code),
        }
        Ok(out)
    }
    fn validate_location(&self) -> Result<()> {
        if matches!(
            self.location,
            Location::Translocated
                | Location::DiskImage
                | Location::ReadOnly
                | Location::NotInApplications
        ) {
            return Err(Code::MoveToApplications);
        }
        if self.location == Location::Unknown {
            return Err(Code::UnknownLocation);
        }
        Ok(())
    }
    fn validate(&self, tool: Tool) -> Result<()> {
        self.validate_location()?;
        // The file editor must never open Claude Code's configuration.
        if tool == Tool::ClaudeCode {
            return Err(Code::CopyOnly);
        }
        Ok(())
    }
    fn plan(
        &self,
        root: &Dir,
        relative: &Path,
        tool: Tool,
        action: Action,
        stamp: u128,
        f: &FileState,
    ) -> Result<Preview> {
        self.validate(tool)?;
        f.writable(root, relative)?;
        let source = f.text.as_deref().unwrap_or("");
        let layout = edit::layout(tool, f.text.as_deref(), self.executable())?;
        let owner = self.owner(tool, relative, f, &layout);
        let history = files::history(root, relative, &self.receipt_key)?;
        let prior = owner.or(history.as_ref());
        let foreign = !layout.entry.is_empty() && owner.is_none();
        let (changes, deletes_file) = match action {
            Action::Connect
                if owner.is_some() && layout.command.as_deref() == Some(self.executable()) =>
            {
                (vec![], false)
            }
            Action::Connect => (layout.connect, false),
            Action::Remove => {
                if layout.entry.is_empty() {
                    return Err(Code::NoEntry);
                }
                if foreign && layout.command.as_deref() != Some(self.executable()) {
                    return Err(Code::ForeignEntry);
                }
                self.undo(tool, source, layout, prior, foreign)?
            }
        };
        let target = self.home.join(relative);
        let backup = if action == Action::Connect
            && owner.is_none()
            && f.text.is_some()
            && !changes.is_empty()
        {
            Some(target.with_file_name(files::backup_name(relative, stamp)?))
        } else {
            None
        };
        let digest = hash(
            serde_json::to_vec(&(
                tool,
                action,
                self.executable(),
                relative,
                f.text.is_some(),
                hash(source),
                f.revision,
                f.mode,
                &f.protection,
                files::identity(&files::parent(root, relative)?)?,
                &f.receipt,
                &history,
                &changes,
                stamp,
            ))
            .unwrap(),
        );
        let preview = Preview {
            tool,
            action,
            path: self.path(tool),
            target,
            text: changes.iter().map(|c| c.after.as_str()).collect(),
            line: 1 + source[..changes
                .iter()
                .find(|c| !c.after.is_empty())
                .or(changes.first())
                .map_or(0, |c| c.start)]
                .bytes()
                .filter(|&b| b == b'\n')
                .count(),
            creates_file: f.text.is_none(),
            changes,
            deletes_file,
            replacement_required: foreign && action == Action::Connect,
            confirmation_required: foreign,
            backup,
            fingerprint: format!("{stamp}-{digest}"),
        };
        if !deletes_file && !preview.changes.is_empty() {
            let candidate = preview.edited(source)?;
            if candidate.len() as u64 > files::MAX_CONFIG_BYTES {
                return Err(Code::ConfigTooLarge);
            }
            let after = edit::layout(tool, Some(&candidate), self.executable())?;
            if (action == Action::Connect && after.command.as_deref() != Some(self.executable()))
                || (action == Action::Remove && !after.entry.is_empty())
            {
                return Err(Code::InvalidConfig);
            }
        }
        Ok(preview)
    }
    fn undo(
        &self,
        tool: Tool,
        source: &str,
        layout: Layout,
        prior: Option<&Receipt>,
        foreign: bool,
    ) -> Result<(Vec<Change>, bool)> {
        let Some(receipt) = prior
            .filter(|r| r.tool == tool && Some(&r.entry) == entry_hash(&layout, source).as_ref())
        else {
            return Ok((layout.remove, false));
        };
        let command = layout.command.as_deref().ok_or(Code::InvalidConfig)?;
        if receipt.original.is_none() {
            let created = edit::edited("", &edit::layout(tool, None, command)?.connect)?;
            if source == created {
                return Ok((
                    vec![Change::at(source, 0..source.len(), String::new())],
                    true,
                ));
            }
        }

        // The parser supplies the only removable property or container. For TOML an
        // insertion can also supply one line ending or the space after an inline comma.
        let mut candidates = Vec::new();
        if let Some(container) = &layout.remove_container {
            candidates.push((container.clone(), true));
        }
        if matches!(tool, Tool::Codex | Tool::GrokTerminal) {
            let entry = &layout.entry[0];
            for (prefix, suffix) in [
                ("\r\n", ""),
                ("\n", ""),
                ("", "\r\n"),
                ("", "\n"),
                ("", ", "),
            ] {
                if source[..entry.start].ends_with(prefix)
                    && source[entry.end..].starts_with(suffix)
                {
                    candidates.push((
                        vec![Change::at(
                            source,
                            entry.start - prefix.len()..entry.end + suffix.len(),
                            String::new(),
                        )],
                        false,
                    ));
                }
            }
        }
        candidates.push((layout.remove.clone(), false));
        for (changes, removes_container) in candidates {
            let result = edit::edited(source, &changes)?;
            if receipt
                .original
                .as_ref()
                .is_some_and(|digest| *digest == hash(&result))
            {
                // Verify the inverse with the forward writer. History supplies a digest,
                // never a byte range, even after an editor has replaced the config inode.
                if let Ok(before) = edit::layout(tool, Some(&result), command) {
                    if before.entry.is_empty() && edit::edited(&result, &before.connect)? == source
                    {
                        return Ok((changes, false));
                    }
                }
            }
            if !foreign {
                // Nearby edits can change the digest and comma placement. The file
                // receipt distinguishes a container we added from a pre-existing one.
                if let Some((prefix, suffix)) = &receipt.wrapper {
                    let entry = &layout.entry[0];
                    let start = changes.first().unwrap().start;
                    let last = changes.last().unwrap();
                    let end = last.start + last.before.len();
                    let exact = source.get(start..entry.start) == Some(prefix.as_str())
                        && source.get(entry.end..end) == Some(suffix.as_str());
                    let container = removes_container && prefix.ends_with(r#""mcpServers":{"#);
                    if (exact || container) && edit::layout(tool, Some(&result), command).is_ok() {
                        return Ok((changes, false));
                    }
                }
            }
        }
        Ok((layout.remove, false))
    }
    fn preview(&self, tool: Tool, action: Action, stamp: u128) -> Result<Preview> {
        self.validate(tool)?;
        let root = files::root(&self.home)?;
        let rel = self.relative_config(&root, tool)?;
        self.plan(
            &root,
            &rel,
            tool,
            action,
            stamp,
            &FileState::read(&root, &rel, &self.receipt_key, &self.excluded_configs(tool))?,
        )
    }
    fn commit(
        &self,
        tool: Tool,
        action: Action,
        fingerprint: &str,
        confirm: bool,
    ) -> Result<Preview> {
        self.validate(tool)?;
        let stamp = fingerprint
            .split_once('-')
            .and_then(|(t, _)| t.parse().ok())
            .ok_or(Code::Changed)?;
        let root = files::root(&self.home)?;
        // All Aphrodite processes lock the same inode, including for a not-yet-created config.
        // No lockfile or configuration directory is created by a stale preview.
        let lock = root.try_clone().map_err(|_| Code::Io)?.into_std_file();
        claude_record::wait_for_lock(
            &lock,
            std::time::Instant::now() + std::time::Duration::from_millis(750),
            FileExt::try_lock_exclusive,
        )?;
        let rel = self.relative_config(&root, tool)?;
        let settings = self.excluded_configs(tool);
        let file = FileState::read(&root, &rel, &self.receipt_key, &settings)?;
        let preview = self.plan(&root, &rel, tool, action, stamp, &file)?;
        if preview.fingerprint != fingerprint {
            return Err(Code::Changed);
        }
        if preview.confirmation_required && !confirm {
            return Err(Code::ConfirmationRequired);
        }
        if preview.changes.is_empty() {
            return Ok(preview);
        }
        let source = file.text.as_deref().unwrap_or("");
        let candidate = preview.edited(source)?;
        let history = files::history(&root, &rel, &self.receipt_key)?;
        let before = edit::layout(tool, file.text.as_deref(), self.executable())?;
        let owned = self.owner(tool, &rel, &file, &before);
        let prior = owned.or(history.as_ref());
        let receipt = if action == Action::Connect {
            let layout = edit::layout(tool, Some(&candidate), self.executable())?;
            let wrapper = if before.entry.is_empty() {
                let c = &preview.changes[0];
                let entry = &layout.entry[0];
                Some((
                    candidate[c.start..entry.start].into(),
                    candidate[entry.end..c.start + c.after.len()].into(),
                ))
            } else {
                owned.and_then(|r| r.wrapper.clone())
            };
            Some(Receipt {
                tool,
                path: rel.clone(),
                exe: self.executable().into(),
                stamp: owned.map_or(stamp, |r| r.stamp),
                original: owned
                    .map_or_else(|| file.text.as_ref().map(hash), |r| r.original.clone()),
                wrapper,
                entry: entry_hash(&layout, &candidate).ok_or(Code::UnsupportedLayout)?,
            })
        } else {
            None
        };
        let dir = files::parent(&root, &rel)?;
        let name = rel.file_name().ok_or(Code::InvalidPath)?;
        let reachable = || {
            if rel != self.relative_config(&root, tool)? {
                return Err(Code::Changed);
            }
            files::check_parent(&root, &rel, &dir)
        };
        reachable()?;
        let temp = file.temp(&dir, &candidate, receipt.as_ref())?;
        let unchanged = || -> Result<()> {
            reachable()?;
            let now = FileState::read(&dir, Path::new(name), &self.receipt_key, &settings)?;
            if now.protection != file.protection
                || now.revision != file.revision
                || now.mode != file.mode
                || now.text != file.text
                || serde_json::to_vec(&now.receipt).unwrap()
                    != serde_json::to_vec(&file.receipt).unwrap()
            {
                return Err(Code::Changed);
            }
            Ok(())
        };
        unchanged()?;
        let backup = preview.backup.as_ref().and_then(|p| p.file_name());
        if let Some(name) = backup {
            files::backup(&dir, name, source)?;
        }
        let result = unchanged().and_then(|()| {
            files::set_history(&dir, name, receipt.as_ref(), &self.receipt_key)?;
            if let Err(code) =
                temp.publish_checked(name, &file, preview.deletes_file, &settings, reachable)
            {
                files::set_history(&dir, name, history.as_ref(), &self.receipt_key)?;
                return Err(code);
            }
            Ok(())
        });
        if let Err(code) = result {
            if let Some(name) = backup {
                let _ = dir.remove_file(name);
            }
            return Err(code);
        }
        if action == Action::Remove {
            if let Some(r) = prior.filter(|r| {
                r.original
                    .as_ref()
                    .map_or(preview.deletes_file, |h| *h == hash(&candidate))
            }) {
                if r.original.is_some() {
                    let backup = files::backup_name(&rel, r.stamp)?;
                    match dir.remove_file(backup) {
                        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(Code::Io),
                        _ => (),
                    }
                }
            }
        }
        Ok(preview)
    }
}

fn mounted_image(volume: &Path, device: &OsStr, info: &plist::Value) -> Option<bool> {
    let inventory = info.as_dictionary()?;
    let Some(images) = inventory.get("images") else {
        // A metadata-only hdiutil dictionary is a readable, empty inventory.
        inventory.get("framework")?.as_string()?;
        return Some(false);
    };
    Some(
        images
            .as_array()?
            .iter()
            .filter_map(|i| i.as_dictionary()?.get("system-entities")?.as_array())
            .flatten()
            .filter_map(|e| e.as_dictionary())
            .any(|entity| {
                entity
                    .get("mount-point")
                    .and_then(|v| v.as_string())
                    .is_some_and(|p| volume == Path::new(p))
                    || entity
                        .get("dev-entry")
                        .and_then(|v| v.as_string())
                        .is_some_and(|d| device == OsStr::new(d))
            }),
    )
}
fn mount_location(
    exe: &Path,
    mount: &Path,
    device: &OsStr,
    read_only: bool,
    image_info: impl FnOnce() -> Option<plist::Value>,
) -> Location {
    classify_mount(exe, mount, read_only, Location::NotInApplications, || {
        image_info().and_then(|info| mounted_image(mount, device, &info))
    })
}
fn classify_mount(
    exe: &Path,
    mount: &Path,
    read_only: bool,
    unknown: Location,
    image: impl FnOnce() -> Option<bool>,
) -> Location {
    if mount
        .components()
        .any(|c| c.as_os_str() == OsStr::new("AppTranslocation"))
    {
        return Location::Translocated;
    }
    if read_only {
        return Location::ReadOnly;
    }
    if mount != Path::new("/") && mount != Path::new("/System/Volumes/Data") {
        match image() {
            Some(true) => return Location::DiskImage,
            Some(false) => (),
            None => return unknown,
        }
    }
    if exe.parent().is_some_and(|p| p.ends_with("Contents/MacOS")) {
        Location::Installed
    } else {
        Location::Development
    }
}
fn image_inventory(
    command: &mut std::process::Command,
    timeout: std::time::Duration,
) -> Option<plist::Value> {
    use std::{
        io::Seek,
        process::Stdio,
        time::{Duration, Instant},
    };
    // A file can receive a plist larger than a pipe buffer while we wait on the child.
    let mut output = tempfile::tempfile().ok()?;
    let deadline = Instant::now() + timeout;
    let mut child = command
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .stdout(output.try_clone().ok()?)
        .spawn()
        .ok()?;
    loop {
        let left = deadline.saturating_duration_since(Instant::now());
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return None,
            Ok(None) if !left.is_zero() => std::thread::sleep(left.min(Duration::from_millis(10))),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    output.rewind().ok()?;
    plist::Value::from_reader(output).ok()
}

fn location(exe: &Path, inspect_images: bool) -> Location {
    use std::{
        ffi::CStr,
        os::{fd::AsRawFd, unix::ffi::OsStrExt},
    };
    let Ok(file) = std::fs::File::open(exe) else {
        return Location::Unknown;
    };
    let mut stat = std::mem::MaybeUninit::uninit();
    if unsafe { libc::fstatfs(file.as_raw_fd(), stat.as_mut_ptr()) } != 0 {
        return Location::Unknown;
    }
    let stat = unsafe { stat.assume_init() };
    let mount = Path::new(OsStr::from_bytes(
        unsafe { CStr::from_ptr(stat.f_mntonname.as_ptr()) }.to_bytes(),
    ));
    let device =
        OsStr::from_bytes(unsafe { CStr::from_ptr(stat.f_mntfromname.as_ptr()) }.to_bytes());
    let read_only = stat.f_flags & libc::MNT_RDONLY as u32 != 0;
    if !inspect_images {
        return classify_mount(exe, mount, read_only, Location::Unknown, || {
            if stat.f_flags & libc::MNT_LOCAL as u32 == 0 {
                Some(false)
            } else {
                volume::is_image(device)
            }
        });
    }
    mount_location(exe, mount, device, read_only, || {
        image_inventory(
            std::process::Command::new("/usr/bin/hdiutil")
                .env_clear()
                .args(["info", "-plist"]),
            std::time::Duration::from_secs(2),
        )
    })
}
