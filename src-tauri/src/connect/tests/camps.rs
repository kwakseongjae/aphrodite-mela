use super::super::{
    camps::{Camp, Selection},
    limits,
};
use super::*;
use serde_json::json;

#[test]
fn file_cells_are_atomic_independent_and_require_a_matching_confirmation() {
    let h = Home::new();
    let e = &h.engine;
    let apps = &e.home.join("apps");
    fs::create_dir_all(apps.join("Antigravity.app")).unwrap();
    let mut e = Engine::new(e.home.clone(), e.exe.clone(), STABLE_ID);
    e.app_dirs.push(apps.clone());
    let original = r#"{"mcpServers":{"aphrodite":{"command":"private"},"other":{}}}"#;
    let path = h.file(Tool::Antigravity, original);
    let choose = |camp| Selection::new(camp);
    let mut picked = choose(Camp::Antigravity);
    let results = json!(e.selected(&[choose(Camp::GeminiCli), picked.clone()]));
    assert_eq!(results[0]["state"], "failed");
    assert_eq!(results[1]["state"], "needs_confirmation");
    assert!(!results.to_string().contains("private"));
    assert_eq!(fs::read_to_string(&path).unwrap(), original);
    picked.confirm_replacement = true;
    picked.fingerprint = results[1]["fingerprint"].as_str().map(String::from);
    assert_eq!(
        json!(e.change_camp(&picked, Action::Connect))["state"],
        "connected"
    );
    assert!(fs::read_dir(path.parent().unwrap())
        .unwrap()
        .flatten()
        .any(|f| f.path().extension().is_some_and(|ext| ext == "bak")
            && fs::read_to_string(f.path()).unwrap() == original));
    assert_eq!(
        json!(e.change_camp(&picked, Action::Remove))["state"],
        "disconnected"
    );
    assert!(fs::read_to_string(path).unwrap().contains("other"));
}

#[test]
fn discovery_cannot_claim_a_merged_grok_entry() {
    let h = Home::new();
    let doctor: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../tests/fixtures/connect-camps/grok-doctor.json"
    ))
    .unwrap();
    let imported = &doctor["servers"][0];
    assert_eq!(imported["source"], "~/.claude.json");
    let claude = json!({"mcpServers":{"aphrodite":{"command":imported["target"]}}}).to_string();
    let protected = h.file(Tool::ClaudeCode, &claude);
    let cell = json!(h.engine.cell(Camp::GrokBuild).unwrap());
    assert_eq!(cell["owned"], false);
    assert_eq!(cell["connected"], false);
    let list: serde_json::Value = serde_json::from_str(include_str!(
        "../../../../tests/fixtures/connect-camps/grok-list.json"
    ))
    .unwrap();
    let native = &list[0];
    assert_eq!(native["name"], imported["name"]);
    assert_eq!(native["scope"], "user");
    // Even a native user-scope definition, with no receipt, is not ours to remove.
    h.file(
        Tool::GrokTerminal,
        &format!("[mcp_servers.aphrodite]\ncommand = {}\n", native["command"]),
    );
    let cell = json!(h.engine.cell(Camp::GrokBuild).unwrap());
    assert_eq!(cell["notOurs"], true);
    assert_eq!(cell["owned"], false);
    assert!(cell.get("path").is_none());
    assert_eq!(
        json!(h
            .engine
            .change_camp(&Selection::new(Camp::GrokBuild), Action::Remove))["code"],
        "foreign_entry"
    );
    assert_eq!(fs::read_to_string(protected).unwrap(), claude);
    assert!(!h.engine.app_data.exists());
}

#[test]
fn usage_parsers_project_only_display_fields_and_identify_codex_windows_by_duration() {
    let claude = json!(limits::claude_rows(include_bytes!(
        "../../../../tests/fixtures/connect-camps/claude-usage.jsonl"
    ))
    .unwrap());
    assert_eq!(claude[1]["kind"], "future_window");
    assert_eq!(claude[0]["percent"], 81.5);
    let codex = json!(limits::codex_rows(include_bytes!(
        "../../../../tests/fixtures/connect-camps/codex-limits.jsonl"
    ))
    .unwrap());
    assert_eq!(codex[0]["windowDurationMins"], 10080);
    assert_eq!(codex[1]["windowDurationMins"], 300);
    assert!(!format!("{claude}{codex}").contains("PRIVATE"));
}

fn playback(h: &mut Home, name: &str, scenario: &str) {
    let bin = h.engine.home.join("bin");
    fs::create_dir_all(&bin).unwrap();
    let script = format!(
        "#!/bin/sh\nTOOL={name}\nSCENARIO={scenario}\n{}",
        include_str!("../../../../tests/fixtures/connect-camps/playback.sh")
    );
    let path = bin.join(name);
    fs::write(&path, script).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
    h.engine.cli_dirs = vec![bin];
    h.engine.exe = "/Applications/Aphrodite Preview.app/Contents/MacOS/aphrodite-mcp".into();
}
#[test]
fn new_cli_registrations_use_user_scope_and_survive_a_partial_cli_failure() {
    for (camp, tool, name, original) in [
        (Camp::GrokBuild, Tool::GrokTerminal, "grok", "# neighbor\n"),
        (
            Camp::GeminiCli,
            Tool::GeminiCli,
            "gemini",
            r#"{"neighbor":"private"}"#,
        ),
    ] {
        let mut h = Home::new();
        let path = h.file(tool, original);
        let choice = Selection::new(camp);
        for (scenario, expected) in [
            ("exists", "cli_add_failed"),
            ("not_found", "cli_add_failed"),
            ("malformed", "cli_add_failed"),
            ("oversized", "cli_output_limit"),
            ("slow", "cli_timeout"),
            ("after_write_slow", "cli_timeout"),
        ] {
            playback(&mut h, name, scenario);
            h.engine.cli_timeout = std::time::Duration::from_millis(250);
            assert_eq!(
                json!(h.engine.change_camp(&choice, Action::Connect))["code"],
                expected
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), original);
        }
        playback(&mut h, name, "found");
        assert_eq!(
            json!(h.engine.change_camp(&choice, Action::Connect))["state"],
            "connected"
        );
        assert_eq!(json!(h.engine.cell(camp).unwrap())["owned"], true);
        assert_eq!(
            json!(h.engine.change_camp(&choice, Action::Connect))["code"],
            "already_connected"
        );
        assert_eq!(
            json!(h.engine.change_camp(&choice, Action::Remove))["state"],
            "disconnected"
        );
        assert_eq!(fs::read_to_string(path).unwrap(), original);
    }
}
#[test]
fn versions_and_limits_use_verified_bounded_programs() {
    for (name, camp) in [
        ("claude", Camp::ClaudeCode),
        ("codex", Camp::Codex),
        ("grok", Camp::GrokBuild),
        ("agy", Camp::Antigravity),
        ("gemini", Camp::GeminiCli),
    ] {
        let mut h = Home::new();
        assert_eq!(h.engine.version(camp), Err(Code::CliNotFound));
        for (scenario, expected) in [
            ("found", Ok("1.2.3".to_owned())),
            ("exists", Err(Code::CliGetFailed)),
            ("not_found", Err(Code::CliGetFailed)),
            ("malformed", Err(Code::CliUnrecognized)),
            ("slow", Err(Code::CliTimeout)),
            ("oversized", Err(Code::CliOutputLimit)),
        ] {
            playback(&mut h, name, scenario);
            h.engine.cli_timeout = std::time::Duration::from_millis(300);
            assert_eq!(h.engine.version(camp), expected);
        }
        let path = h.engine.cli_dirs[0].join(name);
        fs::set_permissions(path, fs::Permissions::from_mode(0o777)).unwrap();
        assert_eq!(h.engine.version(camp), Err(Code::CliUntrusted));
    }
}
#[test]
fn a_live_app_server_reply_finishes_before_the_server_exits() {
    let mut h = Home::new();
    fs::create_dir(&h.engine.codex_home).unwrap();
    for (name, tool, file, data) in [
        (
            "codex",
            Tool::Codex,
            "codex-limits.jsonl",
            include_str!("../../../../tests/fixtures/connect-camps/codex-limits.jsonl"),
        ),
        (
            "claude",
            Tool::ClaudeCode,
            "claude-usage.jsonl",
            include_str!("../../../../tests/fixtures/connect-camps/claude-usage.jsonl"),
        ),
    ] {
        playback(&mut h, name, "found");
        fs::write(h.engine.home.join(file), data).unwrap();
        let start = std::time::Instant::now();
        assert_eq!(limits::read(&h.engine, tool).unwrap().len(), 2);
        assert!(start.elapsed() < std::time::Duration::from_secs(2));
    }
}

#[test]
fn creating_google_settings_only_on_a_press_and_retiring_an_empty_failed_directory() {
    let mut h = Home::new();
    playback(&mut h, "gemini", "exists");
    let choice = Selection::new(Camp::GeminiCli);
    assert_eq!(json!(h.engine.cell(choice.tool).unwrap())["listed"], true);
    assert!(!h.engine.home.join(".gemini").exists());
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Connect))["code"],
        "cli_add_failed"
    );
    assert!(!h.engine.home.join(".gemini").exists());
    playback(&mut h, "gemini", "found");
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Connect))["state"],
        "connected"
    );
    assert!(h.engine.path(Tool::GeminiCli).is_file());
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Remove))["state"],
        "disconnected"
    );
}

#[test]
fn cursor_desktop_and_grok_cli_share_one_cell_and_never_mutate_claude() {
    let mut h = Home::new();
    playback(&mut h, "grok", "found");
    let apps = h.engine.home.join("apps");
    fs::create_dir_all(apps.join("Cursor.app/Contents")).unwrap();
    let mut dict = plist::Dictionary::new();
    dict.insert("CFBundleShortVersionString".into(), "3.32.1".into());
    plist::Value::Dictionary(dict)
        .to_file_xml(apps.join("Cursor.app/Contents/Info.plist"))
        .unwrap();
    h.engine.app_dirs = vec![apps];
    let original = r#"{"mcpServers":{"aphrodite":{"command":"/fixture/imported-sidecar"}}}"#;
    let claude = h.file(Tool::ClaudeCode, original);
    let choice = Selection::new(Camp::GrokBuild);
    let cell = json!(h.engine.cell(choice.tool).unwrap());
    assert_eq!(cell["found"], true);
    assert_eq!(cell["connected"], false);
    assert_eq!(cell["renamedFromCursor"], true);
    assert_eq!(cell["version"], "3.32.1");
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Connect))["state"],
        "connected"
    );
    assert!(h.engine.path(Tool::Cursor).exists());
    assert!(!h.engine.path(Tool::GrokTerminal).exists());
    // Model the two independent receipts an older desktop-only build can leave.
    h.file(Tool::GrokTerminal, "# other settings\n");
    connect(&h.engine, Tool::GrokTerminal, 29);
    let both = json!(h.engine.cell(choice.tool).unwrap());
    assert_eq!(both["reach"], json!(["desktop", "terminal"]));
    assert_eq!(both["terminalViaCompatibility"], false);
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Remove))["state"],
        "disconnected"
    );
    assert_eq!(
        fs::read_to_string(h.engine.path(Tool::GrokTerminal)).unwrap(),
        "# other settings\n"
    );
    assert_eq!(fs::read_to_string(claude).unwrap(), original);
}

#[test]
fn consent_is_per_tool_and_per_revision_and_an_unowned_match_cannot_be_disconnected() {
    let mut h = Home::new();
    playback(&mut h, "gemini", "found");
    let path = h.file(
        Tool::GeminiCli,
        &Tool::GeminiCli.file_snippet(h.engine.executable()),
    );
    let mut choice = Selection::new(Camp::GeminiCli);
    let first = json!(h.engine.change_camp(&choice, Action::Connect));
    assert_eq!(first["state"], "needs_confirmation");
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Remove))["code"],
        "foreign_entry"
    );
    fs::write(&path, "{}").unwrap();
    choice.confirm_replacement = true;
    choice.fingerprint = first["fingerprint"].as_str().map(String::from);
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Connect))["code"],
        "changed"
    );
    assert_eq!(fs::read_to_string(path).unwrap(), "{}");
}
