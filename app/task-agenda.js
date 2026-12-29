const { withoutCommandPrefix } = require("./languages");
const { agendaStep } = require("./rust-core");

const commands = new Map([
  ["pause task", "pause"],
  ["list paused tasks", "list"],
  ["resume task", "resume"],
  ["discard paused task", "discard"],
]);

function taskCommand(input) {
  if (typeof input !== "string") return;
  const line = input.trim();
  const op = line.length <= 19 && commands.get(line.toLowerCase());
  if (op && !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(input)) return op;
  // A reserved prefix with arguments is never a prompt or another operation.
  if (
    /^(?:pause|resume|list|discard)(?:\s+(?:the|my|a|last|current))*\s*(?:paused\b|tasks?(?![a-z]))/i.test(
      withoutCommandPrefix(
        line
          .slice(0, 256)
          .replace(/[\p{Cf}]/gu, "")
          .replace(/[-_:]+/g, " "),
      ),
    )
  )
    return "invalid";
}

// A catalog, not a secret detector. No free-form slot can contain a name, key,
// number, URL, path, clipboard value, arbitrary instruction or approval answer.
const publicGoal =
  /^(?:(?:describe|explain|summarize|summarise|read|review|organize|organise|compare|sort|find) (?:this|the|these|those|both) (?:visible |selected |current )?(?:screen|page|document|window|table|chart|image|picture|list|options|rows|columns|totals?|items)|what (?:is|are) (?:on|in) (?:this|the) (?:screen|page|table|chart|window))[.?]?$/i;
const eligibleGoal = (text) =>
  typeof text === "string" &&
  text.length <= 96 &&
  !/[\r\n\u2028\u2029]/u.test(text) &&
  publicGoal.test(text);

class TaskAgenda {
  #state = 0;
  #text = new Map();

  get size() {
    return this.#text.size;
  }

  push(text) {
    if (!eligibleGoal(text)) return false;
    let id = 1;
    while (this.#text.has(id)) id++;
    const next = agendaStep(this.#state, 1, id);
    if (next === 0xffffffff) return false;
    this.#state = next;
    this.#text.set(id, text);
    return true;
  }

  list() {
    const titles = [];
    for (let state = this.#state; state; state = agendaStep(state, 2))
      titles.push(this.#text.get(agendaStep(state, 3)));
    return titles;
  }

  pop() {
    if (!this.#state) return;
    const next = agendaStep(this.#state, 2);
    if (next === 0xffffffff) return;
    const id = agendaStep(this.#state, 3);
    const text = this.#text.get(id);
    this.#text.delete(id);
    this.#state = next;
    return text;
  }

  clear() {
    this.#state = 0;
    this.#text.clear();
  }
}

module.exports = { taskCommand, eligibleGoal, TaskAgenda };
