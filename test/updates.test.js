const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Updates,
  findUpdate,
  installsItself,
  verifyManifest,
} = require("../app/updates");
const { translate } = require("../app/i18n");
const { setOption } = require("../app/options");
const release = (version, ...names) => ({
  tag_name: "v" + version,
  assets: names.map((name) => ({
    name: name.startsWith("latest")
      ? name
      : "Parachute-" + version + "-" + name,
    state: "uploaded",
  })),
});
const mac = release("0.10.1", "mac-arm64.zip", "latest-mac.yml");
const manifest = {
  version: "0.10.1",
  files: [
    {
      url: "Parachute-0.10.1-mac-arm64.zip",
      sha512: Buffer.alloc(64).toString("base64"),
    },
  ],
};
test("updates select the newest stable platform and architecture, even for split releases", () => {
  const list = [
    { ...mac, draft: true, tag_name: "v1.0.0" },
    { ...mac, prerelease: true, tag_name: "v2.0.0" },
    release("4.0.0-beta", "mac-arm64.zip"),
    release("0.9.9", "mac-arm64.zip"),
    mac,
    release(
      "0.9.1",
      "win-x64-Setup.exe",
      "latest.yml",
      "linux-x64.AppImage",
      "latest-linux.yml",
    ),
  ];
  const latest = (os, arch = "x64", version = "0.8.3") =>
    findUpdate(list, version, os, arch);
  assert.equal(latest("darwin", "arm64").version, "0.10.1");
  assert.equal(latest("darwin"), undefined);
  assert.equal(latest("darwin", "arm64", "0.10.1"), undefined);
  assert.equal(latest("win32").version, "0.9.1");
  assert.ok(latest("linux").automatic);
  assert.equal(latest("linux", "arm64"), undefined);
  assert.equal(latest("win32", "x64", "1.0.1"), undefined);
  assert.equal(
    findUpdate([release("0.8.8", "linux-x64.tar.gz")], "0.8.0", "linux", "x64")
      .automatic,
    false,
  );
});
test("manifest must match the selected version, filename and SHA-512 format", () => {
  const target = findUpdate([mac], "0.6.1", "darwin", "arm64");
  verifyManifest(manifest, target);
  for (const bad of [
    { version: "1.0.0" },
    { files: [] },
    { files: [{ ...manifest.files[0], sha512: "" }] },
    {
      files: [
        ...manifest.files,
        {
          url: "https://example.org/foo.zip",
          sha512: manifest.files[0].sha512,
        },
      ],
    },
  ])
    assert.throws(() => verifyManifest({ ...manifest, ...bad }, target));
});

test("findUpdate skips malformed releases without aborting the check", () => {
  const found = findUpdate(
    [
      null,
      { tag_name: "v9.0.0" },
      { tag_name: "v9.1.0", assets: null },
      { tag_name: "v9.2.0", assets: [null, { state: "uploaded", name: 123 }] },
      mac,
    ],
    "0.6.2",
    "darwin",
    "arm64",
  );
  assert.equal(found.version, "0.10.1");
});

test("verifyManifest throws a manifest error for non-array or null-entry files", () => {
  const target = findUpdate([mac], "0.6.1", "darwin", "arm64");
  for (const bad of [
    { files: "not-an-array" },
    { files: {} },
    { files: [manifest.files[0], null] },
  ])
    assert.throws(
      () => verifyManifest({ ...manifest, ...bad }, target),
      /manifest does not match/,
    );
});

const catalog =
  "https://api.github.com/repos/stefanoromang/parachute/releases?per_page=30";
const releasePage =
  "https://github.com/stefanoromang/parachute/releases/latest";

function fixture({
  respond = () => Response.json([mac]),
  answer = () => false,
  open = () => {},
  packaged = true,
  ...options
} = {}) {
  const requests = [],
    prompts = [],
    opened = [],
    progress = [],
    engines = [];
  const client = new Updates({
    app: { getVersion: () => "0.6.2", isPackaged: packaged },
    platform: "darwin",
    arch: "arm64",
    progress: (text) => progress.push(text),
    request: async (url, init) => {
      requests.push({ url, ...init });
      return respond();
    },
    ask: async (prompt) => {
      prompts.push(prompt);
      return answer(prompt);
    },
    shell: {
      openExternal: async (url) => {
        opened.push(url);
        return open();
      },
    },
    // Even when an installer would have been available, do not initialize it.
    installs: () => true,
    engine: () => {
      engines.push("engine");
      throw Error("Unexpected updater");
    },
    ...options,
  });
  return { client, requests, prompts, opened, progress, engines };
}

test("no copy, including a writable installation, can replace itself", () => {
  for (const [platform, execPath] of [
    ["darwin", "/Applications/Parachute.app/Contents/MacOS/Parachute"],
    ["darwin", "/Volumes/Parachute/Parachute.app/Contents/MacOS/Parachute"],
    ["win32", "C:\\Programs\\Parachute\\Parachute.exe"],
    ["win32", "C:\\Downloads\\Parachute\\Parachute.exe"],
    ["linux", "/opt/Parachute"],
  ]) {
    assert.equal(
      installsItself({
        platform,
        execPath,
        env: { APPIMAGE: "/apps/Parachute.AppImage" },
        exists: () => true,
        writable: () => true,
      }),
      false,
      execPath,
    );
  }
});

test("startup and a legacy background check never contact GitHub or schedule work", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  for (const choice of [true, false, undefined, "true"]) {
    const { client, requests, prompts, opened, engines } = fixture();
    client.schedule(choice);
    t.mock.timers.tick(30_000);
    await new Promise(setImmediate);
    t.mock.timers.tick(24 * 60 * 60 * 1000);
    await new Promise(setImmediate);
    await client.check(false);
    await client.check();
    await client.check("true");
    assert.deepEqual(requests, [], String(choice));
    assert.deepEqual(
      [client.launchTimer, client.timer],
      [undefined, undefined],
    );
    assert.deepEqual([prompts, opened, engines], [[], [], []]);
  }
});

test("a stale Settings page cannot re-enable automatic updates", () => {
  assert.throws(
    () => setOption({ automaticUpdates: false }, "automaticUpdates", true),
    /setting/,
  );
});

test("only a compatible new release offers the fixed GitHub page, never the installer", async () => {
  for (const packaged of [false, true]) {
    for (const consent of [false, "yes", true]) {
      const { client, requests, prompts, opened, progress, engines } = fixture({
        packaged,
        respond: () =>
          Response.json([
            { ...mac, html_url: "https://example.org/other" },
            release("11.0.0", "win-x64-Setup.exe"),
            { ...release("12.0.0", "mac-arm64.zip"), prerelease: true },
          ]),
        answer: () => consent,
      });
      const version = await client.check(true);
      assert.deepEqual(
        prompts.map((p) => p.action),
        ["View release"],
      );
      assert.match(prompts[0].title, /0\.10\.1/);
      assert.match(prompts[0].text, /0\.6\.2/);
      assert.match(prompts[0].text, /GitHub/);
      assert.deepEqual(
        requests.map((r) => r.url),
        [catalog],
      );
      assert.equal(requests[0].redirect, "error");
      assert.equal(requests[0].credentials, "omit");
      assert.deepEqual(Object.keys(requests[0].headers).sort(), [
        "Accept",
        "User-Agent",
      ]);
      assert.deepEqual(opened, consent === true ? [releasePage] : []);
      assert.deepEqual(engines, []);
      assert.equal(version, "0.10.1");
      assert.deepEqual(progress, ["Checking for updates…", ""]);
    }
  }
});

test("only the current catalog counts, not an earlier ready or waiting offer", async () => {
  const { client, prompts, requests, opened, engines } = fixture({
    respond: () =>
      Response.json([
        release("0.6.2", "mac-arm64.dmg"),
        release("1.0.0", "linux-x64.tar.gz"),
      ]),
    answer: () => true,
  });
  client.offer = client.ready = { version: "99.0.0", automatic: true };
  assert.equal(await client.check(true), undefined);
  assert.deepEqual(
    requests.map((r) => r.url),
    [catalog],
  );
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].title, /up to date/);
  assert.match(prompts[0].text, /0\.6\.2.*compatible/);
  assert.ok(!prompts[0].action);
  assert.deepEqual([opened, engines], [[], []]);
});

test("a failed catalog check is not up to date and never offers a page or retries itself", async () => {
  for (const failure of [
    () => {
      throw Error("offline");
    },
    () => new Response(null, { status: 503 }),
    () => Response.json({ invalid: true }),
  ]) {
    let offline = true;
    const { client, prompts, requests, opened } = fixture({
      respond: () => (offline ? failure() : Response.json([])),
      answer: () => true,
    });
    await client.check(true);
    assert.equal(requests.length, 1);
    assert.equal(prompts.length, 1);
    assert.match(prompts[0].title, /couldn’t check/i);
    assert.match(prompts[0].text, /GitHub.*try again/i);
    assert.ok(!prompts[0].action);
    assert.deepEqual(opened, []);
    offline = false;
    await client.check(true);
    assert.equal(requests.length, 2);
    assert.match(prompts[1].title, /up to date/);
  }
});

test("a browser failure is reported without a second launch", async () => {
  const { client, opened, prompts } = fixture({
    answer: () => true,
    open: () => {
      throw Error("no browser");
    },
  });
  await client.check(true);
  assert.deepEqual(opened, [releasePage]);
  assert.match(prompts[1].title, /couldn’t open/i);
  assert.ok(prompts[1].text.includes(releasePage));
  assert.ok(!prompts[1].action);
});

test("overlapping checks share the lookup and the pending decision", async () => {
  const catalogResult = Promise.withResolvers();
  const answer = Promise.withResolvers();
  const { client, prompts, requests, opened } = fixture({
    respond: () => catalogResult.promise,
    answer: () => answer.promise,
  });
  const first = client.check(true);
  const duringLookup = client.check(true);
  catalogResult.resolve(Response.json([mac]));
  await new Promise(setImmediate);
  const duringPrompt = client.check(true);
  assert.equal(prompts.length, 1);
  assert.deepEqual(opened, []);
  answer.resolve(true);
  assert.deepEqual(
    await Promise.all([first, duringLookup, duringPrompt]),
    Array(3).fill("0.10.1"),
  );
  assert.equal(requests.length, 1);
  assert.deepEqual(opened, [releasePage]);
});

test("Chinese update prompts preserve version numbers and the choice to defer", async () => {
  for (const [locale, view] of [
    ["zh-Hans", "查看版本"],
    ["zh-Hant", "檢視版本"],
  ]) {
    const { client, prompts, opened } = fixture({
      tr: (s, v) => translate(locale, s, v),
    });
    await client.check(true);
    assert.equal(prompts[0].action, view);
    assert.match(prompts[0].title, /Parachute 0\.10\.1/);
    assert.match(prompts[0].text, /0\.6\.2/);
    assert.deepEqual(opened, []);
  }
});
