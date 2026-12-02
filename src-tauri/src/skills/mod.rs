//! A skill is an inert snapshot of the author's text.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::LazyLock;

mod dir;
mod fetch;
mod judge;
mod store;
use judge::*;
#[cfg(test)]
mod tests;

const INSTALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
fn remaining(deadline: std::time::Instant) -> Result<std::time::Duration> {
    deadline
        .checked_duration_since(std::time::Instant::now())
        .filter(|d| !d.is_zero())
        .ok_or_else(|| vec![reason("deadline", "install")])
}
const FILE_LIMIT: usize = 256 * 1024;
const TOTAL_LIMIT: usize = 1024 * 1024;
const COUNT_LIMIT: usize = 40;
const DEPTH: usize = 8;
type Files = BTreeMap<String, Vec<u8>>;
type Result<T> = std::result::Result<T, Vec<Reason>>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reason {
    code: String,
    file: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    key: Option<String>,
}
fn reason(code: &str, file: &str) -> Reason {
    Reason {
        code: code.into(),
        file: file.into(),
        key: None,
    }
}
fn fail<T>(code: &str, file: &str) -> Result<T> {
    Err(vec![reason(code, file)])
}

#[derive(Clone, Deserialize, Serialize, Debug)]
struct Expected {
    path: String,
    bytes: usize,
    source: String,
}
#[derive(Clone, Deserialize, Serialize, Debug, PartialEq)]
struct Licence {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    evidence: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    statement: Option<String>,
    spdx: String,
    location: String,
    file: Option<String>,
    expected_copy_id: Option<String>,
}
#[derive(Clone, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Skill {
    name: String,
    repository: String,
    folder: String,
    commit: String,
    pin: String,
    files: Vec<Expected>,
    licence: Licence,
    kind: String,
    description: String,
    installable: bool,
    refusals: Vec<Reason>,
}
#[derive(Deserialize)]
struct Catalogue {
    skills: Vec<Skill>,
}
static CATALOGUE: LazyLock<Catalogue> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/skills/catalogue.json"))
        .expect("checked skill catalogue")
});
fn valid_name(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !s.starts_with('-')
}
fn full_pin(s: &str) -> bool {
    s.len() == 40
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

// The shell credential is supplied only to the main frame. Neither HOME nor a source URL is an IPC argument.
use crate::import::ImportState;
use tauri::{State, WebviewWindow};
fn shell_home(
    window: &WebviewWindow,
    state: &ImportState,
    shell: &str,
) -> Result<std::path::PathBuf> {
    state
        .shell(window, shell)
        .map_err(|_| vec![reason("person_only", "")])?;
    std::env::var_os("HOME")
        .map(Into::into)
        .ok_or_else(|| vec![reason("home", "HOME")])
}
async fn background<T: Send + 'static>(
    job: impl FnOnce() -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|_| vec![reason("io", "skills")])?
}
#[tauri::command]
pub async fn skills_status(
    window: WebviewWindow,
    state: State<'_, ImportState>,
    shell: String,
    selected: Option<Vec<String>>,
) -> Result<Vec<store::Status>> {
    let home = shell_home(&window, &state, &shell)?;
    background(move || store::board_status(&home, &selected.unwrap_or_default())).await
}
#[tauri::command]
pub async fn skills_install(
    window: WebviewWindow,
    state: State<'_, ImportState>,
    shell: String,
    name: String,
) -> Result<store::Outcome> {
    let home = shell_home(&window, &state, &shell)?;
    if !valid_name(&name) {
        return fail("name", &name);
    }
    let skill = CATALOGUE
        .skills
        .iter()
        .find(|s| s.name == name)
        .ok_or_else(|| vec![reason("unknown", &name)])?;
    background(move || store::install(&home, skill, &mut fetch::Github::new()?)).await
}
#[tauri::command]
pub async fn skills_remove(
    window: WebviewWindow,
    state: State<'_, ImportState>,
    shell: String,
    name: String,
    known_edits: Option<store::Edits>,
) -> Result<store::Outcome> {
    let home = shell_home(&window, &state, &shell)?;
    background(move || store::remove(&home, &name, &known_edits.unwrap_or_default())).await
}
#[tauri::command]
pub async fn skills_read(
    window: WebviewWindow,
    state: State<'_, ImportState>,
    shell: String,
    name: String,
    file: Option<String>,
    expected_copy_id: Option<String>,
) -> Result<store::Read> {
    let home = shell_home(&window, &state, &shell)?;
    background(move || {
        store::read(
            &home,
            &name,
            file.as_deref().unwrap_or("SKILL.md"),
            expected_copy_id.as_deref(),
        )
    })
    .await
}
