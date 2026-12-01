import assert from "node:assert/strict";
import test from "node:test";
import { CARDS, Table } from "./poker.mjs";
import { tableSetup } from "./setup.mjs";
import { completedHand, restoreTraining, saveTraining } from "./journal.mjs";

test("a cold start restores the same pending solo decision, board, shuffle and clock", () => {
  const data = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {configurable: true, value: {
    getItem: key => data.get(key) ?? null, setItem: (key, val) => data.set(key, val),
  }});
  try {
    const pace = tableSetup("relaxed", 2), original = new Table(pace);
    original.pace = pace;
    original.botDifficulty = "expert";
    original.start({cards: [...CARDS], source: "local"});
    saveTraining(original, {remaining: 4250});
    const restored = restoreTraining();
    assert.equal(restored.remaining, 4250);
    assert.deepEqual(restored.table, original);
    const action = original.legal().toCall ? "call" : "check";
    original.act(action);
    restored.table.act(action);
    assert.deepEqual(restored.table, original);
    data.set("river-room.v14.training", "{broken");
    assert.equal(restoreTraining(), null);
  } finally {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
  }
});

test("journal exposes public streets in order and never records the folded opponent's cards", () => {
  const table = new Table(tableSetup("normal", 3));
  table.start({cards: [...CARDS], source: "local"});
  table.act("fold"); // Seat 0 folds; seats 1 and 2 continue to showdown.
  while (table.actor >= 0) table.act(table.legal().toCall ? "call" : "check");
  const entry = completedHand(table, 1, "test", seat => seat.name);
  assert.deepEqual(entry.streets.map(s => s.board.length), [0, 3, 4, 5]);
  assert.equal(entry.heroCards.length, 2);
  assert.equal(entry.revealed.length, 2);
  assert.equal(entry.streets.some(s => s.lines.some(line => line.includes("赢得"))), false);
  assert.equal("deck" in entry, false);
  assert.equal(entry.revealed.some(line => line.startsWith(table.seats[0].name + " · ")), false);
  assert.equal(entry.net, table.seats[1].stack - table.settings.startingStack);
});
