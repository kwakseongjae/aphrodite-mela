//! Main-thread WindowServer test for aphrodite_get_screenshot: proves capturing a composed main
//! window through WebKit's own snapshot API returns a non-blank PNG at both scale=1 and scale=2.
//!
//! Run on a Mac with a WindowServer session:
//!   cargo test --offline --manifest-path src-tauri/Cargo.toml --features window-screenshot-test --test window_screenshot

#[path = "../src/snapshot_capture.rs"]
mod snapshot_capture;

#[cfg(target_os = "macos")]
fn main() {
    use objc2::MainThreadMarker;
    use objc2_app_kit::{NSApplication, NSBackingStoreType, NSWindow, NSWindowStyleMask};
    use objc2_foundation::{NSDate, NSPoint, NSRect, NSRunLoop, NSSize, NSString};
    use objc2_web_kit::{WKWebView, WKWebViewConfiguration, WKWebsiteDataStore};
    use std::sync::mpsc::channel;
    use std::time::Duration;

    let mtm = MainThreadMarker::new().expect("harness=false test must run on the macOS main thread");
    let _app = NSApplication::sharedApplication(mtm);
    let rect = NSRect::new(NSPoint::new(-9000.0, -9000.0), NSSize::new(480.0, 320.0));
    let window = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            mtm.alloc(),
            rect,
            NSWindowStyleMask::Borderless,
            NSBackingStoreType::Buffered,
            false,
        )
    };
    let config = unsafe { WKWebViewConfiguration::new(mtm) };
    unsafe {
        let store = WKWebsiteDataStore::nonPersistentDataStore(mtm);
        config.setWebsiteDataStore(&store);
    }
    let webview = unsafe {
        WKWebView::initWithFrame_configuration(
            mtm.alloc(),
            NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(480.0, 320.0)),
            &config,
        )
    };
    window.setContentView(Some(&webview));
    window.orderFront(None);
    let html = NSString::from_str(
        "<!doctype html><html><body style='margin:0;background:#f7f5ef'><div style='margin:32px;width:240px;height:140px;background:#1b1a16'></div></body></html>",
    );
    unsafe {
        let _ = webview.loadHTMLString_baseURL(&html, None);
    }
    let run_loop = NSRunLoop::mainRunLoop();
    let deadline = std::time::Instant::now() + Duration::from_secs(2);
    while std::time::Instant::now() < deadline {
        let until = NSDate::dateWithTimeIntervalSinceNow(0.05);
        run_loop.runUntilDate(&until);
    }
    let backing = window.backingScaleFactor().max(1.0);
    let capture = |scale: u8| -> (Vec<u8>, u32, u32) {
        let (tx, rx) = channel();
        let w = snapshot_capture::snapshot_width_for(480.0, backing, scale).unwrap();
        snapshot_capture::capture_webview_into(&webview, w, tx);
        let wait_until = std::time::Instant::now() + Duration::from_secs(10);
        loop {
            if let Ok(res) = rx.try_recv() {
                return res.expect("snapshot succeeds");
            }
            assert!(std::time::Instant::now() < wait_until, "snapshot timed out");
            let until = NSDate::dateWithTimeIntervalSinceNow(0.05);
            run_loop.runUntilDate(&until);
        }
    };
    let (bytes1, w1, h1) = capture(1);
    let (bytes2, w2, h2) = capture(2);
    window.close();
    assert!(w1 > 0 && h1 > 0 && w2 > 0 && h2 > 0, "expected non-zero dimensions");
    assert!(w2 > w1, "scale=2 ({w2}) must be wider than scale=1 ({w1})");
    assert!(
        snapshot_capture::png_has_non_blank_pixels(&bytes1),
        "scale=1 capture of composed main window must not be blank"
    );
    assert!(
        snapshot_capture::png_has_non_blank_pixels(&bytes2),
        "scale=2 capture of composed main window must not be blank"
    );
    println!("ok: composed main window screenshot non-blank at scale=1 ({w1}x{h1}) and scale=2 ({w2}x{h2})");
}

#[cfg(not(target_os = "macos"))]
fn main() {}
