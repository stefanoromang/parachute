//! Open the ordinary, already-installed Parachute. Never search for an app.
use std::{
    env, fs,
    io::{self, Write},
    path::{Path, PathBuf},
    process::{Command, ExitCode, Stdio},
};

const MISSING: &str = "No usable Parachute desktop installation beside this launcher. Open the installed app directly. From the source checkout, use npm start.";

struct Package {
    host: PathBuf,
    archive: PathBuf,
}

fn layout(exe: &Path, os: &str) -> Option<Package> {
    let (resources, launcher, host) = match os {
        "macos" => ("Resources", "parachute", "MacOS/Parachute"),
        "windows" => ("resources", "parachute.exe", "Parachute.exe"),
        "linux" => ("resources", "parachute", "parachute"),
        _ => return None,
    };
    let rust = exe.parent()?;
    let resources_dir = rust.parent()?;
    let root = resources_dir.parent()?;
    if !exe.is_absolute()
        || exe.file_name()? != launcher
        || rust.file_name()? != "rust"
        || resources_dir.file_name()? != resources
    {
        return None;
    }
    if os == "macos" && (root.file_name()? != "Contents" || root.parent()?.extension()? != "app") {
        return None;
    }
    Some(Package {
        host: root.join(host),
        archive: resources_dir.join("app.asar"),
    })
}

#[cfg(test)]
mod tests {
    use super::layout;
    use std::path::Path;

    #[test]
    fn each_platform_maps_only_its_own_packaged_layout() {
        let root = if cfg!(windows) {
            Path::new(r"C:\Fixture")
        } else {
            Path::new("/fixture")
        };
        let layouts = [
            (
                "macos",
                "Test.app/Contents/Resources/rust/parachute",
                "Test.app/Contents/MacOS/Parachute",
                "Test.app/Contents/Resources/app.asar",
            ),
            (
                "windows",
                "resources/rust/parachute.exe",
                "Parachute.exe",
                "resources/app.asar",
            ),
            (
                "linux",
                "resources/rust/parachute",
                "parachute",
                "resources/app.asar",
            ),
        ];
        for (os, source, host, archive) in layouts {
            let plan = layout(&root.join(source), os).unwrap();
            assert_eq!(plan.host, root.join(host));
            assert_eq!(plan.archive, root.join(archive));
            assert!(layout(Path::new(source), os).is_none());
            for (other, other_source, _, _) in layouts {
                if other != os {
                    assert!(layout(&root.join(other_source), os).is_none());
                }
            }
        }
        assert!(
            layout(
                &root.join("NotABundle/Contents/Resources/rust/parachute"),
                "macos"
            )
            .is_none()
        );
        assert!(layout(&root.join("resources/other/parachute"), "linux").is_none());
        assert!(layout(&root.join("resources/rust/other.exe"), "windows").is_none());
    }
}

// Not authentication. The OS/installer must protect the package against modification.
// Reject linked files and intermediate path redirects within the canonical installation.
fn local_file(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|m| m.is_file())
        && path.canonicalize().is_ok_and(|canonical| canonical == path)
}

fn spawn_host(settings: bool) -> Result<(), &'static str> {
    let exe = env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|_| MISSING)?;
    let package = layout(&exe, env::consts::OS).ok_or(MISSING)?;
    if !local_file(&package.host) || !local_file(&package.archive) {
        return Err(MISSING);
    }
    let mut child = Command::new(&package.host);
    if settings {
        child.arg("--settings");
    }
    child
        .current_dir(package.host.parent().ok_or(MISSING)?)
        .env_clear()
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // Only identity/profile locations, locale and OS session endpoints. No caller
    // PATH, loader/runtime flags, AppImage launcher, provider settings or API keys.
    let mut keys = vec!["LANG", "LC_ALL", "LC_MESSAGES", "LC_CTYPE", "TZ"];
    #[cfg(unix)]
    {
        child.env("PATH", "/usr/bin:/bin:/usr/sbin:/sbin");
        keys.extend(["HOME", "TMPDIR", "USER"]);
    }
    #[cfg(target_os = "linux")]
    keys.extend([
        "DISPLAY",
        "WAYLAND_DISPLAY",
        "XAUTHORITY",
        "DBUS_SESSION_BUS_ADDRESS",
        "XDG_RUNTIME_DIR",
        "XDG_CONFIG_HOME",
        "XDG_DATA_HOME",
        "XDG_CACHE_HOME",
        "XDG_CURRENT_DESKTOP",
        "XDG_SESSION_TYPE",
        "HYPRLAND_INSTANCE_SIGNATURE",
        "NIRI_SOCKET",
        "SWAYSOCK",
        "GDK_SCALE",
        "GDK_DPI_SCALE",
    ]);
    #[cfg(target_os = "linux")]
    if env::var_os("PARACHUTE_WAYLAND_LOCAL").as_deref() == Some(std::ffi::OsStr::new("1")) {
        child.env("PARACHUTE_WAYLAND_LOCAL", "1"); // Never remove the explicit restricted-mode request.
    }
    #[cfg(windows)]
    {
        keys.extend([
            "SystemRoot",
            "USERPROFILE",
            "APPDATA",
            "LOCALAPPDATA",
            "TEMP",
            "TMP",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "ProgramW6432",
            "ProgramData",
        ]);
        let root = env::var_os("SystemRoot")
            .map(PathBuf::from)
            .filter(|p| p.is_absolute())
            .ok_or("Windows system directory unavailable; open the installed app directly.")?;
        child.env(
            "PATH",
            env::join_paths([
                root.join("System32"),
                root.join("System32/WindowsPowerShell/v1.0"),
                root.join("System32/Wbem"),
                root.clone(),
            ])
            .map_err(|_| "Invalid Windows system directory.")?,
        );
        child.env("WINDIR", &root);
    }
    for key in keys {
        if let Some(value) = env::var_os(key) {
            child.env(key, value);
        }
    }
    child.spawn().map(|_| ()).map_err(
        |_| "Could not start the packaged Parachute executable. Open the installed app directly.",
    )
}

pub fn open(settings: bool) -> ExitCode {
    match spawn_host(settings) {
        Ok(()) => {
            let message = if settings {
                "Settings requested from the Parachute desktop app."
            } else {
                "Parachute desktop launch requested."
            };
            // The process was started. A closed output pipe is not a reason to retry.
            let _ = writeln!(io::stdout().lock(), "{message}");
            ExitCode::SUCCESS
        }
        Err(message) => {
            let _ = writeln!(io::stderr().lock(), "{message}");
            ExitCode::FAILURE
        }
    }
}
