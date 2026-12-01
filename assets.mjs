import { SKIN_IDS } from "./roster.mjs";

// Both the local HTTP server and the hosted Worker serve the same public game files.
export const assetTypes = {
  "index.html": "text/html; charset=utf-8",
  ".well-known/assetlinks.json": "application/json; charset=utf-8",
  "journal.mjs": "text/javascript; charset=utf-8",
  "journal.css": "text/css; charset=utf-8",
  "sw.js": "text/javascript; charset=utf-8",
  "room.css": "text/css; charset=utf-8",
  "motion.css": "text/css; charset=utf-8",
  "skins.css": "text/css; charset=utf-8",
  "room.mjs": "text/javascript; charset=utf-8",
  "motion.mjs": "text/javascript; charset=utf-8",
  "skins.mjs": "text/javascript; charset=utf-8",
  "roster.mjs": "text/javascript; charset=utf-8",
  "seat-looks.mjs": "text/javascript; charset=utf-8",
  "offline.json": "application/json; charset=utf-8",
  "online.mjs": "text/javascript; charset=utf-8",
  "direct.mjs": "text/javascript; charset=utf-8",
  "rooms.mjs": "text/javascript; charset=utf-8",
  "poker.mjs": "text/javascript; charset=utf-8",
  "setup.mjs": "text/javascript; charset=utf-8",
  "art/CREDITS.txt": "text/plain; charset=utf-8",
};

for (const skin of SKIN_IDS) {
  assetTypes[`art/${skin}.svg`] = "image/svg+xml";
  assetTypes[`art/${skin}.webp`] = "image/webp";
}
