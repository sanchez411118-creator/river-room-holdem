import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryRooms, handleRooms } from "./rooms.mjs";
import { SKIN_IDS } from "./roster.mjs";
import { tournamentLooks } from "./seat-looks.mjs";

function client(storage) {
  return async (path, token, data) => {
    const res = await handleRooms(new Request("https://table.example/api/rooms" + path, {
      method: data ? "POST" : "GET",
      headers: token ? { Authorization: "Bearer " + token } : {},
      body: data && JSON.stringify(data),
    }), storage);
    return { status: res.status, ...await res.json() };
  };
}

test("every wardrobe character syncs to another player without touching the current hand", async () => {
  const call = client(createMemoryRooms());
  const host = await call("", null, { name: "A", seatCount: 2, fillBots: false });
  const path = "/" + host.code;
  const guest = await call(path + "/join", null, { name: "B", skin: SKIN_IDS[0] });
  const start = await call(path + "/start", host.token, {revision:guest.revision});
  for (const skin of SKIN_IDS) {
    const chosen = await call(path + "/skin", guest.token, {skin});
    assert.equal(chosen.status, 200);
    const watching = await call(path, host.token);
    assert.equal(watching.seats[1].skin, skin);
    assert.equal(watching.actor, start.actor);
    assert.equal(watching.deadline, start.deadline);
    assert.equal(watching.pot, start.pot);
    assert.deepEqual(watching.seats[0].cards, start.seats[0].cards);
    assert.deepEqual(watching.seats[1].cards, ["back", "back"]);
  }
});

test("a tournament keeps its cast on reconnect and different tables draw from the whole wardrobe", () => {
  assert.deepEqual(tournamentLooks("ROOM/1"), tournamentLooks("ROOM/1"));
  assert.notDeepEqual(tournamentLooks("ROOM/1"), tournamentLooks("ROOM/2"));
  const seen = new Set();
  for (let n=0; n<150; n++) {
    const seats = tournamentLooks("training/" + n).slice(1, 10);
    assert.equal(new Set(seats).size, seats.length);
    seats.forEach(skin => seen.add(skin));
  }
  assert.deepEqual(seen, new Set(SKIN_IDS));
});

test("concurrent retries recover one room and seat; returning players see only their own cards", async () => {
  const store = createMemoryRooms(), call = client(store);
  const create = { name: "房主", skin: "miyabi", seatCount: 2, fillBots: false, requestId: crypto.randomUUID() };
  const hosts = await Promise.all([call("", null, create), call("", null, create)]);
  const [host] = hosts, path = "/" + host.code;
  assert.deepEqual(hosts.map(s => s.status).sort(), [200, 201]);
  assert.equal(hosts[1].token, host.token);
  const join = { name: "朋友", skin: "ellen", requestId: crypto.randomUUID() };
  const guests = await Promise.all([call(path + "/join", null, join), call(path + "/join", null, join)]);
  const [guest] = guests;
  assert.deepEqual(guests.map(s => s.status).sort(), [200, 201]);
  assert.equal(guests[1].token, guest.token);
  const game = await call(path + "/start", host.token, { revision: guest.revision });
  assert.equal(game.started, true);
  assert.deepEqual(game.seats.map(s => s.skin), ["miyabi", "ellen"]);
  const returning = await client(store)(path, guest.token);
  assert.equal(returning.you, guest.you);
  assert.equal(returning.revision, game.revision);
  assert.deepEqual(returning.seats[0].cards, ["back", "back"]);
  assert.ok(returning.seats[1].cards.every(card => card.length === 2));
  assert.deepEqual(game.seats[1].cards, ["back", "back"]);
  const style = await call(path + "/skin", guest.token, { skin: "qingyi" });
  assert.equal(style.deadline, game.deadline);
  assert.equal(style.pot, game.pot);
  assert.equal((await call(path + "/skin", guest.token, { skin: "qingyi" })).revision, style.revision);
  assert.equal((await call(path, host.token)).seats[1].skin, "qingyi");
  for (const secret of [host.token, guest.token, create.requestId, join.requestId]) {
    assert.equal(JSON.stringify(returning).includes(secret), false);
  }
  assert.equal((await call(path + "/join", null, join)).token, guest.token);
  assert.equal((await call(path + "/join", null, { ...join, requestId: crypto.randomUUID() })).status, 409);
  const actor = game.actor === host.you ? host : guest;
  const fold = { revision: style.revision, type: "fold" };
  assert.equal((await call(path + "/action", actor.token, fold)).status, 200);
  const replay = await call(path + "/action", actor.token, fold);
  assert.equal(replay.status, 409);
  assert.equal(replay.revision, style.revision + 1);
});

test("host absence, rematch confirmations and absent seats preserve private ownership", async () => {
  const store = createMemoryRooms(), call = client(store);
  const host = await call("", null, { name: "A", seatCount: 3, fillBots: false });
  const path = "/" + host.code;
  const guest = await call(path + "/join", null, { name: "B", skin: "unknown" });
  const other = await call(path + "/join", null, { name: "C", skin: "miyabi" });
  assert.equal(guest.seats[1].skin, null);
  assert.equal((await call(path + "/takeover", guest.token, { revision: other.revision })).status, 422);
  const snapshot = await store.get(host.code);
  snapshot.lastHostSeen = Date.now() - 65000;
  await store.put(snapshot, snapshot.revision);
  const takeover = await call(path + "/takeover", guest.token, { revision: snapshot.revision });
  assert.equal(takeover.isHost, true);
  assert.equal((await call(path, host.token)).isHost, false);
  const started = await call(path + "/start", guest.token, { revision: takeover.revision });
  assert.equal(started.isHost, true);
  // Prepare a completed tournament to test admission to the next one independently of hand outcomes.
  const finished = await store.get(host.code);
  finished.table.actor = -1;
  finished.table.seats.forEach((s, i) => { s.stack = i === 2 ? 9000 : 0; });
  finished.deadline = null;
  await store.put(finished, finished.revision);
  const rematch = await call(path + "/rematch", guest.token, { revision: started.revision });
  assert.equal(rematch.started, false);
  assert.equal(rematch.hand, 0);
  assert.equal(rematch.tournament, 2);
  assert.equal(rematch.rematchWaiting, 2);
  assert.ok(rematch.seats.every(s => s.stack === 3000 && s.cards.length === 0));
  const confirmed = await call(path + "/ready", other.token, { revision: rematch.revision });
  assert.equal(confirmed.rematchWaiting, 1);
  assert.equal((await call(path + "/start", guest.token, { revision: confirmed.revision })).status, 422);
  const waiting = await store.get(host.code);
  waiting.confirmBy = Date.now() - 1;
  await store.put(waiting, waiting.revision);
  const fresh = await call(path + "/start", guest.token, { revision: confirmed.revision });
  assert.equal(fresh.started, true);
  assert.equal(fresh.you, 0);
  assert.equal(fresh.isHost, true);
  assert.deepEqual(fresh.seats.map(s => s.name), ["B", "C"]);
  assert.equal((await call(path, other.token)).you, 1);
  assert.equal((await call(path, host.token)).status, 403);
});

test("APK and Pages select the shared server; invite links contain only a code and seats survive a new tab", async t => {
  const store = createMemoryRooms();
  const memory = () => {
    const items = new Map();
    return { setItem: (k,v) => items.set(k,v), getItem: k => items.get(k) || null, removeItem: k => items.delete(k) };
  };
  const hosted = "https://river-room-holdem.cubicbride.chatgpt.site";
  const apkOrigin = new URL("https://appassets.androidplatform.net/table/index.html");
  const savedFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = savedFetch;
    for (const name of ["location", "sessionStorage", "localStorage"]) delete globalThis[name];
  });
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: memory() });
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, writable: true, value: memory() });
  globalThis.location = apkOrigin;
  globalThis.fetch = async (url, init) => {
    assert.equal(new URL(url).origin, hosted);
    assert.equal(init.credentials, "omit");
    return handleRooms(new Request(url, init), store);
  };
  const apk = await import("./online.mjs?test=apk");
  const created = await apk.roomRequest("", { data: { name: "A", requestId: apk.admissionKey("create", ["A"]) } });
  apk.rememberSeat(created.code, created.token);
  assert.equal(apk.publicInviteURL(created.code), hosted + "/invite?room=" + created.code);
  globalThis.sessionStorage = memory();
  const restarted = await import("./online.mjs?test=restarted");
  assert.equal(restarted.lastRoom(), created.code);
  assert.equal(restarted.savedSeat(created.code), created.token);
  assert.equal((await restarted.roomRequest("/" + created.code, { token: restarted.savedSeat(created.code) })).you, 0);
  globalThis.location = new URL("https://sanchez411118-creator.github.io/river-room-holdem/");
  const pages = await import("./online.mjs?test=pages");
  const joined = await pages.roomRequest("/" + created.code + "/join", { data: { name: "B" } });
  assert.equal(joined.you, 1);
  restarted.leaveSeat(created.code);
  assert.equal(restarted.lastRoom(), null);
  assert.equal(restarted.savedSeat(created.code), created.token);
});
