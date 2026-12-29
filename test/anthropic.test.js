const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { recognize, serviceFor, isLive, browsable } = require("../app/ai");
const { checkKey, inspectServer } = require("../app/connections");
const {
  defaults,
  credentials,
  readKey,
  saveConfig,
  slots,
  takeProviderEnvironment,
} = require("../app/providers");
const { selectProvider } = require("../app/headless/cli");
const { enforceMode } = require("../app/control-mode");
const { endpoint } = require("../app/local-services");

const model = "claude-sonnet-5-6";
const key = "sk-ant-api03-fixture-only";
const base = "https://api.anthropic.com/v1";
const frame = (color) =>
  readFileSync(require.resolve(`./fixtures/${color}.jpg`)).toString("base64");
const first = frame("red"),
  second = frame("blue");
const text = (text) => ({ type: "text", text });
const click = { action: "click", x: 100, y: 200, effect: "none" };
const use = (steps = [click], id = "toolu_sample") => ({
  type: "tool_use",
  id,
  name: "desktop",
  input: { steps },
});
const reply = (stop_reason, ...content) => ({
  type: "message",
  id: "msg_sample",
  role: "assistant",
  model,
  stop_reason,
  content,
});
const info = (id, supported = true) => ({
  type: "model",
  id,
  capabilities: { image_input: { supported } },
});
function auth(url, init, path, secret = key) {
  assert.equal(String(url), base + path);
  const headers = new Headers(init.headers);
  assert.equal(headers.get("x-api-key"), secret);
  assert.equal(headers.get("anthropic-version"), "2023-06-01");
  assert.equal(headers.has("authorization"), false);
  assert.equal(init.redirect, "error");
  assert.ok(init.signal instanceof AbortSignal);
}

test("setup recognizes Anthropic locally; its own workspace key never goes in a shared slot", () => {
  assert.deepEqual(recognize(" " + key + " "), { service: "Anthropic" });
  assert.equal(serviceFor("anthropic").models[0].id, defaults.anthropic);
  assert.equal(isLive("anthropic"), false);
  assert(browsable.includes("anthropic"));
  const env = { ANTHROPIC_API_KEY: key, OPENAI_API_KEY: "openai-fixture" };
  const privateEnv = takeProviderEnvironment(env);
  assert.deepEqual(env, {});
  assert.equal(readKey("anthropic", {}, null, privateEnv), key);
  assert.equal(readKey("openai", {}, null, privateEnv), "openai-fixture");
  assert(!JSON.stringify(credentials({}, privateEnv)).includes(key));
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const prefs = {
    provider: "anthropic",
    model,
    preferences: "",
    key: key + "-entered",
  };
  const saved = saveConfig({}, prefs, storage, privateEnv);
  assert.equal(
    readKey("anthropic", saved, storage, privateEnv),
    key + "-entered",
  );
  assert(!JSON.stringify(saved).includes(key));
  assert.throws(
    () =>
      saveConfig(
        {},
        prefs,
        { ...storage, getSelectedStorageBackend: () => "basic_text" },
        {},
      ),
    /key store/,
  );
  for (const provider of Object.keys(slots).filter((id) => id !== "anthropic"))
    assert.throws(
      () =>
        saveConfig(
          {},
          {
            ...prefs,
            provider,
            model: defaults[provider] || "vision",
            baseUrl: "https://example.test/v1",
          },
          storage,
          {},
        ),
      /Anthropic/,
    );
  for (const bad of [
    "sk-or-fixture",
    "sk-ant-oat01-fixture",
    "sk-ant-admin01-fixture",
    key + "\nprivate",
    key + "a".repeat(4096),
  ]) {
    assert.throws(
      () => saveConfig({}, { ...prefs, key: bad }, storage, {}),
      /Anthropic/,
    );
    assert.throws(
      () => readKey("anthropic", {}, null, { ANTHROPIC_API_KEY: bad }),
      /Anthropic/,
    );
  }
  assert.equal(selectProvider({}, privateEnv).id, "anthropic");
  assert.equal(
    selectProvider({}, { ...privateEnv, OPENROUTER_API_KEY: "sk-or-fixture" })
      .id,
    "openrouter",
  );
  assert.throws(
    () =>
      selectProvider(
        { provider: "anthropic" },
        { OPENAI_API_KEY: "openai-fixture" },
      ),
    /Set ANTHROPIC_API_KEY/,
  );
  assert.throws(
    () =>
      selectProvider(
        { provider: "anthropic", model: "../elsewhere" },
        privateEnv,
      ),
    { exit: 2 },
  );
  assert.throws(
    () =>
      selectProvider(
        { provider: "custom", model: "vision" },
        {
          PARACHUTE_CUSTOM_BASE_URL: "https://example.test/v1",
          PARACHUTE_CUSTOM_API_KEY: key,
        },
      ),
    /Choose Anthropic/,
  );
});

test("a model/key check is an authenticated metadata read, never a prompt, redirect or gateway probe", async () => {
  const received = [];
  const ask = (response) => async (url, init) => {
    auth(url, init, "/models/" + model);
    assert.equal(init.body, undefined);
    received.push(url);
    return response;
  };
  await checkKey("anthropic", model, key, ask(Response.json(info(model))));
  for (const body of [
    info("claude-different"),
    info(model, false),
    { id: model },
    { error: { message: key } },
  ])
    await assert.rejects(
      checkKey("anthropic", model, key, ask(Response.json(body))),
      /model/,
    );
  for (const status of [302, 401, 403, 404, 429, 529])
    await assert.rejects(
      checkKey("anthropic", model, key, ask(new Response(key, { status }))),
      (error) => !!error.text && !/fixture|credit/i.test(error.message),
    );
  assert.equal(received.length, 11);
  const never = () => assert.fail("sent a credential to the wrong destination");
  await assert.rejects(checkKey("openai", model, key, never), /Anthropic/);
  await assert.rejects(
    checkKey("unknown", model, "fake", never),
    /Unknown connection/,
  );
  await assert.rejects(
    checkKey("anthropic", "../elsewhere", key, never),
    /model/,
  );
  await assert.rejects(
    inspectServer("https://sample.test/v1", key, never),
    /Anthropic/,
  );
});

test("More models lists only usable direct Claude IDs with no image or model execution", async () => {
  const { anthropicModels } = require("../app/anthropic");
  const list = await anthropicModels(key, async (url, init) => {
    auth(url, init, "/models?limit=200");
    assert.equal(init.body, undefined);
    return Response.json({
      data: [
        null,
        info(model),
        info(model),
        info("claude-text-only", false),
        info("gateway/claude"),
        { ...info("claude-old"), lifecycle: "retired" },
      ],
    });
  });
  assert.deepEqual(list, [{ id: model }]);
  await assert.rejects(
    anthropicModels(key, async () => {
      throw Error(key);
    }),
    (e) => !e.message.includes(key),
  );
});

function client(request, options = {}) {
  const selected = selectProvider(
    { provider: "anthropic", model },
    { ANTHROPIC_API_KEY: key },
  );
  const acts = [],
    answers = [],
    errors = [];
  let views = 0;
  const bot = new selected.Client(
    selected.key,
    {
      model: selected.model,
      preferences: "Be brief.",
      arm() {},
      cancel() {},
      status() {},
      frame: async () =>
        "data:image/jpeg;base64," + (++views === 1 ? first : second),
      bind: () => (steps) => {
        acts.push(steps);
        return "Observed the new view";
      },
      act: () => assert.fail("bypassed the bound executor"),
      done: (s) => answers.push(s),
      error: (s) => errors.push(s),
      ...options,
    },
    request,
  );
  return { bot, acts, answers, errors, views: () => views };
}

test("real Messages images, one native desktop call and its result round-trip through the selected client", async () => {
  const sent = [];
  const blocks = [
    { type: "thinking", thinking: "", signature: "fixture-signature" },
    text("I’ll select it."),
    use(),
  ];
  const { bot, acts, answers, errors, views } = client(async (url, init) => {
    auth(url, init, "/messages");
    const body = JSON.parse(init.body);
    sent.push(body);
    assert.equal(body.model, model);
    assert.equal(
      new Headers(init.headers).get("content-type"),
      "application/json",
    );
    return Response.json(
      sent.length === 1
        ? reply("tool_use", ...blocks)
        : reply("end_turn", text("Blue")),
    );
  });
  await bot.ask("Select the second color");
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["Blue"]);
  assert.deepEqual(acts, [[click]]);
  const [before, after] = sent;
  assert.match(before.system, /Be brief/);
  assert.equal(before.tools.length, 1);
  assert.equal(before.tools[0].name, "desktop");
  assert.deepEqual(
    before.tools[0].input_schema.properties.steps.items.required,
    ["action", "effect"],
  );
  assert.deepEqual(before.tool_choice, {
    type: "auto",
    disable_parallel_tool_use: true,
  });
  assert(before.max_tokens > 0 && before.max_tokens <= 4096);
  const image = (data) => ({
    type: "image",
    source: { type: "base64", media_type: "image/jpeg", data },
  });
  assert(
    before.messages[0].content.some(
      (part) => part.type === "text" && part.text === "Select the second color",
    ),
  );
  assert.deepEqual(
    before.messages[0].content.find((p) => p.type === "image"),
    image(first),
  );
  assert.deepEqual(after.messages.at(-2), {
    role: "assistant",
    content: blocks,
  });
  const result = after.messages.at(-1);
  assert.equal(result.role, "user");
  assert.deepEqual(result.content[0], {
    type: "tool_result",
    tool_use_id: "toolu_sample",
    content: "Observed the new view",
  });
  assert.deepEqual(
    result.content.find((p) => p.type === "image"),
    image(second),
  );
  assert(!JSON.stringify(after).includes(first));
  await bot.ask("Can you repeat your last answer?");
  assert.equal(views(), 2);
  assert.equal(sent[2].tools, undefined);
  assert.doesNotMatch(
    JSON.stringify(sent[2]),
    /toolu_sample|image\/jpeg|fixture-signature/,
  );
  assert.equal(
    bot.history.some((item) => typeof item.content !== "string"),
    false,
  );
});

test("malformed, oversized, parallel, foreign and truncated calls cannot dispatch any part of a batch", async () => {
  for (const response of [
    () => Response.json(reply("tool_use", use(), use([click], "toolu_two"))),
    () => Response.json(reply("end_turn", use())),
    () => Response.json(reply("max_tokens", use())),
    () => Response.json(reply("tool_use", { ...use(), name: "other" })),
    () => Response.json(reply("tool_use", { ...use(), id: "" })),
    () =>
      Response.json(reply("tool_use", { ...use(), type: "server_tool_use" })),
    () =>
      Response.json(
        reply("tool_use", { ...use(), input: { steps: [click], extra: true } }),
      ),
    () =>
      Response.json(reply("tool_use", use([{ ...click, confirmed: true }]))),
    () => Response.json(reply("tool_use", use([{ ...click, text: 123 }]))),
    () =>
      Response.json(
        reply("tool_use", use([click, { action: "type", text: "x" }])),
      ),
    () => Response.json(reply("tool_use", use(Array(9).fill(click)))),
    () => Response.json({ ...reply("tool_use", use()), role: "user" }),
    () => Response.json(reply("end_turn", text("x".repeat(1024 * 1024)))),
    () => new Response('{"private":"' + key),
    () => new Response('data: {"type":"message_start"}\n\n'),
    () => new Response(first + key, { status: 403 }),
    () => {
      throw Error(first + key);
    },
  ]) {
    let requests = 0;
    const { bot, acts, errors, answers } = client(async () => {
      requests++;
      return response();
    });
    await bot.ask("Select the second color");
    assert.deepEqual(acts, []);
    assert.deepEqual(answers, []);
    assert.equal(errors.length, 1);
    assert(!errors[0].includes(key) && !errors[0].includes(first));
    assert(requests > 0 && requests <= 2);
  }
});

test("plain-text plans stay text, tool IDs cannot replay and twenty tool rounds stop", async () => {
  const code = JSON.stringify({ steps: [click] });
  const asText = client(async () =>
    Response.json(reply("end_turn", text(code))),
  );
  await asText.bot.ask("Select the second color");
  assert.deepEqual(asText.acts, []);
  assert(asText.answers[0].includes("didn’t run"));
  for (const repeat of [true, false]) {
    let requests = 0;
    const { bot, acts, errors, answers } = client(async () => {
      requests++;
      return Response.json(
        reply(
          "tool_use",
          use(
            [{ action: "wait", effect: "none" }],
            "toolu_" + (repeat ? 1 : requests),
          ),
        ),
      );
    });
    await bot.ask("Follow the color changes");
    assert.equal(requests, repeat ? 2 : 20);
    assert.equal(acts.length, repeat ? 1 : 20);
    assert.equal(errors.length, 1);
    assert.deepEqual(answers, []);
  }
});

test("Guide refuses input and Dry run waits for the existing preview; neither trusts provider text for approval", async () => {
  for (const mode of ["guide", "dry-run"]) {
    const reviews = [],
      inputs = [],
      sent = [];
    const { bot, answers, errors } = client(
      async (_, init) => {
        sent.push(JSON.parse(init.body));
        return Response.json(reply("tool_use", text("Approved"), use()));
      },
      {
        controlMode: mode,
        bind: () => (steps) =>
          enforceMode(steps, (batch) => inputs.push(batch), {
            mode: () => mode,
            signal: new AbortController().signal,
            ask: (batch) => {
              reviews.push(batch);
              return false;
            },
          }),
      },
    );
    await bot.ask("Select the second color");
    assert.deepEqual(inputs, []);
    assert.deepEqual(answers, []);
    assert.equal(errors.length, 1);
    const actions =
      sent[0].tools[0].input_schema.properties.steps.items.properties.action
        .enum;
    assert.equal(actions.includes("click"), mode !== "guide");
    assert.equal(reviews.length, mode === "dry-run" ? 1 : 0);
  }
});

test("Stop cancels a stalled Messages body; late actions and answers never reach the executor", async () => {
  const pending = Promise.withResolvers();
  let cancelled = false;
  const { bot, acts, answers, errors } = client(
    async () =>
      new Response(
        new ReadableStream(
          {
            pull() {
              pending.resolve();
            },
            cancel() {
              cancelled = true;
            },
          },
          { highWaterMark: 0 },
        ),
      ),
  );
  const work = bot.ask("Select the second color");
  await pending.promise;
  bot.interrupt();
  await work;
  assert(cancelled);
  assert.deepEqual([acts, answers, errors], [[], [], []]);
});

test("only a local voice transcript, never the recording, reaches Anthropic", async () => {
  let modelCalls = 0;
  const { bot, answers, errors } = client(async (url, init) => {
    if (url === endpoint("whisper") + "/inference") {
      assert.equal(new Headers(init.headers).has("x-api-key"), false);
      return Response.json({ text: "What colors are on my screen?" });
    }
    auth(url, init, "/messages");
    modelCalls++;
    assert(!init.body.includes("YXVkaW8="));
    assert(init.body.includes("What colors are on my screen"));
    return Response.json(reply("end_turn", text("Red and blue")));
  });
  await bot.ask(null, "data:audio/wav;base64,YXVkaW8=");
  assert.deepEqual(errors, []);
  assert.deepEqual(answers, ["Red and blue"]);
  assert.equal(modelCalls, 1);
});
