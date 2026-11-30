import test from "node:test";
import assert from "node:assert/strict";
import { CARDS, Table, TOURNAMENT_DEFAULTS, botMove, shuffledDeck, tournamentSettings } from "./poker.mjs";
import { createMemoryRooms, handleRooms } from "./rooms.mjs";

const freshDeck = () => ({ cards: shuffledDeck(), source: "local" });

test("a private tournament locks its field, times out a player and deals the next hand once", async () => {
  const storage = createMemoryRooms();
  async function request(path, token, data) {
    const res = await handleRooms(new Request("https://table.test/api/rooms" + path, {
      method: data ? "POST" : "GET",
      headers: token ? { Authorization: "Bearer " + token } : {},
      body: data && JSON.stringify(data),
    }), storage);
    return { status: res.status, state: await res.json() };
  }
  assert.equal((await request("", null, { name: "A", seatCount: 11 })).status, 400);
  const { state: host } = await request("", null, { name: "A", seatCount: 8, preset: "fast", fillBots: false });
  const path = "/" + host.code;
  assert.equal(host.canStart, false);
  assert.equal((await request(path + "/start", host.token, { revision: host.revision })).status, 422);
  const { state: guest } = await request(path + "/join", null, { name: "B" });
  const { state: first } = await request(path + "/start", host.token, { revision: guest.revision });
  assert.equal(first.seats.length, 2);
  assert.equal(first.settings.startingStack, 1500);
  assert.equal(first.blind, 50);
  assert.equal((await request(path + "/join", null, { name: "C" })).status, 409);
  assert.equal((await request(path + "/join", guest.token, { name: "B" })).state.you, 1);
  const active = await storage.get(host.code);
  active.deadline = Date.now() - 1;
  await storage.put(active, active.revision);
  const { state: ended } = await request(path, guest.token);
  assert.equal(ended.ended, true);
  assert.ok(ended.nextDealAt > Date.now());
  assert.ok(ended.history.includes("A folds"));
  assert.equal((await request(path + "/next", guest.token, { revision: ended.revision })).status, 422);
  const done = await storage.get(host.code);
  done.nextDealAt = Date.now() - 1;
  await storage.put(done, done.revision);
  const both = await Promise.all([request(path, guest.token), request(path, host.token)]);
  for (const { state } of both) {
    assert.equal(state.hand, 2);
    assert.equal(state.revision, ended.revision + 1);
    assert.equal(state.nextDealAt, null);
  }
});

test("new tournaments use PokerTH table limits and double blinds only between complete levels", () => {
  const table = new Table({});
  assert.deepEqual(table.settings, TOURNAMENT_DEFAULTS);
  assert.equal(table.seats.length, 10);
  assert.ok(table.seats.every(s => s.stack === 3000));
  assert.equal(new Set(table.seats.map(s => s.name)).size, 10);
  assert.throws(() => tournamentSettings({ seatCount: 11 }));
  assert.throws(() => tournamentSettings({ smallBlind: 3.2 }));
  assert.throws(() => tournamentSettings({ handsPerLevel: 0 }));
  for (let hand = 1; hand <= 17; hand++) {
    table.start(freshDeck());
    const level = hand <= 8 ? 1 : hand <= 16 ? 2 : 3;
    assert.equal(table.blindLevel, level);
    assert.equal(table.blind, 10 * 2 ** level);
    assert.equal(table.seats[table.small].round, table.blind / 2);
    assert.equal(table.seats[table.big].round, table.blind);
    while (!table.ended) table.act("fold");
    assert.equal(table.seats.reduce((sum, seat) => sum + seat.stack, 0), 30000);
  }
});

test("a training match continues after the hero busts and rotates blinds fairly at heads-up", () => {
  const table = new Table({ seatCount: 3 });
  table.start(freshDeck());
  assert.equal(table.big, 2);
  // Hero has the weakest hand and only 100 chips to contest.
  Object.assign(table, { actor: -1, board: ["2c", "4s", "9h", "Jd", "Qc"] });
  for (const [index, hand] of [["6c", "3c"], ["As", "Ad"], ["Ks", "Kd"]].entries()) {
    Object.assign(table.seats[index], { cards: hand, committed: 100, stack: [0, 3900, 4800][index] });
  }
  table.settle(true);
  assert.equal(table.playersRemaining, 2);
  assert.equal(table.matchOver, false);
  assert.equal(table.champion, -1);
  assert.ok(table.history.includes("Eliminated · You"));
  table.start(freshDeck());
  assert.equal(table.small, 2);
  assert.equal(table.big, 1);
  assert.equal(table.actor, table.small);
  assert.deepEqual(table.seats[0].cards, []);
  assert.throws(() => table.start(freshDeck()));
});

test("ten-handed bots complete a tournament with conserved chips and exactly one champion", () => {
  const table = new Table({ seatCount: 10, smallBlind: 500, startingStack: 1000, handsPerLevel: 1 });
  const activeBots = new Set();
  while (!table.matchOver) {
    assert.ok(table.hand < 200);
    table.start(freshDeck());
    while (!table.ended) {
      activeBots.add(table.actor);
      const move = botMove(table);
      table.act(move.type, move.total);
      if (!table.ended) {
        assert.equal(table.seats.reduce((sum, s) => sum + s.stack, table.pot), 10000);
      }
    }
    assert.equal(table.seats.reduce((sum, s) => sum + s.stack, 0), 10000);
  }
  assert.ok(activeBots.has(9));
  assert.equal(table.playersRemaining, 1);
  assert.equal(table.seats[table.champion].stack, 10000);
  assert.throws(() => table.start(freshDeck()));
});

test("all-in contenders still count as remaining until the pot is awarded", () => {
  const table = new Table({ seatCount: 3 });
  table.start({ cards: CARDS, source: "local" });
  table.act("raise", table.legal().max);
  assert.equal(table.playersRemaining, 3);
  assert.equal(table.champion, -1);
  table.act("call");
  assert.equal(table.playersRemaining, 3);
});

test("pre-tournament room snapshots keep their fixed blinds across later hands", () => {
  const oldTable = new Table();
  const snapshot = JSON.parse(JSON.stringify(oldTable));
  delete snapshot.settings;
  snapshot.hand = 35;
  const restored = Object.assign(new Table(), snapshot);
  restored.start(freshDeck());
  assert.equal(restored.blind, 20);
  assert.equal(restored.seats.length, 6);
  assert.equal(restored.blindLevel, 1);
});
