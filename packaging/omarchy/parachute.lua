-- Copy the lines you want into ~/.config/hypr/bindings.lua.
-- Change the chords if your keymap already uses them.
o.bind("SUPER + ALT + O", "Open Parachute", "parachute")
o.bind("SUPER + ALT + ESCAPE", "Stop Parachute", "parachute --stop")

hl.window_rule({
    name = "parachute-bar",
    match = { title = "^Parachute$" },
    float = true,
    pin = true,
    move = { "monitor_w * 0.5 - window_w * 0.5", 40 },
})
hl.window_rule({
    name = "parachute-annotations",
    match = { title = "^Parachute Overlay$" },
    float = true,
    no_focus = true,
    no_initial_focus = true,
    move = { 0, 0 },
    size = { "monitor_w", "monitor_h" },
})
-- They have a round edge of their own, and blur would cover the whole screen.
hl.window_rule({
    name = "parachute-plain",
    match = { title = "^Parachute( Overlay)?$" },
    border_size = 0,
    no_shadow = true,
    no_blur = true,
})
