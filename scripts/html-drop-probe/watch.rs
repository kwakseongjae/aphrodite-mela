// Shared by the measurement binary and its offline positive control.
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::scope::fs::{Event, Scope};

pub struct Watch {
    scope: Scope,
    paths: Vec<PathBuf>,
    widened: Arc<AtomicBool>,
}

impl Watch {
    pub fn new(scope: Scope, paths: Vec<PathBuf>) -> Self {
        let widened = Arc::new(AtomicBool::new(false));
        let flag = widened.clone();
        scope.listen(move |event| {
            if matches!(event, Event::PathAllowed(_)) {
                flag.store(true, Ordering::SeqCst);
            }
        });
        Self {
            scope,
            paths,
            widened,
        }
    }

    pub fn untouched(&self) -> bool {
        !self.widened.load(Ordering::SeqCst) && self.paths.iter().all(|p| !self.scope.is_allowed(p))
    }
}

#[test]
fn the_web_drop_probe_fails_even_if_a_fixture_allowance_is_revoked_between_samples() {
    use tauri::Manager;
    let fixture = tempfile::tempdir().unwrap();
    let page = fixture.path().join("dropped.html");
    std::fs::write(&page, "<p>").unwrap();
    let context = tauri::test::mock_context(tauri::test::noop_assets());
    let app = tauri::test::mock_builder().build(context).unwrap();
    let scope = app.asset_protocol_scope();
    let watch = Watch::new(scope.clone(), vec![page.clone()]);
    assert!(watch.untouched());
    scope.allow_file(&page).unwrap();
    assert!(!Watch::new(scope.clone(), vec![page.clone()]).untouched());
    scope.forbid_file(&page).unwrap();
    assert!(!scope.is_allowed(&page));
    assert!(!watch.untouched());
}
