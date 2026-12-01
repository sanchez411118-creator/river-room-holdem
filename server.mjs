import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { Table, botMove, shuffledDeck } from "./poker.mjs";
import { createMemoryRooms, handleRooms } from "./rooms.mjs";
import { assetTypes } from "./assets.mjs";
import { tableSetup } from "./setup.mjs";

const assets = new Map(Object.entries(assetTypes).map(([name, type]) => [`/${name}`, [name, type]]));
assets.set("/", assets.get("/index.html"));
assets.set("/invite", assets.get("/index.html"));
const ttl = 60 * 60 * 1000;
const port = Number(process.env.PORT || 8787);

function sendJson(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(data));
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 2048) chunks.push(chunk);
  }
  if (size > 2048) return null;
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { return null; }
}

function state({ table, revision }) {
  return {
    revision, hand: table.hand, street: table.street, board: table.board, dealer: table.dealer,
    smallBlind: table.small, bigBlind: table.big, actor: table.actor, pot: table.pot,
    matchOver: table.matchOver, settings: table.settings, blind: table.blind, blindLevel: table.blindLevel,
    playersRemaining: table.playersRemaining, champion: table.champion,
    legal: table.actor === 0 ? table.legal() : null, history: table.history,
    players: table.seats.map((seat, index) => ({
      name: seat.name, stack: seat.stack, folded: seat.folded, committed: seat.committed,
      cards: index === 0 || table.result?.showdown && !seat.folded ? seat.cards : [],
    })),
    result: table.result,
  };
}

function playBots(table) {
  while (table.actor > 0) {
    const { type, total } = botMove(table);
    table.act(type, total);
  }
}

function deal(table) {
  table.start({ cards: shuffledDeck(), source: "local" });
  playBots(table);
}

export function createRoomServer() {
  const sessions = new Map();
  const rooms = createMemoryRooms();
  return createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url, "http://localhost");
      const { method } = request;
      const asset = assets.get(pathname);
      if (asset && (method === "GET" || method === "HEAD")) {
        const [file, type] = asset;
        const buffer = await readFile(new URL(file, import.meta.url));
        response.writeHead(200, { "Content-Type": type, "Content-Length": buffer.length });
        return response.end(method === "HEAD" ? undefined : buffer);
      }
      if (pathname === "/api/health" && method === "GET") return sendJson(response, 200, { ok: true });
      if (pathname === "/api/rooms" || pathname.startsWith("/api/rooms/")) {
        const input = new Request(new URL(pathname, "http://localhost"), {
          method, headers: request.headers,
          ...(method === "POST" ? { body: request, duplex: "half" } : {}),
        });
        const output = await handleRooms(input, rooms);
        response.writeHead(output.status, Object.fromEntries(output.headers));
        return response.end(Buffer.from(await output.arrayBuffer()));
      }
      if (pathname === "/api/tables" && method === "POST") {
        const now = Date.now();
        for (const [id, session] of sessions) if (now - session.seen >= ttl) sessions.delete(id);
        if (sessions.size >= 500) return sendJson(response, 503, { error: "Table capacity reached." });
        const id = randomUUID();
        const hasBody = Number(request.headers["content-length"]) > 0 || request.headers["transfer-encoding"];
        const input = hasBody ? await readJson(request) : {};
        if (!input || typeof input !== "object" || Array.isArray(input)) return sendJson(response, 400, { error: "Invalid table settings." });
        let pace;
        try { pace = tableSetup(input.preset, input.seatCount); } catch (error) {
          return sendJson(response, 400, { error: error.message });
        }
        const session = { table: new Table(pace), revision: 1, seen: now };
        deal(session.table);
        sessions.set(id, session);
        return sendJson(response, 201, { id, ...state(session) });
      }
      const match = pathname.match(/^\/api\/tables\/([a-f0-9-]{36})(?:\/(action|next))?$/);
      if (!match) return sendJson(response, 404, { error: "Route not found." });
      const [, id, route] = match;
      const session = sessions.get(id);
      if (!session || Date.now() - session.seen >= ttl) {
        sessions.delete(id);
        return sendJson(response, 404, { error: "Table not found or expired." });
      }
      session.seen = Date.now();
      if (method === "GET" && !route) return sendJson(response, 200, state(session));
      if (method !== "POST" || !route) return sendJson(response, 405, { error: "Method not allowed." });
      const body = await readJson(request);
      if (!body || !Number.isInteger(body.revision)) return sendJson(response, 400, { error: "A valid revision is required." });
      if (body.revision !== session.revision) return sendJson(response, 409, { error: "Table changed.", ...state(session) });
      try {
        if (route === "next") {
          if (!session.table.ended || session.table.matchOver) throw new Error("This table cannot start another hand.");
          deal(session.table);
        } else {
          if (session.table.actor !== 0) throw new Error("It is not your turn.");
          session.table.act(body.type, body.total);
          playBots(session.table);
        }
      } catch (error) {
        return sendJson(response, 422, { error: error.message });
      }
      session.revision++;
      return sendJson(response, 200, state(session));
    } catch {
      if (!response.headersSent) sendJson(response, 500, { error: "The server could not complete the request." });
      else response.end();
    }
  });
}

if (process.argv.includes("--listen")) {
  const host = process.env.RIVER_HOST || "127.0.0.1";
  createRoomServer().listen(port, host, () => console.log(`River Room is listening on http://${host}:${port}`));
}
