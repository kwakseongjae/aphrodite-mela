//! Rendering a page to an image.
//!
//! An agent that changes a design should be able to look at the result. The app's own window is the
//! wrong thing to photograph — it would return panels, a dock and whatever zoom the person happens to
//! be at — so this puts the exported page HTML into a webview of its own, off screen, at the width
//! being asked about, and photographs that. No browser to install: the same WebKit that draws the app
//! draws the picture.
#[cfg(target_os = "macos")]
use std::sync::mpsc::channel;
use std::time::Duration;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// Wide enough for a desktop frame, small enough that a stray value cannot ask for a gigapixel.
const MIN_WIDTH: f64 = 240.0;
const MAX_WIDTH: f64 = 2_000.0;
const MAX_HEIGHT: f64 = 6_000.0;

/// Whether the render window may load `to`: the one page it was opened on, and the frames inside it.
/// wry asks for every frame's loads, not only the window's (wry navigation.rs, no main-frame check), and
/// a frame drawn from srcdoc loads `about:srcdoc`; an `about:` document reaches nothing outside.
fn stays_on(page: &tauri::Url, to: &tauri::Url) -> bool {
    to == page || to.scheme() == "about"
}

fn clamp(value: f64, low: f64, high: f64) -> f64 {
    if value.is_finite() { value.max(low).min(high) } else { low }
}

/// Renders a section page's `html` off screen at `width` and answers with a PNG, base64 encoded.
#[tauri::command]
pub async fn render_page(app: AppHandle, html: String, width: f64, height: f64) -> Result<String, String> {
    render(app, html, width, height, false).await
}

/// Renders a free page's render shell (src/free-page.ts renderDocument) the same way, only behind the page
/// wall: where it does not hold, the page is refused and never loaded (crate::page_wall::may_render).
#[tauri::command]
pub async fn render_free_page(app: AppHandle, html: String, width: f64, height: f64) -> Result<String, String> {
    render(app, html, width, height, true).await
}

async fn render(app: AppHandle, html: String, width: f64, height: f64, free: bool) -> Result<String, String> {
    let width = clamp(width, MIN_WIDTH, MAX_WIDTH);
    let height = clamp(height, 320.0, MAX_HEIGHT);
    if html.len() > 4_000_000 {
        return Err("that page is too large to render".into());
    }
    // A window of its own, never shown, closed as soon as the picture is taken.
    let label = format!("render-{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0));
    // The window opens on nothing, takes the page wall (src-tauri/src/page_wall.rs), and only then loads
    // the page, if the wall lets it (may_render).
    let parked: std::sync::Arc<std::sync::Mutex<Option<tauri::Url>>> = Default::default();
    let only = parked.clone();
    let blank: tauri::Url = "about:blank".parse().map_err(|_| "could not build the page url")?;
    let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(blank))
        // The window stays on the page it was given. A free page drawn here sits in a sandboxed frame
        // whose shell lets it be sent nowhere (renderShell); this holds the window itself as well.
        .disable_drag_drop_handler()
        .on_navigation(move |to| to.scheme() == "about" || only.lock().ok().and_then(|page| page.clone()).is_some_and(|page| stays_on(&page, to)))
        .title("render")
        .inner_size(width, height)
        // A window that is never composited cannot be photographed: macOS gives back an empty image.
        // So it is a real window, drawn, but parked far outside any display and never focused.
        .visible(true)
        .focused(false)
        .decorations(false)
        .skip_taskbar(true)
        .position(-9_000.0, -9_000.0)
        .build()
        .map_err(|e| format!("could not open an off-screen webview: {e}"))?;
    // The person's design is drawn light, whatever the app's look or the Mac's (src-tauri/src/look.rs).
    crate::look::light_only(&window);
    let bridge = app.state::<crate::agent::AgentBridge>();
    let loaded = crate::page_wall::put_then_load(&window, |wall| {
        crate::page_wall::may_render(free, wall)?;
        let page = html;
        // WKWebView refuses to navigate to a top-level data: URL, so the page is parked on the app's own
        // loopback server and fetched from there.
        let url: tauri::Url = crate::agent::stash_render(&bridge, page)?.parse().map_err(|_| "could not build the page url")?;
        *parked.lock().map_err(|e| e.to_string())? = Some(url.clone());
        Ok(url)
    })
    .await;
    if let Err(error) = loaded {
        let _ = window.close();
        return Err(error);
    }

    // Let the page lay out and fetch what it needs before the shutter.
    tauri::async_runtime::spawn_blocking(|| std::thread::sleep(Duration::from_millis(1_500))).await.ok();
    let png = snapshot(&window, width, height);
    let _ = window.close();
    png
}

#[cfg(target_os = "macos")]
fn snapshot(window: &tauri::WebviewWindow, width: f64, height: f64) -> Result<String, String> {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::{WKSnapshotConfiguration, WKWebView};

    let (tx, rx) = channel::<Result<Vec<u8>, String>>();
    window
        .with_webview(move |platform| {
            let webview: &WKWebView = unsafe { &*(platform.inner() as *const WKWebView) };
            // Everything here runs on the main thread: that is where with_webview puts us.
            let marker = unsafe { objc2_foundation::MainThreadMarker::new_unchecked() };
            let config = unsafe { WKSnapshotConfiguration::new(marker) };
            unsafe {
                config.setSnapshotWidth(Some(&objc2_foundation::NSNumber::new_f64(width)));
                // A window nobody can see never gets a screen update, so waiting for one waits for
                // ever and the picture comes back blank. Take what the render tree already holds.
                config.setAfterScreenUpdates(false);
            }
            let sender = tx.clone();
            let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                if image.is_null() {
                    let _ = sender.send(Err(if error.is_null() { "the page did not render".into() } else { "the page did not render".into() }));
                    return;
                }
                let image: &NSImage = unsafe { &*image };
                let bytes = unsafe {
                    image.TIFFRepresentation().and_then(|tiff| {
                        NSBitmapImageRep::imageRepWithData(&tiff).and_then(|rep| {
                            rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                        })
                    })
                };
                let _ = sender.send(match bytes {
                    Some(data) => Ok(data.to_vec()),
                    None => Err("could not encode the picture".into()),
                });
            });
            unsafe {
                webview.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler);
            }
            let _ = (height, std::mem::size_of::<Retained<AnyObject>>());
        })
        .map_err(|e| format!("could not reach the webview: {e}"))?;

    match rx.recv_timeout(Duration::from_secs(10)) {
        Ok(Ok(bytes)) => Ok(base64(&bytes)),
        Ok(Err(message)) => Err(message),
        Err(_) => Err("the page did not render in time".into()),
    }
}

#[cfg(not(target_os = "macos"))]
fn snapshot(_window: &tauri::WebviewWindow, _width: f64, _height: f64) -> Result<String, String> {
    Err("rendering a page to an image is macOS only for now".into())
}

fn base64(bytes: &[u8]) -> String {
    const SET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(SET[(n >> 18) as usize & 63] as char);
        out.push(SET[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { SET[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { SET[n as usize & 63] as char } else { '=' });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_width_is_kept_inside_what_can_be_drawn() {
        assert_eq!(clamp(1440.0, MIN_WIDTH, MAX_WIDTH), 1440.0);
        assert_eq!(clamp(10.0, MIN_WIDTH, MAX_WIDTH), MIN_WIDTH);
        assert_eq!(clamp(99_999.0, MIN_WIDTH, MAX_WIDTH), MAX_WIDTH);
        assert_eq!(clamp(f64::NAN, MIN_WIDTH, MAX_WIDTH), MIN_WIDTH);
        assert_eq!(clamp(f64::INFINITY, MIN_WIDTH, MAX_WIDTH), MIN_WIDTH);
    }

    #[test]
    fn the_render_window_stays_on_the_page_it_was_given() {
        let page: tauri::Url = "http://127.0.0.1:4100/render/abc".parse().unwrap();
        assert!(stays_on(&page, &page.clone()));
        assert!(stays_on(&page, &"about:srcdoc".parse().unwrap()), "the page's own frame, and the srcdoc frames of official components on a section page");
        assert!(stays_on(&page, &"about:blank".parse().unwrap()));
        for other in ["http://127.0.0.1:4224/probe", "http://127.0.0.1:4100/render/abd", "http://127.0.0.1:4100/render/abc#x", "https://example.com/", "data:text/html,x", "file:///etc/hosts", "asset://localhost/x"] {
            assert!(!stays_on(&page, &other.parse().unwrap()), "{other}");
        }
    }

    #[test]
    fn base64_matches_the_usual_padding() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"a"), "YQ==");
        assert_eq!(base64(b"ab"), "YWI=");
        assert_eq!(base64(b"abc"), "YWJj");
        assert_eq!(base64(&[0x89, b'P', b'N', b'G']), "iVBORw==");
    }
}
