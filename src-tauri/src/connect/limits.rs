//! Limit reads have their own process budget and never participate in discovery or the write gate.
use super::{
    camps::Camp,
    cli_process::{Capture, Program},
    Code, Engine, Result, Tool,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

const DEADLINE: Duration = Duration::from_secs(45);
const FLOOR: Duration = Duration::from_secs(60);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Row {
    kind: String,
    scope: Option<String>,
    surface: Option<String>,
    percent: f64,
    resets_at: Option<String>,
    window_duration_mins: Option<u32>,
}
#[derive(Deserialize)]
struct Name {
    display_name: String,
}
#[derive(Deserialize)]
struct Scope {
    model: Option<Name>,
    surface: Option<Name>,
}
#[derive(Deserialize)]
struct ClaudeRow {
    kind: String,
    scope: Option<Scope>,
    percent: f64,
    resets_at: Option<String>,
}
#[derive(Deserialize)]
struct Meters {
    limits: Option<Vec<ClaudeRow>>,
}
#[derive(Deserialize)]
struct Report {
    rate_limits: Option<Meters>,
}
#[derive(Deserialize)]
struct Event {
    #[serde(rename = "type")]
    kind: String,
    usage_report: Option<Report>,
}

// A verbose init event can enumerate hundreds of KiB of skills and tools. Bound
// one JSON line at 1 MiB and the entire stdout at 8 MiB, including its delimiters.
const MAX_EVENT: usize = 1024 * 1024;
const MAX_STREAM: usize = 8 * MAX_EVENT;

#[derive(Default)]
pub(super) struct UsageEvents {
    line: Vec<u8>,
    report: Option<Vec<u8>>,
    total: usize,
}
impl UsageEvents {
    pub fn push(&mut self, chunk: &[u8]) -> Result<()> {
        self.total += chunk.len();
        if self.total > MAX_STREAM {
            return Err(Code::CliOutputLimit);
        }
        for part in chunk.split_inclusive(|&b| b == b'\n') {
            let line = part.strip_suffix(b"\n");
            let bytes = line.unwrap_or(part);
            if self.line.len() + bytes.len() > MAX_EVENT {
                return Err(Code::CliOutputLimit);
            }
            self.line.extend_from_slice(bytes);
            if line.is_some() {
                self.end_event()?;
            }
        }
        Ok(())
    }
    fn end_event(&mut self) -> Result<()> {
        #[derive(Deserialize)]
        struct Header {
            #[serde(rename = "type")]
            kind: String,
            usage_report: Option<serde::de::IgnoredAny>,
        }
        if !self.line.is_empty() && self.report.is_none() {
            let event: Header =
                serde_json::from_slice(&self.line).map_err(|_| Code::CliUnrecognized)?;
            if event.kind == "assistant" && event.usage_report.is_some() {
                self.report = Some(std::mem::take(&mut self.line));
            }
        }
        self.line.clear();
        Ok(())
    }
    pub fn finish(mut self) -> Result<Vec<u8>> {
        self.end_event()?;
        Ok(self.report.unwrap_or_default())
    }
}

fn display_text(s: &str) -> bool {
    !s.is_empty() && s.chars().count() <= 128 && !s.contains(char::is_control) && !s.contains('@')
}
pub(super) fn claude_rows(bytes: &[u8]) -> Result<Vec<Row>> {
    for line in bytes.split(|&b| b == b'\n').filter(|l| !l.is_empty()) {
        let event: Event = serde_json::from_slice(line).map_err(|_| Code::CliUnrecognized)?;
        if event.kind != "assistant" {
            continue;
        }
        let Some(report) = event.usage_report else {
            continue;
        };
        let rows = report
            .rate_limits
            .and_then(|r| r.limits)
            .ok_or(Code::CliGetFailed)?;
        return rows
            .into_iter()
            .map(|r| {
                let (model, surface) = r.scope.map_or((None, None), |s| {
                    (
                        s.model.map(|m| m.display_name),
                        s.surface.map(|s| s.display_name),
                    )
                });
                if !(0.0..=100.0).contains(&r.percent)
                    || !display_text(&r.kind)
                    || model.iter().chain(&surface).any(|s| !display_text(s))
                    || r.resets_at
                        .as_ref()
                        .is_some_and(|s| s.len() > 40 || plist::Date::from_xml_format(s).is_err())
                {
                    return Err(Code::CliUnrecognized);
                }
                Ok(Row {
                    kind: r.kind,
                    scope: model.or_else(|| surface.clone()),
                    surface,
                    percent: r.percent,
                    resets_at: r.resets_at,
                    window_duration_mins: None,
                })
            })
            .collect();
    }
    Err(Code::CliGetFailed)
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Window {
    used_percent: f64,
    window_duration_mins: u32,
    resets_at: Option<i64>,
}
#[derive(Deserialize)]
struct Windows {
    primary: Option<Window>,
    secondary: Option<Window>,
}
#[derive(Deserialize)]
struct CodexResult {
    #[serde(rename = "rateLimits")]
    rate_limits: Windows,
}
#[derive(Deserialize)]
struct Response {
    id: u64,
    result: CodexResult,
}

pub(super) fn codex_rows(bytes: &[u8]) -> Result<Vec<Row>> {
    let response: Response = serde_json::from_slice(bytes).map_err(|_| Code::CliUnrecognized)?;
    if response.id != 2 {
        return Err(Code::CliUnrecognized);
    }
    let w = response.result.rate_limits;
    w.primary
        .into_iter()
        .chain(w.secondary)
        .map(|w| {
            if w.window_duration_mins == 0
                || !(0.0..=100.0).contains(&w.used_percent)
                || w.resets_at
                    .is_some_and(|s| !(0..=253402300799).contains(&s))
            {
                return Err(Code::CliUnrecognized);
            }
            Ok(Row {
                kind: "window".into(),
                scope: None,
                surface: None,
                percent: w.used_percent,
                resets_at: w.resets_at.map(|s| {
                    plist::Date::from(UNIX_EPOCH + Duration::from_secs(s as u64)).to_xml_format()
                }),
                window_duration_mins: Some(w.window_duration_mins),
            })
        })
        .collect()
}

pub(super) fn read(e: &Engine, tool: Tool) -> Result<Vec<Row>> {
    let cli = Program::for_tool(e, tool).ok_or(Code::CliNotFound)?;
    let (args, mode): (&[&str], _) = match tool {
        Tool::ClaudeCode => (
            &[
                "-p",
                "/usage",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
                "--safe-mode",
                "--strict-mcp-config",
                "--mcp-config",
                r#"{"mcpServers":{}}"#,
                "--setting-sources",
                "user",
            ],
            Capture::ClaudeUsage,
        ),
        Tool::Codex => (&["app-server"], Capture::CodexLimits),
        _ => return Err(Code::CliUnrecognized),
    };
    if mode == Capture::CodexLimits
        && !e
            .codex_home
            .canonicalize()
            .is_ok_and(|p| p.starts_with(&e.home))
    {
        return Err(Code::InvalidPath);
    }
    let output = cli
        .run_in(e, args, &e.home, DEADLINE, mode)
        .map_err(|err| err.code)?;
    if output.status != Some(0) {
        return Err(Code::CliGetFailed);
    }
    if mode == Capture::CodexLimits {
        codex_rows(&output.stdout)
    } else {
        claude_rows(&output.stdout)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    None,
    Reading,
    Rows,
    Unreadable,
}
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reading {
    tool: Camp,
    state: Phase,
    rows: Vec<Row>,
    as_of: Option<u64>,
    code: Option<Code>,
}
impl Reading {
    fn empty(tool: Camp) -> Self {
        Self {
            tool,
            state: Phase::None,
            rows: vec![],
            as_of: None,
            code: None,
        }
    }
}
struct Slot {
    since: Instant,
    reading: Reading,
}
#[derive(Default, Clone)]
pub struct Cache(Arc<Mutex<HashMap<Camp, Slot>>>);

impl Cache {
    pub(super) fn request(
        &self,
        camp: Camp,
        refresh: bool,
        query: impl FnOnce(Tool) -> Result<Vec<Row>> + Send + 'static,
    ) -> Reading {
        let tool = match camp {
            Camp::ClaudeCode => Tool::ClaudeCode,
            Camp::Codex => Tool::Codex,
            _ => return Reading::empty(camp),
        };
        let mut slots = self.0.lock().unwrap();
        if let Some(slot) = slots.get(&camp) {
            if !refresh || slot.reading.state == Phase::Reading || slot.since.elapsed() < FLOOR {
                return slot.reading.clone();
            }
        } else if !refresh {
            return Reading::empty(camp);
        }
        let slot = slots.entry(camp).or_insert_with(|| Slot {
            since: Instant::now(),
            reading: Reading::empty(camp),
        });
        slot.since = Instant::now();
        slot.reading.state = Phase::Reading;
        slot.reading.code = None;
        let snapshot = slot.reading.clone();
        let cache = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| query(tool)))
                .unwrap_or(Err(Code::WorkerFailed));
            let mut slots = cache.0.lock().unwrap();
            let reading = &mut slots.get_mut(&camp).unwrap().reading;
            match result {
                Ok(rows) => {
                    reading.state = Phase::Rows;
                    reading.rows = rows;
                    reading.as_of = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .ok()
                        .map(|d| d.as_secs());
                }
                Err(code) => {
                    reading.state = Phase::Unreadable;
                    reading.code = Some(code);
                }
            }
        });
        snapshot
    }
}
pub(super) fn request<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    camp: Camp,
    refresh: bool,
    cache: &Cache,
) -> Reading {
    cache.request(camp, refresh, move |tool| {
        read(&super::commands::runtime(app, false)?, tool)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        mpsc,
    };

    #[test]
    fn concurrent_requests_return_immediately_and_failed_refresh_keeps_the_last_good_rows() {
        let cache = Cache::default();
        let count = Arc::new(AtomicUsize::new(0));
        let (release, wait) = mpsc::channel();
        let calls = count.clone();
        let first = cache.request(Camp::Codex, true, move |_| {
            calls.fetch_add(1, Ordering::SeqCst);
            wait.recv_timeout(Duration::from_secs(3)).unwrap();
            codex_rows(include_bytes!(
                "../../../tests/fixtures/connect-camps/codex-limits.jsonl"
            ))
        });
        assert!(matches!(first.state, Phase::Reading));
        let unexpected = |_| panic!("unexpected query");
        assert!(matches!(
            cache.request(Camp::Codex, true, unexpected).state,
            Phase::Reading
        ));
        release.send(()).unwrap();
        let wait_for = |state| {
            let deadline = Instant::now() + Duration::from_secs(3);
            loop {
                let snapshot = cache.request(Camp::Codex, false, unexpected);
                if snapshot.state == state {
                    break snapshot;
                }
                assert!(Instant::now() < deadline);
                std::thread::sleep(Duration::from_millis(5));
            }
        };
        let good = wait_for(Phase::Rows);
        assert_eq!(count.load(Ordering::SeqCst), 1);
        assert!(matches!(
            cache.request(Camp::Codex, true, unexpected).state,
            Phase::Rows
        ));
        cache.0.lock().unwrap().get_mut(&Camp::Codex).unwrap().since -= FLOOR;
        let refreshing = cache.request(Camp::Codex, true, |_| Err(Code::CliTimeout));
        assert!(matches!(refreshing.state, Phase::Reading));
        let failed = wait_for(Phase::Unreadable);
        assert_eq!(failed.code, Some(Code::CliTimeout));
        for snapshot in [refreshing, failed] {
            assert_eq!(snapshot.as_of, good.as_of);
            assert_eq!(snapshot.rows.len(), good.rows.len());
        }
        for tool in [
            Camp::GrokBuild,
            Camp::Antigravity,
            Camp::GeminiCli,
            Camp::ClaudeDesktop,
        ] {
            assert!(matches!(
                cache.request(tool, true, unexpected).state,
                Phase::None
            ));
        }
    }

    #[test]
    fn stream_discards_completed_inventory_and_counts_bytes_after_the_report() {
        let mut events = UsageEvents::default();
        let header = br#"{"type":"system"}"#;
        let mut inventory = header.to_vec();
        inventory.resize(MAX_EVENT, b' ');
        inventory.push(b'\n');
        events.push(&inventory).unwrap();
        assert!(events.line.is_empty());
        assert!(events.report.is_none());

        let report = br#"{"type":"assistant","usage_report":{"rate_limits":{"limits":[]}}}"#;
        for byte in report {
            events.push(std::slice::from_ref(byte)).unwrap();
        }
        events.push(b"\n").unwrap();
        assert_eq!(events.report.as_deref(), Some(report.as_slice()));
        while events.total + inventory.len() <= MAX_STREAM {
            events.push(&inventory).unwrap();
        }
        let remaining = MAX_STREAM - events.total;
        events.push(&inventory[..remaining]).unwrap();
        assert_eq!(events.total, 8 * 1024 * 1024);
        assert_eq!(events.push(b"\n"), Err(Code::CliOutputLimit));
    }

    #[test]
    fn nullable_and_malformed_reports_are_distinct_from_valid_empty_meters() {
        for bytes in [
            b"{}".as_slice(),
            b"[]",
            b"not json",
            br#"{"type":"assistant","usage_report":{"rate_limits":null}}"#,
        ] {
            assert!(claude_rows(bytes).is_err());
        }
        assert_eq!(
            claude_rows(br#"{"type":"assistant","usage_report":{"rate_limits":{"limits":[]}}}"#)
                .unwrap()
                .len(),
            0
        );
        assert_eq!(
            codex_rows(br#"{"id":2,"result":{"rateLimits":{"primary":null,"secondary":null}}}"#)
                .unwrap()
                .len(),
            0
        );
        assert!(codex_rows(br#"{"id":1,"result":{"rateLimits":{}}}"#).is_err());
        assert!(codex_rows(br#"{"id":2,"result":{"rateLimits":{"secondary":{"usedPercent":150,"windowDurationMins":15}}}}"#).is_err());
    }
}
