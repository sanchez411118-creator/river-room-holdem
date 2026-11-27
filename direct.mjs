import { createMemoryRooms, handleRooms } from "./rooms.mjs";

const cdn = "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js";
const integrity = "sha384-x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu";
const peerName = code => `river-room-holdem-${code}`;
const pathPattern = /^(\/[2-9A-HJ-NP-Z]{8})(?:\/(join|start|action|next))?$/;
let loadingPeer;
let direct;

function peerLibrary() {
  if (globalThis.Peer) return Promise.resolve(globalThis.Peer);
  loadingPeer ||= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = cdn;
    script.integrity = integrity;
    script.crossOrigin = "anonymous";
    const timeout = setTimeout(() => reject(new Error("The connection library did not load.")), 8000);
    script.onload = () => { clearTimeout(timeout); resolve(globalThis.Peer); };
    script.onerror = () => { clearTimeout(timeout); reject(new Error("The connection library is unavailable.")); };
    document.head.append(script);
  }).catch(error => { loadingPeer = null; throw error; });
  return loadingPeer;
}

function awaitOpen(emitter, failure) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(failure)), 8500);
    emitter.on("open", () => { clearTimeout(timeout); resolve(); });
    emitter.on("error", () => { clearTimeout(timeout); reject(new Error(failure)); });
  });
}

async function openPeer(id) {
  const Peer = await peerLibrary();
  const config = {
    iceServers: [
      { urls: "stun:stun.cloudflare.com:3478" },
      { urls: "stun:stun.l.google.com:19302" },
    ],
  };
  const peer = id ? new Peer(id, { secure: true, config }) : new Peer({ secure: true, config });
  try {
    await awaitOpen(peer, "Could not reach the room connection service.");
    return peer;
  } catch (error) {
    peer.destroy();
    throw error;
  }
}

async function localRequest(rooms, path, token, data) {
  const request = new Request(`https://river-room.invalid/api/rooms${path}`, {
    method: data ? "POST" : "GET",
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: data && JSON.stringify(data),
  });
  const response = await handleRooms(request, rooms);
  return { status: response.status, body: await response.json() };
}

function reply(result) {
  if (result.status >= 400) {
    throw Object.assign(new Error(result.body.error), { status: result.status, state: result.body });
  }
  return result.body;
}

async function hostRoom(data) {
  const rooms = createMemoryRooms();
  const result = await localRequest(rooms, "", null, data);
  const room = reply(result);
  const peer = await openPeer(peerName(room.code));
  peer.on("connection", link => {
    link.on("data", async packet => {
      const { id, path, token, data } = packet || {};
      const route = typeof path === "string" && path.match(pathPattern);
      if (typeof id !== "number" || route?.[1] !== `/${room.code}` || !link.open) return;
      // A peer can only invoke room operations. The same seat-token checks as the HTTP API apply.
      let result;
      try { result = await localRequest(rooms, path, token, data); }
      catch { result = { status: 400, body: { error: "Invalid room request." } }; }
      if (link.open) link.send({ id, result });
    });
  });
  closeDirectRoom();
  peer.on("disconnected", () => { if (!peer.destroyed) peer.reconnect(); });
  direct = { code: room.code, peer, rooms };
  return room;
}

async function joinPeer(code) {
  const peer = await openPeer();
  try {
    const link = peer.connect(peerName(code), { serialization: "json", reliable: true });
    await Promise.race([
      awaitOpen(link, "Could not reach the host. Check the room code and ask the host to keep the table open."),
      new Promise((_, reject) => peer.on("error", () => reject(new Error("Could not find the host for this room.")))),
    ]);
    closeDirectRoom();
    const pending = new Map();
    link.on("data", packet => {
      const entry = pending.get(packet?.id);
      if (!entry) return;
      pending.delete(packet.id);
      clearTimeout(entry.timeout);
      entry.resolve(packet.result);
    });
    direct = { code, peer, link, pending, id: 0 };
    return direct;
  } catch (error) {
    peer.destroy();
    throw error;
  }
}

export function closeDirectRoom() {
  direct?.peer.destroy();
  direct = null;
}

export async function directRoomRequest(path, { token, data } = {}) {
  if (!path) return hostRoom(data);
  const code = path.match(pathPattern)?.[1].slice(1);
  if (!code) throw new Error("Enter a valid room code.");
  if (direct?.code === code && direct.rooms) return reply(await localRequest(direct.rooms, path, token, data));
  const current = direct?.code === code && direct.link?.open ? direct : await joinPeer(code);
  const id = ++current.id;
  const result = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      current.pending.delete(id);
      reject(new Error("The host stopped responding. Check that their game is still open."));
    }, 5500);
    current.pending.set(id, { resolve, timeout });
    current.link.send({ id, path, token, data });
  });
  return reply(result);
}
