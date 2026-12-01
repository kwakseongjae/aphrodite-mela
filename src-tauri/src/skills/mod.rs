//! A skill is an inert snapshot of the author's text.
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::sync::LazyLock;

mod fetch;
mod judge;
use judge::*;
#[cfg(test)]
mod tests;

const FILE_LIMIT: usize = 256 * 1024;
const TOTAL_LIMIT: usize = 1024 * 1024;
const COUNT_LIMIT: usize = 40;
const DEPTH: usize = 8;
type Files = BTreeMap<String, Vec<u8>>;
type Result<T> = std::result::Result<T, Vec<Reason>>;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Reason {
    code: String,
    file: String,
}
fn reason(code: &str, file: &str) -> Reason {
    Reason {
        code: code.into(),
        file: file.into(),
    }
}
fn fail<T>(code: &str, file: &str) -> Result<T> {
    Err(vec![reason(code, file)])
}

#[derive(Clone, Deserialize, Serialize, Debug)]
struct Expected {
    path: String,
    bytes: usize,
    source: String,
}
#[derive(Clone, Deserialize, Serialize, Debug, PartialEq)]
struct Licence {
    spdx: String,
    location: String,
    file: Option<String>,
}
#[derive(Clone, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
struct Skill {
    name: String,
    repository: String,
    folder: String,
    commit: String,
    pin: String,
    files: Vec<Expected>,
    licence: Licence,
    kind: String,
    description: String,
    installable: bool,
    refusals: Vec<Reason>,
    links: Vec<String>,
    install_command: String,
}
#[derive(Deserialize)]
struct Catalogue {
    skills: Vec<Skill>,
}
static CATALOGUE: LazyLock<Catalogue> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../../src/skills/catalogue.json"))
        .expect("checked skill catalogue")
});
fn valid_name(s: &str) -> bool {
    (1..=64).contains(&s.len())
        && s.bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
        && !s.starts_with('-')
}
fn full_pin(s: &str) -> bool {
    s.len() == 40
        && s.bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}
