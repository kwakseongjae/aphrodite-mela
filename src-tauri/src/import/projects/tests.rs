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
    assert!(matches!(
        held.reader("a.htm", Kind::Document, 10),
        Err("symlink")
    ));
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
    let pick = grants
        .choose(&[src.path().into()], Some(false), now)
        .unwrap();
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
    assert_eq!(
        album.publish(dst.path(), &[second.sha.clone()]),
        Err("copy_limit")
    );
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
    let pick = grants
        .choose(&[src.path().into()], Some(true), now)
        .unwrap();
    let mut boards = 0;
    for folder in pick
        .folders
        .iter()
        .filter(|folder| !folder.names.is_empty())
    {
        let project = grants.get(&folder.grant, now).unwrap();
        let media = project.inspect("photo.png", 30 << 20).unwrap();
        project.publish(dst.path(), &[media.sha.clone()]).unwrap();
        assert!(crate::board::media_file(dst.path(), &media.sha).is_some());
        boards += 1;
    }
    assert_eq!(boards, 4);
}

// Run just this test in a fresh process so other cargo tests keep their descriptor limit.
fn under_descriptor_limit(max: libc::rlim_t, check: impl FnOnce()) {
    const CHILD: &str = "H3_NOFILE_FIXTURE";
    if std::env::var_os(CHILD).is_none() {
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                std::thread::current().name().unwrap(),
                "--nocapture",
            ])
            .env(CHILD, "1")
            .status()
            .unwrap();
        assert!(status.success());
        return;
    }
    let mut limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    unsafe {
        assert_eq!(libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit), 0);
        limit.rlim_cur = max;
        assert_eq!(libc::setrlimit(libc::RLIMIT_NOFILE, &limit), 0);
    }
    check();
}

#[test]
fn three_file_picks_preview_and_publish_without_retaining_descriptors() {
    under_descriptor_limit(64, || {
        let open_fds = || {
            (0..64)
                .filter(|&fd| unsafe { libc::fcntl(fd, libc::F_GETFD) } >= 0)
                .count()
        };
        let src = tempfile::Builder::new().prefix("picks-").tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let baseline = open_fds();
        let grants = Grants::default();
        let now = Instant::now();
        let mut picks = vec![];
        for pick in 0..3 {
            let mut paths = vec![];
            for i in 0..60 {
                let index = pick * 60 + i;
                let parent = src.path().join(index.to_string());
                fs::create_dir(&parent).unwrap();
                let page = parent.join("index.html");
                fs::write(&page, format!("{index}<img src='photo.png'>")).unwrap();
                picture(&parent.join("photo.png"), 9, index);
                paths.push(page);
            }
            let selection = grants.choose(&paths, None, now).unwrap();
            assert!(selection.issues.is_empty());
            assert_eq!(selection.folders.len(), 60);
            picks.push(selection);
        }
        assert_eq!(open_fds(), baseline);
        for selection in picks {
            for folder in selection.folders {
                let grant = grants.get(&folder.grant, now).unwrap();
                assert_eq!(folder.names, ["index.html"]);
                assert_eq!(
                    grant
                        .preview_text("index.html", Kind::Document, 64)
                        .unwrap(),
                    format!("{}<img src='photo.png'>", folder.name).as_bytes()
                );
                let media = grant.inspect("photo.png", 9).unwrap();
                grant
                    .publish(dst.path(), std::slice::from_ref(&media.sha))
                    .unwrap();
                let published = crate::board::media_file(dst.path(), &media.sha).unwrap();
                assert_eq!(
                    fs::read(published).unwrap()[8],
                    folder.name.parse::<u8>().unwrap()
                );
            }
        }
        assert_eq!(open_fds(), baseline);
        let tree = grants
            .choose(&[src.path().into()], Some(true), now)
            .unwrap();
        assert_eq!(tree.folders.len(), 181);
        assert_eq!(
            open_fds(),
            baseline + 1,
            "one descriptor for the whole tree"
        );
    });
}

#[test]
fn a_files_pick_refuses_replaced_or_resized_documents_and_a_replaced_parent() {
    let src = tempfile::tempdir().unwrap();
    let parent = src.path().join("pages");
    fs::create_dir(&parent).unwrap();
    let first = parent.join("one.html");
    let second = parent.join("two.html");
    fs::write(&first, "one").unwrap();
    fs::write(&second, "two").unwrap();
    let grants = Grants::default();
    let now = Instant::now();
    let selection = grants
        .choose(&[first.clone(), second.clone()], None, now)
        .unwrap();
    let grant = grants.get(&selection.folders[0].grant, now).unwrap();
    symlink(&first, parent.join("alias.html")).unwrap();
    assert_eq!(grant.preview_text("alias.html", Kind::Document, 64).unwrap(), b"one");
    fs::rename(&first, parent.join("original.html")).unwrap();
    fs::write(&first, "new").unwrap();
    assert_eq!(grant.preview_text("alias.html", Kind::Document, 64), Err("changed"));
    assert_eq!(
        grant.preview_text("one.html", Kind::Document, 64),
        Err("changed")
    );
    fs::remove_file(&first).unwrap();
    assert_eq!(
        grant.preview_text("one.html", Kind::Document, 64),
        Err("changed")
    );
    symlink("original.html", &first).unwrap();
    assert_eq!(
        grant.preview_text("one.html", Kind::Document, 64),
        Err("changed")
    );
    fs::write(&second, "longer").unwrap();
    assert_eq!(
        grant.preview_text("two.html", Kind::Document, 64),
        Err("changed")
    );
    fs::rename(&parent, src.path().join("original")).unwrap();
    fs::create_dir(&parent).unwrap();
    fs::write(parent.join("site.css"), "body{}").unwrap();
    assert_eq!(
        grant.preview_text("site.css", Kind::Style, 64),
        Err("changed")
    );
}

#[test]
fn a_thousand_subfolders_report_project_limit_under_a_small_descriptor_limit() {
    under_descriptor_limit(32, check_tree_project_limit);
}

fn check_tree_project_limit() {
    let src = tempfile::Builder::new().prefix("many-").tempdir().unwrap();
    fs::write(src.path().join("index.html"), "<p>root").unwrap();
    for i in 0..1000 {
        let folder = src.path().join(i.to_string());
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("index.html"), "<p>").unwrap();
    }
    let now = Instant::now();
    let grants = Grants::default();
    let pick = grants
        .choose(&[src.path().into()], Some(true), now)
        .unwrap();
    assert!(pick.issues.iter().any(|i| i.code == "project_limit"));
    assert!(pick.folders.is_empty());
    let os = grants.give(src.path(), now, true).unwrap();
    let described = grants.describe(&os.grant, true, now).unwrap();
    assert!(described.issues.iter().any(|i| i.code == "project_limit"));
    assert!(described.folders.is_empty());
    for i in 200..1000 {
        fs::remove_dir_all(src.path().join(i.to_string())).unwrap();
    }
    let pick = grants
        .choose(&[src.path().into()], Some(true), now)
        .unwrap();
    assert_eq!(pick.folders.len(), 201);
    assert!(pick.issues.is_empty());
    for child in &pick.folders[1..] {
        let grant = grants.get(&child.grant, now).unwrap();
        assert_eq!(
            grant
                .preview_text("index.html", Kind::Document, 10)
                .unwrap(),
            b"<p>"
        );
    }
}

#[test]
fn two_projects_bring_shared_files_under_the_picked_root_and_charge_their_own_copies() {
    let temp = tempfile::tempdir().unwrap();
    let root = temp.path().join("set");
    let shared = root.join("shared");
    fs::create_dir_all(&shared).unwrap();
    fs::write(shared.join("site.css"), "body{}").unwrap();
    picture(&shared.join("photo.png"), 16, 1);
    picture(&temp.path().join("else.png"), 16, 2);
    fs::write(shared.join(".private.css"), "p{}").unwrap();
    symlink("../../else.png", shared.join("link.png")).unwrap();
    for name in ["Alpha", "Beta"] {
        fs::create_dir(root.join(name)).unwrap();
        fs::write(root.join(name).join("index.html"), "<p>").unwrap();
        symlink("../shared/photo.png", root.join(name).join("local.png")).unwrap();
    }
    let grants = Grants::default();
    let now = Instant::now();
    let pick = grants.choose(&[root.clone()], Some(true), now).unwrap();
    fs::rename(&root, temp.path().join("held")).unwrap();
    fs::create_dir(&root).unwrap();
    let dst = tempfile::tempdir().unwrap();
    let mut seen = 0;
    let mut shared_hash = None;
    for folder in pick.folders.iter().filter(|f| !f.names.is_empty()) {
        let project = grants.get(&folder.grant, now).unwrap();
        if let Some(sha) = &shared_hash {
            assert_eq!(
                project.publish(dst.path(), std::slice::from_ref(sha)),
                Err("invalid_grant")
            );
        }
        let read_budget = project.budget.lock().unwrap().read.clone();
        let before = *read_budget.lock().unwrap();
        assert_eq!(
            project
                .preview_text("../shared/site.css", Kind::Style, 10)
                .unwrap(),
            b"body{}"
        );
        let pic = project.inspect("../shared/photo.png", 16).unwrap();
        let spent = before - *read_budget.lock().unwrap();
        assert_eq!(spent, if seen == 0 { 22 } else { 0 });
        assert_eq!(project.inspect("local.png", 16).unwrap(), pic);
        assert_eq!(
            project.inspect("../../else.png", 16).unwrap_err(),
            "outside"
        );
        assert_eq!(
            project.inspect("../shared/link.png", 16).unwrap_err(),
            "outside"
        );
        assert_eq!(
            project.inspect("../shared/photo.png", 15).unwrap_err(),
            "read_limit"
        );
        assert_eq!(
            project.preview_text("../shared/.private.css", Kind::Style, 10),
            Err("hidden")
        );
        shared_hash = Some(pic.sha.clone());
        project.publish(dst.path(), &[pic.sha]).unwrap();
        assert_eq!(project.budget.lock().unwrap().copy, COPY_BYTES - 16);
        seen += 1;
    }
    assert_eq!(seen, 2);
}

#[test]
#[cfg_attr(not(feature = "frontend-tests"), ignore = "requires frontend dependencies; npm run test:desktop")]
fn typescript_plans_and_retries_with_real_native_grants() {
    use serde_json::{json, Value};
    use std::io::{BufRead, BufReader, Write};
    use std::process::{Command, Stdio};

    let src = tempfile::Builder::new().prefix("tree-").tempdir().unwrap();
    let dst = tempfile::tempdir().unwrap();
    picture(&src.path().join("photo.png"), 60 << 20, 1);
    for name in ["Alpha", "Beta"] {
        fs::create_dir(src.path().join(name)).unwrap();
        fs::write(
            src.path().join(name).join("index.html"),
            "<img src='../photo.png'>",
        )
        .unwrap();
    }
    let grants = Grants::default();
    let pick = grants
        .choose(&[src.path().into()], Some(true), Instant::now())
        .unwrap();
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let mut node = Command::new(repo.join("node_modules/.bin/tsx"))
        .current_dir(repo)
        .args([
            "--import",
            "./tests/support/raw.mjs",
            "tests/support/native-project-plan.ts",
        ])
        .arg(serde_json::to_string(&pick).unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut reply = node.stdin.take().unwrap();
    for line in BufReader::new(node.stdout.take().unwrap()).lines() {
        let call: Value = serde_json::from_str(&line.unwrap()).unwrap();
        let answer = (|| -> Result<Value, Code> {
            let project = grants.get(call["grant"].as_str().unwrap(), Instant::now())?;
            let name = call["name"].as_str().unwrap_or_default();
            let limit = call["limit"].as_u64().unwrap_or_default();
            match call["cmd"].as_str().unwrap() {
                "html_import_read" => Ok(json!(project.preview_text(
                    name,
                    serde_json::from_value(call["kind"].clone()).unwrap(),
                    limit
                )?)),
                "html_project_inspect" => Ok(json!(project.inspect(name, limit)?)),
                "html_project_publish" => {
                    let hashes: Vec<String> =
                        serde_json::from_value(call["hashes"].clone()).unwrap();
                    project.publish(dst.path(), &hashes)?;
                    Ok(Value::Null)
                }
                "html_project_check" => Ok(Value::Null),
                _ => panic!("unexpected project command: {}", call["cmd"]),
            }
        })();
        let response = match answer {
            Ok(value) => json!({"value": value}),
            Err(code) => json!({"error": code}),
        };
        writeln!(reply, "{response}").unwrap();
    }
    assert!(node.wait().unwrap().success());
    for folder in pick.folders.iter().filter(|f| !f.names.is_empty()) {
        let grant = grants.get(&folder.grant, Instant::now()).unwrap();
        assert_eq!(grant.budget.lock().unwrap().copy, 40 << 20);
    }
}
