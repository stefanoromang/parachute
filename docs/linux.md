# Parachute on Linux x64

Choose the `.deb` for Debian or Ubuntu, the AppImage for a single executable file, or the tar.gz if your system can’t mount AppImages. All three contain the same desktop app. How it can see the screen and send input depends on your desktop session.

| Session | What to expect |
| --- | --- |
| X11 | Desktop control uses `xdotool`. With multiple displays, Parachute works on one at a time. [One window only](commands.md#keep-other-windows-private) needs 100% scale and a window the accessibility service can identify. |
| [GNOME on Wayland](#gnome-on-wayland) | Choose a screen in GNOME’s sharing dialog and allow remote interaction. The X11 installer checks do not test a real GNOME portal. |
| [Hyprland / Omarchy](#set-up-shortcuts-on-omarchy) | Use one active display, install the desktop tools and set up a Stop shortcut. Parachute can type in native Wayland windows, not XWayland windows. |
| [niri and Sway](#niri-and-sway) | An opt-in mode supports four typed local commands on one active display. No AI, voice, clicks or typing into other apps. |
| Other Wayland sessions, including KDE Plasma and COSMIC | Desktop control is unsupported. Choose an X11 session at login if your distribution offers one. |

<a name="2-install-parachute"></a>

## Install Parachute

Sign in to GitHub and get `parachute-linux-x64` from the [download table](../README.md#download). Extract the outer ZIP into a new, empty folder. From that folder run:

```sh
sha256sum --check SHA256SUMS-linux
```

The `.deb`, `.AppImage` and `.tar.gz` must each show `OK`. If a file is missing or differs, stop and get a fresh copy from the same run. Install **one** of them. Run the app as your regular user; never start it with `sudo` or turn off the Chromium sandbox.

### Debian or Ubuntu (.deb)

```sh
sudo apt install ./Parachute-*-linux-amd64.deb
```

`apt` installs the declared dependencies, including `xdotool`. Open **Parachute** from your applications menu or type `parachute` in your regular desktop terminal.

### AppImage

```sh
chmod +x ./Parachute-*-linux-x64.AppImage
./Parachute-*-linux-x64.AppImage
```

The AppImage needs FUSE to mount. For a launcher or a desktop shortcut, use its full path in place of `parachute`.

### tar.gz with manual updates

```sh
tar -xzf ./Parachute-*-linux-x64.tar.gz
./Parachute-*-linux-x64/parachute
```

Keep the extracted folder together: `parachute` needs the `resources` beside it. For another build, [download](../README.md#download) and verify it in a new folder. The app’s manual [update check](../README.md#check-for-updates) doesn’t install or replace workflow builds. To package your own checkout, see [Build it yourself](../README.md#build-it-yourself).

<a name="1-install-the-desktop-tools"></a>

## Install the desktop tools

**X11:** If you chose AppImage or tar.gz, install `xdotool` with your distribution’s package manager. The `.deb` already depends on it.

**GNOME on Wayland:** If the GNOME portal or Python bindings are missing on Debian or Ubuntu, install them and sign out and back in:

```sh
sudo apt install python3-gi xdg-desktop-portal-gnome
```

**Omarchy:** Check the [wlrctl AUR package](https://aur.archlinux.org/packages/wlrctl) before installing it. The one-display setup uses:

```sh
sudo pacman -S --needed grim wtype xorg-xwayland
yay -S --needed wlrctl
```

The tray icon needs a desktop that displays status notifier icons. To save an API key, unlock your system keyring (Secret Service or KWallet). For speech, [add local Whisper](local.md#add-voice-with-whisper). You can type without it.

<p><img src="screenshots/current/linux-setup.png" width="540" alt="Linux setup shows a muted microphone, a link to the voice guide and the Type for now button." /><br /><em>Linux setup, rendered offline with no speech server. Type for now continues without opening the microphone.</em></p>

<a name="3-set-up-shortcuts-on-omarchy"></a>

## Set up shortcuts on Omarchy

Hyprland can intercept Ctrl + Space and Esc. Run `omarchy menu keybindings --print` to check for conflicts, then copy the [Parachute shortcuts and window rules](../packaging/omarchy/parachute.lua) into `~/.config/hypr/bindings.lua`. These rules use Omarchy’s Lua configuration and keep the bar floating.

| Shortcut | Terminal command | What it does |
| --- | --- | --- |
| Super + Alt + O | `parachute` | Open Parachute or bring the bar back. |
| Super + Alt + Esc | `parachute --stop` | End the session and hide the bar. |

If Parachute is outside your `PATH`, use the absolute path in both bindings. Try the stop shortcut before asking a model to control your desktop.

**Check the screen on Hyprland or X11.** When setup offers **Check screen**, press it to test one picture locally. Parachute discards the picture. You can also use **Settings → Access → Check my computer**. On Hyprland, use one active display and make sure `hyprctl` and `grim` are available.

**Type in a native Wayland app on Hyprland.** Parachute pauses before typing in an XWayland target because `wtype` can enter different characters there. Open the target app in Wayland mode or type that step yourself. Leave Parachute’s own bar on XWayland. While a native Wayland app has focus, click **Allow** to approve a step. The X11 approval shortcut won’t reach that window.

## GNOME on Wayland

Parachute asks GNOME for permission through the desktop portal. It doesn’t need root, a shell extension or access to raw input devices.

1. When setup reaches **Let Parachute help on screen**, press **Choose a screen**. Later, use **Settings → Access → Check my computer** or run a command.
2. In GNOME’s dialog, choose a display and turn on **Allow Remote Interaction**. Select **Remember This Selection** only if you want GNOME to reuse your choice next time.
3. Choose **Share**. GNOME shows a sharing indicator. To end the session, use that indicator or **Stop** in Parachute. Finishing a permission check also ends sharing.

**Set a shortcut.** GNOME doesn’t let Parachute register Ctrl + Space. In GNOME **Settings → Keyboard → View and Customize Shortcuts → Custom Shortcuts**, add one that runs `parachute`, and another that runs `parachute --stop`. Use the full path if it isn’t in your `PATH`.

**Take back control.** Use **Stop** or your stop shortcut. Don’t rely on moving the mouse or typing to stop a task.

Parachute waits for GNOME to confirm the pointer position before clicking. Questions, marks and recordings need exactly one Electron display that matches the one you chose in position and size. Parachute allows for larger text and scaled monitors, where the two count in different units. If the match is missing or ambiguous, it stops.

**Typing in other languages.** GNOME can only press keys on your active keyboard layout. For other characters, Parachute pastes the text and then puts your clipboard back. If you copy something in the meantime, it keeps your new copy. If it can’t save what’s on the clipboard first, it doesn’t paste.

**If typing pauses while something moves.** GNOME’s portal doesn’t identify the window with keyboard focus. Changes on the shared screen can block input. Pause any background video, check the target and continue only if you still want that action.

**If Electron reports a sandbox error**, keep the sandbox enabled. Ask your system administrator to check the sandbox policy for your installation.

## niri and Sway

This experimental mode accepts `scroll`, `screenshot`, `open` and `label` in the bar on **one active display**. It skips connection setup, automatic listening and model requests. Quit any running copy of Parachute first.

Use the full path to the AppImage in place of `parachute` if you installed that version. Check that `XDG_CURRENT_DESKTOP` includes `niri` or `sway` and that `niri msg` or `swaymsg` works in the current session. Install `wlrctl` for scrolling and `grim` and `wl-clipboard` for screenshots.

```sh
PARACHUTE_WAYLAND_LOCAL=1 parachute --ozone-platform=wayland
```

1. From the tray, choose **Ask Parachute**. Try `label Hello` or `open calculator`. Esc hides the focused bar. Use **Stop** in the tray or run `parachute --ozone-platform=wayland --stop`. Global Esc is unavailable.
2. Focus a scrollable page and summon the bar again from the tray or a compositor shortcut bound to the launch command. Type `scroll down` and place the pointer on the visible part of the page outside the bar before pressing Enter. Parachute waits for focus to return to the original window. **Scrolling goes to the pointer**, which can be over a different window.
3. Hide private content before trying `screenshot`. It copies the whole display to the clipboard without a portal prompt. Clipboard history may keep the image. At fractional scales, the image from `grim` can differ from the display mode by a pixel.

Parachute exits if you request this mode without an identifiable niri or Sway Wayland session. Check `WAYLAND_DISPLAY`, the compositor socket and any stale Hyprland environment variables. Quit and relaunch without `PARACHUTE_WAYLAND_LOCAL` to return to normal setup.

Keyboard commands including `type` and `press` are disabled because a focus change could send a key to another window. The helpers cannot verify the global pointer position or detect all physical input. Clicks, pointer movement, recording and numbered controls are unavailable.

<a name="4-open-parachute-from-a-launcher"></a>

## Open Parachute from a launcher

In a regular session, **Settings → Open at login** is optional. It writes `~/.config/autostart/parachute.desktop`, or uses `$XDG_CONFIG_HOME` if you set it. The entry runs the AppImage when Parachute is an AppImage, otherwise the installed executable, and adds `--login`. A login start waits in the tray without the bar, microphone or screen sharing. Press the shortcut or choose **Ask Parachute** to begin. Turning the setting off removes the file.

If you replace the AppImage with a differently named file, launch the new copy once. Parachute can repair its own login entry if the old file is gone and you haven’t changed the `Exec` line.

Each entry Parachute writes carries `X-Parachute-Managed=true`. Parachute only changes or removes a regular file with that marker. Parachute leaves symlinks and files without that marker alone. If it finds one, it shows the setting as off and asks you to move the entry before it creates its own. An entry you disabled with `Hidden=true` or `X-GNOME-Autostart-enabled=false` counts as off, and turning the setting off removes it.

If the entry cannot be read, for example because something that is not a folder sits at `~/.config/autostart`, Settings still opens. The toggle is disabled and shows the path to fix, and turning the setting on or off never replaces what is in the way.

Choosing **Quit Parachute** in the tray stops the app and its shortcut. If you enabled **Open at login**, Parachute starts again the next time you sign in. On Omarchy, the [compositor shortcut](#set-up-shortcuts-on-omarchy) can start it at any time.

For a desktop launcher that works while Parachute is closed, save `~/.local/share/applications/parachute.desktop` and point `Exec` at your AppImage or `parachute` binary. Use the same filename for each verified AppImage so the launcher stays valid:

```ini
[Desktop Entry]
Type=Application
Name=Parachute
Comment=Control your desktop by voice or text
Exec=/home/you/Applications/Parachute.AppImage
Icon=parachute
Terminal=false
```

Most desktops then list **Parachute** in their launcher and let you pin it. With the Omarchy bindings above, **Super + Alt + O** already runs `parachute`, which launches it when it isn’t running and shows the bar when it is.

The experimental niri and Sway mode skips login settings. If you use that mode, disable regular autostart first and bind the command [above](#niri-and-sway) in your compositor. A second launch in a different mode will leave the running session alone.

<a name="5-check-your-setup"></a>

## Check your setup

For niri or Sway, use the four commands [above](#niri-and-sway). On other supported desktops, close private windows and open a blank document. Try these commands in the Parachute bar.

| Type in the bar | What to check |
| --- | --- |
| `label Hello` | A temporary label appears on the desktop. |
| `screenshot` | Paste the captured image into a local image editor. |
| `type Hello` | The word “Hello” appears in the document when focus returns. |
| `scroll down` | Point at a scrollable page and check that it moves. |

If you use display scaling, check that the pointer lands where you expect. **Stop if a click is off target.** On Linux, Parachute can’t reliably detect when you start typing. Press **Stop** or click the bar first.

## If something doesn’t work

- **The AppImage prints `dlopen(): error loading libfuse.so.2`.** It couldn’t load the FUSE library. You can [verify the Linux archive](#install-parachute) and [run the tar.gz version](#targz-with-manual-updates) without mounting an AppImage.

- **The bar is too big or too small on Hyprland.** Keep one display active. After changing its scale, quit Parachute and open it again. To choose another size, start it with `parachute --force-device-scale-factor=1.25`.

- **Parachute starts but no window opens on Hyprland.** Try starting it with `parachute --ozone-platform=x11` (or pass the same flag to the AppImage). Parachute normally selects X11 before opening windows. This flag makes the choice at launch. Keep the Chromium sandbox enabled.

- **The bar or pointer is misplaced.** The bar uses XWayland for positioning. On Hyprland, Parachute reads the display size and cursor position with `hyprctl` and moves the pointer with the Lua dispatcher. See [Omarchy bindings](https://github.com/basecamp/omarchy/blob/master/config/hypr/bindings.lua) and [Hyprland dispatchers](https://wiki.hypr.land/configuring/core/dispatchers/).
- **Typing, clicking or capture fails.** On Hyprland, `wtype` sends keystrokes, `wlrctl` handles clicks and scrolling, and `grim` captures screenshots. Screen recording uses Electron and may require desktop portal support.
- **An app won’t open.** Check the [app mappings](../app/linux.js). For example, `open files` uses `xdg-open` and `open notes` needs Obsidian. `open chrome` tries Google Chrome, then Chromium. The calculator, calendar, text editor and camera are those of your desktop, such as KCalc and KWrite on KDE Plasma, or another one from the list if yours isn’t there. Apps from Flatpak work too. `open settings` opens the settings of GNOME, KDE Plasma, Cinnamon, Xfce or MATE, and the Omarchy menu on Hyprland.
