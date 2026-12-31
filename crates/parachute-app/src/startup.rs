//! Per-user login startup registration (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run` on Windows).
//! Launches Parachute silently into the tray with the Dynamic Notch active (`parachute gui --background`).

use anyhow::Result;
#[cfg(windows)]
use anyhow::Context;
use std::path::Path;
#[cfg(windows)]
use windows::core::PCWSTR;
#[cfg(windows)]
use windows::Win32::System::Registry::{
    RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
};

#[cfg(windows)]
const RUN_SUBKEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(windows)]
const VALUE_NAME: &str = "Parachute";

#[cfg(windows)]
fn wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Formats the quoted Registry command line launching Parachute in background tray + notch mode.
#[allow(dead_code)]
pub fn startup_command(exe: &Path) -> String {
    format!("\"{}\" gui --background", exe.display())
}

/// Enables or disables starting Parachute automatically when the current user signs in.
#[cfg(target_os = "macos")]
pub fn set_launch_at_startup(_enabled: bool) -> Result<()> {
    Ok(())
}

#[cfg(target_os = "macos")]
#[allow(dead_code)]
pub fn is_launch_at_startup_enabled() -> bool {
    false
}

/// Enables or disables starting Parachute automatically when the current Windows user signs in.
#[cfg(windows)]
pub fn set_launch_at_startup(enabled: bool) -> Result<()> {
    let subkey = wide_null(RUN_SUBKEY);
    let name = wide_null(VALUE_NAME);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        )
    };
    if status.is_err() {
        anyhow::bail!("Could not open Windows startup registry key ({status:?})");
    }

    let result = if enabled {
        let exe = crate::package::installed_path()
            .ok()
            .filter(|p| p.is_file())
            .or_else(|| std::env::current_exe().ok())
            .context("Could not determine parachute.exe path for startup entry")?;
        let cmd = wide_null(&startup_command(&exe));
        let bytes = unsafe {
            std::slice::from_raw_parts(cmd.as_ptr() as *const u8, cmd.len() * 2)
        };
        let st = unsafe { RegSetValueExW(hkey, PCWSTR(name.as_ptr()), 0, REG_SZ, Some(bytes)) };
        if st.is_err() {
            Err(anyhow::anyhow!("Failed to register startup entry ({st:?})"))
        } else {
            Ok(())
        }
    } else {
        // Ignore ERROR_FILE_NOT_FOUND when disabling an already-absent startup value
        let _ = unsafe { RegDeleteValueW(hkey, PCWSTR(name.as_ptr())) };
        Ok(())
    };

    unsafe {
        let _ = RegCloseKey(hkey);
    }
    result
}

/// Returns `true` when `HKCU\...\Run\Parachute` is currently present.
#[cfg(windows)]
#[allow(dead_code)]
pub fn is_launch_at_startup_enabled() -> bool {
    let subkey = wide_null(RUN_SUBKEY);
    let name = wide_null(VALUE_NAME);
    let mut hkey = HKEY::default();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_QUERY_VALUE,
            &mut hkey,
        )
    };
    if status.is_err() {
        return false;
    }
    let mut len = 0u32;
    let present = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(name.as_ptr()),
            None,
            None,
            None,
            Some(&mut len),
        )
        .is_ok()
            && len > 0
    };
    unsafe {
        let _ = RegCloseKey(hkey);
    }
    present
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_quoted_background_startup_command() {
        let cmd = startup_command(Path::new(r"C:\Users\Ali\AppData\Local\Programs\Parachute\parachute.exe"));
        assert_eq!(
            cmd,
            r#""C:\Users\Ali\AppData\Local\Programs\Parachute\parachute.exe" gui --background"#
        );
    }
}

#[cfg(target_os = "linux")]
fn autostart() -> std::path::PathBuf {
    parachute_core::paths::config_root().join("autostart/parachute.desktop")
}

#[cfg(target_os = "linux")]
pub fn set_launch_at_startup(enabled: bool) -> Result<()> {
    let path = autostart();
    if enabled {
        let exe = std::env::current_exe()?;
        let exe = exe.to_string_lossy();
        anyhow::ensure!(
            !exe.contains(['\n', '\r', '"', '`', '$', '\\']),
            "Unsupported executable path"
        );
        std::fs::create_dir_all(path.parent().unwrap())?;
        std::fs::write(
            path,
            format!(
                "[Desktop Entry]\nType=Application\nName=Parachute\nExec=\"{}\" gui --background\n",
                exe.replace('%', "%%")
            ),
        )?;
    } else if path.is_file() {
        std::fs::remove_file(path)?;
    }
    Ok(())
}
#[cfg(target_os = "linux")]
pub fn is_launch_at_startup_enabled() -> bool {
    autostart().is_file()
}
