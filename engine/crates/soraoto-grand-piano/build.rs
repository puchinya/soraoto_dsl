//! Turns the physical data of the piano into Rust tables. `string.length_m` becomes `STRING_LENGTH_M`.
use serde_json::Value;
use std::{env, fmt::Write, fs, path::Path};

/// The C version still reads the same file. It moves into this crate when that one goes.
const DATA: &str = "../../../wasm/plugins/dsp/super-synth/grand-piano.json";

fn literal(v: &Value) -> (String, String) {
    match v {
        Value::Array(rows) => {
            let items: Vec<_> = rows.iter().map(literal).collect();
            assert!(items.iter().all(|i| i.0 == items[0].0), "rows of different lengths");
            (format!("[{}; {}]", items[0].0, items.len()), format!("[{}]", items.into_iter().map(|i| i.1).collect::<Vec<_>>().join(", ")))
        }
        v => ("f64".into(), format!("{:?}", v.as_f64().filter(|x| x.is_finite()).expect("a number"))),
    }
}

fn main() {
    println!("cargo:rerun-if-changed={DATA}");
    let data: Value = serde_json::from_str(&fs::read_to_string(DATA).expect(DATA)).expect(DATA);
    let mut out = String::new();
    for (section, fields) in data.as_object().unwrap() {
        for (name, value) in fields.as_object().into_iter().flatten() {
            let (kind, value) = literal(value);
            writeln!(out, "pub static {}_{}: {kind} = {value};", section.to_uppercase(), name.to_uppercase()).unwrap();
        }
    }
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("data.rs"), out).unwrap();
}
