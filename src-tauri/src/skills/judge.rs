use super::*;
use serde_yaml::Value;
use unicode_normalization::UnicodeNormalization;

pub(super) fn checked_path(path: &str, directory: bool) -> Result<()> {
    let parts: Vec<_> = path.split('/').collect();
    if path.len() > 1024
        || parts.len() > DEPTH
        || parts.iter().any(|p| {
            p.is_empty()
                || matches!(*p, "." | "..")
                || p.len() > 255
                || p.contains(['\\', ':'])
                || p.chars().any(char::is_control)
        })
    {
        return fail("path", path);
    }
    let dirs = if directory {
        &parts[..]
    } else {
        &parts[..parts.len() - 1]
    };
    if dirs
        .iter()
        .any(|p| matches!(p.to_ascii_lowercase().as_str(), "scripts" | "hooks" | "bin"))
    {
        return fail("directory", path);
    }
    Ok(())
}
pub(super) fn licence(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or("");
    (name.starts_with("LICENSE") || name.starts_with("NOTICE"))
        && (name.ends_with(".txt") || name.ends_with(".md") || !name.contains('.'))
}
pub(super) fn display_file(path: &str) -> bool {
    path.strip_prefix("agents/")
        .is_some_and(|f| !f.contains('/') && f.ends_with(".yaml"))
}
pub(super) fn check_type(path: &str) -> Result<()> {
    if path.ends_with(".md") || licence(path) || display_file(path) {
        Ok(())
    } else {
        fail("file_type", path)
    }
}
pub(super) fn folded(path: &str) -> String {
    path.nfd()
        .flat_map(char::to_uppercase)
        .flat_map(char::to_lowercase)
        .collect()
}

#[derive(Default, Debug)]
pub(super) struct Header {
    pub description: Option<String>,
    pub licence: Option<String>,
}
fn header(name: &str, text: &str) -> Result<Header> {
    let code = |c| vec![reason(c, "SKILL.md")];
    // Claude Code 2.1.327 uses /^---\s*\n([\s\S]*?)---\s*\n?/.
    // Only accept a header if its first closing substring is the whole closing line.
    let candidate = text.trim_start_matches(|c: char| c.is_whitespace() || c == '\u{feff}');
    let mut lines = candidate.lines();
    let opening = lines.next().unwrap_or("");
    if opening.trim_end_matches(js_space) != "---" && opening.trim_end() != "---" {
        return Ok(Header::default());
    }
    if candidate.len() != text.len() || opening.trim_end_matches(js_space) != "---" {
        return Err(code("frontmatter"));
    }
    let mut yaml = String::new();
    for line in lines {
        if line.trim_end_matches(js_space) == "---" {
            return parse_header(name, &yaml);
        }
        if line.contains("---") || line.trim() == "..." {
            return Err(code("frontmatter"));
        }
        yaml.push_str(line);
        yaml.push('\n');
    }
    Err(code("frontmatter"))
}
fn js_space(c: char) -> bool {
    (c.is_whitespace() && c != '\u{85}') || c == '\u{feff}'
}
fn field_name(key: &str) -> bool {
    !key.is_empty()
        && key
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}
fn parse_header(name: &str, yaml: &str) -> Result<Header> {
    let code = |c| vec![reason(c, "SKILL.md")];
    let value: Value = serde_yaml::from_str(yaml).map_err(|_| code("frontmatter"))?;
    let map = value.as_mapping().ok_or_else(|| code("frontmatter"))?;
    static ACCEPTED: LazyLock<Vec<&str>> = LazyLock::new(|| {
        serde_json::from_str(include_str!("../../../src/skills/header-keys.json"))
            .expect("header keys")
    });
    let refusal = |kind| {
        let mut reasons = Vec::new();
        for key in map.keys() {
            if key.as_str().is_some_and(|k| ACCEPTED.contains(&k)) {
                continue;
            }
            let mut r = reason(kind, "SKILL.md");
            r.key = key.as_str().map(str::to_owned).or_else(|| {
                serde_yaml::to_string(key)
                    .ok()
                    .map(|text| text.trim().to_owned())
            });
            reasons.push(r);
        }
        if reasons.is_empty() {
            reasons.push(reason(kind, "SKILL.md"));
        }
        reasons
    };
    let mut keys = std::collections::BTreeSet::new();
    let mut block = false;
    let mut pending_block = false;
    // The consumer's recovery pass sees physical column-zero fields. Only block
    // scalars and indented block collections may continue beyond a field line.
    for line in yaml.lines() {
        if line.contains(['\r', '\u{85}', '\u{2028}', '\u{2029}']) {
            return Err(refusal("frontmatter"));
        }
        let trimmed = line.trim_start();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if line.starts_with(' ') {
            if pending_block {
                // A flow value starting on the following line is ambiguous too.
                let separator = |rest: &str| rest.is_empty() || rest.starts_with([' ', '\t']);
                block = trimmed.starts_with(['|', '>'])
                    || trimmed.strip_prefix('-').is_some_and(separator)
                    || trimmed
                        .split_once(':')
                        .is_some_and(|(k, rest)| field_name(k) && separator(rest));
                pending_block = false;
            }
            if !block {
                return Err(refusal("frontmatter"));
            }
            continue;
        }
        let Some((key, rest)) = line.split_once(':').filter(|(k, _)| field_name(k)) else {
            return Err(refusal("frontmatter"));
        };
        keys.insert(key);
        let rest = rest.trim_start();
        // A continuation inside quotes can itself look like a YAML comment.
        // Require inline flow nodes to close on this physical line.
        if rest.starts_with(['[', '{', '\'', '"', '&', '!'])
            && serde_yaml::from_str::<Value>(line).is_err()
        {
            return Err(refusal("frontmatter"));
        }
        pending_block = rest.is_empty() || rest.starts_with('#');
        block = rest.starts_with(['|', '>']);
    }
    if keys.len() != map.len() || !keys.iter().all(|k| map.contains_key(*k)) {
        return Err(refusal("frontmatter"));
    }
    if keys.iter().any(|key| !ACCEPTED.contains(key)) {
        return Err(refusal("header_key"));
    }
    for (k, v) in map {
        let k = k.as_str().ok_or_else(|| code("frontmatter"))?;
        if matches!(v, Value::Tagged(_)) {
            return Err(code("frontmatter"));
        }
        if k == "name" && v.as_str() != Some(name) {
            return Err(code("name_mismatch"));
        }
    }
    Ok(Header {
        description: value["description"].as_str().map(str::to_owned),
        licence: value["license"].as_str().map(str::to_owned),
    })
}
fn display_only(text: &str) -> bool {
    let Ok(Value::Mapping(root)) = serde_yaml::from_str::<Value>(text) else {
        return false;
    };
    root.len() == 1
        && root
            .get("interface")
            .and_then(Value::as_mapping)
            .is_some_and(|map| {
                !map.is_empty()
                    && map.iter().all(|(k, v)| {
                        matches!(k.as_str(), Some("display_name" | "short_description"))
                            && v.is_string()
                    })
            })
}
// Claude Code 2.1.327 extracts fenced and inline commands with
// /```!\s*\n?([\s\S]*?)\n?```/g and /(?<=^|\s)!`([^`]+)`/gm.
// The line-leading ! command form is also reserved by the skill book.
fn shell_directive(text: &str) -> bool {
    if text
        .split_once("```!")
        .is_some_and(|(_, rest)| rest.contains("```"))
    {
        return true;
    }
    if text.match_indices("!`").any(|(i, marker)| {
        let boundary = text[..i].chars().next_back().is_none_or(js_space);
        boundary
            && text[i + marker.len()..]
                .find('`')
                .is_some_and(|end| end > 0)
    }) {
        return true;
    }
    text.lines()
        .map(str::trim_start)
        .any(|line| line.starts_with('!') && !line.starts_with("![") && !line.starts_with("!`"))
}
pub(super) fn judge(name: &str, files: &Files) -> Result<Header> {
    if !valid_name(name) {
        return fail("name", name);
    }
    if files.len() > COUNT_LIMIT || files.values().map(Vec::len).sum::<usize>() > TOTAL_LIMIT {
        return fail("skill_limit", name);
    }
    let mut reasons = Vec::new();
    let mut paths = BTreeMap::new();
    let mut found = Header::default();
    if !files.contains_key("SKILL.md") {
        reasons.push(reason("missing_prompt", "SKILL.md"));
    }
    for (path, bytes) in files {
        let mut check = || -> Result<()> {
            checked_path(path, false)?;
            for (index, _) in path
                .match_indices('/')
                .chain(std::iter::once((path.len(), "")))
            {
                let prefix = &path[..index];
                if paths
                    .insert(folded(prefix), prefix)
                    .is_some_and(|old| old != prefix)
                    || (prefix != path && files.contains_key(prefix))
                {
                    return fail("collision", path);
                }
            }
            check_type(path)?;
            if bytes.len() > FILE_LIMIT {
                return fail("file_limit", path);
            }
            let text = std::str::from_utf8(bytes).map_err(|_| vec![reason("text", path)])?;
            if text.contains('\0') {
                return fail("text", path);
            }
            if display_file(path) && !display_only(text) {
                return fail("agent_metadata", path);
            }
            if path == "SKILL.md" {
                found = header(name, text)?;
                if shell_directive(text) {
                    return fail("shell", path);
                }
            }
            Ok(())
        };
        if let Err(err) = check() {
            reasons.extend(err);
        }
    }
    if reasons.is_empty() {
        Ok(found)
    } else {
        Err(reasons)
    }
}
