use super::*;
use std::os::unix::fs::symlink;

#[test]
fn a_tree_reports_omissions_and_refuses_to_read_a_replaced_project() {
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
    let grants = Grants::default();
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
    assert!(matches!(held.reader("a.htm", Kind::Document, 10), Err("symlink")));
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
    let grants = Grants::default();
    let now = Instant::now();
    let selection = grants
        .choose(
            &[temp.path().join("a.html"), temp.path().join("missing.html")],
            None,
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
    let grants = Grants::default();
    let selection = grants.choose(&paths, None, Instant::now()).unwrap();
    assert_eq!(selection.folders.len(), 1);
    assert_eq!(selection.folders[0].names.len(), 35);
    assert!(selection
        .issues
        .iter()
        .any(|i| i.name == "page.jsx" && i.code == "not_html"));
    assert_eq!(grants.0.lock().unwrap().len(), 1);
}

#[test]
fn one_oversized_folder_cannot_consume_another_projects_scan_allowance() {
    let temp = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    let big = temp.path().join("A");
    let small = temp.path().join("B");
    fs::create_dir(&big).unwrap();
    fs::create_dir(&small).unwrap();
    for i in 0..=MAX_SCAN {
        fs::write(big.join(format!("{i}")), "").unwrap();
    }
    fs::write(small.join("index.html"), "<p>").unwrap();
    let selection = Grants::default()
        .choose(&[temp.path().into()], Some(true), Instant::now())
        .unwrap();
    assert!(selection
        .issues
        .iter()
        .any(|i| i.name == "A" && i.code == "folder_limit"));
    assert!(selection
        .folders
        .iter()
        .any(|f| f.name == "B" && f.names == ["index.html"]));
}

#[test]
fn neither_a_project_pick_nor_an_os_folder_handover_changes_the_asset_scope() {
    let temp = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    let selected = temp.path().join("project");
    fs::create_dir(&selected).unwrap();
    let file = selected.join("index.html");
    fs::write(&file, "<p>").unwrap();
    let mut context = tauri::test::mock_context(tauri::test::noop_assets());
    context.config_mut().identifier = temp.path().to_str().unwrap().into();
    let app = tauri::test::mock_builder().build(context).unwrap();
    let scope = app.asset_protocol_scope();
    let probe = || [temp.path(), &selected, &file].map(|p| scope.is_allowed(p));
    let now = Instant::now();
    let grants = Grants::default();
    for os in [false, true] {
        assert_eq!(probe(), [false; 3]);
        let choice = if os {
            let grant = grants.give(&selected, now, true).unwrap().grant;
            grants.describe(&grant, true, now).unwrap()
        } else {
            grants
                .choose(std::slice::from_ref(&selected), Some(true), now)
                .unwrap()
        };
        let id = &choice.folders[0].grant;
        assert!(grants
            .get(id, now)
            .unwrap()
            .reader("index.html", Kind::Document, 10)
            .is_ok());
        assert_eq!(probe(), [false; 3]);
        assert!(matches!(
            grants.get(id, now + LIFETIME),
            Err("expired_grant")
        ));
        assert_eq!(probe(), [false; 3]);
    }
}

#[test]
fn a_substituted_directory_in_a_files_pick_never_becomes_a_folder_grant() {
    let temp = tempfile::Builder::new().prefix("h3-").tempdir().unwrap();
    let replaced = temp.path().join("was.html");
    fs::create_dir(&replaced).unwrap();
    fs::write(replaced.join("unexpected.html"), "<p>").unwrap();
    let actual = temp.path().join("selected.htm");
    fs::write(&actual, "<p>").unwrap();
    let choice = Grants::default()
        .choose(&[replaced, actual], None, Instant::now())
        .unwrap();
    assert_eq!(choice.folders[0].names, ["selected.htm"]);
    assert!(choice
        .issues
        .iter()
        .any(|i| i.name == "was.html" && i.code == "changed"));
}

fn picture(path: &Path, size: u64, variant: u8) {
    use std::io::Write;
    let mut file = fs::File::create(path).unwrap();
    file.write_all(b"\x89PNG\r\n\x1a\n").unwrap();
    file.write_all(&[variant]).unwrap();
    file.set_len(size).unwrap();
}

#[test]
fn replanning_an_album_reuses_60_mib_and_only_successful_publication_uses_copy_budget() {
    let src = tempfile::Builder::new().prefix("album-").tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();
    let picture_path = src.path().join("one.png");
    let size = 60 << 20;
    picture(&picture_path, size, 1);
    let grants = Grants::default();
    let now = Instant::now();
    let pick = grants.choose(&[src.path().into()], Some(false), now).unwrap();
    let album = grants.get(&pick.folders[0].grant, now).unwrap();
    let first = album.inspect("one.png", size).unwrap();
    picture(&picture_path, size, 2);
    assert_eq!(album.inspect("one.png", size).unwrap(), first);
    let hashes = [first.sha];
    assert_eq!(album.publish(&picture_path, &hashes), Err("io"));
    assert_eq!(album.inspect("one.png", size).unwrap().sha, hashes[0]);
    album.publish(dst.path(), &hashes).unwrap();
    album.publish(dst.path(), &hashes).unwrap();
    picture(&src.path().join("two.png"), 41 << 20, 3);
    let second = album.inspect("two.png", 41 << 20).unwrap();
    assert_eq!(album.publish(dst.path(), &[second.sha.clone()]), Err("copy_limit"));
    assert!(crate::board::media_file(dst.path(), &second.sha).is_none());
}

#[test]
fn four_subprojects_publish_30_mib_each_from_one_selection() {
    let src = tempfile::Builder::new().prefix("tree-").tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();
    for i in 0..4 {
        let child = src.path().join(i.to_string());
        fs::create_dir(&child).unwrap();
        fs::write(child.join("index.html"), "<img src='photo.png'>").unwrap();
        picture(&child.join("photo.png"), 30 << 20, i);
    }
    let grants = Grants::default();
    let now = Instant::now();
    let pick = grants.choose(&[src.path().into()], Some(true), now).unwrap();
    let mut boards = 0;
    for folder in pick.folders.iter().filter(|folder| !folder.names.is_empty()) {
        let project = grants.get(&folder.grant, now).unwrap();
        let media = project.inspect("photo.png", 30 << 20).unwrap();
        project.publish(dst.path(), &[media.sha.clone()]).unwrap();
        assert!(crate::board::media_file(dst.path(), &media.sha).is_some());
        boards += 1;
    }
    assert_eq!(boards, 4);
}

#[test]
fn a_thousand_subfolders_report_project_limit_under_a_small_descriptor_limit() {
    // The soft limit belongs to the process. Other cargo tests keep their normal limit.
    const CHILD: &str = "H3_NOFILE_FIXTURE";
    if std::env::var_os(CHILD).is_none() {
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "import::projects::tests::a_thousand_subfolders_report_project_limit_under_a_small_descriptor_limit", "--nocapture"])
            .env(CHILD, "1").status().unwrap();
        assert!(status.success());
        return;
    }
    let mut limit = libc::rlimit {rlim_cur: 0, rlim_max: 0};
    unsafe {
        assert_eq!(libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit), 0);
        limit.rlim_cur = limit.rlim_cur.min(32);
        assert_eq!(libc::setrlimit(libc::RLIMIT_NOFILE, &limit), 0);
    }
    let src = tempfile::Builder::new().prefix("many-").tempdir().unwrap();
    fs::write(src.path().join("index.html"), "<p>root").unwrap();
    for i in 0..1000 {
        let folder = src.path().join(i.to_string());
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("index.html"), "<p>").unwrap();
    }
    let now = Instant::now();
    let grants = Grants::default();
    let pick = grants.choose(&[src.path().into()], Some(true), now).unwrap();
    assert!(pick.issues.iter().any(|i| i.code == "project_limit"));
    assert!(pick.folders.is_empty());
    let os = grants.give(src.path(), now, true).unwrap();
    let described = grants.describe(&os.grant, true, now).unwrap();
    assert!(described.issues.iter().any(|i| i.code == "project_limit"));
    assert!(described.folders.is_empty());
    for i in 200..1000 { fs::remove_dir_all(src.path().join(i.to_string())).unwrap(); }
    let pick = grants.choose(&[src.path().into()], Some(true), now).unwrap();
    assert_eq!(pick.folders.len(), 201);
    assert!(pick.issues.is_empty());
    for child in &pick.folders[1..] {
        let grant = grants.get(&child.grant, now).unwrap();
        assert_eq!(grant.preview_text("index.html", Kind::Document, 10).unwrap(), b"<p>");
    }
}
