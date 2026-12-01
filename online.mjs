import { closeDirectRoom, directRoomRequest } from "./direct.mjs";

const hostedGame = "https://river-room-holdem.cubicbride.chatgpt.site";
const staticClient = location.hostname.endsWith(".github.io") || location.hostname === "appassets.androidplatform.net";
const origin = staticClient ? hostedGame : location.origin;
const roomPattern = /^[2-9A-HJ-NP-Z]{8}$/;
const seatKey = code => `river-room:${code}`;
const lastKey = "river-room:active-v2";
const transports = new Map();
export const validRoomCode = code => roomPattern.test(code);
export { closeDirectRoom };

// Keep the old tab-scoped credentials readable; new installations can resume after a process restart.
function saved(key) {
  for (const scope of ["sessionStorage", "localStorage"]) {
    try { const value = globalThis[scope]?.getItem(key); if (value) return value; } catch { /* storage unavailable */ }
  }
  return null;
}

function store(key, value) {
  for (const scope of ["sessionStorage", "localStorage"]) {
    try {
      if (value) globalThis[scope]?.setItem(key, value);
      else globalThis[scope]?.removeItem(key);
    } catch { /* keep the live connection if storage is unavailable */ }
  }
}

export const savedSeat = code => validRoomCode(code) ? saved(seatKey(code)) : null;
export const lastRoom = () => saved(lastKey);
export function rememberSeat(code, token) {
  if (!validRoomCode(code) || !token) return;
  store(seatKey(code), token);
  store(lastKey, code);
}
export function leaveSeat(code, expired = false) {
  if (saved(lastKey) === code) store(lastKey, null);
  if (expired) {
    store(seatKey(code), null);
    store(seatKey(code) + ":transport", null);
    transports.delete(code);
  }
}

function routeFor(code) {
  return transports.get(code) || saved(seatKey(code) + ":transport");
}
function rememberRoute(code, type) {
  transports.set(code, type);
  store(seatKey(code) + ":transport", type);
}
export const isLegacyRoom = code => routeFor(code) === "peer";
export function publicInviteURL(code) {
  const base = isLegacyRoom(code) ? "https://sanchez411118-creator.github.io/river-room-holdem/" : origin + "/invite";
  const invite = new URL(base);
  if (validRoomCode(code)) invite.searchParams.set("room", code);
  return invite.href;
}

const translations = new Map(Object.entries({
  "Room not found or expired.": "房间不存在或已过期，请核对邀请码。",
  "This seat is unavailable. Join the room again.": "这个座位已失效，请重新加入房间。",
  "Join this room first.": "请先加入好友房。",
  "This tournament has started. Join the next tournament.": "比赛已开始，本场停止入座。请等下一场。",
  "A hand is in progress. Join when it ends.": "本手正在进行，结束后可以入座。",
  "This room has no open seats.": "座位已满。",
  "The room has changed.": "牌桌已更新，请根据最新局面操作。",
  "The turn timer expired.": "行动超时，已同步最新牌局。",
  "The next hand has started.": "下一手已开始，已同步牌局。",
  "That action is not available.": "当前不能执行这个动作。",
  "Invite at least one more player to start.": "至少还需要一位朋友入座。",
  "The room is busy. Try again.": "多人同时操作，请稍后重试。",
  "Enter a display name.": "请输入昵称。",
  "The room server is unavailable. Try again in a moment.": "好友房服务暂时无法连接，请稍后重试。",
}));

async function hostedRequest(path, { token, data }) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (data) headers["Content-Type"] = "application/json";
  let response;
  let body;
  try {
    response = await fetch(`${origin}/api/rooms${path}`, {
      method: data ? "POST" : "GET", credentials: "omit", cache: "no-store",
      headers, body: data && JSON.stringify(data), signal: AbortSignal.timeout(10000),
    });
    body = await response.json();
  } catch {
    throw new Error("暂时连不上好友房。恢复网络后可回到原座位。");
  }
  if (!response.ok) {
    throw Object.assign(new Error(translations.get(body.error) || body.error || "好友房请求失败。"), { status: response.status, state: body });
  }
  return body;
}

export async function roomRequest(path, options = {}) {
  const code = path.split("/")[1];
  if (code && isLegacyRoom(code)) return directRoomRequest(path, options);
  try {
    const room = await hostedRequest(path, options);
    if (validRoomCode(room.code) && routeFor(room.code) !== "server") rememberRoute(room.code, "server");
    return room;
  } catch (error) {
    // Only an old invitation on a static client may reference a live 1.3 peer host.
    // Network timeouts must never fork a match or replay a bet on a different transport.
    const acceptsOldInvites = staticClient || (location.origin === hostedGame && location.pathname === "/invite");
    if (!(acceptsOldInvites && code && error.status === 404 && !routeFor(code) &&
        (path.endsWith("/join") || (!options.data && options.token)))) throw error;
    let room;
    try { room = await directRoomRequest(path, options); }
    catch (legacyError) { throw legacyError.status ? legacyError : error; }
    rememberRoute(code, "peer");
    return room;
  }
}

// A dropped create/join response can be recovered with the same opaque request id.
export function admissionKey(kind, details) {
  const key = "river-room:pending-" + kind;
  const signature = JSON.stringify(details);
  let prior;
  try { prior = JSON.parse(saved(key)); } catch { /* older entry */ }
  if (prior?.signature === signature && Date.now() - prior.at < 3600000) return prior.id;
  const id = crypto.randomUUID();
  store(key, JSON.stringify({ id, signature, at: Date.now() }));
  return id;
}
export const clearAdmission = kind => store("river-room:pending-" + kind, null);
