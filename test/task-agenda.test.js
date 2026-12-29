const test = require("node:test");
const assert = require("node:assert/strict");

test("only the four whole typed commands operate on a task; malformed prefixes stay local", () => {
  const { taskCommand } = require("../app/task-agenda");
  for (const [input, op] of [
    ["Pause task", "pause"],
    ["list paused tasks", "list"],
    ["resume task", "resume"],
    ["discard paused task", "discard"],
    ["pause task and open something", "invalid"],
    ["resume task 2", "invalid"],
    ["discard paused", "invalid"],
    ["list paused tasks\nanything", "invalid"],
    ["resume\ntask", "invalid"],
    ["resume-my-task", "invalid"],
    ["resume task2", "invalid"],
    ["pause\u200b task", "invalid"],
    ["list-paused-tasks", "invalid"],
    ["discard the last paused task", "invalid"],
    ["please resume task", "invalid"],
    ["pause the music", undefined],
    ["Explain what resume task means", undefined],
  ])
    assert.equal(taskCommand(input), op, input);
});

test("only bounded, public screen-goal phrases can enter the memory-only stack", () => {
  const { TaskAgenda } = require("../app/task-agenda");
  const agenda = new TaskAgenda();
  for (const input of [
    "Allow",
    "yes",
    "Retry",
    "Carry on",
    "remember Use metric units.",
    "list workflows",
    "run workflow inspect with sample",
    "type example",
    "click 2",
    "Explain my password",
    "Explain this page: sample",
    "Describe this page\n2",
    "Explain this page " + "x".repeat(2000),
    "sk-example",
    "Please use the sample token",
    { text: "Explain this page" },
    null,
  ])
    assert.equal(agenda.push(input), false);
  assert.deepEqual(agenda.list(), []);
  assert.equal(agenda.pop(), undefined);
  const entries = [
    "Describe this page",
    "Explain this chart",
    "Read this table",
    "Compare these totals",
    "Summarize this page",
    "Sort these rows",
    "Find the total",
    "Describe this window",
  ];
  for (const text of entries) assert.equal(agenda.push(text), true, text);
  assert.equal(
    agenda.push("Explain the screen"),
    false,
    "full, never evict an older task",
  );
  assert.deepEqual(new TaskAgenda().list(), []);
  assert.deepEqual(agenda.list(), entries.toReversed());
  assert.equal(agenda.pop(), entries[7]);
  assert.equal(
    agenda.push(entries[0]),
    true,
    "duplicates are separate slots, not keyed by text",
  );
  assert.equal(agenda.pop(), entries[0]);
  assert.equal(agenda.pop(), entries[6]);
  agenda.clear();
  assert.deepEqual(agenda.list(), []);
});
