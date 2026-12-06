// Included only in the temporary app that can call the locked Tauri handler.
#[test]
fn measure_native_drop_scope() {
    with_file_and_folder(|app, path, probes| {
        let scope = app.asset_protocol_scope();
        let measure = || probes.map(|p| scope.is_allowed(p));
        let before = measure();
        assert_eq!(before, [false; 5]);
        let now = Instant::now();
        let grants = Grants::default();
        let chosen = grants.give(path, now, false).unwrap();
        assert_eq!(measure(), before);
        let web = tauri::WebviewWindowBuilder::new(app, "main", Default::default()).build().unwrap();
        web.as_ref().window().measure_native_drop(path.to_owned()).unwrap();
        let after = measure();
        assert!(matches!(grants.get(&chosen.grant, now + LIFETIME), Err("expired_grant")));
        let expired = measure();
        println!("{:?} before={before:?} drop={after:?} expired={expired:?}", path.file_name().unwrap());
        let expected = if path.is_file() { [false, false, true, false, false] } else { [false, true, true, true, true] };
        assert_eq!(after, expected);
        assert_eq!(expired, after);
    });
}
