//! Turns the physical data of the piano into Rust. `string.length_m` becomes the field `string_length_m` of `Data`.
use serde_json::Value;
use std::{env, fmt::Write, fs, path::Path};

const DATA: &str = "grand-piano.json";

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
    let (mut kinds, mut values, mut fields) = (String::new(), String::new(), String::new());
    for (section, content) in data.as_object().unwrap() {
        for (name, value) in content.as_object().into_iter().flatten() {
            let (kind, value) = literal(value);
            writeln!(kinds, "pub {section}_{name}: {kind},").unwrap();
            writeln!(values, "{section}_{name}: {value},").unwrap();
            writeln!(fields, "(\"{section}\", \"{name}\", core::mem::size_of::<{kind}>() / 8),").unwrap();
        }
    }
    let out = format!(
        "#[repr(C)]\n#[derive(Clone)]\npub struct Data {{\n{kinds}}}\npub static DATA: Data = Data {{\n{values}}};\n
        /// Section, name and number of values of each field, in the order of `Data`.\n#[cfg(feature = \"tune\")]\npub const FIELDS: &[(&str, &str, usize)] = &[\n{fields}];\n"
    );
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("data.rs"), out).unwrap();
}
