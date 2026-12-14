// GCA v3 · 视频那一股（gca-video）：页面里在放的视频，任务要看懂它的时候才看。
//   操作界面那一股把视频区当「一直在动的动画」忽略掉（不触发重新规划、草图里是 IMG 色块）；任务要的是视频内容
//   （「视频里在讲什么」「放到有人出场的地方暂停」）时，规划发 {"do":"watch_video","secs":8,"ask":"…"}，这一股才开：
//     1. 找视频在哪：隔一小会儿截两次窗口，「变了、又不是字」的那一片里最大的一块（至少占窗口 4%）；
//     2. 按 1～2 帧 / 秒采样，缩到长边 512（够看懂情节，省流量）；
//     3. 两三帧一组交给云端看图（连着的几帧才看得出动作），每组带上上一组说了什么（连贯）；
//     4. 按时间合成一条时间线（相邻说法一样的并成一段），交回规划。
//   这一股送的是真的视频画面（视频内容做成草图就看不懂了），所以只在任务要看视频时开，结果里写明「这次看了视频画面」；严谨模式不开。
"use strict";
const R = require("./raster");

// 两帧窗口截图（同样大小，BGRA）→ 视频区：16 像素一格，变了的格子里去掉字和图标盖着的，连成片，取最大的一块
function detect(a, b, o = {}) {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return null;
  const T = o.tile || 16, cols = Math.ceil(b.w / T), rows = Math.ceil(b.h / T), hot = new Uint8Array(cols * rows);
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    let d = 0, n = 0;
    for (let y = ty * T; y < Math.min(b.h, ty * T + T); y += 3) for (let x = tx * T; x < Math.min(b.w, tx * T + T); x += 3) { const q = (y * b.w + x) * 4; d += Math.abs(a.data[q] - b.data[q]) + Math.abs(a.data[q + 1] - b.data[q + 1]) + Math.abs(a.data[q + 2] - b.data[q + 2]); n++; }
    if (n && d / n > (o.thresh || 12)) hot[ty * cols + tx] = 1;
  }
  // 字盖着的格子不算（滚动的歌词、跳动的时间是字，不是视频）
  for (const bx of o.textBoxes || []) for (let y = Math.floor(bx.y / T); y <= Math.floor((bx.y + bx.h) / T); y++) for (let x = Math.floor(bx.x / T); x <= Math.floor((bx.x + bx.w) / T); x++) if (x >= 0 && y >= 0 && x < cols && y < rows) hot[y * cols + x] = 0;
  // 连成片（8 邻接，视频画面里不是每一格每一帧都在变），取格子最多的一片的外框
  const seen = new Uint8Array(cols * rows); let best = null;
  for (let i = 0; i < hot.length; i++) {
    if (!hot[i] || seen[i]) continue;
    const st = [i]; seen[i] = 1; let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    while (st.length) { const c = st.pop(), cx = c % cols, cy = (c / cols) | 0; n++; x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = cx + dx, ny = cy + dy, k = ny * cols + nx; if ((dx || dy) && nx >= 0 && ny >= 0 && nx < cols && ny < rows && hot[k] && !seen[k]) { seen[k] = 1; st.push(k); } } }
    if (!best || n > best.n) best = { n, x: x0 * T, y: y0 * T, w: (x1 - x0 + 1) * T, h: (y1 - y0 + 1) * T };
  }
  if (!best || best.w * best.h < b.w * b.h * (o.minFrac || 0.04)) return null;
  return { x: best.x, y: best.y, w: Math.min(b.w - best.x, best.w), h: Math.min(b.h - best.y, best.h) };
}

// 按时间采样：frame() 给一帧（窗口那块，BGRA），fps 1～2，secs 最多 30
async function sample(frame, o = {}) {
  const fps = Math.max(0.5, Math.min(2, o.fps || 1)), secs = Math.max(1, Math.min(30, o.secs || 8)), now = o.now || Date.now, sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const out = [], t0 = now(), n = Math.round(fps * secs);
  for (let i = 0; i < n; i++) {
    if (o.stopped && o.stopped()) break;
    const want = t0 + (i * 1000) / fps, wait = want - now(); if (wait > 0) await sleep(wait);
    const im = await frame(); if (im) out.push({ t: (now() - t0) / 1000, im });
  }
  return out;
}

const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
// 两三帧一组交给云端：look(imgs, prompt) → 一句话；合成时间线
async function describe(frames, region, o) {
  const per = o.per || 3, segs = []; let prev = "", calls = 0;
  for (let i = 0; i < frames.length; i += per) {
    const g = frames.slice(i, i + per); if (!g.length) break;
    const imgs = g.map((f) => R.toDataUrl(R.fitTo(region ? R.crop(f.im, region.x, region.y, region.w, region.h) : f.im, o.edge || 512)));
    const prompt = `这是一段视频里按时间先后截的 ${g.length} 帧（${mmss(g[0].t)}～${mmss(g[g.length - 1].t)}）。${o.ask ? "要回答的是：" + o.ask + "。" : ""}${prev ? "上一段的样子：" + prev + "。" : ""}用一两句话客观描述这几帧里发生了什么（谁在做什么动作、画面里出现了什么字），只写看得到的，不猜人物身份、情绪和意图。`;
    let t = ""; try { t = String((await o.look(imgs, prompt)) || "").trim().replace(/\s+/g, " ").slice(0, 160); calls++; } catch (e) { t = ""; }
    if (!t) continue;
    const last = segs[segs.length - 1];
    if (last && last.text === t) last.t1 = g[g.length - 1].t; else segs.push({ t0: g[0].t, t1: g[g.length - 1].t, text: t });
    prev = t;
  }
  return { segs, calls };
}

// 一整次：找视频区 → 采样 → 看 → 时间线文字
async function watch(env, o = {}) {
  const t0 = (o.now || Date.now)();
  const a = await env.frame(), sl = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  await sl(o.gapMs || 300);
  const b = await env.frame();
  let region = o.region || detect(a, b, { textBoxes: o.textBoxes });
  if (!region && !o.whole) return { ok: false, why: "没找到在放的视频（窗口里没有一直在动的画面）" };
  const frames = await sample(() => env.frame(), { fps: o.fps, secs: o.secs, now: o.now, sleep: o.sleep, stopped: env.stopped });
  if (!frames.length) return { ok: false, why: "没采到视频画面" };
  const d = await describe(frames, region, { ask: o.ask, look: env.lookVideo, per: o.per, edge: o.edge });
  if (!d.segs.length) return { ok: false, why: "云端没看懂这段视频" };
  const text = d.segs.map((s) => `${mmss(s.t0)}～${mmss(s.t1)} ${s.text}`).join("\n");
  return { ok: true, region, frames: frames.length, calls: d.calls, segs: d.segs, text, ms: (o.now || Date.now)() - t0 };
}

module.exports = { detect, sample, describe, watch, mmss };
