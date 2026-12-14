// GCA v3 · 影片动作分析分支（gca-film）：给一段视频（课堂录像、体育动作、电影片段），说清楚「谁在什么时候做了什么动作」。
//   和电脑屏幕那一路同一个思路：真画面只在本机用，送出去的是重画的「骨架草图」——
//     人 = 火柴人（关节点连线）+ 没有五官的圆脑袋，名字只叫「角色A / 角色B」；背景 = 压到很粗的色块；再加上这几帧里每个人走过的轨迹。
//   流水线（每一步都可以单独换、单独测）：
//     抽帧（ffmpeg 直接吐原始像素，不落盘）→ 切镜头（颜色直方图跳变）→ 人体姿态（本机 ONNX 姿态模型，可插拔，默认 RTMO）
//     → 跨帧跟踪（IoU + 中心距离，匈牙利式贪心配对，短暂丢失能接回）→ 本机先给出看得见的动作标签（走动 / 站着 / 举手 / 蹲下 / 抬腿 / 挥手）
//     → 每个镜头挑动作最大的几帧，2～3 帧一组画成骨架草图，连同上一组的结论一起问云端看图模型 → 合成带时间码的时间线。
//   边界（写死在代码和提示里）：只描述身体动作和位置变化；不认人、不猜身份、不判断情绪 / 意图 / 是否说谎 / 是否犯罪。
//   显卡：姿态模型和「眼手」不同时占显存——宿主给 o.gpuLock 时先拿锁再跑。
"use strict";
const { spawn } = require("child_process");
const RS = require("./raster");

// ---------- 抽帧：ffmpeg → 原始 BGRA 像素（和 raster 的图一个格式），一帧一帧回调，不写临时文件 ----------
function frames(src, o = {}) {
  const fps = o.fps || 4, edge = o.edge || 640, from = o.from || 0, secs = Math.min(o.secs || 60, 600);
  const ff = o.ffmpeg || (() => { try { return require("./media").ffmpegPath(); } catch (e) { return "ffmpeg"; } })();
  return new Promise((resolve, reject) => {
    (o.probe ? o.probe(src) : require("./media").probe(src)).then((info) => {
      const k = Math.min(1, edge / Math.max(info.w, info.h)), w = Math.max(2, Math.round(info.w * k / 2) * 2), h = Math.max(2, Math.round(info.h * k / 2) * 2), size = w * h * 4;
      const p = spawn(ff, ["-hide_banner", "-loglevel", "error", "-ss", String(from), "-t", String(secs), "-i", src, "-vf", `fps=${fps},scale=${w}:${h}`, "-f", "rawvideo", "-pix_fmt", "bgra", "-"], { windowsHide: true });
      const out = []; let buf = Buffer.alloc(0), err = "";
      p.stdout.on("data", (d) => { buf = Buffer.concat([buf, d]); while (buf.length >= size) { const im = { w, h, data: Buffer.from(buf.subarray(0, size)) }; buf = buf.subarray(size); out.push({ t: from + (out.length + 0.5) / fps, im }); if (o.max && out.length >= o.max) { try { p.kill(); } catch (e) {} } } });
      p.stderr.on("data", (d) => { err += d; });
      p.on("error", (e) => reject(new Error("ffmpeg 启动不了：" + e.message)));
      p.on("close", () => (out.length ? resolve({ ...info, w, h, fps, frames: out }) : reject(new Error("一帧都没读出来" + (err ? "：" + err.slice(0, 120) : "")))));
    }, reject);
  });
}

// ---------- 切镜头：每帧 4×4×4 的颜色直方图，和上一帧的 L1 距离跳得特别高就是换镜头 ----------
function hist(im) {
  const h = new Float32Array(64), st = Math.max(1, Math.floor((im.w * im.h) / 20000)); let n = 0;
  for (let i = 0; i < im.w * im.h; i += st) { const b = im.data[i * 4] >> 6, g = im.data[i * 4 + 1] >> 6, r = im.data[i * 4 + 2] >> 6; h[r * 16 + g * 4 + b]++; n++; }
  for (let i = 0; i < 64; i++) h[i] /= n || 1; return h;
}
function cuts(list, o = {}) {
  const th = o.thresh || 0.55, hs = list.map((f) => hist(f.im)), at = [0];
  for (let i = 1; i < hs.length; i++) { let d = 0; for (let j = 0; j < 64; j++) d += Math.abs(hs[i][j] - hs[i - 1][j]); if (d > th && i - at[at.length - 1] >= (o.minLen || 2)) at.push(i); }
  return at.map((s, k) => ({ from: s, to: (at[k + 1] || list.length) - 1 }));
}

// ---------- 姿态：COCO 17 个关节点 ----------
const KP = ["鼻", "左眼", "右眼", "左耳", "右耳", "左肩", "右肩", "左肘", "右肘", "左腕", "右腕", "左髋", "右髋", "左膝", "右膝", "左踝", "右踝"];
const BONES = [[5, 6], [5, 7], [7, 9], [6, 8], [8, 10], [5, 11], [6, 12], [11, 12], [11, 13], [13, 15], [12, 14], [14, 16]];
// 默认姿态模型：RTMO（Apache-2.0，一次出所有人，ONNX 导出的输出是 dets [1,N,5] 和 keypoints [1,N,17,3]），跑在 onnxruntime-node 上；没装 / 没模型就报 NOPOSE，宿主可以换成别的
function poseOnnx(o = {}) {
  let sess = null, ort = null, bad = "";
  const S = o.size || 640;
  async function load() {
    if (sess || bad) return !!sess;
    if (!o.model) { bad = "没有姿态模型文件"; return false; }
    try { ort = require("onnxruntime-node"); } catch (e) { bad = "没装 onnxruntime-node"; return false; }
    const eps = process.platform === "win32" ? ["dml", "cpu"] : ["cpu"];
    try { sess = await ort.InferenceSession.create(o.model, { executionProviders: eps }); } catch (e) { try { sess = await ort.InferenceSession.create(o.model); } catch (e2) { bad = "姿态模型加载失败：" + e2.message; return false; } }
    return true;
  }
  async function run(im) {
    if (!(await load())) throw Object.assign(new Error(bad), { code: "NOPOSE" });
    const k = Math.min(S / im.w, S / im.h), t = new Float32Array(3 * S * S).fill(114);
    for (let y = 0; y < Math.floor(im.h * k); y++) for (let x = 0; x < Math.floor(im.w * k); x++) { const sx = Math.min(im.w - 1, (x / k) | 0), sy = Math.min(im.h - 1, (y / k) | 0), i = (sy * im.w + sx) * 4; t[y * S + x] = im.data[i]; t[S * S + y * S + x] = im.data[i + 1]; t[2 * S * S + y * S + x] = im.data[i + 2]; }   // RTMO 吃 BGR、0～255
    const feeds = { [sess.inputNames[0]]: new ort.Tensor("float32", t, [1, 3, S, S]) };
    const out = await sess.run(feeds), D = out[sess.outputNames[0]], K = out[sess.outputNames[1]], n = D.dims[1], people = [];
    for (let i = 0; i < n; i++) {
      const sc = D.data[i * 5 + 4]; if (sc < (o.minScore || 0.3)) continue;
      const kps = []; for (let j = 0; j < 17; j++) { const b = (i * 17 + j) * 3; kps.push([K.data[b] / k, K.data[b + 1] / k, K.data[b + 2]]); }
      people.push({ box: { x: D.data[i * 5] / k, y: D.data[i * 5 + 1] / k, w: (D.data[i * 5 + 2] - D.data[i * 5]) / k, h: (D.data[i * 5 + 3] - D.data[i * 5 + 1]) / k }, score: sc, kps });
    }
    return people;
  }
  return { run, ok: async () => load(), why: () => bad };
}

// ---------- 跟踪：IoU 和中心距离一起算代价，代价最小的先配；丢了 ≤ keep 帧的还能接回来 ----------
const iou = (a, b) => { const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h), I = Math.max(0, x2 - x1) * Math.max(0, y2 - y1); return I / (a.w * a.h + b.w * b.h - I || 1); };
const ctr = (b) => [b.x + b.w / 2, b.y + b.h / 2];
const NAMES = "ABCDEFGHJKLMNPQRSTUVWXYZ";
function tracker(o = {}) {
  const keep = o.keep || 6, tracks = []; let nid = 0;
  function step(i, people) {
    const live = tracks.filter((t) => i - t.last <= keep), pairs = [];
    for (const t of live) for (let j = 0; j < people.length; j++) {
      const a = t.pts[t.pts.length - 1].box, b = people[j].box, [ax, ay] = ctr(a), [bx, by] = ctr(b), d = Math.hypot(ax - bx, ay - by) / Math.max(a.h, b.h, 1);
      const c = (1 - iou(a, b)) + 0.5 * d; if (c < 1.6) pairs.push({ t, j, c });
    }
    pairs.sort((x, y) => x.c - y.c);
    const usedT = new Set(), usedP = new Set();
    for (const p of pairs) { if (usedT.has(p.t) || usedP.has(p.j)) continue; usedT.add(p.t); usedP.add(p.j); p.t.pts.push({ i, ...people[p.j] }); p.t.last = i; }
    people.forEach((p, j) => { if (usedP.has(j)) return; const id = nid++; tracks.push({ id, name: "角色" + (NAMES[id] || "Z" + id), pts: [{ i, ...p }], last: i }); });
  }
  return { step, tracks: () => tracks.filter((t) => t.pts.length >= (o.minLen || 2)) };
}

// ---------- 本机动作标签：只看关节几何和位移，看得见才说 ----------
const vis = (k) => k && k[2] >= 0.3;
function poseLabel(p) {
  const K = p.kps, L = [], sh = (vis(K[5]) && vis(K[6])) ? (K[5][1] + K[6][1]) / 2 : null, H = p.box.h || 1;
  if (sh != null && ((vis(K[9]) && K[9][1] < sh - 0.08 * H) || (vis(K[10]) && K[10][1] < sh - 0.08 * H))) L.push("举手");
  const hip = (vis(K[11]) && vis(K[12])) ? (K[11][1] + K[12][1]) / 2 : null, knee = (vis(K[13]) && vis(K[14])) ? (K[13][1] + K[14][1]) / 2 : null, ank = (vis(K[15]) && vis(K[16])) ? (K[15][1] + K[16][1]) / 2 : null;
  if (hip != null && knee != null && ank != null && (ank - hip) < 0.6 * Math.abs(ank - sh || H) && Math.abs(knee - hip) < 0.12 * H) L.push("蹲下");
  if (vis(K[15]) && vis(K[16]) && Math.abs(K[15][1] - K[16][1]) > 0.18 * H) L.push("抬腿");
  return L;
}
function labels(tr, o = {}) {
  const fps = o.fps || 4, out = [];
  for (const t of tr) {
    const seq = t.pts.map((p) => { const H = p.box.h || 1, [cx, cy] = ctr(p.box); return { i: p.i, cx, cy, H, pose: poseLabel(p), wr: [p.kps[9], p.kps[10]] }; });
    for (let k = 0; k < seq.length; k++) {
      const a = seq[Math.max(0, k - 1)], b = seq[k], dt = Math.max(1, b.i - a.i) / fps, v = Math.hypot(b.cx - a.cx, b.cy - a.cy) / b.H / dt;   // 身高 / 秒
      const L = [...b.pose];
      L.push(v > 0.35 ? "走动" : "站着不动");
      // 挥手：最近 4 帧手腕左右来回（方向变两次以上，幅度够大）
      if (k >= 3) { for (const w of [0, 1]) { const xs = seq.slice(k - 3, k + 1).map((s) => (vis(s.wr[w]) ? s.wr[w][0] - s.cx : null)); if (xs.every((x) => x != null)) { let flips = 0; for (let j = 2; j < xs.length; j++) if ((xs[j] - xs[j - 1]) * (xs[j - 1] - xs[j - 2]) < 0 && Math.abs(xs[j] - xs[j - 1]) > 0.08 * b.H) flips++; if (flips >= 1 && !L.includes("挥手")) L.push("挥手"); } } }
      out.push({ who: t.name, i: b.i, labels: L, speed: +v.toFixed(2) });
    }
  }
  return out;
}
// 同一个人连续相同标签合成一段
function segments(lab, fps = 4) {
  const by = {}, segs = [];
  for (const x of lab) (by[x.who] = by[x.who] || []).push(x);
  for (const [who, xs] of Object.entries(by)) {
    xs.sort((a, b) => a.i - b.i); let cur = null;
    for (const x of xs) { const key = x.labels.join("、"); if (cur && cur.key === key && x.i - cur.to <= 2) cur.to = x.i; else { if (cur) segs.push(cur); cur = { who, key, from: x.i, to: x.i }; } }
    if (cur) segs.push(cur);
  }
  return segs.map((s) => ({ who: s.who, what: s.key, t0: s.from / fps, t1: (s.to + 1) / fps })).sort((a, b) => a.t0 - b.t0 || a.who.localeCompare(b.who));
}

// ---------- 骨架草图：粗色块背景 + 火柴人 + 无五官圆头 + 名字 + 轨迹 ----------
const COLS = [[255, 99, 71], [65, 155, 255], [80, 200, 120], [255, 200, 40], [190, 110, 255], [0, 210, 210]];
function line(im, x0, y0, x1, y1, c, t = 3) {
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let s = 0; s <= n; s++) { const x = x0 + (x1 - x0) * s / n, y = y0 + (y1 - y0) * s / n; RS.fill(im, x - t / 2, y - t / 2, t, t, c); }
}
function disc(im, cx, cy, r, c, ring) {
  for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { const d = Math.hypot(x, y); if (d <= r) RS.px(im, cx + x | 0, cy + y | 0, ring && d < r - 3 ? [235, 235, 235] : c); }
}
function blocky(im, cell = 32) {
  const out = RS.make(im.w, im.h);
  for (let y = 0; y < im.h; y += cell) for (let x = 0; x < im.w; x += cell) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = y; j < Math.min(im.h, y + cell); j += 4) for (let i = x; i < Math.min(im.w, x + cell); i += 4) { const p = (j * im.w + i) * 4; b += im.data[p]; g += im.data[p + 1]; r += im.data[p + 2]; n++; }
    const q = (v) => Math.round(v / n / 64) * 64 * 0.45 + 120;   // 压成 5 级、往灰里拉：只留「哪儿亮哪儿暗」
    RS.fill(out, x, y, cell, cell, [q(r), q(g), q(b)]);
  }
  return out;
}
function sketch(frame, tracks, i, o = {}) {
  const im = blocky(frame.im, o.cell || 32), trail = o.trail || 8;
  for (const t of tracks) {
    const c = COLS[t.id % COLS.length], pts = t.pts.filter((p) => p.i <= i && p.i >= i - trail), cur = pts.find((p) => p.i === i);
    for (let k = 1; k < pts.length; k++) { const [ax, ay] = ctr(pts[k - 1].box), [bx, by] = ctr(pts[k].box); line(im, ax, ay + pts[k].box.h * 0.45, bx, by + pts[k].box.h * 0.45, c.map((v) => v * 0.6), 2); }
    if (!cur) continue;
    const K = cur.kps;
    for (const [a, b] of BONES) if (vis(K[a]) && vis(K[b])) line(im, K[a][0], K[a][1], K[b][0], K[b][1], c, 4);
    for (const j of [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]) if (vis(K[j])) disc(im, K[j][0], K[j][1], 3, [30, 30, 30]);
    // 头：肩宽定大小，放在鼻子 / 两肩上方；只画轮廓，不画五官
    const sw = vis(K[5]) && vis(K[6]) ? Math.abs(K[5][0] - K[6][0]) : cur.box.w * 0.4, hx = vis(K[0]) ? K[0][0] : cur.box.x + cur.box.w / 2, hy = vis(K[0]) ? K[0][1] : cur.box.y + sw * 0.5;
    disc(im, hx, hy, Math.max(6, sw * 0.38) | 0, c, true);
    if (vis(K[5]) && vis(K[6]) && vis(K[0])) line(im, hx, hy + Math.max(6, sw * 0.38), (K[5][0] + K[6][0]) / 2, (K[5][1] + K[6][1]) / 2, c, 4);
    RS.text(im, cur.box.x, Math.max(0, cur.box.y - 22), t.name.replace("角色", ""), 3, [255, 255, 255], c);
  }
  RS.text(im, 6, im.h - 22, mmss(frame.t), 2, [255, 255, 255], [40, 40, 40]);
  return im;
}

// 每个镜头里挑「动作最大」的帧：所有人关节点位移之和最大的几帧，按时间排好
function keyframes(shot, tracks, n = 3) {
  const score = new Map();
  for (const t of tracks) for (let k = 1; k < t.pts.length; k++) { const a = t.pts[k - 1], b = t.pts[k]; if (b.i < shot.from || b.i > shot.to) continue; let d = 0; for (let j = 0; j < 17; j++) if (vis(a.kps[j]) && vis(b.kps[j])) d += Math.hypot(a.kps[j][0] - b.kps[j][0], a.kps[j][1] - b.kps[j][1]) / (b.box.h || 1); score.set(b.i, (score.get(b.i) || 0) + d); }
  const all = [...score.entries()].sort((a, b) => b[1] - a[1]), pick = [];
  for (const [i] of all) { if (pick.length >= n) break; if (pick.every((p) => Math.abs(p - i) >= 2)) pick.push(i); }
  if (!pick.length) pick.push(Math.round((shot.from + shot.to) / 2));
  return pick.sort((a, b) => a - b);
}

const mmss = (t) => `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const RULES = "只描述看得见的身体动作和位置变化（谁在哪儿、手脚在干什么、往哪儿走、和谁有接触）。不要猜这些人是谁，不要判断情绪、意图、是不是在说谎、是不是坏人——图里没有这些信息，猜了就是编。";
const PROMPT = (g, prev, ask) => `这是同一个镜头里按时间排好的 ${g.length} 张「骨架草图」（${g.map((x) => mmss(x.t)).join("、")}）：每个人画成火柴人，圆圈是头（故意不画脸），颜色和字母区分角色A、角色B…，细线是这个人刚走过的轨迹，背景是压成色块的环境。
${prev ? "上一组看到的：" + prev + "\n" : ""}${ask ? "老师关心：" + ask + "\n" : ""}${RULES}
用中文一句话一个动作，格式「时间 角色X：动作」，最多 6 句。`;

// ---------- 总流程 ----------
async function analyze(src, o = {}) {
  const t0 = Date.now(), fps = o.fps || 4;
  const V = o.frames ? { fps, frames: o.frames, w: o.frames[0].im.w, h: o.frames[0].im.h } : await frames(src, { fps, secs: o.secs || 60, from: o.from || 0, edge: o.edge || 640, max: o.max });
  const F = V.frames, shots = cuts(F, o);
  const pose = o.pose || poseOnnx({ model: o.poseModel });
  const release = o.gpuLock ? await o.gpuLock() : null;
  const tr = []; let poseMs = 0;
  try {
    for (const sh of shots) {
      const T = tracker(o);   // 换镜头就重新跟（镜头之间同一个人不硬接——接错了比不接更糟）
      for (let i = sh.from; i <= sh.to; i++) { const a = Date.now(); const ppl = await (pose.run ? pose.run(F[i].im) : pose(F[i].im)); poseMs += Date.now() - a; T.step(i, ppl || []); }
      const ts = T.tracks(); ts.forEach((t) => { t.shot = shots.indexOf(sh); }); tr.push(...ts);
    }
  } finally { if (release) try { release(); } catch (e) {} }
  // 不同镜头的跟踪各自起名会重名：按出场顺序统一重新编号
  tr.sort((a, b) => a.pts[0].i - b.pts[0].i).forEach((t, k) => { t.id = k; t.name = "角色" + (NAMES[k] || "Z" + k); });
  const local = segments(labels(tr, { fps }), fps);
  // 问云端：每个镜头挑关键帧，2～3 帧一组；没给看图模型就只出本机标签
  const segs = [], sketches = []; let calls = 0, prev = "";
  if (o.look && !o.strict) {
    for (let s = 0; s < shots.length; s++) {
      const shT = tr.filter((t) => t.shot === s); if (!shT.length) continue;
      const ks = keyframes(shots[s], shT, o.per || 3), group = ks.map((i) => ({ i, t: F[i].t, im: sketch(F[i], shT, i, o) }));
      group.forEach((g) => sketches.push(g));
      let txt = ""; try { txt = String(await o.look(group.map((g) => RS.toDataUrl(g.im)), PROMPT(group, prev, o.ask)) || "").trim(); calls++; } catch (e) { txt = ""; }
      if (txt) { prev = txt.split("\n").slice(-2).join(" "); segs.push({ shot: s, t0: F[shots[s].from].t, t1: F[shots[s].to].t, text: txt }); }
      if (calls >= (o.maxCalls || 12)) break;
    }
  }
  const people = tr.map((t) => ({ name: t.name, from: F[t.pts[0].i].t, to: F[t.pts[t.pts.length - 1].i].t, frames: t.pts.length }));
  const lines = [];
  lines.push(`${mmss(F[0].t)}–${mmss(F[F.length - 1].t)}，${shots.length} 个镜头，${people.length} 个人（只按出场顺序叫角色A、B…，不认是谁）。`);
  if (segs.length) for (const s of segs) lines.push(`【镜头 ${s.shot + 1}，${mmss(s.t0)}–${mmss(s.t1)}】\n${s.text}`);
  lines.push("本机看得见的动作：" + (local.filter((x) => x.t1 - x.t0 >= 0.5).slice(0, 30).map((x) => `${mmss(x.t0)}–${mmss(x.t1)} ${x.who} ${x.what}`).join("；") || "没认出人"));
  return { ok: true, seconds: F.length / fps, shots: shots.length, people, local, segs, calls, sketches, text: lines.join("\n"), ms: Date.now() - t0, poseMs, rules: RULES };
}

module.exports = { frames, hist, cuts, poseOnnx, tracker, iou, poseLabel, labels, segments, sketch, keyframes, analyze, mmss, KP, BONES, RULES };
