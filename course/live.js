/* 我的课 · 课中用的两样东西
 *   CourseMark：点「没听懂」先记在本机再发，没网也不丢，有网了按当时的时间补上
 *   CourseRec：在网页里录课。每 10 秒存一次到本机（IndexedDB），页面被关掉也只丢最后几秒；本人点了上传才离开这台设备 */
(function () {
  "use strict";
  const QK = "cc_course_marks_q", q = () => API.load(QK, []) || [], keep = (l) => API.save(QK, l.length ? l.slice(-200) : null); let busy = null;
  window.CourseMark = {
    pending: (c) => q().filter((x) => x.c === c),
    async add(c, kind, note) { const x = { c, kind, note: note || "", ts: Date.now(), id: "q" + Date.now() }; keep([...q(), x]); try { await this.flush(); } catch (e) {} return x; },
    flush() { return (busy = busy || (async () => { for (const x of q()) { const ago = (Date.now() - x.ts) / 1000; if (ago < 6 * 3600) try { await API.call("POST", `/c/${x.c}/marks`, { kind: x.kind, note: x.note, ago }); } catch (e) { if (!e.status || e.status >= 500 || e.status === 429 || e.status === 401) throw e; } keep(q().filter((y) => y.id !== x.id)); } })().finally(() => (busy = null))); },
    drop(id) { keep(q().filter((y) => y.id !== id)); },
  };
  addEventListener("online", () => { if (q().length) CourseMark.flush().catch(() => {}); });

  const db = () => new Promise((ok, bad) => { const r = indexedDB.open("cc_course_rec", 1); r.onupgradeneeded = () => { r.result.createObjectStore("meta", { keyPath: "id" }); r.result.createObjectStore("part", { keyPath: ["id", "n"] }); }; r.onsuccess = () => ok(r.result); r.onerror = r.onblocked = () => bad(new Error("这台设备存不了录音（可能是无痕模式）")); });
  const tx = async (m, f) => { const d = await db(); try { return await new Promise((ok, bad) => { const t = d.transaction(["meta", "part"], m), r = f(t.objectStore("meta"), t.objectStore("part")); t.oncomplete = () => ok(r && "result" in r ? r.result : r); t.onerror = t.onabort = () => bad(new Error("设备存储满了，清出一点空间再录")); }); } finally { d.close(); } };
  const rng = (id) => IDBKeyRange.bound([id, 0], [id, 1e9]); let R = null, lock = null, cb = () => {};
  const wake = async () => { try { if (R && !document.hidden && navigator.wakeLock) lock = await navigator.wakeLock.request("screen"); } catch (e) {} };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) wake(); });
  window.CourseRec = {
    can: () => !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.indexedDB), on: () => R && { course: R.course, name: R.name, began: R.began, secs: Math.round((Date.now() - R.began) / 1000), err: R.err }, onChange: (f) => (cb = f),
    async start(course, name) {
      if (R) throw new Error("正在录「" + R.name + "」，先停掉"); let s; try { s = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: true } }); } catch (e) { throw new Error(e.name === "NotAllowedError" ? "没有麦克风权限，在浏览器设置里允许以后再试" : "打不开麦克风，可能被别的软件占着"); }
      const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((m) => MediaRecorder.isTypeSupported(m)) || "", m = new MediaRecorder(s, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 32000 }), r = { id: "r" + Date.now(), course, name, n: 0, m, s, began: 0, err: "", w: Promise.resolve() };
      r.save = (t) => tx("readwrite", (a) => a.put({ id: r.id, course, name, began: r.began, mime: m.mimeType || mime, secs: t })); m.ondataavailable = (e) => { if (!e.data || !e.data.size) return; const k = r.n++, t = (Date.now() - r.began) / 1000; r.w = r.w.then(() => tx("readwrite", (a, b) => b.put({ id: r.id, n: k, b: e.data }))).then(() => r.save(t)).catch((x) => { r.err = x.message; cb(); }); };
      s.getAudioTracks()[0].onended = () => { if (R === r) { r.err = "麦克风断了，录音停在这里"; cb(); } }; m.onerror = () => { r.err = "录音断了"; cb(); };
      await new Promise((ok, bad) => { m.onstart = ok; setTimeout(() => bad(new Error("录音没开始，再试一次")), 5000); m.start(10000); }).catch((e) => { s.getTracks().forEach((t) => t.stop()); throw e; }); r.began = Date.now(); R = r; await r.save(0).catch((e) => { this.kill(); throw e; }); wake(); cb(); },
    kill() { if (!R) return; try { R.m.stop(); } catch (e) {} R.s.getTracks().forEach((t) => t.stop()); R = null; cb(); },
    async stop() { const r = R; if (!r) return null; const t = (Date.now() - r.began) / 1000; if (r.m.state !== "inactive") await new Promise((ok) => { r.m.onstop = ok; r.m.stop(); setTimeout(ok, 4000); }); await r.w; r.s.getTracks().forEach((x) => x.stop()); await r.save(t).catch(() => {}); R = null; if (lock) lock.release().catch(() => {}); cb(); return r.id; },
    async list() { try { return (await tx("readonly", (a) => a.getAll())).filter((x) => !R || x.id !== R.id).sort((a, b) => b.began - a.began); } catch (e) { return []; } },
    async file(id) { const m = await tx("readonly", (a) => a.get(id)), p = await tx("readonly", (a, b) => b.getAll(rng(id))); if (!m || !p.length) throw new Error("这段录音是空的"); const d = new Date(m.began), ext = /mp4/.test(m.mime) ? "m4a" : /ogg/.test(m.mime) ? "ogg" : "webm", f = new File(p.map((x) => x.b), `${m.name} ${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, "0")}点${String(d.getMinutes()).padStart(2, "0")}.${ext}`, { type: m.mime.split(";")[0] || "audio/webm" }); f.began = m.began; return f; },
    drop: (id) => tx("readwrite", (a, b) => { a.delete(id); b.delete(rng(id)); }),
  };
})();
