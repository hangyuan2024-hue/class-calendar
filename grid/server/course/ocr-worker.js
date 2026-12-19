// 我的课 · 认照片和扫描件上的字（小进程，CPU）。模型是 PP-OCRv6 small（Apache-2.0，百度飞桨），course-setup.sh 下到 <数据>/ocr/
//   一行一个 JSON：{ id, file } → { id, ok, text, lines } / { id, error }；图片用 ffmpeg 解开，认完就忘，不存
//   做法和官方一样：先找出一行行字在哪（det），再一行行认（rec）；歪的照片按歪的角度切
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const MAX = 2000;   // 长边最多多少像素
// ---------- 图 ----------
const decode = (file, ff) => new Promise((ok, bad) => {
  const c = spawn(ff || "ffmpeg", ["-hide_banner", "-loglevel", "error", "-threads", "1", "-i", file, "-frames:v", "1", "-vf", `scale='min(${MAX},iw)':'min(${MAX},ih)':force_original_aspect_ratio=decrease`, "-f", "image2pipe", "-c:v", "ppm", "-pix_fmt", "rgb24", "pipe:1"], { stdio: ["ignore", "pipe", "ignore"] }), out = [];
  c.on("error", () => bad(new Error("服务器上没有 ffmpeg，跑一次 course-setup.sh"))); c.stdout.on("data", (d) => out.push(d));
  c.on("close", () => { const b = Buffer.concat(out), m = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.toString("latin1", 0, 40)); if (!m) return bad(new Error("这张图打不开，换成 JPG 或 PNG 再传")); ok({ w: +m[1], h: +m[2], d: b.subarray(m[0].length) }); });
});
// 取一个点的颜色（双线性），超出边就取边上的
function px(g, x, y, o, k) { x = Math.max(0, Math.min(g.w - 1.001, x)); y = Math.max(0, Math.min(g.h - 1.001, y)); const x0 = x | 0, y0 = y | 0, a = x - x0, b = y - y0, i = (y0 * g.w + x0) * 3, j = i + g.w * 3, d = g.d; for (let c = 0; c < 3; c++) o[k + c] = (d[i + c] * (1 - a) + d[i + 3 + c] * a) * (1 - b) + (d[j + c] * (1 - a) + d[j + 3 + c] * a) * b; }
// 缩小时先取平均，不然细笔画会断
function half(g) { const w = g.w >> 1, h = g.h >> 1, d = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) { const i = (y * 2 * g.w + x * 2) * 3 + c; d[(y * w + x) * 3 + c] = (g.d[i] + g.d[i + 3] + g.d[i + g.w * 3] + g.d[i + g.w * 3 + 3] + 2) >> 2; } return { w, h, d }; }
// 顺时针转 k 个 90 度
function turn(g, k) { const odd = k & 1, w = odd ? g.h : g.w, h = odd ? g.w : g.h, d = new Uint8Array(w * h * 3); for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) { const X = k === 1 ? g.h - 1 - y : k === 2 ? g.w - 1 - x : y, Y = k === 1 ? x : k === 2 ? g.h - 1 - y : g.w - 1 - x, i = (y * g.w + x) * 3, j = (Y * w + X) * 3; d[j] = g.d[i]; d[j + 1] = g.d[i + 1]; d[j + 2] = g.d[i + 2]; } return { w, h, d }; }
// 图 → 模型要的样子（蓝绿红、-1～1），quad 是四个角（左上、右上、右下、左下）
function warp(g, q, W, H, full = W) {
  const f = new Float32Array(3 * H * full), o = [0, 0, 0];
  for (let y = 0; y < H; y++) { const v = (y + 0.5) / H; for (let x = 0; x < W; x++) { const u = (x + 0.5) / W, X = (q[0][0] * (1 - u) + q[1][0] * u) * (1 - v) + (q[3][0] * (1 - u) + q[2][0] * u) * v, Y = (q[0][1] * (1 - u) + q[1][1] * u) * (1 - v) + (q[3][1] * (1 - u) + q[2][1] * u) * v; px(g, X - 0.5, Y - 0.5, o, 0); for (let c = 0; c < 3; c++) f[c * H * full + y * full + x] = o[2 - c] / 127.5 - 1; } }
  return f;
}
// ---------- 找字在哪 ----------
const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function hull(P) { P.sort((a, b) => a[0] - b[0] || a[1] - b[1]); if (P.length < 3) return P; const f = (L) => { const r = []; for (const p of L) { while (r.length > 1 && cross(r[r.length - 2], r[r.length - 1], p) <= 0) r.pop(); r.push(p); } r.pop(); return r; }; return f(P).concat(f(P.slice().reverse())); }
// 包住这团点的最小的斜矩形 → { c 中心, w 长, h 高, a 角度 }（长边当作字的方向）
function minRect(P) {
  const H = hull(P); let best = null; for (let i = 0; i < H.length; i++) { const a = H[i], b = H[(i + 1) % H.length], t = Math.atan2(b[1] - a[1], b[0] - a[0]), c = Math.cos(t), s = Math.sin(t); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; for (const p of H) { const x = p[0] * c + p[1] * s, y = p[1] * c - p[0] * s; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } const S = (x1 - x0) * (y1 - y0); if (!best || S < best.S) best = { S, t, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 }; }
  if (!best) return null; let { t, w, h } = best; const c = [best.cx * Math.cos(t) - best.cy * Math.sin(t), best.cx * Math.sin(t) + best.cy * Math.cos(t)]; while (t > Math.PI / 4) { t -= Math.PI / 2; [w, h] = [h, w]; } while (t <= -Math.PI / 4) { t += Math.PI / 2; [w, h] = [h, w]; } return { c, w, h, a: t };
}
const corners = (r) => { const c = Math.cos(r.a), s = Math.sin(r.a), f = (x, y) => [r.c[0] + x * c - y * s, r.c[1] + x * s + y * c], w = r.w / 2, h = r.h / 2; return [f(-w, -h), f(w, -h), f(w, h), f(-w, h)]; };
function boxes(p, W, H, sx, sy) {
  const on = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (p[y * W + x] > 0.3) { on[y * W + x] = 1; if (x + 1 < W) on[y * W + x + 1] = 1; if (y + 1 < H) { on[(y + 1) * W + x] = 1; if (x + 1 < W) on[(y + 1) * W + x + 1] = 1; } }
  const out = [], st = []; for (let i = 0; i < on.length && out.length < 1000; i++) {
    if (on[i] !== 1) continue; st.push(i); on[i] = 2; const edge = []; let n = 0; while (st.length) { const k = st.pop(), x = k % W, y = (k / W) | 0; n++; let e = x === 0 || y === 0 || x === W - 1 || y === H - 1; for (let dy = -1; dy < 2; dy++) for (let dx = -1; dx < 2; dx++) { const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= W || Y >= H) continue; const j = Y * W + X; if (on[j] === 0) e = true; else if (on[j] === 1) { on[j] = 2; st.push(j); } } if (e) edge.push([x, y]); }
    if (n < 12) continue; const r = minRect(edge); if (!r || Math.min(r.w, r.h) < 3) continue;
    // 框里面平均多像字
    const q = corners(r); let x0 = Math.max(0, Math.floor(Math.min(...q.map((a) => a[0])))), x1 = Math.min(W - 1, Math.ceil(Math.max(...q.map((a) => a[0])))), y0 = Math.max(0, Math.floor(Math.min(...q.map((a) => a[1])))), y1 = Math.min(H - 1, Math.ceil(Math.max(...q.map((a) => a[1]))));
    let s = 0, m = 0; const c = Math.cos(r.a), sn = Math.sin(r.a); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const dx = x - r.c[0], dy = y - r.c[1]; if (Math.abs(dx * c + dy * sn) <= r.w / 2 && Math.abs(dy * c - dx * sn) <= r.h / 2) { s += p[y * W + x]; m++; } } if (!m || s / m < 0.5) continue;
    const g = (r.w * r.h * 1.6) / (2 * (r.w + r.h)); r.w += 2 * g; r.h += 2 * g; const Q = corners(r).map(([x, y]) => [(x + 0.5) * sx, (y + 0.5) * sy]); out.push(Q);
  }
  return out;
}
// ---------- 排成一行行 ----------
// 一行里挤着几个选项（A.0B.3C.随机值）：分开，后面拆题才认得出
const opts = (s) => (/^\s*A\s*[.．、]/.test(s) && /B\s*[.．、]/.test(s) ? s.replace(/\s*([B-H])\s*[.．、]\s*/g, "    $1. ") : s);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), mid = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1];
function layout(L) {
  if (!L.length) return ""; const tilt = mid(L.filter((l) => l.w > l.h * 3).map((l) => l.a).concat(L.length ? [] : [0]).concat(L.some((l) => l.w > l.h * 3) ? [] : [0])), c = Math.cos(-tilt), s = Math.sin(-tilt);
  for (const l of L) { const X = l.q.map((p) => p[0] * c - p[1] * s), Y = l.q.map((p) => p[0] * s + p[1] * c); l.x0 = Math.min(...X); l.x1 = Math.max(...X); l.y0 = (Y[0] + Y[1]) / 2; l.y1 = (Y[2] + Y[3]) / 2; l.y = (l.y0 + l.y1) / 2; }
  const H = mid(L.map((l) => l.h)), A = Math.min(...L.map((l) => l.x0)), B = Math.max(...L.map((l) => l.x1));
  // 左右两栏的卷子：中间有一条从上到下都没字的缝，先左后右
  const cols = (() => { if (L.length < 14) return [L]; let best = null; for (let x = A + (B - A) * 0.35; x < A + (B - A) * 0.65; x += H / 3) { const hit = L.filter((l) => l.x0 < x && l.x1 > x), l = L.filter((k) => k.x1 <= x), r = L.filter((k) => k.x0 >= x); if (l.length < 6 || r.length < 6 || hit.length > Math.max(1, L.length * 0.04)) continue; const gap = Math.min(...r.map((k) => k.x0)) - Math.max(...l.map((k) => k.x1)), wide = (k) => k.filter((z) => z.x1 - z.x0 > (B - A) * 0.2).length; if (gap < H * 0.8 || wide(l) < 4 || wide(r) < 4) continue; const top = Math.max(...hit.map((k) => k.y), -1e9); if (hit.length && top > Math.min(...l.map((k) => k.y), ...r.map((k) => k.y)) + H * 3) continue; if (!best || gap > best.gap) best = { gap, v: [hit, l, r] }; } return best ? best.v.filter((v) => v.length) : [L]; })();
  return cols.map((C) => {
    const R = []; for (const l of C.sort((a, b) => a.y - b.y)) { const r = R.find((r) => { const o = Math.min(r.y1, l.y1) - Math.max(r.y0, l.y0); return o > 0.55 * Math.min(r.y1 - r.y0, l.y1 - l.y0) && !r.l.some((k) => Math.min(k.x1, l.x1) - Math.max(k.x0, l.x0) > H * 0.6); }); if (r) { r.l.push(l); r.y0 = (r.y0 + l.y0) / 2; r.y1 = (r.y1 + l.y1) / 2; } else R.push({ y0: l.y0, y1: l.y1, l: [l] }); }
    return R.sort((a, b) => a.y0 + a.y1 - b.y0 - b.y1).map((r) => r.l.sort((a, b) => a.x0 - b.x0).map((l, i, a) => (i && l.x0 - a[i - 1].x1 > H * 0.9 ? "  " : i ? " " : "") + l.text).join("")).map(opts).join("\n");
  }).join("\n");
}
// ---------- 认 ----------
// 字表写在模型文件里（ONNX 的 metadata：character）
function chars(file) { const b = fs.readFileSync(file), k = Buffer.from("\x0a\x09character\x12", "latin1"), i = b.lastIndexOf(k); if (i < 0) throw new Error("认字的模型不对"); let p = i + k.length, n = 0, s = 0, v; do { v = b[p++]; n |= (v & 127) << s; s += 7; } while (v & 128); const t = b.toString("utf8", p, p + n).split("\n"); if (t[t.length - 1] === "") t.pop(); return ["", ...t, " "]; }
async function create({ ort, dir, threads = 2, ffmpeg }) {
  const opt = { intraOpNumThreads: threads, interOpNumThreads: 1, enableCpuMemArena: false, logSeverityLevel: 3 }, f = (n) => path.join(dir, n + ".onnx"), det = await ort.InferenceSession.create(f("det"), opt), rec = await ort.InferenceSession.create(f("rec"), opt), C = chars(f("rec"));
  const run = async (s, d, dims) => { const r = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", d, dims) }); return r[s.outputNames[0]]; };
  async function line(g, q) {
    const w = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, h = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2, W = Math.max(16, Math.min(3200, Math.ceil((48 * w) / h))), full = Math.max(W, 64); let G = g, Q = q, z = h / 48; while (z > 1.7) { G = half(G); Q = Q.map((p) => [p[0] / 2, p[1] / 2]); z /= 2; }
    const r = await run(rec, warp(G, Q, W, 48, full), [1, 3, 48, full]), [, T, K] = r.dims, d = r.data; let t = "", s = 0, n = 0, last = 0; for (let i = 0; i < T; i++) { let m = 0, v = -1; for (let k = 0, o = i * K; k < K; k++) if (d[o + k] > v) { v = d[o + k]; m = k; } if (m && m !== last) { t += C[m] || ""; s += v; n++; } last = m; } return { text: t.trim(), score: n ? s / n : 0 };
  }
  // 横着、倒着拍的：转过来再认，哪个方向认得最清楚就用哪个
  async function read(file) {
    const g = await decode(file, ffmpeg); let a = await once(g); const bad = (x) => x.sideways || (x.lines >= 3 && x.sure < 0.8);
    if (bad(a)) for (const k of a.sideways ? [1, 3] : [2]) { const b = await once(turn(g, k)); if (!b.sideways && b.lines && (a.sideways || b.sure > a.sure)) a = { ...b, turned: k }; if (!bad(a)) break; }
    return a;
  }
  async function once(g) {
    const k = Math.max(1, 736 / Math.min(g.w, g.h)), lim = Math.min(k, (g.lim || 1280) / Math.max(g.w, g.h)), W = Math.max(32, Math.round((g.w * lim) / 32) * 32), H = Math.max(32, Math.round((g.h * lim) / 32) * 32);
    const r = await run(det, warp(g, [[0, 0], [g.w, 0], [g.w, g.h], [0, g.h]], W, H), [1, 3, H, W]), B = boxes(r.data, W, H, g.w / W, g.h / H), L = [];
    const tall = B.filter((q) => dist(q[0], q[3]) > dist(q[0], q[1]) * 1.8).length; if (B.length >= 4 && tall > B.length * 0.6) return { sideways: true, text: "", lines: 0, w: g.w, h: g.h };
    for (const q of B) { const x = await line(g, q); if (x.text && x.score >= 0.5) L.push({ ...x, q, w: dist(q[0], q[1]), h: dist(q[0], q[3]), a: Math.atan2(q[1][1] - q[0][1], q[1][0] - q[0][0]) }); }
    return { text: layout(L), lines: L.length, sure: L.length ? L.reduce((a, l) => a + l.score * l.text.length, 0) / L.reduce((a, l) => a + l.text.length, 0) : 0, w: g.w, h: g.h };
  }
  return { read };
}
module.exports = { create, layout, minRect, corners };
if (require.main === module) {
  try { os.setPriority(0, 10); } catch (e) {} try { fs.writeFileSync("/proc/self/oom_score_adj", "850"); } catch (e) {}
  const [dir, ortDir, ffmpeg] = process.argv.slice(2); let eng = null, buf = "", chain = Promise.resolve(); const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
  process.stdin.setEncoding("utf8"); process.stdin.on("data", (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); if (l.trim()) chain = chain.then(async () => { const m = JSON.parse(l); try { if (!eng) eng = await create({ ort: require(ortDir), dir, ffmpeg }); say({ id: m.id, ok: true, ...(await eng.read(m.file)) }); } catch (e) { say({ id: m.id, error: String((e && e.message) || e) }); } }); } }); process.stdin.on("end", () => chain.then(() => process.exit(0)));
}
