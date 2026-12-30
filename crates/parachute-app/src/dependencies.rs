//! Only install the provider chosen by the user. Leave sign-in to the vendor CLI.
#[cfg(unix)]
use std::{collections::HashMap, path::Path};
use anyhow::{Context, Result, ensure};
use parachute_core::ProviderKind;
use parachute_cursor::AppCatalog;
use parachute_providers::{
    discovery::{account_env, command_for_provider, login_command_for_provider, signed_in},
    CliVersion, check_version, resolve_executable,
};

#[cfg(windows)]
pub const INSTALL_NOTE: &str = "Windows Package Manager will install the CLI and dependencies.";
#[cfg(target_os = "macos")]
pub const INSTALL_NOTE: &str = "Homebrew will install the CLI.";

#[cfg(target_os = "macos")]
pub fn package(kind: &ProviderKind) -> Option<&'static str> {
    use ProviderKind::*;
    Some(match kind {
        Codex => "--cask codex",
        Antigravity => "--cask antigravity-cli",
        Claude => "--cask claude-code",
        OpenCode => "--formula opencode",
        _ => return None,
    })
}

#[cfg(windows)]
pub fn package(kind: &ProviderKind) -> Option<&'static str> {
    parachute_providers::discovery::winget_package(command_for_provider(kind))
}

fn guide(kind: &ProviderKind) -> Option<&'static str> {
    use ProviderKind::*;
    Some(match kind {
        #[cfg(target_os = "linux")]
        Antigravity => "https://antigravity.google/download",
        Cursor => "https://cursor.com/docs/cli/installation",
        Kiro => "https://kiro.dev/docs/cli/",
        Grok => "https://docs.x.ai/",
        Pi => "https://pi.dev/",
        _ => return None,
    })
}

#[cfg(windows)]
/// `winget install` reports an up-to-date package as an error.
fn already_installed(code: Option<i32>) -> bool {
    const UPDATE_NOT_APPLICABLE: i32 = 0x8A15_002B_u32 as i32;
    const PACKAGE_ALREADY_INSTALLED: i32 = 0x8A15_0061_u32 as i32;
    matches!(code, Some(UPDATE_NOT_APPLICABLE | PACKAGE_ALREADY_INSTALLED))
}

#[cfg(target_os = "macos")]
const BREW_INSTALL_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5 * 60);

#[cfg(target_os = "macos")]
fn brew_install_command(brew: &Path, package: &str) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(brew);
    cmd.arg("install")
        .args(package.split(' '))
        .env("NONINTERACTIVE", "1")
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .env("HOMEBREW_NO_INSTALL_CLEANUP", "1")
        .env("HOMEBREW_NO_ENV_HINTS", "1")
        .stdin(std::process::Stdio::null())
        .kill_on_drop(true);
    cmd
}

#[cfg(target_os = "macos")]
async fn install_package(package: &str) -> Result<()> {
    let Some(brew) = resolve_executable("brew") else {
        AppCatalog::open_url("https://brew.sh")?;
        anyhow::bail!("Install Homebrew, then retry.");
    };
    let mut child = brew_install_command(&brew, package)
        .spawn()
        .context("Homebrew could not start")?;
    let status = tokio::time::timeout(BREW_INSTALL_TIMEOUT, child.wait())
        .await
        .map_err(|_| {
            anyhow::anyhow!(
                "Homebrew install timed out. Run `brew install {package}` in Terminal."
            )
        })??;
    ensure!(status.success(), "Homebrew could not install it. Run `brew install {package}` in Terminal.");
    Ok(())
}

#[cfg(unix)]
pub async fn speech_runtime() -> Result<()> {
    Ok(())
}

#[cfg(windows)]
async fn install_package(id: &str) -> Result<()> {
    let Some(path) = resolve_executable("winget") else {
        AppCatalog::open_url("https://apps.microsoft.com/detail/9nblggh4nns1")?;
        anyhow::bail!("Get App Installer from Microsoft, then retry.");
    };
    let status = tokio::process::Command::new(path)
        .args([
            "install",
            "--exact",
            "--id",
            id,
            "--source",
            "winget",
            "--silent",
            "--disable-interactivity",
            "--accept-source-agreements",
            "--accept-package-agreements",
        ])
        .creation_flags(0x08000000)
        .status()
        .await
        .context("Windows Package Manager could not start")?;
    ensure!(
        status.success() || already_installed(status.code()),
        "WinGet could not install {id} ({status}). Check App Installer and retry."
    );
    Ok(())
}

#[cfg(windows)]
pub async fn speech_runtime() -> Result<()> {
    let system = std::path::PathBuf::from(
        std::env::var_os("SystemRoot").context("Missing Windows directory")?,
    )
    .join("System32");
    let missing = || [
        "vcruntime140.dll",
        "vcruntime140_1.dll",
        "msvcp140.dll",
        "msvcp140_1.dll",
    ]
    .iter()
    .any(|name| !system.join(name).is_file());
    if missing() {
        install_package("Microsoft.VCRedist.2015+.x64").await?;
        ensure!(!missing(), "Visual C++ Runtime files are missing. Repair it in Windows Settings, then retry.");
    }
    Ok(())
}

/// Ensures `llama-server` (`ggml.llamacpp` / Homebrew `llama.cpp`) is installed for local Dive Vision models.
pub async fn ensure_llama_server() -> Result<()> {
    if parachute_providers::discover_dive_vision().server_exe.is_some()
        || parachute_providers::discover_local_reflex().server_exe.is_some()
    {
        return Ok(());
    }
    #[cfg(windows)]
    {
        install_package("ggml.llamacpp").await?;
    }
    #[cfg(target_os = "macos")]
    {
        install_package("--formula llama.cpp").await?;
    }
    #[cfg(target_os = "linux")]
    {
        anyhow::bail!("Install llama.cpp (`llama-server`) with your system package manager, then retry.");
    }
    ensure!(
        parachute_providers::discover_dive_vision().server_exe.is_some()
            || resolve_executable("llama-server").is_some(),
        "llama.cpp installed. Restart Parachute to finish loading it."
    );
    Ok(())
}

pub async fn setup(kind: &ProviderKind, installed: bool, id: Option<parachute_core::Uuid>, logout: bool) -> Result<String> {
    ensure!(installed || !logout, "Provider not installed.");
    let command = command_for_provider(kind);
    if !installed {
        if let Some(id) = package(kind) {
            install_package(id).await?;
            ensure!(
                resolve_executable(command).is_some(),
                "Installed. Restart Parachute to find it."
            );
            return Ok(format!(
                "{} installed. Choose Sign in to connect your account.",
                kind.short_name()
            ));
        }
        AppCatalog::open_url(guide(kind).context("Use an API key in Controls")?)?;
        return Ok("Follow the provider instructions, then refresh models.".into());
    }
    let path = resolve_executable(command)
        .context("Provider missing. Refresh models and install it again.")?;
    // Check first: an old CLI may treat `login` as a prompt.
    if let CliVersion::Outdated(old) = check_version(kind, &path).await {
        anyhow::bail!(old.message(kind.short_name()));
    }
    if !logout && signed_in(kind, &path, id).await == Some(true) {
        return Ok(format!("{} is signed in.", kind.short_name()));
    }
    let args = auth_args(kind, logout)?;
    // The vendor owns the interactive OAuth browser/device flow. Never put
    // tokens in the UI, command line, trace, or the parent process environment.
    let mut window = tokio::spawn(account_window(path.clone(), args, account_env(kind, id)?));
    // OAuth may have completed while the CLI is still waiting for its terminal to close.
    let exit = loop {
        tokio::select! {
            exit = &mut window => break exit??,
            _ = tokio::time::sleep(std::time::Duration::from_secs(2)), if *kind == ProviderKind::Antigravity => {
                if signed_in(kind, &path, id).await == Some(!logout) {
                    return Ok(if logout {"Signed out."} else {"Signed in."}.into());
                }
            }
        }
    };
    let confirmed = signed_in(kind, &path, id).await;
    ensure!(confirmed.map_or(exit == Some(0), |yes| yes != logout), unfinished(kind, logout, exit));
    let label = match (logout, confirmed) {
        (_, None) => "account window closed. Check your provider to confirm.",
        (true, _) => "signed out.",
        _ => "signed in.",
    };
    Ok(format!("{} {label}", kind.short_name()))
}

/// The vendor's own error is only visible in its window, so say what failed and where to look.
fn unfinished(kind: &ProviderKind, logout: bool, exit: Option<i32>) -> String {
    let (name, action) = (kind.short_name(), if logout { "sign-out" } else { "sign-in" });
    match exit {
        Some(code) if code != 0 => {
            let look = if cfg!(target_os = "macos") { " The Terminal window shows why." } else { "" };
            format!("{name} {action} failed (exit code {code}).{look} Fix that, then try again.")
        }
        Some(_) => format!("The {name} window closed, but the {action} did not go through. Try again."),
        None => format!("{name} {action} timed out. Try again."),
    }
}

/// Runs the vendor's command in its own console and returns its exit code.
#[cfg(windows)]
async fn account_window(
    path: std::path::PathBuf, args: Vec<&'static str>, env: std::collections::HashMap<String, String>,
) -> Result<Option<i32>> {
    let mut cmd = parachute_providers::discovery::spawn_cli_command(&path, &args);
    cmd.current_dir(std::env::temp_dir()).env_clear().envs(env)
        .creation_flags(0x00000010); // CREATE_NEW_CONSOLE
    let mut child = cmd.spawn().context("Could not open the provider window")?;
    Ok(child.wait().await?.code())
}

/// Runs the vendor's command in a terminal and returns its exit code, or `None` after 15 minutes.
#[cfg(unix)]
async fn account_window(
    path: std::path::PathBuf, args: Vec<&'static str>, env: HashMap<String, String>,
) -> Result<Option<i32>> {
    use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
    let dir = std::env::temp_dir().join(format!("parachute-account-{}", parachute_core::Uuid::new_v4()));
    std::fs::DirBuilder::new().mode(0o700).create(&dir)?;
    let (script, status) = (dir.join("Parachute account.command"), dir.join("status"));
    std::fs::write(&script, account_script(&path, &args, &env, &status))?;
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o700))?;
    #[cfg(target_os = "linux")]
    let opened = {
        let terminal = [
            "xdg-terminal-exec",
            "x-terminal-emulator",
            "konsole",
            "kgx",
            "gnome-terminal",
            "kitty",
            "foot",
            "alacritty",
            "xterm",
        ]
        .into_iter()
        .find(|t| resolve_executable(t).is_some())
        .context("Install a terminal emulator")?;
        let mut cmd = tokio::process::Command::new(terminal);
        match terminal {
            "gnome-terminal" | "kgx" => {
                cmd.arg("--");
            }
            "kitty" | "foot" | "xdg-terminal-exec" => {}
            _ => {
                cmd.arg("-e");
            }
        }
        cmd.envs(&env).arg("sh").arg(&script).status().await?
    };
    #[cfg(target_os="macos")]
    let opened = tokio::process::Command::new("/usr/bin/open").args(["-a", "Terminal"]).arg(&script).status().await?;
    ensure!(opened.success(), "Could not open Terminal");
    let started = std::time::Instant::now();
    let code = loop {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        let code = std::fs::read_to_string(&status).unwrap_or_default();
        if code.ends_with('\n') || started.elapsed().as_secs() > 15 * 60 { break code; }
    };
    let _ = std::fs::remove_dir_all(dir);
    Ok(code.trim().parse().ok())
}

/// Starts from an empty environment like the other provider calls. Only values this app changed
/// are written out, so inherited secrets never reach the file.
#[cfg(unix)]
fn account_script(path: &Path, args: &[&str], env: &HashMap<String, String>, status: &Path) -> String {
    let quote = |s: &str| format!("'{}'", s.replace('\'', r"'\''"));
    let mut changed: Vec<_> = env.iter()
        .filter(|(k, v)| std::env::var(k).ok().as_ref() != Some(v) || *k == "PATH"
            || cfg!(target_os = "linux") && matches!(k.as_str(), "DISPLAY" | "WAYLAND_DISPLAY"
                | "XDG_RUNTIME_DIR" | "DBUS_SESSION_BUS_ADDRESS" | "XDG_CONFIG_HOME"
                | "XDG_DATA_HOME" | "XDG_CACHE_HOME" | "XAUTHORITY"))
        .map(|(k, v)| quote(&format!("{k}={v}")))
        .collect();
    changed.sort();
    let command: Vec<_> = std::iter::once(path.to_string_lossy().into_owned())
        .chain(args.iter().map(|a| a.to_string())).map(|a| quote(&a)).collect();
    format!(
        "#!/bin/sh\nSTATUS={}\ntrap 'echo $? > \"$STATUS\"' EXIT\ntrap 'exit 1' HUP INT TERM\ncd \"$HOME\"\n\
         env -i HOME=\"$HOME\" USER=\"$USER\" LOGNAME=\"$LOGNAME\" SHELL=\"$SHELL\" TERM=\"$TERM\" \
         TMPDIR=\"$TMPDIR\" LANG=\"${{LANG:-en_US.UTF-8}}\" {} {}\n",
        quote(&status.to_string_lossy()), changed.join(" "), command.join(" "),
    )
}

#[cfg(target_os = "macos")]
#[test]
fn brew_install_disables_auto_update() {
    let cmd = brew_install_command(Path::new("/opt/homebrew/bin/brew"), "--cask antigravity-cli");
    let std_cmd = cmd.as_std();
    let args: Vec<_> = std_cmd.get_args().map(|a| a.to_string_lossy()).collect();
    assert_eq!(args, ["install", "--cask", "antigravity-cli"]);
    let envs: HashMap<_, _> = std_cmd
        .get_envs()
        .filter_map(|(k, v)| Some((k.to_string_lossy(), v?.to_string_lossy())))
        .collect();
    assert_eq!(envs.get("NONINTERACTIVE").map(AsRef::as_ref), Some("1"));
    assert_eq!(envs.get("HOMEBREW_NO_AUTO_UPDATE").map(AsRef::as_ref), Some("1"));
    assert_eq!(envs.get("HOMEBREW_NO_INSTALL_CLEANUP").map(AsRef::as_ref), Some("1"));
    assert_eq!(envs.get("HOMEBREW_NO_ENV_HINTS").map(AsRef::as_ref), Some("1"));
}

#[cfg(target_os = "macos")]
#[test]
fn account_script_passes_arguments_and_reports_the_exit_code() {
    let dir = std::env::temp_dir().join(format!("parachute account's {}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (script, status) = (dir.join("run"), dir.join("status"));
    let env = HashMap::from([("CODEX_HOME".to_string(), "/tmp/it's here".to_string())]);
    for (test, code) in [("test \"$CODEX_HOME\" = \"/tmp/it's here\" && test -z \"$PARACHUTE_LEAK\"", "0\n"), ("exit 3", "3\n")] {
        std::fs::write(&script, account_script(Path::new("/bin/sh"), &["-c", test], &env, &status)).unwrap();
        std::process::Command::new("/bin/sh").arg(&script).env("PARACHUTE_LEAK", "1").status().unwrap();
        assert_eq!(std::fs::read_to_string(&status).unwrap(), code);
    }
    std::fs::remove_dir_all(dir).unwrap();
}

fn auth_args(kind: &ProviderKind, logout: bool) -> Result<Vec<&'static str>> {
    ensure!(!kind.is_byok(), "Use API settings for this provider.");
    // Pi uses interactive /login and /logout commands inside its terminal.
    if *kind == ProviderKind::Pi { return Ok(vec![]); }
    let mut args: Vec<_> = login_command_for_provider(kind).split_whitespace().skip(1).collect();
    ensure!(args.last() == Some(&"login"), "Unsupported authentication command.");
    if logout { *args.last_mut().unwrap() = "logout"; }
    Ok(args)
}

#[test]
fn auth_commands_use_the_vendor_entrypoint() {
    use ProviderKind::*;
    for kind in [Antigravity, Codex, Cursor, Grok, Kiro] {
        assert_eq!(auth_args(&kind, true).unwrap(), ["logout"]);
        assert_eq!(auth_args(&kind, false).unwrap(), ["login"]);
    }
    for kind in [Claude, OpenCode] {
        assert_eq!(auth_args(&kind, true).unwrap(), ["auth", "logout"]);
        assert_eq!(auth_args(&kind, false).unwrap(), ["auth", "login"]);
    }
    assert!(auth_args(&OpenAiByok, true).is_err());
}

#[cfg(target_os = "macos")]
#[test]
fn outdated_cli_is_never_asked_to_sign_in() {
    use std::os::unix::fs::PermissionsExt;
    const ROOT: &str = "PARACHUTE_OUTDATED_TEST";
    if std::env::var_os(ROOT).is_some() {
        let err = tokio::runtime::Runtime::new().unwrap()
            .block_on(setup(&ProviderKind::Codex, true, None, false)).unwrap_err().to_string();
        assert!(err.contains("0.1.2504161551 is too old") && err.contains("npm install -g"), "{err}");
        return;
    }
    // Use a new process so no other tests inherit the fixture PATH.
    let root = std::env::temp_dir().join(format!("parachute-outdated-{}", parachute_core::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let (cli, calls) = (root.join("codex"), root.join("calls"));
    std::fs::write(&cli, format!("#!/bin/sh\necho \"$*\" >> '{}'\necho 0.1.2504161551\n", calls.display())).unwrap();
    std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
    let status = std::process::Command::new(std::env::current_exe().unwrap())
        .args(["--exact", "dependencies::outdated_cli_is_never_asked_to_sign_in"])
        .env("PATH", format!("{}:/usr/bin:/bin", root.display())).env("HOME", &root).env(ROOT, "1")
        .status().unwrap();
    assert!(status.success());
    assert_eq!(std::fs::read_to_string(&calls).unwrap(), "--version\n");
    std::fs::remove_dir_all(root).unwrap();
}

#[test]
fn unfinished_sign_in_says_what_failed() {
    let failed = unfinished(&ProviderKind::Antigravity, false, Some(2));
    assert!(failed.starts_with("Antigravity sign-in failed (exit code 2)."), "{failed}");
    assert!(unfinished(&ProviderKind::Codex, true, Some(0)).contains("sign-out did not go through"));
    assert!(unfinished(&ProviderKind::Codex, false, None).contains("timed out"));
}

#[cfg(windows)]
#[test]
fn up_to_date_packages_are_not_install_failures() {
    assert!(already_installed(Some(0x8A15_002B_u32 as i32)));
    assert!(already_installed(Some(0x8A15_0061_u32 as i32)));
    assert!(!already_installed(Some(1)));
    assert!(!already_installed(None));
}

#[test]
fn every_subscription_has_an_install_path() {
    for kind in ProviderKind::all_byos() {
        assert!(package(kind).is_some() || guide(kind).is_some());
        assert_eq!(
            login_command_for_provider(kind).split_whitespace().next(),
            Some(command_for_provider(kind))
        );
    }
    #[cfg(windows)]
    assert_eq!(package(&ProviderKind::Codex), Some("OpenAI.Codex"));
}

#[cfg(target_os = "linux")]
pub const INSTALL_NOTE: &str =
    "npm will install the provider CLI in your configured global prefix.";
#[cfg(target_os = "linux")]
pub fn package(kind: &ProviderKind) -> Option<&'static str> {
    use ProviderKind::*;
    Some(match kind {
        Codex => "@openai/codex",
        Claude => "@anthropic-ai/claude-code",
        OpenCode => "opencode-ai",
        _ => return None,
    })
}
#[cfg(target_os = "linux")]
async fn install_package(package: &str) -> Result<()> {
    let npm =
        resolve_executable("npm").context("Install npm or install your provider CLI manually")?;
    let status = tokio::process::Command::new(npm)
        .args(["install", "--global", package])
        .status()
        .await?;
    ensure!(
        status.success(),
        "npm failed. Configure a writable global prefix or install your CLI manually."
    );
    Ok(())
}
