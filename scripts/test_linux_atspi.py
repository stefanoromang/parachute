"""Worker unit tests plus a two-window GTK regression on the private Xvfb test bus."""

import itertools
import json
import os
from pathlib import Path
import select
import subprocess
import sys
import tempfile
import time
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


WORKER = Path(__file__).resolve().parents[1] / "crates/parachute-uia/src/engine/atspi.py"
OBJECTS = itertools.count(1)


class BusError(Exception):
    pass


def accessible(name, role, children=()):
    obj = Mock()
    obj.path = f"/org/a11y/atspi/accessible/{next(OBJECTS)}"
    obj.app.bus_name = ":1.42"
    obj.get_name.return_value = name
    obj.get_role_name.return_value = role
    obj.get_child_count.return_value = len(children)
    obj.get_child_at_index.side_effect = children.__getitem__
    obj.get_interfaces.return_value = ["Action", "Component"]
    obj.get_extents.return_value = SimpleNamespace(x=5, y=8, width=20, height=10)
    obj.get_n_actions.return_value = 1
    obj.get_action_name.return_value = "click"
    obj.do_action.return_value = True
    obj.get_state_set.return_value.contains.side_effect = {"SHOWING", "ENABLED"}.__contains__
    return obj


def client(title, address="0x1", pid=42):
    return dict(title=title, pid=pid, mapped=True, address=address, fullscreen=0,
                workspace={"name": "1"}, at=[100, 200], size=[640, 480], **{"class": "chromium"})


class Atspi(unittest.TestCase):
    def setUp(self):
        runtime = tempfile.TemporaryDirectory()
        self.addCleanup(runtime.cleanup)
        self.control = accessible("Open", "push button")
        self.frames = [accessible("Parachute docs", "frame", [self.control])]
        app = accessible("chromium", "application", self.frames)
        app.get_child_count.side_effect = lambda: len(self.frames)
        app.get_process_id.return_value = 42
        self.clients = [client("Parachute docs - Chromium")]
        self.calls = []

        def run(*argv):
            self.calls.append(argv[-1])
            return json.dumps(self.clients if argv[-1] == "clients" else self.clients[0])

        api = Mock()
        flags = "ACTIVE DEFUNCT SHOWING ENABLED ICONIFIED EDITABLE SELECTABLE EXPANDABLE SELECTED CHECKED EXPANDED FOCUSED"
        api.StateType = SimpleNamespace(**{key: key for key in flags.split()})
        api.get_desktop.return_value = accessible("desktop", "desktop", [app])
        glib = Mock(Error=BusError)
        glib.MainContext.default.return_value.pending.return_value = False
        modules = {"gi": Mock(), "gi.repository": SimpleNamespace(Atspi=api, GLib=glib)}
        self.worker = {"json": json, "run": run}
        with patch.dict(sys.modules, modules):
            exec(compile(WORKER.read_text(), str(WORKER), "exec"), self.worker)
        self.dispatch = self.worker["dispatch"]
        for context in (
            patch.dict(os.environ, {"HYPRLAND_INSTANCE_SIGNATURE": "fixture", "XDG_RUNTIME_DIR": runtime.name}),
            patch.object(os, "readlink", side_effect=OSError),
            patch.object(os, "getppid", return_value=123),
        ):
            context.start()
            self.addCleanup(context.stop)

    def tearDown(self):
        if self.worker["registry"] is not None:
            self.worker["registry"].close()

    def snapshot(self):
        wins, nodes = self.dispatch("snapshot", None, 90, False)
        return next(w for w in wins if w["is_foreground"]), nodes

    def test_unique_frame_with_title_suffix(self):
        win, nodes = self.snapshot()
        self.assertEqual(self.calls, ["activewindow", "clients"])
        self.assertEqual(win["hwnd"], (42 << 16) | 1)
        self.assertEqual(nodes[0]["rect"], dict(left=105, top=208, right=125, bottom=218))
        self.dispatch("act", nodes[0]["id"], "invoke", "")
        self.control.do_action.assert_called_once_with(0)

    def test_ambiguous_frames_and_duplicate_clients_stay_unbound(self):
        self.frames.append(accessible("Other", "frame"))
        self.assertEqual(self.snapshot()[1], [])
        self.clients[0]["title"] = "Parachute docs"
        self.assertEqual(self.snapshot()[1][0]["name"], "Open")
        self.clients.append(client("Parachute docs", "0x2"))
        self.assertEqual(self.snapshot()[1], [])

    def test_same_title_different_process_never_matches(self):
        self.clients[:] = [client("Parachute docs", pid=43)]
        self.assertEqual(self.snapshot()[1], [])

    def test_pinned_window_loses_access_when_binding_becomes_ambiguous(self):
        win, nodes = self.snapshot()
        self.frames.append(accessible("Second", "frame"))
        self.assertEqual(self.dispatch("nodes", win["hwnd"], 1, "focus", None), [])
        self.assertEqual(self.dispatch("snapshot", win["hwnd"], 1, True)[1], [])
        with self.assertRaisesRegex(RuntimeError, "Stale AT-SPI window"):
            self.dispatch("act", nodes[0]["id"], "invoke", "")
        self.control.do_action.assert_not_called()

    def test_watch_uses_one_scan_and_only_reads_focused_controls(self):
        self.assertEqual(self.dispatch("watch"), ((42 << 16) | 1, None))
        self.assertEqual(self.calls, ["activewindow", "clients"])
        self.control.get_name.assert_not_called()
        self.control.get_state_set.return_value.contains.side_effect = {
            "SHOWING", "FOCUSED", "ENABLED",
        }.__contains__
        self.assertEqual(self.dispatch("watch")[1]["name"], "Open")
        self.assertFalse(self.worker["cache"])

    def test_optional_reads_fail_without_losing_controls_or_siblings(self):
        bad = accessible("bad", "dialog")
        bad.get_state_set.side_effect = BusError
        self.frames.insert(0, bad)
        self.frames[1].get_name.side_effect = BusError
        self.control.get_interfaces.return_value.append("Text")
        self.control.get_character_count.side_effect = BusError
        self.control.get_extents.side_effect = BusError
        win, nodes = self.snapshot()
        self.assertEqual(nodes[0]["name"], "Open")
        self.assertIsNone(nodes[0]["value"])
        point = dict(left=0, top=0, bottom=0, right=0)
        self.assertEqual(nodes[0]["rect"], point)
        self.assertEqual(self.dispatch("nodes", win["hwnd"], 1, "region", point), [])

    def test_reused_window_ordinal_rejects_cached_action(self):
        key = self.snapshot()[1][0]["id"]
        self.frames[0] = accessible("Parachute docs", "frame")
        with self.assertRaisesRegex(RuntimeError, "Stale AT-SPI window"):
            self.dispatch("act", key, "invoke", "")
        self.control.do_action.assert_not_called()

    def test_game_document_identity_uses_metadata_never_web_text(self):
        title = "1 cookie - Cookie Clicker"
        self.clients[0]["title"] = title
        self.frames[0].get_name.return_value = title
        self.control.get_role_name.return_value = "document web"
        self.control.get_interfaces.return_value = ["Text", "Document", "Component"]
        url = "https://orteil.dashnet.org/cookieclicker"
        self.worker["A"].Text.get_text.return_value = url
        read = self.worker["A"].Document.get_document_attribute_value
        read.return_value = "https://example.com/?private"
        self.assertEqual(self.snapshot()[1][0]["value"], "about:other")
        read.return_value = url + "/"
        self.assertEqual(self.snapshot()[1][0]["value"], url)
        self.worker["A"].Text.get_text.assert_not_called()

    def test_handles_follow_object_identity_not_title_or_order(self):
        self.clients[0]["title"] = "Parachute docs"
        self.clients.append(client("Beta", "0x2"))
        other = accessible("Beta", "frame", [accessible("Beta button", "push button")])
        self.frames.append(other)
        alpha, beta = [w["hwnd"] for w in self.dispatch("windows")]
        self.frames.reverse()
        self.assertEqual([w["hwnd"] for w in self.dispatch("windows")], [beta, alpha])
        self.frames.pop()
        self.clients.pop(0)
        self.clients[0]["title"] = "Beta renamed"
        other.get_name.return_value = "Beta renamed"
        self.assertEqual(self.dispatch("windows")[0]["hwnd"], beta)
        self.assertEqual(self.dispatch("nodes", alpha, 10, "observe", False), [])
        self.assertEqual(self.dispatch("nodes", beta, 10, "observe", False)[0]["name"], "Beta button")
        self.worker["hypr_window"] = Mock()
        for action in ["Close", "Focus"]:
            with self.assertRaisesRegex(RuntimeError, "Stale AT-SPI window"):
                self.dispatch("manage", alpha, action)
        self.worker["hypr_window"].assert_not_called()
        # A new owner at the same process ID, path and title must get a new ID.
        other.app.bus_name = ":1.99"
        self.assertNotIn(self.dispatch("windows")[0]["hwnd"], (alpha, beta))

    def test_registry_rejects_insecure_directory_and_exhausted_slots(self):
        directory = Path(os.environ["XDG_RUNTIME_DIR"]) / f"parachute-atspi-{os.getuid()}"
        directory.mkdir()
        directory.chmod(0o777)
        with self.assertRaisesRegex(RuntimeError, "Unsafe accessibility registry"):
            self.dispatch("windows")
        directory.chmod(0o700)
        hwnd = self.snapshot()[0]["hwnd"]
        self.worker["registry"].execute("INSERT INTO handles VALUES (42, X'FF', 65535)")
        self.frames[0] = accessible("Parachute docs", "frame")
        self.assertEqual(self.dispatch("nodes", hwnd, 10, "observe", False), [])
        self.assertFalse(any(w["hwnd"] > 0 for w in self.dispatch("windows")))

    def test_x11_duplicate_title_never_focuses_or_closes_first_match(self):
        os.environ.pop("HYPRLAND_INSTANCE_SIGNATURE", None)
        os.environ.pop("NIRI_SOCKET", None)
        os.environ.pop("WAYLAND_DISPLAY", None)
        self.frames.append(accessible("Parachute docs", "frame"))
        first, second = self.dispatch("windows")
        self.assertNotEqual(first["hwnd"], second["hwnd"])
        listing = "0x1 0 42 host Parachute docs\n0x2 0 42 host Parachute docs\n"
        with patch.object(subprocess, "check_output", return_value=listing) as query, \
                patch.object(subprocess, "run") as action:
            with self.assertRaisesRegex(RuntimeError, "Ambiguous X11 window"):
                self.dispatch("manage", second["hwnd"], "Close")
            query.assert_not_called()
            self.frames.pop()
            with self.assertRaisesRegex(RuntimeError, "Ambiguous X11 window"):
                self.dispatch("manage", first["hwnd"], "Focus")
            action.assert_not_called()

    def test_changed_compositor_binding_rejects_cached_action(self):
        key = self.snapshot()[1][0]["id"]
        self.clients[0]["address"] = "0x2"
        with self.assertRaisesRegex(RuntimeError, "Stale AT-SPI window"):
            self.dispatch("act", key, "invoke", "")
        self.control.do_action.assert_not_called()

    def test_niri_window_merge_and_manage(self):
        os.environ.pop("HYPRLAND_INSTANCE_SIGNATURE", None)
        os.environ["NIRI_SOCKET"] = "/run/user/1000/niri.sock"
        niri_windows = [
            {
                "id": 7,
                "title": "Parachute docs - Chromium",
                "app_id": "chromium",
                "pid": 42,
                "workspace_id": 3,
                "is_focused": True,
                "layout": {
                    "window_size": [1280, 800],
                    "tile_pos_in_workspace_view": [100.0, 50.0],
                    "window_offset_in_tile": [4.0, 6.0],
                },
            }
        ]
        niri_workspaces = [{"id": 3, "idx": 3, "output": "DP-1", "is_focused": True}]
        niri_outputs = {"DP-1": {"logical": {"x": 1920, "y": 0, "width": 2560, "height": 1440}}}

        def niri_run(*argv):
            if argv == ("niri", "msg", "--json", "windows"):
                return json.dumps(niri_windows)
            if argv == ("niri", "msg", "--json", "workspaces"):
                return json.dumps(niri_workspaces)
            if argv == ("niri", "msg", "--json", "outputs"):
                return json.dumps(niri_outputs)
            raise AssertionError(f"Unexpected command: {argv}")

        self.worker["run"] = niri_run
        self.worker["niri_window"] = Mock()
        win, nodes = self.snapshot()
        self.assertEqual(win["hwnd"], (42 << 16) | 1)
        self.assertTrue(win["is_foreground"])
        self.assertEqual(win["rect"], dict(left=2024, top=56, right=3304, bottom=856))
        self.assertEqual(nodes[0]["rect"], dict(left=2029, top=64, right=2049, bottom=74))
        self.dispatch("manage", win["hwnd"], "Close")
        self.worker["niri_window"].assert_called_once()
        # Tiled windows without tile_pos_in_workspace_view fall back to screen coordinates.
        niri_windows[0]["layout"]["tile_pos_in_workspace_view"] = None
        _, nodes = self.snapshot()
        self.assertEqual(nodes[0]["rect"], dict(left=5, top=8, right=25, bottom=18))

    def test_changed_control_rejected_even_after_successful_verification(self):
        key = self.snapshot()[1][0]["id"]
        self.dispatch("live", key)
        self.control.get_name.return_value = "Delete"
        with self.assertRaisesRegex(RuntimeError, "Stale AT-SPI control"):
            self.dispatch("act", key, "invoke", "")
        self.control.do_action.assert_not_called()


@unittest.skipUnless(
    os.getenv("GDK_BACKEND") == "x11"
    and os.getenv("AT_SPI_BUS_ADDRESS")
    and os.getenv("AT_SPI_BUS_ADDRESS") == os.getenv("DBUS_SESSION_BUS_ADDRESS"),
    "Requires scripts/test-linux.sh's isolated Xvfb and private accessibility bus",
)
class GtkWindows(unittest.TestCase):
    def start(self, script):
        proc = subprocess.Popen(
            [sys.executable, "-IBuc", script], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True
        )
        self.addCleanup(proc.stdout.close)
        self.addCleanup(proc.stdin.close)
        self.addCleanup(proc.wait, timeout=5)
        self.addCleanup(proc.terminate)
        return proc

    def worker(self):
        loop = WORKER.parents[3] / "parachute-core/src/worker.py"
        proc = self.start(WORKER.read_text() + "\n" + loop.read_text())

        def dispatch(*args):
            print(json.dumps(args), file=proc.stdin, flush=True)
            self.assertTrue(select.select([proc.stdout], [], [], 5)[0], "worker timed out")
            result = json.loads(proc.stdout.readline())
            if "error" in result:
                raise RuntimeError(result["error"])
            return result["ok"]

        return dispatch

    def test_fresh_queries_and_queued_manage_never_retarget_after_close(self):
        fixture = self.start("""
import gi, sys
gi.require_version("Gtk", "3.0")
from gi.repository import Gtk, GLib
windows = []
for title in ("Alpha", "Beta"):
    window = Gtk.Window(title=title)
    window.add(Gtk.Button(label=title + " button"))
    window.show_all()
    windows.append(window)
def close_alpha(*args):
    windows[0].destroy()
    return False
GLib.io_add_watch(sys.stdin, GLib.IO_IN, close_alpha)
Gtk.main()
""")
        def wait_for(dispatch, titles):
            deadline = time.monotonic() + 5
            while time.monotonic() < deadline:
                found = {w["title"]: w["hwnd"] for w in dispatch("windows")
                         if w["hwnd"] >> 16 == fixture.pid}
                if found.keys() == set(titles):
                    return found
                time.sleep(0.05)
            self.fail(f"Expected {titles}, saw {found}")

        first = self.worker()
        original = wait_for(first, ["Alpha", "Beta"])
        alpha, beta = original["Alpha"], original["Beta"]
        self.assertNotEqual(alpha, beta)
        self.assertEqual(first("nodes", alpha, 10, "observe", False)[0]["name"], "Alpha button")
        print("close", file=fixture.stdin, flush=True)
        for query in (first, self.worker()):  # Second process first sees Beta alone.
            self.assertEqual(wait_for(query, ["Beta"]), {"Beta": beta})
            self.assertEqual(query("nodes", alpha, 10, "observe", False), [])
            self.assertEqual(query("snapshot", alpha, 10, False)[1], [])
            for action in ("Focus", "Close"):
                with self.assertRaisesRegex(RuntimeError, "Stale AT-SPI window"):
                    query("manage", alpha, action)
            self.assertEqual(query("nodes", beta, 10, "observe", False)[0]["name"], "Beta button")
        print(f"GTK Alpha={alpha}, Beta={beta}, Beta after close={beta} across both workers")


if __name__ == "__main__":
    unittest.main()
