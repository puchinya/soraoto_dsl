//! Build-script helper: turns `descriptor.json` into the canonical CBOR descriptor and Rust tables.
//! Presets are in `presets.json` next to it, by name. The descriptor's `factory_presets` and `program_lists` come from there.
//! Writes `plugin_metadata.rs` to `OUT_DIR`; include it with `soraoto_plugin_sdk::include_metadata!()`.
//! The plugin's version is the version of its crate.
//! `license` and `third_party` (§24.3) name the file of each text as `source`, a path from the descriptor. A short text goes
//! into the descriptor and a long one into the archive. The Rust standard library, which is in every plugin, is added.
//! The folder `archive` beside the descriptor has the screen, the resources and the guide of the plugin (§70.1).
use serde_json::{json, Map, Value};
use std::{env, fmt::Write, fs, path::Path};

mod archive;
mod licenses;

pub fn generate(descriptor: &str) {
    write(descriptor, true);
}

/// For an effect inside the engine. It has no file of its own, so the license of the engine is enough.
pub fn generate_builtin(descriptor: &str) {
    write(descriptor, false);
}

fn write(descriptor: &str, licensed: bool) {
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
    let folder = file.with_file_name("archive");
    let mut files = if folder.is_dir() {
        println!("cargo:rerun-if-changed={}", folder.display());
        archive::read(&folder)
    } else {
        Vec::new()
    };
    let mut read = |source: &str| {
        let file = Path::new(descriptor).with_file_name(source);
        println!("cargo:rerun-if-changed={}", file.display());
        fs::read_to_string(&file).unwrap_or_else(|e| panic!("{}: {e}", file.display()))
    };
    let texts = if licensed { licenses::set(&mut json, &mut read) } else { Vec::new() };
    for (path, text) in texts {
        assert!(files.iter().all(|f| f.0 != path), "archive: {path} is there twice");
        files.push((path, text.into_bytes()));
    }
    files.sort();
    let old = json.as_object_mut().unwrap().insert("archive".into(), (!files.is_empty()).into());
    assert!(old.is_none(), "descriptor: remove \"archive\"; it tells whether the plugin has files");
    check_services(&json);
    let bare = |key: &str| json[key].as_array().into_iter().flatten().filter(|p| p["hidden"] != true && p["description"].is_null()).count();
    let (parameters, commands) = (bare("parameters"), bare("commands"));
    if parameters + commands > 0 {
        println!("cargo:warning={}: {parameters} parameters and {commands} commands have no description", json["name"].as_str().unwrap_or_default());
    }
    let out = env::var("OUT_DIR").expect("OUT_DIR");
    let out = Path::new(&out);
    let mut cbor = Vec::new();
    encode(&json, &mut cbor);
    fs::write(out.join("descriptor.cbor"), &cbor).unwrap();
    fs::write(out.join("plugin_metadata.rs"), tables(&json, &presets)).unwrap();
    let section = |name: &str, section: &str, file: &str| {
        let bytes = format!("include_bytes!(concat!(env!(\"OUT_DIR\"), \"/{file}\"))");
        format!("#[cfg(target_arch = \"wasm32\")]\n#[link_section = \"{section}\"]\nstatic {name}: [u8; {bytes}.len()] = *{bytes};\n")
    };
    let mut sections = section("DESCRIPTOR_SECTION", "soraoto.plugin.v1", "descriptor.cbor");
    if !files.is_empty() {
        fs::write(out.join("archive.zip"), archive::pack(&files)).unwrap();
        sections += &section("ARCHIVE_SECTION", "soraoto.archive", "archive.zip");
    }
    fs::write(out.join("plugin_sections.rs"), sections).unwrap();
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

/// Actions of a screen, whose names a command cannot have (§69.6, §69.9).
const ACTIONS: [&str; 9] = ["set", "reset", "show", "import", "save", "copy", "preset", "save_preset", "play"];
const TYPES: [&str; 9] = ["none", "bool", "int", "float", "string", "bytes", "files", "choices", "file"];

/// The optional fields of §70.2 and §70.12.
fn check_services(d: &Value) {
    let some = |key: &str| d[key].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
    let id = |v: &Value| {
        let id = v["id"].as_str().unwrap_or_default().to_string();
        let first = id.starts_with(|c: char| c.is_alphabetic() || c == '_');
        assert!(first && id.chars().all(|c| c.is_alphanumeric() || c == '_'), "descriptor: {id:?} is not a name");
        id
    };
    for key in ["file_slots", "commands", "canvases"] {
        let mut ids: Vec<_> = some(key).iter().map(id).collect();
        ids.sort();
        assert!(ids.windows(2).all(|w| w[0] != w[1]), "descriptor: {key} has the same id twice");
    }
    for c in some("commands") {
        let id = id(c);
        assert!(!ACTIONS.contains(&id.as_str()), "command {id}: this is the name of an action");
        assert!(c["timeout_ms"].as_u64().is_some_and(|t| (1..=600_000).contains(&t)), "command {id}: timeout_ms is from 1 to 600000");
        let known = |t: &Value| t.as_str().is_some_and(|t| TYPES.contains(&t));
        assert!(known(&c["result"]) && c["result"] != "files", "command {id}: result is not a type");
        for p in list(c, "parameters") {
            assert!(p["name"].is_string() && known(&p["type"]) && !["none", "choices", "file"].contains(&p["type"].as_str().unwrap()), "command {id}: a parameter needs a name and a type");
        }
    }
    // §31.16
    let buses: Vec<_> = some("audio_buses").iter().filter(|b| b["role"] == "rendered").collect();
    let others: Vec<_> = some("audio_buses").iter().filter(|b| b["role"] == "aux" && b["direction"] == "output").collect();
    // §25.1
    assert!(others.len() <= 32, "descriptor: there are at most 32 outputs with the role aux");
    let word = |t: &str| t.starts_with(|c: char| c.is_ascii_lowercase()) && t.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_');
    for (i, b) in others.iter().enumerate() {
        assert!(b["path"].as_str().is_some_and(|p| word(p) && p != "main") && others[..i].iter().all(|o| o["path"] != b["path"]), "descriptor: an output with the role aux needs a path of its own");
        assert!(b["default_active"] != true && b["required"] != true, "descriptor: an output with the role aux is neither required nor active by default");
    }
    let r = &d["renderer"];
    if r.is_null() {
        assert!(buses.is_empty(), "descriptor: a rendered bus needs a renderer");
    } else {
        let pairs = r["outputs"].as_array().map(|a| a.as_slice()).unwrap_or(&[]);
        let mut named: Vec<&Value> = std::iter::once(&r["bus_id"]).chain(pairs.iter().map(|p| &p["rendered_id"])).collect();
        assert!(buses.iter().all(|b| b["direction"] == "input" && named.iter().position(|n| **n == b["id"]).map(|i| named.remove(i)).is_some()) && named.is_empty(), "descriptor: renderer.bus_id and renderer.outputs name each input bus with the role rendered once");
        assert!(pairs.len() == others.len() && others.iter().all(|b| pairs.iter().any(|p| p["bus_id"] == b["id"])), "descriptor: renderer.outputs has each output with the role aux once");
        let known = |id: &Value| some("parameters").iter().any(|p| p["id"] == *id && p["type"] != "string");
        assert!(list(r, "parameters").iter().all(known), "descriptor: renderer.parameters has an unknown parameter");
        assert!(r["control_hz"].as_u64().is_some_and(|n| (1..=1000).contains(&n)), "descriptor: renderer.control_hz is from 1 to 1000");
        assert!(r["timeout_ms"].as_u64().is_some_and(|n| (1..=600_000).contains(&n)), "descriptor: renderer.timeout_ms is from 1 to 600000");
        assert!(r["timeline"].is_null() || ["none", "tempo", "position"].iter().any(|t| r["timeline"] == *t), "descriptor: renderer.timeline is none, tempo or position");
        assert!(r["phonemes"].is_null() || r["phonemes"].is_boolean(), "descriptor: renderer.phonemes is true or false");
    }
    let targets = some("state_targets");
    assert!(targets.iter().all(|t| t == "song" || t == "user"), "descriptor: state_targets has song and user");
    let schema = &d["state_schema"];
    for target in ["song", "user"] {
        assert!(targets.is_empty() || schema[target].is_array(), "descriptor: state_targets needs state_schema.{target}");
        let fields = schema[target].as_array().map(|a| a.len()).unwrap_or(0);
        assert!(fields == 0 || targets.iter().any(|t| t == target), "descriptor: state_schema.{target} without this state");
    }
    for p in some("parameters") {
        let described = p["enum_descriptions"].as_array().map(|a| a.len());
        assert!(described.is_none() || described == p["enum_values"].as_array().map(|a| a.len()), "{}: enum_descriptions needs one text for each value", p["path"]);
    }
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
    s.push_str("],\n");
    let some = |v: &Value| v.as_array().is_some_and(|a| !a.is_empty());
    let target = |t: &str| d["state_targets"].as_array().is_some_and(|a| a.iter().any(|x| x == t));
    let own_files = d["state_schema"]["song"].as_array().is_some_and(|a| a.iter().any(|f| f["type"] == "file"));
    let writes = d["file_slots"].as_array().is_some_and(|a| a.iter().any(|f| f["writable"] == true));
    writeln!(s, "state: [{}, {}],\nfiles: {},\nwrites: {},\ncanvases: {},\ncommands: &[", target("song"), target("user"), own_files || some(&d["file_slots"]), writes, some(&d["canvases"])).unwrap();
    for c in d["commands"].as_array().into_iter().flatten() {
        let types: Vec<_> = list(c, "parameters").iter().map(|p| p["type"].as_str().unwrap()).collect();
        writeln!(s, "({:?}, &{types:?}),", c["id"].as_str().unwrap()).unwrap();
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
    fn other_outputs_have_names_and_rendered_sound() {
        let aux = |id: u32, path: &str| json!({"id": id, "direction": "output", "role": "aux", "path": path, "default_active": false, "required": false});
        let with = |outputs: Value, pairs: Value| {
            let mut buses = vec![json!({"id": 3, "direction": "input", "role": "rendered"}), json!({"id": 5, "direction": "input", "role": "rendered"})];
            buses.extend(outputs.as_array().unwrap().iter().cloned());
            json!({"audio_buses": buses, "parameters": [], "renderer": {"bus_id": 3, "outputs": pairs, "parameters": [], "control_hz": 50, "timeout_ms": 1000, "timeline": "none"}})
        };
        check_services(&json!({"audio_buses": [aux(4, "kick"), aux(5, "snare_2")]}));
        check_services(&with(json!([aux(4, "kick")]), json!([{"bus_id": 4, "rendered_id": 5}])));
        let mut active = aux(4, "kick");
        active["default_active"] = true.into();
        for wrong in [
            json!({"audio_buses": [aux(4, "kick"), aux(5, "kick")]}), json!({"audio_buses": [aux(4, "main")]}), json!({"audio_buses": [aux(4, "Kick 1")]}), json!({"audio_buses": [active]}),
            json!({"audio_buses": (0..33).map(|i| aux(i, &format!("o{i}"))).collect::<Vec<_>>()}),
            with(json!([aux(4, "kick")]), Value::Null), with(json!([aux(4, "kick")]), json!([{"bus_id": 4, "rendered_id": 3}])), with(json!([]), json!([{"bus_id": 4, "rendered_id": 5}])),
        ] {
            assert!(std::panic::catch_unwind(|| check_services(&wrong)).is_err(), "{wrong}");
        }
    }

    #[test]
    fn a_renderer_says_what_it_needs_of_the_tempo() {
        let with = |timeline: Value| json!({
            "audio_buses": [{"id": 3, "direction": "input", "role": "rendered"}], "parameters": [],
            "renderer": {"bus_id": 3, "parameters": [], "control_hz": 50, "timeout_ms": 1000, "timeline": timeline},
        });
        for good in [Value::Null, "none".into(), "tempo".into(), "position".into()] {
            check_services(&with(good));
        }
        for wrong in [Value::from("bar"), true.into()] {
            assert!(std::panic::catch_unwind(|| check_services(&with(wrong.clone()))).is_err(), "{wrong}");
        }
    }

    #[test]
    fn services_are_checked() {
        let good = json!({
            "file_slots": [{"id": "models"}], "canvases": [{"id": "wave"}], "commands": [{"id": "list", "parameters": [{"name": "models", "type": "files"}], "result": "choices", "timeout_ms": 1000}],
            "state_targets": ["song"], "state_schema": {"song": [], "user": []}, "parameters": [{"path": "p", "enum_values": ["a", "b"], "enum_descriptions": ["A", "B"]}],
        });
        check_services(&good);
        check_services(&json!({}));
        let wrong: [fn(&mut Value); 7] = [
            |d| d["commands"][0]["id"] = "set".into(),
            |d| d["commands"][0]["timeout_ms"] = 0.into(),
            |d| d["commands"][0]["result"] = "number".into(),
            |d| d["canvases"] = json!([{"id": "a"}, {"id": "a"}]),
            |d| d["file_slots"][0]["id"] = "a b".into(),
            |d| d["state_schema"] = Value::Null,
            |d| d["parameters"][0]["enum_descriptions"] = json!(["A"]),
        ];
        for (i, change) in wrong.iter().enumerate() {
            let mut d = good.clone();
            change(&mut d);
            assert!(std::panic::catch_unwind(|| check_services(&d)).is_err(), "{i}");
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
