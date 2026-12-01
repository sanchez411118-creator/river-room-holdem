import { SKIN_IDS } from "./roster.mjs";

// Derive the cast independently of the deck. Everyone at the same tournament
// sees the same bot characters, including after a reload or a seat reconnect.
export function tournamentLooks(tournamentId) {
  let state = 2166136261;
  for (const letter of tournamentId) state = Math.imul(state ^ letter.charCodeAt(0), 16777619) >>> 0;
  const ids = [...SKIN_IDS];
  for (let i = ids.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const other = Math.floor(state / 4294967296 * (i + 1));
    [ids[i], ids[other]] = [ids[other], ids[i]];
  }
  return ids;
}
