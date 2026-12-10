//! Rendering a page to an image.
//!
//! An agent that changes a design should be able to look at the result. The app's own window is the
//! wrong thing to photograph — it would return panels, a dock and whatever zoom the person happens to
//! be at — so this puts the exported page HTML into a webview of its own, off screen, at the width
//! being asked about, and photographs that. No browser to install: the same WebKit that draws the app
//! draws the picture.
use crate::snapshot_capture::{plan_screenshot, ScreenshotPlan, MAX_SCREENSHOT_REPLY_BYTES};
#[cfg(test)]
use crate::snapshot_capture::{snapshot_width_for, validate_scale};
#[cfg(target_os = "macos")]
use crate::snapshot_capture::capture_webview_into;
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

/// Builds the JSON reply for a window screenshot and ensures the encoded payload fits within the 24 MiB adapter cap.
pub fn build_screenshot_reply(
    png_bytes: &[u8],
    width: u32,
    height: u32,
    plan: &ScreenshotPlan,
) -> Result<serde_json::Value, String> {
    // Base64 expands 3 bytes into 4; reserve 1 KiB for the JSON envelope added by the bridge/app.
    let encoded_len = png_bytes.len().div_ceil(3) * 4;
    if encoded_len + 1024 > MAX_SCREENSHOT_REPLY_BYTES {
        return Err("The screenshot exceeded the 24 MiB reply limit.".into());
    }
    let reply = serde_json::json!({
        "png": base64(png_bytes),
        "width": width,
        "height": height,
        "scale": plan.effective_scale,
    });
    if reply.to_string().len() + 128 > MAX_SCREENSHOT_REPLY_BYTES {
        return Err("The screenshot exceeded the 24 MiB reply limit.".into());
    }
    Ok(reply)
}

/// Photographs the main app window as the person currently sees it, using WebKit's own snapshot
/// (no macOS screen-recording permission). Scale 1 (default) or 2; longer side capped at 2048 px.
#[tauri::command]
pub async fn screenshot_window(app: AppHandle, scale: Option<u8>) -> Result<serde_json::Value, String> {
    let window = app.get_webview_window("main").ok_or_else(|| "the main window is not open.".to_string())?;
    let backing = window.scale_factor().unwrap_or(1.0);
    let inner = window.inner_size().map_err(|e| format!("could not read main window size: {e}"))?;
    let logical_w = (inner.width as f64 / backing.max(1.0)).max(1.0);
    let logical_h = (inner.height as f64 / backing.max(1.0)).max(1.0);
    let plan = plan_screenshot(logical_w, logical_h, backing, scale)?;
    let (bytes, width, height) = snapshot_bytes(&window, plan.snapshot_width)?;
    build_screenshot_reply(&bytes, width, height, &plan)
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
fn snapshot_bytes(window: &tauri::WebviewWindow, width: f64) -> Result<(Vec<u8>, u32, u32), String> {
    use objc2_web_kit::WKWebView;

    let (tx, rx) = channel::<Result<(Vec<u8>, u32, u32), String>>();
    window
        .with_webview(move |platform| {
            let webview: &WKWebView = unsafe { &*(platform.inner() as *const WKWebView) };
            capture_webview_into(webview, width, tx.clone());
        })
        .map_err(|e| format!("could not reach the webview: {e}"))?;

    match rx.recv_timeout(Duration::from_secs(10)) {
        Ok(result) => result,
        Err(_) => Err("the page did not render in time".into()),
    }
}

#[cfg(target_os = "macos")]
fn snapshot(window: &tauri::WebviewWindow, width: f64, _height: f64) -> Result<String, String> {
    snapshot_bytes(window, width).map(|(bytes, _, _)| base64(&bytes))
}

#[cfg(not(target_os = "macos"))]
fn snapshot_bytes(_window: &tauri::WebviewWindow, _width: f64) -> Result<(Vec<u8>, u32, u32), String> {
    Err("rendering a page to an image is macOS only for now".into())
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

    #[test]
    fn screenshot_plan_caps_longer_side_reports_effective_scale_and_keeps_reply_under_24_mib() {
        use crate::snapshot_capture::{plan_screenshot, MAX_SCREENSHOT_REPLY_BYTES, MAX_SCREENSHOT_SIDE};

        assert_eq!(MAX_SCREENSHOT_SIDE, 2048);
        assert_eq!(MAX_SCREENSHOT_REPLY_BYTES, 24 * 1024 * 1024);

        // Within limit: requested scale is preserved exactly.
        let p1 = plan_screenshot(1440.0, 900.0, 2.0, Some(1)).unwrap();
        assert_eq!(p1.effective_scale, 1.0);
        assert_eq!((p1.target_width, p1.target_height), (1440, 900));
        assert_eq!(p1.snapshot_width, 720.0);

        let small2 = plan_screenshot(800.0, 600.0, 2.0, Some(2)).unwrap();
        assert_eq!(small2.effective_scale, 2.0);
        assert_eq!((small2.target_width, small2.target_height), (1600, 1200));
        assert_eq!(small2.snapshot_width, 800.0);

        // Above limit (large Retina window at scale 2): longer side is capped at MAX_SCREENSHOT_SIDE and effective_scale < 2.
        let retina2 = plan_screenshot(1440.0, 900.0, 2.0, Some(2)).unwrap();
        assert_eq!(retina2.target_width, MAX_SCREENSHOT_SIDE);
        assert!(retina2.target_height <= MAX_SCREENSHOT_SIDE);
        assert!(retina2.effective_scale > 1.4 && retina2.effective_scale < 1.43, "got {}", retina2.effective_scale);
        assert!((retina2.snapshot_width - (MAX_SCREENSHOT_SIDE as f64 / 2.0)).abs() < 0.01);

        // Tall portrait window: height is the longer side and gets capped at MAX_SCREENSHOT_SIDE.
        let portrait = plan_screenshot(900.0, 2000.0, 2.0, Some(2)).unwrap();
        assert_eq!(portrait.target_height, MAX_SCREENSHOT_SIDE);
        assert!(portrait.target_width <= MAX_SCREENSHOT_SIDE);
        assert!(portrait.effective_scale < 1.1);

        // Huge 6K window even at scale 1 scales down so longer side <= MAX_SCREENSHOT_SIDE.
        let huge = plan_screenshot(3840.0, 2160.0, 2.0, Some(1)).unwrap();
        assert_eq!(huge.target_width, MAX_SCREENSHOT_SIDE);
        assert!(huge.effective_scale < 0.6);

        // Reply builder enforces the 24 MiB MCP adapter limit and includes png, width, height, and effective scale.
        let ok_reply = build_screenshot_reply(b"\x89PNG\r\n\x1a\nfake", retina2.target_width, retina2.target_height, &retina2).unwrap();
        assert_eq!(ok_reply["width"], MAX_SCREENSHOT_SIDE);
        assert_eq!(ok_reply["height"], retina2.target_height);
        assert_eq!(ok_reply["scale"].as_f64().unwrap(), retina2.effective_scale);
        assert!(ok_reply.to_string().len() < MAX_SCREENSHOT_REPLY_BYTES);

        // At the pixel bound (2048x2048 incompressible noise worst case <= ~16.1 MiB PNG), encoded reply stays under 24 MiB.
        let worst_case_png = vec![0xA5u8; (MAX_SCREENSHOT_SIDE as usize) * (MAX_SCREENSHOT_SIDE as usize) * 4];
        let at_limit = build_screenshot_reply(&worst_case_png, MAX_SCREENSHOT_SIDE, MAX_SCREENSHOT_SIDE, &retina2).unwrap();
        let envelope = serde_json::json!({"ok": true, "mime": "image/png", "png": at_limit["png"], "width": at_limit["width"], "height": at_limit["height"], "scale": at_limit["scale"]});
        assert!(envelope.to_string().len() <= MAX_SCREENSHOT_REPLY_BYTES, "encoded reply {} <= {}", envelope.to_string().len(), MAX_SCREENSHOT_REPLY_BYTES);

        // Anything whose encoded reply would cross 24 MiB is refused rather than breaking the MCP wire.
        let too_big = vec![0u8; 19 * 1024 * 1024];
        assert!(build_screenshot_reply(&too_big, MAX_SCREENSHOT_SIDE, MAX_SCREENSHOT_SIDE, &retina2).is_err());
    }

    #[test]
    fn screenshot_scale_accepts_one_or_two_and_scales_against_backing_factor() {
        assert_eq!(validate_scale(None), Ok(1));
        assert_eq!(validate_scale(Some(1)), Ok(1));
        assert_eq!(validate_scale(Some(2)), Ok(2));
        for bad in [0, 3, 4] {
            assert!(validate_scale(Some(bad)).is_err(), "{bad} must be refused");
        }
        assert_eq!(snapshot_width_for(1440.0, 2.0, 1).unwrap(), 720.0);
        assert_eq!(snapshot_width_for(1440.0, 2.0, 2).unwrap(), 1440.0);
        assert_eq!(snapshot_width_for(1440.0, 1.0, 1).unwrap(), 1440.0);
        assert_eq!(snapshot_width_for(1440.0, 1.0, 2).unwrap(), 2880.0);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn blank_png_detector_distinguishes_solid_from_composed() {
        use crate::snapshot_capture::{png_dimensions, png_has_non_blank_pixels};
        use objc2::AnyThread;
        use objc2_app_kit::{NSBitmapFormat, NSBitmapImageFileType, NSBitmapImageRep};
        use objc2_foundation::{NSDictionary, NSString};
        let make_png = |two_tone: bool| -> Vec<u8> {
            unsafe {
                let rep = NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bitmapFormat_bytesPerRow_bitsPerPixel(
                    NSBitmapImageRep::alloc(),
                    std::ptr::null_mut(),
                    16,
                    16,
                    8,
                    4,
                    true,
                    false,
                    &NSString::from_str("NSCalibratedRGBColorSpace"),
                    NSBitmapFormat::empty(),
                    64,
                    32,
                ).expect("allocate bitmap");
                let buf = std::slice::from_raw_parts_mut(rep.bitmapData(), 64 * 16);
                for px in buf.chunks_exact_mut(4) {
                    px.copy_from_slice(&[247, 245, 239, 255]);
                }
                if two_tone {
                    for y in 4..12 {
                        for x in 4..12 {
                            let off = y * 64 + x * 4;
                            buf[off..off + 4].copy_from_slice(&[27, 26, 22, 255]);
                        }
                    }
                }
                rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                    .expect("encode png")
                    .to_vec()
            }
        };
        let blank = make_png(false);
        let composed = make_png(true);
        assert_eq!(png_dimensions(&blank), Some((16, 16)));
        assert!(!png_has_non_blank_pixels(&blank), "a solid frame counts as blank");
        assert!(png_has_non_blank_pixels(&composed), "a two-tone composed frame is non-blank");
    }
}
