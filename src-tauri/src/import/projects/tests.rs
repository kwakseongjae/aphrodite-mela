use super::*;
use std::os::unix::fs::symlink;

#[test]
fn one_tree_grant_pins_immediate_projects_and_reports_what_it_did_not_take() {
    let temp = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    let root = temp.path().join("set");
    let child = root.join("Alpha");
    fs::create_dir_all(child.join("deeper")).unwrap();
    for file in [
        "home.html",
        "Alpha/a.htm",
        "Alpha/ui.tsx",
        "Alpha/deeper/out.htm",
        ".private",
    ] {
        fs::write(root.join(file), "<p>").unwrap();
    }
    symlink(temp.path(), root.join("elsewhere")).unwrap();
    let now = Instant::now();
    let mut grants = Grants::default();
    let original = grants.give(&root, now, true).unwrap();
    let catalog = grants.describe(&original.grant, true, now).unwrap();
    assert_eq!(catalog.folders.len(), 2);
    assert_eq!(catalog.folders[0].names, ["home.html"]);
    let group = &catalog.folders[1];
    assert_eq!(group.names, ["a.htm"]);
    assert!(group
        .issues
        .iter()
        .any(|i| i.name == "ui.tsx" && i.code == "not_html"));
    assert!(group
        .issues
        .iter()
        .any(|i| i.name == "deeper" && i.code == "depth_limit"));
    assert!(catalog.folders[0]
        .issues
        .iter()
        .any(|i| i.code == "symlink"));
    assert!(catalog.folders[0].issues.iter().any(|i| i.code == "hidden"));
    fs::rename(&child, root.join("held")).unwrap();
    symlink(temp.path(), &child).unwrap();
    let held = grants.get(&group.grant, now).unwrap();
    assert!(held.reader("a.htm", Kind::Document, 10).is_ok());
    assert!(held.reader("../home.html", Kind::Document, 10).is_err());
    assert!(matches!(
        grants.get(&group.grant, now + LIFETIME),
        Err("expired_grant")
    ));
}

#[test]
fn preview_keeps_verified_bytes_in_the_grant_until_a_whole_board_is_ready() {
    let temp = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    let dst = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    fs::write(temp.path().join("a.html"), "<p>").unwrap();
    fs::write(temp.path().join("p.png"), b"\x89PNG\r\n\x1a\n").unwrap();
    let mut grants = Grants::default();
    let now = Instant::now();
    let selection = grants
        .choose(
            &[temp.path().join("a.html"), temp.path().join("missing.html")],
            false,
            now,
        )
        .unwrap();
    assert!(selection.issues.iter().any(|i| i.code == "missing"));
    let root = grants.get(&selection.folders[0].grant, now).unwrap();
    let media = root.inspect("p.png", 8).unwrap();
    assert_eq!(media.bytes, 8);
    assert_eq!(fs::read_dir(dst.path()).unwrap().count(), 0);
    fs::remove_file(temp.path().join("p.png")).unwrap();
    assert!(root.publish(dst.path(), &["0".repeat(64)]).is_err());
    root.publish(dst.path(), std::slice::from_ref(&media.sha))
        .unwrap();
    assert!(crate::board::media_file(dst.path(), &media.sha).is_some());
}

#[test]
fn many_selected_files_share_one_lease_and_sources_and_missing_files_are_reported() {
    let temp = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    let mut paths = vec![];
    for i in 0..35 {
        let p = temp.path().join(format!("{i:02}.html"));
        fs::write(&p, "<p>").unwrap();
        paths.push(p);
    }
    let jsx = temp.path().join("page.jsx");
    fs::write(&jsx, "<Page/>").unwrap();
    paths.push(jsx);
    let mut grants = Grants::default();
    let selection = grants.choose(&paths, false, Instant::now()).unwrap();
    assert_eq!(selection.folders.len(), 1);
    assert_eq!(selection.folders[0].names.len(), 35);
    assert!(selection
        .issues
        .iter()
        .any(|i| i.name == "page.jsx" && i.code == "not_html"));
    assert_eq!(grants.0.len(), 1);
}
