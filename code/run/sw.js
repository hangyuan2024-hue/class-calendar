// 在线编译器自己的 Service Worker：
//   1. 编译器、Python 这些大文件下一次就存在设备上，以后不再下载，断网也能用
//   2. 给网页加上「跨源隔离」的响应头：程序运行到一半能停下来等你打字（GitHub Pages 和对象存储自己加不了）
const APP = "llcode-app-1", BIG = "llcode-big-1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("llcode-") && k !== APP && k !== BIG).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
const iso = (r) => { if (!r || r.status === 0 || r.type === "opaque") return r; const h = new Headers(r.headers); h.set("Cross-Origin-Opener-Policy", "same-origin"); h.set("Cross-Origin-Embedder-Policy", "require-corp"); h.set("Cross-Origin-Resource-Policy", "same-origin"); return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h }); };
self.addEventListener("fetch", (e) => {
  const req = e.request, u = new URL(req.url), scope = new URL("./", self.registration.scope);
  if (req.method !== "GET" || u.origin !== scope.origin || !u.pathname.startsWith(scope.pathname)) return;
  const big = /\/(engine|py|fonts)\//.test(u.pathname), key = big ? req.url : u.origin + u.pathname;
  e.respondWith((async () => {
    if (big) {
      const hit = await caches.match(key, { cacheName: BIG }); if (hit) return iso(hit);
      const r = await fetch(req); if (r.ok && r.status === 200) { const c = r.clone(); e.waitUntil(caches.open(BIG).then((k) => k.put(key, c)).catch(() => {})); }
      return iso(r);
    }
    try {   // 网页和脚本：先问网上有没有新的，4 秒没回音或者断网就用存着的
      const r = await Promise.race([fetch(req.url, { cache: "no-cache", credentials: "same-origin" }), new Promise((_, no) => setTimeout(() => no(new Error("slow")), 4000))]);
      if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(APP).then((k) => k.put(key, c)).catch(() => {})); }
      return iso(r);
    } catch (x) { const hit = await caches.match(key, { cacheName: APP }); return hit ? iso(hit) : iso(await fetch(req)); }
  })());
});
