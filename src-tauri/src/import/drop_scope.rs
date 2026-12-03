use super::*;

#[test]
fn configured_windows_disable_native_drops() {
    let config: serde_json::Value = serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
    let windows = config["app"]["windows"].as_array().unwrap();
    assert!(!windows.is_empty());
    for window in windows { assert_eq!(window["dragDropEnabled"], false); }
}

// Inspect each method chain at its own token-tree depth. An option inside an argument,
// comment, string literal or another builder cannot satisfy this builder's check.
fn builders_disable_native_drops(tokens: proc_macro2::TokenStream) -> bool {
    use proc_macro2::{Delimiter, TokenTree};
    let mut words = Vec::new();
    for token in tokens {
        words.push(match token {
            TokenTree::Group(group) => {
                if !builders_disable_native_drops(group.stream()) { return false; }
                if group.delimiter() == Delimiter::Parenthesis { "()" } else { "{}" }.to_owned()
            }
            TokenTree::Literal(_) => "<literal>".to_owned(),
            other => other.to_string(),
        });
    }
    let words: Vec<_> = words.iter().map(String::as_str).collect();
    for start in 0..words.len() {
        if let ["WebviewWindowBuilder" | "WebviewBuilder", ":", ":", "new", "()", chain @ ..] = &words[start..] {
            let mut disabled = false;
            let built = chain.chunks_exact(3).take_while(|call| call[0] == "." && call[2] == "()").any(|call| {
                if call[1] == "disable_drag_drop_handler" { disabled = true; }
                call[1] == "build"
            });
            if !built || !disabled { return false; }
        }
    }
    true
}

#[test]
fn a_second_builder_must_disable_its_own_native_drops() {
    let safe = "WebviewWindowBuilder::new(app, label, url).disable_drag_drop_handler().build()";
    assert!(builders_disable_native_drops(safe.parse().unwrap()));
    for second in ["WebviewWindowBuilder", "tauri::webview::WebviewBuilder"] {
        let source = format!("fn windows() {{
            let window = {safe};
            let second = {second}::new(app, label, url).build();
        }}");
        assert!(!builders_disable_native_drops(source.parse().unwrap()), "accepted {second} with native drops");
    }
}

#[test]
fn all_product_webview_builders_disable_native_drops() {
    use quote::ToTokens;
    fn test_only(attrs: &[syn::Attribute]) -> bool {
        attrs.iter().any(|attr| attr.path().is_ident("test") || (attr.path().is_ident("cfg")
            && attr.parse_args::<syn::Ident>().is_ok_and(|cfg| cfg == "test")))
    }

    fn check_items(items: &[syn::Item], modules: &Path, source_dir: &Path, tests: &mut Vec<PathBuf>) -> bool {
        let mut ok = true;
        for item in items {
            if let syn::Item::Mod(module) = item {
                let dir = modules.join(module.ident.to_string());
                let test_only = test_only(&module.attrs);
                if let Some((_, children)) = &module.content {
                    if !test_only { ok &= check_items(children, &dir, &dir, tests); }
                } else if test_only {
                    if let Some(attr) = module.attrs.iter().find(|attr| attr.path().is_ident("path")) {
                        let syn::Expr::Lit(path) = &attr.meta.require_name_value().unwrap().value else { panic!("expected module path"); };
                        let syn::Lit::Str(path) = &path.lit else { panic!("expected module path string"); };
                        tests.push(source_dir.join(path.value()).canonicalize().unwrap());
                    } else {
                        // Both name.rs and name/mod.rs can own further modules under name/.
                        tests.push(dir.with_extension("rs"));
                        tests.push(dir);
                    }
                }
            } else if !matches!(item, syn::Item::Fn(f) if test_only(&f.attrs)) {
                ok &= builders_disable_native_drops(item.to_token_stream());
            }
        }
        ok
    }

    fn walk(dir: &Path, tests: &mut Vec<PathBuf>, failures: &mut Vec<PathBuf>) {
        for entry in fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, tests, failures);
            } else if path.extension().is_some_and(|ext| ext == "rs") {
                let file = syn::parse_file(&fs::read_to_string(&path).unwrap()).unwrap();
                let modules = match path.file_stem().and_then(|name| name.to_str()) {
                    Some("main" | "lib" | "mod") => dir.to_owned(),
                    _ => path.with_extension(""),
                };
                if !check_items(&file.items, &modules, dir, tests) { failures.push(path); }
            }
        }
    }

    let mut tests = vec![];
    let mut failures = vec![];
    walk(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut tests, &mut failures);
    failures.retain(|file| !tests.iter().any(|test| file.starts_with(test)));
    assert!(failures.is_empty(), "webview builder missing .disable_drag_drop_handler() before .build() in {failures:?}");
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
