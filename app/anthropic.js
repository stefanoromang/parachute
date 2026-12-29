const { WhisperGateway } = require("./vercel");
const { serviceFor } = require("./ai");
const { checkProviderKey, validModel } = require("./providers");
const { desktopTool, inline } = require("./zoom");
const { cutOffReply, wrongCall } = require("./chat-stream");

const base = "https://api.anthropic.com/v1";
const auth = (key) => ({
  "x-api-key": checkProviderKey("anthropic", key),
  "anthropic-version": "2023-06-01",
});
const invalid = () => Error("The model sent an invalid response.");

// Bound the decoded body even when chunked or compressed. JSON parser and
// socket errors can quote private content; never return their messages.
async function boundedJSON(response, signal) {
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const cancel = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let json = "";
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) throw invalid();
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch {
    signal.throwIfAborted();
    throw invalid();
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

// Custom tools work on Claude models. Only offer models that explicitly
// report image support (or our documented suggestions on an older catalog).
function sighted(model) {
  return (
    model?.type === "model" &&
    validModel("anthropic", model.id) &&
    model.lifecycle !== "retired" &&
    (model.capabilities?.image_input?.supported === true ||
      (model.capabilities == null &&
        serviceFor("anthropic").models.some(({ id }) => id === model.id)))
  );
}
async function anthropicModels(key, request = fetch) {
  if (!key) return [];
  const headers = auth(key);
  const signal = AbortSignal.timeout(8000);
  try {
    const res = await request(base + "/models?limit=200", {
      headers,
      signal,
      redirect: "error",
    });
    if (!res.ok) {
      res.body?.cancel().catch(() => {});
      throw invalid();
    }
    const { data } = await boundedJSON(res, signal);
    if (!Array.isArray(data) || data.length > 200) throw invalid();
    return [...new Set(data.filter(sighted).map(({ id }) => id))].map((id) => ({
      id,
    }));
  } catch {
    throw Error("Anthropic model list unavailable.");
  }
}

const text = (value) => ({ type: "text", text: value });
function part(block) {
  if (block.type === "text" && typeof block.text === "string")
    return text(block.text);
  const url = block.image_url?.url;
  if (block.type !== "image_url" || !inline(url))
    throw Error("Missing screen image.");
  const comma = url.indexOf(",");
  if (url.length - comma - 1 > 10_000_000) throw Error("Missing screen image.");
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: url.slice(5, url.indexOf(";")),
      data: url.slice(comma + 1),
    },
  };
}
function turns(messages) {
  const result = [];
  for (const message of messages) {
    const { role, content } = message;
    if (role === "system") continue;
    if (role === "assistant") {
      result.push({ role, content: message.blocks ?? content });
      continue;
    }
    let blocks;
    if (role === "tool") {
      if (typeof content !== "string" || content.length > 16384)
        throw invalid();
      blocks = [
        { type: "tool_result", tool_use_id: message.tool_call_id, content },
      ];
    } else {
      if (role !== "user") throw invalid();
      blocks =
        typeof content === "string" ? [text(content)] : content.map(part);
    }
    // The result must come first, in the same user turn as the updated image.
    if (result.at(-1)?.role === "user") result.at(-1).content.push(...blocks);
    else result.push({ role: "user", content: blocks });
  }
  return result;
}

function matchesField(spec, value) {
  if (spec.type === "string")
    return (
      typeof value === "string" &&
      value.length <= 5000 &&
      (!spec.enum || spec.enum.includes(value))
    );
  return (
    Number.isFinite(value) &&
    (spec.type !== "integer" || Number.isInteger(value)) &&
    value >= (spec.minimum ?? -Infinity) &&
    value <= (spec.maximum ?? Infinity)
  );
}

function checkedCall({ id, name, input }, tool) {
  const schema = tool.parameters.properties.steps;
  const { properties } = schema.items;
  const validStep = (step) =>
    step &&
    typeof step === "object" &&
    !Array.isArray(step) &&
    Object.entries(step).every(
      ([key, value]) =>
        Object.hasOwn(properties, key) && matchesField(properties[key], value),
    );
  if (
    name !== tool.name ||
    typeof id !== "string" ||
    !/^[a-zA-Z0-9_-]{1,160}$/.test(id) ||
    !input ||
    Object.keys(input).length !== 1 ||
    !Array.isArray(input.steps) ||
    input.steps.length < schema.minItems ||
    input.steps.length > schema.maxItems ||
    !input.steps.every(validStep)
  )
    throw wrongCall();
  // View.resolve still validates the entire batch (including effect, mode,
  // references and target-dependent rules) before it may use the bound executor.
  return {
    id,
    type: "function",
    function: { name, arguments: JSON.stringify(input) },
  };
}

class Anthropic extends WhisperGateway {
  static label = "Anthropic";
  static endpoint = base + "/messages";

  requestHeaders() {
    return { ...auth(this.key), "Content-Type": "application/json" };
  }
  payload(messages, dialogue) {
    if (!validModel("anthropic", this.model))
      throw Error("Choose a model first.");
    const { name, description, parameters } = desktopTool(this);
    return {
      model: this.model,
      max_tokens: 4096,
      system: messages.find((m) => m.role === "system")?.content,
      messages: turns(messages),
      ...(dialogue
        ? {}
        : {
            tools: [{ name, description, input_schema: parameters }],
            tool_choice: { type: "auto", disable_parallel_tool_use: true },
          }),
    };
  }
  async refused(res, signal, label) {
    res.body?.cancel().catch(() => {});
    if (res.status === 402 || res.status === 403 || res.status === 404)
      return Error("Check your Anthropic model and workspace access.");
    return super.refused(res, signal, label);
  }
  async read(res, signal) {
    const m = await boundedJSON(res, signal);
    if (
      m?.type !== "message" ||
      m.role !== "assistant" ||
      m.error != null ||
      !Array.isArray(m.content)
    )
      throw invalid();
    if (m.stop_reason === "max_tokens") throw cutOffReply();
    let answer = "",
      call;
    for (const block of m.content) {
      if (block?.type === "text" && typeof block.text === "string")
        answer += block.text;
      // Replay signed context unchanged only during this tool exchange. Never
      // display it, put it in conversational history, or interpret it as a call.
      else if (
        block?.type === "thinking" &&
        typeof block.thinking === "string" &&
        typeof block.signature === "string" &&
        block.signature
      )
        continue;
      else if (
        block?.type === "redacted_thinking" &&
        typeof block.data === "string" &&
        block.data
      )
        continue;
      else if (block?.type === "tool_use") {
        if (call) throw wrongCall();
        call = checkedCall(block, desktopTool(this));
      } else throw invalid();
    }
    if (
      call
        ? m.stop_reason !== "tool_use"
        : !["end_turn", "refusal"].includes(m.stop_reason)
    )
      throw invalid();
    return {
      role: "assistant",
      content: answer || null,
      ...(call && { blocks: m.content, tool_calls: [call] }),
    };
  }
}
module.exports = {
  Anthropic,
  anthropicModels,
  base,
  auth,
  boundedJSON,
  sighted,
};
