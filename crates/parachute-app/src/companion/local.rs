//! Parachute: "Keep it on this computer". Offers the models OpenCode's settings list on this
//! computer. A model replaces the connection only after it described a sample picture.
use super::*;
use parachute_core::local_models::LocalModel;

/// The name of the connection a local model is kept under, next to the person's other ones.
const LOCAL_ACCOUNT: &str = "On this computer";

/// The local models OpenCode's settings list right now. Reads files only; contacts nothing.
pub(super) fn discover() -> Vec<LocalModel> {
    let Some(home) = parachute_core::paths::home_dir() else { return Vec::new() };
    let xdg = std::env::var_os("XDG_CONFIG_HOME").map(std::path::PathBuf::from).filter(|p| p.is_absolute());
    parachute_core::local_models::local_models(&parachute_core::local_models::config_files(&home, xdg.as_deref()))
}

impl CompanionState {
    /// Asks the chosen local model about the sample picture. Nothing changes until it answers.
    pub(super) fn test_local_model(&mut self, index: usize) {
        let (Some(deps), Some(handle)) = (self.deps.clone(), self.app_handle.clone()) else { return };
        let Some(model) = self.local_models.get(index).cloned() else { return };
        if self.local_testing.is_some() {
            return;
        }
        self.local_testing = Some(index);
        self.local_note = None;
        // No key: a server on this computer needs none, and the saved key belongs elsewhere.
        let byok = parachute_core::config::ByokConfig { openai_base_url: model.address.clone(), ..Default::default() };
        deps.runtime.spawn(async move {
            let outcome = parachute_providers::byok::sees_sample_picture(&byok, &model.id).await.map_err(|e| format!("{e:#}"));
            handle.update(move |s, _| s.finish_local_test(index, outcome));
        });
    }

    /// Applies the result of the sample-picture test. Only a pass replaces the connection (AI-1).
    pub(super) fn finish_local_test(&mut self, index: usize, outcome: Result<bool, String>) {
        self.local_testing = None;
        let Some(model) = self.local_models.get(index).cloned() else { return };
        match outcome {
            Ok(true) => {
                // The local model gets a connection of its own, so the one in use before (its
                // address and its key) stays as it was and can be returned to without pasting.
                let kind = ProviderKind::OpenAiByok;
                let own = self.cfg_snapshot.accounts.iter().find(|a| a.kind == kind && a.name == LOCAL_ACCOUNT).map(|a| a.id);
                match own {
                    Some(id) => self.cfg_snapshot.select_account(kind, Some(id), &model.id),
                    None => {
                        if let Err(e) = self.cfg_snapshot.add_account(kind, LOCAL_ACCOUNT, &model.id) {
                            self.local_note = Some(format!("{} couldn’t be saved: {e}. Your connection is unchanged.", model.name));
                            return;
                        }
                    }
                }
                {
                    // AI-3: a key belongs to one address. This connection never carries one.
                    let api = self.cfg_snapshot.api_mut();
                    api.openai_base_url = model.address.clone();
                    api.openai_api_key.clear();
                }
                self.cfg_snapshot.model = model.id.clone();
                self.reload_account();
                self.reset_session();
                self.local_note = Some(format!("Now using {} on this computer.", model.name));
            }
            Ok(false) => {
                self.local_note = Some(format!(
                    "{} answered, but didn’t describe the sample picture. Your connection is unchanged.",
                    model.name
                ));
            }
            Err(why) => {
                self.local_note = Some(format!("{} couldn’t be tested: {why}. Your connection is unchanged.", model.name));
            }
        }
    }
}

pub(super) fn panel(s: &CompanionState, k: &Kit) -> El {
    let mut list = col().w_full().gap(10.);
    for (index, model) in s.local_models.iter().enumerate() {
        // Kept as one line of words for screen readers and tests; the address is drawn in mono.
        let about = format!(
            "{} · {} · {}",
            model.service,
            model.address,
            if model.sees { "takes pictures" } else { "pictures not listed" }
        );
        let testing = s.local_testing == Some(index);
        list = list.child(
            row().w_full().gap(12.).items_center()
                .child(col().grow(1.).shrink().min_w(0.).gap(2.)
                    .child(text(model.name.clone()).font(inter_style(13.5, 560.).lh(18.)).color(text_primary()).truncate())
                    .child(row().gap(6.).items_center().role("text").label(&about)
                        .child(field_label(&format!("{} ·", model.service)))
                        .child(text(model.address.clone()).font(mono_style(12.5).lh(17.)).color(text_muted()).truncate())
                        .child(field_label(&format!("· {}", if model.sees { "takes pictures" } else { "pictures not listed" })))))
                .child(Button::new(if testing { "Testing…" } else { "Use this model" })
                    .variant(ButtonVariant::Neutral)
                    .control_size(ControlSize::Small)
                    .disabled(s.local_testing.is_some())
                    .on_press(move |s: &mut CompanionState| s.test_local_model(index))
                    .build(k)
                    .key(format!("use-local-{index}"))),
        );
    }
    list = list.child(field_label(
        s.local_note.as_deref().unwrap_or("From your OpenCode settings. “Use this model” tests a sample picture, not your screen."),
    ));
    section_card("On this computer", list)
}
