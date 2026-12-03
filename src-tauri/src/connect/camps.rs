//! The settings screen operates on products. A file receipt still names a physical client.
use super::{
    claude,
    claude_record::Store,
    cli_process::{Capture, Program},
    *,
};
use std::{
    fs,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Camp {
    ClaudeCode,
    Codex,
    GrokBuild,
    Antigravity,
    GeminiCli,
    ClaudeDesktop,
}
pub(super) const CAMPS: [Camp; 6] = [
    Camp::ClaudeCode,
    Camp::Codex,
    Camp::GrokBuild,
    Camp::Antigravity,
    Camp::GeminiCli,
    Camp::ClaudeDesktop,
];

#[derive(Clone, Copy, Eq, PartialEq)]
enum FormatEvidence {
    Verified,
    Staged,
    Unverified,
}

// Registration format evidence by physical source. A hand check can promote one entry here.
fn format_evidence(tool: Tool) -> FormatEvidence {
    match tool {
        Tool::ClaudeCode => FormatEvidence::Verified, // 2026-11-27: installed CLI lookup and its recorded output.
        Tool::Codex | Tool::Cursor | Tool::ClaudeDesktop => FormatEvidence::Verified, // 2026-11-26: user file formats checked.
        Tool::GrokTerminal | Tool::GeminiCli => FormatEvidence::Staged, // 2026-12-03: installed CLI must produce the expected entry per connect.
        Tool::Antigravity => FormatEvidence::Unverified, // 2026-12-03: published shape only, awaiting an installed client check.
    }
}

struct Product {
    name: &'static str,
    cli: Option<Tool>,
    apps: &'static [&'static str],
    reach: &'static [&'static str],
    download: &'static str,
}
impl Camp {
    fn product(self) -> Product {
        let (name, cli, apps, reach, download): (_, _, &[_], &[_], _) = match self {
            Self::ClaudeCode => (
                "Claude Code",
                Some(Tool::ClaudeCode),
                &[],
                &["terminal", "desktop"],
                "https://code.claude.com/docs/en/setup#install-claude-code",
            ),
            Self::Codex => (
                "Codex",
                Some(Tool::Codex),
                &["Codex.app", "ChatGPT.app"],
                &["terminal", "desktop"],
                "https://learn.chatgpt.com/docs/app",
            ),
            Self::GrokBuild => (
                "Grok Build",
                Some(Tool::GrokTerminal),
                &["Grok Build.app", "Cursor.app"],
                &["desktop", "terminal"],
                "https://grok.com/product/download",
            ),
            Self::Antigravity => (
                "Antigravity",
                Some(Tool::Antigravity),
                &["Antigravity.app", "Antigravity IDE.app"],
                &["desktop", "ide", "terminal"],
                "https://antigravity.google/download",
            ),
            Self::GeminiCli => (
                "Gemini CLI",
                Some(Tool::GeminiCli),
                &[],
                &["terminal"],
                "https://geminicli.com/docs/get-started/installation/",
            ),
            Self::ClaudeDesktop => (
                "Claude Desktop",
                None,
                &["Claude.app"],
                &["desktop"],
                "https://claude.com/download",
            ),
        };
        Product {
            name,
            cli,
            apps,
            reach,
            download,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cell {
    tool: Camp,
    name: &'static str,
    found: bool,
    listed: bool,
    extra: bool,
    renamed_from_cursor: bool,
    reach: &'static [&'static str],
    download_url: Option<&'static str>,
    version: Option<String>,
    entry_exists: Option<bool>,
    terminal_via_compatibility: bool,
    connected: Option<bool>,
    recorded: bool,
    points_here: Option<bool>,
    owned: Option<bool>,
    not_ours: Option<bool>,
    other_installation: Option<bool>,
    connection_basis: &'static str,
    error: Option<Code>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Selection {
    pub(super) tool: Camp,
    #[serde(default)]
    pub(super) confirm_replacement: bool,
    pub(super) fingerprint: Option<String>,
}
impl Selection {
    pub(super) fn new(tool: Camp) -> Self {
        Self {
            tool,
            confirm_replacement: false,
            fingerprint: None,
        }
    }
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    tool: Camp,
    state: &'static str,
    code: Code,
    needs_restart: bool,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    diagnostics: Vec<Code>,
    #[serde(skip_serializing_if = "Option::is_none")]
    fingerprint: Option<String>,
}
impl Outcome {
    pub(super) fn confirmation(tool: Camp, fingerprint: String) -> Self {
        Self {
            tool,
            state: "needs_confirmation",
            code: Code::ConfirmationRequired,
            needs_restart: false,
            diagnostics: vec![],
            fingerprint: Some(fingerprint),
        }
    }
    pub(super) fn success(tool: Camp, action: Action, code: Code, needs_restart: bool) -> Self {
        Self {
            tool,
            state: if action == Action::Connect {
                "connected"
            } else {
                "disconnected"
            },
            code,
            needs_restart,
            diagnostics: vec![],
            fingerprint: None,
        }
    }
    pub(super) fn failure(tool: Camp, code: Code) -> Self {
        Self {
            tool,
            state: "failed",
            code,
            needs_restart: false,
            diagnostics: vec![],
            fingerprint: None,
        }
    }
}

struct Installation {
    cli: Option<Program>,
    app: Option<PathBuf>,
    cursor_launcher: Option<Program>,
}
impl Installation {
    fn find(e: &Engine, p: &Product) -> Self {
        let app = p.apps.iter().find_map(|name| {
            e.app_dirs
                .iter()
                .map(|dir| dir.join(name))
                .find(|p| p.is_dir())
        });
        Self {
            cli: p.cli.and_then(|tool| Program::for_tool(e, tool)),
            cursor_launcher: if p.cli == Some(Tool::GrokTerminal) && app.is_none() {
                Program::for_tool(e, Tool::Cursor)
            } else {
                None
            },
            app,
        }
    }
    fn bundle_version(&self, engine: &Engine) -> Option<String> {
        let version = cli_process::bundle_version(engine, self.app.as_ref()?)?;
        version_token(&version)
    }
    fn has_desktop(&self) -> bool {
        self.app.is_some() || self.cursor_launcher.is_some()
    }
    fn found(&self) -> bool {
        self.has_desktop() || self.cli.is_some()
    }
}
fn version_token(text: &str) -> Option<String> {
    // Some clients append a channel or a build ID. Expose just the numeric version.
    text.lines()
        .next()?
        .split_ascii_whitespace()
        .find_map(|word| {
            let v = word.trim_start_matches('v');
            if v.len() > 48 || !v.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
                return None;
            }
            let parts: Vec<_> = v.split('.').collect();
            ((2..=4).contains(&parts.len()) && parts.iter().all(|s| !s.is_empty()))
                .then(|| v.to_owned())
        })
}
impl Engine {
    fn target(&self, camp: Camp, install: &Installation) -> Result<Tool> {
        Ok(match camp {
            Camp::ClaudeCode => Tool::ClaudeCode,
            Camp::Codex => Tool::Codex,
            Camp::Antigravity => Tool::Antigravity,
            Camp::GeminiCli => Tool::GeminiCli,
            Camp::ClaudeDesktop => Tool::ClaudeDesktop,
            Camp::GrokBuild => {
                // Prefer a registration we can undo, including after an app is uninstalled.
                let desktop = self.status(Tool::Cursor)?;
                let native = self.status(Tool::GrokTerminal)?;
                if desktop.owned == Some(true)
                    && (desktop.points_here == Some(true)
                        || native.owned != Some(true)
                        || native.points_here != Some(true))
                {
                    Tool::Cursor
                } else if native.owned == Some(true)
                    || native.entry_exists == Some(true)
                        && desktop.entry_exists != Some(true)
                        && (install.cli.is_some() || !install.has_desktop())
                    || !install.has_desktop() && install.cli.is_some()
                {
                    Tool::GrokTerminal
                } else if install.has_desktop() || desktop.entry_exists == Some(true) {
                    Tool::Cursor
                } else {
                    Tool::GrokTerminal
                }
            }
        })
    }
    pub(super) fn cell(&self, camp: Camp) -> Result<Cell> {
        self.inspect_cell(camp, false)
    }
    pub(super) fn inspect_cell(&self, camp: Camp, ask: bool) -> Result<Cell> {
        let product = camp.product();
        let install = Installation::find(self, &product);
        let found = install.found();
        let target = self.target(camp, &install)?;
        let status = self.tool_status(target, ask)?;
        let (owned, points_here) = (status.owned, status.points_here);
        let mut basis = "file";
        let mut recorded = false;
        let mut error = status.error;
        let mut other_installation = status.other_installation;
        let not_ours = status
            .entry_exists
            .zip(owned)
            .map(|(exists, own)| exists && !own);
        if camp == Camp::ClaudeCode {
            basis = if ask { "lookup" } else { "journal" };
            if !ask && error.is_none() {
                match (
                    Store::last_registered(self),
                    Store::sibling_registered(self),
                ) {
                    // Only an uncontested record for this sidecar can stand in for a live connection on screen.
                    (Ok(Some(path)), Ok(None)) => recorded = path == self.executable(),
                    (Ok(None), Ok(Some(_))) => other_installation = Some(true),
                    (Ok(_), Ok(_)) => (),
                    (Err(code), _) | (_, Err(code)) => error = Some(code),
                }
            }
        }
        let via_cursor =
            target == Tool::Cursor && install.cli.is_some() && self.grok_imports_cursor()?;
        let both = if camp == Camp::GrokBuild && owned == Some(true) && points_here == Some(true) {
            let other = self.status(if target == Tool::Cursor {
                Tool::GrokTerminal
            } else {
                Tool::Cursor
            })?;
            other.owned == Some(true) && other.points_here == Some(true)
        } else {
            false
        };
        let reach = match target {
            Tool::Cursor if install.cli.is_none() => &["desktop"][..],
            Tool::GrokTerminal if install.cli.is_none() => &[][..],
            _ if both => product.reach,
            Tool::Cursor if !via_cursor => &["desktop"][..],
            Tool::GrokTerminal => &["terminal"][..],
            _ => product.reach,
        };
        Ok(Cell {
            tool: camp,
            name: product.name,
            found,
            listed: camp != Camp::ClaudeDesktop && (camp != Camp::GeminiCli || found),
            extra: camp == Camp::GeminiCli,
            renamed_from_cursor: install
                .app
                .as_ref()
                .is_some_and(|a| a.ends_with("Cursor.app"))
                || install.cursor_launcher.is_some(),
            reach,
            download_url: (!found).then_some(product.download),
            version: install.bundle_version(self),
            entry_exists: status.entry_exists,
            terminal_via_compatibility: via_cursor,
            recorded,
            connected: owned.zip(points_here).map(|(o, p)| o && p),
            owned,
            points_here,
            not_ours,
            other_installation,
            connection_basis: basis,
            error,
        })
    }
    fn grok_imports_cursor(&self) -> Result<bool> {
        // Native definitions and personal disables take precedence over Cursor compatibility.
        #[derive(Default, Deserialize)]
        struct Compat {
            #[serde(default)]
            cursor: CursorCompat,
        }
        #[derive(Default, Deserialize)]
        struct CursorCompat {
            mcps: Option<bool>,
        }
        #[derive(Default, Deserialize)]
        struct Config {
            #[serde(default)]
            compat: Compat,
            #[serde(default)]
            disabled_mcp_servers: Vec<String>,
            #[serde(default)]
            mcp_servers: std::collections::HashMap<String, serde::de::IgnoredAny>,
        }
        let root = files::root(&self.home)?;
        let tool = Tool::GrokTerminal;
        let read = || {
            let relative = self.relative_config(&root, tool)?;
            let file = FileState::read(
                &root,
                &relative,
                &self.receipt_key,
                &self.excluded_configs(tool),
            )?;
            let config = toml::from_str::<Config>(file.text.as_deref().unwrap_or(""))
                .map_err(|_| Code::InvalidConfig)?;
            Ok::<_, Code>(
                config.compat.cursor.mcps != Some(false)
                    && !config.mcp_servers.contains_key("aphrodite")
                    && !config.disabled_mcp_servers.iter().any(|s| s == "aphrodite"),
            )
        };
        Ok(read().unwrap_or(false))
    }
    pub(super) fn version(&self, camp: Camp, allow_cli: bool) -> Result<Option<String>> {
        let install = Installation::find(self, &camp.product());
        let bundle = install.bundle_version(self);
        if bundle.is_some() || !allow_cli {
            return Ok(bundle);
        }
        let cli = install
            .cli
            .or(install.cursor_launcher)
            .ok_or(Code::CliNotFound)?;
        let temp = cli_process::staging_home()?;
        let out = cli.run_in(
            self,
            &["--version"],
            temp.path(),
            self.cli_timeout,
            Capture::Command,
        );
        temp.close().map_err(|_| Code::StagingCleanupFailed)?;
        let out = out.map_err(|r| r.code)?;
        if out.status != Some(0) {
            return Err(Code::CliGetFailed);
        }
        version_token(std::str::from_utf8(&out.stdout).map_err(|_| Code::CliUnrecognized)?)
            .map(Some)
            .ok_or(Code::CliUnrecognized)
    }
    pub(super) fn selected(&self, choices: &[Selection]) -> Vec<Outcome> {
        let mut seen = std::collections::HashSet::new();
        choices
            .iter()
            .filter(|s| seen.insert(s.tool))
            .map(|s| self.change_camp(s, Action::Connect))
            .collect()
    }
    pub(super) fn change_camp(&self, selection: &Selection, action: Action) -> Outcome {
        self.try_change(selection, action)
            .unwrap_or_else(|code| Outcome::failure(selection.tool, code))
    }
    fn try_change(&self, selection: &Selection, action: Action) -> Result<Outcome> {
        self.validate_location()?;
        let camp = selection.tool;
        let install = Installation::find(self, &camp.product());
        let tool = self.target(camp, &install)?;
        if action == Action::Connect && format_evidence(tool) == FormatEvidence::Unverified {
            return Err(Code::Unverified);
        }
        if camp == Camp::ClaudeCode {
            return claude::camp_change(self, action, selection);
        }
        if !install.found() && action == Action::Connect {
            return Err(Code::ToolMissing);
        }
        // An earlier desktop-only engine can have registered a second physical source.
        // Each removal rechecks its own receipt under lock. Never follow a merged name.
        let mut restart = false;
        if camp == Camp::GrokBuild && action == Action::Remove {
            let other = if tool == Tool::Cursor {
                Tool::GrokTerminal
            } else {
                Tool::Cursor
            };
            if self.status(other)?.owned == Some(true) {
                let outcome = self.change_file(selection, action, other, &install)?;
                if outcome.state == "failed" {
                    return Ok(outcome);
                }
                restart = outcome.needs_restart;
            }
        }
        let mut outcome = self.change_file(selection, action, tool, &install)?;
        outcome.needs_restart |= restart;
        Ok(outcome)
    }
    fn change_file(
        &self,
        selection: &Selection,
        action: Action,
        tool: Tool,
        install: &Installation,
    ) -> Result<Outcome> {
        let camp = selection.tool;
        let stamp = if selection.confirm_replacement && action == Action::Connect {
            selection
                .fingerprint
                .as_deref()
                .and_then(|s| s.split_once('-'))
                .and_then(|(s, _)| s.parse().ok())
                .ok_or(Code::Changed)?
        } else {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|_| Code::Io)?
                .as_nanos()
        };
        // The legacy preview promises never to create a directory. A screen press may
        // create the documented per-user directory, and retires empty new directories on failure.
        let mut dirs = NewConfigDirs::default();
        if action == Action::Connect && !selection.confirm_replacement {
            dirs.create(self, tool)?;
        }
        let preview = match self.preview(tool, action, stamp) {
            Err(Code::NoEntry | Code::DirectoryMissing) if action == Action::Remove => {
                return Ok(Outcome::success(camp, action, Code::NoEntry, false))
            }
            result => result?,
        };
        let fingerprint = match (format_evidence(tool), install.cli.as_ref()) {
            (FormatEvidence::Staged, Some(cli)) => {
                format!("{}.{}", preview.fingerprint, cli.binding()?)
            }
            _ => preview.fingerprint.clone(),
        };
        if action == Action::Remove && preview.confirmation_required {
            return Err(Code::ForeignEntry);
        }
        if action == Action::Connect {
            if selection.confirm_replacement && selection.fingerprint.as_ref() != Some(&fingerprint)
            {
                return Err(Code::Changed);
            }
            if preview.confirmation_required && !selection.confirm_replacement {
                return Ok(Outcome::confirmation(camp, fingerprint));
            }
        }
        let changed = !preview.changes.is_empty();
        if changed && format_evidence(tool) == FormatEvidence::Staged {
            if let Some(cli) = install
                .cli
                .as_ref()
                .filter(|p| p.trusted || action == Action::Connect)
            {
                let home = cli_process::staging_home()?;
                let verified = self.stage_cli(cli, tool, action, home.path());
                if home.close().is_err() {
                    let mut outcome = Outcome::failure(
                        camp,
                        verified.err().unwrap_or(Code::StagingCleanupFailed),
                    );
                    outcome.diagnostics.push(Code::StagingCleanupFailed);
                    return Ok(outcome);
                }
                verified?;
            } else if action == Action::Connect {
                return Err(Code::CliNotFound);
            }
        }
        self.commit(
            tool,
            action,
            &preview.fingerprint,
            selection.confirm_replacement && action == Action::Connect,
        )?;
        dirs.0.clear();
        let code = match action {
            Action::Remove => Code::Removed,
            Action::Connect if changed => Code::Registered,
            Action::Connect => Code::AlreadyConnected,
        };
        Ok(Outcome::success(
            camp,
            action,
            code,
            changed && tool != Tool::GrokTerminal,
        ))
    }

    // Let the CLI perform its documented operation in an empty user profile. Verify the
    // result before the normal receipt-bearing atomic edit of the person's live file.
    // A process that times out after changing its file can only damage its staging home.
    fn stage_cli(&self, cli: &Program, tool: Tool, action: Action, home: &Path) -> Result<()> {
        let staged = Engine::new(
            home.canonicalize().map_err(|_| Code::Io)?,
            self.exe.clone(),
            "stage",
        );
        let path = staged.path(tool);
        fs::create_dir_all(path.parent().ok_or(Code::InvalidPath)?).map_err(|_| Code::Io)?;
        if action == Action::Remove {
            fs::write(&path, tool.file_snippet(self.executable())).map_err(|_| Code::Io)?;
        }
        let args: &[&str] = match (tool, action) {
            (Tool::GrokTerminal, Action::Connect) => {
                &["mcp", "add", "aphrodite", "--", self.executable()]
            }
            (Tool::GrokTerminal, Action::Remove) => &["mcp", "remove", "aphrodite"],
            (Tool::GeminiCli, Action::Connect) => {
                &["mcp", "add", "-s", "user", "aphrodite", self.executable()]
            }
            (Tool::GeminiCli, Action::Remove) => &["mcp", "remove", "-s", "user", "aphrodite"],
            _ => return Err(Code::InvalidPath),
        };
        let out = cli
            .run_in(self, args, &staged.home, self.cli_timeout, Capture::Command)
            .map_err(|r| r.code)?;
        let status = staged.status(tool)?;
        if let Some(code) = status.error {
            return Err(code);
        }
        match (action, out.status, status.entry_exists, status.points_here) {
            (Action::Connect, Some(0), Some(true), Some(true))
            | (Action::Remove, Some(0), Some(false), _) => Ok(()),
            (Action::Remove, Some(1), Some(false), _) if tool == Tool::GrokTerminal => Ok(()),
            (Action::Connect, _, _, _) => Err(Code::CliAddFailed),
            _ => Err(Code::CliRemoveFailed),
        }
    }
}

// Hold parent handles so a concurrent directory rename cannot redirect cleanup.
#[derive(Default)]
struct NewConfigDirs(Vec<(Dir, std::ffi::OsString, (u64, u64))>);
impl NewConfigDirs {
    fn create(&mut self, e: &Engine, tool: Tool) -> Result<()> {
        use cap_std::fs::{DirBuilder, DirBuilderExt};
        let root = files::root(&e.home)?;
        let relative = e.relative_config(&root, tool)?;
        if files::parent(&root, &relative).is_ok() {
            return Ok(());
        }
        // An arbitrary CODEX_HOME must already exist. Only make directories from the fixed product table.
        if tool == Tool::Codex && e.codex_home != e.home.join(".codex") {
            return Err(Code::DirectoryMissing);
        }
        if e.home.join(&relative) != e.path(tool) {
            return Err(Code::InvalidPath);
        }
        let mut parent = root;
        for name in relative.parent().ok_or(Code::InvalidPath)?.iter() {
            if parent.symlink_metadata(name).is_ok_and(|m| m.is_symlink()) {
                return Err(Code::InvalidPath);
            }
            let mut builder = DirBuilder::new();
            builder.mode(0o700);
            let made = match parent.create_dir_with(name, &builder) {
                Ok(()) => true,
                Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => false,
                Err(_) => return Err(Code::NotWritable),
            };
            let next = parent.open_dir(name).map_err(|_| Code::InvalidPath)?;
            if made {
                self.0
                    .push((parent, name.to_owned(), files::identity(&next)?))
            }
            parent = next;
        }
        Ok(())
    }
}
impl Drop for NewConfigDirs {
    fn drop(&mut self) {
        for (parent, name, id) in self.0.iter().rev() {
            if parent
                .open_dir(name)
                .ok()
                .and_then(|d| files::identity(&d).ok())
                .as_ref()
                == Some(id)
            {
                let _ = parent.remove_dir(name);
            }
        }
    }
}
