//! Build-script helper: turns `descriptor.json` into the canonical CBOR descriptor and Rust tables.
//! Writes `plugin_metadata.rs` to `OUT_DIR`; include it with `soraoto_plugin_sdk::include_metadata!()`.
//! The plugin's version is the version of its crate.
use serde_json::{Map, Value};
use std::{env, fmt::Write, fs, path::Path};

pub fn generate(descriptor: &str) {
    println!("cargo:rerun-if-changed={descriptor}");
    let text = fs::read_to_string(descriptor).unwrap_or_else(|e| panic!("{descriptor}: {e}"));
    let mut json: Value = serde_json::from_str(&text).unwrap_or_else(|e| panic!("{descriptor}: {e}"));
    set_version(&mut json, &env::var("CARGO_PKG_VERSION").expect("CARGO_PKG_VERSION"));
    let out = env::var("OUT_DIR").expect("OUT_DIR");
    let out = Path::new(&out);
    let mut cbor = Vec::new();
    encode(&json, &mut cbor);
    fs::write(out.join("descriptor.cbor"), &cbor).unwrap();
    fs::write(out.join("plugin_metadata.rs"), tables(&json)).unwrap();
}

fn set_version(descriptor: &mut Value, version: &str) {
    let old = descriptor.as_object_mut().expect("descriptor must be an object").insert("version".into(), version.into());
    assert!(old.is_none(), "descriptor: remove \"version\"; it comes from Cargo.toml");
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

fn tables(d: &Value) -> String {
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
    // Preset values live in the vendor extension, keyed by preset name and parameter path.
    let values = &d["x-net.daradara.soraotodsl-browser"]["presets"];
    for preset in list(d, "factory_presets") {
        let name = preset["meta"]["name"].as_str().expect("preset name");
        let empty = Map::new();
        let given = values[name].as_object().unwrap_or(&empty);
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
    fn encodes_canonically() {
        let v: Value = serde_json::from_str(r#"{"b": -1, "aa": 1.0, "a": [null, true, 300]}"#).unwrap();
        let mut out = Vec::new();
        encode(&v, &mut out);
        assert_eq!(out, b"\xa3\x61a\x83\xf6\xf5\x19\x01\x2c\x62aa\xfb\x3f\xf0\0\0\0\0\0\0\x61b\x20");
    }
}
