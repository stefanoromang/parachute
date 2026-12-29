// Exercise the isolated approval surface without reading the desktop, sending
// input to a real app, or contacting a model.
const {
  app,
  BrowserWindow,
  ipcMain,
  nativeImage,
  screen,
} = require("electron");
const assert = require("node:assert/strict");
const { once } = require("node:events");
const { getPriority } = require("node:os");
const { setTimeout: wait } = require("node:timers/promises");
const { approve, patchMatches, reviewing } = require("../app/controls/review");
const { translate } = require("../app/i18n");
const { portalDisplay } = require("../app/gnome");

module.exports = async function checkControls(bar) {
  const isolated = (window) =>
    window.webContents.executeJavaScript(
      "typeof require === 'undefined' && typeof process === 'undefined' && typeof ipcRenderer === 'undefined'",
    );
  assert(await isolated(bar), "The bar must not expose Node or raw IPC");
  const step = { action: "click", x: 500, y: 500 };
  const image = (value) =>
    nativeImage
      .createFromBitmap(Buffer.alloc(320 * 140 * 4, value), {
        width: 320,
        height: 140,
      })
      .toDataURL();
  const frame = image(255);
  assert.equal(patchMatches(frame, frame, step), true);
  assert.equal(patchMatches(frame, image(0), step), false);
  assert.equal(patchMatches("", "", step), false);
  const request = { frame, step, item: { name: "Test button", number: 2 } };
  // Put the fake secondary work area inside the real one so window managers
  // don't move the panel back on screen during this test.
  const primary = screen.getPrimaryDisplay();
  const selected = {
    bounds: { ...primary.bounds, x: primary.bounds.x + primary.bounds.width },
    workArea: { ...primary.workArea, width: primary.workArea.width - 80 },
  };
  const display = portalDisplay([primary, selected], selected.bounds);
  for (const decision of ["abort", "cancel", "allow"]) {
    const allow = decision === "allow";
    const localKeys = decision !== "abort";
    const controller = new AbortController();
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(10000),
    ]);
    const ready = Promise.all([
      once(ipcMain, "parachute:painted", { signal }),
      allow && once(ipcMain, "parachute:read", { signal }),
    ]);
    const press = ({ sender }) =>
      ipcMain.emit(
        "parachute:review",
        { sender, senderFrame: sender.mainFrame },
        true,
      );
    let stage = "preview readiness",
      ended;
    const visibility = [];
    const created = once(app, "browser-window-created", { signal });
    const approval = approve(
      { ...request, signal: controller.signal },
      (text, values) => translate(allow ? "zh-Hans" : "en", text, values),
      {
        // The only target in this fixture is a static image in memory.
        bindFocus: async () => () => !signal.aborted,
        globalKeys: !localKeys,
        ...(allow ? { display, locale: "zh-Hans" } : {}),
        onVisible: (visible) => visibility.push(visible),
        onEnd: (reason) => (ended = reason),
        // What the app passes while it isn't listening.
        listen: false,
      },
    );
    try {
      // It gets its share of a busy computer before it's shown, too. Only
      // Windows tells what share a process gets.
      if (process.platform === "win32") {
        const [, { webContents }] = await created;
        let id;
        while (!(id = webContents.getOSProcessId()))
          await wait(1, null, { signal });
        assert.equal(getPriority(id), 0);
      }
      // Wait for the same ready message as the app. A closed panel should
      // fail immediately, even when the renderer never sent that message.
      const result = await Promise.race([
        ready,
        approval.then(() => null),
      ]).catch((error) => {
        throw Error("Approval preview did not finish rendering", {
          cause: error,
        });
      });
      assert(result, "Approval panel closed before rendering");
      const [[{ sender }], read] = result;
      const panel = BrowserWindow.fromWebContents(sender);
      assert(panel?.webContents.getURL().endsWith("/review.html"));
      stage = "native show/focus";
      const awaitPanel = async (event, reached) => {
        if (!reached())
          await Promise.race([once(panel, event, { signal }), approval]);
        assert(!panel.isDestroyed() && reached(), `Review did not ${event}`);
      };
      await awaitPanel("show", () => panel.isVisible());
      if (localKeys) await awaitPanel("focus", () => panel.isFocused());
      if (allow) {
        // Read can arrive before X11 focuses the panel. An affirmative then
        // correctly *cancels*; only a focused early press tests the 400 ms gate.
        assert.equal(read[0].sender, sender);
        assert.equal(read[0].senderFrame, sender.mainFrame);
        press(read[0]);
        assert(
          reviewing() && !panel.isDestroyed(),
          "Early answer closed review",
        );
      }
      stage = "rendered preview";
      assert(
        await isolated(panel),
        "The review must not expose Node or raw IPC",
      );
      assert(panel.isVisible());
      assert.deepEqual(visibility, [true]);
      if (allow) {
        const area = selected.workArea;
        assert(
          Math.abs(panel.getBounds().x - (area.x + area.width / 2 - 176)) <= 1,
        );
        assert.equal(
          await panel.webContents.executeJavaScript(
            'document.documentElement.lang === "zh-Hans" && document.getElementById("title").textContent.startsWith("点按")',
          ),
          true,
        );
        assert.equal(
          await panel.webContents.executeJavaScript(
            'document.getElementById("how").textContent.includes("Tab") && document.activeElement.id === "cancel"',
          ),
          true,
        );
      }
      assert.equal(
        await panel.webContents.executeJavaScript(
          '!!(document.getElementById("preview").naturalWidth && document.getElementById("details").textContent !== undefined && document.getElementById("title").textContent.includes("2 · Test button") && !window.sky)',
        ),
        true,
      );
      assert.equal(
        await approve(
          { ...request, signal: controller.signal },
          (text) => text,
        ),
        false,
      );
      // Renderer script clicks and IPC from a different window cannot approve.
      stage = "rejecting untrusted answers";
      if (allow) await wait(400, null, { signal });
      await panel.webContents.executeJavaScript(
        'document.getElementById("allow").click()',
      );
      ipcMain.emit(
        "parachute:review",
        { sender: bar.webContents, senderFrame: bar.webContents.mainFrame },
        true,
      );
      ipcMain.emit(
        "parachute:review",
        { sender: panel.webContents, senderFrame: bar.webContents.mainFrame },
        true,
      );
      await wait(30);
      assert(reviewing());
      stage = "final decision";
      if (allow) press({ sender });
      else if (decision === "cancel") {
        // Cancel already has DOM focus. Send to this WebContents only; its
        // preload closes the frame, so await the decision, not a renderer reply.
        assert(
          await sender.executeJavaScript(
            'document.activeElement.id === "cancel"',
          ),
        );
        sender.sendInputEvent({ type: "keyDown", keyCode: "Space" });
        sender.sendInputEvent({ type: "keyUp", keyCode: "Space" });
      } else controller.abort();
      assert.equal(await approval, allow);
      assert.equal(
        ended,
        allow ? "allow" : decision === "cancel" ? "no" : "gone",
      );
      assert(panel.isDestroyed());
      assert.equal(reviewing(), false);
      assert.deepEqual(visibility, [true, false]);
    } catch (error) {
      throw Error(
        `Review smoke: ${decision}, ${stage}, end=${ended ?? "pending"}`,
        { cause: error },
      );
    } finally {
      controller.abort();
    }
  }
  console.log("Action review isolation, approval and cancellation passed");
};
