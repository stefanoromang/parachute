//! Local, deterministic decisions shared by the native CLI and the desktop app.
#![cfg_attr(all(target_arch = "wasm32", not(test)), no_std)]

mod agenda;
pub mod audio;
pub mod phrases;
pub mod vision;
pub use agenda::agenda_step;

/// A Guide proposal may only observe or draw; it cannot move the pointer.
pub fn guide_allows(action: &str) -> bool {
    matches!(
        action,
        "label"
            | "box"
            | "line"
            | "wait"
            | "expect"
            | "wait for"
            | "wait gone"
            | "numbers"
            | "hide numbers"
            | "zoom"
    )
}

/// An unfamiliar role or a missing state is never evidence that a condition holds.
pub fn matches_state(role: &str, expected: &str, actual: Option<bool>) -> bool {
    match (role, expected, actual) {
        ("tab" | "radio", "Selected", Some(true))
        | ("tab" | "radio", "Unselected", Some(false))
        | ("checkbox" | "switch", "Checked", Some(true))
        | ("checkbox" | "switch", "Unchecked", Some(false))
        | ("menuitem", "Expanded", Some(true))
        | ("menuitem", "Collapsed", Some(false)) => true,
        _ => false,
    }
}

#[repr(u32)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Gone {
    Waiting,
    Seen,
    Gone,
    Ambiguous,
}

/// Call only for complete observations of the same verified window. No OS access here.
pub fn observe_gone(seen: bool, matches: u32) -> Gone {
    match (seen, matches) {
        (false, 0) => Gone::Waiting,
        (true, 0) => Gone::Gone,
        (_, 1) => Gone::Seen,
        _ => Gone::Ambiguous,
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm;

#[cfg(all(target_arch = "wasm32", not(test)))]
#[panic_handler]
fn panic(_: &core::panic::PanicInfo<'_>) -> ! {
    core::arch::wasm32::unreachable()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guide_only_accepts_the_complete_read_only_action_name() {
        for action in [
            "label",
            "box",
            "line",
            "wait",
            "expect",
            "wait for",
            "wait gone",
            "numbers",
            "hide numbers",
            "zoom",
        ] {
            assert!(guide_allows(action), "{action}");
        }
        for action in [
            "",
            "move",
            "click",
            "press",
            "type",
            "remember",
            "label\0click",
            "WAIT GONE",
        ] {
            assert!(!guide_allows(action), "{action}");
        }
    }

    #[test]
    fn native_role_and_state_both_have_to_match() {
        assert!(matches_state("checkbox", "Unchecked", Some(false)));
        assert!(matches_state("radio", "Selected", Some(true)));
        assert!(matches_state("menuitem", "Collapsed", Some(false)));
        assert!(!matches_state("checkbox", "Selected", Some(true)));
        assert!(!matches_state("switch", "Unchecked", None));
    }

    #[test]
    fn disappearance_is_a_transition_not_an_empty_snapshot() {
        assert_eq!(observe_gone(false, 0), Gone::Waiting);
        assert_eq!(observe_gone(false, 1), Gone::Seen);
        assert_eq!(observe_gone(true, 1), Gone::Seen);
        assert_eq!(observe_gone(true, 0), Gone::Gone);
        assert_eq!(observe_gone(true, 2), Gone::Ambiguous);
    }
}
