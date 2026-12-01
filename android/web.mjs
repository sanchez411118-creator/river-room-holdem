import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import { assetTypes } from "../assets.mjs";
import { SKINS } from "../roster.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const web = resolve(root, "..");
const peer = "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js";
const source = name => readFileSync(join(web, name), "utf8").replace(/\r\n/g, "\n");

function replace(text, search, updated) {
  assert.ok(typeof search === "string" ? text.includes(search) : search.test(text), `APK overlay did not match: ${search}`);
  return text.replace(search, updated);
}

async function peerAssets(table) {
  const files = [
    ["peerjs.min.js", peer, "sha384", "base64", "x0YgkOr/3UOZP2CRDxGW9e0Q+2Qjyr3uJrm4xU32Y7ZCNAo7Cc7bjhrZMi/dwczu"],
    ["PeerJS-LICENSE.txt", "https://cdn.jsdelivr.net/npm/peerjs@1.5.5/LICENSE", "sha256", "hex", "9407807dba7f47a79bfb3ac55759d63d77c9371ebd0616d5a093e97d3e810397"],
  ];
  await Promise.all(files.map(async ([file, url, algorithm, encoding, digest]) => {
    let bytes;
    if (process.env.RIVER_PEER_CACHE) {
      bytes = await readFile(join(process.env.RIVER_PEER_CACHE, file));
    } else {
      const response = await fetch(url, {signal: AbortSignal.timeout(30000)});
      if (!response.ok) throw new Error("Unable to retrieve " + file + " (" + response.status + ").");
      bytes = Buffer.from(await response.arrayBuffer());
    }
    assert.equal(createHash(algorithm).update(bytes).digest(encoding), digest, file + " integrity");
    await writeFile(join(table, file), bytes);
  }));
}

export async function assembleWeb(table) {
  const peerLocal = replace(source("direct.mjs"), peer, "./peerjs.min.js");
  const room = source("room.mjs");
  let index = replace(source("index.html"), /<script type="module" src="\.\/room\.mjs(?:\?[^"]*)?"><\/script>/,
    '<script src="./game.js" defer></script>');
  // The native asset handler already serves every file offline.
  index = replace(index, /[ \t]*<script>\s*if \("serviceWorker" in navigator[^<]+<\/script>\n/, "");
  // Give the WebView's navigation handler the original user gesture for both art links.
  index = index.replace(/(<a class="art-(?:source|credits)"[^>]*?)target="_blank"/g, '$1target="_self"');
  const modules = new Map(Object.keys(assetTypes).filter(file => file.endsWith(".mjs"))
    .map(file => ["./" + file, source(file)]));
  modules.set("./direct.mjs", peerLocal);
  modules.set("./rooms.mjs", replace(source("rooms.mjs"), "if (!reader) return {};", `if (!reader) {
    // Earlier WebViews expose the request body through arrayBuffer() only.
    const bytes = await request.arrayBuffer();
    if (bytes.byteLength > 2048) return null;
    if (bytes.byteLength === 0) return {};
    try { return JSON.parse(new TextDecoder().decode(bytes)); } catch { return null; }
  }`));
  const artwork = Object.keys(assetTypes).filter(file => file.startsWith("art/"));
  const originals = SKINS.map(({ id, original }) => {
    assert.match(id, /^[a-z][a-z0-9-]{0,31}$/);
    assert.match(original, /^https:\/\/fastcdn\.hoyoverse\.com\/content-v2\/nap\/\d+\/[a-f0-9]{32}_\d+\.png$/);
    assert.ok(artwork.includes(`art/${id}.webp`) && artwork.includes(`art/${id}.svg`), "Incomplete wardrobe art: " + id);
    return original;
  });
  assert.equal(new Set(originals).size, originals.length, "Each role should link to its own illustration");
  await mkdir(join(table, "art"), { recursive: true });
  await Promise.all([
    writeFile(join(table, "index.html"), index),
    writeFile(join(table, "original-portraits.txt"), originals.join("\n") + "\n"),
    writeFile(join(table, "room.css"), source("room.css")),
    writeFile(join(table, "motion.css"), source("motion.css")),
    writeFile(join(table, "journal.css"), source("journal.css")),
    writeFile(join(table, "skins.css"), source("skins.css") +
      "\n@supports not (aspect-ratio: 1 / 1) { .look-art::before { content: ''; display: block; padding-top: 150%; } }\n"),
    ...artwork.map(file => copyFile(join(web, file), join(table, file))),
    peerAssets(table),
  ]);
  const compatibility = await readFile(join(root, "web-compat.js"), "utf8");
  const bundled = await esbuild.build({
    stdin: { contents: room, sourcefile: "room.mjs" },
    write: false, bundle: true, format: "iife", target: "chrome70", banner: { js: compatibility },
    plugins: [{ name: "river-room-assets", setup(build) {
      build.onResolve({ filter: /^\.\/.*\.mjs(\?.*)?$/ }, args => {
        const file = args.path.split("?")[0];
        assert.ok(modules.has(file), `Unknown APK game dependency: ${file}`);
        return { path: file, namespace: "river-room" };
      });
      build.onLoad({ filter: /.*/, namespace: "river-room" }, args => ({
        contents: modules.get(args.path), loader: "js",
      }));
    } }],
  });
  await writeFile(join(table, "game.js"), bundled.outputFiles[0].contents);
}
