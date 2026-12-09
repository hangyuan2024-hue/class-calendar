// 「它眼里的样子」：捞小智干活的时候，右下角一个小窗实时画出它理解的软件界面——它看懂了多少，人一眼就知道。
//   画面是从它的理解直接生成的（不是把截图缩小）：
//     · 字：在哪、写的什么、什么颜色（每段字的颜色量一次就记住）
//     · 按钮、输入框：认出来的框（圆角、胶囊、底色、边框）
//     · 图标：照着它抠出来的轮廓画；认出意思的标个点（绿 = 验证过，蓝 = 软件自己说的名字），认不出的打黄色虚线框和「?」
//     · 结构：能滚、能打字的地方，广告、弹窗
//     · 它自己：光标在哪；正要点 / 拖 / 打字的地方画红圈；要点的东西点了以后它猜会冒出什么（按记忆），先用虚线画出来
//     · 底色和几大块：另一个线程按截图分块（最慢的一步，画面大体没变就不重算）；还没算好时按记忆里这个软件的样子画
//   刚切到一个软件、还没看清：先按记忆画个大概；看得越清楚、记得越多，画得越像真的
//   实时：每看一眼、每动一下手就重新生成（最快 0.09 秒一次），在主线程上一次 1 毫秒左右；分块那一步在别的线程、电脑闲着的时候算
//   它自己看不见这个小窗：截屏时被排除（Windows 10 2004 以后），或者慧眼不看那一块（pcwin.js 的 mask）；点不到、不抢焦点
//   世界引擎（world-eye）开着的时候（pc_task 本机看着做）：直接按世界引擎这一帧的实体画——
//     几大块（panel 的底色）、按钮输入框（control）、字（认出来的写字，还在认的画灰条）、图标（认得名字的绿点，认不出的黄框）、
//     在播的流（视频）蓝紫虚线框标「在播」、弹窗、正要点的红圈；世界一变就重画（最快 0.09 秒一次）
"use strict";
const SH = require("./sight-shape");

let Worker = null;
try { ({ Worker } = require("worker_threads")); } catch (e) { Worker = null; }

function create(o = {}) {
  const drv = o.driver, log = o.log || (() => {}), now = o.now || Date.now;
  const sightOf = () => (typeof o.sight === "function" ? o.sight() : o.sight) || null;
  // 世界引擎开着（看着做的时候）就按它画；没开按慧眼（老的那条）画
  const worldOf = () => { try { const E = typeof o.world === "function" ? o.world() : o.world; return E && E.live && E.live() ? E : null; } catch (e) { return null; } };
  const on = () => !!(drv && typeof drv.mind === "function" && o.enabled !== false && (!drv.mindOn || drv.mindOn()));
  const SLOW_GAP = o.minGap || 700, FAST_GAP = o.fastGap || 90;
  let worker = null, workerBad = false, slowBusy = false, slowDirty = false, slowT = null, lastSlowAt = 0, jobId = 0;
  let fastT = null, lastFastAt = 0, lastSig = "", last = null, doingNow = null, doneT = null, lastDoingAt = 0;
  let blk = null;                                     // 分块的结果：{ app, w, h, bg, blocks }
  const styleMemo = new Map();                        // 每段字的颜色、粗细（编号 + 位置 + 字 → 量一次就记住）
  const stat = { fast: 0, sent: 0, same: 0, slow: 0, slowMs: 0, copyMs: 0, maxCopyMs: 0, mainMs: 0, maxMainMs: 0, maxFastMs: 0, inline: 0, errors: 0 };
  const mainT = (t0, fast) => { const d = now() - t0; stat.mainMs += d; if (d > stat.maxMainMs) stat.maxMainMs = d; if (fast && d > stat.maxFastMs) stat.maxFastMs = d; };
  let logicMemo = { app: "", at: 0, lines: [] }, lookN = 0;

  function getWorker() {
    if (worker || workerBad || !Worker) return worker;
    try {
      // 打进安装包以后代码在 app.asar 里：计算线程的脚本（和它要用的三个文件）另外解出来放在 app.asar.unpacked（grid/package.json 的 asarUnpack）
      const f = require("path").join(__dirname, "mind-worker.js"), fu = f.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
      worker = new Worker(fu !== f && require("fs").existsSync(fu) ? fu : f);
      worker.unref();
      worker.on("error", (e) => { log("它眼里的样子：分块的线程出错，不再分块（别的照画）：" + e.message); workerBad = true; worker = null; slowBusy = false; });
    } catch (e) { workerBad = true; worker = null; log("它眼里的样子：开不了分块的线程，不分块（别的照画）：" + e.message); }
    return worker;
  }

  // ---------- 什么时候画 ----------
  // 看过一眼：马上按理解重新生成一张（合并 0.09 秒内的几次）；分块等电脑闲着再算
  function dirty() {
    if (!on()) return;
    fastSoon();
    if (worldOf()) return;   // 按世界引擎画：几大块直接用它的 panel，不用另外分块
    slowDirty = true;
    if (o.busy && o.busy() && now() - lastSlowAt < 2000) return;   // 工具正做着：分块先不算（最多 2 秒算一次，小窗不停住）
    slowSoon();
  }
  function fastSoon(ms) {
    if (fastT) return;
    const wait = ms != null ? ms : Math.max(0, FAST_GAP - (now() - lastFastAt));
    fastT = setTimeout(() => { fastT = null; fast(); }, wait); if (fastT.unref) fastT.unref();
  }
  function slowSoon() {
    if (slowT || slowBusy) return;
    const wait = Math.max(30, SLOW_GAP - (now() - lastSlowAt));
    slowT = setTimeout(() => { slowT = null; slow(); }, wait); if (slowT.unref) slowT.unref();
  }
  // 一个工具做完了：电脑闲着（大模型在想下一步），没分块的现在分
  function settle() { if (!on()) return; if (slowDirty && !slowBusy && !slowT) { slowT = setTimeout(() => { slowT = null; slow(); }, 20); if (slowT.unref) slowT.unref(); } fastSoon(); }
  // 正要做什么（点哪、按什么、打什么）：马上重画（红圈、猜会冒出什么）
  function doing(it) {
    if (!on()) return;
    if (doneT) { clearTimeout(doneT); doneT = null; }
    if (!it) doingNow = null;
    else {
      lastDoingAt = now();
      const E = worldOf(), S = sightOf();
      let xw = S && S.world && S.world.win ? S.world.win() : null, F = S && S.frame ? S.frame() : null;
      // 按世界引擎画的时候：位置按世界引擎的屏幕大小、锁定窗口的框算（猜会冒出什么要慧眼的记忆，这时不画）
      if (E) { const v = E.view(), sc = (E.screen && E.screen()) || v.screen || { w: 1920, h: 1080 }; F = { w: sc.w, h: sc.h }; xw = v.win && v.win.box ? v.win.box : { x: 0, y: 0, w: sc.w, h: sc.h }; }
      let d = { kind: it.kind, label: String(it.label || it.text || (it.kind === "keys" ? "按 " + (it.combo || "") : it.kind === "type" ? "打字" : it.kind === "drag" ? "拖动" : it.kind === "scroll" ? "滚动" : "")).slice(0, 30) };
      if (F && xw && it.x != null && it.y != null) {
        d = { ...d, x: Math.round(it.x * F.w - xw.x), y: Math.round(it.y * F.h - xw.y), w: it.box ? Math.round(it.box.w * F.w) : 24, h: it.box ? Math.round(it.box.h * F.h) : 24 };
        // 按记忆，点了它以后会冒出什么：先用虚线画出来（点完就知道猜得对不对）；点的是那一点上最小的那个东西
        if (it.kind === "click" && !E) { try { const px = it.x * F.w, py = it.y * F.h, el = S.world.list().filter((e) => e.box && px >= e.box.x - 2 && px <= e.box.x + e.box.w + 2 && py >= e.box.y - 2 && py <= e.box.y + e.box.h + 2).sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h)[0]; const app = S.app && S.app(); if (el && app) { const ex = S.exp.expectShows({ app, win: xw, el }); if (ex.length) d.expect = ex; } } catch (e) {} }
      } else if (it.kind === "type" && it.box && F && xw) d = { ...d, x: Math.round((it.box.x + it.box.w / 2) * F.w - xw.x), y: Math.round((it.box.y + it.box.h / 2) * F.h - xw.y), w: Math.round(it.box.w * F.w), h: Math.round(it.box.h * F.h) };
      doingNow = d;
    }
    fastSoon(0);
  }
  // 这一下做完了：过一会儿把红圈收掉（接着又要做下一下就不收）
  function doneSoon() { if (doneT) clearTimeout(doneT); doneT = setTimeout(() => { doneT = null; if (doingNow) { doingNow = null; fastSoon(0); } }, 900); if (doneT.unref) doneT.unref(); }

  // ---------- 按理解生成一张（主线程，1 毫秒左右）----------
  const r1 = (v) => Math.round(v * 10) / 10;
  function logicLines(S, app) {
    if (!app) return [];
    if (logicMemo.app === app && now() - logicMemo.at < 5000) return logicMemo.lines;
    let lines = [];
    try { lines = (S.exp.logic(app) || []).map((l) => l.say).filter(Boolean).slice(0, 4); } catch (e) {}
    logicMemo = { app, at: now(), lines };
    return lines;
  }
  // 看懂了多少（0～100）：图标认出了几成、字、结构（能滚 / 能打字）、记得的软件逻辑，各占一份
  function scoreOf(c, regions, logicN) {
    const ic = c.icons ? c.named / c.icons : 1;
    return Math.round(100 * (0.4 * ic + 0.2 * Math.min(1, (c.texts || 0) / 8) + 0.2 * Math.min(1, (regions || 0) / 2) + 0.2 * Math.min(1, logicN / 4)));
  }
  function lookOf(S, app) { try { return app ? S.exp.lookOf(app) : null; } catch (e) { return null; } }
  // ---------- 按世界引擎这一帧画（看着做的时候）----------
  const PAN_MIN = 2400;   // 太小的 panel 不当「一大块」画
  function buildWorld(E) {
    const v = E.view(), fi = E.image ? E.image() : null, F = fi ? fi.img : null;
    const sc = v.screen || (F ? { w: F.w, h: F.h } : { w: 1920, h: 1080 });
    const win = v.win || null, wb = win && win.box ? win.box : { x: 0, y: 0, w: sc.w, h: sc.h };
    const X0 = Math.max(0, Math.round(wb.x)), Y0 = Math.max(0, Math.round(wb.y)), W0 = Math.max(1, Math.round(Math.min(wb.w, sc.w - X0))), H0 = Math.max(1, Math.round(Math.min(wb.h, sc.h - Y0)));
    const inWin = (b) => { const cx = b.x + b.w / 2, cy = b.y + b.h / 2; return cx >= X0 && cy >= Y0 && cx <= X0 + W0 && cy <= Y0 + H0; };
    const sh = (b) => ({ x: r1(b.x - X0), y: r1(b.y - Y0), w: r1(b.w), h: r1(b.h) });
    const blocks = [], boxes = [], texts = [], glyphs = [], marks = [];
    let nText = 0, okText = 0, icons = 0, named = 0, streams = 0, newStyles = 0, n = 0;
    const ents = (v.entities || []).filter((e) => e.box && e.kind !== "window" && e.kind !== "screen" && e.kind !== "cursor" && inWin(e.box));
    // 大块先画（大的在下面）
    for (const e of ents.filter((x) => x.kind === "panel" && x.box.w * x.box.h >= PAN_MIN).sort((a, b) => b.box.w * b.box.h - a.box.w * a.box.h)) if (e.style && e.style.fill) blocks.push({ ...sh(e.box), c: e.style.fill });
    for (const e of ents) {
      n++;
      if (e.flow && e.flow.kind === "stream") { streams++; marks.push({ t: "video", ...sh(e.box) }); continue; }   // 在播的流：里面是内容，不画
      if (e.kind === "text") {
        nText++;
        const s0 = e.text && e.text.value != null ? String(e.text.value) : "";
        if (!s0) { boxes.push({ ...sh(e.box), r: 2, fill: [214, 218, 224] }); continue; }   // 还在认：灰条
        okText++;
        const k = e.id + "|" + Math.round(e.box.x) + "," + Math.round(e.box.y) + "|" + s0;
        let st = styleMemo.get(k);
        if (st === undefined && F && newStyles < 60) { newStyles++; try { st = SH.textStyle(F, e.box) || null; } catch (x) { st = null; } if (styleMemo.size > 2000) styleMemo.clear(); styleMemo.set(k, st); }
        texts.push({ ...sh(e.box), s: s0.slice(0, 40), c: st ? st.color : [70, 70, 70], b: st && st.bold ? 1 : 0 });
        continue;
      }
      if (e.kind === "control") {
        const f = e.style && e.style.fill, isIn = e.role === "input";
        boxes.push({ ...sh(e.box), r: r1(Math.min((e.style && e.style.radius) || 4, Math.min(e.box.w, e.box.h) / 2)), fill: f || null, stroke: isIn || !f ? [190, 196, 204] : null });
        if (isIn) marks.push({ t: "type", ...sh(e.box) });
        continue;
      }
      if (e.kind === "icon") { icons++; const nm = !!e.name; if (nm) named++; glyphs.push({ ...sh(e.box), named: nm ? 1 : 0, label: nm ? String(e.name).slice(0, 12) : "", src: "learned" }); continue; }
      if (e.kind === "image") { boxes.push({ ...sh(e.box), r: 4, fill: (e.style && e.style.fill) || [176, 186, 198], stroke: null }); continue; }
    }
    if (v.overlay) marks.push({ t: "overlay", ...sh(v.overlay) });
    // 锁定窗口外面在播的（比如右边另开的教程视频）：画不进这个小窗，下面一句话说出来
    const away = (v.entities || []).filter((e) => e.box && e.flow && e.flow.kind === "stream" && !inWin(e.box)).length;
    let cursor = null; try { const c = o.cursor ? o.cursor() : null; if (c && c.x != null) { const cx = c.x * sc.w - X0, cy = c.y * sc.h - Y0; if (cx >= 0 && cy >= 0 && cx <= W0 && cy <= H0) cursor = { x: Math.round(cx), y: Math.round(cy) }; } } catch (e) {}
    const S = sightOf(), app = win && win.ext && win.ext.app ? String(win.ext.app) : "", logic = S && app ? logicLines(S, app) : [];
    const textOk = nText ? okText / nText : 1;
    return { app, title: win ? String(win.name || "").slice(0, 16) : "", state: "世界引擎", w: W0, h: H0, aspect: W0 / H0, bg: (blocks[0] && blocks[0].c) || [246, 247, 249], blocks, boxes, texts, glyphs, marks, cursor, doing: doingNow,
      score: Math.round(100 * (0.6 * textOk + 0.2 * Math.min(1, n / 40) + 0.2 * (icons ? named / icons : 1))), logic, counts: { texts: okText, icons, named, streams },
      say: sayNow && now() < sayUntil ? sayNow : null,
      memory: `世界引擎：${n} 个东西 · ${okText} 段字` + (nText > okText ? `（还有 ${nText - okText} 段在认）` : "") + (streams ? ` · ${streams} 个在播` : "") + (away ? ` · 别的窗口里 ${away} 个在播` : "") };
  }
  function build() {
    const E = worldOf(); if (E) return buildWorld(E);
    const S = sightOf(); if (!S || !S.frame) return null;
    const F = S.frame(), app = S.app ? S.app() : null;
    if (!F) {   // 还没看过屏幕：按记忆画个大概
      const L = lookOf(S, app); if (!L) return null;
      const W = 1000, H = Math.round(1000 / (L.aspect || 1.6));
      return { app: app || "", w: W, h: H, aspect: W / H, bg: L.bg, blocks: (L.blocks || []).map((b) => ({ x: Math.round(b.x * W), y: Math.round(b.y * H), w: Math.round(b.w * W), h: Math.round(b.h * H), c: b.c, mem: 1 })), boxes: [], texts: [], glyphs: [], marks: [], score: 5, memory: "按记忆先画个大概，看清了再补", logic: logicLines(S, app), doing: doingNow };
    }
    const xw = S.world.win() || { x: 0, y: 0, w: F.w, h: F.h };
    const X0 = Math.max(0, Math.round(xw.x)), Y0 = Math.max(0, Math.round(xw.y)), W0 = Math.max(1, Math.round(Math.min(xw.w, F.w - X0))), H0 = Math.max(1, Math.round(Math.min(xw.h, F.h - Y0)));
    const texts = [], boxes = [], glyphs = [];
    let newStyles = 0, icons = 0, named = 0;
    for (const e of S.world.list(xw)) {
      if (!e.box) continue;
      const bx = r1(e.box.x - X0), by = r1(e.box.y - Y0);
      if (e.kind === "text") {
        const s = String(e.text || e.label || ""); if (!s) continue;
        const k = e.id + "|" + Math.round(e.box.x) + "," + Math.round(e.box.y) + "|" + s;
        let st = styleMemo.get(k);
        if (st === undefined && newStyles < 60) { newStyles++; try { st = SH.textStyle(F, e.box) || null; } catch (x) { st = null; } if (styleMemo.size > 2000) styleMemo.clear(); styleMemo.set(k, st); }
        texts.push({ x: bx, y: by, w: r1(e.box.w), h: r1(e.box.h), s: s.slice(0, 40), c: st ? st.color : [70, 70, 70], b: st && st.bold ? 1 : 0 });
        continue;
      }
      const sh = e.shape;
      if (sh && sh.ct && (sh.ct.fill || sh.ct.border)) {
        const ct = sh.ct, g = ct.grow || 0, w = e.box.w + g * 2, h = e.box.h + g * 2, mn = Math.min(w, h);
        boxes.push({ x: r1(bx - g), y: r1(by - g), w: r1(w), h: r1(h), r: r1(ct.shape === "circle" || ct.shape === "pill" ? mn / 2 : ct.shape === "round" ? Math.min(ct.r || 4, mn / 2) : 0), fill: ct.fill || null, stroke: ct.border ? ct.border.c : null });
      } else if (e.kind === "input") boxes.push({ x: bx, y: by, w: r1(e.box.w), h: r1(e.box.h), r: 3, fill: null, stroke: [190, 196, 204] });
      if (sh && sh.gbox && sh.path) {
        const j = e.icon || null, nm = !!(j && j.sure);
        icons++; if (nm) named++;
        glyphs.push({ x: r1(sh.gbox.x - X0), y: r1(sh.gbox.y - Y0), w: r1(sh.gbox.w), h: r1(sh.gbox.h), d: sh.path, c: sh.fg || [90, 90, 90], named: nm ? 1 : 0, label: nm ? j.cn || "" : "", src: j ? j.src || "" : "" });
      }
    }
    // 底色和几大块：分好的用分好的；还没分好、窗口大小变了：按记忆里这个软件的样子
    let bg = null, blocks = [];
    if (blk && blk.app === app && Math.abs(blk.w - W0) <= 2 && Math.abs(blk.h - H0) <= 2) { bg = blk.bg; blocks = blk.blocks; }
    else { const L = lookOf(S, app); if (L) { bg = L.bg; blocks = (L.blocks || []).map((b) => ({ x: Math.round(b.x * W0), y: Math.round(b.y * H0), w: Math.round(b.w * W0), h: Math.round(b.h * H0), c: b.c, mem: 1 })); } }
    const shift = (r) => ({ x: r1(r.x - X0), y: r1(r.y - Y0), w: r1(r.w), h: r1(r.h) });
    const marks = [];
    for (const R of S.structCached ? S.structCached() : []) if (R && R.rect && (R.role === "scroll" || R.role === "type")) marks.push({ t: R.role, ...shift(R.rect) });
    for (const a of S.adsCached ? S.adsCached() : []) if (a && a.rect) marks.push({ t: "ad", ...shift(a.rect) });
    try { const ov = S.overlay(); if (ov && ov.panel) marks.push({ t: "overlay", ...shift(ov.panel) }); } catch (e) {}
    let cursor = null; try { const c = o.cursor ? o.cursor() : null; if (c && c.x != null) { const cx = c.x * F.w - X0, cy = c.y * F.h - Y0; if (cx >= 0 && cy >= 0 && cx <= W0 && cy <= H0) cursor = { x: Math.round(cx), y: Math.round(cy) }; } } catch (e) {}
    const regs = marks.filter((m) => m.t === "scroll" || m.t === "type").length, logic = logicLines(S, app);
    const counts = { texts: texts.length, icons, named };
    return { app: app || "", title: S.world.title ? String(S.world.title()).slice(0, 16) : "", w: W0, h: H0, aspect: W0 / H0, bg, blocks, boxes, texts, glyphs, marks, cursor, doing: doingNow,
      score: scoreOf(counts, regs, logic.length), logic, counts, say: sayNow && now() < sayUntil ? sayNow : null, memory: `看懂：${texts.length} 段字 · 图标认得 ${named}/${icons}` + (regs ? ` · ${regs} 块能滚 / 打字` : "") };
  }
  function sigOf(m) { let h = 0; const t = JSON.stringify(m); for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return t.length + ":" + h; }
  function fast() {
    if (!on()) return;
    const t0 = now();
    try {
      lastFastAt = now(); stat.fast++;
      const m = build(); if (!m) return;
      const sg = sigOf(m); if (sg === lastSig) { stat.same++; return; }   // 和上一张一模一样：不送
      lastSig = sg; last = m; send(m);
    } catch (e) { stat.errors++; } finally { mainT(t0, true); }
  }
  function send(m) { try { drv.mind(m); stat.sent++; } catch (e) { stat.errors++; } }

  // ---------- 分块（另一个线程）：底色、几大块的位置和颜色 ----------
  const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
  function slow() {
    if (!on() || slowBusy || !slowDirty) return;
    const S = sightOf(); if (!S || !S.frame || !S.frame()) return;
    const t0 = now(), F = S.frame(), xw = S.world.win() || { x: 0, y: 0, w: F.w, h: F.h }, app = S.app ? S.app() : null;
    slowDirty = false;
    const X0 = Math.max(0, Math.round(xw.x)), Y0 = Math.max(0, Math.round(xw.y)), W0 = Math.max(1, Math.round(Math.min(xw.w, F.w - X0))), H0 = Math.max(1, Math.round(Math.min(xw.h, F.h - Y0)));
    const w = getWorker();
    if (!w) { stat.inline++; mainT(t0); return; }   // 没有线程：不分块（底色按记忆画），别的照画
    const data = new Uint8Array(W0 * H0 * 4);
    for (let y = 0; y < H0; y++) { const s0 = ((Y0 + y) * F.w + X0) * 4; data.set(F.data.subarray(s0, s0 + W0 * 4), y * W0 * 4); }
    const cms = now() - t0; stat.copyMs += cms; stat.maxCopyMs = Math.max(stat.maxCopyMs, cms);
    const job = { id: ++jobId, w: W0, h: H0, data };
    slowBusy = true; stat.slow++;
    const t1 = now();
    const onMsg = (r) => {
      if (r.id !== job.id) return; w.off("message", onMsg);
      const tm = now();
      try {
        slowBusy = false; lastSlowAt = now(); stat.slowMs += now() - t1;
        if (!r.ok) { stat.errors++; return; }
        blk = { app, w: W0, h: H0, bg: r.out.bg, blocks: r.out.blocks };
        // 记下这个软件的样子（底色、几大块、主色）：下次刚切过来就能先画个大概
        if (app && r.out.bg && (++lookN % 5 === 1)) {
          try { const acc = r.out.blocks.map((b) => b.c).filter(Boolean).sort((p, q) => sat(q) - sat(p))[0]; S.exp.lookNote(app, { bg: r.out.bg, accent: acc && sat(acc) > 0.35 ? acc : null, aspect: W0 / H0, blocks: r.out.blocks.map((b) => ({ x: b.x / W0, y: b.y / H0, w: b.w / W0, h: b.h / H0, c: b.c })) }); } catch (e) {}
        }
        fastSoon(0);
        if (slowDirty) slowSoon();
      } finally { mainT(tm); }
    };
    w.on("message", onMsg);
    try { w.postMessage(job, [data.buffer]); } catch (e) { w.off("message", onMsg); slowBusy = false; stat.errors++; }
    mainT(t0);
  }

  // 一句话（「我明白了：……」）在小窗下面挂 10 秒
  let sayNow = null, sayUntil = 0;
  function say(t) { if (!on()) return; sayNow = String(t || "").slice(0, 80); sayUntil = now() + 10000; if (fastT) { clearTimeout(fastT); fastT = null; } fast(); const tt = setTimeout(() => fastSoon(0), 10050); if (tt.unref) tt.unref(); }
  function hide() { doingNow = null; lastSig = ""; if (on()) send(null); }
  function stop() { for (const t of [slowT, fastT, doneT]) if (t) clearTimeout(t); slowT = fastT = doneT = null; if (worker) { try { worker.terminate(); } catch (e) {} worker = null; } slowBusy = false; }
  return { dirty, settle, doing, doneSoon, say, hide, stop, on, stats: () => ({ ...stat, jobs: stat.slow, busy: slowBusy }), last: () => last };
}

module.exports = { create };
