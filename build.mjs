import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { assetTypes } from "./assets.mjs";
import { SKIN_IDS } from "./roster.mjs";

const read = path => readFile(new URL(path, import.meta.url), "utf8");
const out = path => new URL(`dist/${path}`, import.meta.url);
// GitHub Pages serves the checked-in manifest; the Worker packages the same file.
const shell = Object.keys(assetTypes).filter(file => !["sw.js", ".well-known/assetlinks.json"].includes(file));
await writeFile(new URL("offline.json", import.meta.url), JSON.stringify(shell, null, 2) + "\n");
const assets = Object.fromEntries(await Promise.all(Object.entries(assetTypes).map(async ([name, type]) => {
  const bytes = await readFile(new URL(name, import.meta.url));
  return [`/${name}`, [type, bytes.toString(type === "image/webp" ? "base64" : "utf8")]];
})));
const [poker, setup, rooms, worker] = await Promise.all(["poker.mjs", "setup.mjs", "rooms.mjs", "worker.mjs"].map(read));
// The Worker upload is a single ES module. The browser serves the unchanged asset modules.
const roomsSource = rooms.replace(/^import [^\n]+ from "\.\/(?:poker|setup|roster)\.mjs";\r?\n/gm, "");
if (/^import /m.test(roomsSource)) throw new Error("Could not combine the game modules.");
await Promise.all([mkdir(out("server/"), { recursive: true }), mkdir(out(".openai/"), { recursive: true })]);
await Promise.all([
  writeFile(out("server/index.js"), [poker, setup, `const SKIN_IDS = ${JSON.stringify(SKIN_IDS)};`, roomsSource, `const assets = ${JSON.stringify(assets)};`, worker].join("\n")),
  copyFile(new URL(".openai/hosting.json", import.meta.url), out(".openai/hosting.json")),
]);
const entry = await import(out("server/index.js").href);
if (typeof entry.default.fetch !== "function") throw new Error("The Worker entry point is missing.");
