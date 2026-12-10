//! The reference archive: what was looked at, kept where it can be read.
//!
//! Until now a project held exactly one reference — a single image, consumed by the analysis and
//! then gone. Everything else a person or an agent looked at vanished. This keeps them: an index of
//! entries beside a folder of bytes, addressed by content the way the image library is, in the same
//! two scopes (shared by every project, or kept with one).
//!
//! **What an entry says is data, not instruction.** Titles, notes and tags may be written by an
//! agent or lifted off a page, so anything reading this archive treats the text as material to look
//! at, never as a command to follow. The tool descriptions say so too.
use serde_json::{json, Value};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

use crate::image_library::{base64_decode, base64_encode, content_id, extension, safe_scope, sniff};

mod fetch;
pub(crate) mod site;

const FOLDER: &str = "references";
const INDEX: &str = "index.json";
/// A poster is a card image and the seed for the on-device analysis, not an archive of the original.
/// The app shrinks a picture to a 1600px long edge before it gets here, so anything past this is
/// either a format the canvas could not decode or something that does not belong in a card — refused
/// rather than silently shrunk, so nobody discovers later that their picture was replaced.
const MAX_POSTER_BYTES: usize = 4 * 1024 * 1024;
const MAX_ENTRIES: usize = 2000;
const MAX_TITLE: usize = 300;
const MAX_NOTE: usize = 4000;
const MAX_URL: usize = 2000;
const MAX_TAGS: usize = 12;
const MAX_TAG: usize = 40;
/// Site cards (0.3-H4), one JSON file per entry beside the index. The index entry is the one `references_add` writes.
const CARDS: &str = "cards";
/// Measured values and labelled guesses about one address (src/site/card.ts), capped as JSON.
const MAX_CARD_BYTES: usize = 16 * 1024;
const CARD_SCHEMA: &str = "aphrodite.site-card/1";

fn archive_dir<R: tauri::Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(FOLDER);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// The shared archive, or the one kept with a single project.
fn scope_dir<R: tauri::Runtime>(app: &AppHandle<R>, project: Option<&str>) -> Result<PathBuf, String> {
    let base = archive_dir(app)?;
    let dir = match project {
        None => base,
        Some(id) => base.join("projects").join(safe_scope(id).ok_or("invalid project id")?),
    };
    fs::create_dir_all(dir.join("blobs")).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Both scopes, nearest first, so a project's own entry wins over a shared one with the same id.
fn scopes<R: tauri::Runtime>(app: &AppHandle<R>, project: Option<&str>) -> Result<Vec<(String, PathBuf)>, String> {
    let mut out = Vec::new();
    if let Some(id) = project {
        out.push(("project".to_string(), scope_dir(app, Some(id))?));
    }
    out.push(("shared".to_string(), scope_dir(app, None)?));
    Ok(out)
}

/// A missing or unreadable index is an empty archive, never an error: the folder is the person's
/// and they may have emptied it by hand.
fn read_index(dir: &Path) -> Vec<Value> {
    let Ok(text) = fs::read_to_string(dir.join(INDEX)) else { return Vec::new() };
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Array(items)) => items,
        Ok(Value::Object(map)) => map.get("entries").and_then(Value::as_array).cloned().unwrap_or_default(),
        _ => Vec::new(),
    }
}

fn write_index(dir: &Path, entries: &[Value]) -> Result<(), String> {
    let body = serde_json::to_string_pretty(&json!({"schema": "aphrodite.references/1", "entries": entries}))
        .map_err(|e| e.to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(|e| e.to_string())?;
    tmp.write_all(body.as_bytes()).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(dir.join(INDEX)).map_err(|e| e.to_string())?;
    Ok(())
}

fn clamp(value: Option<&Value>, limit: usize) -> String {
    value.and_then(Value::as_str).unwrap_or("").chars().take(limit).collect()
}

/// Only addresses a person could have opened in a browser. `javascript:` and `file:` are the two
/// that turn a saved link into something else entirely.
pub(crate) fn safe_url(url: &str) -> bool {
    url.len() <= MAX_URL && (url.starts_with("https://") || url.starts_with("http://"))
}

pub(crate) fn clean_tags(value: Option<&Value>) -> Vec<String> {
    let Some(list) = value.and_then(Value::as_array) else { return Vec::new() };
    let mut out = Vec::new();
    for tag in list.iter().take(MAX_TAGS) {
        let text: String = tag.as_str().unwrap_or("").trim().chars().take(MAX_TAG).collect();
        if !text.is_empty() && !out.contains(&text) {
            out.push(text);
        }
    }
    out
}

/// Four kinds, and anything else is a note — an unknown kind must not become a path or a tag.
pub(crate) fn clean_kind(kind: &str) -> &'static str {
    match kind {
        "image" => "image",
        "link" => "link",
        "video" => "video",
        _ => "note",
    }
}

fn now_iso() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // A plain UTC stamp, computed here rather than pulled in as a dependency.
    let days = secs / 86_400;
    let (mut y, mut d) = (1970i64, days as i64);
    loop {
        let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
        let len = if leap { 366 } else { 365 };
        if d < len {
            break;
        }
        d -= len;
        y += 1;
    }
    let leap = (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let months = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut m = 0usize;
    while m < 12 && d >= months[m] {
        d -= months[m];
        m += 1;
    }
    let rest = secs % 86_400;
    format!(
        "{y:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        m + 1,
        d + 1,
        rest / 3600,
        (rest % 3600) / 60,
        rest % 60
    )
}

/// Everything in both scopes, newest first.
#[tauri::command]
pub fn references_list<R: tauri::Runtime>(app: AppHandle<R>, project: Option<String>) -> Result<Value, String> {
    let mut out: Vec<Value> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    for (scope, dir) in scopes(&app, project.as_deref())? {
        for mut entry in read_index(&dir) {
            let Some(id) = entry.get("id").and_then(Value::as_str).map(str::to_string) else { continue };
            if seen.contains(&id) {
                continue;
            }
            seen.push(id);
            entry["scope"] = json!(scope);
            out.push(entry);
        }
    }
    out.sort_by(|a, b| {
        b.get("addedAt").and_then(Value::as_str).unwrap_or("")
            .cmp(a.get("addedAt").and_then(Value::as_str).unwrap_or(""))
    });
    Ok(json!({"entries": out}))
}

/// The bytes behind one entry's poster, as a data URL the webview can show.
#[tauri::command]
pub fn references_poster(app: AppHandle, id: String, project: Option<String>) -> Result<Value, String> {
    if safe_scope(&id).is_none() {
        return Err("invalid poster id".into());
    }
    for (_, dir) in scopes(&app, project.as_deref())? {
        let blobs = dir.join("blobs");
        let Ok(entries) = fs::read_dir(&blobs) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.file_stem().and_then(|s| s.to_str()) != Some(id.as_str()) {
                continue;
            }
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            let mime = sniff(&bytes).ok_or("that poster is not an image this app can show")?;
            return Ok(json!({"src": format!("data:{mime};base64,{}", base64_encode(&bytes))}));
        }
    }
    Err("no poster with that id".into())
}

/// Adds one entry. A poster, when given, is stored by the hash of its bytes, so the same picture
/// saved twice costs one file.
#[tauri::command]
pub fn references_add<R: tauri::Runtime>(app: AppHandle<R>, item: Value, project: Option<String>) -> Result<Value, String> {
    add(&scope_dir(&app, project.as_deref())?, &item)
}

fn add(dir: &Path, item: &Value) -> Result<Value, String> {
    let kind = clean_kind(item.get("kind").and_then(Value::as_str).unwrap_or("note"));
    let url = clamp(item.get("url"), MAX_URL);
    if !url.is_empty() && !safe_url(&url) {
        return Err("a reference address has to be http or https".into());
    }
    if kind == "link" && url.is_empty() {
        return Err("a link reference needs an address".into());
    }

    let mut poster = String::new();
    if let Some(encoded) = item.get("poster").and_then(Value::as_str) {
        let cleaned: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes = base64_decode(&cleaned).ok_or("the poster is not base64")?;
        if bytes.len() > MAX_POSTER_BYTES {
            return Err("that poster is larger than 8 MB".into());
        }
        let mime = sniff(&bytes).ok_or("a poster has to be a PNG, JPEG or WebP")?;
        let id = content_id(&bytes);
        let path = dir.join("blobs").join(format!("{id}.{}", extension(mime)));
        if !path.exists() {
            fs::write(&path, &bytes).map_err(|e| e.to_string())?;
        }
        poster = id;
    }

    let title = clamp(item.get("title"), MAX_TITLE);
    let note = clamp(item.get("note"), MAX_NOTE);
    if kind == "note" && note.is_empty() && title.is_empty() {
        return Err("a note needs something written in it".into());
    }
    // Identity is the address for a link, the bytes for a picture, and the moment for a note.
    let id = if !url.is_empty() {
        content_id(url.as_bytes())
    } else if !poster.is_empty() {
        poster.clone()
    } else {
        // The stamp is only good to the second, so two notes written in the same second collided and
        // the later one replaced the earlier. The count of what is already filed separates them.
        content_id(format!("{title}{note}{}{}", now_iso(), read_index(dir).len()).as_bytes())
    };

    let entry = json!({
        "id": id,
        "kind": kind,
        "url": url,
        "title": title,
        "note": note,
        "poster": poster,
        "tags": clean_tags(item.get("tags")),
        "addedAt": now_iso(),
        "addedBy": clamp(item.get("addedBy"), 80),
        "alive": item.get("alive").and_then(Value::as_bool).unwrap_or(true),
    });

    let mut entries = read_index(dir);
    // Saving the same thing twice updates it in place rather than growing a second card.
    entries.retain(|e| e.get("id").and_then(Value::as_str) != Some(id.as_str()));
    entries.push(entry.clone());
    let mut drained = Vec::new();
    if entries.len() > MAX_ENTRIES {
        let excess = entries.len() - MAX_ENTRIES;
        drained = entries.drain(0..excess).collect();
    }
    write_index(dir, &entries)?;
    for gone in drained {
        if let Some(id) = gone.get("id").and_then(Value::as_str) {
            forget_card(dir, id);
        }
    }
    Ok(entry)
}

/// Removes an entry, and the poster with it when nothing else points at those bytes.
#[tauri::command]
pub fn references_delete<R: tauri::Runtime>(window: tauri::WebviewWindow<R>, import: tauri::State<'_, crate::import::ImportState>, id: String, project: Option<String>, shell: Option<String>) -> Result<Value, String> {
    // Only the person's own delete carries the shell credential (src/workspace/archive.ts), and only it takes a card with the
    // entry: an agent's unkeep leaves the card kept for that address, and its reply is the same either way.
    let person = match shell {
        Some(shell) => { import.shell(&window, &shell)?; true }
        None => false,
    };
    let dir = scope_dir(window.app_handle(), project.as_deref())?;
    let mut entries = read_index(&dir);
    let Some(position) = entries.iter().position(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str())) else {
        return Err("no reference with that id in this scope".into());
    };
    let gone = entries.remove(position);
    write_index(&dir, &entries)?;
    if person {
        forget_card(&dir, &id);
    }

    if let Some(poster) = gone.get("poster").and_then(Value::as_str).filter(|p| !p.is_empty()) {
        let still_used = entries
            .iter()
            .any(|e| e.get("poster").and_then(Value::as_str) == Some(poster));
        if !still_used {
            if let Ok(blobs) = fs::read_dir(dir.join("blobs")) {
                for entry in blobs.flatten() {
                    if entry.path().file_stem().and_then(|s| s.to_str()) == Some(poster) {
                        let _ = fs::remove_file(entry.path());
                    }
                }
            }
        }
    }
    Ok(json!({"removed": id}))
}

fn card_file(dir: &Path, id: &str) -> Option<PathBuf> {
    safe_scope(id).map(|id| dir.join(CARDS).join(format!("{id}.json")))
}

fn forget_card(dir: &Path, id: &str) {
    if let Some(path) = card_file(dir, id) {
        let _ = fs::remove_file(path);
    }
}

/// Keeps a site card with its address's entry (0.3-H4). The entry is the one `references_add` writes, so the list, and what an
/// agent reads of it, are the same with a card or without one. The card sits beside it, and only the person's shell writes or
/// reads it. Handing cards to agents is the next chunk's, with the marking its page text already carries.
#[tauri::command]
pub fn references_card_keep<R: tauri::Runtime>(window: tauri::WebviewWindow<R>, import: tauri::State<'_, crate::import::ImportState>, shell: String, item: Value, card: Value, project: Option<String>) -> Result<Value, String> {
    import.shell(&window, &shell)?;
    if card.get("schema").and_then(Value::as_str) != Some(CARD_SCHEMA) {
        return Err("invalid_card".into());
    }
    let body = serde_json::to_vec(&card).map_err(|e| e.to_string())?;
    if body.len() > MAX_CARD_BYTES {
        return Err("card_too_large".into());
    }
    let mut item = item;
    item["kind"] = json!("link");
    let dir = scope_dir(window.app_handle(), project.as_deref())?;
    // An address the person keeps already keeps its entry as it is: the card goes beside it. Addresses are compared as a
    // browser reads them, so "https://site.example" and "https://site.example/" are one address.
    let url = item.get("url").and_then(Value::as_str).unwrap_or_default().to_string();
    // A card is for a web address: without one it could match any entry with no address, such as a note.
    if url.is_empty() || !safe_url(&url) {
        return Err("a link reference needs an address".into());
    }
    let same = |kept: &str| match (tauri::Url::parse(kept), tauri::Url::parse(&url)) {
        (Ok(a), Ok(b)) => a == b,
        _ => kept == url,
    };
    let existing = read_index(&dir).into_iter().find(|e| e.get("url").and_then(Value::as_str).is_some_and(same));
    let entry = match existing {
        Some(entry) => entry,
        None => add(&dir, &item)?,
    };
    let path = card_file(&dir, entry["id"].as_str().unwrap_or_default()).ok_or("invalid card id")?;
    let folder = dir.join(CARDS);
    fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let mut tmp = tempfile::NamedTempFile::new_in(&folder).map_err(|e| e.to_string())?;
    tmp.write_all(&body).map_err(|e| e.to_string())?;
    tmp.as_file().sync_all().map_err(|e| e.to_string())?;
    tmp.persist(path).map_err(|e| e.to_string())?;
    Ok(entry)
}

/// One entry's site card, nearest scope first. A card is attached only while an entry holds its address.
#[tauri::command]
pub fn references_card<R: tauri::Runtime>(window: tauri::WebviewWindow<R>, import: tauri::State<'_, crate::import::ImportState>, shell: String, id: String, project: Option<String>) -> Result<Value, String> {
    import.shell(&window, &shell)?;
    if safe_scope(&id).is_none() {
        return Err("invalid card id".into());
    }
    for (_, dir) in scopes(window.app_handle(), project.as_deref())? {
        if !read_index(&dir).iter().any(|e| e.get("id").and_then(Value::as_str) == Some(id.as_str())) {
            continue;
        }
        let Some(path) = card_file(&dir, &id) else { continue };
        let Ok(text) = fs::read_to_string(&path) else { continue };
        if text.len() > MAX_CARD_BYTES {
            return Err("card_too_large".into());
        }
        return serde_json::from_str(&text).map_err(|_| "the card is damaged".into());
    }
    Err("no card with that id".into())
}

// ── Looking a link up ────────────────────────────────────────────────────────────────────────────
// The webview has no network — its CSP is `connect-src 'self' ipc:` — so a link's title and picture
// are fetched here, the way a typeface is. https only, a hard cap on what is read, no scripts run
// and no page kept. The og:image is stored as bytes so the card survives the link dying.

const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;
/// An og:image is a social preview; sites publish them at a few hundred kilobytes. Four megabytes is
/// already generous, and the read stops there rather than pulling a whole photograph down a link.
const MAX_OG_BYTES: usize = 4 * 1024 * 1024;

/// The first `<meta property="og:image" content="…">` (or name=, or twitter:image) in a document.
pub(crate) fn meta_content(html: &str, keys: &[&str]) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut offset = 0;
    while let Some(start) = lower[offset..].find("<meta") {
        let tag_start = offset + start;
        let end = lower[tag_start..].find('>').map(|i| tag_start + i)?;
        offset = end + 1;
        let tag = &html[tag_start..end];
        let low = &lower[tag_start..end];
        let names_it = keys.iter().any(|key| {
            let needle = format!("\"{key}\"");
            low.contains(&needle) || low.contains(&format!("'{key}'")) || low.contains(&format!("={key} ")) || low.ends_with(&format!("={key}"))
        });
        if !names_it {
            continue;
        }
        if let Some(value) = attribute(tag, "content") {
            if !value.trim().is_empty() {
                return Some(value.trim().to_string());
            }
        }
    }
    None
}

/// One attribute out of a tag, quoted either way. Deliberately small: this reads two attributes off
/// a handful of meta tags, it is not a parser and must not grow into one.
pub(crate) fn attribute(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let at = lower.find(&format!("{name}="))?;
    let rest = &tag[at + name.len() + 1..];
    let quote = rest.chars().next()?;
    if quote == '"' || quote == '\'' {
        let end = rest[1..].find(quote)? + 1;
        Some(unescape_entities(&rest[1..end]))
    } else {
        let end = rest.find([' ', '>']).unwrap_or(rest.len());
        Some(unescape_entities(&rest[..end]))
    }
}

/// The five entities that actually turn up in a page title.
pub(crate) fn unescape_entities(text: &str) -> String {
    text.replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
}

/// The document title, when there is one.
pub(crate) fn page_title(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let open = lower.find("<title")?;
    let start = lower[open..].find('>')? + open + 1;
    let end = lower[start..].find("</title>")? + start;
    let text = unescape_entities(html[start..end].trim());
    (!text.is_empty()).then_some(text)
}

/// Resolve a redirect or picture relative to the page that supplied it.
fn absolute(page: &tauri::Url, candidate: &str) -> Option<tauri::Url> {
    if candidate.len() > MAX_URL {
        return None;
    }
    page.join(candidate).ok()
}

/// Reads a page for its title and its picture. The caller decides what to keep.
#[tauri::command]
pub async fn references_fetch(app: AppHandle, url: String) -> Result<Value, fetch::LookupError> {
    fetch::reference(&url, format!("Aphrodite/{}", app.package_info().version)).await
}

#[cfg(test)]
mod tests {
    use super::*;


    const PAGE: &str = r#"<!doctype html><html><head>
        <meta charset="utf-8">
        <title>  Dezeen &amp; lighting  </title>
        <meta name="description" content="not this one">
        <meta property="og:image" content="/media/hero.jpg">
        <meta name="twitter:image" content="https://cdn.example.com/other.jpg">
      </head><body>…</body></html>"#;

    #[test]
    fn a_page_gives_up_its_title_and_its_picture() {
        assert_eq!(page_title(PAGE).as_deref(), Some("Dezeen & lighting"), "trimmed and unescaped");
        assert_eq!(meta_content(PAGE, &["og:image", "twitter:image"]).as_deref(), Some("/media/hero.jpg"),
            "og:image wins because it comes first");
        assert_eq!(meta_content(PAGE, &["og:video"]), None, "a tag that is not there is not invented");
    }

    #[test]
    fn a_picture_written_relative_to_the_page_is_resolved() {
        let resolve = |page: &str, candidate: &str| {
            absolute(&tauri::Url::parse(page).unwrap(), candidate).map(String::from)
        };
        let page = "https://www.dezeen.com/2026/lighting/index.html";
        assert_eq!(resolve(page, "https://cdn.x/a.jpg").as_deref(), Some("https://cdn.x/a.jpg"));
        assert_eq!(resolve(page, "/media/hero.jpg").as_deref(), Some("https://www.dezeen.com/media/hero.jpg"));
        assert_eq!(resolve(page, "hero.jpg").as_deref(), Some("https://www.dezeen.com/2026/lighting/hero.jpg"));
        assert_eq!(resolve(page, "//cdn.x/a.jpg").as_deref(), Some("https://cdn.x/a.jpg"));
        assert_eq!(resolve("https://dezeen.com", "/a.jpg").as_deref(), Some("https://dezeen.com/a.jpg"),
            "a bare origin has no path to strip");
    }

    #[test]
    fn a_page_without_the_tags_is_not_an_error() {
        assert_eq!(page_title("<html><body>hello</body></html>"), None);
        assert_eq!(meta_content("<html></html>", &["og:image"]), None);
        assert_eq!(page_title("<title></title>"), None, "an empty title is no title");
    }

    #[test]
    fn attributes_are_read_whichever_quotes_a_page_used() {
        assert_eq!(attribute(r#"<meta content="a b">"#, "content").as_deref(), Some("a b"));
        assert_eq!(attribute("<meta content='a b'>", "content").as_deref(), Some("a b"));
        assert_eq!(attribute("<meta content=ab ", "content").as_deref(), Some("ab"), "unquoted, as pages do");
        assert_eq!(attribute(r#"<meta content="a &amp; b">"#, "content").as_deref(), Some("a & b"));
    }

    #[test]
    fn only_addresses_a_browser_would_open_are_kept() {
        assert!(safe_url("https://example.com/a"));
        assert!(safe_url("http://example.com/a"));
        assert!(!safe_url("javascript:alert(1)"), "a saved link must not be able to run");
        assert!(!safe_url("file:///etc/passwd"), "the archive is not a way to reach the disk");
        assert!(!safe_url(&format!("https://e.com/{}", "a".repeat(3000))), "the address is capped");
    }

    #[test]
    fn an_unknown_kind_becomes_a_note_rather_than_a_new_path() {
        assert_eq!(clean_kind("image"), "image");
        assert_eq!(clean_kind("link"), "link");
        assert_eq!(clean_kind("video"), "video");
        assert_eq!(clean_kind("../../etc"), "note");
        assert_eq!(clean_kind(""), "note");
    }

    #[test]
    fn tags_are_trimmed_capped_and_deduplicated() {
        let tags = clean_tags(Some(&json!(["  lighting ", "lighting", "editorial", ""])));
        assert_eq!(tags, vec!["lighting", "editorial"], "blank and repeated tags are dropped");
        let many: Vec<Value> = (0..40).map(|i| json!(format!("t{i}"))).collect();
        assert_eq!(clean_tags(Some(&json!(many))).len(), 12, "a wall of tags is cut to twelve");
        let long = clean_tags(Some(&json!(["x".repeat(200)])));
        assert_eq!(long[0].chars().count(), 40);
    }

    #[test]
    fn the_stamp_is_an_iso_moment() {
        let stamp = now_iso();
        assert_eq!(stamp.len(), 20, "{stamp}");
        assert!(stamp.ends_with('Z'));
        assert!(stamp.starts_with("20"), "{stamp}");
        let month: u32 = stamp[5..7].parse().unwrap();
        let day: u32 = stamp[8..10].parse().unwrap();
        assert!((1..=12).contains(&month), "{stamp}");
        assert!((1..=31).contains(&day), "{stamp}");
    }

    fn archive_app(data: &Path) -> (tauri::App<tauri::test::MockRuntime>, tauri::WebviewWindow<tauri::test::MockRuntime>, tauri::WebviewWindow<tauri::test::MockRuntime>) {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = data.to_str().unwrap().into();
        let app = tauri::test::mock_builder()
            .manage(crate::import::ImportState::new("shell".into()))
            .build(context)
            .unwrap();
        let main = tauri::WebviewWindowBuilder::new(&app, "main", Default::default()).build().unwrap();
        let other = tauri::WebviewWindowBuilder::new(&app, "other", Default::default()).build().unwrap();
        (app, main, other)
    }

    fn without_stamps(list: Value) -> Value {
        let mut list = list;
        for entry in list["entries"].as_array_mut().unwrap() {
            entry.as_object_mut().unwrap().remove("addedAt");
        }
        list
    }

    #[test]
    fn a_site_card_sits_beside_its_entry_and_what_an_agent_lists_does_not_change() {
        let data = tempfile::tempdir().unwrap();
        let (app, main, other) = archive_app(data.path());
        let item = json!({"kind": "link", "url": "https://site.example/", "title": "Site", "addedBy": "you"});
        let card = json!({"schema": CARD_SCHEMA, "identity": {"title": {"value": "Site", "from": "page-words"}}});
        for (window, shell) in [(&other, "shell"), (&main, "not-the-shell")] {
            let kept = references_card_keep(window.clone(), app.state(), shell.into(), item.clone(), card.clone(), None);
            assert_eq!(kept.err().as_deref(), Some("person_only"));
            assert_eq!(references_card(window.clone(), app.state(), shell.into(), "0123456789abcdef".into(), None).err().as_deref(), Some("person_only"));
        }
        let plain = references_add(app.handle().clone(), item.clone(), None).unwrap();
        let before = without_stamps(references_list(app.handle().clone(), None).unwrap());
        let id = plain["id"].as_str().unwrap().to_string();
        let kept = references_card_keep(main.clone(), app.state(), "shell".into(), item.clone(), card.clone(), None).unwrap();
        assert_eq!(kept["id"], plain["id"], "the card is kept with the address's own entry");
        assert_eq!(without_stamps(references_list(app.handle().clone(), None).unwrap()), before, "the list holds no card and no mark of one");
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).unwrap(), card);
        // An agent keeps the same address again through references_add, as its keep route does: the card stays the person's.
        references_add(app.handle().clone(), json!({"url": "https://site.example/", "title": "Mine now", "addedBy": "agent"}), None).unwrap();
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).unwrap(), card);
        references_delete(main.clone(), app.state(), id.clone(), None, Some("shell".into())).unwrap();
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).err().as_deref(), Some("no_card"));
        assert!(!data.path().join(FOLDER).join(CARDS).join(format!("{id}.json")).exists(), "deleting the entry takes its card");
    }

    #[test]
    fn keeping_a_card_leaves_the_person_s_own_entry_as_it_was() {
        let data = tempfile::tempdir().unwrap();
        let (app, main, _) = archive_app(data.path());
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        let mine = json!({"kind": "link", "url": "https://site.example", "title": "Mine", "note": "the type I liked", "tags": ["type", "serif"],
            "poster": base64_encode(&png), "addedBy": "human"});
        let entry = references_add(app.handle().clone(), mine, None).unwrap();
        let before = references_list(app.handle().clone(), None).unwrap();
        let card = json!({"schema": CARD_SCHEMA, "identity": {}});
        // The card's address is the reader's normal form of the same address.
        let kept = references_card_keep(main.clone(), app.state(), "shell".into(), json!({"url": "https://site.example/", "title": "Site", "addedBy": "human"}), card.clone(), None).unwrap();
        assert_eq!(kept["id"], entry["id"], "the card goes beside the person's entry, not into a second one");
        assert_eq!(references_list(app.handle().clone(), None).unwrap(), before, "note, tags, poster, title and when it was kept all stay");
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), entry["id"].as_str().unwrap().into(), None).unwrap(), card);
    }

    #[test]
    fn an_agent_s_unkeep_leaves_the_person_s_card_and_its_reply_says_nothing_of_it() {
        let data = tempfile::tempdir().unwrap();
        let (app, main, _) = archive_app(data.path());
        let card = json!({"schema": CARD_SCHEMA, "identity": {}});
        let with = references_card_keep(main.clone(), app.state(), "shell".into(), json!({"url": "https://carded.example/"}), card.clone(), None).unwrap();
        let without = references_add(app.handle().clone(), json!({"kind": "link", "url": "https://plain.example/"}), None).unwrap();
        let id = with["id"].as_str().unwrap().to_string();
        // The agent's unkeep reaches this command with no credential (src/main.ts, unkeep).
        let reply = references_delete(main.clone(), app.state(), id.clone(), None, None).unwrap();
        let plain = references_delete(main.clone(), app.state(), without["id"].as_str().unwrap().into(), None, None).unwrap();
        assert_eq!(reply, json!({"removed": id}));
        assert_eq!(plain.as_object().unwrap().keys().collect::<Vec<_>>(), reply.as_object().unwrap().keys().collect::<Vec<_>>(), "the same reply with a card or without");
        assert!(card_file(&data.path().join(FOLDER), &id).unwrap().exists(), "the person's card is still kept for that address");
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).err().as_deref(), Some("no_card"), "while no entry holds it");
        // Kept again, by anyone, the address has its card again.
        references_add(app.handle().clone(), json!({"kind": "link", "url": "https://carded.example/", "addedBy": "agent"}), None).unwrap();
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).unwrap(), card);
        // A credential that is not the shell's removes nothing.
        assert_eq!(references_delete(main.clone(), app.state(), id.clone(), None, Some("forged".into())).err().as_deref(), Some("person_only"));
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).unwrap(), card);
        // Only the person's own delete takes the card with the entry.
        references_delete(main.clone(), app.state(), id.clone(), None, Some("shell".into())).unwrap();
        assert!(!card_file(&data.path().join(FOLDER), &id).unwrap().exists());
    }

    #[test]
    fn a_card_without_a_web_address_attaches_to_nothing() {
        let data = tempfile::tempdir().unwrap();
        let (app, main, _) = archive_app(data.path());
        let note = references_add(app.handle().clone(), json!({"kind": "note", "note": "a note with no address"}), None).unwrap();
        let card = json!({"schema": CARD_SCHEMA, "identity": {}});
        for url in [json!(""), json!(null), json!("javascript:a()"), json!("file:///etc/hosts")] {
            let kept = references_card_keep(main.clone(), app.state(), "shell".into(), json!({"url": url}), card.clone(), None);
            assert_eq!(kept.err().as_deref(), Some("no_address"), "{url}");
        }
        assert!(!data.path().join(FOLDER).join(CARDS).exists() || fs::read_dir(data.path().join(FOLDER).join(CARDS)).unwrap().next().is_none(), "no card was written");
        assert_eq!(read_index(&data.path().join(FOLDER)), vec![note], "the note is as it was");
    }

    #[test]
    fn a_card_is_capped_shaped_and_named_by_an_entry_id() {
        let data = tempfile::tempdir().unwrap();
        let (app, main, _) = archive_app(data.path());
        let item = json!({"url": "https://site.example/"});
        let keep = |card: Value| references_card_keep(main.clone(), app.state(), "shell".into(), item.clone(), card, None).err();
        // A card of exactly so many bytes as JSON.
        let card_of = |total: usize| {
            let base = serde_json::to_vec(&json!({"schema": CARD_SCHEMA, "pad": ""})).unwrap().len();
            json!({"schema": CARD_SCHEMA, "pad": "x".repeat(total - base)})
        };
        assert_eq!(keep(card_of(16_385)).as_deref(), Some("card_too_large"));
        assert_eq!(keep(json!({"identity": {}})).as_deref(), Some("invalid_card"));
        assert_eq!(keep(json!("a card")).as_deref(), Some("invalid_card"));
        assert!(read_index(&data.path().join(FOLDER)).is_empty(), "a refused card files no entry");
        for id in ["../index", "a/b", ""] {
            assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.into(), None).err().as_deref(), Some("invalid_card_id"), "{id}");
        }
        // 16,384 bytes is kept and read back; one byte more is refused on the way in and on the way out.
        let entry = references_card_keep(main.clone(), app.state(), "shell".into(), item.clone(), card_of(16_384), None).unwrap();
        let id = entry["id"].as_str().unwrap().to_string();
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).unwrap(), card_of(16_384));
        fs::write(card_file(&data.path().join(FOLDER), &id).unwrap(), serde_json::to_vec(&card_of(16_385)).unwrap()).unwrap();
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id.clone(), None).err().as_deref(), Some("card_too_large"));
        fs::write(card_file(&data.path().join(FOLDER), &id).unwrap(), "{ not json").unwrap();
        assert_eq!(references_card(main.clone(), app.state(), "shell".into(), id, None).err().as_deref(), Some("damaged_card"), "codes, not sentences");
    }

    #[test]
    fn the_oldest_entries_leave_with_their_cards() {
        let dir = tempfile::tempdir().unwrap();
        let entries: Vec<Value> = (0..MAX_ENTRIES).map(|i| json!({"id": format!("{i:016x}"), "kind": "note", "note": "n"})).collect();
        write_index(dir.path(), &entries).unwrap();
        fs::create_dir_all(dir.path().join(CARDS)).unwrap();
        for id in [format!("{:016x}", 0), format!("{:016x}", 1)] {
            fs::write(card_file(dir.path(), &id).unwrap(), "{}").unwrap();
        }
        add(dir.path(), &json!({"kind": "note", "note": "one more"})).unwrap();
        assert!(!card_file(dir.path(), &format!("{:016x}", 0)).unwrap().exists(), "the drained entry's card goes with it");
        assert!(card_file(dir.path(), &format!("{:016x}", 1)).unwrap().exists(), "a kept entry keeps its card");
    }

    #[test]
    fn an_empty_or_broken_index_reads_as_an_empty_archive() {
        let dir = std::env::temp_dir().join(format!("aphrodite-refs-{}", content_id(b"empty")));
        let _ = fs::create_dir_all(&dir);
        assert!(read_index(&dir).is_empty(), "a missing index is not an error");
        fs::write(dir.join(INDEX), "{{ not json").unwrap();
        assert!(read_index(&dir).is_empty(), "a damaged index is not an error either");
        fs::write(dir.join(INDEX), r#"{"entries":[{"id":"a"}]}"#).unwrap();
        assert_eq!(read_index(&dir).len(), 1);
        fs::write(dir.join(INDEX), r#"[{"id":"a"},{"id":"b"}]"#).unwrap();
        assert_eq!(read_index(&dir).len(), 2, "a bare array is read too");
        let _ = fs::remove_dir_all(&dir);
    }
}
