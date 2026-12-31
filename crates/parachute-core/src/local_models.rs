//! Finds the models somebody already runs on this computer for OpenCode, so Parachute can offer
//! them without a download. Ported from app/opencode-models.js of the released Parachute.
//!
//! The settings file belongs to another program and can say anything. So only a server on this
//! computer is taken from it, a key in it is never read, and every name is cut to size. Nothing
//! here contacts a server.
use std::path::{Path, PathBuf};

/// One model a local server offers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalModel {
    pub id: String,
    /// Shown to the person. The id when the file gives no name.
    pub name: String,
    /// The name of the server entry in OpenCode's settings.
    pub service: String,
    /// The server's address. Always on this computer.
    pub address: String,
    /// The settings say it takes pictures.
    pub sees: bool,
}

/// The files OpenCode reads its settings from, in the order they are looked at.
pub fn config_files(home: &Path, xdg_config_home: Option<&Path>) -> Vec<PathBuf> {
    let folder = xdg_config_home.map_or_else(|| home.join(".config"), Path::to_path_buf).join("opencode");
    ["opencode.json", "opencode.jsonc", "config.json"].iter().map(|name| folder.join(name)).collect()
}

/// A settings file larger than this is not read.
const LARGEST: u64 = 2 * 1024 * 1024;
/// A person picks from a short list.
const MOST: usize = 50;

/// OpenCode accepts comments and a comma before a closing bracket. Both are removed outside of
/// strings only, so "http://…" in a name stays whole.
fn relaxed(text: &str) -> Option<Ordered> {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        if c == '"' {
            let from = i;
            i += 1;
            while i < chars.len() && chars[i] != '"' {
                i += if chars[i] == '\\' { 2 } else { 1 };
            }
            out.extend(&chars[from..chars.len().min(i + 1)]);
        } else if c == '/' && next == Some('/') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
            out.push('\n');
        } else if c == '/' && next == Some('*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 1;
        } else if c == ',' && chars[i + 1..].iter().find(|c| !c.is_whitespace()).is_some_and(|c| matches!(c, '}' | ']')) {
            // Skip it.
        } else {
            out.push(c);
        }
        i += 1;
    }
    serde_json::from_str(&out).ok()
}

/// JSON with each object's entries in the order the file has them. `serde_json::Value` sorts
/// them by name, and the person's order is the order they see in OpenCode.
#[derive(Debug, Clone, PartialEq)]
enum Ordered {
    Text(String),
    Yes,
    List(Vec<Ordered>),
    Object(Vec<(String, Ordered)>),
    Other,
}

impl Ordered {
    fn get(&self, key: &str) -> Option<&Ordered> {
        self.entries()?.iter().find(|(k, _)| k == key).map(|(_, v)| v)
    }
    fn entries(&self) -> Option<&[(String, Ordered)]> {
        match self {
            Ordered::Object(entries) => Some(entries),
            _ => None,
        }
    }
    fn text(&self) -> Option<&str> {
        match self {
            Ordered::Text(text) => Some(text),
            _ => None,
        }
    }
}

impl<'de> serde::Deserialize<'de> for Ordered {
    fn deserialize<D: serde::Deserializer<'de>>(reader: D) -> Result<Self, D::Error> {
        struct Reads;
        impl<'de> serde::de::Visitor<'de> for Reads {
            type Value = Ordered;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("JSON")
            }
            fn visit_str<E>(self, v: &str) -> Result<Ordered, E> {
                Ok(Ordered::Text(v.to_string()))
            }
            fn visit_bool<E>(self, v: bool) -> Result<Ordered, E> {
                Ok(if v { Ordered::Yes } else { Ordered::Other })
            }
            fn visit_i64<E>(self, _: i64) -> Result<Ordered, E> {
                Ok(Ordered::Other)
            }
            fn visit_u64<E>(self, _: u64) -> Result<Ordered, E> {
                Ok(Ordered::Other)
            }
            fn visit_f64<E>(self, _: f64) -> Result<Ordered, E> {
                Ok(Ordered::Other)
            }
            fn visit_unit<E>(self) -> Result<Ordered, E> {
                Ok(Ordered::Other)
            }
            fn visit_seq<A: serde::de::SeqAccess<'de>>(self, mut seq: A) -> Result<Ordered, A::Error> {
                let mut items = Vec::new();
                while let Some(item) = seq.next_element()? {
                    items.push(item);
                }
                Ok(Ordered::List(items))
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> Result<Ordered, A::Error> {
                let mut entries = Vec::new();
                while let Some(entry) = map.next_entry()? {
                    entries.push(entry);
                }
                Ok(Ordered::Object(entries))
            }
        }
        reader.deserialize_any(Reads)
    }
}

/// Exactly this computer. A name that only starts like it, or an address with a user, a query or
/// a fragment in it, is somebody else's or could carry a secret into a setting.
fn here(value: &Ordered) -> Option<String> {
    let value = value.text().filter(|v| v.len() <= 200)?;
    (crate::address::place(value) == Ok(crate::address::Place::ThisComputer))
        .then(|| value.trim().trim_end_matches('/').to_string())
}

/// Marks that turn text around or begin a new line would make one name read as another.
fn hidden(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{ad}' | '\u{61c}' | '\u{200b}'..='\u{200f}' | '\u{2028}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{206f}' | '\u{feff}')
}

/// One line of at most `most` characters.
fn tidy(value: &str, most: usize) -> String {
    let spaced: String = value.chars().map(|c| if hidden(c) || c.is_whitespace() { ' ' } else { c }).collect();
    spaced.split(' ').filter(|word| !word.is_empty()).collect::<Vec<_>>().join(" ").chars().take(most).collect()
}

/// The local models listed in `files`. The model OpenCode starts with comes first.
pub fn local_models(files: &[PathBuf]) -> Vec<LocalModel> {
    let mut found: Vec<(LocalModel, bool)> = Vec::new();
    for file in files {
        if std::fs::metadata(file).map_or(true, |m| m.len() > LARGEST) {
            continue;
        }
        let Some(config) = std::fs::read_to_string(file).ok().and_then(|text| relaxed(text.trim_start_matches('\u{feff}'))) else {
            continue;
        };
        let Some(providers) = config.get("provider").and_then(Ordered::entries) else { continue };
        let first = config.get("model").and_then(Ordered::text).unwrap_or("");
        for (key, provider) in providers {
            // The key in `options` is never looked at.
            let Some(options) = provider.get("options").filter(|o| o.entries().is_some()) else { continue };
            let Some(address) = options.get("baseURL").or_else(|| options.get("baseUrl")).and_then(here) else { continue };
            let Some(models) = provider.get("models").and_then(Ordered::entries) else { continue };
            let service = tidy(provider.get("name").and_then(Ordered::text).unwrap_or(key), 80);
            for (id, about) in models {
                if id.is_empty() || id.chars().count() > 200 || id.chars().any(hidden) {
                    continue;
                }
                if found.iter().any(|(m, _)| m.address == address && &m.id == id) {
                    continue;
                }
                let name = tidy(about.get("name").and_then(Ordered::text).unwrap_or(""), 80);
                let takes_images = matches!(
                    about.get("modalities").and_then(|m| m.get("input")),
                    Some(Ordered::List(inputs)) if inputs.iter().any(|i| i.text() == Some("image"))
                );
                let model = LocalModel {
                    id: id.clone(),
                    name: if name.is_empty() { id.clone() } else { name },
                    service: service.clone(),
                    address: address.clone(),
                    sees: takes_images || about.get("attachment") == Some(&Ordered::Yes),
                };
                found.push((model, first == format!("{key}/{id}")));
            }
        }
    }
    let (preferred, rest): (Vec<_>, Vec<_>) = found.into_iter().partition(|(_, preferred)| *preferred);
    preferred.into_iter().chain(rest).map(|(model, _)| model).take(MOST).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings(text: &str) -> (PathBuf, Vec<PathBuf>) {
        let dir = std::env::temp_dir().join(format!("parachute-opencode-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("opencode.json");
        std::fs::write(&file, text).unwrap();
        (dir, vec![file])
    }

    fn found(text: &str) -> Vec<LocalModel> {
        let (dir, files) = settings(text);
        let models = local_models(&files);
        std::fs::remove_dir_all(dir).unwrap();
        models
    }

    #[test]
    fn a_model_on_this_computer_is_offered_with_its_address_and_no_key() {
        let models = found(
            r#"{"provider":{"mine":{"name":"My server","options":{"baseURL":"http://127.0.0.1:8081/v1/","apiKey":"sk-secret-in-file"},
               "models":{"qwen:q4":{"name":"Qwen (local)","attachment":true},"plain":{}}}}}"#,
        );
        assert_eq!(
            models,
            [
                LocalModel { id: "qwen:q4".into(), name: "Qwen (local)".into(), service: "My server".into(), address: "http://127.0.0.1:8081/v1".into(), sees: true },
                LocalModel { id: "plain".into(), name: "plain".into(), service: "My server".into(), address: "http://127.0.0.1:8081/v1".into(), sees: false },
            ]
        );
        assert!(!format!("{models:?}").contains("sk-secret-in-file"), "the key in the file was read");
    }

    #[test]
    fn a_server_that_is_not_this_computer_is_never_taken_from_the_file() {
        for address in [
            "https://api.prod.collectiviq.ai/v1",
            "http://192.168.1.20:11434/v1",
            "http://localhost.example.com/v1",
            "http://user:pw@127.0.0.1:8081/v1",
            "http://127.0.0.1:8081/v1?key=1",
            "http://127.0.0.1:8081/v1#x",
            "ftp://127.0.0.1/v1",
            "127.0.0.1:8081",
            "",
        ] {
            let text = format!(r#"{{"provider":{{"p":{{"options":{{"baseURL":"{address}"}},"models":{{"m":{{}}}}}}}}}}"#);
            assert_eq!(found(&text), [], "{address}");
        }
        // The three spellings of this computer are all taken, also with the other field name.
        for (field, address) in [("baseURL", "http://localhost:1234/v1"), ("baseUrl", "http://[::1]:8080"), ("baseURL", "https://127.0.0.1:8443/v1")] {
            let text = format!(r#"{{"provider":{{"p":{{"options":{{"{field}":"{address}"}},"models":{{"m":{{}}}}}}}}}}"#);
            assert_eq!(found(&text).len(), 1, "{address}");
        }
    }

    #[test]
    fn picture_support_comes_from_either_field() {
        let models = found(
            r#"{"provider":{"p":{"options":{"baseURL":"http://localhost:1/v1"},"models":{
               "a":{"modalities":{"input":["text","image"]}},"b":{"attachment":true},"c":{"modalities":{"input":["text"]}},"d":{"attachment":"yes"}}}}}"#,
        );
        let sees: Vec<(&str, bool)> = models.iter().map(|m| (m.id.as_str(), m.sees)).collect();
        assert_eq!(sees, [("a", true), ("b", true), ("c", false), ("d", false)]);
    }

    #[test]
    fn the_model_opencode_starts_with_comes_first() {
        let models = found(
            r#"{"model":"p/second","provider":{"p":{"options":{"baseURL":"http://localhost:1/v1"},"models":{"first":{},"second":{},"third":{}}}}}"#,
        );
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["second", "first", "third"]);
    }

    #[test]
    fn comments_and_trailing_commas_are_accepted_and_text_in_names_is_kept() {
        let models = found(
            "{\n // my servers\n \"provider\": { /* one */ \"p\": {\n  \"options\": {\"baseURL\": \"http://localhost:1/v1\",},\n  \"models\": {\"m\": {\"name\": \"a // b /* c */, }\"},},\n },},\n}",
        );
        assert_eq!(models.len(), 1);
        assert_eq!(models[0].name, "a // b /* c */, }");
    }

    #[test]
    fn names_are_cut_to_size_and_cannot_fake_a_second_line() {
        let long = "x".repeat(300);
        let text = format!(
            r#"{{"provider":{{"p":{{"name":"Server\nSecond line\u202e","options":{{"baseURL":"http://localhost:1/v1"}},"models":{{
               "ok":{{"name":"  Two\n\n lines\t here  "}},"long":{{"name":"{long}"}},"bad\nid":{{}},"flip\u202eid":{{}},"{long}":{{}}}}}}}}}}"#
        );
        let models = found(&text);
        let ids: Vec<&str> = models.iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, ["ok", "long"], "an id with a line break, a direction mark or over 200 characters is left out");
        assert_eq!(models[0].name, "Two lines here");
        assert_eq!(models[0].service, "Server Second line");
        assert_eq!(models[1].name.chars().count(), 80);
    }

    #[test]
    fn a_broken_huge_or_missing_file_gives_nothing_and_the_list_is_short() {
        assert_eq!(found("not json"), []);
        assert_eq!(found("[1,2,3]"), []);
        assert_eq!(found(r#"{"provider":"text"}"#), []);
        assert_eq!(found(r#"{"provider":{"p":{"options":7,"models":{"m":{}}}}}"#), []);
        assert_eq!(local_models(&[PathBuf::from("/nonexistent/opencode.json")]), []);
        // Over 2 MB: not read at all.
        let big = format!(r#"{{"provider":{{"p":{{"options":{{"baseURL":"http://localhost:1/v1"}},"models":{{"m":{{"name":"{}"}}}}}}}}}}"#, "x".repeat(2 * 1024 * 1024));
        assert_eq!(found(&big), []);
        // A person picks from a short list.
        let many: String = (0..80).map(|i| format!(r#""m{i}":{{}}"#)).collect::<Vec<_>>().join(",");
        let text = format!(r#"{{"provider":{{"p":{{"options":{{"baseURL":"http://localhost:1/v1"}},"models":{{{many}}}}}}}}}"#);
        assert_eq!(found(&text).len(), 50);
    }

    #[test]
    fn the_same_model_in_two_files_is_listed_once_and_files_are_found_in_order() {
        let (dir, mut files) = settings(r#"{"provider":{"p":{"options":{"baseURL":"http://localhost:1/v1"},"models":{"m":{"name":"First file"}}}}}"#);
        let second = dir.join("config.json");
        std::fs::write(&second, r#"{"provider":{"q":{"options":{"baseURL":"http://localhost:1/v1/"},"models":{"m":{"name":"Second file"},"n":{}}}}}"#).unwrap();
        files.push(second);
        let models = local_models(&files);
        std::fs::remove_dir_all(dir).unwrap();
        let names: Vec<&str> = models.iter().map(|m| m.name.as_str()).collect();
        assert_eq!(names, ["First file", "n"]);

        let home = Path::new("/home/someone");
        let names = |files: Vec<PathBuf>| files.iter().map(|f| f.to_string_lossy().replace('\\', "/")).collect::<Vec<_>>();
        assert_eq!(
            names(config_files(home, None)),
            ["/home/someone/.config/opencode/opencode.json", "/home/someone/.config/opencode/opencode.jsonc", "/home/someone/.config/opencode/config.json"]
        );
        assert_eq!(names(config_files(home, Some(Path::new("/xdg"))))[0], "/xdg/opencode/opencode.json");
    }

    /// Reads a real OpenCode settings folder named by PARACHUTE_OPENCODE_DIR and prints what it finds.
    #[test]
    #[ignore = "Needs a real OpenCode settings folder"]
    fn a_real_settings_folder() {
        let dir = PathBuf::from(std::env::var_os("PARACHUTE_OPENCODE_DIR").expect("set PARACHUTE_OPENCODE_DIR"));
        let models = local_models(&config_files(Path::new("/unused"), Some(&dir)));
        for m in &models {
            println!("FOUND {} | {} | {} | {} | sees pictures: {}", m.name, m.id, m.service, m.address, m.sees);
        }
        assert!(models.iter().all(|m| crate::address::place(&m.address) == Ok(crate::address::Place::ThisComputer)));
    }
}
