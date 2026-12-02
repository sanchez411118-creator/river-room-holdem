import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { Table, CARDS, bestHand, botMove, compareHands, estimateEquity, loadDeck, shuffledDeck } from "./poker.mjs";
import { createRoomServer } from "./server.mjs";

const hand = codes => bestHand(codes.split(" "));

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test("the simulated river evaluator agrees with actual showdown rankings", () => {
  const deals = [
    ["2s 3d", "As Ks Qs Js Ts"],
    ["4h 5d", "As 2d 3s Jh Kc"],
    ["Qs 3s", "Js 9s 6s Ad Td"],
    ["Js Jd", "Jc 9s 9h Qd Qs"],
    ["2s 2d", "2c 2h Ad Ac 9s"],
    ["Ks Kd", "As 3d 8h 8s 9d"],
  ];
  for (const [hole, shared] of deals) {
    const cards = hole.split(" ");
    const board = shared.split(" ");
    const pool = CARDS.filter(card => !cards.includes(card) && !board.includes(card));
    const random = seededRandom(41);
    const hero = bestHand([...cards, ...board]).score;
    let shares = 0;
    // Draw the same opponent pairs and compare them with the showdown evaluator.
    for (let i = 0; i < 96; i++) {
      for (let slot = 0; slot < 2; slot++) {
        const index = slot + Math.floor(random() * (pool.length - slot));
        [pool[index], pool[slot]] = [pool[slot], pool[index]];
      }
      const result = compareHands(hero, bestHand([...pool.slice(0, 2), ...board]).score);
      shares += result > 0 ? 1 : result === 0 ? 0.5 : 0;
    }
    assert.equal(estimateEquity(cards, board, [0], seededRandom(41)), shares / 96, shared);
  }
});

function botScenario(cards, board, price, pot, allIn = false) {
  const table = new Table();
  Object.assign(table, { actor: 1, dealer: 1, board: board.split(" "), price });
  for (const seat of table.seats.slice(2)) seat.folded = true;
  Object.assign(table.seats[0], { stack: allIn ? 0 : 1000, committed: pot + price,
    round: price, pressure: price ? 0.65 : 0 });
  Object.assign(table.seats[1], { cards: cards.split(" "), committed: pot });
  Object.defineProperty(table.seats[0], "cards", { get: () => assert.fail("The bot read hidden cards.") });
  Object.defineProperty(table, "deck", { get: () => assert.fail("The bot read the remaining deck.") });
  return table;
}

test("bots value bet the nuts, call affordable draws, and fold weak hands to costly bets", () => {
  const strong = botScenario("As Ah", "Ad Ac 2d 2h 9s", 0, 100);
  const value = botMove(strong, seededRandom(2));
  assert.equal(value.type, "raise");
  assert.ok(value.total >= strong.legal().min && value.total <= strong.legal().max);
  const draw = botScenario("Ks 7s", "As Js 6d 2h", 20, 90, true);
  assert.deepEqual(botMove(draw, seededRandom(5)), { type: "call" });
  const weak = botScenario("7c 2h", "As Kd Qh 9c 4s", 500, 50);
  assert.deepEqual(botMove(weak, seededRandom(9)), { type: "fold" });
  const tied = botScenario("7c 2h", "As Ks Qs Js Ts", 500, 50);
  assert.deepEqual(botMove(tied, seededRandom(12)), { type: "call" });
});

test("ten-handed opening ranges keep premium hands, respect position and ignore unseen cards", () => {
  const table = new Table({});
  table.start({ cards: CARDS, source: "local" });
  const opener = table.actor;
  assert.equal(opener, 3);
  const openerSeat = table.seats[opener];
  for (const other of table.seats.filter(seat => seat !== openerSeat)) {
    Object.defineProperty(other, "cards", { configurable: true, get() { assert.fail("Read opponent cards."); } });
  }
  Object.defineProperty(table, "deck", { get() { assert.fail("Read future cards."); } });
  for (const cards of ["As Ah", "Ks Kh", "As Ks", "7c 2d"]) {
    openerSeat.cards = cards.split(" ");
    for (let seed = 1; seed <= 500; seed++) {
      assert.equal(botMove(table, seededRandom(seed)).type, cards.startsWith("7") ? "fold" : "raise");
    }
  }
  openerSeat.cards = ["As", "5s"];
  assert.equal(botMove(table, seededRandom(1)).type, "fold");
  table.botDifficulty = "easy";
  assert.notEqual(botMove(table, seededRandom(1)).type, "fold");
  table.botDifficulty = "expert";
  while (table.actor !== table.dealer) table.act("fold");
  const button = table.seats[table.actor];
  Object.defineProperty(button, "cards", { value: ["Ks", "5s"] });
  assert.notEqual(botMove(table, seededRandom(7)).type, "fold");
});

test("public stacks and contribution caps weight side-pot equity", () => {
  const board = "As Ks Qs Js Ts".split(" ");
  const share = estimateEquity(["2h", "3d"], board, [0, 0], seededRandom(17), [
    { weight: 0.25, opponents: [0, 1] }, { weight: 0.75, opponents: [1] },
  ]);
  assert.ok(Math.abs(share - (0.25 / 3 + 0.75 / 2)) < 1e-10);
});

function sampleMoves(table, samples = 240) {
  const moves = { raise: 0, call: 0, check: 0, fold: 0 };
  for (let i = 0; i < samples; i++) {
    const move = botMove(table, seededRandom(Math.imul(i + 1, 2654435761)));
    if (move.type === "raise") {
      const legal = table.legal();
      assert.ok(legal.canRaise && move.total >= legal.min && move.total <= legal.max);
    }
    moves[move.type]++;
  }
  return moves;
}

test("the big blind sometimes three-bets a late opener with a suited blocker", () => {
  const table = new Table({ seatCount: 3 });
  table.start({ cards: CARDS, source: "local" });
  table.act("raise", 50);
  table.act("fold");
  assert.equal(table.actor, table.big);
  const blind = table.seats[table.big];
  blind.cards = ["As", "5s"];
  const blocker = sampleMoves(table).raise;
  assert.ok(blocker > 25 && blocker < 160, String(blocker));
  blind.cards = ["6s", "5s"];
  assert.equal(sampleMoves(table).raise, 0);
  const old = JSON.parse(JSON.stringify(table));
  delete old.aggressors;
  delete old.preset;
  const restored = Object.assign(new Table(), old);
  const move = botMove(restored, seededRandom(125));
  restored.act(move.type, move.total);
});

test("an air bluff can continue on an overcard, slow down on a brick and fold to a river raise", () => {
  const line = (board, price = 0) => {
    const table = botScenario("6s 4s", board, price, 100);
    table.aggressors = [[1], [1], [1], []];
    return table;
  };
  const scare = line("Kc 8d 2h As");
  const blank = line("Kc 8d 2h 9h");
  const scareBets = sampleMoves(scare).raise;
  const blankBets = sampleMoves(blank).raise;
  assert.ok(scareBets > blankBets * 1.7 && scareBets < 215, String([scareBets, blankBets]));
  const sticky = scare.seats[0];
  Object.assign(sticky, { betsFaced: 16, foldsToBets: 1 });
  const callsOften = sampleMoves(scare).raise;
  sticky.foldsToBets = 14;
  assert.ok(sampleMoves(scare).raise > callsOften * 1.8);
  const river = line("Kc 8d 2h Qs Jd", 500);
  river.aggressors[3] = [1, 0];
  river.seats[1].round = 60;
  assert.equal(sampleMoves(river).fold, 240);
});

test("draws can raise a flop bet and a nut-flush blocker can represent a river flush", () => {
  const draw = botScenario("8s 7s", "Ks 6s 2h", 45, 100);
  draw.aggressors[1] = [0];
  const raises = sampleMoves(draw).raise;
  assert.ok(raises > 12 && raises < 170, String(raises));
  const river = botScenario("As 3c", "Ks 8s 2h Qd 9s", 0, 100);
  river.aggressors = [[1], [1], [1], []];
  const withBlocker = sampleMoves(river).raise;
  river.seats[1].cards = ["Ah", "3c"];
  const withoutBlocker = sampleMoves(river).raise;
  assert.ok(withBlocker > withoutBlocker + 15, String([withBlocker, withoutBlocker]));
});

test("deep relaxed tables play cheap speculative hands and let them go against large raises", () => {
  const table = new Table({ seatCount: 10, startingStack: 5000 });
  table.start({ cards: CARDS, source: "local" });
  table.seats[table.actor].cards = ["Qs", "4h"];
  assert.equal(sampleMoves(table).fold, 240);
  table.pace = { preset: "relaxed" }; // Also covers a saved table from before preset was on Table.
  assert.ok(sampleMoves(table).call > 130);
  table.act("raise", 2400);
  table.seats[table.actor].cards = ["6s", "3s"];
  assert.ok(sampleMoves(table).fold > 225);
});

test("best five cards, ace-low straights, kickers and ties", () => {
  assert.equal(hand("As Ks Qs Js Ts 2d 3c").name, "Royal flush");
  assert.deepEqual(hand("As 2d 3c 4s 5d Jh Kh").score, [4, 5]);
  assert.deepEqual(hand("As Ah Ad Ks Kh Kd 2c").score, [6, 14, 13]);
  assert.ok(compareHands(hand("As Ah Kd 9c 7d 3h 5s").score, hand("Ad Ac Qd 9c 7d 3h 5s").score) > 0);
  assert.equal(compareHands(hand("As Ks Qs Js Ts 2d 3c").score, hand("Ah Kh Qh Jh Th 4d 5c").score), 0);
});

test("deck loader accepts the documented API format and falls back on invalid responses", async () => {
  const api = await loadDeck(async () => new Response(JSON.stringify({
    success: true, cards: CARDS.map(card => ({ code: card.toUpperCase().replace("T", "0") })),
  })));
  assert.equal(api.source, "api");
  assert.deepEqual(api.cards, CARDS);
  const local = await loadDeck(async () => new Response("{}"));
  assert.equal(local.source, "local");
  assert.equal(new Set(local.cards).size, 52);
});

test("side pot excludes the shortest stack and returns uncontested chips", () => {
  const table = new Table();
  table.dealer = 5;
  table.board = "2c 3d 7h 9s Jc".split(" ");
  for (const seat of table.seats) seat.folded = true;
  const fixture = [
    ["As Ah", 100], ["Ks Kh", 300], ["Qs Qh", 500],
  ];
  fixture.forEach(([cards, committed], index) => Object.assign(table.seats[index], {
    folded: false, cards: cards.split(" "), committed, stack: 1000 - committed,
  }));
  table.settle(true);
  assert.deepEqual(table.result.payouts, [300, 400, 0, 0, 0, 0]);
  assert.deepEqual(table.result.refunds, [0, 0, 200, 0, 0, 0]);
  assert.deepEqual(table.result.pots, [
    { amount: 300, shares: [{ seat: 0, amount: 300 }] },
    { amount: 400, shares: [{ seat: 1, amount: 400 }] },
  ]);
  assert.equal(table.seats.reduce((total, seat) => total + seat.stack, 0), 6000);
});

test("split pots award the odd chip clockwise from the dealer", () => {
  const table = new Table();
  table.dealer = 0;
  table.board = "As Ks Qs Js Ts".split(" ");
  for (const seat of table.seats) seat.folded = true;
  ["2s 3s", "4s 5s", "6s 7s"].forEach((cards, index) => Object.assign(table.seats[index], {
    folded: index === 2, cards: cards.split(" "), committed: 5, stack: 995,
  }));
  table.settle(true);
  assert.deepEqual(table.result.payouts, [7, 8, 0, 0, 0, 0]);
  assert.deepEqual(table.result.pots, [{ amount: 15, shares: [{ seat: 1, amount: 8 }, { seat: 0, amount: 7 }] }]);
});

test("folded contributors do not create side pots or award extra odd chips", () => {
  const table = new Table();
  table.dealer = 0;
  table.board = "As Ks Qs Js Ts".split(" ");
  [5, 5, 1, 2, 3, 0].forEach((committed, i) => Object.assign(table.seats[i], {
    folded: i > 1, cards: i === 0 ? ["2s","3s"] : i === 1 ? ["4s","5s"] : [], committed,
  }));
  table.settle(true);
  assert.deepEqual(table.result.pots, [{ amount: 16, shares: [{ seat: 1, amount: 8 }, { seat: 0, amount: 8 }] }]);
});

test("a short all-in requires matching but does not reopen action", () => {
  const table = new Table();
  table.seats[5].stack = 55;
  table.start({ cards: shuffledDeck(), source: "local" });
  assert.equal(table.actor, 3);
  table.act("raise", 40);
  table.act("call");
  table.act("raise", 55);
  assert.equal(table.legal().min, 75);
  for (let step = 0; step < 3; step++) table.act("call");
  assert.equal(table.actor, 3);
  assert.equal(table.legal().toCall, 15);
  assert.equal(table.legal().canRaise, false);
});

test("heads-up dealer posts the small blind and acts first before the flop", () => {
  const table = new Table();
  table.seats.slice(2).forEach(seat => { seat.stack = 0; });
  table.start({ cards: shuffledDeck(), source: "local" });
  assert.equal(table.small, table.dealer);
  assert.equal(table.actor, table.small);
  table.act("call");
  table.act("check");
  assert.equal(table.street, "Flop");
  assert.equal(table.actor, table.big);
});

test("hundreds of simulated hands terminate with every chip and unique cards", () => {
  let totalHands = 0;
  for (let match = 0; match < 70; match++) {
    const table = new Table();
    for (let round = 0; round < 25 && !table.matchOver; round++) {
      table.start({ cards: shuffledDeck(), source: "local" });
      let moves = 0;
      while (!table.ended) {
        assert.ok(++moves < 180);
        const { type, total } = botMove(table);
        table.act(type, total);
        const chips = table.seats.reduce((sum, seat) => sum + seat.stack, 0);
        assert.equal(chips + (table.ended ? 0 : table.pot), 6000);
      }
      const dealt = [...table.seats.flatMap(seat => seat.cards), ...table.board, ...table.deck];
      assert.equal(dealt.length, new Set(dealt).size);
      totalHands++;
    }
  }
  assert.ok(totalHands > 200);
});

test("game API protects hidden cards and rejects concurrent duplicate actions", async t => {
  const server = createRoomServer().listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const create = await fetch(`${origin}/api/tables`, { method: "POST" });
  assert.equal(create.status, 201);
  const table = await create.json();
  assert.equal(table.actor, 0);
  assert.equal(table.players[0].cards.length, 2);
  assert.ok(table.players.slice(1).every(seat => seat.cards.length === 0));
  const url = `${origin}/api/tables/${table.id}`;
  const act = () => fetch(`${url}/action`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: table.revision, type: "fold" }),
  });
  const [a, b] = await Promise.all([act(), act()]);
  assert.deepEqual([a.status, b.status].sort(), [200, 409]);
  await Promise.all([a.json(), b.json()]);
  const state = await (await fetch(url)).json();
  assert.equal(state.revision, 2);
  assert.equal(state.actor, -1);
  const next = await fetch(`${url}/next`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ revision: state.revision }),
  });
  assert.equal(next.status, 200);
  assert.equal((await next.json()).hand, 2);
});

test("two friends join one table and see only their own hole cards", async t => {
  const server = createRoomServer().listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}/api/rooms`;
  const request = async (path, { data, token } = {}) => {
    const response = await fetch(origin + path, {
      method: data ? "POST" : "GET",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), "Content-Type": "application/json" },
      body: data && JSON.stringify(data),
    });
    return { status: response.status, body: await response.json() };
  };
  const created = await request("", { data: { name: "Host" } });
  assert.equal(created.status, 201);
  const { token: host, code } = created.body;
  const path = `/${code}`;
  assert.equal((await request(path)).status, 401);
  const joined = await request(path + "/join", { data: { name: "Guest" } });
  assert.equal(joined.status, 201);
  const { token: guest, revision } = joined.body;
  assert.equal(joined.body.seats.filter(seat => seat.human).length, 2);
  assert.equal((await request(path + "/start", { token: guest, data: { revision } })).status, 422);
  let current = await request(path + "/start", { token: host, data: { revision } });
  assert.equal(current.status, 200);

  // If the bots fold to the guest's big blind, try the next deal with a different deck.
  for (let hand = 0; current.body.ended && hand < 12; hand++) {
    current = await request(path + "/next", { token: host, data: { revision: current.body.revision } });
  }
  const shared = await request(path, { token: guest });
  assert.equal(current.body.revision, shared.body.revision);
  assert.deepEqual(current.body.seats[1].cards, ["back", "back"]);
  assert.deepEqual(shared.body.seats[0].cards, ["back", "back"]);
  assert.equal(current.body.seats[0].cards.length, 2);
  assert.equal(shared.body.seats[1].cards.length, 2);
  assert.ok(!current.body.seats[0].cards.some(card => shared.body.seats[1].cards.includes(card)));
  assert.equal((await request(path + "/join", { data: { name: "Late guest" } })).status, 409);
  const inTurn = current.body.actor === 0 ? host : guest;
  const outOfTurn = inTurn === host ? guest : host;
  const data = { revision: current.body.revision, type: "fold" };
  assert.equal((await request(path + "/action", { token: outOfTurn, data })).status, 422);
  const action = await request(path + "/action", { token: inTurn, data });
  assert.equal(action.status, 200);
  assert.equal((await request(path, { token: outOfTurn })).body.revision, data.revision + 1);
});

test("GitHub Pages transport runs a shared room over a peer data channel", async t => {
  const registry = new Map();
  let index = 0;
  class Link extends EventEmitter {
    open = false;
    send(packet) { queueMicrotask(() => this.remote.emit("data", structuredClone(packet))); }
  }
  class SimulatedPeer extends EventEmitter {
    constructor(id) {
      super();
      this.id = typeof id === "string" ? id : `guest-${++index}`;
      registry.set(this.id, this);
      queueMicrotask(() => this.emit("open", this.id));
    }
    connect(id) {
      const incoming = new Link();
      const outgoing = new Link();
      incoming.remote = outgoing;
      outgoing.remote = incoming;
      queueMicrotask(() => {
        registry.get(id).emit("connection", incoming);
        incoming.open = outgoing.open = true;
        incoming.emit("open");
        outgoing.emit("open");
      });
      return outgoing;
    }
    destroy() { registry.delete(this.id); }
  }
  globalThis.Peer = SimulatedPeer;
  const host = await import("./direct.mjs?host");
  const guest = await import("./direct.mjs?guest");
  t.after(() => { host.closeDirectRoom(); guest.closeDirectRoom(); delete globalThis.Peer; });
  const table = await host.directRoomRequest("", { data: { name: "Host" } });
  const path = `/${table.code}`;
  const joined = await guest.directRoomRequest(`${path}/join`, { data: { name: "Guest" } });
  assert.equal(joined.you, 1);
  assert.equal((await host.directRoomRequest(path, { token: table.token })).seats[1].name, "Guest");
  let playing = await host.directRoomRequest(`${path}/start`, { token: table.token, data: { revision: joined.revision } });
  for (let hand = 0; playing.ended && hand < 12; hand++) {
    playing = await host.directRoomRequest(`${path}/next`, { token: table.token, data: { revision: playing.revision } });
  }
  const remote = await guest.directRoomRequest(path, { token: joined.token });
  assert.deepEqual(remote.seats[0].cards, ["back", "back"]);
  assert.equal(remote.revision, playing.revision);
  const current = playing.actor === 0 ? [host, table] : [guest, joined];
  const after = await current[0].directRoomRequest(`${path}/action`, { token: current[1].token, data: {
    revision: playing.revision, type: "fold",
  } });
  assert.equal(after.revision, playing.revision + 1);
});
