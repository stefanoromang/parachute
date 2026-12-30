// node scripts/screenshots-current.js [output folder]. Use an installed Playwright with its matching headless Chromium.
// If it lives outside the project, set PARACHUTE_TEST_PLAYWRIGHT to the module directory. No install or download here.
// Platform names select the real renderer's branches, not a native OS, installer or desktop.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require(
  process.env.PARACHUTE_TEST_PLAYWRIGHT || "playwright",
);
const { collectivIQGateway } = require("../app/ai");
const { version } = require("../package.json");

const root = path.resolve(__dirname, "..");
const output = process.argv[2] || path.join(root, "docs/screenshots/current");
// This origin is fulfilled in memory. No server listens, even on loopback.
const origin = "http://127.0.0.1";
const files = new Set([
  "/assets/icon.svg",
  ...[
    "bar.html setup.html tokens.css fonts.css ui.css motion.css bar.css setup.css",
    "i18n.js ai.js ui.js wave.js sky.js examples.js screen-sample.js bar.js setup.js settings.js",
    "fonts/ZenDots-Regular.woff2 fonts/Inter-Latin.woff2 fonts/IBMPlexMono-400-Latin.woff2 fonts/IBMPlexMono-500-Latin.woff2 fonts/BrunoAce-Regular.woff2",
    "brand/ai-solution-logo-dark.png",
  ]
    .join(" ")
    .split(" ")
    .map((name) => "/app/" + name),
]);
const appearance = fs.readFileSync(
  path.join(root, "app/appearance-preload.js"),
  "utf8",
);

// Only the data normally supplied over IPC is simulated. No Electron main process or native driver.
function fixture({ platform, step, version, gateway }) {
  const settings = {
    platform,
    version,
    locale: "en-US",
    language: "auto",
    appearance: "system",
    configured: !step,
    onboarded: !step,
    provider: "custom",
    customBaseUrl: gateway,
    model: "Sample vision",
    controlMode: "guide",
    reviewMode: "matters",
    show: "both",
    shortcutKeys: ["Ctrl", "Space"],
    permissions: { input: "ready", screen: "test", mic: "test" },
    packagedVoice: platform === "win32",
    voice: false,
    autoListen: false,
    sound: false,
    activityHistory: !step,
    startAtLoginAvailable: true,
  };
  window.galleryBlocked = [];
  const deny = (name) => {
    window.galleryBlocked.push(name);
    throw Error("Unexpected fixture operation: " + name);
  };
  for (const name of ["getUserMedia", "getDisplayMedia", "enumerateDevices"])
    if (navigator.mediaDevices) navigator.mediaDevices[name] = () => deny(name);
  window.sky = {
    on() {},
    send(name) {
      if (name !== "resize" && name !== "step") deny(name);
    },
    async invoke(name, op) {
      if (name === "settings") return settings;
      if (name === "setup" && op === "begin") return { step };
      if (name === "setup" && op === "checkWhisper") return false;
      if (name === "localModels")
        return [true, false].map((sees) => ({
          id: sees ? "example-vision" : "example-text",
          name: sees ? "Example vision model" : "Example text model",
          service: "Local server",
          address: "http://localhost:8080",
          sees,
        }));
      if (name === "onDevice" && op === "check")
        return {
          needs: { memory: 8, storage: 2 },
          memory: 16,
          storage: 64,
          done: 0,
          total: 1.9e9,
          supported: true,
        };
      if (name === "activity" && op === "list")
        return {
          rows: [
            ["Browser", "Choose option", "Completed", true],
            ["Desktop", "Scroll", "Sent", false],
            ["Workflow", "Run workflow", "Stopped", true],
          ].map(([category, action, outcome, reviewed], i) => ({
            category,
            action,
            outcome,
            reviewed,
            timestamp: Date.now() - (i + 1) * 60_000,
          })),
        };
      return deny(name);
    },
  };
}

const views = [
  ["welcome", "win32", "dark", "welcome", "Your computer, by voice"],
  ["choose-ai", "win32", "light", "ai", "Choose your AI"],
  ["collectiviq-setup", "win32", "dark", "ai", "Use CollectivIQ"],
  ["local-models", "win32", "light", "ai", "Models on this PC"],
  ["activity", "linux", "light", "", "Activity"],
  ["control-mode", "win32", "dark", "", "Control mode"],
  ["windows-setup", "win32", "dark", "shortcut", "Call it from anywhere"],
  ["linux-setup", "linux", "light", "mic", "Voice needs one more step"],
];

async function capture(browser, [name, platform, theme, step, title]) {
  const welcome = name === "welcome";
  const context = await browser.newContext({
    offline: true,
    serviceWorkers: "block",
    permissions: [],
    locale: "en-US",
    timezoneId: "UTC",
    viewport: step ? { width: 720, height: 596 } : { width: 352, height: 1000 },
    screen: { width: 1440, height: 1000 },
    deviceScaleFactor: 2,
    colorScheme: theme,
    reducedMotion: welcome ? "no-preference" : "reduce",
  });
  try {
    const errors = [];
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin && !url.search && files.has(url.pathname))
        return route.fulfill({ path: path.join(root, url.pathname) });
      errors.push("Unexpected asset: " + url.pathname);
      return route.abort();
    });
    await context.addInitScript(fixture, {
      platform,
      version,
      step,
      gateway: collectivIQGateway,
    });
    // Run the actual theme/motion preload; scope its two Electron bindings to that script only.
    await context.addInitScript({
      content: `((process, require) => {${appearance}\n})({isMainFrame:true}, () => ({ipcRenderer:{on(){}, sendSync(){return {appearance:"system"}}}}));`,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    const time = new Date("2026-12-01T10:30:00Z");
    if (welcome) await page.clock.pauseAt(time);
    else await page.clock.setFixedTime(time);
    await page.goto(`${origin}/app/${step ? "setup" : "bar"}.html`);
    const button = (label) => page.getByRole("button", { name: label });
    if (name === "collectiviq-setup") await button(/Use CollectivIQ/).click();
    if (name === "local-models") await button(/Keep it on this PC/).click();
    if (!step) {
      await page.locator("#bar").hover();
      await button("Settings").click();
      if (name === "activity") await button(/^Activity/).click();
    }
    const surface = page.locator(step ? "#win" : "#bar");
    const heading =
      name === "control-mode"
        ? page.getByLabel(title)
        : page.getByRole("heading", { name: title, exact: true });
    await heading.waitFor();
    if (name === "choose-ai")
      assert.match(await button(/Use CollectivIQ/).innerText(), /Recommended/);
    if (welcome) {
      // Advance the real demo to the full budget question while its voice ridge is visible.
      await page.clock.runFor(5800);
      const sample = page.locator(".sample");
      assert.equal(
        await sample.locator("span").innerText(),
        "Where did I go over budget?",
      );
      assert(await sample.locator("canvas").isVisible());
    }
    if (name === "collectiviq-setup") {
      assert.equal(
        await page.getByLabel("CollectivIQ Developer API key").inputValue(),
        "",
      );
      assert(await button("Connect").isDisabled());
    }
    if (name === "local-models")
      assert.equal(
        await page.getByRole("radio", { checked: true }).innerText(),
        "Example vision model\nLocal server (http://localhost:8080) · Picture support listed",
      );
    if (name === "activity") {
      await page.getByText(/^Workflow · Run workflow/).waitFor();
      assert.equal(await button(/^Export /).count(), 4);
      assert.equal(
        await page.getByRole("switch", { checked: true }).count(),
        1,
      );
    }
    if (name === "control-mode")
      assert.equal(await heading.inputValue(), "guide");
    if (name === "windows-setup")
      await page
        .getByText("Press Ctrl + Space together.", { exact: true })
        .waitFor();
    if (name === "linux-setup")
      assert(await button("Type for now").isEnabled());
    await page.mouse.move(1, 1);
    await page.evaluate(() => document.fonts.ready);
    const ready = await page.evaluate(
      ({ platform, step, theme }) => {
        const html = document.documentElement;
        return (
          html.dataset.theme === theme &&
          html.classList.contains(platform === "win32" ? "win" : "linux") &&
          document.fonts.check('14px "Inter"') &&
          (!step || document.fonts.check('30px "Zen Dots"')) &&
          [...document.images].every(
            (img) => img.complete && img.naturalWidth > 0,
          ) &&
          !/\/Users\/|\\Users\\|\/home\/|[\w.+-]+@[\w.-]+\.[a-z]+|undefined/i.test(
            document.body.innerText,
          )
        );
      },
      { platform, step, theme },
    );
    assert(
      ready,
      name + ": fonts, assets, platform, theme or privacy check failed",
    );
    const box = await surface.boundingBox();
    assert.equal(box.width, step ? 720 : 352);
    // Detail crop ends at an actual row boundary; never resize text or fabricate a native dropdown.
    if (name === "control-mode")
      box.height = Math.round(
        (await page.locator('[data-page="voice"]').boundingBox()).y - box.y,
      );
    const png = await page.screenshot({
      clip: box,
      animations: welcome ? "disabled" : "allow",
      omitBackground: true,
      caret: "hide",
    });
    assert.deepEqual(
      [...errors, ...(await page.evaluate(() => window.galleryBlocked))],
      [],
      name,
    );
    return png;
  } finally {
    await context.close();
  }
}

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-gallery-"));
  let browser;
  try {
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      args: ["--no-proxy-server", "--mute-audio"],
      env: {
        HOME: home,
        USERPROFILE: home,
        TMPDIR: home,
        TEMP: home,
        TMP: home,
        PATH: process.env.PATH,
        ...(process.env.SystemRoot && { SystemRoot: process.env.SystemRoot }),
      },
    });
    const shots = [];
    for (const view of views)
      shots.push([view[0], await capture(browser, view)]);
    fs.mkdirSync(output, { recursive: true });
    for (const [name, png] of shots) {
      fs.writeFileSync(path.join(output, name + ".png"), png);
      console.log(
        `${name}.png: ${png.readUInt32BE(16)} × ${png.readUInt32BE(20)}, ${png.length} bytes`,
      );
    }
    console.log(
      `Chromium ${browser.version()} on ${process.platform}; renderer fixtures only.`,
    );
  } finally {
    await browser?.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
