// Data-only harness for the verified upstream source slices. The real parser
// and all four language modules are compiled unchanged. No controller or driver.
#![forbid(unsafe_code)]
#![allow(dead_code, private_interfaces)]
use crate as buadive_core;
use crate as serde_json;
use std::{collections::BTreeMap, fmt, io::Read};
mod app_command;
mod arabic;
mod french;
mod romanian;
mod russian;

// The parser only constructs flat JSON objects on this path. Retain EVERY key,
// value and type; serde_json itself and its build dependencies needn't run.
type Map = BTreeMap<String, Value>;
#[derive(Clone, PartialEq)]
enum Value {
    Scalar(String),
    Object(Map),
}
impl fmt::Debug for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Scalar(s) => f.write_str(s),
            Self::Object(m) => fmt::Debug::fmt(m, f),
        }
    }
}
macro_rules! json {
    ({ $($k:literal : $v:expr),* }) => { Value::Object(Map::from([$(($k.into(), json!($v))),*])) };
    ($v:expr) => { Value::Scalar(format!("{:?}", $v)) };
}
#[cfg(target_os = "linux")]
impl std::ops::Index<&str> for Value {
    type Output = Value;
    fn index(&self, k: &str) -> &Value {
        match self {
            Self::Object(m) => &m[k],
            _ => unreachable!(),
        }
    }
}
#[cfg(target_os = "linux")]
impl PartialEq<&str> for Value {
    fn eq(&self, s: &&str) -> bool {
        *self == json!(s)
    }
}

struct AppCatalog;
struct App {
    name: String,
}
impl AppCatalog {
    fn search(&self, _: Option<&str>, _: usize) -> Vec<App> {
        unreachable!("no installed-app catalog supplied")
    }
}
#[derive(PartialEq)]
enum SteerSource {
    TextFinal,
    VoicePartial,
}
#[derive(PartialEq)]
enum SteerSignal {
    Speech,
    DirectLocal,
}
struct SteerEvent {
    text: String,
    is_final: bool,
    source: SteerSource,
    signal: SteerSignal,
}

include!("route.rs"); // Exact final-text entry (early_launch), not a reimplementation.

fn main() {
    let mut data = String::new();
    std::io::stdin()
        .take(8193)
        .read_to_string(&mut data)
        .unwrap();
    assert!(!data.is_empty() && data.len() <= 8192);
    for line in data.lines() {
        let (lang, text) = line.split_once('\t').unwrap();
        let phrase = match lang {
            "fr" => french::command(text),
            "ro" => romanian::command(text),
            "ru" => russian::command(text),
            "ar" => arabic::command(text),
            "en" => None,
            _ => panic!(),
        }
        .map_or("null".into(), |s| format!("{s:?}"));
        let app = app_command::parse(text).map_or("null".into(), |a| {
            format!(
                "{:?}",
                a.iter().map(|v| format!("{v:?}")).collect::<Vec<_>>()
            )
        });
        let event = SteerEvent {
            text: text.into(),
            is_final: true,
            source: SteerSource::TextFinal,
            signal: SteerSignal::Speech,
        };
        let route = early_launch(&event, None).map_or("null".into(), |r| {
            format!(
                r#"{{"tool":{:?},"args":{:?},"trailing":{}}}"#,
                r.tool, r.args, r.has_trailing_clause
            )
        });
        // All emitted scalar strings in this fixed corpus are JSON-safe. The
        // reader uses strict JSON.parse and rejects a malformed/omitted record.
        println!(r#"{{"phrase":{phrase},"appControl":{app},"route":{route}}}"#);
    }
}
