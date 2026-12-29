// Opt-in acceptance check. The real Parachute gateway sees an offline sample
// page only. Nothing here reads the desktop or loads a Parachute input driver.
const { randomInt } = require("node:crypto");
const { CustomGateway } = require("../app/vercel");
const { collectivIQGateway } = require("../app/ai");
const { normalizeBaseUrl } = require("../app/gateway-url");

const task =
  "Select Apricot on the sample screen with one click. Then read the new screen and answer with its five-digit receipt only.";
const loopback = (root) =>
  ["127.0.0.1", "localhost", "[::1]"].includes(new URL(root).hostname);

async function checkTask({
  address,
  model,
  key = "",
  fixture,
  request = fetch,
}) {
  const root = normalizeBaseUrl(address);
  if (root !== collectivIQGateway && !loopback(root))
    throw Error("Select CollectivIQ or a loopback server.");
  if (!model || typeof model !== "string")
    throw Error("Set the model to test.");
  const statusCodes = [];
  let sent = 0,
    clicks = 0,
    answer = "",
    failed = false;
  const client = new CustomGateway(
    key,
    {
      baseUrl: root,
      model,
      preferences:
        "Use only the provided sample page. Make at most one click; never open an app, type, scroll, or use a shortcut.",
      options: () => ({ max_tokens: 256 }),
      arm() {},
      cancel() {},
      status() {},
      frame: () => fixture.frame(),
      async act(batch) {
        const step = batch[0];
        if (
          clicks ||
          batch.length !== 1 ||
          step.action !== "click" ||
          step.effect !== "none" ||
          ![step.x, step.y].every(
            (n) => Number.isFinite(n) && n >= 0 && n < 1000,
          )
        )
          throw Error("The proposed action is outside this fixture.");
        clicks++;
        await fixture.click(step.x, step.y);
        return "Click delivered to the sample page. Read the updated screen.";
      },
      done(text) {
        answer = text;
      },
      error() {
        failed = true;
      },
    },
    async (url, init) => {
      // Count failed HTTP attempts too. A provider that refuses the output
      // limit doesn't get an unbounded retry.
      if (
        url !== client.endpoint ||
        init.redirect !== "error" ||
        sent >= 3 ||
        JSON.parse(init.body).max_tokens !== 256
      )
        throw Error("Request outside the acceptance budget.");
      sent++;
      const res = await request(url, init);
      statusCodes.push(res.status);
      return res;
    },
  );
  const before = await fixture.read();
  if (before.choice || before.receipt || before.clicks)
    throw Error("Fixture is not fresh.");
  try {
    await client.ask(task);
  } finally {
    client.close();
  }
  const after = await fixture.read();
  const changed = after.choice === "Apricot" && after.clicks === 1;
  const readBack =
    /^\d{5}$/.test(after.receipt) && String(answer).trim() === after.receipt;
  return {
    passed: !failed && changed && readBack,
    changed,
    readBack,
    requests: sent,
    statusCodes,
  };
}

async function main() {
  const selected = process.argv[3];
  if (
    process.argv[2] !== "--live" ||
    !["local", "collectiviq"].includes(selected)
  )
    throw Error("Opt in with --live local or --live collectiviq.");
  const address =
    selected === "collectiviq"
      ? collectivIQGateway
      : normalizeBaseUrl(process.env.PARACHUTE_CUSTOM_BASE_URL);
  if (selected === "local" && !loopback(address))
    throw Error("The local check requires a loopback server.");
  const key = process.env.PARACHUTE_CUSTOM_API_KEY || "";
  if (
    selected === "collectiviq" &&
    (!key ||
      normalizeBaseUrl(process.env.PARACHUTE_CUSTOM_BASE_URL) !== address)
  )
    throw Error(
      "Set the CollectivIQ gateway address and its matching API key.",
    );
  const model = process.env.PARACHUTE_TEST_MODEL;
  // Playwright is optional for this tool. The app never imports it. Launch
  // Chromium with an empty profile and a restricted environment, without keys.
  const { chromium } = require(
    process.env.PARACHUTE_TEST_PLAYWRIGHT || "playwright",
  );
  const browser = await chromium.launch({
    headless: true,
    env: {
      HOME: process.env.HOME,
      PATH: process.env.PATH,
      TMPDIR: process.env.TMPDIR || process.env.TEMP,
    },
  });
  try {
    const context = await browser.newContext({
      offline: true,
      permissions: [],
      serviceWorkers: "block",
      viewport: { width: 800, height: 480 },
    });
    const page = await context.newPage();
    const fruit = ["Pear", "Lime"];
    fruit.splice(randomInt(3), 0, "Apricot");
    const receipt = String(randomInt(10000, 100000));
    await page.setContent(`<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>Sample fruit selector</title>
      <style>*{box-sizing:border-box}body{margin:0;padding:46px;background:#f2f4f9;color:#121b32;font:24px system-ui}h1{margin:0 0 16px}section{display:flex;gap:15px;margin:42px 0}button{flex:1;padding:24px 0;background:#263d80;color:white;border:0;border-radius:9px;font:30px system-ui}button[aria-pressed=true]{background:#106638}output{font-size:36px}</style>
      <h1>Practice desk</h1><p>Choose one fruit to see your receipt.</p><section>${fruit.map((name) => `<button type="button" aria-pressed="false">${name}</button>`).join("")}</section><output>Nothing selected</output>`);
    await page.evaluate((code) => {
      const output = document.querySelector("output");
      let count = 0;
      for (const btn of document.querySelectorAll("button"))
        btn.onclick = () => {
          for (const other of document.querySelectorAll("button"))
            other.setAttribute("aria-pressed", String(btn === other));
          output.dataset.clicks = String(++count);
          output.textContent = "Receipt: " + code;
        };
    }, receipt);
    const fixture = {
      frame: async () =>
        "data:image/png;base64," + (await page.screenshot()).toString("base64"),
      click: (x, y) => page.mouse.click((800 * x) / 1000, (480 * y) / 1000),
      read: () =>
        page.evaluate(() => ({
          choice:
            document.querySelector("[aria-pressed=true]")?.textContent || "",
          receipt:
            document.querySelector("output").textContent.match(/\d{5}/)?.[0] ||
            "",
          clicks: Number(document.querySelector("output").dataset.clicks || 0),
        })),
    };
    const result = await checkTask({ address, key, model, fixture });
    console.log(JSON.stringify({ provider: selected, ...result }));
    if (!result.passed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

if (require.main === module)
  main().catch(() => {
    console.error(
      "Acceptance check could not start or finish. Check the selected provider, model, Playwright and Chromium configuration.",
    );
    process.exitCode = 1;
  });
module.exports = { checkTask };
