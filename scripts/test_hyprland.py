import unittest

from setup_hyprland import ACTIONS, BEGIN, MODIFIERS, plan


def binding(key, mask, code=0, **flags):
    return dict(key=key, modmask=mask, keycode=code, **flags)


def managed(command, key, label, mask=9):
    return binding(key, mask, description=label, dispatcher="exec",
                   arg=f'"$HOME/.local/bin/parachute" control {command}')


class Shortcuts(unittest.TestCase):
    def setUp(self):
        self.settings = {"hotkeys": {"other": "Ctrl+F1"}}

    def test_selects_independently_and_preserves_settings(self):
        binds = [binding("space", 9), binding("", 9, 46), binding("L", 13)]
        lua, keys = plan("-- existing", self.settings, binds)
        self.assertEqual(keys, {"toggle_notch": "Super+Shift+Space",
                                "dive_lens": "Super+Shift+L",
                                "emergency_stop": "Alt+Shift+Escape"})
        self.assertTrue(lua.startswith("-- existing\n"))
        self.assertEqual(self.settings["hotkeys"]["other"], "Ctrl+F1")

    def test_repeat_and_later_conflict(self):
        lua, keys = plan("", self.settings, [])
        own = [managed(command, key, label) for _, command, key, _, label in ACTIONS]
        self.assertEqual(plan(lua, self.settings, own), (lua, keys))
        changed, keys = plan(lua, self.settings, own + [binding("escape", 9)])
        self.assertEqual(changed.count(BEGIN), 1)
        self.assertEqual(keys["emergency_stop"], "Super+Shift+Escape")

    def test_same_description_does_not_hide_unrelated_binding(self):
        lua, _ = plan("", self.settings, [])
        own = managed("lens", "L", "Parachute Lens")
        for conflict in [
            binding("L", 9, 46, description="Parachute Lens", dispatcher="workspace", arg="2"),
            dict(own, dispatcher="exec", arg="another-program"),
            dict(own, dispatcher="pass"),
        ]:
            for binds in [[conflict], [conflict, own], [own, conflict]]:
                with self.subTest(binds=binds):
                    changed, keys = plan(lua, self.settings, binds)
                    self.assertEqual(keys["dive_lens"], "Super+Shift+L")
                    live = [conflict, dict(own, modmask=65)]
                    self.assertEqual(plan(changed, self.settings, live), (changed, keys))

    def test_excludes_only_one_matching_binding_on_the_installed_chord(self):
        own = managed("lens", "L", "Parachute Lens")
        lua, _ = plan("", self.settings, [])
        _, keys = plan(lua, self.settings, [own, own.copy()])
        self.assertEqual(keys["dive_lens"], "Super+Shift+L")
        _, keys = plan(lua, self.settings, [binding("L", 9), dict(own, modmask=65)])
        self.assertEqual(keys["dive_lens"], "Ctrl+Alt+Shift+L")

    def test_no_free_chord(self):
        with self.assertRaises(ValueError):
            plan("", self.settings, [binding("L", mask) for _, mask in MODIFIERS])
        self.assertEqual(self.settings["hotkeys"], {"other": "Ctrl+F1"})

    def test_submaps(self):
        binds = [binding("L", 9, submap="resize"),
                 binding("Space", 9, submap="resize", submap_universal=True)]
        _, keys = plan("", self.settings, binds)
        self.assertEqual(keys["dive_lens"], "Alt+Shift+L")
        self.assertEqual(keys["toggle_notch"], "Super+Shift+Space")

    def test_unmanaged_and_incomplete_blocks(self):
        with self.assertRaises(ValueError):
            plan("", self.settings, [binding("L", 9, description="Parachute Lens")])
        with self.assertRaises(ValueError):
            plan(BEGIN, self.settings, [])


if __name__ == "__main__":
    unittest.main()
