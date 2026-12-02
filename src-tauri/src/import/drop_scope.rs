use super::*;

#[test]
fn configured_windows_disable_native_drops() {
    let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let windows = config["app"]["windows"].as_array().unwrap();
    assert!(!windows.is_empty());
    for window in windows { assert_eq!(window["dragDropEnabled"], false); }
}

#[test]
fn the_offscreen_render_window_disables_native_drops() {
    let source = include_str!("../snapshot.rs");
    let (_, builder) = source.split_once("let window = WebviewWindowBuilder::new(").unwrap();
    let (options, _) = builder.split_once(".build()").unwrap();
    assert!(options.contains(".disable_drag_drop_handler()"));
}

fn with_file_and_folder(visit: impl Fn(&tauri::App<tauri::test::MockRuntime>, &Path, [&Path; 5])) {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("folder");
    let child = root.join("more");
    fs::create_dir_all(&child).unwrap();
    let page = root.join("one.html");
    let sibling = root.join("other.html");
    let deep = child.join("two.html");
    for file in [&page, &sibling, &deep] { fs::write(file, "<p>").unwrap(); }
    let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    for path in [&page, &root] {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = temp.path().to_str().unwrap().into();
        context.config_mut().app.security.asset_protocol.scope = serde_json::from_value(config["app"]["security"]["assetProtocol"]["scope"].clone()).unwrap();
        let app = tauri::test::mock_builder().build(context).unwrap();
        visit(&app, path, [temp.path(), &root, &page, &sibling, &deep]);
    }
}

#[test]
fn granting_a_file_or_directory_leaves_the_asset_scope_unchanged_through_expiry() {
    with_file_and_folder(|app, path, probes| {
        let scope = app.asset_protocol_scope();
        let measure = || probes.map(|p| scope.is_allowed(p));
        assert_eq!(measure(), [false; 5]);
        let grants = Grants::default();
        let now = Instant::now();
        let chosen = grants.give(path, now, false).unwrap();
        assert_eq!(measure(), [false; 5]);
        assert!(matches!(grants.get(&chosen.grant, now + LIFETIME), Err("expired_grant")));
        assert_eq!(measure(), [false; 5]);
    });
}

// Calibrate the live WKWebView probe against an actual Tauri scope object.
#[path = "../../../scripts/html-drop-probe/watch.rs"]
mod web_drop_watch;
