# Hyprland shortcuts

For Linux builds with `parachute control` installed in `~/.local/bin`, run the
companion once to create settings, then close it. Use Python 3, Hyprland with
Lua configuration, and Lua's `luac` compiler. Pass an existing Lua file loaded
by your session. For example, on Caelestia run

```sh
python3 scripts/setup_hyprland.py --config ~/.config/caelestia/hypr-user.lua
```

Check the proposed microphone, Lens and Stop shortcuts. The helper checks
the active default and universal bindings for Space, L and Escape separately.
It tries Alt+Shift, Super+Shift, Ctrl+Alt+Shift, Super+Alt+Shift and
Super+Ctrl+Shift in order. If a key has no free combination, nothing changes.
The keycode check assumes standard evdev XKB codes. Check custom layouts manually.

Add `--apply` to replace the three Parachute shortcut preferences and install
the marked Lua block. Keep manual edits outside that block. Reload Hyprland
if automatic reload is disabled, check `hyprctl configerrors`, then open the
companion. Re-run the preview after changing your desktop bindings.
To uninstall, remove the marked block and restore your preferred shortcuts
in Parachute's config.json while the app is closed.

Run `python3 scripts/test_hyprland.py` to test selection without a desktop.
