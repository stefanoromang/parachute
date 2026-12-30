//! Where the app is installed. Parachute never replaces itself with a downloaded update (UPD-2).

#[cfg(windows)]
#[path = "package/windows.rs"]
mod platform;

#[cfg(windows)]
pub use platform::*;
