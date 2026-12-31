//! Parachute rule AI-4: keys are encrypted by the system. If it can't do that, the key isn't saved.
use crate::AppConfig;
use anyhow::Result;

/// Where the keys are kept: one small text, encrypted by the operating system.
pub trait KeyStore {
    fn read(&self) -> Result<Option<String>>;
    fn write(&self, keys: &str) -> Result<()>;
    fn clear(&self) -> Result<()>;
}

/// For a computer with no key store Parachute can use. Nothing is saved, and the person is told.
pub struct NoStore;
impl KeyStore for NoStore {
    fn read(&self) -> Result<Option<String>> {
        Ok(None)
    }
    fn write(&self, _keys: &str) -> Result<()> {
        anyhow::bail!("this computer has no system key store that Parachute can use")
    }
    fn clear(&self) -> Result<()> {
        Ok(())
    }
}

/// Asks the system once per run and remembers the answer, so nine settings reads are one
/// question to the system, and saving a setting that isn't a key is none.
pub struct AskOnce<S> {
    system: S,
    /// `None` until the system was asked. Then what it holds, or why it couldn't be read.
    known: parking_lot::Mutex<Option<std::result::Result<Option<String>, String>>>,
}

impl<S: KeyStore> AskOnce<S> {
    pub const fn new(system: S) -> Self {
        Self { system, known: parking_lot::Mutex::new(None) }
    }

    fn set(&self, keys: Option<&str>) -> Result<()> {
        let mut known = self.known.lock();
        if matches!(&*known, Some(Ok(now)) if now.as_deref() == keys) {
            return Ok(());
        }
        match keys {
            Some(keys) => self.system.write(keys)?,
            None => self.system.clear()?,
        }
        *known = Some(Ok(keys.map(str::to_string)));
        Ok(())
    }
}

impl<S: KeyStore> KeyStore for AskOnce<S> {
    fn read(&self) -> Result<Option<String>> {
        self.known
            .lock()
            .get_or_insert_with(|| self.system.read().map_err(|e| format!("{e:#}")))
            .clone()
            .map_err(anyhow::Error::msg)
    }
    fn write(&self, keys: &str) -> Result<()> {
        self.set(Some(keys))
    }
    fn clear(&self) -> Result<()> {
        self.set(None)
    }
}

/// The key store of this computer.
pub fn system() -> &'static dyn KeyStore {
    #[cfg(target_os = "macos")]
    {
        static KEYCHAIN: AskOnce<mac::Keychain> =
            AskOnce::new(mac::Keychain { service: "ai.collectiviq.parachute.keys", account: "keys" });
        &KEYCHAIN
    }
    #[cfg(not(target_os = "macos"))]
    &NoStore
}

#[cfg(target_os = "macos")]
mod mac {
    use super::KeyStore;
    use anyhow::{Context, Result};
    use objc2_core_foundation::{CFBoolean, CFData, CFDictionary, CFRetained, CFString, CFType};
    use objc2_security::{
        errSecItemNotFound, errSecSuccess, kSecAttrAccount, kSecAttrService, kSecClass,
        kSecClassGenericPassword, kSecMatchLimit, kSecMatchLimitOne, kSecReturnData, kSecValueData,
        SecItemAdd, SecItemCopyMatching, SecItemDelete, SecItemUpdate,
    };

    /// One password item in the person's login keychain, which macOS encrypts.
    pub struct Keychain {
        pub service: &'static str,
        pub account: &'static str,
    }

    fn any<T: AsRef<CFType> + ?Sized>(value: &T) -> &CFType {
        value.as_ref()
    }

    fn check(status: i32, doing: &str) -> Result<()> {
        anyhow::ensure!(status == errSecSuccess, "the Keychain would not {doing} Parachute's keys (error {status})");
        Ok(())
    }

    impl Keychain {
        /// What names the item, plus `more`.
        fn item(&self, more: &[(&CFString, &CFType)]) -> CFRetained<CFDictionary<CFString, CFType>> {
            let (service, account) = (CFString::from_str(self.service), CFString::from_str(self.account));
            // SAFETY: constants exported by Security.framework, valid for the life of the program.
            let (class_key, class, service_key, account_key) =
                unsafe { (kSecClass, kSecClassGenericPassword, kSecAttrService, kSecAttrAccount) };
            let mut keys = vec![class_key, service_key, account_key];
            let mut values = vec![any(class), any(&*service), any(&*account)];
            for (key, value) in more {
                keys.push(key);
                values.push(value);
            }
            CFDictionary::from_slices(&keys, &values)
        }
    }

    impl KeyStore for Keychain {
        fn read(&self) -> Result<Option<String>> {
            // SAFETY: as in `item`.
            let (return_data, limit, one) = unsafe { (kSecReturnData, kSecMatchLimit, kSecMatchLimitOne) };
            let query = self.item(&[(return_data, any(CFBoolean::new(true))), (limit, any(one))]);
            let mut found: *const CFType = std::ptr::null();
            // SAFETY: the query holds CFString keys and CF values, and `found` is a valid place to write.
            let status = unsafe { SecItemCopyMatching(query.as_opaque(), &mut found) };
            if status == errSecItemNotFound {
                return Ok(None);
            }
            check(status, "give back")?;
            let found = std::ptr::NonNull::new(found.cast_mut()).context("the Keychain gave back nothing")?;
            // SAFETY: on success the function hands over one object that the caller owns.
            let found = unsafe { CFRetained::from_raw(found) };
            let data = found.downcast_ref::<CFData>().context("the Keychain gave back something that is not data")?;
            Ok(Some(String::from_utf8(data.to_vec())?))
        }

        fn write(&self, keys: &str) -> Result<()> {
            let data = CFData::from_bytes(keys.as_bytes());
            // SAFETY: as in `item`.
            let value_key = unsafe { kSecValueData };
            let change = CFDictionary::from_slices(&[value_key], &[any(&*data)]);
            // SAFETY: both dictionaries hold CFString keys and CF values.
            let status = unsafe { SecItemUpdate(self.item(&[]).as_opaque(), change.as_opaque()) };
            if status != errSecItemNotFound {
                return check(status, "replace");
            }
            // SAFETY: as above. No result is asked for.
            let status =
                unsafe { SecItemAdd(self.item(&[(value_key, any(&*data))]).as_opaque(), std::ptr::null_mut()) };
            check(status, "save")
        }

        fn clear(&self) -> Result<()> {
            // SAFETY: the dictionary holds CFString keys and CF values.
            let status = unsafe { SecItemDelete(self.item(&[]).as_opaque()) };
            if status == errSecItemNotFound {
                return Ok(());
            }
            check(status, "remove")
        }
    }
}

/// What the key store holds: each key under the name of its place, such as `default/openai`.
type Kept = std::collections::BTreeMap<String, String>;

/// Every place a key can sit, under a name that stays the same between runs.
fn slots(cfg: &mut AppConfig) -> Vec<(String, &mut String)> {
    std::iter::once(("default".to_string(), &mut cfg.byok))
        .chain(cfg.accounts.iter_mut().map(|a| (a.id.to_string(), &mut a.api)))
        .flat_map(|(owner, api)| {
            [
                (format!("{owner}/openai"), &mut api.openai_api_key),
                (format!("{owner}/anthropic"), &mut api.anthropic_api_key),
                (format!("{owner}/gemini"), &mut api.gemini_api_key),
                (format!("{owner}/freebuff"), &mut api.freebuff_api_key),
            ]
        })
        .collect()
}

fn read_kept(store: &dyn KeyStore) -> Result<Kept> {
    // Text that isn't Parachute's counts as no keys: there is nothing in it to keep.
    Ok(store.read()?.and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default())
}

impl AppConfig {
    /// The text of the settings file, which never holds a key, and whether the keys reached the
    /// key store. A failed key store leaves the keys saved nowhere (AI-4).
    pub fn to_disk(&self, store: &dyn KeyStore) -> Result<(String, Result<()>)> {
        let mut file = self.clone();
        let kept: Kept = slots(&mut file)
            .into_iter()
            .filter(|(_, key)| !key.is_empty())
            .map(|(slot, key)| (slot, std::mem::take(key)))
            .collect();
        let stored = (|| {
            if self.keys_unread {
                // The saved keys never reached memory, so anything written now would replace keys
                // Parachute could not see. Nothing is written, and a new key is refused aloud.
                anyhow::ensure!(
                    kept.is_empty(),
                    "Your key wasn't saved, so it works only until you quit Parachute. The keys already saved on this computer couldn't be read when Parachute started. Restart Parachute and allow it to read them."
                );
                return Ok(());
            }
            if kept.is_empty() {
                return store.clear();
            }
            store
                .write(&serde_json::to_string(&kept)?)
                .map_err(|e| e.context("Your key wasn't saved, so it works only until you quit Parachute"))
        })();
        Ok((serde_json::to_string_pretty(&file)?, stored))
    }

    /// Fills in the keys after the settings file was read. A key still in an old plain settings
    /// file stays in memory and moves to the key store with the next save.
    pub fn take_keys_from(&mut self, store: &dyn KeyStore) -> Result<()> {
        let mut saved = match read_kept(store) {
            Ok(saved) => saved,
            Err(e) => {
                self.keys_unread = true;
                return Err(e.context("the system key store could not be read"));
            }
        };
        for (slot, key) in slots(self) {
            if let Some(found) = saved.remove(&slot) {
                *key = found;
            }
        }
        Ok(())
    }

    /// Saves the settings to `path` and the keys to `store`. The settings are saved even when the
    /// keys can't be, and the error says so.
    pub fn save_to(&self, path: &std::path::Path, store: &dyn KeyStore) -> Result<()> {
        let (body, stored) = self.to_disk(store)?;
        Self::write_file(path, &body)?;
        stored
    }

    pub fn load_from(path: &std::path::Path, store: &dyn KeyStore) -> Self {
        let mut cfg = Self::read_file(path);
        // A key written in the file itself (by the original app, or by hand).
        let in_file = slots(&mut cfg).iter().any(|(_, key)| !key.is_empty());
        if let Err(e) = cfg.take_keys_from(store) {
            tracing::warn!("{e:#}");
        }
        // AI-4: the settings file never holds a key. One found there moves to the key store now,
        // and the file is rewritten without it, not at some later save. The file is written only
        // after the key store took the keys, so a refusal leaves the file, and the key, as they were.
        if in_file && !cfg.keys_unread {
            match cfg.to_disk(store) {
                Ok((body, Ok(()))) => {
                    if let Err(e) = Self::write_file(path, &body) {
                        tracing::warn!("a key is still in the settings file: {e:#}");
                    }
                }
                Ok((_, Err(e))) | Err(e) => tracing::warn!("a key is still in the settings file: {e:#}"),
            }
        }
        cfg
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ProviderKind;
    use std::sync::Mutex;

    /// A key store in memory. `broken` makes every write fail and `unreadable` every read, as a
    /// locked or missing store does.
    #[derive(Default)]
    struct Mem {
        kept: Mutex<Option<String>>,
        broken: bool,
        unreadable: std::sync::atomic::AtomicBool,
    }
    impl KeyStore for Mem {
        fn read(&self) -> Result<Option<String>> {
            anyhow::ensure!(!self.unreadable.load(std::sync::atomic::Ordering::SeqCst), "the key store is locked");
            Ok(self.kept.lock().unwrap().clone())
        }
        fn write(&self, keys: &str) -> Result<()> {
            anyhow::ensure!(!self.broken, "the key store is locked");
            *self.kept.lock().unwrap() = Some(keys.to_string());
            Ok(())
        }
        fn clear(&self) -> Result<()> {
            *self.kept.lock().unwrap() = None;
            Ok(())
        }
    }

    fn with_two_keys() -> AppConfig {
        let mut cfg = AppConfig::default();
        cfg.byok.openai_api_key = "ciq-secret-one".into();
        cfg.add_account(ProviderKind::GeminiByok, "Work", "some-model").unwrap();
        cfg.api_mut().gemini_api_key = "gem-secret-two".into();
        cfg
    }

    #[test]
    fn a_saved_settings_file_holds_no_key() {
        let store = Mem::default();
        let (file, stored) = with_two_keys().to_disk(&store).unwrap();
        stored.unwrap();
        assert!(!file.contains("ciq-secret-one") && !file.contains("gem-secret-two"), "a key is in the file");
        let kept = store.read().unwrap().unwrap();
        assert!(kept.contains("ciq-secret-one") && kept.contains("gem-secret-two"), "{kept}");
    }

    #[test]
    fn keys_come_back_from_the_key_store() {
        let store = Mem::default();
        let (file, _) = with_two_keys().to_disk(&store).unwrap();
        let mut back: AppConfig = serde_json::from_str(&file).unwrap();
        assert_eq!(back.byok.openai_api_key, "", "the file gave the key back, not the key store");
        back.take_keys_from(&store).unwrap();
        assert_eq!(back.byok.openai_api_key, "ciq-secret-one");
        assert_eq!(back.accounts[0].api.gemini_api_key, "gem-secret-two");
    }

    #[test]
    fn a_key_in_an_old_settings_file_moves_to_the_key_store() {
        let old_file = serde_json::to_string(&with_two_keys()).unwrap();
        assert!(old_file.contains("ciq-secret-one"), "the old file had the key in plain text");
        let store = Mem::default();
        let mut cfg: AppConfig = serde_json::from_str(&old_file).unwrap();
        cfg.take_keys_from(&store).unwrap();
        assert_eq!(cfg.byok.openai_api_key, "ciq-secret-one", "the key still works");
        let (file, stored) = cfg.to_disk(&store).unwrap();
        stored.unwrap();
        assert!(!file.contains("ciq-secret-one"));
        assert!(store.read().unwrap().unwrap().contains("ciq-secret-one"));
    }

    /// A settings file that already holds a key in plain text (written by the original app, or by
    /// hand) does not keep it past the first load: the key moves to the key store and the file is
    /// rewritten without it at once, not at some later save. If the key store refuses, the file is
    /// left exactly as it was, so the key is never lost.
    #[test]
    fn a_key_found_in_the_settings_file_leaves_it_on_the_first_load() {
        let dir = std::env::temp_dir().join(format!("parachute-key-move-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("config.json");
        let old_file = serde_json::to_string_pretty(&with_two_keys()).unwrap();
        assert!(old_file.contains("ciq-secret-one") && old_file.contains("gem-secret-two"), "the fixture holds no key");

        // The key store works: after one load the file holds no key and the store holds both.
        std::fs::write(&path, &old_file).unwrap();
        let store = Mem::default();
        let loaded = AppConfig::load_from(&path, &store);
        assert_eq!(loaded.byok.openai_api_key, "ciq-secret-one", "the key was lost on the way");
        let on_disk = std::fs::read_to_string(&path).unwrap();
        assert!(!on_disk.contains("ciq-secret-one") && !on_disk.contains("gem-secret-two"), "a key is still in the file after loading it");
        let kept = store.kept.lock().unwrap().clone().expect("the key store holds the keys");
        assert!(kept.contains("ciq-secret-one") && kept.contains("gem-secret-two"));

        // The key store refuses: the file is not touched, so the key still exists somewhere.
        std::fs::write(&path, &old_file).unwrap();
        let broken = Mem { broken: true, ..Mem::default() };
        let loaded = AppConfig::load_from(&path, &broken);
        assert_eq!(loaded.byok.openai_api_key, "ciq-secret-one");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), old_file, "the file was rewritten though the key could not be stored");

        // A file with no key in it is not rewritten at all.
        let (clean, _) = with_two_keys().to_disk(&Mem::default()).unwrap();
        std::fs::write(&path, &clean).unwrap();
        let before = std::fs::metadata(&path).unwrap().modified().unwrap();
        let _ = AppConfig::load_from(&path, &Mem::default());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), clean);
        assert_eq!(std::fs::metadata(&path).unwrap().modified().unwrap(), before, "a clean file was rewritten on load");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn when_the_key_store_fails_the_key_is_saved_nowhere() {
        let store = Mem { broken: true, ..Default::default() };
        let (file, stored) = with_two_keys().to_disk(&store).unwrap();
        assert!(stored.is_err(), "the person must be told");
        assert!(!file.contains("ciq-secret-one") && !file.contains("gem-secret-two"));
        assert_eq!(store.read().unwrap(), None);
    }

    #[test]
    fn a_key_store_that_could_not_be_read_is_not_emptied_by_the_next_save() {
        let store = Mem::default();
        let (file, _) = with_two_keys().to_disk(&store).unwrap();
        // The app starts while the store is locked: it has no keys in memory.
        store.unreadable.store(true, std::sync::atomic::Ordering::SeqCst);
        let mut started: AppConfig = serde_json::from_str(&file).unwrap();
        assert!(started.take_keys_from(&store).is_err());
        // The store unlocks, and the person changes an unrelated setting.
        store.unreadable.store(false, std::sync::atomic::Ordering::SeqCst);
        let (_, stored) = started.to_disk(&store).unwrap();
        stored.expect("saving a setting that is not a key is not an error");
        assert!(store.read().unwrap().unwrap().contains("ciq-secret-one"), "the saved keys were destroyed");
    }

    #[test]
    fn after_a_refused_read_a_new_key_is_not_written_over_the_saved_ones() {
        let store = Mem::default();
        let (file, _) = with_two_keys().to_disk(&store).unwrap();
        let before = store.read().unwrap();
        store.unreadable.store(true, std::sync::atomic::Ordering::SeqCst);
        let mut started: AppConfig = serde_json::from_str(&file).unwrap();
        assert!(started.take_keys_from(&store).is_err());
        // The system allows access again, and the person pastes a key for one account.
        store.unreadable.store(false, std::sync::atomic::Ordering::SeqCst);
        started.byok.openai_api_key = "ciq-new-key".into();
        let (file, stored) = started.to_disk(&store).unwrap();
        let said = format!("{:#}", stored.unwrap_err());
        assert!(said.contains("key wasn't saved") && said.contains("Restart"), "{said}");
        assert!(!file.contains("ciq-new-key"));
        assert_eq!(store.read().unwrap(), before, "the other account's key was written over");
    }

    #[test]
    fn text_in_the_key_store_that_parachute_cannot_read_counts_as_no_keys() {
        let store = Mem::default();
        store.write("not what Parachute wrote").unwrap();
        let mut started = AppConfig::default();
        started.take_keys_from(&store).unwrap();
        started.byok.openai_api_key = "ciq-new-key".into();
        let (file, stored) = started.to_disk(&store).unwrap();
        stored.unwrap();
        assert!(!file.contains("ciq-new-key"));
        assert!(store.read().unwrap().unwrap().contains("ciq-new-key"));
    }

    #[test]
    fn settings_saved_to_a_file_hold_no_key_and_load_with_their_keys() {
        let dir = std::env::temp_dir().join(format!("parachute-keys-{}", uuid::Uuid::new_v4()));
        let path = dir.join("config.json");
        let store = Mem::default();
        with_two_keys().save_to(&path, &store).unwrap();
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("ciq-secret-one") && !raw.contains("gem-secret-two"), "a key is in the file");
        let back = AppConfig::load_from(&path, &store);
        assert_eq!(back.byok.openai_api_key, "ciq-secret-one");
        assert_eq!(back.accounts[0].api.gemini_api_key, "gem-secret-two");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn without_a_key_store_settings_still_save_and_a_key_is_refused_aloud() {
        let dir = std::env::temp_dir().join(format!("parachute-keys-{}", uuid::Uuid::new_v4()));
        let path = dir.join("config.json");
        AppConfig::default().save_to(&path, &NoStore).unwrap();
        let error = with_two_keys().save_to(&path, &NoStore).unwrap_err();
        assert!(format!("{error:#}").contains("key wasn't saved"), "{error:#}");
        let raw = std::fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("ciq-secret-one"), "the key went to the file instead");
        assert_eq!(AppConfig::load_from(&path, &NoStore).byok.openai_api_key, "");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Counts what reaches the system, to prove the wrapper asks it as little as possible.
    #[derive(Default)]
    struct Counting {
        inner: Mem,
        reads: std::sync::atomic::AtomicUsize,
        writes: std::sync::atomic::AtomicUsize,
    }
    impl KeyStore for Counting {
        fn read(&self) -> Result<Option<String>> {
            self.reads.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.inner.read()
        }
        fn write(&self, keys: &str) -> Result<()> {
            self.writes.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.inner.write(keys)
        }
        fn clear(&self) -> Result<()> {
            self.writes.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.inner.clear()
        }
    }
    fn counts(store: &AskOnce<Counting>) -> (usize, usize) {
        use std::sync::atomic::Ordering::SeqCst;
        (store.system.reads.load(SeqCst), store.system.writes.load(SeqCst))
    }

    #[test]
    fn the_system_is_asked_for_the_keys_once_per_run() {
        let store = AskOnce::new(Counting::default());
        store.system.inner.write("saved").unwrap();
        for _ in 0..9 {
            assert_eq!(store.read().unwrap().as_deref(), Some("saved"));
        }
        assert_eq!(counts(&store), (1, 0));
    }

    #[test]
    fn saving_unchanged_keys_does_not_touch_the_system() {
        let store = AskOnce::new(Counting::default());
        store.write("one").unwrap();
        store.write("one").unwrap();
        store.clear().unwrap();
        store.clear().unwrap();
        assert_eq!(counts(&store), (0, 2), "one write and one clear");
        assert_eq!(store.read().unwrap(), None);
        store.write("two").unwrap();
        assert_eq!(store.read().unwrap().as_deref(), Some("two"));
        assert_eq!(counts(&store).0, 0, "what was just written is known without asking");
    }

    #[test]
    fn a_refused_read_is_not_asked_again() {
        let store = AskOnce::new(Counting::default());
        store.system.inner.unreadable.store(true, std::sync::atomic::Ordering::SeqCst);
        assert!(store.read().is_err());
        assert!(store.read().is_err());
        assert_eq!(counts(&store).0, 1, "a person who pressed Deny is not asked nine times");
        // A key entered afterwards still saves, and is then known.
        store.write("new").unwrap();
        assert_eq!(store.read().unwrap().as_deref(), Some("new"));
    }

    #[test]
    fn removing_every_key_empties_the_key_store() {
        let store = Mem::default();
        with_two_keys().to_disk(&store).unwrap().1.unwrap();
        assert!(store.read().unwrap().is_some(), "nothing was stored to begin with");
        let (_, stored) = AppConfig::default().to_disk(&store).unwrap();
        stored.unwrap();
        assert_eq!(store.read().unwrap(), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "Writes to the default keychain. Run it only where that is a throwaway one"]
    fn the_mac_keychain_keeps_reads_replaces_and_removes_the_keys() {
        let store = super::mac::Keychain { service: "ai.collectiviq.parachute.test", account: "keys" };
        store.clear().unwrap();
        assert_eq!(store.read().unwrap(), None, "nothing saved yet is not an error");
        store.write("first").unwrap();
        assert_eq!(store.read().unwrap().as_deref(), Some("first"));
        store.write("second").unwrap();
        assert_eq!(store.read().unwrap().as_deref(), Some("second"), "a second save replaces the first");
        store.clear().unwrap();
        store.clear().unwrap();
        assert_eq!(store.read().unwrap(), None);
    }
}
