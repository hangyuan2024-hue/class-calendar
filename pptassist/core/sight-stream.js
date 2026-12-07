// 慧眼 · 视网膜（core/sight.js 用它）：屏幕不再「要一张截一张」，而是一条一直流进来的视频流
//   ┌ 驱动（grid/app/pcwin.js 的 LgRetina，Windows 的桌面复制）：画面一变就推一帧——哪几块变了、新指纹、哪块是整块挪过去的、光标在哪；
//   │   画面不动就没有帧，一点不花力气。没有这条流的驱动：这里隔一会儿截一张、自己比指纹，推出来的东西一样（pollSource）
//   ├ 这里一直拿着「现在」的方块指纹：要看变没变，不用再截屏；每一块最后是哪一帧变的也记着
//   ├ 等画面稳：每来一帧判断一次，安静够了就是稳了——不再隔 70 毫秒截一张来比
//   ├ 要像素（认字、框东西）时：只同步上次以来变过的那几行；像素和指纹对得上同一帧（像素之后才变的方块，指纹先记成「不知道」，下一眼再看）
//   └ 没人用 20 秒就关掉，再用自动打开
//   驱动给的事件（统一格式）：
//     { k:"r", seq, w, h, tile, cols, rows, hash:Uint32Array, src }   从头来（刚打开、分辨率变了）
//     { k:"f", seq, tiles:Uint32Array, hashes:Uint32Array, moves:[{x,y,w,h,dx,dy}], cur:{x,y}|null }   一帧
//     { k:"src", src, why }   换了来源（桌面复制 ↔ 普通截屏）
//   驱动的流（drv.stream）：start({tile,stride}) → 同 k:"r"；stop()；on(cb) → 取消订阅；hot(ms) 接下来这段时间要看得勤；
//     pixels({full}) → { seq, w, h, bands:[{y0,y1,data}] }：上次以来变过的那几行（full：整屏）
"use strict";
const FRAME = require("./sight-frame");

const MAX_MOVES = 64;

// 没有视频流的驱动（只会整屏截图 grab）：隔一会儿截一张，自己比指纹，推出来的和真的流一样
function pollSource(drv, o = {}) {
  const now = o.now || Date.now, tile = o.tile || 32, stride = o.stride || 2;
  const cbs = new Set();
  let run = false, F = null, img = null, seq = 0, hotUntil = 0, wake = null, rows = null, loopP = null;
  const emit = (ev) => { for (const cb of cbs) { try { cb(ev); } catch (e) {} } };
  const state = () => ({ k: "r", seq, w: F.w, h: F.h, tile, cols: F.cols, rows: F.rows, hash: F.hash.slice(), src: "poll" });
  async function shot() {
    const t0 = now(), im = await drv.grab(), NF = FRAME.tileHashes(im, tile, stride), cost = now() - t0;
    const reset = !F || NF.w !== F.w || NF.h !== F.h, d = reset ? null : FRAME.diff(F, NF);
    img = im; F = NF;
    if (reset) { seq++; rows = null; emit(state()); }
    else if (d.length) {
      seq++;
      if (rows) for (const i of d) rows[(i / F.cols) | 0] = 1;
      emit({ k: "f", seq, tiles: Uint32Array.from(d), hashes: Uint32Array.from(d, (i) => NF.hash[i]), moves: [], cur: null });
    }
    return cost;
  }
  async function loop() {
    while (run) {
      let cost = 0; try { cost = await shot(); } catch (e) { cost = 500; }
      const gap = Math.max(now() < hotUntil ? 70 : 300, cost * 2);
      await new Promise((r) => { const t = setTimeout(r, gap); wake = () => { clearTimeout(t); r(); }; });
      wake = null;
    }
  }
  return {
    kind: "poll",
    start: async () => { if (!run) { run = true; F = null; await shot(); loopP = loop(); } rows = null; return state(); },
    stop: async () => { run = false; if (wake) wake(); try { await loopP; } catch (e) {} return true; },
    on: (cb) => { cbs.add(cb); return () => cbs.delete(cb); },
    hot: (ms) => { const was = hotUntil; hotUntil = Math.max(hotUntil, now() + ms); if (was < now() && wake) wake(); },
    pixels: async (a = {}) => {
      if (!img) throw new Error("还没有画面");
      const bands = [], H = img.h, W = img.w, R = Math.ceil(H / tile);
      for (let r = 0; r < R; ) {
        if (!(a.full || !rows || rows[r])) { r++; continue; }
        const r0 = r; while (r < R && (a.full || !rows || rows[r])) r++;
        const y0 = r0 * tile, y1 = Math.min(H, r * tile);
        bands.push({ y0, y1, data: img.data.subarray(y0 * W * 4, y1 * W * 4) });
      }
      rows = new Uint8Array(R);
      return { seq, w: W, h: H, bands };
    },
  };
}

function create(o = {}) {
  const drv = o.driver || {};
  const log = o.log || (() => {});
  const now = o.now || Date.now;
  const tile = o.tile || 32, stride = o.stride || 2, idleMs = o.idleMs == null ? 20000 : o.idleMs;
  let src = null, kind = "", unsub = null, starting = null, live = false;
  let F = null, tseq = null, seq = 0, cur = null, img = null, holds = 0, lastUse = 0, idleT = null;
  const waiters = new Set(), subs = new Set(), moves = [], pend = [];
  const stat = { starts: 0, stops: 0, frames: 0, tiles: 0, resets: 0, syncs: 0, syncRows: 0, kind: "", src: "", fails: 0 };

  function source() {
    if (src) return src;
    if (drv.stream && typeof drv.stream.start === "function") { src = drv.stream; kind = "stream"; }
    else if (typeof drv.grab === "function") { src = pollSource(drv, { now, tile, stride }); kind = "poll"; }
    return src;
  }
  function setState(r) {
    F = { w: r.w, h: r.h, tile: r.tile || tile, cols: r.cols, rows: r.rows, hash: Uint32Array.from(r.hash) };
    tseq = new Uint32Array(F.hash.length).fill(r.seq >>> 0);
    seq = r.seq;
    if (r.src) stat.src = r.src;
  }
  const fire = (info) => { for (const w of [...waiters]) w(info); for (const cb of subs) { try { cb(info); } catch (e) {} } };
  function apply(ev) {
    const t = now();
    if (ev.k === "r") { setState(ev); stat.resets++; fire({ seq, t, tiles: null, moves: [], cur }); return; }
    if (ev.k === "src") { if (ev.src && ev.src !== stat.src) log(`慧眼：视频流来源换成${ev.src === "dup" ? "桌面复制" : ev.src === "gdi" ? "普通截屏" : ev.src}${ev.why ? "（" + String(ev.why).slice(0, 80) + "）" : ""}`); stat.src = ev.src || stat.src; return; }
    if (ev.k !== "f" || !F) return;
    if (ev.cur) cur = ev.cur;
    const ch = [], n = ev.tiles ? ev.tiles.length : 0, s = ev.seq >>> 0;
    for (let i = 0; i < n; i++) {
      const k = ev.tiles[i], h = ev.hashes[i] >>> 0;
      if (k < F.hash.length && F.hash[k] !== h) { F.hash[k] = h; tseq[k] = s; ch.push(k); }
    }
    if (s > seq) seq = s;
    if (ev.moves && ev.moves.length) { for (const m of ev.moves) moves.push({ ...m, seq: s, t }); if (moves.length > MAX_MOVES) moves.splice(0, moves.length - MAX_MOVES); }
    if (!ch.length && !(ev.moves && ev.moves.length) && !ev.cur) return;
    stat.frames++; stat.tiles += ch.length;
    fire({ seq: s, t, tiles: ch, moves: ev.moves || [], cur: ev.cur || null });
  }
  function onEv(ev) {
    if (!ev) return;
    if (starting && !F) { pend.push(ev); if (pend.length > 2000) pend.shift(); return; }   // 打开的回答之前先到的帧：等拿到起点再按顺序补上
    if (live) apply(ev);
  }
  function armIdle() {
    if (!idleMs || idleT) return;
    idleT = setTimeout(() => { idleT = null; if (!live) return; if (holds > 0 || now() - lastUse < idleMs) { armIdle(); return; } stop(); }, idleMs);
    if (idleT.unref) idleT.unref();
  }
  // 打开（已经开着就什么也不做）：返回能不能看
  async function ensure() {
    lastUse = now();
    if (live && F) { armIdle(); return true; }
    if (!starting) starting = (async () => {
      const s = source(); if (!s) return false;
      if (!unsub) unsub = s.on(onEv);
      let st;
      try { st = await s.start({ tile, stride }); }
      catch (e) {
        stat.fails++; pend.length = 0;
        log("慧眼：视频流开不了：" + String(e.message || e).slice(0, 120));
        if (kind !== "stream" || typeof drv.grab !== "function") return false;
        // 驱动的流开不了（小程序没编出来、这台电脑太老）：退回隔一会儿截一张，推出来的一样
        if (unsub) { unsub(); unsub = null; }
        src = pollSource(drv, { now, tile, stride }); kind = "poll"; unsub = src.on(onEv);
        try { st = await src.start({ tile, stride }); } catch (e2) { return false; }
      }
      setState(st); live = true; stat.starts++; stat.kind = kind;
      for (const ev of pend.splice(0)) if (ev.k === "src" || (ev.seq >>> 0) > (st.seq >>> 0)) apply(ev);   // 起点之前的帧（含从头报的那一帧）都已经算在起点里了
      armIdle();
      return true;
    })().finally(() => { starting = null; });
    return starting;
  }
  async function stop() {
    if (!live && !starting) return;
    live = false; F = null; tseq = null; stat.stops++;
    if (idleT) { clearTimeout(idleT); idleT = null; }
    fire(null);
    try { if (src) await src.stop(); } catch (e) {}
  }
  // 现在的方块指纹（拷一份）。at：像素是哪一帧的——在那之后才变的方块记成「不知道」，下一眼一定重看
  function snap(at) {
    if (!F) return null;
    const h = F.hash.slice();
    if (at != null) for (let i = 0; i < h.length; i++) if (tseq[i] > at) h[i] = (h[i] ^ 0x9e3779b9) >>> 0;
    return { w: F.w, h: F.h, tile: F.tile, cols: F.cols, rows: F.rows, hash: h, seq: at != null ? at : seq };
  }
  async function hashes() { if (!(await ensure())) throw new Error("看不到屏幕"); return snap(); }
  // 像素：只同步变过的行；返回 { img, F }（指纹对得上这张像素）。
  //   交出去的图不会再变（调用的地方会拿着上一张和这一张比：滚动了多少、移上去变没变）：有行变了才另起一张，先抄上一张再盖上变了的行
  async function frame() {
    if (!(await ensure())) throw new Error("看不到屏幕");
    const full = !img || img.w !== F.w || img.h !== F.h;
    const r = await src.pixels({ full });
    if (r.bands.length) {
      const prev = img && img.w === r.w && img.h === r.h ? img : null;
      img = { w: r.w, h: r.h, data: Buffer.allocUnsafe(r.w * r.h * 4) };
      if (prev) prev.data.copy(img.data); else if (!(r.bands.length === 1 && r.bands[0].y0 === 0 && r.bands[0].y1 === r.h)) img.data.fill(0);
    } else if (!img || img.w !== r.w || img.h !== r.h) img = { w: r.w, h: r.h, data: Buffer.alloc(r.w * r.h * 4) };
    for (const b of r.bands) {
      const off = b.y0 * r.w * 4, d = img.data;
      Buffer.from(b.data.buffer, b.data.byteOffset, b.data.length).copy(d, off);
      for (let i = off + 3, e = off + b.data.length; i < e; i += 4) d[i] = 255;
      stat.syncRows += b.y1 - b.y0;
    }
    stat.syncs++;
    return { img, F: snap(r.seq >>> 0), seq: r.seq >>> 0, bands: r.bands.length };
  }
  // 等下一帧（ms 内没有就是 null）
  function next(ms) {
    return new Promise((res) => {
      const w = (v) => { clearTimeout(t); waiters.delete(w); res(v); };
      const t = setTimeout(() => w(null), Math.max(0, ms));
      waiters.add(w);
    });
  }
  const hot = (ms) => { try { if (src && src.hot) src.hot(ms); } catch (e) {} };

  // ---------- 等画面稳：每来一帧判断一次 ----------
  //   和以前一样的意思（core/sight-frame.js 的 settle）：连着 quiet 毫秒变化不超过 tol 块（光标闪烁、时钟跳秒）就是稳了；
  //   给了 from（动手之前的指纹）就要等它变过再稳下来，一直没变等到 grace 为止；一直在动的方块（歌词、进度条、轮播）认出来就不等。
  //   以前隔 interval 截一张比；现在帧是推过来的，按 interval 把同一小段里来的帧并成一格来算，意思不变、不再漏掉、也不再白截
  async function settle(opt = {}) {
    if (!(await ensure())) throw new Error("看不到屏幕");
    holds++;
    try {
      const interval = opt.interval || 70, quiet = opt.quiet || 220, max = opt.max || 3000, tol = opt.tol == null ? 2 : opt.tol, grace = opt.grace || 450;
      hot(max + 200);
      const t0 = now(), mask = opt.mask || [];
      const G = opt.from || snap();
      const masked = (i) => {
        if (!mask.length) return false;
        const x = (i % G.cols) * G.tile, y = ((i / G.cols) | 0) * G.tile, T = G.tile;
        return mask.some((m) => x >= m.x - T && y >= m.y - T && x + T <= m.x + m.w + T && y + T <= m.y + m.h + T);
      };
      const isNear = (i) => {
        if (!opt.near || !G || !G.cols) return false;
        const r = opt.near.r || 160, x = ((i % G.cols) + 0.5) * G.tile, y = (((i / G.cols) | 0) + 0.5) * G.tile;
        return (x - opt.near.x) ** 2 + (y - opt.near.y) ** 2 <= r * r;
      };
      const anim = new Set(opt.anim || []);
      if (opt.near) for (const i of [...anim]) if (isNear(i)) anim.delete(i);   // 点的地方附近的变化永远要等
      const real = (d) => (d ? d.filter((i) => !anim.has(i)) : d);
      const hits = new Map();          // 方块 → [在几格里变过, 最后一格]
      const bins = [];                 // 每一格变了的方块（并起来）和时间
      let bin = null, calmSince = t0, frames = 0, moved = 0, changed = false;
      const binOf = (t) => Math.floor((t - t0) / interval);
      const done = (stable) => {
        let ch = bins.some((b) => real([...b.set]).length > tol), delta = null;
        const last = snap();
        if (opt.from) {
          const dd = real(FRAME.diff(opt.from, last, mask));
          delta = dd ? dd.length : -1;
          if (dd == null || dd.length > tol) ch = true;
          else if (dd.length && opt.near && dd.some(isNear)) ch = true;
        }
        return { stable, changed: ch, ms: now() - t0, polls: frames, frames, moved, last, delta, anim: [...anim] };
      };
      while (now() - t0 < max) {
        const el = now() - t0, quietLeft = calmSince + quiet - now(), graceLeft = opt.from && !changed ? t0 + grace - now() : 0;
        const wait = Math.min(max - el, Math.max(quietLeft, graceLeft, 1));
        const ev = await next(wait);
        if (ev === null && !live) return done(false);
        if (ev && ev.tiles !== undefined) {
          frames++;
          const s = binOf(ev.t);
          if (!bin || bin.s !== s) { bin = { s, set: new Set(), t: ev.t }; bins.push(bin); }
          const d = ev.tiles == null ? Array.from({ length: G.cols * G.rows }, (_, i) => i) : ev.tiles.filter((i) => !masked(i));
          for (const i of d) {
            if (bin.set.has(i)) continue;
            bin.set.add(i);
            const h = hits.get(i); if (!h) hits.set(i, [1, s]); else if (h[1] !== s) { h[0]++; h[1] = s; }
          }
          let grew = false;
          if (s >= 2) for (const i of d) { const h = hits.get(i); if (h && h[0] >= 3 && h[0] >= (s + 1) * 0.6 && !isNear(i) && !anim.has(i)) { anim.add(i); grew = true; } }
          if (grew) {   // 刚认出动画：前面几格「变了」要是全是它，就不算变过
            changed = false; calmSince = t0;
            for (const b of bins) if (real([...b.set]).length > tol) { changed = true; calmSince = b.t; }
          }
          const r = real([...bin.set]);
          if (r.length > tol) { if (calmSince < ev.t) calmSince = ev.t; changed = true; moved += real(d).length; }
        }
        const calm = now() - calmSince >= quiet;
        if (calm && (changed || !opt.from || now() - t0 >= grace)) return done(true);
      }
      return done(false);
    } finally { holds--; lastUse = now(); }
  }

  return {
    ensure, stop, hashes, frame, next, hot, settle, snap,
    keep: (on) => { holds = Math.max(0, holds + (on ? 1 : -1)); if (on) lastUse = now(); },
    on: (cb) => { subs.add(cb); return () => subs.delete(cb); },
    movesSince: (s) => moves.filter((m) => m.seq > s),
    cursor: () => cur,
    live: () => live && !!F,
    seq: () => seq,
    kind: () => kind,
    stats: () => ({ ...stat, live, seq, holds }),
  };
}

module.exports = { create, pollSource };
