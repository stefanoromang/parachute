// Finds the models that somebody already runs on this computer for OpenCode,
// so Parachute can offer them without a download.
//
// The settings file belongs to another program and can say anything. So only
// a server on this computer is taken from it, a key in it is never read, and
// every name is cut to size. Nothing here contacts a server.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const largest = 2 * 1024 * 1024;

function configFiles({ home = os.homedir(), env = process.env } = {}) {
  const folder = path.join(
    env.XDG_CONFIG_HOME || path.join(home, ".config"),
    "opencode",
  );
  return ["opencode.json", "opencode.jsonc", "config.json"].map((name) =>
    path.join(folder, name),
  );
}

// OpenCode accepts comments and a comma before a closing bracket. Both are
// removed outside of strings only, so "http://…" in a name stays whole.
function relaxed(text) {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const two = text.slice(i, i + 2);
    if (text[i] === '"') {
      const from = i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      out += text.slice(from, i + 1);
    } else if (two === "//") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (two === "/*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
    } else if (text[i] === "," && /^\s*[}\]]/.test(text.slice(i + 1))) {
      // Skip it.
    } else out += text[i];
  }
  return JSON.parse(out);
}

// Exactly this computer. A name that only starts like it, or an address with
// a user, a query or a fragment in it, is somebody else's or could carry a
// secret into a setting.
function here(value) {
  if (typeof value !== "string" || value.length > 200) return null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (!["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  return url.origin + url.pathname.replace(/\/+$/, "");
}

const tidy = (value, most) =>
  String(value)
    // Line breaks and control characters could fake a second line of text.
    .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
    .trim()
    .slice(0, most);
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function localModels(files = configFiles()) {
  const found = new Map();
  for (const file of files) {
    let config;
    try {
      if (fs.statSync(file).size > largest) continue;
      config = relaxed(fs.readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    if (!isObject(config) || !isObject(config.provider)) continue;
    const first = typeof config.model === "string" ? config.model : "";
    for (const [key, provider] of Object.entries(config.provider)) {
      if (!isObject(provider) || !isObject(provider.options)) continue;
      const address = here(
        provider.options.baseURL ?? provider.options.baseUrl,
      );
      if (!address || !isObject(provider.models)) continue;
      const service = tidy(
        typeof provider.name === "string" ? provider.name : key,
        80,
      );
      for (const [id, model] of Object.entries(provider.models)) {
        // The ID is shown when there's no name. Marks that turn text around
        // or begin a new line would make one model read as another.
        if (!id || id.length > 200 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(id))
          continue;
        const about = isObject(model) ? model : {};
        const inputs = about.modalities?.input;
        const item = {
          id,
          name:
            tidy(typeof about.name === "string" ? about.name : "", 80) || id,
          service,
          address,
          sees:
            (Array.isArray(inputs) && inputs.includes("image")) ||
            about.attachment === true,
          // Unknown is left open: the server is asked before it's used.
          acts:
            typeof about.tool_call === "boolean" ? about.tool_call : undefined,
        };
        const same = address + "\n" + id;
        if (found.has(same)) continue;
        found.set(same, { item, preferred: first === key + "/" + id });
      }
    }
  }
  const all = [...found.values()];
  return (
    [
      ...all.filter((entry) => entry.preferred),
      ...all.filter((entry) => !entry.preferred),
    ]
      .map((entry) => entry.item)
      // Setup draws every one of these. A person picks from a short list.
      .slice(0, 50)
  );
}

module.exports = { localModels, configFiles };
