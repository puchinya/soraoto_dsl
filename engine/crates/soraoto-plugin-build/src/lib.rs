//! Build-script helper: turns `descriptor.json` into the canonical CBOR descriptor and Rust tables.
//! Presets are in `presets.json` next to it, by name. The descriptor's `factory_presets` and `program_lists` come from there.
//! Writes `plugin_metadata.rs` to `OUT_DIR`; include it with `soraoto_plugin_sdk::include_metadata!()`.
//! The plugin's version is the version of its crate.
use serde_json::{json, Map, Value};
use std::{env, fmt::Write, fs, path::Path};

pub fn generate(descriptor: &str) {
    println!("cargo:rerun-if-changed={descriptor}");
    let text = fs::read_to_string(descriptor).unwrap_or_else(|e| panic!("{descriptor}: {e}"));
    let mut json: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{descriptor}: {e}"));
    set_version(&mut json, &env::var("CARGO_PKG_VERSION").expect("CARGO_PKG_VERSION"));
    let file = Path::new(descriptor).with_file_name("presets.json");
    // Cargo takes a missing file for a changed one, every time. The folder stands in for it.
    println!("cargo:rerun-if-changed={}", if file.exists() { file.to_str().expect("path") } else { "." });
    let presets = match fs::read_to_string(&file) {
        Ok(text) => serde_json::from_str(&text).unwrap_or_else(|e| panic!("{}: {e}", file.display())),
        Err(_) => Map::new(),
    };
    set_presets(&mut json, &presets);
    let out = env::var("OUT_DIR").expect("OUT_DIR");
    let out = Path::new(&out);
    let mut cbor = Vec::new();
    encode(&json, &mut cbor);
    fs::write(out.join("descriptor.cbor"), &cbor).unwrap();
    fs::write(out.join("plugin_metadata.rs"), tables(&json, &presets)).unwrap();
}

fn set_version(descriptor: &mut Value, version: &str) {
    let old = descriptor.as_object_mut().expect("descriptor must be an object").insert("version".into(), version.into());
    assert!(old.is_none(), "descriptor: remove \"version\"; it comes from Cargo.toml");
}

/// Lists the presets in the descriptor, and once more as programs unless the plugin has program lists of its own.
fn set_presets(descriptor: &mut Value, presets: &Map<String, Value>) {
    const KEYS: [&str; 9] = ["id", "category", "instrument", "style", "character", "comment", "tags", "attributes", "values"];
    let (author, title) = (descriptor["vendor"].clone(), format!("{} Factory", descriptor["name"].as_str().unwrap_or_default()));
    let mut names: Vec<_> = presets.keys().collect();
    names.sort();
    let (mut factory, mut programs) = (Vec::new(), Vec::new());
    for name in names {
        let p = &presets[name];
        for key in p.as_object().unwrap_or_else(|| panic!("preset {name} must be an object")).keys() {
            assert!(KEYS.contains(&key.as_str()), "preset {name}: unknown key {key}");
        }
        assert!(p["id"].as_u64().is_some_and(|id| id <= u32::MAX as u64), "preset {name}: id must be a UInt32");
        assert!(p["values"].is_object(), "preset {name}: values must be an object");
        assert!(factory.iter().all(|f: &Value| f["id"] != p["id"]), "preset {name}: duplicate id");
        let mut tags: Vec<_> = p["tags"].as_array().into_iter().flatten().map(|t| t.as_str().expect("a tag must be a string")).collect();
        tags.sort();
        tags.dedup();
        let attributes = p.get("attributes").cloned().unwrap_or_else(|| json!({}));
        factory.push(json!({"id": p["id"], "meta": {
            "name": name, "category": p["category"], "tags": tags, "author": author, "comment": p["comment"], "instrument": p["instrument"],
            "style": p["style"], "character": p["character"], "preset_type": "normal_preset", "source_file_name": null,
        }}));
        programs.push(json!({
            "id": p["id"], "name": name, "category": p["category"], "instrument": p["instrument"], "style": p["style"],
            "character": p["character"], "tags": tags, "attributes": attributes,
        }));
    }
    let d = descriptor.as_object_mut().expect("descriptor must be an object");
    let old = d.insert("factory_presets".into(), factory.into());
    assert!(old.is_none(), "descriptor: remove \"factory_presets\"; they come from presets.json");
    let lists = if programs.is_empty() { json!([]) } else { json!([{"id": 1, "unit_id": 0, "name": title, "mutable_program_names": false, "programs": programs}]) };
    d.entry("program_lists").or_insert(lists);
}

fn head(major: u8, value: u64, out: &mut Vec<u8>) {
    let bytes = value.to_be_bytes();
    let (info, from) = match value {
        0..=23 => return out.push(major << 5 | value as u8),
        24..=0xff => (24, 7),
        0x100..=0xffff => (25, 6),
        0x1_0000..=0xffff_ffff => (26, 4),
        _ => (27, 0),
    };
    out.push(major << 5 | info);
    out.extend(&bytes[from..]);
}

/// JSON integers stay integers and JSON numbers with a point stay floats.
fn encode(v: &Value, out: &mut Vec<u8>) {
    match v {
        Value::Null => out.push(0xf6),
        Value::Bool(b) => out.push(0xf4 + *b as u8),
        Value::Number(n) => match (n.as_u64(), n.as_i64()) {
            (Some(u), _) => head(0, u, out),
            (_, Some(i)) => head(1, !i as u64, out),
            _ => {
                let f = n.as_f64().unwrap() + 0.0;
                out.push(0xfb);
                out.extend(f.to_bits().to_be_bytes());
            }
        },
        Value::String(s) => {
            head(3, s.len() as u64, out);
            out.extend(s.as_bytes());
        }
        Value::Array(a) => {
            head(4, a.len() as u64, out);
            a.iter().for_each(|v| encode(v, out));
        }
        Value::Object(m) => {
            let mut keys: Vec<_> = m.keys().collect();
            keys.sort();
            head(5, keys.len() as u64, out);
            for k in keys {
                encode(&Value::String(k.clone()), out);
                encode(&m[k], out);
            }
        }
    }
}

fn list<'a>(d: &'a Value, key: &str) -> &'a [Value] {
    d[key].as_array().unwrap_or_else(|| panic!("descriptor: {key} must be a list"))
}

fn number(v: &Value, what: &str) -> f64 {
    v.as_f64().or_else(|| v.as_bool().map(|b| b as u8 as f64)).unwrap_or_else(|| panic!("{what} must be a number"))
}

struct Param<'a> {
    json: &'a Value,
    kind: &'a str,
    path: &'a str,
    min: f64,
    max: f64,
}

impl<'a> Param<'a> {
    fn new(json: &'a Value) -> Self {
        let kind = json["type"].as_str().expect("parameter type");
        let path = json["path"].as_str().expect("parameter path");
        let (min, max) = match kind {
            "bool" => (0.0, 1.0),
            "enum" => (0.0, list(json, "enum_values").len() as f64 - 1.0),
            "int" | "float" => (number(&json["min"], path), number(&json["max"], path)),
            _ => panic!("{path}: the SDK does not support {kind} parameters"),
        };
        assert!(min < max || kind == "enum", "{path}: empty range");
        Self { json, kind, path, min, max }
    }

    fn normalized(&self, v: &Value) -> f64 {
        let x = match (self.kind, v) {
            ("enum", Value::String(s)) => {
                list(self.json, "enum_values").iter().position(|e| e == s).unwrap_or_else(|| panic!("{}: unknown value {s}", self.path)) as f64
            }
            _ => number(v, self.path),
        };
        assert!(x >= self.min && x <= self.max, "{}: {x} is out of range", self.path);
        match (self.kind, self.json["scale"]["kind"].as_str()) {
            _ if self.max == self.min => 0.0,
            ("float", Some("log")) => (x / self.min).ln() / (self.max / self.min).ln(),
            ("float", Some("power")) => ((x - self.min) / (self.max - self.min)).powf(1.0 / self.exponent()),
            _ => (x - self.min) / (self.max - self.min),
        }
    }

    fn exponent(&self) -> f64 {
        number(&self.json["scale"]["exponent"], self.path)
    }

    fn scale(&self) -> String {
        match (self.kind, self.json["scale"]["kind"].as_str()) {
            ("float", Some("linear")) => "Linear".into(),
            ("float", Some("log")) => {
                assert!(self.min > 0.0, "{}: a log range must be positive", self.path);
                format!("Log({:?}f32)", (self.max / self.min).log2() as f32)
            }
            ("float", Some("power")) => format!("Power({:?}f32)", self.exponent() as f32),
            ("float", other) => panic!("{}: the SDK does not support scale {other:?}", self.path),
            _ => format!("Steps({})", (self.max - self.min) as u32 + 1),
        }
    }
}

fn tables(d: &Value, values: &Map<String, Value>) -> String {
    for feature in ["simd128", "shared-memory"] {
        assert!(list(d, "required_wasm_features").iter().any(|f| f == feature), "descriptor: required_wasm_features must include {feature}");
    }
    let params: Vec<_> = list(d, "parameters").iter().map(Param::new).collect();
    let mut s = String::new();
    s.push_str("pub static METADATA: ::soraoto_plugin_sdk::Metadata = ::soraoto_plugin_sdk::Metadata {\n");
    s.push_str("descriptor: include_bytes!(concat!(env!(\"OUT_DIR\"), \"/descriptor.cbor\")),\nparams: &[\n");
    for p in &params {
        writeln!(
            s,
            "::soraoto_plugin_sdk::ParamDef {{ id: {}, min: {:?}f32, max: {:?}f32, default: {:?}f32, scale: ::soraoto_plugin_sdk::Scale::{}, linear: {}, read_only: {} }},",
            p.json["id"],
            p.min as f32,
            p.max as f32,
            p.normalized(&p.json["default"]) as f32,
            p.scale(),
            p.json["interpolation"] == "linear",
            p.json["read_only"] == true,
        )
        .unwrap();
    }
    s.push_str("],\nids: &[");
    let mut ids: Vec<_> = params.iter().enumerate().map(|(i, p)| (p.json["id"].as_u64().expect("parameter id"), i)).collect();
    ids.sort();
    assert!(ids.windows(2).all(|w| w[0].0 != w[1].0), "descriptor: duplicate parameter id");
    ids.iter().for_each(|(id, i)| write!(s, "({id}, {i}), ").unwrap());
    s.push_str("],\npresets: &[\n");
    for preset in list(d, "factory_presets") {
        let name = preset["meta"]["name"].as_str().expect("preset name");
        let given = values[name]["values"].as_object().expect("preset values");
        for key in given.keys() {
            assert!(params.iter().any(|p| p.path == key), "preset {name}: unknown parameter {key}");
        }
        write!(s, "({}, &[", preset["id"]).unwrap();
        for p in &params {
            write!(s, "{:?}f32, ", p.normalized(given.get(p.path).unwrap_or(&p.json["default"])) as f32).unwrap();
        }
        s.push_str("]),\n");
    }
    s.push_str("],\nprograms: &[\n");
    for programs in list(d, "program_lists") {
        for program in list(programs, "programs") {
            let mut info = Vec::new();
            encode(program, &mut info);
            writeln!(s, "({}, {}, &{info:?}),", programs["id"], program["id"]).unwrap();
        }
    }
    s.push_str("],\n};\n");
    s.push_str("/// Position of each parameter in the descriptor's list, as in `Plugin::set_param`.\n#[allow(dead_code)]\npub mod index {\n");
    for (i, p) in params.iter().enumerate() {
        writeln!(s, "pub const {}: usize = {i};", p.path.replace(['.', '-', '/'], "_").to_uppercase()).unwrap();
    }
    writeln!(s, "pub const COUNT: usize = {};\n}}", params.len()).unwrap();
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_version_comes_from_the_crate() {
        let mut v: Value = serde_json::from_str(r#"{"id": "x"}"#).unwrap();
        set_version(&mut v, "1.2.3");
        assert_eq!(v["version"], "1.2.3");
        assert!(std::panic::catch_unwind(move || set_version(&mut v, "1.2.3")).is_err());
    }

    #[test]
    fn presets_become_programs_too() {
        let presets = |text: &str| serde_json::from_str::<Map<_, _>>(text).unwrap();
        let some = presets(r#"{"b": {"id": 7, "tags": ["y", "x", "y"], "values": {}}, "a": {"id": 9, "comment": "c", "attributes": {"k": "v"}, "values": {}}}"#);
        let mut d = json!({"vendor": "V", "name": "N"});
        set_presets(&mut d, &some);
        assert_eq!([&d["factory_presets"][0]["meta"]["name"], &d["factory_presets"][1]["id"], &d["factory_presets"][1]["meta"]["author"]], [&json!("a"), &json!(7), &json!("V")]);
        assert_eq!(d["factory_presets"][1]["meta"]["tags"], json!(["x", "y"]));
        let list = &d["program_lists"][0];
        assert_eq!([&list["name"], &list["programs"][0]["attributes"]["k"], &list["programs"][1]["name"]], [&json!("N Factory"), &json!("v"), &json!("b")]);
        // A plugin may have program lists of its own, but no second list of presets.
        let mut own = json!({"vendor": "V", "name": "N", "program_lists": []});
        set_presets(&mut own, &some);
        assert_eq!(own["program_lists"], json!([]));
        assert!(std::panic::catch_unwind(move || set_presets(&mut d, &some)).is_err());
        for wrong in [r#"{"a": {"id": 1, "values": {}, "name": "x"}}"#, r#"{"a": {"id": 1}}"#, r#"{"a": {"id": 1, "values": {}}, "b": {"id": 1, "values": {}}}"#] {
            assert!(std::panic::catch_unwind(|| set_presets(&mut json!({"vendor": "V", "name": "N"}), &presets(wrong))).is_err(), "{wrong}");
        }
    }

    #[test]
    fn encodes_canonically() {
        let v: Value = serde_json::from_str(r#"{"b": -1, "aa": 1.0, "a": [null, true, 300]}"#).unwrap();
        let mut out = Vec::new();
        encode(&v, &mut out);
        assert_eq!(out, b"\xa3\x61a\x83\xf6\xf5\x19\x01\x2c\x62aa\xfb\x3f\xf0\0\0\0\0\0\0\x61b\x20");
    }
}
