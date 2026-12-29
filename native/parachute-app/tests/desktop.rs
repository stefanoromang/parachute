use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicUsize, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

struct Package {
    root: PathBuf,
    cli: PathBuf,
    host: PathBuf,
    archive: PathBuf,
}

impl Package {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let serial = NEXT.fetch_add(1, Ordering::Relaxed);
        let root = env::temp_dir().join(format!(
            "parachute fixture {}-{id}-{serial}",
            std::process::id()
        ));
        fs::create_dir(&root).unwrap();
        let (resources, host, cli_name) = match env::consts::OS {
            "macos" => (
                "Example folder.app/Contents/Resources",
                "Example folder.app/Contents/MacOS/Parachute",
                "parachute",
            ),
            "windows" => ("resources", "Parachute.exe", "parachute.exe"),
            "linux" => ("resources", "parachute", "parachute"),
            _ => unreachable!("unsupported desktop platform"),
        };
        let host = root.join(host);
        let cli = root.join(resources).join("rust").join(cli_name);
        let archive = root.join(resources).join("app.asar");
        fs::create_dir_all(host.parent().unwrap()).unwrap();
        fs::create_dir_all(cli.parent().unwrap()).unwrap();
        fs::copy(env!("CARGO_BIN_EXE_parachute"), &cli).unwrap();
        fs::write(&archive, b"synthetic package marker").unwrap();
        Self {
            root,
            cli,
            host,
            archive,
        }
    }

    fn run(&self, exe: &Path, args: &[&str]) -> std::process::Output {
        let mut cmd = Command::new(exe);
        #[cfg(windows)]
        let system = env::var_os("SystemRoot").expect("Windows system directory");
        cmd.args(args)
            .env_clear()
            .current_dir(&self.root)
            .env("PATH", &self.root)
            .env("PARACHUTE_FIXTURE_MARKER", "never-forward");
        #[cfg(windows)]
        cmd.env("SystemRoot", system);
        cmd.output().unwrap()
    }
}

impl Drop for Package {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.root).unwrap();
    }
}

#[test]
fn unpackaged_or_incomplete_install_refuses_and_suggests_source_start() {
    let p = Package::new();
    for args in [["desktop"].as_slice(), &["desktop", "--settings"]] {
        for exe in [Path::new(env!("CARGO_BIN_EXE_parachute")), p.cli.as_path()] {
            let result = p.run(exe, args);
            assert_eq!(result.status.code(), Some(1));
            assert!(result.stdout.is_empty());
            assert!(
                String::from_utf8(result.stderr)
                    .unwrap()
                    .contains("npm start")
            );
        }
    }
    fs::remove_file(&p.archive).unwrap();
    fs::copy(&p.cli, &p.host).unwrap();
    let missing = p.run(&p.cli, &["desktop"]);
    assert_eq!(
        missing.status.code(),
        Some(1),
        "a name alone is not a package"
    );
    assert!(
        String::from_utf8(missing.stderr)
            .unwrap()
            .contains("npm start")
    );
}

#[test]
fn unsupported_desktop_arguments_never_reach_the_host() {
    let p = Package::new();
    for args in [
        &["desktop", "--stop"][..],
        &["desktop", "fixture-marker"],
        &["desktop", "--settings", "fixture-marker"],
        &["desktop", "--settings=fixture-marker"],
        &["desktop", "--", "fixture-marker"],
    ] {
        let result = p.run(&p.cli, args);
        assert_eq!(result.status.code(), Some(2));
        assert!(result.stdout.is_empty());
        assert!(
            !String::from_utf8(result.stderr)
                .unwrap()
                .contains("fixture-marker")
        );
    }
}

#[cfg(windows)]
#[test]
fn packaged_windows_entry_starts_the_fixed_gui_substitute() {
    let p = Package::new();
    // The stub is our native CLI, not Electron. Its no-argument path only runs practice;
    // it rejects --settings as a top-level command without opening any app.
    fs::copy(&p.cli, &p.host).unwrap();
    for args in [["desktop"].as_slice(), &["desktop", "--settings"]] {
        assert!(p.run(&p.cli, args).status.success());
    }
    // A spawned Windows image can be locked briefly before its fixture process exits.
    let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
    while fs::remove_file(&p.host).is_err() {
        assert!(std::time::Instant::now() < until);
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
}

#[cfg(unix)]
#[test]
fn only_the_fixed_packaged_sibling_gets_the_exact_request() {
    use std::os::unix::fs::PermissionsExt;
    let p = Package::new();
    // A harmless test-only stand-in. No package on the machine is opened.
    fs::write(&p.host, b"#!/bin/sh\nset -eu\n[ -z \"${PARACHUTE_FIXTURE_MARKER+x}\" ]\n[ \"$PATH\" = /usr/bin:/bin:/usr/sbin:/sbin ]\n[ \"$PWD\" = \"${0%/*}\" ]\ncase $# in 0) : > \"$0.start\";; 1) [ \"$1\" = --settings ] && : > \"$0.settings\";; esac\n").unwrap();
    fs::set_permissions(&p.host, fs::Permissions::from_mode(0o700)).unwrap();
    let start = p.host.with_extension("start");
    let settings = p.host.with_extension("settings");
    let practice = p.run(&p.cli, &[]);
    assert!(practice.status.success());
    assert!(
        String::from_utf8(practice.stdout)
            .unwrap()
            .contains("sample data only")
    );
    assert!(!start.exists() && !settings.exists());
    for (args, marker) in [
        (&["desktop"][..], start),
        (&["desktop", "--settings"][..], settings),
    ] {
        let result = p.run(&p.cli, args);
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let until = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !marker.exists() && std::time::Instant::now() < until {
            std::thread::sleep(std::time::Duration::from_millis(5));
        }
        assert!(
            marker.exists(),
            "fixture did not receive exact argv and environment"
        );
    }
}

#[cfg(unix)]
#[test]
fn linked_host_or_archive_is_not_a_packaged_sibling() {
    use std::os::unix::fs::symlink;
    let p = Package::new();
    symlink(&p.cli, &p.host).unwrap();
    assert_eq!(p.run(&p.cli, &["desktop"]).status.code(), Some(1));
    fs::remove_file(&p.host).unwrap();
    fs::copy(&p.cli, &p.host).unwrap();
    fs::remove_file(&p.archive).unwrap();
    symlink(&p.cli, &p.archive).unwrap();
    assert_eq!(
        p.run(&p.cli, &["desktop", "--settings"]).status.code(),
        Some(1)
    );
}
