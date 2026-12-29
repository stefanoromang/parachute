// Explicit hosted test entry, not part of npm test. No Electron, capture or input driver.
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtempSync, rmSync } = require("node:fs");
const { join } = require("node:path");
const { setTimeout: poll } = require("node:timers/promises");
const { isDeepStrictEqual } = require("node:util");
const { checkXvfb } = require("./x11-capture");
const { checkMode } = require("../app/control-mode");
const { Guard } = require("../app/controls/guard");
const { platformAccess } = require("../app/controls/platform");
const { idleSince } = require("../app/idle");
const { x11Idle } = require("../app/x11-idle");
const { workflow } = require("../app/workflows");

test("wait gone on a private GTK window", { timeout: 30000 }, verify);
async function verify(t) {
  assert.equal(process.platform, "linux", "Hosted Ubuntu Xvfb only");
  checkXvfb(process.env);
  assert.match(process.env.DBUS_SESSION_BUS_ADDRESS, /^unix:/);
  assert.equal(process.env.XDG_RUNTIME_DIR, join(process.env.HOME, "run"));
  const directory = mkdtempSync(join(process.env.HOME, "wait-gone-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fixture = spawn("/usr/bin/python3", ["-I", "-B", "-c", gtk], {
    stdio: ["pipe", "ignore", "inherit"],
    env: {
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      HOME: process.env.HOME,
      DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS,
      XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR,
      GDK_BACKEND: "x11",
      GSETTINGS_BACKEND: "memory",
      LANG: "C.UTF-8",
    },
  });
  await once(fixture, "spawn");
  t.after(async () => {
    if (fixture.exitCode !== null || fixture.signalCode !== null) return;
    const closed = once(fixture, "close");
    fixture.kill();
    await closed;
  });

  const access = platformAccess();
  const unusedSince = idleSince({ exact: x11Idle() });
  let idleProofs = 0;
  const guard = new Guard({
    access,
    bounds: () => ({ x: 0, y: 0, width: 1280, height: 800 }),
    async untouched(at) {
      // Require the X server's millisecond reading; no Electron fallback or fake counters.
      const quiet = await unusedSince(at, guard.signal, { patient: false });
      if (quiet === true) idleProofs++;
      return quiet;
    },
    read: () => assert.fail("A read-only step requested a picture"),
  });
  t.after(() => guard.reset());
  const strict = { named: true, strict: true };
  const target = "Cancel loading";
  const keep = "Keep open";
  // Poll only while preparing GTK. Never retry a workflow or a failed live hit.
  async function readyFor(...names) {
    const until = performance.now() + 5000;
    for (;;) {
      const view = await guard.controlSnapshot(strict);
      const seen = view?.items.map((i) => i.name).sort();
      if (isDeepStrictEqual(seen, names)) {
        assert.ok(view.items.every((i) => i.role === "button"));
        return view;
      }
      assert.equal(fixture.exitCode ?? fixture.signalCode, null, "GTK exited");
      if (performance.now() >= until)
        throw Error(
          `GTK setup: expected ${names}; ` +
            (seen ? `received ${seen.length} controls` : "no complete tree"),
        );
      await poll(50, undefined, { signal: t.signal });
    }
  }
  const options = {
    guard,
    directory,
    async run(steps, resolve) {
      checkMode("guide", steps);
      const check = () => t.signal.throwIfAborted();
      for (const step of steps)
        assert.equal(await resolve(step, check), undefined);
    },
  };
  const replay = () => workflow("run workflow watch", options);
  await workflow(
    'save workflow watch ["wait gone Cancel loading","expect Keep open"]',
    options,
  );

  const ready = await readyFor(target, keep);
  const id = (name) =>
    ready.items.find((i) => i.name === name).target.control.id;
  const original = id(target);
  const anchor = id(keep);

  const nativeRead = access.run.bind(access);
  let removeOnHit = false;
  const hits = [];
  access.run = async (method, request) => {
    assert.ok(["snapshot", "matches"].includes(method));
    if (method === "snapshot")
      assert.ok(request.named && request.strict && !request.at);
    const answer = await nativeRead(method, request);
    if (method === "snapshot") {
      assert.equal(answer?.complete, true, "No complete native window");
      assert.equal(answer.truncated, false);
      assert.equal(answer.window, ready.window);
      assert.deepEqual(answer.frame, ready.frame);
    }
    // Only a successful native hit releases the fixture, never a timer.
    if (method === "matches" && answer === true) {
      assert.equal(request.window, ready.window);
      hits.push(request.control.id);
      if (request.control.id === original && removeOnHit) {
        removeOnHit = false;
        fixture.stdin.write("remove\n");
      }
    }
    return answer;
  };
  fixture.stdin.write("duplicate\n");
  await readyFor(target, target);
  await assert.rejects(replay(), /The workflow target changed/);
  assert.deepEqual(hits, []);
  t.diagnostic("Duplicate on a complete native tree: refused");

  fixture.stdin.write("unique\n");
  await readyFor(target, keep);
  removeOnHit = true;
  idleProofs = 0;
  assert.equal(await replay(), "Workflow complete");
  assert.ok(idleProofs > 0, "Replay never confirmed X11 idle");
  assert.deepEqual([...new Set(hits)], [original, anchor]);
  const after = await guard.controlSnapshot(strict);
  assert.deepEqual(
    after?.items.map((i) => i.name),
    [keep],
  );
  assert.equal(after.items[0].target.control.id, anchor);
  t.diagnostic("X11 idle, removal and same-window survivor verified");

  hits.length = 0;
  await assert.rejects(replay(), /confirm that the control disappeared/);
  assert.deepEqual(hits, []);
  t.diagnostic("Initially absent on a new replay: timed out, not complete");
}

// GTK 3 exposes both GtkWindow slots (content and custom titlebar) directly,
// and a GtkButton has zero ATK children. No invented AT-SPI nodes or replies.
// https://github.com/GNOME/gtk/blob/3.24.33/gtk/gtkwindow.c#L8575-L8602
// https://github.com/GNOME/gtk/blob/3.24.33/gtk/a11y/gtkbuttonaccessible.c#L152-L162
const gtk = String.raw`
import sys, gi
gi.require_version('Gtk', '3.0')
from gi.repository import GLib
GLib.set_prgname('loading-sample')
from gi.repository import Gtk

window = Gtk.Window(title='Loading sample')
window.set_default_size(320, 160)
window.set_position(Gtk.WindowPosition.CENTER)
keep = Gtk.Button(label='Keep open')
loading = Gtk.Button(label='Cancel loading')
window.set_titlebar(keep)
window.add(loading)

def update(fd, condition):
    command = sys.stdin.readline()
    if command == 'duplicate\n': keep.set_label('Cancel loading')
    elif command == 'unique\n': keep.set_label('Keep open')
    elif command == 'remove\n': loading.destroy()
    else:
        Gtk.main_quit()
        return False
    return True

GLib.io_add_watch(sys.stdin, GLib.PRIORITY_DEFAULT, GLib.IO_IN | GLib.IO_HUP, update)
window.show_all()
window.get_window().set_shadow_width(0, 0, 0, 0)  # Openbox/Xvfb: no compositor shadow
window.present()
Gtk.main()
`;
