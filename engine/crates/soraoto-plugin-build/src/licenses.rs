//! `license` and `third_party` of the descriptor (§24.3).
use serde_json::{json, Map, Value};

/// Bytes of a text that may be in the descriptor, and of one in the archive.
const MOST_TEXT: usize = 4096;
const MOST_FILE: usize = 1 << 20;
const KEYS: [&str; 7] = ["name", "version", "copyright", "license", "url", "note", "source"];

/// Puts the texts where they belong. Gives the files for the archive.
pub fn set(descriptor: &mut Value, read: &mut dyn FnMut(&str) -> String) -> Vec<(String, String)> {
    let mut files = Vec::new();
    let d = descriptor.as_object_mut().expect("descriptor must be an object");
    let own = d.get_mut("license").and_then(Value::as_object_mut).expect("descriptor: license is missing (§24.3)");
    place(own, "license", read, &mut files);
    let others = d.get_mut("third_party").and_then(Value::as_array_mut).expect("descriptor: third_party is missing (§24.3); it is [] when nothing of others is in the plugin");
    for other in others.iter_mut() {
        let name = other["name"].as_str().filter(|n| !n.trim().is_empty()).expect("third_party: each needs a name").to_string();
        place(other.as_object_mut().unwrap(), &name, read, &mut files);
    }
    others.push(json!({
        "name": "Rust standard library", "copyright": "Copyright (c) The Rust Project Contributors", "license": "MIT",
        "url": "https://github.com/rust-lang/rust", "text": include_str!("../licenses/rust.txt"),
    }));
    files
}

fn place(l: &mut Map<String, Value>, name: &str, read: &mut dyn FnMut(&str) -> String, files: &mut Vec<(String, String)>) {
    for (key, value) in l.iter() {
        assert!(KEYS.contains(&key.as_str()), "{name}: unknown key {key}");
        assert!(value.as_str().is_some_and(|v| !v.trim().is_empty()), "{name}: {key} must be a text");
    }
    assert!(l.get("license").and_then(Value::as_str).is_some_and(good), "{name}: license is not an SPDX expression");
    assert!(l.get("url").is_none_or(|u| u.as_str().unwrap().starts_with("https://")), "{name}: url must begin with https://");
    let source = l.remove("source").unwrap_or_else(|| panic!("{name}: source is missing; it is the file with the text of the license"));
    let source = source.as_str().unwrap();
    let text = read(source);
    assert!(!text.trim().is_empty() && text.len() <= MOST_FILE, "{name}: {source} is empty or larger than 1 MiB");
    if text.len() <= MOST_TEXT {
        l.insert("text".into(), text.into());
        return;
    }
    let path = format!("docs/licenses/{}", source.rsplit('/').next().unwrap());
    match files.iter().find(|f| f.0 == path) {
        Some(same) => assert!(same.1 == text, "{name}: another license is also in a file with the name of {source}"),
        None => files.push((path.clone(), text)),
    }
    l.insert("file".into(), path.into());
}

/// Whether it has the form of an SPDX expression. Names are not looked up.
fn good(expression: &str) -> bool {
    let spaced = expression.replace('(', " ( ").replace(')', " ) ");
    let (mut depth, mut name, mut with) = (0, true, false);
    for word in spaced.split_whitespace() {
        match (word, name) {
            ("(", true) if !with => depth += 1,
            (")", false) if depth > 0 => depth -= 1,
            ("AND" | "OR", false) => (name, with) = (true, false),
            // An exception follows one license only.
            ("WITH", false) if !with => (name, with) = (true, true),
            ("(" | ")" | "AND" | "OR" | "WITH", _) | (_, false) => return false,
            (id, true) => {
                let id = if with { id } else { id.strip_suffix('+').unwrap_or(id) };
                if id.is_empty() || !id.chars().all(|c| c.is_ascii_alphanumeric() || "-.:".contains(c)) {
                    return false;
                }
                name = false;
            }
        }
    }
    depth == 0 && !name
}

#[cfg(test)]
mod tests {
    use super::*;

    fn made(d: Value) -> (Value, Vec<(String, String)>) {
        let mut d = d;
        let files = set(&mut d, &mut |source| if source.contains("long") { "x".repeat(MOST_TEXT + 1) } else { "short".into() });
        (d, files)
    }

    #[test]
    fn long_texts_go_into_the_archive() {
        let (d, files) = made(json!({"license": {"license": "MIT", "source": "../a"}, "third_party": [
            {"name": "A", "license": "Apache-2.0", "source": "b/long.txt"}, {"name": "B", "license": "Apache-2.0", "source": "b/long.txt"},
        ]}));
        assert_eq!(d["license"], json!({"license": "MIT", "text": "short"}));
        assert_eq!(d["third_party"][1], json!({"name": "B", "license": "Apache-2.0", "file": "docs/licenses/long.txt"}));
        assert_eq!(d["third_party"][2]["name"], "Rust standard library");
        assert_eq!((files.len(), files[0].0.as_str(), files[0].1.len()), (1, "docs/licenses/long.txt", MOST_TEXT + 1));
    }

    #[test]
    fn what_is_missing_stops_the_build() {
        let own = json!({"license": "MIT", "source": "a"});
        for wrong in [
            json!({"third_party": []}),
            json!({"license": "MIT", "third_party": []}),
            json!({"license": own}),
            json!({"license": {"license": "MIT"}, "third_party": []}),
            json!({"license": {"license": "MIT or so", "source": "a"}, "third_party": []}),
            json!({"license": {"license": "MIT", "source": "a", "url": "http://a"}, "third_party": []}),
            json!({"license": {"license": "MIT", "source": "a", "text": "b"}, "third_party": []}),
            json!({"license": own, "third_party": [{"license": "MIT", "source": "a"}]}),
        ] {
            assert!(std::panic::catch_unwind(|| made(wrong.clone())).is_err(), "{wrong}");
        }
    }

    #[test]
    fn expressions() {
        for right in ["MIT", "MIT OR Apache-2.0", "(MIT AND BSD-3-Clause) OR GPL-2.0+", "Apache-2.0 WITH LLVM-exception AND MIT", "LicenseRef-own", "DocumentRef-a:LicenseRef-b"] {
            assert!(good(right), "{right}");
        }
        for wrong in ["", "MIT Apache-2.0", "MIT OR", "OR MIT", "(MIT", "MIT)", "()", "MIT/Apache-2.0", "MIT WITH a WITH b", "MIT WITH (a)", "<b>"] {
            assert!(!good(wrong), "{wrong}");
        }
    }
}
