// The offline harness verifies this scope update against the locked Tauri window handler.
use super::*;

#[test]
fn measure_native_drop_scope() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("folder");
    let child = root.join("more");
    fs::create_dir_all(&child).unwrap();
    let page = root.join("one.html");
    let sibling = root.join("other.html");
    let deep = child.join("two.html");
    for file in [&page, &sibling, &deep] { fs::write(file, "<p>").unwrap(); }
    let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    assert_eq!(config["app"]["windows"][0]["dragDropEnabled"], false);
    for path in [&page, &root] {
        let mut context = tauri::test::mock_context(tauri::test::noop_assets());
        context.config_mut().identifier = temp.path().to_str().unwrap().into();
        context.config_mut().app.security.asset_protocol.scope = serde_json::from_value(config["app"]["security"]["assetProtocol"]["scope"].clone()).unwrap();
        let app = tauri::test::mock_builder().build(context).unwrap();
        let scope = app.asset_protocol_scope();
        let probes = [temp.path(), &root, &page, &sibling, &deep];
        let measure = || probes.map(|p| scope.is_allowed(p));
        let before = measure();
        let mut grants = Grants::default();
        let now = Instant::now();
        let chosen = grants.give(path, now, false).unwrap();
        assert_eq!(measure(), before);
        let scopes = app.state::<tauri::scope::Scopes>();
        // BEGIN TAURI DROP
        if path.is_file() {
            let _ = scopes.allow_file(path);
        } else {
            let _ = scopes.allow_directory(path, true);
        }
        // END TAURI DROP
        let after = measure();
        assert!(matches!(grants.get(&chosen.grant, now + LIFETIME), Err("expired_grant")));
        let expired = measure();
        println!("{:?} before={before:?} drop={after:?} expired={expired:?}", path.file_name().unwrap());
        assert_eq!(before, [false; 5]);
        assert_eq!(expired, after);
        let expected = if path.is_file() { [false, false, true, false, false] } else { [false, true, true, true, true] };
        assert_eq!(after, expected);
    }
}

// Calibrate the live WKWebView probe against an actual Tauri scope object.
#[path = "../../../scripts/html-drop-probe/watch.rs"]
mod web_drop_watch;
