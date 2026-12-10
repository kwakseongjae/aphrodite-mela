//! Reading someone else's site (0.3-H4). Its page, its stylesheets and, when the person brings the page in, its pictures and
//! fonts. Each one goes through the one checked fetch path (references/fetch.rs) and is held to one operation's budgets and
//! deadline. Every command here is the person's: the main window with the shell credential, as in import.rs, or else
//! `person_only`. No agent route, tool or table row reaches any of them. What comes back is bytes, and the import engine
//! decodes them (src/site/). Pictures and fonts stay in this process's memory until the page lands, so nothing is written
//! while the person is only looking.
use crate::import::ImportState;
use super::fetch::{Got, Operation, Purpose, Refusal, Want};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Manager, WebviewWindow};
use tokio::time::Instant;

type Code = &'static str;
/// How long what one reading brought is kept to look at and to land, from its start.
const KEPT: Duration = Duration::from_secs(300);
/// Readings held at once; a new one lets the oldest go. Each holds at most one operation's bytes (40 MiB for a page brought in).
const LIVE: usize = 2;

struct Session {
    id: String,
    op: Operation,
    until: Instant,
    files: Mutex<HashMap<String, Arc<Vec<u8>>>>,
}

#[derive(Default)]
pub struct SiteState(Mutex<VecDeque<Arc<Session>>>);

impl Session {
    fn new(purpose: Purpose, now: Instant) -> Arc<Self> {
        Arc::new(Self { id: crate::agent::random_token(), op: Operation::new(purpose, now), until: now + KEPT, files: Mutex::default() })
    }
}

impl SiteState {
    #[cfg(test)]
    fn open(&self, purpose: Purpose, now: Instant) -> Arc<Session> {
        let session = Session::new(purpose, now);
        self.keep(session.clone(), now);
        session
    }

    /// Holds a reading whose page has come; the oldest is let go only now, so a refused address never ends one.
    fn keep(&self, session: Arc<Session>, now: Instant) {
        let mut live = self.0.lock().unwrap();
        live.retain(|s| s.until > now);
        while live.len() >= LIVE {
            live.pop_front();
        }
        live.push_back(session);
    }

    /// A reading within its five minutes. Every one that has ended is let go here, so its bytes are not held until the next reading.
    fn get(&self, id: &str, now: Instant) -> Result<Arc<Session>, Code> {
        let mut live = self.0.lock().unwrap();
        live.retain(|s| s.until > now);
        live.iter().find(|s| s.id == id).cloned().ok_or("no_session")
    }

    fn close(&self, id: &str) {
        self.0.lock().unwrap().retain(|s| s.id != id);
    }
}

fn agent<R: tauri::Runtime>(window: &WebviewWindow<R>) -> String {
    format!("Aphrodite/{}", window.app_handle().package_info().version)
}

fn text(got: &Got) -> Value {
    json!({
        "address": got.asked.as_str(),
        "finalAddress": got.url.as_str(),
        "mime": got.mime,
        "charset": got.charset,
        "body": crate::image_library::base64_encode(&got.bytes),
    })
}

/// Starts a reading with its page. A refused address answers with its code before any request.
#[tauri::command]
pub async fn site_open<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, address: String, purpose: Purpose) -> Result<Value, Code> {
    import.shell(&window, &shell)?;
    let now = Instant::now();
    let session = Session::new(purpose, now);
    let got = session.op.take_web(&address, Want::Page, agent(&window)).await.map_err(Refusal::code)?;
    let mut page = text(&got);
    page["session"] = json!(session.id);
    state.keep(session, now);
    Ok(page)
}

/// One stylesheet of the reading, as bytes with its header's charset.
#[tauri::command]
pub async fn site_style<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, session: String, address: String) -> Result<Value, Code> {
    import.shell(&window, &shell)?;
    let session = state.get(&session, Instant::now())?;
    let got = session.op.take_web(&address, Want::Style, agent(&window)).await.map_err(Refusal::code)?;
    Ok(text(&got))
}

/// One picture or font of a page being brought in, kept in memory by the hash of its bytes.
#[tauri::command]
pub async fn site_file<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, session: String, address: String) -> Result<Value, Code> {
    import.shell(&window, &shell)?;
    let session = state.get(&session, Instant::now())?;
    let got = session.op.take_web(&address, Want::File, agent(&window)).await.map_err(Refusal::code)?;
    let sha = format!("{:x}", Sha256::digest(&got.bytes));
    let bytes = got.bytes.len();
    session.files.lock().unwrap().insert(sha.clone(), Arc::new(got.bytes));
    Ok(json!({"address": got.asked.as_str(), "finalAddress": got.url.as_str(), "sha": sha, "mime": got.mime, "bytes": bytes}))
}

/// A picture or font of the reading, to show the page before anything is recorded.
#[tauri::command]
pub fn site_media<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, session: String, sha: String) -> Result<tauri::ipc::Response, Code> {
    import.shell(&window, &shell)?;
    let session = state.get(&session, Instant::now())?;
    let files = session.files.lock().unwrap();
    Ok(tauri::ipc::Response::new(files.get(&sha).ok_or("missing")?.to_vec()))
}

/// As the page lands: each file it keeps is staged privately with a receipt, published or let go by `site_finish`.
#[tauri::command]
pub async fn site_stage<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, session: String, shas: Vec<String>) -> Result<Vec<crate::board::ImportAsset>, String> {
    import.shell(&window, &shell)?;
    let session = state.get(&session, Instant::now())?;
    let files = {
        let held = session.files.lock().unwrap();
        shas.iter().map(|sha| held.get(sha).cloned().ok_or("missing")).collect::<Result<Vec<_>, Code>>()?
    };
    let base = window.path().app_data_dir().map_err(|_| "io")?;
    crate::disk::write(move || {
        files.iter().map(|bytes| crate::board::stage_page_asset(&base, &bytes[..], bytes.len() as u64).map_err(String::from)).collect()
    }).await
}

/// Settles the receipts of a landing (or of one that failed) and lets the reading go.
#[tauri::command]
pub async fn site_finish<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, session: String, receipts: Vec<(String, bool)>) -> Result<(), String> {
    import.shell(&window, &shell)?;
    state.close(&session);
    if receipts.is_empty() {
        return Ok(());
    }
    let base = window.path().app_data_dir().map_err(|_| "io")?;
    crate::disk::write(move || {
        crate::board::sweep_imports(&base);
        crate::board::finish_imports(&base, receipts)
    }).await
}

#[tauri::command]
pub fn site_close<R: tauri::Runtime>(window: WebviewWindow<R>, import: tauri::State<'_, ImportState>, state: tauri::State<'_, SiteState>, shell: String, session: String) -> Result<(), Code> {
    import.shell(&window, &shell)?;
    state.close(&session);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};

    fn app() -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>, WebviewWindow<MockRuntime>) {
        let app = mock_builder()
            .manage(ImportState::new("shell".into()))
            .manage(SiteState::default())
            .build(mock_context(noop_assets()))
            .unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let other = tauri::WebviewWindowBuilder::new(&app, "other", Default::default()).build().unwrap();
        (app, main, other)
    }

    #[test]
    fn every_site_command_is_the_person_s_main_window_with_the_shell_credential() {
        let (app, main, other) = app();
        let live = app.state::<SiteState>();
        tauri::async_runtime::block_on(async {
            // Addresses a reading refuses before DNS, so a missing gate shows as a code here and never as a request.
            for (window, shell) in [(&other, "shell"), (&main, "not-the-shell"), (&main, "")] {
                let (w, s) = (window.clone(), shell.to_string());
                assert_eq!(site_open(w.clone(), app.state(), app.state(), s.clone(), "https://site.localhost/".into(), Purpose::Read).await.err(), Some("person_only"));
                assert_eq!(site_open(w.clone(), app.state(), app.state(), s.clone(), "https://site.localhost/".into(), Purpose::Bring).await.err(), Some("person_only"));
                assert_eq!(site_style(w.clone(), app.state(), app.state(), s.clone(), "x".into(), "https://site.localhost/a.css".into()).await.err(), Some("person_only"));
                assert_eq!(site_file(w.clone(), app.state(), app.state(), s.clone(), "x".into(), "https://site.localhost/a.png".into()).await.err(), Some("person_only"));
                assert_eq!(site_media(w.clone(), app.state(), app.state(), s.clone(), "x".into(), "0".into()).err(), Some("person_only"));
                assert_eq!(site_stage(w.clone(), app.state(), app.state(), s.clone(), "x".into(), vec![]).await.err().as_deref(), Some("person_only"));
                assert_eq!(site_finish(w.clone(), app.state(), app.state(), s.clone(), "x".into(), vec![]).await.err().as_deref(), Some("person_only"));
                assert_eq!(site_close(w.clone(), app.state(), app.state(), s.clone(), "x".into()).err(), Some("person_only"));
            }
            assert!(live.0.lock().unwrap().is_empty(), "a refused caller opens no reading");
            // The person's own call gets past the gate, and an address refused before any request leaves nothing open.
            assert_eq!(site_open(main.clone(), app.state(), app.state(), "shell".into(), "http://page.example/".into(), Purpose::Read).await.err(), Some("https_only"));
            assert_eq!(site_style(main.clone(), app.state(), app.state(), "shell".into(), "made-up".into(), "https://page.example/a.css".into()).await.err(), Some("no_session"));
            assert!(live.0.lock().unwrap().is_empty());
        });
    }

    #[test]
    fn an_address_that_is_refused_lets_no_open_reading_go() {
        let (app, main, _) = app();
        let live = app.state::<SiteState>();
        let now = Instant::now();
        let (first, second) = (live.open(Purpose::Bring, now), live.open(Purpose::Bring, now));
        tauri::async_runtime::block_on(async {
            for address in ["http://page.example/", "https://site.localhost/", "https://10.0.0.1/"] {
                assert!(site_open(main.clone(), app.state(), app.state(), "shell".into(), address.into(), Purpose::Read).await.is_err());
            }
        });
        assert!(live.get(&first.id, now).is_ok() && live.get(&second.id, now).is_ok(), "both readings the person is looking at are still there");
    }

    #[test]
    fn a_reading_is_held_for_a_while_and_at_most_two_at_once() {
        let state = SiteState::default();
        let now = Instant::now();
        let first = state.open(Purpose::Read, now);
        let second = state.open(Purpose::Bring, now);
        assert!(state.get(&first.id, now).is_ok() && state.get(&second.id, now).is_ok());
        let third = state.open(Purpose::Read, now);
        assert_eq!(state.get(&first.id, now).err(), Some("no_session"), "the oldest lets go");
        assert_eq!(state.get(&third.id, now + KEPT).err(), Some("no_session"), "and every reading ends");
        state.close(&second.id);
        assert_eq!(state.get(&second.id, now).err(), Some("no_session"));
    }

    #[test]
    fn a_reading_is_kept_five_minutes_from_its_start_and_its_bytes_go_when_it_ends() {
        let state = SiteState::default();
        let now = Instant::now();
        let reading = state.open(Purpose::Bring, now);
        assert!(state.get(&reading.id, now + Duration::from_secs(299)).is_ok());
        assert_eq!(state.get(&reading.id, now + Duration::from_secs(300)).err(), Some("no_session"));
        assert!(state.0.lock().unwrap().is_empty(), "a reading found to have ended lets its bytes go then, not at the next reading");
    }

    #[test]
    fn a_new_reading_lets_every_ended_one_go() {
        let state = SiteState::default();
        let now = Instant::now();
        state.open(Purpose::Read, now);
        state.open(Purpose::Bring, now);
        let later = state.open(Purpose::Read, now + Duration::from_secs(300));
        let live = state.0.lock().unwrap();
        assert_eq!(live.iter().map(|s| s.id.as_str()).collect::<Vec<_>>(), [later.id.as_str()]);
    }

    #[test]
    fn finishing_or_closing_a_reading_lets_it_go() {
        let (app, main, _) = app();
        let live = app.state::<SiteState>();
        let now = Instant::now();
        let (first, second) = (live.open(Purpose::Bring, now), live.open(Purpose::Read, now));
        tauri::async_runtime::block_on(async {
            site_finish(main.clone(), app.state(), app.state(), "shell".into(), first.id.clone(), vec![]).await.unwrap();
        });
        assert_eq!(live.get(&first.id, now).err(), Some("no_session"), "a landing's finish ends its reading");
        site_close(main.clone(), app.state(), app.state(), "shell".into(), second.id.clone()).unwrap();
        assert!(live.0.lock().unwrap().is_empty());
    }
}
