// 世界引擎 lg-world 1.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 世界引擎：画面（视频流的每一帧）、声音、旁路信息（窗口列表、无障碍树）、自己的操作进来，
// 维护一个持续存在的「世界」——屏幕上每样东西是一个实体，有稳定的编号、外观、几何、状态、运动、动画、物理特性、声音。
// 接口见 SPEC.md（lg.world/1），这里是参考实现。
const U = require("./lgw-util");
const { Canvas, TILE } = require("./lgw-canvas");
const TR = require("./lgw-track");
const { segment } = require("./lgw-segment");
const M = require("./lgw-motion");
const { Ear } = require("./lgw-audio");
const { inferRoles, nameOf } = require("./lgw-roles");
const Rd = require("./lgw-render");

const SCHEMA = "lg.world/1", VERSION = "1.3.0";
const LEAF = new Set(["text", "icon", "image", "line", "unknown"]);
const PUBLIC = ["id", "kind", "role", "name", "parent", "z", "box", "style", "text", "look", "value", "state", "motion", "anim", "flow", "physics", "sound", "src", "conf", "born", "seen", "changed", "ext"];
// 动静分流（每个实体各管各的）：一块大东西在 onMs 里换了 onN 次以上样子、而且几乎每次都是新样子 → 流（stream：在播放的视频、直播）；
//   offMs 没再动 → 回到静的界面（static）。流里面不再切块、不认字，只走关键帧管道：镜头一切（和上一张关键帧低频的余弦低于 cut）马上抓一张，
//   同一个镜头里每 keyMs 抓一张，留最近 keep 张。认同一个流（挪了、缩了）：低频余弦不低于 same、宽高比差不到 15%
const FLOW = { minW: 96, minH: 54, onN: 3, onMs: 300, offMs: 500, keyMs: 1500, cut: 0.8, same: 0.9, keep: 4, minUniq: 0.75, cover: 0.5 };
const GHOST_MS = 3000, ACT_MS = 1000;

function createEngine(opt = {}) {
  const now = opt.now || (() => Date.now());
  const fullAt = opt.fullAt ?? 0.35;          // 变化面积超过整屏这么多：整屏重看
  const listeners = { change: new Set(), tick: new Set() };
  const ents = new Map(), ghosts = [], acts = [], ear = new Ear();
  const providers = (opt.providers || []).map((p) => ({ ...p, kinds: new Set(p.kinds || ["text"]) }));
  const cache = new Map(), queue = [];
  let running = 0;
  let cv = null, W = 0, H = 0, seq = 0, nextId = 2, lastT = 0, lastChange = 0, cursorId = 0, hoverId = 0, hoverAt = 0, actN = 0;
  const stats = { frames: 0, idle: 0, incremental: 0, full: 0, ms: 0, lastMs: 0, maxMs: 0, analyzedPx: 0, fidelity: null };
  const settleWait = new Set();
  let recorder = null;
  const F = { ...FLOW, ...(opt.flow || {}) };
  const vacated = [];   // 流挪走以后空出来的地方：这一拍里补看一次（原来被流盖着、没切块）

  const root = { id: 1, kind: "screen", role: "screen", parent: 0, z: 0, box: { x: 0, y: 0, w: 0, h: 0 }, style: { fill: [255, 255, 255] }, src: ["pixels"], conf: 1, born: 0, seen: 0, changed: 0 };
  ents.set(1, root);

  // ---------------- 输入 ----------------
  function frame(f) {
    const t0 = perf(), t = f.t ?? now();
    lastT = t;
    if (!f || !f.w || !f.h || !f.data) throw new Error("frame 要有 w、h、data");
    const tick = begin(t);
    if (!cv || cv.w !== f.w || cv.h !== f.h) {
      cv = new Canvas(f.w, f.h); W = f.w; H = f.h;
      root.box = { x: 0, y: 0, w: W, h: H };
      for (const id of [...ents.keys()]) if (id !== 1 && ents.get(id).src.includes("pixels")) removeEnt(tick, ents.get(id), "screen");
    }
    if (f.cursor) cursor(tick, f.cursor, t);
    if (f.moves && f.moves.length) for (const m of f.moves) shift(tick, m, t);
    const rects = cv.ingest(f);
    let tier = "idle";
    if (rects.length) {
      flowStats(tick, rects, t);
      // 落在流（在播放的画面）里的变化走关键帧管道，不切块；剩下的照常重看
      const { rest, hit } = route(rects);
      const dirty = rest.reduce((s, r) => s + r.w * r.h, 0);
      if (rest.length) {
        if (dirty >= fullAt * W * H || !root.seen) { tier = "full"; analyze(tick, { x: 0, y: 0, w: W, h: H }, true, t); }
        else {
          tier = "incremental";
          for (const r of regions(rest)) analyze(tick, r, false, t);
        }
      } else tier = "incremental";
      for (const s of hit) if (ents.has(s.id) && s.flow && s.flow.kind === "stream") streamTick(tick, s, t);
      if (rest.length) structure(tick, t);
    }
    // 补看：流挪走以后空出来的地方、「可能是流」没认定的那一块（暂时没切块，现在照常看一遍）
    if (vacated.length && cv) {
      for (let k = 0; vacated.length && k < 8; k++) { const b = U.clip(U.grow(vacated.shift(), 8, W, H), W, H); if (b.w > 0 && b.h > 0) for (const r of regions([b])) analyze(tick, r, false, t); }
      if (tier === "idle") tier = "incremental";
      structure(tick, t);
    }
    root.seen = t;
    settleTimers(tick, t);
    const ms = perf() - t0;
    stats.frames++; stats[tier]++; stats.ms += ms; stats.lastMs = ms; stats.maxMs = Math.max(stats.maxMs, ms);
    return finish(tick, tier, ms, f, rects);
  }

  // 一块区域重看：切出来的东西和原有的实体对上
  // 要重看的区域：变了的地方往外留 8 像素，再把碰到的小东西（字、图标、小控件）整个包进来；
  // 包完互相重叠的并成一块（一张卡片挪了一点，左右两条变化其实是同一个东西），直到不再变
  function regions(rects) {
    let rs = U.mergeRects(rects.map((r) => U.grow(r, 8, W, H)), 8);
    for (let round = 0; round < 4; round++) {
      const grown = rs.map((R0) => {
        let R = R0;
        for (let it = 0; it < 3; it++) {
          let grew = false;
          for (const e of ents.values()) {
            if (!e.src.includes("pixels") || !((LEAF.has(e.kind) && !(e.kind === "line" && Math.max(e.box.w, e.box.h) > 200)) || (e.kind === "control" && U.area(e.box) <= 4 * U.area(R0) + 4096))) continue;
            if (U.inter(e.box, R) && !U.contains(R, U.grow(e.box, 4, W, H))) { R = U.union(R, U.grow(e.box, 6, W, H)); grew = true; }
          }
          if (!grew) break;
        }
        return U.clip(R, W, H);
      });
      const merged = U.mergeRects(grown, 0);
      const same = merged.length === rs.length && merged.every((r, k) => r.x === rs[k].x && r.y === rs[k].y && r.w === rs[k].w && r.h === rs[k].h);
      rs = merged;
      if (same) break;
    }
    return rs;
  }

  function analyze(tick, R, whole, t) {
    const seg = segment(cv, R, { whole, bg: whole ? null : surfaceAt(R) });
    stats.analyzedPx += R.w * R.h;
    if (whole) root.style = { fill: seg.bg };
    // 增量时被区域切开的大形状（只看到一部分的面板）不算数
    // 被区域切开的（只看到一部分）不算数：它们整个在区域外还有，下次它们自己变了再看
    // 流（在播放的画面）里面切出来的不算东西（是视频里的画面，掩掉）；流自己按框认
    const streams = [...ents.values()].filter((e) => e.flow && e.flow.kind === "stream");
    // 不看的地方（调用方画的轨迹、红圈、小窗）：里面切出来的不算东西，原来认出来的留着（盖着的时候看不到它变没变）
    const ext = (cv && cv.mask) || [];
    const masked = (b) => streams.some((s) => U.iarea(s.box, b) >= 0.6 * U.area(b) && U.area(s.box) > U.area(b) * 1.2) || ext.some((m) => U.iarea(m, b) >= 0.5 * U.area(b));
    const props = seg.items.filter((i) => !i.touch && !masked(i.box)).map((i) => propose(i, whole));
    // 原有的哪些归这次重看管：小东西大半在区域里；大的（面板、控件）整个在区域里、而且没贴着区域的边（贴边的会被当成切开的丢掉）
    const cut = (b) => (b.x <= R.x && R.x > 0) || (b.y <= R.y && R.y > 0) || (b.x + b.w >= R.x + R.w && R.x + R.w < W) || (b.y + b.h >= R.y + R.h && R.y + R.h < H);
    const inR = (e) => whole || (LEAF.has(e.kind) ? U.iarea(e.box, R) >= 0.6 * U.area(e.box) : U.contains(R, e.box, 0) && !cut(e.box));
    const old = [...ents.values()].filter((e) => e.id !== 1 && e.kind !== "unknown" && e.src.includes("pixels") && e.kind !== "cursor" && e.kind !== "window" && inR(e) && !(masked(e.box) && !(e.flow && e.flow.kind === "stream")));
    reconcile(tick, old, props, t);
    // 复原一下这块：差得多、又没有东西能解释的地方记成「认不出的东西」——不漏信息
    const fid = fidelity(R, 4, true);
    // 已经有东西的地方（边上差一两像素的抗锯齿）不算漏
    const leaves = [...ents.values()].filter((e) => e.kind !== "unknown" && e.kind !== "cursor" && e.id !== 1 && e.kind !== "panel" && e.kind !== "window" && U.inter(e.box, R)).map((e) => U.grow(e.box, 2, W, H));
    //   只有一格宽的长条是两块东西交界处格子对不齐，不算
    const unk = fid.gaps.filter((g) => g.box.w >= 2 * fid.cell && g.box.h >= 2 * fid.cell && g.cells >= 3 && !masked(g.box) && !leaves.some((b) => U.iarea(b, g.box) >= 0.6 * U.area(g.box))).map((g) => {
      const b = g.box;
      return { kind: "unknown", box: b, style: { ink: meanColor(b), fill: surfaceAt(b), density: 1 }, look: { hash: U.dhash(cv.px, W, b), thumb: U.thumb(cv.px, W, b) }, conf: 0.3 };
    });
    const oldU = [...ents.values()].filter((e) => e.kind === "unknown" && !masked(e.box) && (whole || U.iarea(e.box, R) >= 0.6 * U.area(e.box)));
    reconcile(tick, oldU, unk, t);
    if (whole) stats.fidelity = fid.score;
  }

  function propose(i, whole) {
    const b = i.box;
    let kind = i.kind;
    if (kind === "shape") kind = U.area(b) >= 0.03 * W * H ? "panel" : "control";
    const p = { kind, box: b, style: i.density != null ? { ...i.style, density: i.density } : i.style, conf: i.touch && !whole ? 0.5 : 0.8 };
    if (i.value != null) p.value = i.value;
    if (i.background) { p.kind = "panel"; p.role = "background"; }
    if (i.slider) p.role = "slider";
    p.look = { hash: U.dhash(cv.px, W, b) };
    // 一行字、小图标：另算一个细指纹（字换了一个、粗指纹没变也认得出来）
    if ((kind === "text" || kind === "icon") && b.h <= 64 && b.w <= 1600) p.look.ink = U.inkSig(cv.px, W, b);
    if (kind === "icon" || kind === "image") p.look.thumb = U.thumb(cv.px, W, b);
    if (kind === "text") p.text = { value: null, size: b.h, lines: 1 };
    return p;
  }

  // 新切出来的和原有的对上：同类、位置重合，或者样子一样只是挪了地方（滚动、拖动）。对不上的：新出现 / 消失
  function reconcile(tick, old, props, t) {
    const pairs = [];
    const same = (a, b) => a === b || (a !== "text" && a !== "image" && b !== "text" && b !== "image" && (a === "control" || a === "panel") && (b === "control" || b === "panel"));
    // 候选先按位置（格子）和大小分桶，只比可能对得上的：重合的在同一片格子里；挪了的大小差不多
    const G = 128, cell = new Map(), size = new Map();
    const sk = (w, h) => (w >> 2) + ":" + (h >> 2);
    old.forEach((o) => {
      for (let gy = Math.floor(o.box.y / G); gy <= Math.floor((o.box.y + o.box.h) / G); gy++) for (let gx = Math.floor(o.box.x / G); gx <= Math.floor((o.box.x + o.box.w) / G); gx++) { const k = gx + "," + gy; let a = cell.get(k); if (!a) cell.set(k, (a = new Set())); a.add(o); }
      const k = sk(o.box.w, o.box.h); let a = size.get(k); if (!a) size.set(k, (a = [])); a.push(o);
    });
    for (let i = 0; i < props.length; i++) {
      const n = props[i], seen = new Set();
      for (let gy = Math.floor(n.box.y / G); gy <= Math.floor((n.box.y + n.box.h) / G); gy++) for (let gx = Math.floor(n.box.x / G); gx <= Math.floor((n.box.x + n.box.w) / G); gx++) {
        for (const o of cell.get(gx + "," + gy) || []) {
          if (seen.has(o) || !same(o.kind, n.kind)) continue;
          const v = U.iou(o.box, n.box);
          if (v >= 0.5) { seen.add(o); pairs.push([v + 0.5 * (1 - U.hamming(o.look && o.look.hash, n.look.hash) / 64), o, i]); }
        }
      }
      for (let dw = -1; dw <= 1; dw++) for (let dh = -1; dh <= 1; dh++) {
        for (const o of size.get(((n.box.w >> 2) + dw) + ":" + ((n.box.h >> 2) + dh)) || []) {
          if (seen.has(o) || !same(o.kind, n.kind) || Math.abs(o.box.w - n.box.w) > 3 || Math.abs(o.box.h - n.box.h) > 3) continue;
          const sim = 1 - U.hamming(o.look && o.look.hash, n.look.hash) / 64;
          if (sim < 0.9) continue;
          const d = Math.hypot(o.box.x - n.box.x, o.box.y - n.box.y);
          if (d <= Math.max(W, H) * 0.6) pairs.push([0.3 + 0.5 * sim - d / (4 * Math.max(W, H)), o, i, true]);
        }
      }
    }
    // 先定稳的（重合的），再看挪了的里面最多的那个位移——一起挪的才是滚动 / 拖动，单个样子像的可能只是重复的图标
    pairs.sort((a, b) => b[0] - a[0]);
    const usedO = new Set(), usedN = new Set(), match = [];
    for (const [s, o, i, mv] of pairs) { if (mv || usedO.has(o) || usedN.has(i)) continue; usedO.add(o); usedN.add(i); match.push([o, i]); }
    const votes = new Map();
    for (const [, o, i, mv] of pairs) { if (!mv || usedO.has(o) || usedN.has(i)) continue; const k = (props[i].box.x - o.box.x) + "," + (props[i].box.y - o.box.y); votes.set(k, (votes.get(k) || 0) + 1); }
    const best = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
    if (best) {
      const [dx, dy] = best[0].split(",").map(Number);
      for (const [, o, i, mv] of pairs) {
        if (!mv || usedO.has(o) || usedN.has(i)) continue;
        const ok = props[i].box.x - o.box.x === dx && props[i].box.y - o.box.y === dy;
        if (ok || best[1] === 1) { usedO.add(o); usedN.add(i); match.push([o, i]); }
      }
      // 一起挪的东西挪到新位置上又和原来的某个对上了（样子像、编号接得上）：沿位移再对一遍没对上的
      for (const o of old) {
        if (usedO.has(o)) continue;
        const sb = { x: o.box.x + dx, y: o.box.y + dy, w: o.box.w, h: o.box.h };
        // 挪过去以后被框边裁掉一截的（滚到列表顶上、底下露出一半的那一行）：新框大半落在挪过去的旧框里也算
        let bi = -1, bv = 0.3;
        props.forEach((n, i) => { if (!usedN.has(i) && same(o.kind, n.kind)) { const v = Math.max(U.iou(sb, n.box), U.iarea(sb, n.box) >= 0.8 * U.area(n.box) ? 0.5 : 0); if (v > bv) { bv = v; bi = i; } } });
        if (bi >= 0) { usedO.add(o); usedN.add(bi); match.push([o, bi]); }
      }
    }
    // 流（在播放的画面）每一拍都换样子，按样子对不上：拿卡尔曼预测的框比重合（拖着走），或者用感知哈希（和大小无关）+ 宽高比认（缩成悬浮窗、挪到别处）
    const streams = [...ents.values()].filter((e) => e.flow && (e.flow.kind === "stream" || t - e.flow.since <= 1500) && !usedO.has(e));
    if (streams.length) {
      const cand = [];
      props.forEach((n, i) => {
        if (usedN.has(i) || n.box.w < F.minW || n.box.h < F.minH || !["image", "panel", "control", "unknown"].includes(n.kind)) return;
        let ph = null;
        for (const s of streams) {
          const pv = U.iou(s._tk ? TR.boxPredict(s._tk, t) : s.box, n.box);
          let sc = pv >= 0.3 ? 1 + pv : 0;
          if (!sc && s._pv) {
            ph = ph || TR.pdct(cv.px, W, n.box);
            const sim = TR.pcos(s._pv, ph.v), ar = s.box.w / s.box.h / (n.box.w / n.box.h), asp = Math.min(ar, 1 / ar);
            if (sim >= F.same && asp >= 0.85) sc = 0.5 + sim;
          }
          if (sc) cand.push([sc, s, i]);
        }
      });
      cand.sort((a, b) => b[0] - a[0]);
      for (const [, s, i] of cand) {
        if (usedO.has(s) || usedN.has(i)) continue;
        usedO.add(s); usedN.add(i); match.push([s, i]);
        if (U.iou(s.box, props[i].box) < 0.9) vacated.push({ ...s.box });   // 原来盖着的地方空出来了：补看一次
      }
    }
    for (const [o, i] of match) update(tick, o, props[i], t);
    for (const o of old) if (!usedO.has(o)) removeEnt(tick, o, "gone");
    props.forEach((n, i) => { if (!usedN.has(i)) addEnt(tick, n, t); });
  }

  // ---------------- 实体的增、删、改 ----------------
  function addEnt(tick, p, t) {
    // 刚消失又在原地出现（闪的光标、悬停提示）：还是原来那个编号
    let id = 0, gi = -1;
    for (let k = ghosts.length - 1; k >= 0; k--) {
      const g = ghosts[k];
      if (t - g.gone > GHOST_MS) continue;
      if (g.e.kind === p.kind && (U.iou(g.e.box, p.box) >= 0.6 || (g.e.look && U.hamming(g.e.look.hash, p.look.hash) <= 4 && Math.hypot(g.e.box.x - p.box.x, g.e.box.y - p.box.y) < 8))) { gi = k; break; }
    }
    let e;
    if (gi >= 0) {
      e = ghosts.splice(gi, 1)[0].e; id = e.id;
      Object.assign(e, { box: p.box, style: p.style, look: p.look, seen: t, changed: t, conf: p.conf });
      if (p.text) e.text = { ...p.text, value: e.text && e.look && e.look.hash === p.look.hash ? e.text.value : null };
      if (p.value != null) e.value = p.value;
      M.lookSample(e, t, p.look.hash, inkOf(e));
    } else {
      id = nextId++;
      e = { id, kind: p.kind, role: null, name: null, parent: 1, z: 1, box: p.box, style: p.style, look: p.look, src: p.src || ["pixels"], conf: p.conf ?? 0.8, born: t, seen: t, changed: t };
      if (p.text) e.text = p.text;
      if (p.value != null) e.value = p.value;
      if (p.state) e.state = p.state;
      if (p.name) e.name = p.name;
      if (p.role) { e.role = p.role; e._roleFixed = true; }
    }
    ents.set(id, e);
    emit(tick, { op: "add", id, ...(gi >= 0 ? { revived: true } : {}) });
    want(e);
    return e;
  }
  function removeEnt(tick, e, why) {
    if (!ents.has(e.id) || e.id === 1) return;
    ents.delete(e.id);
    if (e.src.includes("pixels") && why === "gone") { ghosts.push({ e, gone: tick.t }); while (ghosts.length > 400) ghosts.shift(); M.lookSample(e, tick.t, "absent", null); }
    if (hoverId === e.id) hoverId = 0;
    emit(tick, { op: "remove", id: e.id, box: e.box, kind: e.kind });
  }
  function update(tick, e, p, t) {
    const fields = [], from = { t: e.seen, box: e.box };
    e.seen = t;
    // 挪了：大小不变位置变了，或者中心挪了 3 像素以上；只是原地变了大小（转圈图标、文字变长）不算运动
    const sized = e.box.w !== p.box.w || e.box.h !== p.box.h, dc = Math.hypot(e.box.x + e.box.w / 2 - p.box.x - p.box.w / 2, e.box.y + e.box.h / 2 - p.box.y - p.box.h / 2);
    const moved = sized ? dc > 3 : e.box.x !== p.box.x || e.box.y !== p.box.y;
    if (moved || sized) { e.box = p.box; fields.push("box"); if (moved) { M.moveSample(e, t, from); fields.push("motion"); } }
    if (e.flow) e._tk = e._tk ? TR.boxUpdate(e._tk, e.box, t) : TR.boxTrack(e.box, t);
    // 流：样子一直在变，不报「样子变了」（报了，门禁永远等不到画面稳）；只认框
    if (e.flow && e.flow.kind === "stream") { e.look = p.look; if (fields.length) { e.changed = t; emit(tick, { op: fields.length === 2 && fields[1] === "motion" && !sized ? "move" : "update", id: e.id, fields }); } return; }
    if (JSON.stringify(e.style) !== JSON.stringify(p.style)) { e.style = p.style; fields.push("style"); }
    if (e.kind !== p.kind) { e.kind = p.kind; fields.push("kind"); }
    if (p.value != null && e.value !== p.value) { if (e.value != null && p.value > e.value) e.anim = { kind: "progress", active: true, since: e.anim && e.anim.kind === "progress" ? e.anim.since : t }; e.value = p.value; fields.push("value"); }
    if (!e.look || e.look.hash !== p.look.hash) {
      const inPlace = !moved;
      e.look = p.look; fields.push("look");
      if (e.text) { e.text = { ...e.text, value: null, size: p.box.h }; fields.push("text"); }
      if (inPlace && M.lookSample(e, t, p.look.hash, inkOf(e))) fields.push("anim");
      want(e);
    } else if (p.look.ink && e.look.ink && p.look.ink !== e.look.ink) {
      // 粗指纹一样、细看变了（一样长的字换了内容、提示字换成打上去的字）：重认一次；旧字先留着，新的认出来再换（不闪成空的）
      e.look = p.look; fields.push("look");
      want(e);
    } else if (p.look.thumb || (p.look.ink && !e.look.ink)) e.look = p.look;
    // 光标刚进来、它就换了样子（颜色或外观）：是悬停效果
    if ((fields.includes("style") || fields.includes("look")) && !moved && cursorIn(e) && t - hoverAt <= 600 && !(e.state && e.state.hover) && e.kind !== "text") { e.state = { ...(e.state || {}), hover: true }; fields.push("state"); }
    if (fields.length) { e.changed = t; emit(tick, { op: fields.length === 2 && fields[0] === "box" && fields[1] === "motion" && !sized ? "move" : "update", id: e.id, fields }); }
  }
  const inkOf = (e) => (e.style && (e.style.ink || e.style.fill)) || null;
  const cursorIn = (e) => { const c = ents.get(cursorId); return c && c.box.x >= e.box.x && c.box.y >= e.box.y && c.box.x < e.box.x + e.box.w && c.box.y < e.box.y + e.box.h; };

  // 屏幕复制接口报的「这一块挪到了那里」（滚动、拖窗口）：先把里面的东西挪过去，编号不变
  function shift(tick, m, t) {
    const dx = m.to.x - m.from.x, dy = m.to.y - m.from.y;
    if (!dx && !dy) return;
    for (const e of ents.values()) {
      if (e.id === 1 || e.kind === "cursor" || e.kind === "window" || !U.contains(m.from, e.box, 1)) continue;
      const from = { t: e.seen, box: e.box };
      e.box = { ...e.box, x: e.box.x + dx, y: e.box.y + dy };
      M.moveSample(e, t, from); e.changed = t; e.seen = t;
      if (e.flow) e._tk = e._tk ? TR.boxUpdate(e._tk, e.box, t) : TR.boxTrack(e.box, t);
      emit(tick, { op: "move", id: e.id, fields: ["box", "motion"] });
    }
  }

  // 鼠标
  function cursor(tick, c, t) {
    let e = ents.get(cursorId);
    const box = { x: Math.round(c.x), y: Math.round(c.y), w: 1, h: 1 };
    if (!e) { cursorId = nextId++; e = { id: cursorId, kind: "cursor", role: "cursor", parent: 1, z: 1e6, box, style: {}, state: { shape: c.shape || "arrow", visible: c.visible !== false }, src: ["input"], conf: 1, born: t, seen: t, changed: t }; ents.set(cursorId, e); emit(tick, { op: "add", id: cursorId }); }
    const fields = [];
    if (e.box.x !== box.x || e.box.y !== box.y) { const from = { t: e.seen, box: e.box }; e.box = box; M.moveSample(e, t, from); fields.push("box", "motion"); }
    const shape = c.shape || e.state.shape, vis = c.visible !== false;
    if (shape !== e.state.shape || vis !== e.state.visible) { e.state = { shape, visible: vis }; fields.push("state"); }
    e.seen = t;
    if (fields.length) { e.changed = t; emit(tick, { op: fields[0] === "box" && fields.length === 2 ? "move" : "update", id: cursorId, fields }); }
    // 光标进了哪个东西（最里层）：离开原来那个就撤掉它的悬停
    const under = atPoint(box.x, box.y);
    const uid = under ? under.id : 0;
    if (uid !== hoverId) {
      const prev = ents.get(hoverId);
      if (prev && prev.state && prev.state.hover) { prev.state = { ...prev.state, hover: false }; emit(tick, { op: "update", id: prev.id, fields: ["state"] }); }
      for (const x of ents.values()) if (x.state && x.state.hover && x.id !== uid && !cursorInBox(x, box)) { x.state = { ...x.state, hover: false }; emit(tick, { op: "update", id: x.id, fields: ["state"] }); }
      hoverId = uid; hoverAt = t;
    }
  }
  const cursorInBox = (e, c) => c.x >= e.box.x && c.y >= e.box.y && c.x < e.box.x + e.box.w && c.y < e.box.y + e.box.h;

  // 旁路信息：窗口列表、无障碍树
  function hint(h) {
    const t = h.t ?? now(), tick = begin(t);
    if (h.kind === "windows") {
      const seen = new Set();
      for (const w of h.list || []) {
        const key = "win:" + w.id;
        seen.add(key);
        let e = [...ents.values()].find((x) => x.kind === "window" && x._key === key);
        const p = { kind: "window", box: U.rnd(w.box), name: w.title || null, state: { focused: !!w.focused, ...(w.minimized ? { minimized: true } : {}) }, src: ["os"], conf: 1, look: { hash: null }, style: {} };
        if (!e) { e = addEnt(tick, p, t); e._key = key; e.ext = { app: w.app || null, pid: w.pid ?? null, os: w.id }; e.z = 0; }
        else {
          const fields = [];
          if (e.box.x !== p.box.x || e.box.y !== p.box.y || e.box.w !== p.box.w || e.box.h !== p.box.h) { const from = { t: e.seen, box: e.box }; e.box = p.box; M.moveSample(e, t, from); fields.push("box", "motion"); }
          if (e.name !== p.name) { e.name = p.name; fields.push("name"); }
          if (JSON.stringify(e.state) !== JSON.stringify(p.state)) { e.state = p.state; fields.push("state"); }
          if (fields.length) { e.changed = t; emit(tick, { op: "update", id: e.id, fields }); }
          e.seen = t;
        }
        e._wz = w.z ?? 0;
      }
      for (const e of [...ents.values()]) if (e.kind === "window" && !seen.has(e._key)) removeEnt(tick, e, "closed");
    } else if (h.kind === "a11y") {
      // 无障碍树的节点和看到的东西按位置对上：补上作用、名字、状态；看不到的可操作节点也记下（来源只有 a11y）
      //   1.3 起：同一个节点（同一个 id）再报一次，只有 a11y 来源的那个实体跟着改位置、名字、作用、状态（窗口挪了、焦点换了）；
      //   带 group 的：这一组上次记下、这次没报的（只有 a11y 来源的）拿掉——调用方每次报一整组（比如「最前面窗口里的打字区」）；
      //   own 的节点不和看到的东西对上，自己记成一个实体（调用方给的框就是准的：打字区要是对上了整个窗口的白底，菜单、状态栏的字就都成了它里面的字）
      const onlyA = (e) => e.src.length === 1 && e.src[0] === "a11y";
      const cand = [...ents.values()].filter((e) => e.kind !== "cursor" && e.kind !== "screen" && e.kind !== "window" && !onlyA(e));
      const keys = new Set();
      for (const n of h.nodes || []) {
        if (!n.box) continue;
        const nb = U.rnd(n.box);
        if (n.id != null) {
          const key = "a11y:" + n.id, old = [...ents.values()].find((e) => e._key === key && onlyA(e));
          if (old) {
            keys.add(key); const fields = [];
            if (old.box.x !== nb.x || old.box.y !== nb.y || old.box.w !== nb.w || old.box.h !== nb.h) { const from = { t: old.seen, box: old.box }; old.box = nb; M.moveSample(old, t, from); fields.push("box", "motion"); }
            if (n.role && old.role !== n.role) { old.role = n.role; fields.push("role"); }
            if (n.name != null && (n.name || null) !== old.name) { old.name = n.name || null; fields.push("name"); }
            if (n.state && JSON.stringify({ ...(old.state || {}), ...n.state }) !== JSON.stringify(old.state || {})) { old.state = { ...(old.state || {}), ...n.state }; fields.push("state"); }
            old.seen = t; if (h.group != null) old._grp = h.group;
            if (fields.length) { old.changed = t; emit(tick, { op: "update", id: old.id, fields }); }
            continue;
          }
        }
        let best = null, bv = 0.5;
        if (!n.own) for (const e of cand) { const v = U.iou(e.box, nb); if (v > bv) { bv = v; best = e; } }
        if (best) {
          const fields = [];
          if (n.role && best.role !== n.role) { best.role = n.role; best._roleFixed = true; fields.push("role"); }
          if (n.name && best.name !== n.name) { best.name = n.name; fields.push("name"); }
          if (n.state && JSON.stringify({ ...(best.state || {}), ...n.state }) !== JSON.stringify(best.state || {})) { best.state = { ...(best.state || {}), ...n.state }; fields.push("state"); }
          if (n.value != null && best.kind === "text" && (!best.text || best.text.value !== String(n.value))) { best.text = { ...(best.text || { size: best.box.h, lines: 1 }), value: String(n.value) }; fields.push("text"); }
          if (!best.src.includes("a11y")) best.src = best.src.concat("a11y");
          if (fields.length) { best.changed = t; emit(tick, { op: "update", id: best.id, fields }); }
        } else if (n.role && nb.w > 0 && nb.h > 0 && U.inter(nb, root.box)) {
          const key = "a11y:" + (n.id ?? n.role + "@" + nb.x + "," + nb.y);
          keys.add(key);
          if ([...ents.values()].some((e) => e._key === key)) continue;
          const e = addEnt(tick, { kind: "control", box: nb, style: {}, look: { hash: null }, role: n.role, name: n.name || null, state: n.state || undefined, src: ["a11y"], conf: 0.6 }, t);
          e._key = key; if (h.group != null) e._grp = h.group;
        }
      }
      if (h.group != null) for (const e of [...ents.values()]) if (onlyA(e) && e._grp === h.group && !keys.has(e._key)) removeEnt(tick, e, "gone");
    } else throw new Error("不认识的 hint：" + h.kind);
    structure(tick, t);
    return finish(tick, "hint", 0);
  }

  // 自己做的操作：之后一秒内的变化记上「因为它」
  function act(a) {
    const t = a.t ?? now(), id = "a" + ++actN;
    acts.push({ ...a, t, id });
    while (acts.length > 32) acts.shift();
    if (recorder) recorder.act({ ...a, t, id });
    return id;
  }
  function causeOf(c, t) {
    for (let i = acts.length - 1; i >= 0; i--) {
      const a = acts[i];
      if (t - a.t > ACT_MS || t < a.t) continue;
      if (a.x == null) return a.id;
      const e = ents.get(c.id) || c;
      const b = e.box;
      if (!b || b.w * b.h >= 0.25 * W * H || Math.hypot(b.x + b.w / 2 - a.x, b.y + b.h / 2 - a.y) <= 400) return a.id;
    }
    return undefined;
  }

  // 声音
  function audio(a) {
    const t = a.t ?? now(), tick = begin(t);
    for (const ev of ear.feed({ ...a, t })) {
      const c = { op: "sound", source: ev.source, kind: ev.kind, t: ev.t, level: ev.level, ...(ev.pitch ? { pitch: ev.pitch } : {}), ...(ev.centroid ? { centroid: ev.centroid } : {}), ...(ev.dur != null ? { dur: ev.dur } : {}) };
      if (ev.kind === "start") {
        // 和刚刚的画面变化对上：响声前 400 毫秒内最近一次变化的那个东西
        const near = recent.filter((r) => ev.t - r.t <= 400 && ev.t >= r.t - 50 && r.op !== "remove" && ents.has(r.id) && ents.get(r.id).kind !== "cursor").pop();
        if (near) {
          // 按钮里的字变了色，响的是按钮：记到装着它的控件上
          let e = ents.get(near.id); const p = ents.get(e.parent);
          if (p && p.kind === "control" && (e.kind === "text" || e.kind === "icon")) e = p;
          c.near = e.id; e.sound = { at: ev.t, level: ev.level, source: ev.source };
        }
        const cause = causeOf({ id: 0 }, ev.t); if (cause) c.cause = cause;
      }
      emit(tick, c);
    }
    if (recorder) recorder.audio(a);
    return finish(tick, "audio", 0);
  }

  // ---------------- 每一拍的收尾 ----------------
  const recent = [];
  function begin(t) { return { t, seq: seq + 1, changes: [] }; }
  function emit(tick, c) {
    c.seq = tick.seq; c.t = c.t ?? tick.t;
    if (c.op !== "sound") { const cause = causeOf(c, tick.t); if (cause) c.cause = cause; }
    tick.changes.push(c);
  }
  function finish(tick, tier, ms, f, rects) {
    if (tick.changes.length || tier === "full" || tier === "incremental") seq = tick.seq;
    const out = { seq, t: tick.t, tier, ms: Math.round(ms * 100) / 100, changes: tick.changes };
    if (tick.changes.length) {
      lastChange = tick.t;
      for (const c of tick.changes) { recent.push(c); }
      while (recent.length > 256) recent.shift();
      for (const fn of listeners.change) for (const c of tick.changes) fn(c);
    }
    for (const fn of listeners.tick) fn(out);
    if (recorder && f) recorder.frame(f, rects || [], out);
    else if (recorder && tick.changes.length) recorder.tick(out);
    for (const w of [...settleWait]) w.check(tick.t);
    return out;
  }

  // 停下的运动拟合、停了的动画、过期的影子
  function settleTimers(tick, t) {
    for (const e of ents.values()) {
      if (e.flow && e.flow.kind === "stream" && e._fl && t - e._fl.last >= F.offMs) toStatic(tick, e, t);
      if (e._pre && t - e._pre > 200) { delete e._pre; if (!(e.flow && e.flow.kind === "stream")) vacated.push({ ...e.box }); }
      if (e.motion && e.motion.moving && M.moveSettle(e, t)) { emit(tick, { op: "update", id: e.id, fields: e.physics ? ["motion", "physics"] : ["motion"] }); scrollOf(tick, e, t); }
      if (e.anim && e.anim.active && (e.anim.kind === "progress" ? t - e.changed > 1500 && ((e.anim = { ...e.anim, active: false }), true) : M.lookSettle(e, t))) emit(tick, { op: "update", id: e.id, fields: ["anim"] });
    }
    while (ghosts.length && t - ghosts[0].gone > GHOST_MS) ghosts.shift();
  }
  // 一个容器里三样以上的东西一起挪了同样的距离：容器能滚动；滚动的手感（衰减）记在容器上
  function scrollOf(tick, e, t) {
    const p = ents.get(e.parent);
    if (!p || p.id === 1 || !e.motion || !e.motion.dist) return;
    const mates = [...ents.values()].filter((x) => x.parent === p.id && x.motion && !x.motion.moving && x.motion.until && Math.abs(x.motion.until - e.motion.until) <= 60 && Math.abs((x.motion.dist || 0) - e.motion.dist) <= 2);
    if (mates.length < 3) return;
    const axis = Math.abs(e.box.y - (e._m.s[0] || e.box).y) >= Math.abs(e.box.x - (e._m.s[0] || e.box).x) ? "y" : "x";
    const ph = { ...(p.physics || {}), scroll: axis, ...(e.physics && e.physics.decay ? { decay: e.physics.decay } : {}) };
    if (JSON.stringify(ph) !== JSON.stringify(p.physics || {})) { p.physics = ph; p.changed = t; emit(tick, { op: "update", id: p.id, fields: ["physics"] }); }
  }

  // ---------------- 动静分流：每个实体各算各的「局部时间变化」 ----------------
  //   每一拍：变化盖住了一块大东西的大半 → 记一次「它变了」和它这一拍的粗签名。最近 onMs 里变了 onN 次以上、签名几乎每次都不一样（变化熵高）→ 流
  function flowStats(tick, rects, t) {
    for (const e of ents.values()) {
      if (e.id === 1 || e.kind === "window" || e.kind === "cursor" || e.kind === "text" || e.kind === "line" || e.box.w < F.minW || e.box.h < F.minH) continue;
      const a = U.area(e.box); let hit = 0;
      for (const r of rects) { hit += U.iarea(r, e.box); if (hit >= F.cover * a) break; }
      if (hit < F.cover * a) continue;
      const fl = e._fl || (e._fl = { ts: [], sg: [], last: 0 });
      const sg = TR.sig(cv.px, W, e.box);
      if (fl.sg.length && fl.sg[fl.sg.length - 1] === sg) continue;   // 盖住了但这一块其实没变（隔壁变了、格子对不齐）
      const fresh = !fl.sg.includes(sg);   // 换成了没见过的样子（翻页翻回来是见过的）
      fl.ts.push(t); while (fl.ts.length && t - fl.ts[0] > 1200) fl.ts.shift();
      fl.sg.push(sg); while (fl.sg.length > 8) fl.sg.shift();
      fl.last = t;
      if (e.flow && e.flow.kind === "stream") continue;
      // 连着两拍都换了新样子：先当它「可能是流」，里面暂时不切块（视频画面切出来几百块、还要认字，很费），第三拍认定或者放掉
      //   只给像照片的一块（image、视频）：整页的底翻页时也会连着变两拍，不能先不看
      if (fresh && (e.kind === "image" || e.role === "video") && fl.ts.length >= 2 && t - fl.ts[fl.ts.length - 2] <= 120) e._pre = t;
      const recent = fl.ts.filter((x) => t - x <= F.onMs).length, tail = fl.sg.slice(-Math.max(F.onN, Math.min(8, recent)));
      if (recent >= F.onN && new Set(tail).size / tail.length >= F.minUniq && !e._noStream) toStream(tick, e, t);
    }
  }
  const entropyOf = (sg) => (sg.length > 1 ? Math.round((Math.log2(new Set(sg).size) / Math.log2(sg.length)) * 100) / 100 : 0);
  function toStream(tick, e, t) {
    // 装着别的流的大块（整个网页、整个窗口的底）不算：流要是变化的那一块本身
    if ([...ents.values()].some((x) => x !== e && x.flow && x.flow.kind === "stream" && U.contains(e.box, x.box, 0))) return;
    const fl = e._fl, prev = e.flow;
    e.flow = { kind: "stream", since: t, rate: Math.round((fl.ts.filter((x) => t - x <= 1000).length * 1000) / Math.max(1, Math.min(1000, t - fl.ts[0] + 33))), entropy: entropyOf(fl.sg), keys: (prev && prev.keys) || 0 };
    e.anim = { kind: "video", active: true, since: t };
    e._tk = TR.boxTrack(e.box, t);
    // 掩码：流里面原来切出来的东西（视频画面里的字、块）是画面内容，不是界面
    for (const x of [...ents.values()]) if (x !== e && x.src.includes("pixels") && x.kind !== "window" && x.kind !== "cursor" && U.contains(e.box, x.box, 1) && U.area(x.box) < U.area(e.box)) removeEnt(tick, x, "masked");
    emit(tick, { op: "update", id: e.id, fields: ["flow", "anim"] });
    streamTick(tick, e, t, true);
  }
  function toStatic(tick, e, t) {
    e.flow = { ...e.flow, kind: "static", since: t };
    e.anim = { ...(e.anim || { kind: "video" }), active: false, until: e._fl.last };
    e.changed = t;
    vacated.push({ ...e.box });   // 播的时候里面没切块：停下了照常看一遍（暂停键、进度条这些冒出来的界面）
    emit(tick, { op: "update", id: e.id, fields: ["flow", "anim"] });
  }
  // 关键帧管道：镜头一切马上抓一张，同一个镜头里每 keyMs 一张；只在内存里留最近 keep 张（缩小的）
  function streamTick(tick, e, t, first) {
    const P = TR.pdct(cv.px, W, e.box), kf = e._kf || (e._kf = []), last = kf[kf.length - 1];
    const cut = !!last && TR.pcos(last.pv, P.v) < F.cut;
    e._ph = P.h; e._pv = P.v; e.seen = t;
    if (!first && last && !cut && t - last.t < F.keyMs) return;
    kf.push({ t, ph: P.h, pv: P.v, cut, img: TR.shrink(cv.px, W, e.box) });
    while (kf.length > F.keep) kf.shift();
    const fl = e._fl || { ts: [], sg: [] };
    e.flow = { ...e.flow, keys: (e.flow.keys || 0) + 1, key: t, rate: Math.round((fl.ts.filter((x) => t - x <= 1000).length * 1000) / Math.max(1, Math.min(1000, t - (fl.ts[0] || t) + 33))), entropy: entropyOf(fl.sg), ...(cut ? { cut: t } : {}) };
    if (!first) emit(tick, { op: "update", id: e.id, fields: ["flow"], stream: true, ...(cut ? { cut: true } : {}) });
  }
  // 变化分成两份：落在流的框里的（加上框外一个格子宽的边，格子对不齐）归流；剩下的照常重看。
  //   流框外面贴着还有变化（拖着走、在变大变小）：这一块连同流一起照常重看，流按框认（见 reconcile）
  function route(rects) {
    const t = lastT;
    const S = [...ents.values()].filter((e) => (e.flow && e.flow.kind === "stream") || (e._pre && t - e._pre <= 200 && e.kind !== "window"));
    if (!S.length) return { rest: rects, hit: [] };
    const hit = new Set(), rest = [];
    for (const r of rects) {
      let pieces = [r];
      for (const s of S) {
        const g = U.grow(s.box, TILE, W, H), next = [];
        for (const p of pieces) { if (!U.inter(p, g)) { next.push(p); continue; } hit.add(s); next.push(...subtract(p, g)); }
        pieces = next;
      }
      rest.push(...pieces);
    }
    for (const s of S) {
      const near = rest.filter((p) => U.inter(p, U.grow(s.box, TILE + 24, W, H)));
      if (!near.length) continue;
      hit.delete(s);
      rest.push(U.clip(U.grow(s.box, 8, W, H), W, H));
    }
    return { rest, hit: [...hit] };
  }
  function subtract(a, b) {
    if (!U.inter(a, b)) return [a];
    const out = [], ax = a.x + a.w, ay = a.y + a.h, bx = b.x + b.w, by = b.y + b.h, y0 = Math.max(a.y, b.y), y1 = Math.min(ay, by);
    if (b.y > a.y) out.push({ x: a.x, y: a.y, w: a.w, h: b.y - a.y });
    if (by < ay) out.push({ x: a.x, y: by, w: a.w, h: ay - by });
    if (b.x > a.x) out.push({ x: a.x, y: y0, w: b.x - a.x, h: y1 - y0 });
    if (bx < ax) out.push({ x: bx, y: y0, w: ax - bx, h: y1 - y0 });
    return out.filter((q) => q.w > 0 && q.h > 0);
  }
  // 一个流最近的关键帧（时间从早到晚）：缩小的 RGBA，只在内存里
  function keyframes(id) {
    const e = ents.get(id);
    return e && e._kf ? e._kf.map((k) => ({ t: k.t, cut: k.cut, w: k.img.w, h: k.img.h, data: k.img.data, format: "rgba" })) : [];
  }

  // 谁装着谁、画的先后、作用、名字
  function structure(tick, t) {
    const list = [...ents.values()].filter((e) => e.id !== 1);
    const conts = list.filter((e) => e.kind === "panel" || e.kind === "control" || e.kind === "window").sort((a, b) => U.area(a.box) - U.area(b.box));
    const before = new Map(list.map((e) => [e.id, [e.parent, e.role, JSON.stringify(e.state || null), e.name].join("|")]));
    const depth = new Map([[1, 0]]);
    for (const e of list) {
      if (e.kind === "cursor") { e.parent = 1; continue; }
      let p = 1;
      for (const c of conts) { if (c !== e && U.area(c.box) > U.area(e.box) && U.contains(c.box, e.box, 1) && !(e.kind === "window" && c.kind !== "window")) { p = c.id; break; } }
      e.parent = p;
    }
    const dep = (e) => { if (depth.has(e.id)) return depth.get(e.id); depth.set(e.id, 0); const p = ents.get(e.parent); const d = p ? dep(p) + 1 : 1; depth.set(e.id, d); return d; };
    for (const e of list) e.z = e.kind === "cursor" ? 1e6 : dep(e);
    inferRoles(list, ents, { w: W, h: H });
    const kids = new Map();
    for (const e of list) { let a = kids.get(e.parent); if (!a) kids.set(e.parent, (a = [])); a.push(e); }
    for (const e of list) if (e.kind === "control" || e.kind === "text") { const n = e.src.includes("a11y") && e.name ? e.name : nameOf(e, kids.get(e.id)); if (n !== e.name) e.name = n; }
    for (const e of list) {
      const b = before.get(e.id), a = [e.parent, e.role, JSON.stringify(e.state || null), e.name].join("|");
      if (b !== undefined && b !== a && !tick.changes.some((c) => c.id === e.id && c.op === "add")) {
        const [p0, r0, s0, n0] = b.split("|"), fields = [];
        if (String(e.parent) !== p0) fields.push("parent"); if (String(e.role) !== r0) fields.push("role"); if (JSON.stringify(e.state || null) !== s0) fields.push("state"); if (String(e.name) !== n0) fields.push("name");
        if (fields.length) emit(tick, { op: "update", id: e.id, fields });
      }
    }
  }

  // ---------------- 识别器（异步）：字的内容、图标的名字 ----------------
  function want(e) {
    if (!providers.length || !cv || !e.look || !e.look.hash) return;
    for (const p of providers) {
      if (!p.kinds.has(e.kind)) continue;
      const key = p.name + ":" + e.kind + ":" + e.look.hash + ":" + (e.look.ink || "") + ":" + e.box.w + "x" + e.box.h, hit = cache.get(key);
      if (hit) { apply(e, hit, null); continue; }
      queue.push({ p, id: e.id, hash: e.look.hash, ink: e.look.ink || "", key, img: crop(e.box) });
    }
    pump();
  }
  function pump() {
    while (running < (opt.concurrency || 2) && queue.length) {
      const j = queue.shift();
      const e = ents.get(j.id);
      if (!e || !e.look || e.look.hash !== j.hash || (e.look.ink || "") !== j.ink) continue;
      running++;
      Promise.resolve().then(() => j.p.recognize(j.img, pub(e))).then((r) => {
        running--;
        if (r) { cache.set(j.key, r); if (cache.size > 8192) cache.delete(cache.keys().next().value); }
        const e2 = ents.get(j.id);
        if (r && e2 && e2.look && e2.look.hash === j.hash && (e2.look.ink || "") === j.ink) { const tick = begin(now()); apply(e2, r, tick); structure(tick, tick.t); finish(tick, "provider", 0); }
        pump();
      }, (err) => { running--; if (opt.onError) opt.onError(err); pump(); });
    }
  }
  function apply(e, r, tick) {
    const fields = [];
    // 识别器把一块改认成字（kind: "text"）又给了字的内容：先改 kind 再合字（以前先看 kind，图标改认成字时字合不进去）
    if (r.kind && r.kind !== e.kind) { e.kind = r.kind; fields.push("kind"); }
    if (r.text != null && e.kind === "text" && (!e.text || e.text.value !== r.text)) { e.text = { ...(e.text || { size: e.box.h, lines: 1 }), value: r.text, ...(r.conf != null ? { conf: r.conf } : {}) }; fields.push("text"); }
    if (r.role && e.role !== r.role) { e.role = r.role; e._roleFixed = true; fields.push("role"); }
    if (r.name && e.name !== r.name) { e.name = r.name; fields.push("name"); }
    if (fields.length && tick) { e.changed = tick.t; emit(tick, { op: "update", id: e.id, fields }); }
  }
  function crop(b) {
    const out = new Uint8ClampedArray(b.w * b.h * 4);
    for (let y = 0; y < b.h; y++) out.set(cv.px.subarray(((b.y + y) * W + b.x) * 4, ((b.y + y) * W + b.x + b.w) * 4), y * b.w * 4);
    return { w: b.w, h: b.h, data: out, format: "rgba" };
  }

  // ---------------- 输出 ----------------
  function pub(e) {
    const o = {};
    for (const k of PUBLIC) if (e[k] !== undefined && e[k] !== null) o[k] = clone(e[k]);
    if (o.look && o.look.ink !== undefined) delete o.look.ink;   // 细指纹只在引擎里用，接口（lg.world/1）不变
    return o;
  }
  function world(o = {}) {
    const list = [...ents.values()].filter((e) => !o.within || (U.inter(e.box, o.within)));
    return { schema: SCHEMA, version: VERSION, seq, t: lastT, screen: { w: W, h: H }, entities: list.map(pub), sounds: ear.sources(), cursor: cursorId || null, stats: statsOut() };
  }
  function statsOut() { return { frames: stats.frames, idle: stats.idle, incremental: stats.incremental, full: stats.full, avgMs: stats.frames ? Math.round((stats.ms / stats.frames) * 100) / 100 : 0, lastMs: Math.round(stats.lastMs * 100) / 100, maxMs: Math.round(stats.maxMs * 100) / 100, entities: ents.size, analyzedPx: stats.analyzedPx, fidelity: stats.fidelity, pending: queue.length + running }; }
  function get(id) { const e = ents.get(id); return e ? pub(e) : null; }
  function atPoint(x, y) {
    let best = null;
    for (const e of ents.values()) {
      if (e.kind === "cursor" || e.id === 1) continue;
      const b = e.box;
      if (x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h && (!best || e.z > best.z || (e.z === best.z && U.area(b) < U.area(best.box)))) best = e;
    }
    return best;
  }
  function query(q = {}) {
    const rx = q.text instanceof RegExp ? q.text : q.text != null ? new RegExp(String(q.text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") : null;
    const within = typeof q.within === "number" ? (ents.get(q.within) || {}).box : q.within;
    let out = [...ents.values()].filter((e) =>
      e.id !== 1 && (!q.kind || [].concat(q.kind).includes(e.kind)) && (!q.role || [].concat(q.role).includes(e.role)) &&
      (!rx || rx.test((e.text && e.text.value) || "") || rx.test(e.name || "")) && (!within || U.contains(within, e.box, 1)) &&
      (q.moving == null || !!(e.motion && e.motion.moving) === q.moving) && (q.animating == null || !!(e.anim && e.anim.active) === q.animating) && (!q.app || (e.ext && e.ext.app === q.app)));
    if (q.near) { const d = (e) => Math.hypot(e.box.x + e.box.w / 2 - q.near.x, e.box.y + e.box.h / 2 - q.near.y); out = out.filter((e) => q.near.r == null || d(e) <= q.near.r).sort((a, b) => d(a) - d(b)); }
    return out.slice(0, q.limit || 1e9).map(pub);
  }
  // 给语言模型看的一屏：按层级缩进，一行一个
  function describe(o = {}) {
    const max = o.max || 400, lines = [], kids = new Map();
    for (const e of ents.values()) { if (e.id === 1) continue; let a = kids.get(e.parent); if (!a) kids.set(e.parent, (a = [])); a.push(e); }
    const walk = (id, d) => {
      for (const e of (kids.get(id) || []).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
        if (lines.length >= max) return;
        if (o.within && !U.inter(e.box, o.within)) continue;
        const b = e.box, st = [], s = e.style || {};
        if (e.state) for (const [k, v] of Object.entries(e.state)) if (v === true) st.push(k); else if (k === "shape") st.push("光标" + v);
        if (e.motion && e.motion.moving) st.push("在动");
        if (e.anim && e.anim.active) st.push(e.anim.kind);
        const label = (e.text && e.text.value) || e.name;
        lines.push("  ".repeat(d) + "#" + e.id + " " + e.kind + (e.role && e.role !== e.kind ? "/" + e.role : "") + (label ? " 「" + String(label).slice(0, 40) + "」" : "") + " @" + b.x + "," + b.y + " " + b.w + "×" + b.h +
          (s.fill && e.kind !== "text" ? " " + U.hex(s.fill) : "") + (s.ink ? " 字" + U.hex(s.ink) : "") + (e.value != null ? " " + Math.round(e.value * 100) + "%" : "") + (st.length ? " [" + st.join(" ") + "]" : ""));
        walk(e.id, d + 1);
      }
    };
    walk(1, 0);
    return lines.join("\n");
  }
  function render(o = {}) {
    const k = o.scale ? Math.max(1, Math.round(1 / o.scale)) : 1, R = o.box || { x: 0, y: 0, w: W, h: H };
    const r = Rd.raster([...ents.values()].filter((e) => U.inter(e.box, R)), R, k, root.style.fill);
    const out = new Uint8ClampedArray(r.bw * r.bh * 4);
    for (let i = 0; i < r.bw * r.bh; i++) { out[i * 4] = r.m[i * 3]; out[i * 4 + 1] = r.m[i * 3 + 1]; out[i * 4 + 2] = r.m[i * 3 + 2]; out[i * 4 + 3] = 255; }
    return { w: r.bw, h: r.bh, data: out, format: "rgba" };
  }
  function fidelity(R = { x: 0, y: 0, w: W, h: H }, k = 4, noUnknown = false) {
    if (!cv) return { score: null, gaps: [] };
    const list = [...ents.values()].filter((e) => (!noUnknown || e.kind !== "unknown") && U.inter(e.box, R));
    const recon = Rd.raster(list, R, k, surfaceAt(R));
    // 字：按整块的平均色核（预测 = 底色和墨色按浓度调匀）
    const over = list.filter((e) => e.kind === "text" && e.style && e.style.ink).map((e) => {
      const st = e.style, pr = U.mix(st.fill || surfaceAt(e.box), st.ink, Math.min(1, st.density ?? 0.3)), real = meanColor(e.box);
      return { box: e.box, err: Math.min(1, U.cd(pr, real) / 120) };
    });
    const r = Rd.compare(cv.means(R, k), recon, R, over);
    return { score: r.score, gaps: r.gaps, cell: k, err: r.err, cols: recon.bw, rows: recon.bh };
  }
  // 一块区域「底下」的颜色：盖住它的最小的那个面板 / 控件的底色
  function surfaceAt(R) {
    let best = null;
    for (const e of ents.values()) {
      if ((e.kind !== "panel" && e.kind !== "control") || !e.style || !e.style.fill || !U.contains(e.box, R, 1)) continue;
      if (!best || U.area(e.box) < U.area(best.box)) best = e;
    }
    return best ? best.style.fill : root.style.fill;
  }
  function meanColor(b) {
    let r = 0, g = 0, bb = 0, n = 0;
    for (let y = b.y; y < b.y + b.h; y += 2) for (let x = b.x; x < b.x + b.w; x += 2) { const o = (y * W + x) * 4; r += cv.px[o]; g += cv.px[o + 1]; bb += cv.px[o + 2]; n++; }
    return [r / n, g / n, bb / n].map(Math.round);
  }

  // 等画面安静下来：quiet 毫秒没变化，或者等满 max
  function settle(o = {}) {
    const quiet = o.quiet ?? 150, max = o.max ?? 3000, t0 = lastT || now(), c0 = lastChange;
    return new Promise((resolve) => {
      const w = { check: (t) => { if (t - Math.max(lastChange, t0) >= quiet || t - t0 >= max) { settleWait.delete(w); clearInterval(w.iv); resolve({ changed: lastChange > c0, ms: Math.round(t - t0), quiet: t - t0 < max }); } } };
      settleWait.add(w);
      w.iv = setInterval(() => w.check(now()), Math.min(50, quiet));
      if (w.iv.unref) w.iv.unref();
    });
  }

  function on(ev, fn) { listeners[ev].add(fn); return () => listeners[ev].delete(fn); }
  function record(r) { recorder = r; if (r) r.begin({ schema: SCHEMA, version: VERSION }, () => (cv ? { w: W, h: H, px: cv.px } : null), world, get); }
  function close() { for (const w of settleWait) clearInterval(w.iv); settleWait.clear(); listeners.change.clear(); listeners.tick.clear(); if (recorder && recorder.close) recorder.close(); recorder = null; }

  return {
    schema: SCHEMA, version: VERSION,
    frame, audio, hint, act,
    world, get, at: (x, y) => { const e = atPoint(x, y); return e ? pub(e) : null; }, query, describe, render, paint: () => Rd.paint([...ents.values()].map(pub)), fidelity: (R) => { const f = fidelity(R); return { score: f.score, gaps: f.gaps, cell: f.cell, cols: f.cols, rows: f.rows, err: f.err }; },
    settle, on, record, close, stats: statsOut, keyframes,
  };
}

function clone(v) { return v && typeof v === "object" ? JSON.parse(JSON.stringify(v)) : v; }
const perf = typeof performance !== "undefined" ? () => performance.now() : () => Date.now();

module.exports = { createEngine, SCHEMA, VERSION, FLOW };
