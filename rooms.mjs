import { Table, botMove, shuffledDeck } from "./poker.mjs";
import { tableSetup } from "./setup.mjs";

const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const turnTime = 45_000;
const roomTime = 60 * 60 * 1000;
const respond = (data, status = 200) => Response.json(data, {
  status,
  headers: {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Cache-Control": "no-store",
  },
});
const fail = (error, status) => respond({ error }, status);
const hydrate = snapshot => Object.assign(new Table(), snapshot);
const roomCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(value => alphabet[value & 31]).join("");
const cleanName = input => typeof input === "string" ? input.trim().replace(/\s+/g, " ").slice(0, 18) : "";

function view(room, player) {
  const table = hydrate(room.table);
  const humans = room.players.filter(Boolean).length;
  return {
    code: room.code, revision: room.revision, you: player, started: room.started,
    deadline: room.deadline, nextDealAt: room.nextDealAt, pace: room.pace,
    canStart: !room.started && player === 0 && (room.fillBots !== false || humans >= 2),
    fillBots: room.fillBots !== false, isHost: player === 0,
    settings: table.settings, blind: table.blind, blindLevel: table.blindLevel,
    playersRemaining: table.playersRemaining, champion: table.champion,
    ...{
      hand: table.hand, ended: table.ended, finished: table.ended && table.seats.filter(seat => seat.stack > 0).length < 2,
      street: table.street, actor: table.actor, board: table.board, pot: table.pot,
      price: table.price, dealer: table.dealer, small: table.small, big: table.big, history: table.history,
      legal: table.actor === player ? table.legal() : null,
      result: table.result && { payouts: table.result.payouts, showdown: table.result.showdown },
    },
    seats: table.seats.map((seat, index) => ({
      name: room.fillBots === false && !room.started && !room.players[index] ? "Open seat" : seat.name,
      stack: seat.stack, folded: seat.folded, round: seat.round, last: seat.last,
      human: Boolean(room.players[index]), committed: seat.committed,
      cards: index === player || table.result?.showdown && !seat.folded
        ? seat.cards : seat.cards.map(() => "back"),
    })),
  };
}

function advance(room, table, now) {
  while (table.actor >= 0 && !room.players[table.actor]) {
    const { type, total } = botMove(table);
    table.act(type, total);
  }
  room.table = table;
  room.deadline = table.actor >= 0 ? now + (room.pace ? room.pace.turnSeconds * 1000 : turnTime) : null;
  room.nextDealAt = room.pace && table.ended && !table.matchOver ? now + room.pace.delaySeconds * 1000 : null;
}

function start(room, table, now) {
  table.start({ cards: shuffledDeck(), source: "room" });
  advance(room, table, now);
}

export function createMemoryRooms() {
  const rooms = new Map();
  return {
    async insert(room) {
      const now = Date.now();
      for (const [code, old] of rooms) if (old.expires <= now) rooms.delete(code);
      if (rooms.size >= 500) throw new Error("Room capacity reached.");
      if (rooms.has(room.code)) return false;
      rooms.set(room.code, structuredClone(room));
      return true;
    },
    async get(code) { return structuredClone(rooms.get(code)); },
    async put(room, revision) {
      if (rooms.get(room.code)?.revision !== revision) return false;
      rooms.set(room.code, structuredClone(room));
      return true;
    },
  };
}

async function bodyOf(request) {
  const reader = request.body?.getReader();
  if (!reader) return {};
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2048) {
      await reader.cancel();
      return null;
    }
    body += decoder.decode(value, { stream: true });
  }
  try { return JSON.parse(body + decoder.decode()); } catch { return null; }
}

export async function handleRooms(request, storage) {
  const { pathname } = new URL(request.url);
  const { method } = request;
  if (method === "OPTIONS") return respond({});
  const now = Date.now();
  const creating = pathname === "/api/rooms" && method === "POST";
  const match = pathname.match(/^\/api\/rooms\/([2-9A-HJ-NP-Z]{8})(?:\/(join|start|action|next))?$/);
  if (!creating && !match) return fail("Room route not found.", 404);
  if (method !== "GET" && method !== "POST") return fail("Method not allowed.", 405);
  const body = method === "POST" ? await bodyOf(request) : {};
  if (!body || typeof body !== "object") return fail("Invalid request.", 400);
  if (creating) {
    const name = cleanName(body.name);
    if (!name) return fail("Enter a display name.", 400);
    let pace;
    try { pace = tableSetup(body.preset, body.seatCount); } catch (error) { return fail(error.message, 400); }
    if (body.fillBots !== undefined && typeof body.fillBots !== "boolean") return fail("Choose how to fill empty seats.", 400);
    const table = new Table(pace);
    table.solo = false;
    table.seats[0].name = name;
    const token = crypto.randomUUID();
    const room = { revision: 1, started: false, deadline: null, expires: now + roomTime,
      pace, fillBots: body.fillBots !== false, nextDealAt: null,
      players: table.seats.map((_, index) => index === 0 ? token : null), table };
    for (let attempt = 0; attempt < 4; attempt++) {
      room.code = roomCode();
      if (await storage.insert(room)) return respond({ token, ...view(room, 0) }, 201);
    }
    return fail("Could not create a room. Please try again.", 503);
  }
  const [, code, route] = match;
  const joining = method === "POST" && route === "join";
  const token = request.headers.get("Authorization")?.match(/^Bearer ([A-Fa-f0-9-]{36})$/)?.[1];
  if (!joining && !token) return fail("Join this room first.", 401);
  if (Boolean(route) !== (method === "POST")) return fail("Method not allowed.", 405);
  let joinToken;

  for (let attempt = 0; attempt < 4; attempt++) {
    const room = await storage.get(code);
    if (!room || room.expires <= now) return fail("Room not found or expired.", 404);
    const revision = room.revision;
    const table = hydrate(room.table);
    const player = token ? room.players.indexOf(token) : -1;
    if (joining) {
      if (player >= 0) return respond(view(room, player));
      const name = cleanName(body.name);
      if (!name) return fail("Enter a display name.", 400);
      if (room.started && room.pace) return fail("This tournament has started. Join the next tournament.", 409);
      if (room.started && !table.ended) return fail("A hand is in progress. Join when it ends.", 409);
      const seat = room.players.findIndex((member, index) => !member && table.seats[index].stack > 0);
      if (seat < 0) return fail("This room has no open seats.", 409);
      joinToken ||= crypto.randomUUID();
      room.players[seat] = joinToken;
      table.seats[seat].name = name;
      room.table = table;
      room.revision++;
      room.expires = now + roomTime;
      if (await storage.put(room, revision)) return respond({ token: joinToken, ...view(room, seat) }, 201);
      continue;
    }
    if (player < 0) return fail("This seat is unavailable. Join the room again.", 403);
    if (room.nextDealAt && now >= room.nextDealAt) {
      start(room, table, now);
      room.revision++;
      room.expires = now + roomTime;
      if (!await storage.put(room, revision)) continue;
      if (route) return respond({ error: "The next hand has started.", ...view(room, player) }, 409);
      return respond(view(room, player));
    }
    if (room.deadline && now >= room.deadline) {
      const name = table.seats[table.actor].name;
      table.note(`${name} ran out of time`);
      table.act(table.legal().toCall ? "fold" : "check");
      advance(room, table, now);
      room.revision++;
      room.expires = now + roomTime;
      if (!await storage.put(room, revision)) continue;
      if (route) return respond({ error: "The turn timer expired.", ...view(room, player) }, 409);
      return respond(view(room, player));
    }
    if (!route) return respond(view(room, player));
    if (body.revision !== revision) return respond({ error: "The room has changed.", ...view(room, player) }, 409);
    try {
      if (route === "start" && player === 0 && !room.started) {
        if (room.fillBots === false) {
          const count = room.players.filter(Boolean).length;
          if (count < 2) return fail("Invite at least one more player to start.", 422);
          // Waiting-room seats are assigned in order and remain stable from here on.
          room.players.length = count;
          table.seats.length = count;
          table.settings = { ...table.settings, seatCount: count };
        }
        room.started = true;
        start(room, table, now);
      } else if (route === "next" && (!room.pace || player === 0) && table.ended && table.seats.filter(seat => seat.stack > 0).length > 1) {
        start(room, table, now);
      } else if (route === "action" && table.actor === player) {
        table.act(body.type, body.total);
        advance(room, table, now);
      } else {
        return fail("That action is not available.", 422);
      }
    } catch (error) {
      return fail(error.message, 422);
    }
    room.revision++;
    room.expires = now + roomTime;
    if (await storage.put(room, revision)) return respond(view(room, player));
  }
  return fail("The room is busy. Try again.", 409);
}
