const test = require("node:test");
const assert = require("node:assert/strict");
const { checkTask } = require("../scripts/provider-task");

const address = "http://127.0.0.1:8111/v1";
const click = { action: "click", effect: "none", x: 500, y: 625 };
function call(steps) {
  return {
    role: "assistant",
    tool_calls: [
      {
        id: "one",
        type: "function",
        function: { name: "desktop", arguments: JSON.stringify({ steps }) },
      },
    ],
  };
}

async function check(messages) {
  const clicks = [],
    requests = [];
  const fixture = {
    frame: () => "data:image/png;base64,iVBORw0KGgo=",
    click: (x, y) => {
      clicks.push([x, y]);
    },
    read: () => ({
      choice: clicks.length ? "Apricot" : "",
      receipt: clicks.length ? "65724" : "",
      clicks: clicks.length,
    }),
  };
  const result = await checkTask({
    address,
    model: "sample",
    key: "",
    fixture,
    request: async (url, init) => {
      const body = JSON.parse(init.body);
      assert.equal(url, address + "/chat/completions");
      assert.equal(init.redirect, "error");
      assert.equal(body.max_tokens, 256);
      requests.push(body);
      return Response.json({ choices: [{ message: messages.shift() }] });
    },
  });
  return { result, clicks, requests };
}

test("the provider acceptance task needs an observed change and a readback from a new frame", async () => {
  const wrong = await check([{ content: "65724" }]);
  assert.equal(wrong.result.passed, false);
  assert.deepEqual(wrong.clicks, []);
  const { result, requests, clicks } = await check([
    call([click]),
    { content: "65724" },
  ]);
  assert.equal(result.passed, true);
  assert.equal(requests.length, 2);
  assert.deepEqual(clicks, [[500, 625]]);
  assert.ok(requests[1].messages.some((message) => message.role === "tool"));
  const wrongReceipt = await check([call([click]), { content: "00000" }]);
  assert.equal(wrongReceipt.result.changed, true);
  assert.equal(wrongReceipt.result.passed, false);
});

test("the transport enforces its request budget, including repair attempts", async () => {
  const unexpected = () => {
    const message = call([click]);
    message.tool_calls[0].function.name = "unsupported";
    return message;
  };
  const { result, clicks, requests } = await check([
    unexpected(),
    call([click]),
    unexpected(),
    { content: "65724" },
  ]);
  assert.equal(requests.length, 3);
  assert.equal(result.requests, 3);
  assert.equal(result.readBack, false);
  assert.equal(result.passed, false);
  assert.deepEqual(clicks, [[500, 625]]);
});

test("a mixed batch is refused in full; no model text becomes a command", async () => {
  for (const message of [
    call([click, { action: "press", effect: "none", text: "enter" }]),
    { content: JSON.stringify({ steps: [click] }) },
  ]) {
    const { result, clicks } = await check([message]);
    assert.equal(result.passed, false);
    assert.deepEqual(clicks, []);
  }
});
