// Fixture adapter only. The predicate and its text matchers live in the
// pinned executor.rs, not here. No UIA, provider, agent, input or Cargo dependencies.
use std::io::{self, Read};

#[derive(Default)]
struct UiNode {
    id: String,
    role: String,
    name: String,
    automation_id: String,
    value: Option<String>,
    state: Option<String>,
    has_focus: bool,
    is_enabled: bool,
}

struct WindowInfo {
    #[allow(dead_code)]
    hwnd: isize,
    title: String,
}

struct UiSnapshot {
    window: WindowInfo,
    nodes: Vec<UiNode>,
}

impl UiSnapshot {
    // Only used by other watch modes. Fail instead of manufacturing their results.
    fn diff_from(&self, _: &Self) -> Option<String> {
        unreachable!("watch_text not in this benchmark")
    }
    fn find_node(&self, _: Option<&str>, _: Option<&str>) -> Option<&UiNode> {
        unreachable!("watch_id/watch_name not in this benchmark")
    }
}

include!("upstream.rs"); // Exact verified slices; generated beside this file in a private temp dir.

fn snapshot(line: &str) -> UiSnapshot {
    let mut fields = line.split('\t');
    let hwnd = fields.next().unwrap().parse().unwrap();
    let nodes = fields
        .map(|field| {
            let (id, name) = field.split_once(':').unwrap();
            UiNode {
                id: id.into(),
                role: "btn".into(),
                name: name.into(),
                is_enabled: true,
                ..Default::default()
            }
        })
        .collect();
    UiSnapshot {
        window: WindowInfo {
            hwnd,
            title: "Fixture".into(),
        },
        nodes,
    }
}

fn main() {
    let mut input = String::new();
    io::stdin().take(8193).read_to_string(&mut input).unwrap();
    assert!(!input.is_empty() && input.len() <= 8192);
    let spec = DomWatchSpec {
        wait_gone: Some(std::env::args().nth(1).unwrap()),
        wait_for_button: None,
        wait_for: None,
        watch_id: None,
        watch_name: None,
        watch_text: None,
        current_value: None,
    };
    for trace in input.trim_end_matches('\n').split("\n\n") {
        let samples: Vec<_> = trace.lines().map(snapshot).collect();
        let hits: String = samples
            .iter()
            .map(|s| {
                if eval_dom_watch_predicate(&spec, s, samples.first()).is_some() {
                    '1'
                } else {
                    '0'
                }
            })
            .collect();
        println!("{hits}");
    }
}
