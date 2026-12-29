// Exact phrases adapted from AliSharjeell/BUADive@0a22885a0c888431c1d8df4a6773a0abadc1bd56,
// crates/buadive-core/src/{french,romanian,russian,arabic}.rs (PHRASES, SCROLL_VERBS,
// SCROLL, OPEN_VERBS, TARGETS and command tests). MIT, Copyright (c) 2026 Ali Sharjeel.
// Input is already normalized. Match the whole string, never a verb or app name alone.
pub fn shortcut(lang: u32, text: &str) -> u32 {
    let (language, action) = match text {
        "remonte la page" | "scrolle vers le haut" | "fais défiler la page vers le haut" => (1, 1),
        "descends la page" | "scrolle vers le bas" | "fais défiler la page vers le bas" => (1, 2),
        "ouvre la calculette"
        | "lance la calculatrice"
        | "ouvre la calculatrice, s'il te plaît" => (1, 3),
        "lance le navigateur" | "ouvre le navigateur web" | "ouvre le navigateur internet" => {
            (1, 4)
        }
        "dă scroll în sus" | "da scroll in sus" | "derulează pagina în sus" => (2, 1),
        "dă scroll în jos" | "da scroll in jos" | "derulează pagina în jos" => (2, 2),
        "deschide aplicația calculator" | "lansează aplicația calculator" => (2, 3),
        "lansează browserul" | "pornește browserul" => (2, 4),
        "пролистай вверх" | "прокрути ещё вверх" | "прокрути еще вверх" => {
            (3, 1)
        }
        "пролистай вниз" | "прокрути ещё вниз" | "прокрути еще вниз" => {
            (3, 2)
        }
        "запусти калькулятор" | "откройте калькулятор" | "открой, пожалуйста, калькулятор" => {
            (3, 3)
        }
        "запусти браузер" | "откройте браузер" => (3, 4),
        "مرر الصفحة لأعلى" | "مرر لفوق" => (4, 1),
        "مرر الصفحة لأسفل" | "مرر لتحت" => (4, 2),
        "افتح لي الآلة الحاسبة" | "افتح الحاسبة لو سمحت" => {
            (4, 3)
        }
        "افتح لي المتصفح" | "شغل المتصفح" => (4, 4),
        _ => return 0,
    };
    if lang == 0 || lang == language {
        action
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::shortcut;

    #[test]
    fn complete_upstream_spellings_match_only_for_their_language_or_auto() {
        for (lang, text, action) in [
            (1, "ouvre la calculatrice, s'il te plaît", 3),
            (2, "dă scroll în jos", 2),
            (3, "прокрути ещё вниз", 2),
            (4, "مرر الصفحة لأسفل", 2),
        ] {
            for selected in [0, 1, 2, 3, 4, 5, u32::MAX] {
                let expected = if selected == 0 || selected == lang {
                    action
                } else {
                    0
                };
                assert_eq!(shortcut(selected, text), expected, "{selected}: {text}");
            }
            assert_eq!(shortcut(0, &format!("{text}\0more")), 0);
        }
        assert_eq!(shortcut(0, &"مرر لتحت".repeat(1024)), 0);
    }
}
