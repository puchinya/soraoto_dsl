//! The data file, and which of its numbers may be fitted.
use crate::clip::{Preset, Result};
use serde_json::Value;
use soraoto_grand_piano::{Data, Settings, DATA, FIELDS};
use std::{fmt::Write, path::Path};

/// On which scale a number is fitted.
#[derive(Copy, Clone)]
enum Scale {
    Linear,
    /// Keeps its sign.
    Log,
    /// Linear, and the freedom is a share of the size of its row.
    Share,
}
/// Which notes a number changes.
#[derive(Copy, Clone)]
enum Reach {
    All,
    /// The points of a curve over the keys or over the velocities, in this field.
    Keys(&'static str),
    Velocities(&'static str),
    /// One row for each third key from this one.
    Rows(usize),
}
/// Name, scale, how far a number may wander from where it is, limits, and reach.
type Rule = (&'static str, Scale, f64, [f64; 2], Reach);
const ANY: [f64; 2] = [f64::NEG_INFINITY, f64::INFINITY];
const RULES: &[Rule] = &[
    ("string.inharmonicity_law", Scale::Linear, 0.03, ANY, Reach::All),
    ("string.loss_law", Scale::Log, 0.4, ANY, Reach::All),
    ("string.loss_scale", Scale::Log, 0.3, ANY, Reach::Keys("string.loss_key")),
    ("string.stretch_cents", Scale::Linear, 4.0, ANY, Reach::Keys("string.stretch_key")),
    ("string.unison_cents", Scale::Linear, 0.15, [-1.0, 1.0], Reach::Rows(36)),
    ("string.unison_strike", Scale::Linear, 0.2, [0.2, 2.0], Reach::Rows(36)),
    ("string.damper_t60_s", Scale::Log, 0.3, ANY, Reach::Keys("string.damper_key")),
    ("string.damper_felt_m", Scale::Log, 0.2, [0.004, 0.03], Reach::Keys("string.damper_key")),
    ("string.damper_least", Scale::Log, 0.3, ANY, Reach::All),
    ("string.damper_share", Scale::Log, 0.3, [0.001, 1.0], Reach::All),
    ("hammer.mass_kg", Scale::Log, 0.35, ANY, Reach::Keys("hammer.key")),
    // Stiffness and exponent move together.
    ("hammer.stiffness", Scale::Log, 3.0, ANY, Reach::Keys("hammer.key")),
    ("hammer.exponent", Scale::Linear, 0.3, [1.05, 4.5], Reach::Keys("hammer.key")),
    ("hammer.loss", Scale::Log, 0.5, [0.02, 1.5], Reach::Keys("hammer.key")),
    ("hammer.strike_position", Scale::Linear, 0.006, [0.045, 0.17], Reach::Keys("hammer.strike_key")),
    ("hammer.launch_velocity_mps", Scale::Log, 0.15, ANY, Reach::Velocities("hammer.midi_velocity")),
    ("board.frequency_hz", Scale::Log, 0.06, ANY, Reach::All),
    ("board.q", Scale::Log, 0.4, [2.5, 30.0], Reach::All),
    ("board.zone_strength", Scale::Share, 0.25, ANY, Reach::All),
    ("board.output", Scale::Share, 0.5, ANY, Reach::All),
    ("side.port", Scale::Log, 0.5, ANY, Reach::Rows(21)),
    ("side.share", Scale::Log, 0.4, [0.005, 0.6], Reach::Rows(21)),
    ("side.loss_db", Scale::Linear, 2.0, [-8.0, 12.0], Reach::Rows(21)),
    ("side.cents", Scale::Linear, 0.3, [-0.8, 0.8], Reach::Rows(21)),
    ("longitudinal.gain_db", Scale::Linear, 4.0, ANY, Reach::Rows(21)),
    ("case.output", Scale::Share, 0.5, ANY, Reach::All),
    ("partial.port_db", Scale::Linear, 4.0, [-30.0, 12.0], Reach::Rows(21)),
    ("partial.loss_db", Scale::Linear, 4.0, [-12.0, 12.0], Reach::Rows(21)),
    ("partial.bend_cents", Scale::Linear, 5.0, [-60.0, 60.0], Reach::Rows(21)),
    ("partial.strike_db", Scale::Linear, 1.5, [-9.0, 9.0], Reach::Rows(21)),
];
pub fn fittable() -> impl Iterator<Item = &'static str> {
    RULES.iter().map(|r| r.0)
}

/// Where the numbers of `string.length_m` lie among all, and how many there are.
fn field(name: &str) -> Result<std::ops::Range<usize>> {
    let mut at = 0;
    for (section, field, len) in FIELDS {
        if name.split_once('.') == Some((section, field)) {
            return Ok(at..at + len);
        }
        at += len;
    }
    Err(format!("no field {name}").into())
}

/// A number to fit. The fit sees `x`, 0 at the start and 1 where it has wandered as far as it should.
#[derive(Clone)]
pub struct Parameter {
    pub index: usize,
    start: f64,
    scale: Scale,
    freedom: f64,
    limits: [f64; 2],
    /// Exclusive.
    keys: [f64; 2],
    velocities: [f64; 2],
}

impl Parameter {
    pub fn value(&self, x: f64) -> f64 {
        let y = match self.scale {
            Scale::Log => self.start * (x * self.freedom).exp(),
            _ => self.start + x * self.freedom,
        };
        y.clamp(self.limits[0], self.limits[1])
    }
    pub fn reaches(&self, key: usize, velocity: u8) -> bool {
        let within = |x: f64, [low, high]: [f64; 2]| x > low && x < high;
        within(key as f64, self.keys) && within(velocity as f64, self.velocities)
    }
}

/// The numbers whose names begin with one of `names`.
pub fn parameters(data: &Data, names: &[String]) -> Result<Vec<Parameter>> {
    for name in names {
        if !RULES.iter().any(|r| r.0.starts_with(name.as_str())) {
            return Err(format!("nothing to fit is called {name}").into());
        }
    }
    let values = data.values();
    let mut out = Vec::new();
    for (name, scale, freedom, limits, reach) in RULES.iter().filter(|r| names.iter().any(|n| r.0.starts_with(n.as_str()))) {
        let range = field(name)?;
        let columns = match (*name, reach) {
            ("board.zone_strength" | "string.unison_cents" | "string.unison_strike", _) => 3,
            ("board.output" | "case.output", _) => 2,
            (_, Reach::Rows(first)) => range.len() / if *first == 36 { 25 } else if *name == "longitudinal.gain_db" { 21 } else { 30 },
            _ => 1,
        };
        for index in range.clone() {
            let (i, start) = (index - range.start, values[index]);
            // A logarithm has no way from 0, and a key with two strings has no third.
            if start == 0.0 && (matches!(scale, Scale::Log) || name.contains("unison")) {
                continue;
            }
            let row = i / columns;
            let around = |points: &str| {
                let points = &values[field(points)?];
                Ok::<_, Box<dyn std::error::Error + Send + Sync>>([if i == 0 { ANY[0] } else { points[i - 1] }, points.get(i + 1).copied().unwrap_or(ANY[1])])
            };
            let (keys, velocities) = match reach {
                Reach::All => (ANY, ANY),
                Reach::Keys(points) => (around(points)?, ANY),
                Reach::Velocities(points) => (ANY, around(points)?),
                Reach::Rows(first) => ([(first + 3 * row) as f64 - 1.0, (first + 3 * row) as f64 + 1.0], ANY),
            };
            let freedom = match scale {
                Scale::Share => {
                    let row = &values[range.start + row * columns..][..columns];
                    freedom * (row.iter().map(|x| x * x).sum::<f64>() / columns as f64).sqrt()
                }
                _ => *freedom,
            };
            // What is outside the limits may stay there.
            let limits = [limits[0].min(start), limits[1].max(start)];
            out.push(Parameter { index, start, scale: *scale, freedom, limits, keys, velocities });
        }
    }
    Ok(out)
}

pub struct File(Value);

fn numbers<'a>(v: &'a mut Value, out: &mut Vec<&'a mut Value>) {
    match v {
        Value::Array(rows) => rows.iter_mut().for_each(|r| numbers(r, out)),
        v => out.push(v),
    }
}

impl File {
    /// The file and its numbers, which must have the shape the piano was built with.
    pub fn read(path: &Path) -> Result<(Self, Data)> {
        let mut file: Value = serde_json::from_str(&std::fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?)?;
        let mut data = DATA.clone();
        for (section, name, len) in FIELDS {
            let mut found = Vec::new();
            numbers(&mut file[section][name], &mut found);
            let values: Option<Vec<f64>> = found.iter().map(|v| v.as_f64()).collect();
            let values = values.filter(|v| v.len() == *len).ok_or(format!("{section}.{name}: not {len} numbers"))?;
            data.values_mut()[field(&format!("{section}.{name}"))?].copy_from_slice(&values);
        }
        Ok((Self(file), data))
    }

    /// Writes `data`. Numbers that did not change keep their text.
    pub fn write(&mut self, path: &Path, data: &Data) -> Result<()> {
        for (section, name, _) in FIELDS {
            let mut found = Vec::new();
            numbers(&mut self.0[section][name], &mut found);
            for (old, new) in found.into_iter().zip(&data.values()[field(&format!("{section}.{name}"))?]) {
                if old.as_f64() != Some(*new) {
                    let rounded: f64 = if name.ends_with("_db") { format!("{new:.2}") } else { format!("{new:.5e}") }.parse()?;
                    *old = Value::from(rounded);
                }
            }
        }
        let mut out = String::from("{\n");
        let sections = self.0.as_object().unwrap();
        for (i, (section, content)) in sections.iter().enumerate() {
            match content.as_object() {
                None => write!(out, " \"{section}\": {content}")?,
                Some(fields) => {
                    writeln!(out, " \"{section}\": {{")?;
                    for (j, (name, value)) in fields.iter().enumerate() {
                        let text = value.to_string().replace("],[", "],\n   [").replace(',', ", ").replace(", \n", ",\n");
                        writeln!(out, "  \"{name}\": {text}{}", if j + 1 < fields.len() { "," } else { "" })?;
                    }
                    out.push_str(" }");
                }
            }
            out.push_str(if i + 1 < sections.len() { ",\n" } else { "\n}\n" });
        }
        Ok(std::fs::write(path, out)?)
    }
}

/// What the preset `concert_grand` in the presets of SuperSynth says about the piano.
pub fn preset(path: &Path) -> Result<Preset> {
    let all: Value = serde_json::from_str(&std::fs::read_to_string(path)?)?;
    let values = &all["concert_grand"]["values"];
    let value = |name: &str| values[format!("piano_{name}")].as_f64().ok_or(format!("concert_grand has no piano_{name}"));
    Ok(Preset {
        settings: Settings {
            damping: value("string_damping")?,
            sympathetic: value("sympathetic")?,
            inharmonicity: value("inharmonicity")?,
            unison: value("string_unison")?,
            size: value("soundboard_size")?,
        },
        hardness: value("hammer_hardness")? as f32,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_rule_has_its_field_and_reach() {
        let all = parameters(&DATA, &fittable().map(String::from).collect::<Vec<_>>()).unwrap();
        for p in &all {
            assert!((p.value(0.0) - DATA.values()[p.index]).abs() < 1e-12 * p.start.abs().max(1.0), "{}", p.index);
        }
        let of = |name: &str| parameters(&DATA, &[name.into()]).unwrap();
        // Knots 21, 30, 39: the second reaches the keys between its neighbours.
        let mass = of("hammer.mass");
        assert!(mass.len() == 10 && mass[1].reaches(24, 77) && !mass[1].reaches(21, 77) && !mass[1].reaches(39, 77) && mass[9].reaches(108, 1));
        // The second row of 42.
        let port = of("partial.port");
        assert!(port.len() == 1260 && port[42].reaches(24, 1) && !port[42].reaches(21, 1) && !port[41].reaches(24, 1));
        assert!(of("longitudinal.gain")[80].reaches(81, 1) && of("side.port")[479].reaches(108, 1));
        assert!(parameters(&DATA, &["hammer.key".into()]).is_err());
    }

    #[test]
    fn a_file_survives() {
        let dir = std::env::temp_dir().join(format!("piano-fit-{}.json", std::process::id()));
        let (mut file, mut data) = File::read(Path::new("../../crates/soraoto-grand-piano/grand-piano.json")).unwrap();
        assert_eq!(data.values(), DATA.values());
        data.hammer_loss[2] = 0.123456789;
        file.write(&dir, &data).unwrap();
        let again = File::read(&dir).unwrap().1;
        std::fs::remove_file(&dir).unwrap();
        assert_eq!(again.hammer_loss[2], 0.123457);
        data.hammer_loss[2] = 0.123457;
        assert_eq!(again.values(), data.values());
    }
}
