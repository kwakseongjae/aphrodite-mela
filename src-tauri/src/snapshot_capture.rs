//! WebKit snapshot helpers shared by the desktop snapshot commands and the main-thread window capture test.

/// Maximum pixel dimension for the longer side of a main-window screenshot (M4).
/// Even an incompressible 2048x2048 RGBA image base64-encodes under the 24 MiB MCP reply cap.
#[allow(dead_code)]
pub const MAX_SCREENSHOT_SIDE: u32 = 2048;

/// MCP adapter wire limit (matches mcp/aphrodite-mcp/protocol.mjs and mcp/native/src/main.rs).
#[allow(dead_code)]
pub const MAX_SCREENSHOT_REPLY_BYTES: usize = 24 * 1024 * 1024;

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ScreenshotPlan {
    pub snapshot_width: f64,
    pub effective_scale: f64,
    pub target_width: u32,
    pub target_height: u32,
}

#[allow(dead_code)]
pub fn validate_scale(scale: Option<u8>) -> Result<u8, String> {
    match scale.unwrap_or(1) {
        1 => Ok(1),
        2 => Ok(2),
        _ => Err("screenshot scale must be 1 or 2.".into()),
    }
}

/// Plans a main-window capture bounded to `MAX_SCREENSHOT_SIDE` pixels on the longer side.
/// Returns the point width for WKSnapshotConfiguration, expected pixels, and the effective scale used.
#[allow(dead_code)]
pub fn plan_screenshot(
    logical_width: f64,
    logical_height: f64,
    backing_scale: f64,
    requested_scale: Option<u8>,
) -> Result<ScreenshotPlan, String> {
    let requested = validate_scale(requested_scale)? as f64;
    let w = if logical_width.is_finite() && logical_width > 0.0 { logical_width } else { 1.0 };
    let h = if logical_height.is_finite() && logical_height > 0.0 { logical_height } else { 1.0 };
    let backing = if backing_scale.is_finite() && backing_scale >= 1.0 { backing_scale } else { 1.0 };
    let longer = w.max(h);
    let max_scale = (MAX_SCREENSHOT_SIDE as f64) / longer;
    let clamped = requested.min(max_scale);
    let target_width = (w * clamped).floor().max(1.0).min(MAX_SCREENSHOT_SIDE as f64) as u32;
    let target_height = (h * clamped).floor().max(1.0).min(MAX_SCREENSHOT_SIDE as f64) as u32;
    let effective_scale = if requested <= max_scale {
        requested
    } else {
        (clamped * 10_000.0).round() / 10_000.0
    };
    let snapshot_width = ((target_width as f64) / backing).max(1.0);
    Ok(ScreenshotPlan {
        snapshot_width,
        effective_scale,
        target_width,
        target_height,
    })
}

/// Snapshot point width so WebKit produces `logical_width * requested_scale` pixels regardless of display backing scale.
#[allow(dead_code)]
pub fn snapshot_width_for(logical_width: f64, backing_scale: f64, requested_scale: u8) -> Result<f64, String> {
    let scale = validate_scale(Some(requested_scale))?;
    let width = if logical_width.is_finite() && logical_width > 0.0 { logical_width } else { 1.0 };
    let backing = if backing_scale.is_finite() && backing_scale >= 1.0 { backing_scale } else { 1.0 };
    Ok(((width * scale as f64) / backing).max(1.0))
}

/// Reads width and height from a PNG's IHDR chunk, or None if bytes are not a valid PNG header.
#[allow(dead_code)]
pub fn png_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    const SIG: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    if bytes.len() < 24 || &bytes[..8] != SIG || &bytes[12..16] != b"IHDR" {
        return None;
    }
    let w = u32::from_be_bytes([bytes[16], bytes[17], bytes[18], bytes[19]]);
    let h = u32::from_be_bytes([bytes[20], bytes[21], bytes[22], bytes[23]]);
    if w == 0 || h == 0 { None } else { Some((w, h)) }
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
pub fn capture_webview_into(
    webview: &objc2_web_kit::WKWebView,
    snapshot_width: f64,
    sender: std::sync::mpsc::Sender<Result<(Vec<u8>, u32, u32), String>>,
) {
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKSnapshotConfiguration;

    // Everything here runs on the main thread: that is where with_webview (and the main-thread test) puts us.
    let marker = unsafe { objc2_foundation::MainThreadMarker::new_unchecked() };
    let config = unsafe { WKSnapshotConfiguration::new(marker) };
    unsafe {
        config.setSnapshotWidth(Some(&objc2_foundation::NSNumber::new_f64(snapshot_width)));
        // Capture what the render tree already holds: works both for off-screen render windows and when
        // the main window is behind another app (such as a terminal running Claude Code).
        config.setAfterScreenUpdates(false);
    }
    let handler = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
        if image.is_null() {
            let _ = sender.send(Err(if error.is_null() { "the page did not render".into() } else { "the page did not render".into() }));
            return;
        }
        let image: &NSImage = unsafe { &*image };
        let encoded = unsafe {
            image.TIFFRepresentation().and_then(|tiff| {
                NSBitmapImageRep::imageRepWithData(&tiff).and_then(|rep| {
                    let w = rep.pixelsWide().max(0) as u32;
                    let h = rep.pixelsHigh().max(0) as u32;
                    rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                        .map(|data| (data.to_vec(), w, h))
                })
            })
        };
        let _ = sender.send(match encoded {
            Some((bytes, w, h)) => {
                let (pw, ph) = png_dimensions(&bytes).unwrap_or((w, h));
                Ok((bytes, pw, ph))
            }
            None => Err("could not encode the picture".into()),
        });
    });
    unsafe {
        webview.takeSnapshotWithConfiguration_completionHandler(Some(&config), &handler);
    }
    let _ = std::mem::size_of::<Retained<AnyObject>>();
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
pub fn png_has_non_blank_pixels(bytes: &[u8]) -> bool {
    use objc2_app_kit::NSBitmapImageRep;
    use objc2_foundation::NSData;
    let data = NSData::with_bytes(bytes);
    let Some(rep) = NSBitmapImageRep::imageRepWithData(&data) else {
        return false;
    };
    let w = rep.pixelsWide();
    let h = rep.pixelsHigh();
    let spp = rep.samplesPerPixel() as usize;
    let bpr = rep.bytesPerRow() as usize;
    let ptr = rep.bitmapData();
    if w <= 0 || h <= 0 || spp < 3 || ptr.is_null() {
        return false;
    }
    let slice = unsafe { std::slice::from_raw_parts(ptr, bpr * h as usize) };
    let mut first: Option<[u8; 3]> = None;
    let mut any_opaque = false;
    let step_x = (w as usize / 64).max(1);
    let step_y = (h as usize / 64).max(1);
    for y in (0..h as usize).step_by(step_y) {
        for x in (0..w as usize).step_by(step_x) {
            let off = y * bpr + x * spp;
            if off + spp > slice.len() {
                continue;
            }
            let alpha = if spp >= 4 { slice[off + 3] } else { 255 };
            if alpha > 0 {
                any_opaque = true;
            }
            let rgb = [slice[off], slice[off + 1], slice[off + 2]];
            match first {
                None => first = Some(rgb),
                Some(prev) if prev != rgb && any_opaque => return true,
                _ => {}
            }
        }
    }
    false
}
