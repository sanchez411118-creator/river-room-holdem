function database(binding) {
  return {
    async insert(room) {
      await binding.prepare("DELETE FROM rooms WHERE code IN (SELECT code FROM rooms WHERE expires <= ? LIMIT 100)")
        .bind(Date.now()).run();
      const result = await binding.prepare("INSERT OR IGNORE INTO rooms (code, revision, expires, snapshot) VALUES (?, ?, ?, ?)")
        .bind(room.code, room.revision, room.expires, JSON.stringify(room)).run();
      return result.meta.changes === 1;
    },
    async get(code) {
      const row = await binding.prepare("SELECT snapshot FROM rooms WHERE code = ?").bind(code).first();
      return row && JSON.parse(row.snapshot);
    },
    async put(room, revision) {
      const result = await binding.prepare("UPDATE rooms SET revision = ?, expires = ?, snapshot = ? WHERE code = ? AND revision = ?")
        .bind(room.revision, room.expires, JSON.stringify(room), room.code, revision).run();
      return result.meta.changes === 1;
    },
  };
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/health" && request.method === "GET") {
      return Response.json({ ok: true });
    }
    if (pathname === "/api/rooms" || pathname.startsWith("/api/rooms/")) {
      try {
        return await handleRooms(request, database(env.DB));
      } catch (error) {
        console.error(error.message);
        return fail("The room server is unavailable. Try again in a moment.", 503);
      }
    }
    const entry = pathname === "/" || pathname === "/invite" ? "/index.html" : pathname;
    const asset = assets[entry];
    if (!Object.hasOwn(assets, entry) || !["HEAD", "GET"].includes(request.method)) {
      return new Response("Not found", { status: 404 });
    }
    let body = null;
    if (request.method !== "HEAD") {
      body = asset[0] === "image/webp" ? Uint8Array.from(atob(asset[1]), char => char.charCodeAt(0)) : asset[1];
    }
    return new Response(body, {
      headers: { "Content-Type": asset[0], "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" },
    });
  },
};
