"""Exercise dispatch selection without sending commands to a live desktop."""

import os
import runpy
import unittest
from unittest.mock import patch

navigate = runpy.run_path("crates/parachute-uia/src/engine/navigation.py")["desktop_action"]


class Navigation(unittest.TestCase):
    @patch.dict(os.environ, {"HYPRLAND_INSTANCE_SIGNATURE": "test"}, clear=True)
    def test_hyprland(self):
        def run(*args):
            if args == ("hyprctl", "-j", "activeworkspace"):
                return '{"id":3}'
            calls.append(args)
            return "ok"

        with patch.dict(navigate.__globals__, run=run):
            calls = []
            navigate({"action": "workspace", "workspace": 3})
            navigate({"action": "resize", "dx": -40})
            navigate({"action": "move_tile", "direction": "left"})
            self.assertEqual(
                [cmd[2] for cmd in calls],
                [
                    "hl.dsp.focus({workspace=3})",
                    "hl.dsp.window.resize({x=-40,y=0,relative=true})",
                    'hl.dsp.window.move({direction="left"})',
                ],
            )
            for args in [
                {"action": "workspace", "workspace": "3; exec test"},
                {"action": "move_tile", "direction": "left; exec test"},
                {"action": "resize", "dx": True},
                {"action": "resize", "dy": 50000},
                {"action": "workspace", "workspace": 0},
                {"action": "move", "dx": 40, "title": "wrong target"},
                {"action": "exec"},
            ]:
                with self.assertRaises(ValueError):
                    navigate(args)
            self.assertEqual(len(calls), 3)
            with self.assertRaisesRegex(RuntimeError, "active workspace is 3"):
                navigate({"action": "workspace", "workspace": 4})

    @patch.dict(os.environ, {}, clear=True)
    def test_x11_workspaces_are_zero_based(self):
        calls = []
        with patch.dict(navigate.__globals__, run=lambda *a: calls.append(a)):
            navigate({"action": "workspace", "workspace": 3})
            navigate({"action": "move_to_workspace", "workspace": 1})
        self.assertEqual(calls, [("wmctrl", "-s", "2"), ("wmctrl", "-r", ":ACTIVE:", "-t", "0")])

    @patch.dict(os.environ, {"NIRI_SOCKET": "/run/user/1000/niri.sock"}, clear=True)
    def test_niri(self):
        def run(*args):
            if args == ("niri", "msg", "--json", "workspaces"):
                return '[{"id":3,"idx":3,"is_focused":true}]'
            calls.append(args)
            return ""

        with patch.dict(navigate.__globals__, run=run):
            calls = []
            navigate({"action": "workspace", "workspace": 3})
            navigate({"action": "next_workspace"})
            navigate({"action": "previous_workspace"})
            navigate({"action": "move_to_workspace", "workspace": 2})
            navigate({"action": "resize", "dx": -40, "dy": 20})
            navigate({"action": "move", "dx": -15, "dy": 30})
            navigate({"action": "move_tile", "direction": "left"})
            navigate({"action": "swap_tile", "direction": "right"})
            navigate({"action": "focus_direction", "direction": "up"})
            navigate({"action": "focus_monitor", "direction": "right"})
            navigate({"action": "move_monitor", "direction": "left"})
            navigate({"action": "fullscreen"})
            navigate({"action": "toggle_float"})
            self.assertEqual(
                calls,
                [
                    ("niri", "msg", "action", "focus-workspace", "3"),
                    ("niri", "msg", "action", "focus-workspace-down"),
                    ("niri", "msg", "action", "focus-workspace-up"),
                    ("niri", "msg", "action", "move-window-to-workspace", "--focus", "false", "2"),
                    ("niri", "msg", "action", "set-window-width", "--", "-40"),
                    ("niri", "msg", "action", "set-window-height", "--", "+20"),
                    ("niri", "msg", "action", "move-floating-window", "--x=-15", "--y=+30"),
                    ("niri", "msg", "action", "move-column-left"),
                    ("niri", "msg", "action", "swap-window-right"),
                    ("niri", "msg", "action", "focus-window-up"),
                    ("niri", "msg", "action", "focus-monitor-right"),
                    ("niri", "msg", "action", "move-window-to-monitor-left"),
                    ("niri", "msg", "action", "fullscreen-window"),
                    ("niri", "msg", "action", "toggle-window-floating"),
                ],
            )
            with self.assertRaisesRegex(RuntimeError, "active workspace is 3"):
                navigate({"action": "workspace", "workspace": 4})

    @patch.dict(os.environ, {"SWAYSOCK": "test"}, clear=True)
    def test_sway(self):
        calls = []
        with patch.dict(
            navigate.__globals__, run=lambda *a: calls.append(a) or '[{"success": true}]'
        ):
            navigate({"action": "resize", "dx": -10, "dy": 15})
        self.assertEqual(
            calls,
            [
                ("swaymsg", "-r", "resize shrink width 10 px"),
                ("swaymsg", "-r", "resize grow height 15 px"),
            ],
        )

    @patch.dict(os.environ, {"WAYLAND_DISPLAY": "test"}, clear=True)
    def test_wayland(self):
        os.environ["XDG_CURRENT_DESKTOP"] = "GNOME"
        self.assertEqual(navigate({"action": "launcher"}), "super+a")
        self.assertEqual(navigate({"action": "next_workspace"}), "super+pagedown")
        os.environ["XDG_CURRENT_DESKTOP"] = "KDE"
        self.assertEqual(navigate({"action": "launcher"}), "alt+f1")
        with self.assertRaises(RuntimeError):
            navigate({"action": "resize", "dx": 30})


if __name__ == "__main__":
    unittest.main()
