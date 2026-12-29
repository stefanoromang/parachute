const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, existsSync } = require("node:fs");
const { runInNewContext } = require("node:vm");
const path = require("node:path");

// Parachute wears CollectivIQ's colors and typefaces, and offers CollectivIQ
// first when somebody chooses an AI.
const root = path.join(__dirname, "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");
const brand = {
  pink: "#ff4fa0",
  magenta: "#e8398c",
  purple: "#8d3fbf",
  indigo: "#4b55d6",
  blue: "#2f7fe0",
};
const gateway = "https://api.prod.collectiviq.ai/v1";

test("the five brand colors are in the design, exactly", () => {
  const { color } = JSON.parse(read("design/tokens.json"));
  for (const [name, value] of Object.entries(brand))
    assert.equal(color["brand-" + name]?.$value, value, name);
});

test("nothing of the earlier blue is left in the design", () => {
  const { color } = JSON.parse(read("design/tokens.json"));
  const old = [
    "#1763e6",
    "#268bff",
    "#66d7ff",
    "#3844df",
    "#22365f",
    "#101c3a",
    "#1a2a4d",
    "#0a2350",
  ];
  const used = Object.entries(color)
    .filter(([name]) => !name.startsWith("$"))
    .filter(([, token]) =>
      old.some((hex) => token.$value.toLowerCase().startsWith(hex)),
    )
    .map(([name]) => name);
  assert.deepEqual(used, []);
});

// WCAG 2: how much lighter one color is than another, from 1 to 21.
const light = (hex) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
// A color with some see-through, laid over a solid one.
const over = (top, under) => {
  const alpha = top.length === 9 ? parseInt(top.slice(7), 16) / 255 : 1;
  return (
    "#" +
    [1, 3, 5]
      .map((i) =>
        Math.round(
          parseInt(top.slice(i, i + 2), 16) * alpha +
            parseInt(under.slice(i, i + 2), 16) * (1 - alpha),
        )
          .toString(16)
          .padStart(2, "0"),
      )
      .join("")
  );
};

test("words can be read on every surface they sit on", () => {
  const { color } = JSON.parse(read("design/tokens.json"));
  const of = (name) => color[name].$value;
  for (const surface of ["surface-top", "surface-bottom", "surface-solid"]) {
    const under = over(of(surface), "#000000");
    for (const [text, least] of [
      ["text", 7],
      ["text-2", 4.5],
      ["text-3", 4.5],
    ])
      assert.ok(
        contrast(over(of(text), under), under) >= least,
        `${text} on ${surface}: ${contrast(over(of(text), under), under).toFixed(2)}`,
      );
  }
  // White words on the big choice: the brand's own rule is a quarter of black
  // over the gradient, and then every stop passes.
  for (const [name, hex] of Object.entries(brand))
    assert.ok(
      contrast("#ffffff", over("#00000040", hex)) >= 4.5,
      `white on shaded ${name}`,
    );
});

test("the four typefaces come with the app, each with its license", () => {
  for (const file of [
    "ZenDots-Regular.woff2",
    "BrunoAce-Regular.woff2",
    "Inter-Latin.woff2",
    "IBMPlexMono-400-Latin.woff2",
    "IBMPlexMono-500-Latin.woff2",
    "ZenDots-OFL.txt",
    "BrunoAce-OFL.txt",
    "Inter-OFL.txt",
    "IBMPlexMono-OFL.txt",
  ])
    assert.ok(existsSync(path.join(root, "app/fonts", file)), file);
});

test("the typefaces are loaded from the app and from nowhere else", () => {
  const css = read("app/fonts.css");
  for (const family of ["Zen Dots", "Bruno Ace", "Inter", "IBM Plex Mono"])
    assert.match(css, new RegExp(`font-family:\\s*"${family}"`), family);
  assert.doesNotMatch(css, /https?:|\/\//);
  // The display faces have one weight. A made-up bold would smear them.
  assert.match(read("app/ui.css"), /font-synthesis:\s*none/);
  for (const page of ["setup.html", "bar.html", "menu.html", "coach.html"]) {
    const html = read("app/" + page);
    if (!/ui\.css/.test(html)) continue;
    assert.match(html, /fonts\.css/, page);
    // A font is a file of the app, so the page's own rule already allows it.
    assert.doesNotMatch(html, /font-src[^;"]*https?:/, page);
  }
});

// A page's own rule decides what it may load. One that asks for the typefaces
// and forbids them would fall back to a system face without a word.
test("every page that asks for the typefaces is allowed to load them", () => {
  for (const page of [
    "bar.html",
    "coach.html",
    "helper.html",
    "menu.html",
    "overlay.html",
    "setup.html",
    "controls/review.html",
  ]) {
    const html = read("app/" + page);
    if (!/fonts\.css/.test(html)) continue;
    const [, policy] =
      /Content-Security-Policy"\s+content="([^"]+)"/.exec(html) ?? [];
    assert.ok(policy, page + " has a policy");
    const rule = (name) =>
      policy
        .split(";")
        .map((part) => part.trim().split(/\s+/))
        .find(([key]) => key === name);
    const fonts = rule("font-src") ?? rule("default-src");
    assert.ok(fonts?.includes("'self'"), page + " may load its own fonts");
  }
});

test("the approval sheet still loads nothing but its own files", () => {
  // It shows what is about to be sent, paid or deleted. Its rule stays the
  // strictest in the app: nothing by default, and no source but the app.
  const html = read("app/controls/review.html");
  const [, policy] = /Content-Security-Policy"\s+content="([^"]+)"/.exec(html);
  assert.match(policy, /default-src 'none'/);
  for (const part of policy
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean)) {
    const [name, ...sources] = part.split(/\s+/);
    for (const source of sources)
      assert.ok(
        ["'none'", "'self'", "data:"].includes(source),
        `${name} allows ${source}`,
      );
    // Only pictures may come from data, for the preview of the target.
    if (sources.includes("data:")) assert.equal(name, "img-src");
  }
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|https?:|\*/);
});

test("the labels drawn over somebody's apps use the same typeface as the rest", () => {
  // The marks and labels on the screen are what people see most of Parachute.
  const css = read("app/label.css");
  assert.doesNotMatch(css, /font-family:\s*system-ui/);
  assert.match(css, /font-family:\s*var\(--font-ui\)/);
  const html = read("app/overlay.html");
  assert.match(html, /fonts\.css/);
  // fonts.css must come before the page's own styles, which use its faces.
  assert.ok(html.indexOf("fonts.css") < html.indexOf("label.css"));
});

test("headings use the display face and everything else uses Inter", () => {
  const { font } = JSON.parse(read("design/tokens.json"));
  assert.match(font.display.$value, /^"Zen Dots"/);
  assert.match(font.ui.$value, /^"Inter"/);
  assert.match(font.mono.$value, /^"IBM Plex Mono"/);
});

test("the icon is a parachute in the brand's colors", () => {
  const svg = read("assets/icon.svg");
  for (const [name, hex] of Object.entries(brand))
    assert.ok(svg.toLowerCase().includes(hex), name);
  assert.doesNotMatch(svg, /#1763e6|#268bff|#66d7ff/i);
  // A drawing only: nothing to run, nothing to fetch.
  assert.doesNotMatch(
    svg,
    /<script|<foreignObject|href=|https?:\/\/(?!www\.w3\.org)/i,
  );
  for (const file of ["assets/icon.png", "assets/tray.png"])
    assert.ok(existsSync(path.join(root, file)), file);
});

// The real setup page and the real scripts it loads, run without a window.
// Each element remembers what was put into it, so a screen can be read back.
async function page(
  prefs,
  answer = async () => ({}),
  entry = "setup",
  send = () => {},
) {
  let receive;
  const make = (tag) => {
    const node = {
      tag,
      children: [],
      attributes: {},
      style: { setProperty() {} },
      dataset: {},
      hidden: false,
      value: "",
      classList: {
        list: new Set(),
        add(...names) {
          for (const name of names) this.list.add(name);
        },
        remove(...names) {
          for (const name of names) this.list.delete(name);
        },
        toggle(name, on = !this.list.has(name)) {
          on ? this.list.add(name) : this.list.delete(name);
        },
        contains(name) {
          return this.list.has(name);
        },
      },
      get firstChild() {
        return this.children[0] ?? null;
      },
      get lastChild() {
        return this.children.at(-1) ?? null;
      },
      // Setting the words of a real element replaces everything inside it.
      set textContent(value) {
        this.children = value === "" || value == null ? [] : [String(value)];
      },
      get textContent() {
        return this.children.map(text).join("");
      },
      set className(value) {
        this.classList.list = new Set(
          String(value).split(/\s+/).filter(Boolean),
        );
      },
      get className() {
        return [...this.classList.list].join(" ");
      },
      setAttribute(name, value) {
        this.attributes[name] = String(value);
      },
      getAttribute(name) {
        return this.attributes[name] ?? null;
      },
      removeAttribute(name) {
        delete this.attributes[name];
      },
      // A real element knows what it is inside of.
      append(...nodes) {
        const added = nodes.flat().filter((n) => n != null && n !== false);
        for (const child of added)
          if (typeof child === "object") child.parentNode = this;
        this.children.push(...added);
      },
      replaceChildren(...nodes) {
        this.children = [];
        this.append(...nodes);
      },
      querySelector(selector) {
        return find(this, matcher(selector))[0] ?? null;
      },
      querySelectorAll(selector) {
        return find(this, matcher(selector));
      },
      addEventListener() {},
      getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0 }),
      // The sky is a drawing. Here it draws on nothing.
      getContext: () =>
        new Proxy(
          {},
          {
            get: (_, name) =>
              name === "canvas"
                ? { width: 720, height: 596 }
                : () => ({ addColorStop() {} }),
            set: () => true,
          },
        ),
      width: 720,
      height: 596,
      checkVisibility() {
        return !this.hidden && !this.parentNode?.hidden;
      },
      focus() {
        if (!this.disabled && this.checkVisibility())
          context.document.activeElement = this;
      },
      click() {
        return this.onclick?.({});
      },
    };
    return node;
  };
  // Enough of a selector for what these tests ask: a tag, a class, or both.
  const matcher = (selector) => (node) =>
    selector.split(",").some((one) => {
      if (one === '[role="radio"][aria-checked="true"]:enabled')
        return (
          node.getAttribute("role") === "radio" &&
          node.ariaChecked === "true" &&
          !node.disabled
        );
      const [, tag, cls] =
        /^\s*([a-z0-9]*)(?:\.([\w-]+))?\s*$/i.exec(one) ?? [];
      return (
        (tag || cls) &&
        (!tag || node.tag === tag) &&
        (!cls || node.classList?.contains(cls))
      );
    });
  const find = (node, wanted, found = []) => {
    if (!node || typeof node !== "object") return found;
    if (node.tag && wanted(node)) found.push(node);
    for (const child of node.children ?? []) find(child, wanted, found);
    return found;
  };
  const text = (node) =>
    node == null
      ? ""
      : typeof node !== "object"
        ? String(node)
        : [node.placeholder, ...(node.children ?? []).map(text)]
            .filter(Boolean)
            .join(" ");
  const byId = new Map();
  const calls = [];
  const context = {
    console,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    performance,
    URL,
    AbortSignal,
    ResizeObserver: class {
      observe() {}
    },
    navigator: { language: "en-US", languages: ["en-US"], clipboard: {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    getComputedStyle: () => ({ getPropertyValue: () => "" }),
    devicePixelRatio: 1,
    document: {
      documentElement: make("html"),
      body: make("body"),
      createElement: make,
      createElementNS: (_, tag) => make(tag),
      createTextNode: (value) => String(value),
      createTreeWalker: () => ({ nextNode: () => null }),
      getElementById(id) {
        if (!byId.has(id)) byId.set(id, make("div"));
        return byId.get(id);
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
      hasFocus: () => false,
      hidden: false,
    },
    addEventListener() {},
    sky: {
      on(fn) {
        receive = fn;
      },
      send,
      async invoke(name, ...args) {
        calls.push([name, ...args]);
        if (name === "settings") return prefs;
        if (name === "setup") return args[0] === "card" ? null : {};
        return answer(name, ...args);
      },
    },
  };
  context.window = context;
  context.globalThis = context;
  const scripts = [
    ...read(`app/${entry}.html`).matchAll(/<script[^>]*src="([^"]+)"/g),
  ];
  assert.ok(
    scripts.length >= (entry === "coach" ? 3 : 4),
    "The page loads its scripts",
  );
  for (const [, file] of scripts)
    runInNewContext(read("app/" + file), context, { filename: "app/" + file });
  // The page asks for its settings, then draws the first screen.
  await new Promise((done) => setTimeout(done, 5));
  const run = (code) => runInNewContext(code, context);
  return {
    view: byId.get("view"),
    get: (id) => byId.get(id),
    focused: () => context.document.activeElement,
    emit: (...args) => receive(...args),
    calls,
    text,
    find: (node, wanted) =>
      find(node, typeof wanted === "string" ? matcher(wanted) : wanted),
    go: (step) => run(`go(${JSON.stringify(step)})`),
    settle: () => new Promise((done) => setTimeout(done, 5)),
  };
}
const fresh = {
  platform: "darwin",
  locale: "en",
  permissions: { mic: "granted", input: "ready", screen: "ready" },
  models: {},
  configured: false,
  onboarded: false,
};

test("practice asks what the person saw; replies, notices and skips never confirm a task", async () => {
  const prefs = { ...fresh, shortcutKeys: [] };
  const coach = await page(prefs, undefined, "coach", (...args) =>
    setup.emit(...args),
  );
  const setup = await page(prefs, undefined, "setup", (...args) =>
    coach.emit(...args),
  );
  const title = () => coach.get("title").textContent;
  const buttons = () => coach.find(coach.get("row"), "button");
  const button = (label) => {
    const found = buttons().find(
      (b) => (b.getAttribute("aria-label") || b.textContent) === label,
    );
    assert.ok(found, `Missing ${label} on ${title()}`);
    return found;
  };
  setup.go("practice");
  const prompt = title();
  assert.match(prompt, /Turn on dark mode/);
  setup.emit("ended", "reply"); // An answer to something else in the bar.
  assert.equal(title(), "Did dark mode turn on?");
  assert.equal(buttons().at(-1).textContent, "Skip");
  const oldConfirmation = button("I saw it");
  button("Try again").click();
  assert.equal(title(), prompt);
  setup.emit("ended", "done");
  button("Skip").click();
  assert.match(title(), /make text bigger/);
  setup.emit("ended", "reply");
  assert.equal(title(), "Found the text size control?");
  oldConfirmation.click();
  assert.equal(title(), "Found the text size control?");
  button("I saw it").click();
  assert.equal(title(), "There it is");
  button("Back").click();
  assert.match(title(), /make text bigger/);
  button("Back").click();
  assert.equal(title(), prompt);
  button("Skip").click();
  button("Skip").click();
  assert.match(title(), /screenshots/);
  setup.emit("ended", "notice"); // Includes a declined move; nothing had to move.
  assert.equal(title(), "Did you see the move request?");
  button("Skip").click();
  assert.equal(
    setup.find(setup.view, "h1")[0].textContent,
    "Parachute is ready",
  );
  for (const renderer of [setup, coach])
    assert.ok(
      renderer.calls.every(([name]) => name === "settings" || name === "setup"),
    );
});

test("CollectivIQ is the big, recommended way to choose an AI", async () => {
  const { view, text, find, go } = await page(fresh);
  go("ai");
  const ways = find(view, ".way");
  assert.equal(ways.length, 4);
  const big = ways.filter((way) => way.classList.contains("big"));
  assert.equal(big.length, 1);
  assert.equal(ways[0], big[0], "It comes first");
  assert.match(text(big[0]), /Use CollectivIQ/);
  assert.match(text(big[0]), /Recommended/);
  assert.match(text(big[0]), /Developer API key/);
  // ChatGPT is still there for whoever wants it, as one of the small ones.
  assert.ok(ways.slice(1).some((way) => /ChatGPT/.test(text(way))));
  assert.doesNotMatch(text(big[0]), /ChatGPT/);
});

test("the CollectivIQ card carries the AI Solution logo, exactly as supplied", async () => {
  const { view, find, go } = await page(fresh);
  go("ai");
  const [big] = find(view, ".way").filter((way) =>
    way.classList.contains("big"),
  );
  const pictures = find(big, "img");
  assert.equal(pictures.length, 1);
  const file = pictures[0].getAttribute("src");
  assert.equal(file, "brand/ai-solution-logo-dark.png");
  // The title below it already says the name, so a reader hears it once.
  assert.equal(pictures[0].getAttribute("alt"), "");
  // Never redrawn or recolored: the same bytes as the artwork that was supplied.
  const { createHash } = require("node:crypto");
  assert.equal(
    createHash("sha256")
      .update(readFileSync(path.join(root, "app", file)))
      .digest("hex"),
    "8da767f23f19b43b9f7137238b6ab2d399e9cd2ed05d2f54afee56a68deaa40d",
  );
  // The other ways keep their plain icons. One logo on the screen.
  assert.equal(find(view, "img").length, 1);
});

test("Another key or server accepts a direct Claude key only after Continue, without replacing CollectivIQ on refusal", async () => {
  const original = {
    ...fresh,
    configured: true,
    onboarded: true,
    provider: "custom",
    customBaseUrl: gateway,
  };
  let accept = false;
  const { view, find, go, text, calls } = await page(
    original,
    async (name, choice) => {
      if (name === "connect" && !accept)
        throw Error("Check your Anthropic model and workspace access.");
      return { ...original, provider: choice?.connection };
    },
  );
  go("ai");
  await find(view, ".way")
    .find((row) => text(row).includes("Another key or server"))
    .click();
  await find(view, ".way")
    .find((row) => text(row).includes("Use an API key"))
    .click();
  const [field] = find(view, "input");
  field.value = "sk-ant-api03-fixture";
  field.oninput();
  assert.equal(field.type, "password");
  assert.match(text(view), /Only ever sent to Anthropic/);
  await find(view, ".md")
    .find((row) => text(row).includes("Claude Haiku"))
    .click();
  assert(
    !calls.some(([op]) => ["connect", "inspectServer", "account"].includes(op)),
  );
  const next = find(view, "button.btn").at(-1);
  await next.click();
  assert.match(text(view), /Not accepted/);
  accept = true;
  await next.click();
  assert.equal(field.value, "");
  const saved = calls.filter(([op]) => op === "connect");
  assert.equal(saved.length, 2);
  for (const [, choice] of saved)
    assert.deepEqual(JSON.parse(JSON.stringify(choice)), {
      connection: "anthropic",
      model: "claude-haiku-5-5",
      key: "sk-ant-api03-fixture",
    });
});

test("the logo is never shown larger than its file", () => {
  // 822 by 288 pixels. On a screen with two pixels per point, 411 wide at most.
  const css = read("app/setup.css");
  const [, width] =
    /\.way\.big > \.maker img \{[^}]*?\bwidth:\s*(\d+)px/.exec(css) ?? [];
  assert.ok(Number(width) > 0 && Number(width) <= 411, "width " + width);
});

test("the logo's holder has a name of its own", () => {
  // The welcome screen's big icon is .logo, placed by hand. A second thing
  // with that name would be lifted out of its card and land on the title.
  const css = read("app/setup.css");
  assert.equal([...css.matchAll(/(^|[\s,>])\.logo\s*\{/g)].length, 1);
  assert.doesNotMatch(read("app/setup.js"), /"span\.logo"/);
});

test("backing out of a model that is being tested connects nothing", async () => {
  let tested;
  const { view, text, find, go, calls, settle } = await page(fresh, (name) =>
    name === "localModels"
      ? Promise.resolve([qwen])
      : name === "inspectServer"
        ? new Promise((done) => (tested = done))
        : Promise.resolve(device),
  );
  go("local");
  await settle();
  find(view, "button.btn").at(-1).onclick({});
  await settle();
  // They change their mind while the test is still running.
  find(view, "button.link")
    .find((link) => /Download a small one/.test(text(link)))
    .onclick({});
  await settle();
  tested({ root: qwen.address, models: [{ id: qwen.id, sees: true }] });
  await settle();
  assert.equal(calls.filter(([name]) => name === "connect").length, 0);
  assert.match(text(view), /Qwen3-VL 2B/);
});

test("the CollectivIQ step already has the server, and asks only for the key", async () => {
  const { view, text, find, go } = await page(fresh);
  go("collectiviq");
  assert.match(text(find(view, "h1")[0]), /CollectivIQ/);
  const fields = find(view, "input").filter((field) => !field.hidden);
  assert.equal(fields.length, 1, "One box to fill in");
  // What they paste is hidden, like any password.
  assert.equal(fields[0].getAttribute("type"), "password");
  assert.match(fields[0].attributes["aria-label"], /Developer API key/);
  assert.match(fields[0].placeholder, /Paste.*Developer API key/);
  assert.match(text(view), /Settings → Developer Access → Create API key/);
  assert.match(text(view), /Developer API, not Standard/);
  // The address is shown, so they know where their screen goes. It isn't a box.
  assert.ok(text(view).includes("api.prod.collectiviq.ai"));
});

test("setup focus skips hidden and disabled inputs and falls back to the heading", async () => {
  const { view, find, go, focused } = await page(fresh);
  const replace = view.replaceChildren.bind(view);
  view.replaceChildren = (...nodes) => {
    replace(...nodes);
    const key = find(view, "input")[0];
    if (key) key.disabled = true;
  };
  go("collectiviq");
  assert.ok(focused() === find(view, "h1")[0]);
  go("server");
  assert.ok(focused() === find(view, "input")[1]);
});

test("only the fixed gateway offers internet advice when its address doesn't answer", async () => {
  for (const step of ["collectiviq", "server"]) {
    const { view, text, find, go } = await page(fresh, async () => {
      throw Error("No answer from this address.");
    });
    go(step);
    const [field] = find(view, "input").filter((node) => !node.hidden);
    field.value =
      step === "collectiviq" ? "synthetic" : "http://192.168.0.2:8080/v1";
    field.oninput();
    await find(view, "button.btn").at(-1).onclick();
    const message = text(find(view, ".from")[0]);
    if (step === "collectiviq") {
      assert.match(message, /CollectivIQ.*internet connection/);
      assert.doesNotMatch(message, /same network/);
    } else assert.match(message, /same network/);
  }
});

test("the key goes to CollectivIQ's own address and to no other", async () => {
  const { view, find, go, calls, settle } = await page(fresh, async (name) =>
    name === "inspectServer"
      ? { root: gateway, models: [{ id: "model-a", sees: true }] }
      : {},
  );
  go("collectiviq");
  const [key] = find(view, "input").filter((field) => !field.hidden);
  const next = find(view, "button.btn").at(-1);
  assert.equal(next.disabled, true, "Nothing to send yet");
  key.value = "sample-key";
  key.oninput({});
  assert.equal(next.disabled, false);
  await next.onclick({});
  await settle();
  const asked = calls.filter(([name]) => name === "inspectServer");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].slice(1, 3), [gateway, "sample-key"]);
});

test("Enter on a gateway key announces the list and focuses its selected usable model", async () => {
  const { view, get, find, go, focused, settle } = await page(
    fresh,
    async () => ({
      root: gateway,
      models: [
        { id: "text-only", sees: false },
        { id: "vision", sees: true },
      ],
    }),
  );
  go("collectiviq");
  const [key] = find(view, "input").filter((node) => !node.hidden);
  key.value = "synthetic";
  key.oninput();
  key.onkeydown({ key: "Enter" });
  await settle();
  assert.match(get("live").textContent, /Connected.*[Cc]hoose a model/);
  assert.ok(focused() === find(view, ".md")[1]);
});

test("a server without a model list focuses the visible name field", async () => {
  const { view, find, go, focused } = await page(fresh, async () => {
    throw Error(
      "This server didn’t list any models. Load one, or type its name.",
    );
  });
  go("server");
  const fields = find(view, "input");
  fields[0].value = "http://127.0.0.1:8080/v1";
  fields[0].oninput();
  await find(view, "button.btn").at(-1).click();
  assert.equal(fields[2].hidden, false);
  assert.ok(focused() === fields[2]);
});

test("a changed hidden address can't send the CollectivIQ key somewhere else", async () => {
  // The page tells them their screen goes to CollectivIQ. What is sent has to
  // be that address, whatever the hidden box holds by then.
  const { view, find, go, calls, settle } = await page(fresh, async (name) =>
    name === "inspectServer"
      ? { root: gateway, models: [{ id: "model-a", sees: true }] }
      : {},
  );
  go("collectiviq");
  const boxes = find(view, "input");
  const [key] = boxes.filter((field) => !field.hidden);
  const hidden = boxes.find((field) => field.hidden && field.value === gateway);
  assert.ok(hidden, "The address is in a hidden box");
  hidden.value = "https://elsewhere.example/v1";
  key.value = "sample-key";
  key.oninput({});
  await find(view, "button.btn").at(-1).onclick({});
  await settle();
  const asked = calls.filter(([name]) => name === "inspectServer");
  assert.equal(asked.length, 1);
  assert.equal(asked[0][1], gateway);
});

test("the status has a row of its own once the key box is put away", async () => {
  const { view, find, go, settle } = await page(fresh, async (name) =>
    name === "inspectServer"
      ? { root: gateway, models: [{ id: "model-a", sees: true }] }
      : {},
  );
  go("collectiviq");
  const [key] = find(view, "input").filter((field) => !field.hidden);
  key.value = "sample-key";
  key.oninput({});
  await find(view, "button.btn").at(-1).onclick({});
  await settle();
  // Connected: the box is hidden, and the status that sat on its right edge
  // would land on the line below if its row kept no height.
  assert.equal(key.hidden, true);
  const [row] = find(view, ".keyw");
  assert.ok(row.classList.contains("done"), "the row is marked as done");
  const css = read("app/setup.css");
  assert.match(css, /\.card \.keyw\.done \{[^}]*min-height:/);
});

test("the same holds for somebody's own server", async () => {
  const { view, find, go, settle } = await page(fresh, async (name) =>
    name === "inspectServer"
      ? { root: "http://127.0.0.1:11434/v1", models: [{ id: "m", sees: true }] }
      : {},
  );
  go("server");
  const [address] = find(view, "input").filter((field) => !field.hidden);
  address.value = "http://127.0.0.1:11434/v1";
  address.oninput({});
  await find(view, "button.btn").at(-1).onclick({});
  await settle();
  // Here the address stays in the row, so nothing collapses and nothing is marked.
  assert.equal(address.hidden, false);
  assert.equal(find(view, ".keyw")[0].classList.contains("done"), false);
});

test("saving CollectivIQ keeps the address and the model that was chosen", async () => {
  const { view, find, go, calls, settle } = await page(fresh, async (name) =>
    name === "inspectServer"
      ? { root: gateway, models: [{ id: "model-a", sees: true }] }
      : name === "connect"
        ? { ...fresh, configured: true, provider: "custom" }
        : {},
  );
  go("collectiviq");
  const [key] = find(view, "input").filter((field) => !field.hidden);
  key.value = "sample-key";
  key.oninput({});
  const next = find(view, "button.btn").at(-1);
  await next.onclick({});
  await settle();
  await next.onclick({});
  await settle();
  const saved = calls.filter(([name]) => name === "connect");
  assert.equal(saved.length, 1);
  // Copied out of the page first: an object made there is of another realm.
  assert.deepEqual(JSON.parse(JSON.stringify(saved[0][1])), {
    connection: "custom",
    model: "model-a",
    key: "sample-key",
    address: gateway,
  });
});

for (const outcome of ["pass", "inconclusive", "unavailable", "stale"])
  test(`Continue checks only the untested CollectivIQ selection: ${outcome}`, async () => {
    const { inspectServer } = require("../app/connections");
    const ids = ["a", "b", "c", "d", "e", "f"];
    const pending = Promise.withResolvers();
    const probed = [];
    const picture = (content) =>
      Response.json({ choices: [{ message: { content } }] });
    const request = async (url, init) => {
      assert.equal(init.headers.Authorization, "Bearer sample-key");
      if (!init.body) {
        assert.equal(url, gateway + "/models");
        return Response.json({ data: ids.map((id) => ({ id })) });
      }
      assert.equal(url, gateway + "/chat/completions");
      const { model } = JSON.parse(init.body);
      probed.push(model);
      return model === "e" ? pending.promise : picture("red blue");
    };
    const { view, find, go, calls } = await page(
      fresh,
      (op, root, key, model) =>
        op === "inspectServer"
          ? inspectServer(root, key, request, model)
          : fresh,
    );
    go("collectiviq");
    const [key] = find(view, "input").filter((node) => !node.hidden);
    key.value = "sample-key";
    key.oninput();
    const next = find(view, "button.btn").at(-1);
    await next.click();
    const rows = find(view, ".md");
    assert.match(rows[4].textContent, /Not tested yet/);
    await rows[4].click();
    assert.deepEqual(probed, ["a", "b", "c", "d"]);
    const saving = next.click();
    const saves = () =>
      calls
        .filter(([op]) => op === "connect")
        .map(([, choice]) => [choice.address, choice.model, choice.key]);
    assert.deepEqual(saves(), []);
    assert.deepEqual(probed, ["a", "b", "c", "d", "e"]);
    if (outcome === "stale") await rows[5].click();
    pending.resolve(
      outcome === "unavailable"
        ? new Response(null, { status: 503 })
        : picture(outcome === "inconclusive" ? "unsure" : "red blue"),
    );
    await saving;
    assert.deepEqual(
      saves(),
      outcome === "pass" ? [[gateway, "e", "sample-key"]] : [],
    );
    if (outcome === "inconclusive")
      assert.match(find(view, ".md")[4].textContent, /Can’t see pictures/);
    if (outcome === "unavailable") assert.equal(next.textContent, "Try again");
    if (outcome === "stale") assert.equal(rows[5].ariaChecked, "true");
  });

test("an explicitly named custom model with uncertain vision keeps its warning and needs no second probe", async () => {
  const root = "https://gateway.example.com/v1";
  const { view, find, go, calls } = await page(
    fresh,
    (op, address, key, name) => {
      if (op !== "inspectServer") return fresh;
      if (!name)
        throw Error(
          "This server didn’t list any models. Load one, or type its name.",
        );
      return { root, models: [{ id: name, sees: null, named: true }] };
    },
  );
  go("server");
  const [address, , named] = find(view, "input");
  const next = find(view, "button.btn").at(-1);
  address.value = root;
  address.oninput();
  await next.click();
  named.value = "custom-id";
  named.oninput();
  await next.click();
  assert.match(
    find(view, ".md")[0].textContent,
    /It answers, but may not see pictures/,
  );
  assert.ok(!calls.some(([op]) => op === "connect"));
  await next.click();
  assert.deepEqual(
    calls.filter(([op]) => op === "inspectServer").map((call) => call[3]),
    ["", "custom-id"],
  );
  assert.equal(calls.find(([op]) => op === "connect")[1].model, "custom-id");
});

// What the app says about the model it can download, before any download.
const device = {
  supported: true,
  memory: 16,
  storage: 100,
  needs: { memory: 8, storage: 3 },
  have: false,
  state: "idle",
  done: 0,
  total: require("../app/on-device").total,
};
const qwen = {
  id: "qwen4:35b",
  name: "Qwen4 35B",
  service: "Splash",
  address: "http://127.0.0.1:8081/v1",
  sees: true,
  acts: true,
};

test("a model already on this computer is offered before any download", async () => {
  const { view, text, find, go, settle } = await page(fresh, async (name) =>
    name === "localModels" ? [qwen] : {},
  );
  go("local");
  await settle();
  assert.match(text(view), /Qwen4 35B/);
  assert.match(text(view), /OpenCode/);
  assert.match(text(view), /sample picture/i);
  assert.match(text(view), /server.*can forward/i);
  assert.doesNotMatch(text(view), /your screen and voice stay here/i);
  assert.match(text(find(view, ".md")[0]), /picture support listed/i);
  assert.doesNotMatch(text(view), /can see your screen|already on this Mac/i);
  assert.match(text(find(view, "button.btn").at(-1)), /Use this model/);
  assert.doesNotMatch(text(view), /1\.9 GB/);
});

test("same-ID local choices probe and save only their selected server, ignoring stale results", async () => {
  const other = { ...qwen, address: "http://127.0.0.1:8082/v1", sees: false };
  const probes = [];
  const { view, find, go, calls, settle } = await page(
    fresh,
    async (name, address) => {
      if (name === "localModels") return [qwen, other];
      if (name === "inspectServer") {
        const pending = Promise.withResolvers();
        probes.push({ address, ...pending });
        return pending.promise;
      }
      return name === "connect" ? fresh : device;
    },
  );
  go("local");
  await settle();
  const [a, b] = find(view, ".md");
  const use = find(view, "button.btn").at(-1);
  const saved = () =>
    calls
      .filter(([name]) => name === "connect")
      .map(([, choice]) => choice.address);
  const result = (root) => ({ root, models: [{ id: qwen.id, sees: true }] });
  assert.deepEqual([a.ariaChecked, b.ariaChecked], ["true", "false"]);
  assert.ok(a.textContent.includes(qwen.address));
  assert.ok(b.textContent.includes(other.address));
  assert.match(b.textContent, /picture support not listed/i);
  const first = use.click();
  await b.click();
  const second = use.click();
  await a.click();
  const third = use.click();
  assert.deepEqual(
    probes.map((p) => p.address),
    [qwen.address, other.address, qwen.address],
  );
  probes[0].resolve(result(qwen.address)); // A → B → A: same selection, obsolete check.
  await first;
  probes[1].reject(Error("No answer from this address."));
  await second;
  assert.deepEqual(saved(), []);
  assert.equal(use.disabled, true);
  await b.click();
  const last = use.click();
  assert.equal(probes[3].address, other.address);
  probes[3].resolve(result(other.address));
  await last;
  probes[2].resolve(result(qwen.address));
  await third;
  assert.deepEqual(saved(), [other.address]);
});

test("an inconclusive local picture test keeps the current AI and offers a retry", async () => {
  const { view, text, find, go, calls, settle } = await page(
    fresh,
    async (name) =>
      name === "localModels"
        ? [qwen]
        : name === "inspectServer"
          ? {
              root: qwen.address,
              models: [{ id: qwen.id, sees: null, named: true }],
            }
          : device,
  );
  go("local");
  await settle();
  const use = find(view, "button.btn").at(-1);
  await use.click();
  assert.match(text(view), /didn’t pass the picture test/);
  assert.equal(use.textContent, "Try again");
  assert.equal(use.disabled, false);
  assert.ok(!calls.some(([name]) => name === "connect"));
});

test("choosing it tests its own server, then saves it without a key", async () => {
  const { view, find, go, calls, settle } = await page(fresh, async (name) =>
    name === "localModels"
      ? [qwen]
      : name === "inspectServer"
        ? { root: qwen.address, models: [{ id: qwen.id, sees: true }] }
        : name === "connect"
          ? { ...fresh, configured: true, provider: "custom" }
          : {},
  );
  go("local");
  await settle();
  await find(view, "button.btn").at(-1).onclick({});
  await settle();
  const asked = calls.filter(([name]) => name === "inspectServer");
  assert.deepEqual(JSON.parse(JSON.stringify(asked)), [
    ["inspectServer", qwen.address, "", qwen.id],
  ]);
  const saved = calls.filter(([name]) => name === "connect");
  assert.deepEqual(JSON.parse(JSON.stringify(saved[0][1])), {
    connection: "custom",
    model: qwen.id,
    key: "",
    address: qwen.address,
  });
});

test("a model whose server is off says so, and saves nothing", async () => {
  const { view, text, find, go, calls, settle } = await page(
    fresh,
    async (name) => {
      if (name === "localModels") return [qwen];
      if (name === "inspectServer") throw Error("No answer from this address.");
      return {};
    },
  );
  go("local");
  await settle();
  await find(view, "button.btn").at(-1).onclick({});
  await settle();
  assert.match(text(view), /Check that the local server is running/);
  assert.equal(calls.filter(([name]) => name === "connect").length, 0);
});

test("with nothing found, the download is offered as before", async () => {
  const { view, text, go, settle } = await page(fresh, async (name) =>
    name === "localModels" ? [] : device,
  );
  go("local");
  await settle();
  assert.match(text(view), /Qwen3-VL 2B/);
  assert.match(text(view), /1\.9 GB/);
});

test("the download is on screen at once, while the search for models still runs", async () => {
  let found;
  const { view, text, go, settle } = await page(fresh, (name) =>
    name === "localModels"
      ? new Promise((done) => (found = done))
      : Promise.resolve(device),
  );
  go("local");
  await settle();
  // Nobody waits for the search: what they came for is already there.
  assert.match(text(view), /Qwen3-VL 2B/);
  found([qwen]);
  await settle();
  assert.match(text(view), /Qwen4 35B/);
});

test("a search that ends after they left the step changes nothing", async () => {
  let found;
  const { view, text, go, settle } = await page(fresh, (name) =>
    name === "localModels"
      ? new Promise((done) => (found = done))
      : Promise.resolve(device),
  );
  go("local");
  await settle();
  go("ai");
  found([qwen]);
  await settle();
  assert.match(text(view), /Use CollectivIQ/);
  assert.doesNotMatch(text(view), /Qwen4 35B/);
});

test("once a download has started, a model found later doesn't replace it", async () => {
  let found;
  const { view, text, find, go, settle, calls } = await page(
    fresh,
    (name, action) =>
      name === "localModels"
        ? new Promise((done) => (found = done))
        : Promise.resolve(
            action === "download"
              ? { ...device, state: "getting", done: 1 }
              : device,
          ),
  );
  go("local");
  await settle();
  const download = find(view, "button.btn").at(-1);
  assert.equal(text(download), "Download", text(view));
  assert.equal(download.disabled, false);
  await download.onclick({});
  await settle();
  assert.deepEqual(
    calls.filter(([name]) => name === "onDevice").map(([, action]) => action),
    ["check", "download"],
  );
  found([qwen]);
  await settle();
  assert.doesNotMatch(text(view), /Use this model/);
});

test("an answer that isn't a list of models is never shown as one", async () => {
  for (const answer of [
    { state: "none", needs: {}, length: 3 },
    "qwen",
    [null, 3, {}, { id: 7, address: "http://127.0.0.1:1/v1" }],
  ]) {
    const { view, text, go, settle } = await page(fresh, async (name) =>
      name === "localModels" ? answer : device,
    );
    go("local");
    await settle();
    assert.match(text(view), /Qwen3-VL 2B/, JSON.stringify(answer));
    assert.doesNotMatch(text(view), /Use this model/);
  }
});

test("the download's late news can't draw over a model that was found", async () => {
  // The download screen asks for its state too. Its answer arrives after the
  // found model is on screen, and must not put the download back.
  let state;
  const { view, text, go, settle } = await page(fresh, (name) =>
    name === "localModels"
      ? Promise.resolve([qwen])
      : new Promise((done) => (state = done)),
  );
  go("local");
  await settle();
  assert.match(text(view), /Use this model/);
  state(device);
  await settle();
  assert.match(text(view), /Use this model/);
  assert.doesNotMatch(text(view), /Enough memory/);
});

test("no screen promises a download to somebody who needs none", async () => {
  const { view, text, find, go, settle } = await page(fresh, async (name) =>
    name === "localModels" ? [qwen] : device,
  );
  go("ai");
  const here = find(view, ".way").find((way) => /Keep it on/.test(text(way)));
  assert.doesNotMatch(text(here), /download/i);
  go("local");
  await settle();
  assert.doesNotMatch(text(find(view, ".copy")[0]), /download/i);
});

test("Settings offers CollectivIQ first too, and opens its own step", () => {
  const settings = read("app/settings.js");
  const ways = [...settings.matchAll(/setup\("(\w+)"\)/g)].map(
    ([, step]) => step,
  );
  assert.equal(ways[0], "collectiviq");
  assert.ok(ways.includes("local") && ways.includes("chatgpt"));
  // Every step that Settings can open is one the main process knows.
  const { steps } = require("../app/setup-window");
  assert.deepEqual(
    ways.filter((step) => !steps.includes(step)),
    [],
  );
});

test("only setup can ask for the models found here", () => {
  const preload = read("app/setup-preload.js");
  assert.match(preload, /"localModels"/);
  // The bar and the pages it shows have no such call.
  assert.doesNotMatch(read("app/preload.js"), /localModels/);
});

// Somebody who chose CollectivIQ should be told CollectivIQ, wherever the app
// names their AI. "Your server" is for a server of their own.
test("a connection to CollectivIQ's address is called CollectivIQ", () => {
  const { serviceName } = require("../app/ai");
  assert.equal(serviceName("custom", gateway), "CollectivIQ");
  assert.equal(serviceName("custom", gateway + "/"), "CollectivIQ");
  assert.equal(
    serviceName("custom", "http://127.0.0.1:8081/v1"),
    "Your server",
  );
  assert.equal(serviceName("custom", ""), "Your server");
  assert.equal(serviceName("custom"), "Your server");
  // Nothing else changes its name.
  assert.equal(serviceName("chatgpt", gateway), "ChatGPT");
  assert.equal(serviceName("here"), "On-device AI");
});

test("only CollectivIQ's own address gets its name", () => {
  const { serviceName } = require("../app/ai");
  for (const address of [
    "https://api.prod.collectiviq.ai.example.com/v1",
    "https://example.com/api.prod.collectiviq.ai/v1",
    "http://api.prod.collectiviq.ai/v1",
    "https://api.prod.collectiviq.ai:8443/v1",
    "https://user@api.prod.collectiviq.ai/v1",
    "https://evil.example/?https://api.prod.collectiviq.ai/v1",
    "not an address",
  ])
    assert.equal(serviceName("custom", address), "Your server", address);
});

test("Settings calls it CollectivIQ and doesn't show a raw address for it", async () => {
  const settings = read("app/settings.js");
  // Every place that names the current AI passes the address along.
  const bare = [...settings.matchAll(/serviceName\(prefs\.provider\)/g)].length;
  assert.equal(bare, 0, "serviceName(prefs.provider) without the address");
  assert.match(
    settings,
    /serviceName\(prefs\.provider, prefs\.customBaseUrl\)/,
  );
});

test("setup names it the same way", () => {
  const setup = read("app/setup.js");
  assert.equal(
    [...setup.matchAll(/serviceName\(prefs\.provider\)/g)].length,
    0,
  );
});

test("when CollectivIQ refuses a key or can't be reached, the message names CollectivIQ", () => {
  const { trouble } = require("../app/trouble");
  const tr = (text, values = {}) =>
    text.replace(/\{([a-z]+)\}/g, (_, key) => values[key] ?? "");
  const about = (message, address) =>
    JSON.stringify(
      trouble(message, {
        connection: "custom",
        platform: "darwin",
        tr,
        address,
      }),
    );
  for (const message of ["Check your API key.", "fetch failed"]) {
    assert.match(about(message, gateway), /CollectivIQ/, message);
    assert.doesNotMatch(about(message, gateway), /Your server/, message);
    // A server of their own is still called that.
    assert.match(about(message, "http://127.0.0.1:8081/v1"), /Your server/);
  }
});

test("a refused CollectivIQ key is pasted again on CollectivIQ's own step", () => {
  // The general key page works out the company from the key, and could send
  // a CollectivIQ key to one of them. It goes back where its address is fixed.
  const { trouble } = require("../app/trouble");
  const tr = (text) => text;
  const page = (address) =>
    trouble("Check your API key.", {
      connection: "custom",
      platform: "darwin",
      tr,
      address,
    }).right.act;
  assert.equal(page(gateway), "setup:collectiviq");
  assert.equal(page("http://127.0.0.1:8081/v1"), "setup:server");
  // And a key of one of the companies still goes to the general page.
  assert.equal(
    trouble("Check your API key.", {
      connection: "openai",
      platform: "darwin",
      tr,
    }).right.act,
    "setup:key",
  );
});

test("the main process knows the CollectivIQ step by name", () => {
  const { steps } = require("../app/setup-window");
  assert.ok(steps.includes("collectiviq"));
});
