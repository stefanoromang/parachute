const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { localModels, configFiles } = require("../app/opencode-models");

// Somebody who runs a model on this computer for OpenCode can use the same
// one in Parachute. Only the server on this computer is offered from there,
// and a key in that file is never read.
function config(t, body, name = "opencode.json") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "parachute-opencode-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, name);
  fs.writeFileSync(
    file,
    typeof body === "string" ? body : JSON.stringify(body),
  );
  return file;
}
const sees = { modalities: { input: ["text", "image"], output: ["text"] } };
const local = {
  npm: "@ai-sdk/openai-compatible",
  name: "Splash",
  options: { baseURL: "http://127.0.0.1:8081/v1", apiKey: "sample-local-key" },
  models: { "qwen4:35b": { name: "Qwen4 35B", tool_call: true, ...sees } },
};

test("a model on this computer is found, with its name and its server", (t) => {
  const file = config(t, { provider: { splash: local } });
  assert.deepEqual(localModels([file]), [
    {
      id: "qwen4:35b",
      name: "Qwen4 35B",
      service: "Splash",
      address: "http://127.0.0.1:8081/v1",
      sees: true,
      acts: true,
    },
  ]);
});

test("a server that isn't on this computer is never offered from that file", (t) => {
  const elsewhere = (baseURL) => ({ ...local, options: { baseURL } });
  const file = config(t, {
    provider: {
      cloud: elsewhere("https://api.example.com/v1"),
      lan: elsewhere("http://192.168.1.20:11434/v1"),
      tricky: elsewhere("http://127.0.0.1.example.com/v1"),
      user: elsewhere("http://localhost@example.com/v1"),
      named: elsewhere("http://localhost:1234/v1"),
      six: elsewhere("http://[::1]:8080/v1"),
    },
  });
  assert.deepEqual(
    localModels([file]).map((model) => model.address),
    ["http://localhost:1234/v1", "http://[::1]:8080/v1"],
  );
});

test("the key in that file is never part of what comes back", (t) => {
  const file = config(t, { provider: { splash: local } });
  assert.doesNotMatch(JSON.stringify(localModels([file])), /sample-local-key/);
});

test("it says whether a model can see pictures and take actions", (t) => {
  const file = config(t, {
    provider: {
      splash: {
        ...local,
        models: {
          words: { name: "Words only" },
          eyes: { ...sees },
          old: { attachment: true, tool_call: false },
        },
      },
    },
  });
  assert.deepEqual(
    localModels([file]).map(({ id, name, sees, acts }) => [
      id,
      name,
      sees,
      acts,
    ]),
    [
      ["words", "Words only", false, undefined],
      ["eyes", "eyes", true, undefined],
      ["old", "old", true, false],
    ],
  );
});

test("the model somebody uses in OpenCode comes first", (t) => {
  const file = config(t, {
    model: "splash/b",
    provider: { splash: { ...local, models: { a: sees, b: sees, c: sees } } },
  });
  assert.deepEqual(
    localModels([file]).map((model) => model.id),
    ["b", "a", "c"],
  );
});

test("a file with comments and trailing commas is read like OpenCode reads it", (t) => {
  const file = config(
    t,
    `{
  // My own server
  "provider": {
    "splash": {
      "name": "Splash", /* on this Mac */
      "options": { "baseURL": "http://127.0.0.1:8081/v1", },
      "models": { "http://not-a-comment": { "name": "Slashes // in a name" }, },
    },
  },
}`,
    "opencode.jsonc",
  );
  assert.deepEqual(
    localModels([file]).map(({ id, name }) => [id, name]),
    [["http://not-a-comment", "Slashes // in a name"]],
  );
});

test("a missing, broken or strange file gives nothing, and never throws", (t) => {
  const none = path.join(os.tmpdir(), "parachute-no-such-file.json");
  assert.deepEqual(localModels([none]), []);
  for (const body of [
    "{ not json",
    "[]",
    "null",
    '{"provider": "splash"}',
    '{"provider": {"a": null, "b": 3, "c": {"options": {"baseURL": 5}}}}',
    '{"provider": {"a": {"options": {"baseURL": "http://127.0.0.1:1/v1"}, "models": []}}}',
    '{"provider": {"a": {"options": {"baseURL": "not an address"}, "models": {"m": {}}}}}',
  ])
    assert.deepEqual(localModels([config(t, body)]), [], body);
});

test("a huge file is left alone", (t) => {
  const file = config(t, " ".repeat(2 * 1024 * 1024 + 1) + "{}");
  assert.deepEqual(localModels([file]), []);
});

test("the same model in two files is offered once", (t) => {
  const first = config(t, { provider: { splash: local } });
  const second = config(t, { provider: { other: local } });
  assert.equal(localModels([first, second]).length, 1);
});

test("names and addresses from that file can't smuggle anything in", (t) => {
  const file = config(t, {
    provider: {
      splash: {
        name: "S".repeat(500),
        options: { baseURL: "http://127.0.0.1:8081/v1?key=secret#part" },
        models: { ["m".repeat(500)]: { name: "line\nbreak\u0000" } },
      },
    },
  });
  // An address with a query or a fragment could carry a secret into a setting.
  assert.deepEqual(localModels([file]), []);
  const tidy = config(t, {
    provider: {
      splash: {
        name: "S".repeat(500),
        options: { baseURL: "http://127.0.0.1:8081/v1" },
        models: { ok: { name: "line\nbreak\u0000 end" } },
      },
    },
  });
  const [model] = localModels([tidy]);
  assert.equal(model.name, "line break end");
  assert.ok(model.service.length <= 80);
});

test("a model's ID can't reorder or break the line it is shown on", (t) => {
  // With no name, the ID is what the row shows. Marks that turn text around
  // or start a new line would make one model read as another.
  const file = config(t, {
    provider: {
      splash: {
        ...local,
        models: {
          "good-model": {},
          "evil\u202Eledom": {},
          "two\u2028lines": {},
          "hidden\u200Bgap": {},
          "para\u2029graph": {},
        },
      },
    },
  });
  assert.deepEqual(
    localModels([file]).map((model) => model.id),
    ["good-model"],
  );
});

test("a file that names thousands of models offers only the first fifty", (t) => {
  const models = Object.fromEntries(
    Array.from({ length: 5000 }, (_, i) => ["model-" + i, {}]),
  );
  const file = config(t, {
    model: "splash/model-4999",
    provider: { splash: { ...local, models } },
  });
  const offered = localModels([file]);
  assert.equal(offered.length, 50);
  // The one somebody uses in OpenCode is kept, and still comes first.
  assert.equal(offered[0].id, "model-4999");
});

test("the files it looks at are OpenCode's own, in the home folder", () => {
  // Joined the way this system joins a path, so it holds on Windows too.
  const home = path.join(path.sep, "Users", "sample");
  const files = configFiles({ home, env: {} });
  assert.deepEqual(
    files,
    ["opencode.json", "opencode.jsonc", "config.json"].map((name) =>
      path.join(home, ".config", "opencode", name),
    ),
  );
  // Where somebody moved their settings, that folder is used instead.
  const moved = path.join(path.sep, "x");
  assert.equal(
    configFiles({ home, env: { XDG_CONFIG_HOME: moved } })[0],
    path.join(moved, "opencode", "opencode.json"),
  );
});
