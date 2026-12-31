# Linux

Parachute runs as a regular user in a graphical session. The Rust companion embeds Python helpers that use the system GTK and AT-SPI libraries. Use the same user and D-Bus session as the apps you want to control. Running with sudo can put the agent on the wrong bus.

## Install

Build with Git, rustup, a C/C++ toolchain, pkg-config, ALSA development headers and the desktop libraries below. Cargo reads the Rust version in `rust-toolchain.toml`. Check that `python3 -I` finds the system PyGObject modules. An activated virtual environment can hide them.

Debian and Ubuntu

```sh
sudo apt install git build-essential pkg-config libasound2-dev libxkbcommon-dev libx11-dev \
  python3-gi python3-gi-cairo python3-dbus gir1.2-gtk-3.0 gir1.2-atspi-2.0 \
  at-spi2-core libxtst6 libgtk-3-bin xdg-utils wmctrl x11-utils
```

Fedora

```sh
sudo dnf install git gcc gcc-c++ pkgconf-pkg-config alsa-lib-devel libxkbcommon-devel \
  libX11-devel libXtst gtk3 at-spi2-core python3-gobject python3-cairo python3-dbus \
  xdg-utils wmctrl xprop
```

Arch and CachyOS

```sh
sudo pacman -S --needed git base-devel alsa-lib libxkbcommon libx11 libxtst gtk3 \
  at-spi2-core python-gobject python-cairo python-dbus xdg-utils wmctrl xorg-xprop
```

Other distributions can supply equivalent packages. For Wayland, add the components in the table below. Then run from the repository root.

```sh
python3 -I -c 'import gi,cairo,dbus; gi.require_version("Gtk","3.0"); from gi.repository import Gtk,Atspi'
cargo build --locked --release -p parachute-app
./scripts/install-linux.sh
~/.local/bin/parachute gui
```

The installer adds a per-user desktop entry and icon. A packaged binary can also be passed as the script's first argument. Only the executable installed at `~/.local/bin/parachute` participates in in-place updates. The Linux workflow produces build artifacts. Maintainers must attach the matching binary and any required signature to a GitHub release for the updater to find them. On older glibc systems build locally.

## Desktop integration

| Session | Capture and input | Navigation |
| --- | --- | --- |
| Hyprland | Install grim and gtk-layer-shell. Uses Wayland virtual pointer and keyboard protocols. | hyprctl provides window geometry, focus, tiling, move, resize, workspace and monitor dispatch. Minimize parks the window on `special:parachute`. Restore brings it to the active workspace. |
| Niri | grim, gtk-layer-shell and virtual input protocols | niri msg provides window focus, close, column/window move, swap, resize, floating, workspace and monitor dispatch |
| Sway | grim, gtk-layer-shell and virtual input protocols | swaymsg for workspace, tile, floating and resize actions |
| Plasma Wayland | KDE portal, PipeWire, GStreamer and gtk-layer-shell | KWin global actions for available workspace and window operations. Alt+F1 opens the launcher where configured. |
| GNOME Wayland | GNOME portal, PipeWire, GStreamer and XWayland for overlays | Shell shortcuts including Super+A, workspace bindings and directional snapping. A tray host needs an extension on some desktops. |
| X11 including Xfce, Cinnamon, MATE, Plasma and i3 | GDK, XTest and a compositing window manager for transparency | wmctrl and xprop for EWMH window managers, i3-msg on i3 |
| Other Wayland compositors | Remote Desktop and ScreenCast portals by default. Set `PARACHUTE_WLR=1` for compositors exposing both virtual input protocols and grim capture. | Depends on the window manager and bindings. |

Portal sessions need the desktop's xdg-desktop-portal backend, Python D-Bus, the GStreamer and GstApp introspection bindings, videoconvert and the pipewiresrc plugin. On Debian/Ubuntu these include `gir1.2-gstreamer-1.0 gir1.2-gst-plugins-base-1.0 gstreamer1.0-plugins-base gstreamer1.0-pipewire`. Share the primary monitor and grant keyboard and pointer access when prompted. One shared monitor is supported per session. Declining sharing disables those operations. Some Wayland desktops do not expose global pointer position or absolute window geometry. This limits pointer restoration, Dive Lens, region capture and coordinate targeting. Window focus, stacking and precise pixel resizing depend on compositor support. Use accessible controls when available.

The agent reads AT-SPI controls from applications that publish them. Enable desktop accessibility if `parachute uia-dump` returns an empty tree. Chromium-based applications may need their accessibility option enabled. Native clipboard support uses Wayland data control where available and otherwise needs the XWayland clipboard bridge. Text fallback uses the clipboard and Ctrl+V.

## Independent cursor

Enable **Pointer-independent mode** in Controls to keep the agent cursor separate
from the desktop pointer. It uses AT-SPI actions for accessible controls and
resolves coordinate clicks against live control bounds. Unscoped page scrolling
uses Page Up and Page Down. The app can still change keyboard focus.

For a visual target with no accessible action, a single coordinate click can use
a direct touchscreen contact on native Wayland windows in Hyprland. The worker
uses libevdev, systemd-logind and existing write access to `/dev/uinput`. It never
requests elevated access or changes device permissions. It checks the active
unlocked seat, foreground window, position, display and overlapping surfaces.
A touch can focus an app, and a webpage can handle touch differently from a mouse.
The compositor may hide its mouse cursor during touch.

This fallback is unavailable on XWayland, rotated displays and desktops without
the required device access. Independent mode blocks unsupported gestures such
as arbitrary drags, drawing, right clicks and hover. Keyboard input, inspections,
screenshots and waits leave the agent cursor hidden.

When playing a computer opponent on a canvas, Parachute can locate a visible 8×8
board in the window image and calculate square centers. Keyboard games can
show progress without exposing accessible controls. A lightweight comparison
of existing frames checks for visible changes following input. A passive screen
capture alone cannot sustain a task.

## Game controls

For “play Cookie Clicker” on native Hyprland, Parachute can repeat a verified
independent tap on the big cookie. It starts with one tap and adjusts the
burst size to the observed score. It checks the window and visual target
before each contact and stops when the score stalls or focus changes.
This requires the official browser game with its English numeric score
title and recognizable artwork. A single or counted click request stays
with the ordinary planner. Use Stop to interrupt play.

For explicit falling-block play requests, the Linux controller looks for
a visible 10×20 grid and a moving piece. It checks for movement after
each short group of keys. Menus and unfamiliar boards use the planner.
When streaming is available, a complete validated directional key can
run before the final response. Reasoning text never supplies commands.

## Navigation and stop controls

Try “switch to workspace 3”, “move this window to workspace 2”, “move tile left”, or “open app launcher”. These shortcuts wait for a complete utterance. Layout actions operate on the focused window. On standalone compositors the launcher search starts with fuzzel, wofi and rofi. A nonstandard launcher can be opened through a configured desktop shortcut.

The companion requests the configured shortcuts through Rune. When the compositor reserves shortcuts, bind the following commands in desktop settings or your compositor config. They communicate with the running app through its private runtime socket.

```sh
~/.local/bin/parachute control toggle-mic
~/.local/bin/parachute control lens
~/.local/bin/parachute control stop
```

On Wayland, bind a stop shortcut before running tasks. Global Esc detection is available on X11. The notch and companion also provide Stop. Keep the companion accessible on desktops without a tray host. Relaunching the same profile asks the existing window to open.

## Data and verification

Settings and API keys live in `$XDG_CONFIG_HOME/Parachute-Computer` (default `~/.config/Parachute-Computer`). Voice models, native libraries and staged updates use `$XDG_DATA_HOME/Parachute-Computer` (default `~/.local/share/Parachute-Computer`). The built-in voice downloads target glibc x86-64 and AArch64. Other CPUs and musl distributions need compatible native speech libraries. Microphone capture uses CPAL and ALSA.

Run the suite in an isolated display. It uses disposable GTK controls and changes that display's clipboard and pointer.

```sh
cargo build --locked -p parachute-app
dbus-run-session -- xvfb-run -a bash scripts/test-linux.sh
```

The script needs Xvfb, xauth, dbus-run-session and the AT-SPI registry daemon. It runs workspace tests, replay gates, the live sandbox, keyboard and capture checks, and simulated desktop dispatch tests. It does not exercise actual GNOME or Plasma portal consent dialogs. Test those locally before relying on them.
