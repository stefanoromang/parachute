//! Allow compositor bindings when the desktop reserves global shortcuts.
use super::{Input, send};
use anyhow::{Context, Result, ensure};
use std::os::unix::{fs::PermissionsExt, net::UnixDatagram};
use std::path::PathBuf;

fn socket_path() -> Result<PathBuf> {
    let dir =
        PathBuf::from(std::env::var_os("XDG_RUNTIME_DIR").context("Missing XDG_RUNTIME_DIR")?);
    ensure!(
        dir.is_absolute() && dir.metadata()?.permissions().mode() & 0o077 == 0,
        "Expected a private XDG_RUNTIME_DIR"
    );
    Ok(dir.join("parachute.sock"))
}

pub fn control(action: &str) -> Result<()> {
    UnixDatagram::unbound()?
        .send_to(action.as_bytes(), socket_path()?)
        .context("Start the Parachute companion first")?;
    Ok(())
}

pub(super) fn listen() -> Result<()> {
    let path = socket_path()?;
    if let Err(e) = std::fs::remove_file(&path) {
        if e.kind() != std::io::ErrorKind::NotFound {
            return Err(e.into());
        }
    }
    let socket = UnixDatagram::bind(path)?;
    std::thread::Builder::new()
        .name("parachute-controls".into())
        .spawn(move || {
            let mut buf = [0; 32];
            while let Ok(n) = socket.recv(&mut buf) {
                match &buf[..n] {
                    b"toggle-mic" => send(Input::Toggle),
                    b"lens" => send(Input::Lens),
                    b"stop" => send(Input::Stop),
                    _ => {}
                }
            }
        })?;
    Ok(())
}
