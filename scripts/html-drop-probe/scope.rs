// This module is compiled only in the temporary measurement build.
use std::{
    path::PathBuf,
    sync::atomic::{AtomicUsize, Ordering},
};
use tauri::Manager;

#[path = "probe_watch.rs"]
mod watch;

struct Fixture {
    scope: watch::Watch,
    drops: AtomicUsize,
}

pub fn observe(app: &tauri::App) {
    let root = std::env::var_os("APHRODITE_PROBE_FIXTURE")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let executable = std::env::current_exe().unwrap();
            executable.ancestors().nth(4).unwrap().join("fixtures")
        });
    let manifest = std::fs::read(root.parent().unwrap().join("paths.json")).unwrap();
    let names: Vec<String> = serde_json::from_slice(&manifest).unwrap();
    app.manage(Fixture {
        scope: watch::Watch::new(
            app.asset_protocol_scope(),
            names.iter().map(|name| root.join(name)).collect(),
        ),
        drops: AtomicUsize::new(0),
    });
    assert!(app.state::<Fixture>().scope.untouched());
    println!("before window show: all fixture paths denied");
}

#[tauri::command]
pub fn sample(app: tauri::AppHandle, phase: String, report: String) -> Result<(), String> {
    let fixture = app.state::<Fixture>();
    if !fixture.scope.untouched() {
        eprintln!("FAIL: asset scope changed or fixture allowed at {phase}");
        app.exit(1);
        return Err("fixture_allowed".into());
    }
    if phase == "after" {
        fixture.drops.fetch_add(1, Ordering::Relaxed);
    }
    println!("{phase}: all fixture paths denied. {report}");
    Ok(())
}

pub fn finished(app: &tauri::AppHandle) {
    // Closing an empty window is not a successful measurement.
    let fixture = app.state::<Fixture>();
    if !fixture.scope.untouched() {
        eprintln!("FAIL: asset scope changed or fixture allowed at exit");
        std::process::exit(1);
    }
    if fixture.drops.load(Ordering::Relaxed) == 0 {
        eprintln!("No completed trusted drop.");
        std::process::exit(2);
    }
}
