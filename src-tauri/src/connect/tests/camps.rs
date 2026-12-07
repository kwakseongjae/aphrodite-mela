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
    fs::create_dir_all(apps.join("Claude.app")).unwrap();
    let mut e = Engine::new(e.home.clone(), e.exe.clone(), STABLE_ID);
    e.app_dirs.push(apps.clone());
    let original = r#"{"mcpServers":{"aphrodite":{"command":"private"},"other":{}}}"#;
    let path = h.file(Tool::ClaudeDesktop, original);
    let choose = |camp| Selection::new(camp);
    let mut picked = choose(Camp::ClaudeDesktop);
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
        "#!/bin/sh\nTOOL={name}\nSCENARIO={scenario}\nFIXTURE='{}'\n{}",
        h.engine.home.to_str().unwrap().replace('\'', r"'\''"),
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
        let default_timeout = h.engine.cli_timeout;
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
            // playback.sh sleeps 3 s for slow/after_write_slow (shorter than the 10 s default), and
            // stage_cli makes only that single CLI call; keep the default timeout for non-hanging cases.
            h.engine.cli_timeout = if matches!(scenario, "slow" | "after_write_slow") {
                std::time::Duration::from_millis(500)
            } else {
                default_timeout
            };
            assert_eq!(
                json!(h.engine.change_camp(&choice, Action::Connect))["code"],
                expected
            );
            assert_eq!(fs::read_to_string(&path).unwrap(), original);
        }
        h.engine.cli_timeout = default_timeout;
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
        let default_timeout = h.engine.cli_timeout;
        assert_eq!(h.engine.version(camp, true), Err(Code::CliNotFound));
        for (scenario, expected) in [
            ("found", Ok("1.2.3".to_owned())),
            ("exists", Err(Code::CliGetFailed)),
            ("not_found", Err(Code::CliGetFailed)),
            ("malformed", Err(Code::CliUnrecognized)),
            ("slow", Err(Code::CliTimeout)),
            ("oversized", Err(Code::CliOutputLimit)),
        ] {
            playback(&mut h, name, scenario);
            // playback.sh sleeps 3 s for slow (shorter than the 10 s default), and version() makes
            // only that single CLI call; keep the default timeout for every non-hanging case.
            h.engine.cli_timeout = if scenario == "slow" {
                std::time::Duration::from_millis(300)
            } else {
                default_timeout
            };
            assert_eq!(h.engine.version(camp, true), expected.map(Some));
        }
        h.engine.cli_timeout = default_timeout;
        let path = h.engine.cli_dirs[0].join(name);
        fs::set_permissions(path, fs::Permissions::from_mode(0o777)).unwrap();
        assert_eq!(h.engine.version(camp, true), Err(Code::CliUntrusted));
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

#[test]
fn fix1_meter_uses_only_account_auth_and_builtin_usage() {
    let mut h = Home::new();
    playback(&mut h, "claude", "isolated_usage");
    fs::write(
        h.engine.home.join("claude-usage.jsonl"),
        include_bytes!("../../../../tests/fixtures/connect-camps/claude-usage.jsonl"),
    )
    .unwrap();
    assert_eq!(limits::read(&h.engine, Tool::ClaudeCode).unwrap().len(), 2);
}

#[test]
fn fix1_verbose_usage_accepts_large_init_and_bounds_events_and_total_bytes() {
    let mut h = Home::new();
    playback(&mut h, "claude", "found");
    let report = include_str!("../../../../tests/fixtures/connect-camps/claude-usage.jsonl");
    let path = h.engine.home.join("claude-usage.jsonl");
    let event = |size| json!({"type":"system","skills":"x".repeat(size)}).to_string();
    fs::write(&path, format!("{}\n{report}", event(300 * 1024))).unwrap();
    assert_eq!(limits::read(&h.engine, Tool::ClaudeCode).unwrap().len(), 2);
    fs::write(&path, format!("{}\n{report}", event(1024 * 1024))).unwrap();
    assert_eq!(
        limits::read(&h.engine, Tool::ClaudeCode).err(),
        Some(Code::CliOutputLimit)
    );
    playback(&mut h, "claude", "endless");
    let start = std::time::Instant::now();
    assert_eq!(
        limits::read(&h.engine, Tool::ClaudeCode).err(),
        Some(Code::CliOutputLimit)
    );
    assert!(start.elapsed() < std::time::Duration::from_secs(40));
}

#[test]
fn fix1_cursor_alone_has_only_desktop_reach() {
    let mut h = Home::new();
    fs::create_dir(h.engine.home.join("Cursor.app")).unwrap();
    h.engine.app_dirs.push(h.engine.home.clone());
    let cell = json!(h.engine.cell(Camp::GrokBuild).unwrap());
    assert_eq!(cell["reach"], json!(["desktop"]));
    assert_eq!(cell["terminalViaCompatibility"], false);
}

#[test]
fn fix1_unverified_installation_is_found_but_never_written() {
    let mut h = Home::new();
    playback(&mut h, "agy", "found");
    let choice = Selection::new(Camp::Antigravity);
    assert_eq!(json!(h.engine.cell(choice.tool).unwrap())["found"], true);
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Connect))["code"],
        "unverified"
    );
    assert!(!h.engine.home.join(".gemini").exists());
    let path = h.file(Tool::Antigravity, "{ \"untouched\": true }");
    assert_eq!(
        json!(h.engine.change_camp(&choice, Action::Connect))["code"],
        "unverified"
    );
    assert_eq!(fs::read(path).unwrap(), b"{ \"untouched\": true }");
    assert!(!h.engine.home.join("launches").exists());
}

#[test]
fn fix1_disconnect_preserves_each_foreign_and_sibling_file_byte_for_byte() {
    for (camp, tool) in [
        (Camp::Codex, Tool::Codex),
        (Camp::GrokBuild, Tool::Cursor),
        (Camp::GrokBuild, Tool::GrokTerminal),
        (Camp::Antigravity, Tool::Antigravity),
        (Camp::GeminiCli, Tool::GeminiCli),
        (Camp::ClaudeDesktop, Tool::ClaudeDesktop),
    ] {
        for sibling in [false, true] {
            let mut h = Home::new();
            if tool == Tool::Cursor {
                fs::create_dir(h.engine.home.join("Cursor.app")).unwrap();
                h.engine.app_dirs.push(h.engine.home.clone());
            }
            let path = if sibling {
                let path = h.file(
                    tool,
                    if matches!(tool, Tool::Codex | Tool::GrokTerminal) {
                        "# keep\n"
                    } else {
                        "{ \"keep\" : true }"
                    },
                );
                let other = Engine::new(
                    h.engine.home.clone(),
                    "/Applications/Preview.app/sidecar".into(),
                    &format!("{STABLE_ID}.preview"),
                );
                connect(&other, tool, 17);
                path
            } else {
                h.file(tool, &tool.file_snippet("/another/command"))
            };
            let bytes = fs::read(&path).unwrap();
            let result = json!(h.engine.change_camp(&Selection::new(camp), Action::Remove));
            assert_eq!(
                fs::read(&path).unwrap(),
                bytes,
                "{tool:?} sibling={sibling}"
            );
            assert_eq!(
                result["code"], "foreign_entry",
                "{tool:?} sibling={sibling}"
            );
        }
    }
}

#[test]
fn fix1_configuration_limit_prevents_rewriting_an_oversized_valid_file() {
    let mut h = Home::new();
    playback(&mut h, "codex", "found");
    let original = format!("#{}\n", "x".repeat(4 * 1024 * 1024));
    let path = h.file(Tool::Codex, &original);
    assert_eq!(
        json!(h
            .engine
            .change_camp(&Selection::new(Camp::Codex), Action::Connect))["code"],
        "config_too_large"
    );
    assert_eq!(fs::read(path).unwrap(), original.as_bytes());
}

#[test]
fn fix1_rejects_the_whole_usage_report_for_any_private_or_invalid_row_name() {
    let report = json!({"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"session","percent":5,"scope":{"model":{"display_name":"한".repeat(128)}}}]}}});
    assert_eq!(
        limits::claude_rows(&serde_json::to_vec(&report).unwrap())
            .unwrap()
            .len(),
        1
    );
    for bad in ["org@example.org", "name\nextra", &"x".repeat(129)] {
        for field in ["kind", "model", "surface"] {
            let mut row = json!({"kind":"weekly","percent":1,"scope":{}});
            if field == "kind" {
                row["kind"] = json!(bad)
            } else {
                row["scope"][field] = json!({"display_name":bad})
            }
            let report = json!({"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"session","percent":5},row]}}});
            assert_eq!(
                limits::claude_rows(&serde_json::to_vec(&report).unwrap()).err(),
                Some(Code::CliUnrecognized)
            );
        }
    }
}

#[test]
fn fix1_successful_staged_registration_ends_the_process_group() {
    let mut h = Home::new();
    playback(&mut h, "gemini", "daemon");
    assert_eq!(
        json!(h
            .engine
            .change_camp(&Selection::new(Camp::GeminiCli), Action::Connect))["code"],
        "registered"
    );
    std::thread::sleep(std::time::Duration::from_millis(650));
    assert!(!h.engine.home.join("daemon-survived").exists());
}

#[test]
fn fix1_staging_cleanup_failure_is_diagnostic_and_stops_publication() {
    for (scenario, expected) in [
        ("cleanup", "staging_cleanup_failed"),
        ("cleanup_error", "cli_add_failed"),
    ] {
        let mut h = Home::new();
        playback(&mut h, "gemini", scenario);
        let result = json!(h
            .engine
            .change_camp(&Selection::new(Camp::GeminiCli), Action::Connect));
        let staged = PathBuf::from(
            fs::read_to_string(h.engine.home.join("staged-home"))
                .unwrap()
                .trim(),
        );
        fs::set_permissions(staged.join("locked"), fs::Permissions::from_mode(0o700)).unwrap();
        fs::remove_dir_all(staged).unwrap();
        assert_eq!(result["diagnostics"], json!(["staging_cleanup_failed"]));
        assert_eq!(result["code"], expected);
        assert!(!h.engine.path(Tool::GeminiCli).exists());
    }
}

#[test]
fn fix1_native_commands_refuse_each_bad_credential_before_playback_or_file_edits() {
    use serde_json::Value;
    use tauri::{
        ipc::{CallbackFn, InvokeBody},
        test::{get_ipc_response, mock_builder, mock_context, noop_assets},
        webview::InvokeRequest,
    };
    let mut h = Home::new();
    playback(&mut h, "codex", "found");
    playback(&mut h, "claude", "found");
    let files = [
        h.file(Tool::Codex, "# untouched\n"),
        h.file(Tool::ClaudeCode, "{ \"fixture\": true }"),
    ];
    let before = files.each_ref().map(|p| fs::read(p).unwrap());
    let apps = h.engine.home.join("apps");
    let contents = apps.join("Cursor.app/Contents");
    fs::create_dir_all(&contents).unwrap();
    let mut dict = plist::Dictionary::new();
    dict.insert("CFBundleShortVersionString".into(), "3.2.1".into());
    plist::Value::Dictionary(dict)
        .to_file_xml(contents.join("Info.plist"))
        .unwrap();
    h.engine.app_dirs.push(apps);
    let count = || {
        fs::read_to_string(h.engine.home.join("launches"))
            .unwrap_or_default()
            .lines()
            .count()
    };
    fs::write(
        h.engine.home.join("claude-usage.jsonl"),
        include_bytes!("../../../../tests/fixtures/connect-camps/claude-usage.jsonl"),
    )
    .unwrap();

    let app = mock_builder()
        .manage(h.engine.clone())
        .manage(LimitsCache::default())
        .manage(crate::import::ImportState::new("correct".into()))
        .invoke_handler(tauri::generate_handler![
            connect_selected,
            connect_reconnect,
            connect_disconnect,
            connect_inspect,
            connect_version,
            connect_limits
        ])
        .build(mock_context(noop_assets()))
        .unwrap();
    let window = |name| {
        tauri::WebviewWindowBuilder::new(&app, name, Default::default())
            .build()
            .unwrap()
    };
    let main = window("main");
    let other = window("other");
    let invoke = |window: &tauri::WebviewWindow<_>, cmd: &str, body: Value| {
        get_ipc_response(
            window,
            InvokeRequest {
                cmd: cmd.into(),
                body: InvokeBody::Json(body),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.into(),
            },
        )
        .map(|r| r.deserialize::<Value>().unwrap())
    };
    let mut violations = Vec::new();
    for (window, key) in [(&other, "correct"), (&main, "wrong")] {
        for (cmd, mut body) in [
            ("connect_selected", json!({"choices":[{"tool":"codex"}]})),
            ("connect_reconnect", json!({"choice":{"tool":"codex"}})),
            ("connect_disconnect", json!({"tool":"codex"})),
            ("connect_inspect", json!({"tool":"claude_code"})),
            (
                "connect_version",
                json!({"tool":"claude_code","allowCli":true}),
            ),
            (
                "connect_limits",
                json!({"tool":"claude_code","refresh":true}),
            ),
            ("connect_limits", json!({"tool":"codex","refresh":true})),
        ] {
            body["shellKey"] = json!(key);
            if invoke(window, cmd, body) != Err(json!("person_only"))
                || files.each_ref().map(|p| fs::read(p).unwrap_or_default()) != before
                || count() != 0
            {
                violations.push((cmd, key));
            }
        }
    }
    assert!(violations.is_empty(), "{violations:?}");
    for tool in ["claude_code", "codex"] {
        assert_eq!(
            invoke(
                &other,
                "connect_limits",
                json!({"tool":tool,"refresh":false})
            )
            .unwrap()["state"],
            "none"
        );
    }
    assert_eq!(
        invoke(
            &other,
            "connect_version",
            json!({"tool":"grok_build","allowCli":false})
        )
        .unwrap(),
        "3.2.1"
    );
    assert_eq!(
        invoke(
            &other,
            "connect_version",
            json!({"tool":"claude_code","allowCli":false})
        )
        .unwrap(),
        Value::Null
    );
    assert_eq!(count(), 0);
    assert_eq!(
        invoke(
            &main,
            "connect_version",
            json!({"tool":"claude_code","allowCli":true,"shellKey":"correct"})
        )
        .unwrap(),
        "1.2.3"
    );
    assert_eq!(
        invoke(
            &main,
            "connect_limits",
            json!({"tool":"claude_code","refresh":true,"shellKey":"correct"})
        )
        .unwrap()["state"],
        "reading"
    );
    let start = std::time::Instant::now();
    loop {
        let cached = invoke(
            &other,
            "connect_limits",
            json!({"tool":"claude_code","refresh":false}),
        )
        .unwrap();
        if cached["state"] != "reading" {
            assert_eq!(cached["state"], "rows");
            break;
        }
        assert!(start.elapsed() < std::time::Duration::from_secs(5));
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    assert_eq!(count(), 2);
}
