//! Only fixed tool names selected by the engine can run. Neither path, environment,
//! working directory nor any argument is accepted from IPC.
use super::Tool;
use super::{claude::CommandResult, spawn::Child, Code, Engine};
use rustix::fs::{access, fcntl_setfl, Access, OFlags};
use serde::Serialize;
use std::io::{BufRead, Write};
use std::{
    ffi::CString,
    fs,
    io::{self, Read},
    os::{
        fd::AsFd,
        unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

#[derive(Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) struct Program {
    pub path: PathBuf,
    #[serde(skip)]
    tool: Tool,
    identity: Identity,
    pub trusted: bool,
    #[serde(skip)]
    interpreter: Vec<(PathBuf, Identity)>,
    #[serde(skip)]
    search_path: Vec<PathBuf>,
    #[serde(skip)]
    interpreter_args: Vec<String>,
}

#[derive(Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Identity {
    device: u64,
    inode: u64,
    size: u64,
    mtime_seconds: i64,
    mtime_nanos: i64,
}
impl From<&fs::Metadata> for Identity {
    fn from(m: &fs::Metadata) -> Self {
        Self {
            device: m.dev(),
            inode: m.ino(),
            size: m.len(),
            mtime_seconds: m.mtime(),
            mtime_nanos: m.mtime_nsec(),
        }
    }
}

fn controlled_component(path: &Path, m: &fs::Metadata) -> bool {
    !m.is_symlink()
        && (m.uid() == unsafe { libc::geteuid() } || m.uid() == 0)
        && m.mode() & 0o022 == 0
        && super::files::acl_controlled(path)
}

// Callers pass a resolved path. Every component, including the filesystem root, matters.
pub(super) fn controlled(path: &Path) -> bool {
    path.is_absolute()
        && path
            .ancestors()
            .all(|p| fs::symlink_metadata(p).is_ok_and(|m| controlled_component(p, &m)))
}

// Check a link's parent before reading its target, including links in directory
// components and directories traversed before ".." in a relative target.
fn trusted_resolution(path: &Path) -> Option<PathBuf> {
    use std::path::Component;
    if !path.is_absolute() {
        return None;
    }
    let mut pending = path.to_owned();
    'links: for _ in 0..=40 {
        let mut current = PathBuf::new();
        let mut parts = pending.components();
        while let Some(part) = parts.next() {
            match part {
                Component::RootDir | Component::Normal(_) => current.push(part),
                Component::ParentDir => {
                    current.pop();
                    continue;
                }
                Component::CurDir => continue,
                _ => return None,
            }
            let meta = fs::symlink_metadata(&current).ok()?;
            if meta.is_symlink() {
                let target = fs::read_link(&current).ok()?;
                current.pop();
                pending = current.join(target).join(parts.as_path());
                continue 'links;
            }
            if !controlled_component(&current, &meta) {
                return None;
            }
        }
        return current.canonicalize().ok();
    }
    None
}

fn safe_to_inspect(e: &Engine, path: &Path, meta: &fs::Metadata) -> bool {
    if path.file_name().and_then(|s| s.to_str()).is_some_and(|s| {
        [".claude.json", "auth.json", ".credentials.json"]
            .iter()
            .any(|name| s.eq_ignore_ascii_case(name))
    }) {
        return false;
    }
    if super::files::exclude_settings((meta.dev(), meta.ino()), &e.claude_settings()).is_err() {
        return false;
    }
    if meta.nlink() == 1 {
        return true;
    }
    super::files::exclude_settings(
        (meta.dev(), meta.ino()),
        &[
            e.codex_home.join("auth.json"),
            e.home.join(".claude/.credentials.json"),
        ],
    )
    .is_ok()
}

impl Identity {
    fn object_path(&self) -> Option<PathBuf> {
        let path = PathBuf::from(format!("/.vol/{}/{}", self.device, self.inode));
        fs::metadata(&path)
            .is_ok_and(|m| Self::from(&m) == *self)
            .then_some(path)
    }
    fn open(&self, e: &Engine, path: &Path) -> super::Result<fs::File> {
        let file = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(path)
            .map_err(|_| Code::Changed)?;
        let m = file.metadata().map_err(|_| Code::Changed)?;
        if Self::from(&m) != *self || !safe_to_inspect(e, path, &m) {
            return Err(Code::Changed);
        }
        Ok(file)
    }
}

impl Program {
    fn at(e: &Engine, tool: Tool, selected: PathBuf) -> Option<Self> {
        let path = selected.canonicalize().ok()?;
        let m = fs::metadata(&path).ok()?;
        if !m.is_file()
            || access(&path, Access::EXEC_OK).is_err()
            || path.to_str()?.contains(char::is_control)
        {
            return None;
        }
        let search_path = selected
            .parent()
            .into_iter()
            .chain(
                [
                    "/usr/bin",
                    "/bin",
                    "/usr/sbin",
                    "/sbin",
                    "/opt/homebrew/bin",
                    "/usr/local/bin",
                ]
                .map(Path::new),
            )
            .filter_map(trusted_resolution)
            .filter(|dir| dir.to_str().is_some())
            .collect::<Vec<_>>();
        let mut program = Self {
            tool,
            identity: (&m).into(),
            trusted: trusted_resolution(&selected).as_ref() == Some(&path)
                && safe_to_inspect(e, &path, &m),
            path,
            interpreter: vec![],
            interpreter_args: vec![],
            search_path,
        };
        if program.trusted {
            program.trusted = program.check_interpreter(e).is_some();
        }
        Some(program)
    }

    fn check_interpreter(&mut self, e: &Engine) -> Option<()> {
        // Only inspect trusted files. A native binary has no shebang.
        let mut prefix = Vec::new();
        std::io::BufReader::new(self.identity.open(e, &self.path).ok()?.take(512))
            .read_until(b'\n', &mut prefix)
            .ok()?;
        let Some(line) = prefix.strip_prefix(b"#!") else {
            return Some(());
        };
        let mut words = std::str::from_utf8(line).ok()?.split_ascii_whitespace();
        let interpreter = Path::new(words.next()?);
        if !interpreter.is_absolute() {
            return None;
        }
        let pinned = self.pin_interpreter(e, interpreter)?;
        let env = fs::metadata("/usr/bin/env").ok()?;
        if pinned == (env.dev(), env.ino()) {
            let name = words.next()?;
            if name.starts_with('-') || name.contains(['/', '=']) || words.next().is_some() {
                return None;
            }
            let selected = self
                .search_path
                .iter()
                .map(|dir| dir.join(name))
                .find(|p| access(p, Access::EXEC_OK).is_ok())?;
            self.pin_interpreter(e, &selected)?;
        } else {
            self.interpreter_args.extend(words.map(str::to_owned));
        }
        Some(())
    }

    fn pin_interpreter(&mut self, e: &Engine, selected: &Path) -> Option<(u64, u64)> {
        let path = trusted_resolution(selected)?;
        let m = fs::metadata(&path).ok()?;
        if !m.is_file() || access(&path, Access::EXEC_OK).is_err() {
            return None;
        }
        if path.to_str().is_none() || !safe_to_inspect(e, &path, &m) {
            return None;
        }
        // A PATH-resolved interpreter must itself be a native Darwin image. An env
        // wrapper must not introduce a second shebang lookup or shell fallback.
        let mut magic = [0; 4];
        Identity::from(&m)
            .open(e, &path)
            .ok()?
            .read_exact(&mut magic)
            .ok()?;
        let native = [u32::from_be_bytes(magic), u32::from_le_bytes(magic)]
            .iter()
            .any(|m| matches!(m, 0xfeedface | 0xfeedfacf | 0xcafebabe | 0xcafebabf));
        if !native {
            return None;
        }
        self.interpreter.push((path, (&m).into()));
        Some((m.dev(), m.ino()))
    }

    pub fn find(engine: &Engine) -> Option<Self> {
        Self::for_tool(engine, Tool::ClaudeCode)
    }

    pub fn for_tool(engine: &Engine, tool: Tool) -> Option<Self> {
        let name = match tool {
            Tool::ClaudeCode => "claude",
            Tool::Codex => "codex",
            Tool::GrokTerminal => "grok",
            Tool::Cursor => "cursor",
            Tool::Antigravity => "agy",
            Tool::GeminiCli => "gemini",
            _ => return None,
        };
        engine
            .cli_dirs
            .iter()
            .chain(&engine.claude_dirs)
            .chain(
                engine
                    .grok_bin
                    .iter()
                    .filter(|_| tool == Tool::GrokTerminal),
            )
            .filter(|dir| dir.is_absolute())
            .find_map(|dir| Self::at(engine, tool, dir.join(name)))
    }

    pub fn binding(&self) -> Result<String, Code> {
        serde_json::to_vec(&(
            self,
            &self.interpreter,
            &self.interpreter_args,
            &self.search_path,
        ))
        .map(super::hash)
        .map_err(|_| Code::InvalidPath)
    }

    pub fn run(&self, engine: &Engine, args: &[&str]) -> Result<Output, CommandResult> {
        self.run_in(
            engine,
            args,
            &engine.home,
            engine.cli_timeout,
            Capture::Command,
        )
    }

    pub(super) fn run_in(
        &self,
        engine: &Engine,
        args: &[&str],
        home: &Path,
        timeout: Duration,
        mode: Capture,
    ) -> Result<Output, CommandResult> {
        if !self.trusted {
            return Err(Code::CliUntrusted.into());
        }
        let path = std::env::join_paths(&self.search_path).map_err(|_| Code::InvalidPath)?;
        let cwd = private_cwd(&user_temp()?)?;
        let script = self.identity.open(engine, &self.path)?;
        let interpreter = self.interpreter.last();
        let (image_path, image_id) = interpreter
            .map(|(p, id)| (p, id))
            .unwrap_or((&self.path, &self.identity));
        let native = interpreter
            .map(|_| image_id.open(engine, image_path))
            .transpose()?;
        // Darwin spawn takes a pathname. volfs provides a stable object name on
        // supporting volumes. The open file keeps its inode from being recycled.
        // Observed on macOS arm64, 2026-11-27: native Claude Code 2.1.327 launched by
        // file ID with a clean environment. A missing name exited 1 with empty stdout
        // and one missing-name stderr line; the registered aphrodite exited 0 with empty stderr.
        let object = image_id.object_path();
        let launch_path = object.as_ref().unwrap_or(image_path);
        let script_object = interpreter.and_then(|_| self.identity.object_path());
        let script_path = script_object.as_deref().unwrap_or(Path::new("/dev/fd/3"));
        let launch_path = CString::new(launch_path.as_os_str().as_encoded_bytes())
            .map_err(|_| Code::InvalidPath)?;
        let npm_entry = interpreter.is_some()
            && image_path.file_name().is_some_and(|name| name == "node")
            && self.interpreter_args.is_empty()
            && matches!(self.tool, Tool::Codex | Tool::GeminiCli)
            && self
                .path
                .extension()
                .is_some_and(|ext| ext == "js" || ext == "mjs");
        let mut words = vec![image_path.as_os_str().as_encoded_bytes()];
        words.extend(self.interpreter_args.iter().map(|s| s.as_bytes()));
        if npm_entry {
            words.extend(
                [
                    "--input-type=module",
                    "--eval",
                    include_str!("node_entry.mjs"),
                    "--",
                ]
                .map(str::as_bytes),
            );
            words.push(self.path.as_os_str().as_encoded_bytes());
        } else if interpreter.is_some() {
            words.push(script_path.as_os_str().as_encoded_bytes());
        }
        words.extend(args.iter().map(|a| a.as_bytes()));
        let argv = words
            .into_iter()
            .map(CString::new)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| Code::InvalidPath)?;
        let mut env = vec![];
        for (key, value) in [
            ("HOME", Some(home.as_os_str())),
            (
                "CODEX_HOME",
                (self.tool == Tool::Codex && home == engine.home)
                    .then_some(engine.codex_home.as_os_str()),
            ),
            ("PATH", Some(path.as_os_str())),
            ("LC_ALL", Some("C".as_ref())),
            ("NO_COLOR", Some("1".as_ref())),
            ("COLUMNS", Some("32767".as_ref())),
            (
                "CLAUDE_CONFIG_DIR",
                if self.tool == Tool::ClaudeCode && home == engine.home {
                    engine.profile()?.map(std::ffi::OsStr::new)
                } else {
                    None
                },
            ),
        ] {
            if let Some(value) = value {
                let bytes = [key.as_bytes(), b"=", value.as_encoded_bytes()].concat();
                env.push(CString::new(bytes).map_err(|_| Code::InvalidPath)?);
            }
        }
        let cwd_path = CString::new(cwd.path().as_os_str().as_encoded_bytes())
            .map_err(|_| Code::InvalidPath)?;
        let (child, out, err, input) = Child::start(
            &launch_path,
            &argv,
            &env,
            &cwd_path,
            interpreter
                .filter(|_| npm_entry || script_object.is_none())
                .map(|_| &script),
            || {
                if Self::for_tool(engine, self.tool).as_ref() != Some(self) {
                    return Err(Code::Changed);
                }
                let image = native.as_ref().unwrap_or(&script);
                if Identity::from(&image.metadata().map_err(|_| Code::Changed)?) != *image_id {
                    return Err(Code::Changed);
                }
                Ok(())
            },
        )?;
        capture(&child, out, err, timeout, mode, input)
            .map_err(|code| CommandResult::new(code, child.terminate()))
    }
}

// Ask Darwin for the user's temporary folder even if the GUI inherited a project TMPDIR.
fn user_temp() -> Result<PathBuf, Code> {
    use std::os::unix::ffi::OsStrExt;
    let mut buf = [0u8; libc::PATH_MAX as usize];
    let len = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            buf.as_mut_ptr().cast(),
            buf.len(),
        )
    };
    if len < 2 || len > buf.len() {
        return Err(Code::InvalidPath);
    }
    Ok(PathBuf::from(std::ffi::OsStr::from_bytes(&buf[..len - 1])))
}

pub(super) fn private_cwd(parent: &Path) -> Result<tempfile::TempDir, Code> {
    private_temp(parent, "aphrodite-mcp-")
}
pub(super) fn staging_home() -> Result<tempfile::TempDir, Code> {
    private_temp(&user_temp()?, "aphrodite-registration-")
}
fn private_temp(parent: &Path, prefix: &str) -> Result<tempfile::TempDir, Code> {
    let parent = parent.canonicalize().map_err(|_| Code::InvalidPath)?;
    if !controlled(&parent) {
        return Err(Code::InvalidPath);
    }
    for ancestor in parent.ancestors() {
        for name in [
            ".mcp.json",
            ".git",
            ".claude",
            ".grok",
            ".gemini",
            ".codex",
            ".cursor",
            ".agents",
            "AGENTS.md",
            "CLAUDE.md",
            "CLAUDE.local.md",
        ] {
            match fs::symlink_metadata(ancestor.join(name)) {
                Err(e) if e.kind() == io::ErrorKind::NotFound => (),
                _ => return Err(Code::InvalidPath),
            }
        }
    }
    tempfile::Builder::new()
        .prefix(prefix)
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(parent)
        .map_err(|_| Code::Io)
}

pub(super) struct Output {
    pub status: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Capture {
    Command,
    ClaudeUsage,
    CodexLimits,
}

const LIMIT: usize = 64 * 1024;
struct Pipe<R> {
    reader: R,
    eof: bool,
}
impl<R: AsFd + Read> Pipe<R> {
    fn new(reader: R) -> Result<Self, Code> {
        fcntl_setfl(&reader, OFlags::NONBLOCK).map_err(|_| Code::Io)?;
        Ok(Self { reader, eof: false })
    }
    fn read(&mut self, append: impl FnOnce(&[u8]) -> Result<(), Code>) -> Result<bool, Code> {
        if self.eof {
            return Ok(false);
        }
        let mut buf = [0; 8192];
        match self.reader.read(&mut buf) {
            Ok(0) => self.eof = true,
            Ok(n) => {
                append(&buf[..n])?;
                return Ok(true);
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                ()
            }
            Err(_) => return Err(Code::Io),
        }
        Ok(false)
    }
}

fn append_bounded(data: &mut Vec<u8>, chunk: &[u8]) -> Result<(), Code> {
    if data.len() + chunk.len() > LIMIT {
        return Err(Code::CliOutputLimit);
    }
    data.extend_from_slice(chunk);
    Ok(())
}

fn capture(
    child: &Child,
    stdout: io::PipeReader,
    stderr: io::PipeReader,
    timeout: Duration,
    mode: Capture,
    input: io::PipeWriter,
) -> Result<Output, Code> {
    let deadline = Instant::now() + timeout;
    let mut stdout = Pipe::new(stdout)?;
    let mut stderr = Pipe::new(stderr)?;
    let mut rpc = (mode == Capture::CodexLimits).then_some(input);
    let mut usage = (mode == Capture::ClaudeUsage).then(super::limits::UsageEvents::default);
    let (mut out_data, mut err_data) = (Vec::new(), Vec::new());
    let mut group_ended = false;
    let mut consumed = 0;
    let mut initialized = false;
    if let Some(input) = &mut rpc {
        input.write_all(b"{\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"aphrodite\",\"version\":\"1\"}}}\n").map_err(|_| Code::CliGetFailed)?;
    }
    loop {
        if Instant::now() >= deadline {
            return Err(Code::CliTimeout);
        }
        let out = stdout.read(|chunk| match &mut usage {
            Some(events) => events.push(chunk),
            None => append_bounded(&mut out_data, chunk),
        })?;
        let err = stderr.read(|chunk| append_bounded(&mut err_data, chunk))?;
        if let Some(input) = &mut rpc {
            while let Some(end) = out_data[consumed..].iter().position(|b| *b == b'\n') {
                let frame = &out_data[consumed..consumed + end];
                consumed += end + 1;
                #[derive(serde::Deserialize)]
                struct Reply {
                    id: Option<u64>,
                    result: Option<serde::de::IgnoredAny>,
                }
                let reply: Reply =
                    serde_json::from_slice(frame).map_err(|_| Code::CliUnrecognized)?;
                match (initialized, reply.id) {
                    (false, Some(1)) if reply.result.is_some() => {
                        input.write_all(b"{\"method\":\"initialized\"}\n{\"id\":2,\"method\":\"account/rateLimits/read\",\"params\":{}}\n").map_err(|_| Code::CliGetFailed)?;
                        initialized = true;
                    }
                    (true, Some(2)) if reply.result.is_some() => {
                        let response = frame.to_vec();
                        child.terminate();
                        return Ok(Output {
                            status: Some(0),
                            stdout: response,
                            stderr: vec![],
                        });
                    }
                    (_, Some(_)) => return Err(Code::CliGetFailed),
                    _ => (),
                }
            }
        }
        // Keep the child waitable until both pipes close, including on timeout.
        if rpc.is_some() && stdout.eof {
            return Err(Code::CliGetFailed);
        }
        if !group_ended && !out && !err && child.exited()? {
            child.kill_group();
            group_ended = true;
        }
        if group_ended && stdout.eof && stderr.eof {
            // Finish parsing before reaping so an error can still terminate the owned group.
            let stdout = match usage {
                Some(events) => events.finish()?,
                None => out_data,
            };
            let status = child.wait(0)?.and_then(|s| s.code());
            return Ok(Output {
                status,
                stdout,
                stderr: err_data,
            });
        }
        if !out && !err {
            thread::sleep(Duration::from_millis(5));
        }
    }
}

// A bundle's version is read passively. Use the verified regular file, cap both size
// and read, and never follow a replacement link or open a tool credential store.
pub(super) fn bundle_version(e: &Engine, app: &Path) -> Option<String> {
    let path = trusted_resolution(&app.join("Contents/Info.plist"))?;
    if !path.starts_with(trusted_resolution(app)?) {
        return None;
    }
    let meta = fs::metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > 512 * 1024 || !safe_to_inspect(e, &path, &meta) {
        return None;
    }
    let mut bytes = Vec::new();
    Identity::from(&meta)
        .open(e, &path)
        .ok()?
        .take(512 * 1024 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() > 512 * 1024 {
        return None;
    }
    let plist = plist::Value::from_reader(io::Cursor::new(bytes)).ok()?;
    Some(
        plist
            .as_dictionary()?
            .get("CFBundleShortVersionString")?
            .as_string()?
            .to_owned(),
    )
}
