import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const out = path => new URL(`dist/${path}`, import.meta.url);
const types = {
  "index.html": "text/html; charset=utf-8",
  "room.css": "text/css; charset=utf-8",
  "motion.css": "text/css; charset=utf-8",
  "room.mjs": "text/javascript; charset=utf-8",
  "motion.mjs": "text/javascript; charset=utf-8",
  "online.mjs": "text/javascript; charset=utf-8",
  "direct.mjs": "text/javascript; charset=utf-8",
  "rooms.mjs": "text/javascript; charset=utf-8",
  "poker.mjs": "text/javascript; charset=utf-8",
};
const assets = Object.fromEntries(await Promise.all(Object.entries(types).map(async ([name, type]) =>
  [`/${name}`, [type, await read(name)]])));
const [poker, rooms, worker] = await Promise.all(["poker.mjs", "rooms.mjs", "worker.mjs"].map(read));
// The Worker upload is a single ES module. The browser serves the unchanged asset modules.
const roomsSource = rooms.replace(/^import [^\n]+ from "\.\/poker\.mjs";\r?\n/, "");
if (roomsSource === rooms) throw new Error("Could not combine the game modules.");
await Promise.all([mkdir(out("server/"), { recursive: true }), mkdir(out(".openai/"), { recursive: true })]);
await Promise.all([
  writeFile(out("server/index.js"), [poker, roomsSource, `const assets = ${JSON.stringify(assets)};`, worker].join("\n")),
  copyFile(new URL(".openai/hosting.json", import.meta.url), out(".openai/hosting.json")),
]);
const entry = await import(out("server/index.js").href);
if (typeof entry.default.fetch !== "function") throw new Error("The Worker entry point is missing.");
