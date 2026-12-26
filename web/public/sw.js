/* 앱 파일만 담아 두었다가 인터넷이 끊겼을 때 쓴다. 사진은 네트워크로 오가지 않으므로 여기에 들어오지 않는다 */
const BOX = "portrait-studio-v1";
const FIXED = /^\/(_next\/static|ai)\/|\.(?:jpg|png|svg|webmanifest)$/;
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil((async () => { for (const k of await caches.keys()) if (k.startsWith("portrait-studio-") && k !== BOX) await caches.delete(k); await self.clients.claim(); })()));

async function put(req, res) { if (res && res.ok && res.type === "basic") { const c = await caches.open(BOX); await c.put(req, res); } }

self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (e.request.mode === "navigate") {
    // 화면은 늘 새것을 먼저 받아야 고친 내용이 바로 보인다
    e.respondWith((async () => {
      try { const r = await fetch(e.request); if (u.pathname === "/") e.waitUntil(put("/", r.clone())); return r; }
      catch (err) { const hit = await caches.match("/"); if (hit) return hit; throw err; }
    })());
  } else if (FIXED.test(u.pathname)) {
    // 이름에 버전이 있는 파일은 담아 둔 것을 먼저, 나머지는 새것을 먼저 쓴다
    const locked = u.pathname.startsWith("/_next/static/") || u.pathname.endsWith(".onnx");
    e.respondWith((async () => {
      const hit = await caches.match(e.request, { ignoreVary: true });
      if (locked && hit) return hit;
      try { const r = await fetch(e.request); e.waitUntil(put(e.request, r.clone())); return r; }
      catch (err) { if (hit) return hit; throw err; }
    })());
  }
});

self.addEventListener("message", (e) => {
  const list = e.data && Array.isArray(e.data.keep) ? e.data.keep : null; if (!list) return;
  e.waitUntil((async () => {
    const c = await caches.open(BOX), want = list.filter((s) => { const u = new URL(s); return u.origin === location.origin && FIXED.test(u.pathname); });
    if (!(await c.match("/"))) await fetch("/").then((r) => put("/", r)).catch(() => {});
    for (const s of want) if (!(await c.match(s, { ignoreVary: true }))) await fetch(s).then((r) => put(s, r)).catch(() => {});
    // 지난 버전의 앱 파일은 버린다
    for (const q of await c.keys()) if (new URL(q.url).pathname.startsWith("/_next/static/") && !want.includes(q.url)) await c.delete(q);
    e.source?.postMessage({ kept: want.length });
  })());
});
