// 「它眼里的样子」：捞小智干活的时候，右下角一个小窗实时画出它理解的软件界面——它看懂了多少，人一眼就知道。
//   看懂得越多，画得越像真的：
//     · 刚切到一个软件、还没细看：按记忆画（这个软件的底色、几大块在哪、什么颜色：exp.look）
//     · 看过了：每一块的底色、按钮的框、字（颜色、粗细）、认出来的图标（照着轮廓画），认不出的图标打虚线框和「?」
//     · 结构：能滚、能打字的地方，广告、弹窗；下面一两行写它知道的软件逻辑（「点「≡」以后出现「设置」」）
//     · 它正要点、要按的地方画一个红圈
//   不拖慢干活（这是硬要求）：
//     · 画什么在另一个线程里算（mind-worker.js）：主线程只拷一份窗口那块的像素（1200×750 约 2 毫秒）
//     · 只在看过屏幕以后才更新，最快 0.7 秒一次；上一次还没算完就不排新的；画面没变不重算
//     · 送去显示是一小段 JSON（十几 KB），小窗是 Electron 的另一个进程在画
//   它自己看不见这个小窗：截屏时被排除（Windows 10 2004 以后），或者慧眼不看那一块（pcwin.js 的 mask）；点不到、不抢焦点
//   顺手把这个软件的样子记进经验本（底色、几大块、主色），下次一切过来就先画得出个大概
"use strict";
let Worker = null;
try { ({ Worker } = require("worker_threads")); } catch (e) { Worker = null; }

function create(o = {}) {
  const drv = o.driver, log = o.log || (() => {}), now = o.now || Date.now;
  const sightOf = () => (typeof o.sight === "function" ? o.sight() : o.sight) || null;
  const on = () => !!(drv && typeof drv.mind === "function" && o.enabled !== false && (!drv.mindOn || drv.mindOn()));
  const MIN_GAP = o.minGap || 700;
  let worker = null, workerBad = false, busy = false, jobId = 0, lastAt = 0, lastScene = null, last = null, doingNow = null, timer = null, dirtyFlag = false;
  const stat = { jobs: 0, sent: 0, skipped: 0, ms: 0, maxCopyMs: 0, copyMs: 0, inline: 0, errors: 0, mainMs: 0, maxMainMs: 0 };   // mainMs：在主线程上花的（拷像素、整理、送出去）
  const mainT = (t0) => { const d = now() - t0; stat.mainMs += d; if (d > stat.maxMainMs) stat.maxMainMs = d; };
  let logicMemo = { app: "", at: 0, lines: [] }, lookN = 0;

  function getWorker() {
    if (worker || workerBad || !Worker) return worker;
    try {
      // 打进安装包以后代码在 app.asar 里：计算线程的脚本（和它要用的三个文件）另外解出来放在 app.asar.unpacked（grid/package.json 的 asarUnpack）
      const f = require("path").join(__dirname, "mind-worker.js"), fu = f.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
      worker = new Worker(fu !== f && require("fs").existsSync(fu) ? fu : f);
      worker.unref();
      worker.on("error", (e) => { log("它眼里的样子：计算线程出错，关掉不画了：" + e.message); workerBad = true; worker = null; busy = false; });
    } catch (e) { workerBad = true; worker = null; log("它眼里的样子：开不了计算线程，不画了：" + e.message); }
    return worker;
  }

  // 看过屏幕了：排一次更新。最好的时候是一个工具做完、大模型在想下一步那几秒（电脑闲着）——
  //   工具正做着（o.busy()）就先不算，等它做完（settle）；一个工具做得久（自己学、翻着找），最多 2 秒也更新一次，小窗不至于停住
  function dirty() {
    if (!on()) return;
    dirtyFlag = true;
    if (o.busy && o.busy() && now() - lastAt < 2000) return;
    if (timer) return;
    // 正在连着动手（刚点过、刚按过）：放慢到 1.5 秒一次，把电脑让给干活；停下来看的时候 0.7 秒一次
    const gap = now() - lastDoingAt < 1500 ? Math.max(MIN_GAP, 1500) : MIN_GAP;
    const wait = Math.max(30, gap - (now() - lastAt));
    timer = setTimeout(() => { timer = null; kick(); }, wait);
    if (timer.unref) timer.unref();
  }
  // 正要做什么（点哪、按什么）：只改红圈和下面那行字，不重算
  let lastDoingAt = 0;
  function doing(it) {
    if (!on()) return;
    if (it) lastDoingAt = now();
    const S = sightOf(), xw = S && S.world && S.world.win ? S.world.win() : null, F = S && S.frame ? S.frame() : null;
    if (doneT) { clearTimeout(doneT); doneT = null; }
    if (!it) { doingNow = null; }
    else {
      let d = { label: String(it.label || it.text || (it.kind === "keys" ? "按 " + (it.combo || "") : it.kind === "type" ? "打字" : it.kind === "drag" ? "拖动" : it.kind === "scroll" ? "滚动" : "")).slice(0, 30) };
      if (F && xw && it.x != null && it.y != null) d = { ...d, x: Math.round(it.x * F.w - xw.x), y: Math.round(it.y * F.h - xw.y), w: it.box ? Math.round(it.box.w * F.w) : 24, h: it.box ? Math.round(it.box.h * F.h) : 24 };
      doingNow = d;
    }
    if (last) send({ ...last, doing: doingNow });
  }
  // 这一下做完了：过一会儿把红圈收掉（接着又要做下一下就不收）
  let doneT = null;
  function doneSoon() { if (doneT) clearTimeout(doneT); doneT = setTimeout(() => { doneT = null; if (doingNow) doing(null); }, 900); if (doneT.unref) doneT.unref(); }
  function send(m) { try { drv.mind(m); stat.sent++; } catch (e) { stat.errors++; } }

  function els4(S, xw) {
    const out = [];
    for (const e of S.world.list(xw)) {
      if (!e.box) continue;
      const box = { x: e.box.x - xw.x, y: e.box.y - xw.y, w: e.box.w, h: e.box.h };
      const x = { id: e.id, kind: e.kind, box, text: e.text || "", label: e.label || "", tip: e.tip || "", inAd: e.inAd || 0 };
      if (e.shape) { const sh = e.shape; x.shape = { ct: sh.ct || null, path: sh.path || null, fg: sh.fg || null, gbox: sh.gbox ? { x: sh.gbox.x - xw.x, y: sh.gbox.y - xw.y, w: sh.gbox.w, h: sh.gbox.h } : null }; }
      if (e.icon) { const j = e.icon; x.icon = { sure: !!j.sure, cn: j.cn || "", src: j.src || "", p: j.p || 0, cands: (j.cands || []).slice(0, 1) }; }
      out.push(x);
      if (out.length >= 220) break;
    }
    return out;
  }
  const shiftR = (r, xw) => (r ? { ...r, x: r.x - xw.x, y: r.y - xw.y } : r);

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
    const icons = c.icons || 0, named = c.named || 0;
    const ic = icons ? named / icons : 1;
    return Math.round(100 * (0.4 * ic + 0.2 * Math.min(1, (c.texts || 0) / 8) + 0.2 * Math.min(1, (regions || 0) / 2) + 0.2 * Math.min(1, logicN / 4)));
  }
  function stateOf(S) { try { const t = S.world.title ? S.world.title() : ""; return t ? "" : ""; } catch (e) { return ""; } }

  // 按记忆先画个大概（刚切过来、还没看清，或者计算线程用不了）
  function fromMemory(S, app, xw) {
    let L = null; try { L = app ? S.exp.lookOf(app) : null; } catch (e) {}
    if (!L) return null;
    const W = xw ? xw.w : 1000, H = xw ? xw.h : Math.round(1000 / (L.aspect || 1.6));
    return { app, w: W, h: H, aspect: W / H, bg: L.bg, blocks: (L.blocks || []).map((b) => ({ x: Math.round(b.x * W), y: Math.round(b.y * H), w: Math.round(b.w * W), h: Math.round(b.h * H), c: b.c, mem: 1 })), boxes: [], texts: [], glyphs: [], marks: [], score: 5, memory: "按记忆先画个大概，看清了再补", logic: logicLines(S, app) };
  }

  function kick() { const t0 = now(); try { kick0(); } finally { mainT(t0); } }
  function kick0() {
    if (!on() || busy || !dirtyFlag) return;
    const S = sightOf(); if (!S || !S.frame || !S.frame()) return;
    const F = S.frame(), xw = S.world.win() || { x: 0, y: 0, w: F.w, h: F.h }, app = S.app ? S.app() : null, sc = S.scene ? S.scene() : null;
    dirtyFlag = false;
    // 画面没变（同一屏、同一个版本）：不重算，只看红圈变没变
    if (sc != null && sc === lastScene && last) { stat.skipped++; return; }
    const W0 = Math.max(1, Math.round(Math.min(xw.w, F.w - xw.x))), H0 = Math.max(1, Math.round(Math.min(xw.h, F.h - xw.y))), X0 = Math.max(0, Math.round(xw.x)), Y0 = Math.max(0, Math.round(xw.y));
    if (!last) { const mem = fromMemory(S, app, xw); if (mem) { last = mem; send({ ...mem, doing: doingNow }); } }
    const w = getWorker();
    // 拷窗口那一块（一行一行拷，给计算线程）
    const t0 = now(), data = new Uint8Array(W0 * H0 * 4);
    for (let y = 0; y < H0; y++) { const s0 = ((Y0 + y) * F.w + X0) * 4; data.set(F.data.subarray(s0, s0 + W0 * 4), y * W0 * 4); }
    const cms = now() - t0; stat.copyMs += cms; stat.maxCopyMs = Math.max(stat.maxCopyMs, cms);
    const job = { id: ++jobId, w: W0, h: H0, data, els: els4(S, { x: X0, y: Y0, w: W0, h: H0 }),
      regions: (S.structCached ? S.structCached() : []).filter((R) => R && R.rect).map((R) => ({ role: R.role, id: R.id || "", conf: R.conf || 0, rect: shiftR(R.rect, { x: X0, y: Y0 }) })),
      ads: (S.adsCached ? S.adsCached() : []).map((a) => ({ why: a.why, rect: shiftR(a.rect, { x: X0, y: Y0 }), close: a.close ? { id: a.close.id } : null })),
      overlay: (() => { try { const ov = S.overlay(); return ov && ov.panel ? { panel: shiftR(ov.panel, { x: X0, y: Y0 }), say: ov.say || "" } : null; } catch (e) { return null; } })() };
    const done = (r) => { const tm = now(); try { done0(r); } finally { mainT(tm); } };
    const done0 = (r) => {
      busy = false; lastAt = now(); stat.ms += now() - t1;
      if (!r || !r.ok) { stat.errors++; return; }
      const out = r.out, regs = job.regions.filter((R) => R.role === "scroll" || R.role === "type").length, logic = logicLines(S, app);
      const c = out.counts || {}, sum = `看懂：${c.texts || 0} 段字 · 图标认得 ${c.named || 0}/${c.icons || 0}` + (regs ? ` · ${regs} 块能滚 / 打字` : "");
      last = { app: app || "", title: S.world.title ? String(S.world.title()).slice(0, 16) : "", memory: sum, state: stateOf(S), w: W0, h: H0, aspect: W0 / H0, bg: out.bg, blocks: out.blocks, boxes: out.boxes, texts: out.texts, glyphs: out.glyphs, marks: out.marks, score: scoreOf(out.counts, regs, logic.length), logic, counts: out.counts };
      lastScene = sc;
      send({ ...last, doing: doingNow });
      // 记下这个软件的样子（底色、几大块、主色）：下次刚切过来就能先画个大概
      if (app && out.bg && (++lookN % 5 === 1)) { try { const acc = out.boxes.filter((b) => b.fill).map((b) => b.fill).sort((p, q) => sat(q) - sat(p))[0]; S.exp.lookNote(app, { bg: out.bg, accent: acc && sat(acc) > 0.35 ? acc : null, aspect: W0 / H0, blocks: out.blocks.map((b) => ({ x: b.x / W0, y: b.y / H0, w: b.w / W0, h: b.h / H0, c: b.c })) }); } catch (e) {} }
      if (dirtyFlag) dirty();
    };
    busy = true; stat.jobs++;
    const t1 = now();
    if (w) {
      const onMsg = (r) => { if (r.id !== job.id) return; w.off("message", onMsg); done(r); };
      w.on("message", onMsg);
      try { w.postMessage(job, [data.buffer]); } catch (e) { w.off("message", onMsg); busy = false; stat.errors++; }
    } else {
      // 没有计算线程（极少见）：等空闲时在这里算，只画记忆里的大概和字，不分块（分块最慢）
      stat.inline++;
      setTimeout(() => { try { const out = { bg: null, blocks: [], boxes: [], texts: job.els.filter((e) => e.kind === "text").map((e) => ({ x: e.box.x, y: e.box.y, w: e.box.w, h: e.box.h, s: String(e.text || e.label).slice(0, 40), c: [40, 40, 40] })), glyphs: [], marks: [], counts: { texts: job.els.filter((e) => e.kind === "text").length } }; done({ ok: true, out }); } catch (e) { done(null); } }, 0);
    }
  }
  const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx ? (mx - mn) / mx : 0; };
  function hide() { doingNow = null; if (on()) send(null); }
  function stop() { if (timer) clearTimeout(timer); timer = null; if (worker) { try { worker.terminate(); } catch (e) {} worker = null; } busy = false; }
  // 一个工具做完了：有没画的就现在画
  function settle() { if (dirtyFlag && !timer && on()) { timer = setTimeout(() => { timer = null; kick(); }, 20); if (timer.unref) timer.unref(); } }
  return { dirty, settle, doing, doneSoon, hide, stop, on, stats: () => ({ ...stat, busy }), last: () => last };
}

module.exports = { create };
