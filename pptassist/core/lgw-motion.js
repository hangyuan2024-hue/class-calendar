// 世界引擎 lg-world 1.2.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 动：位置随时间怎么变（运动）、外观随时间怎么变（动画），以及从运动里看出来的物理特性。
// 运动停下来以后拿整段轨迹拟合：瞬移 / 匀速 / 减速滑停（惯性）/ 先加速后减速 / 弹簧（冲过头再回来）。
// 动画按外观指纹的变化规律分：闪（两种样子来回切，比如光标）/ 转（几种样子循环，比如转圈的等待图标）/
// 渐变（颜色一步步往一个方向走）/ 连续画面（每次都不一样，比如视频）。

const STOP_MS = 140;        // 这么久没再动，算停下了
const KEEP_MS = 4000;

// ---------- 运动 ----------
// from：动起来之前最后一次看到它的时刻和位置（起点要算进轨迹里）
function moveSample(e, t, from) {
  const m = e._m || (e._m = { s: [] });
  if (from && !(e.motion && e.motion.moving)) { m.s.push({ t: from.t, x: from.box.x, y: from.box.y, w: from.box.w, h: from.box.h }); m.since = from.t; }
  m.s.push({ t, x: e.box.x, y: e.box.y, w: e.box.w, h: e.box.h });
  while (m.s.length > 2 && t - m.s[0].t > KEEP_MS) m.s.shift();
  const s = m.s, n = s.length;
  // 速度：最近 150 毫秒的位移除以时间
  let j = n - 1; while (j > 0 && t - s[j - 1].t <= 150) j--;
  const a = s[Math.max(0, j - 1)], b = s[n - 1], dt = Math.max(1, b.t - a.t);
  e.motion = { vx: Math.round(((b.x - a.x) * 1000) / dt), vy: Math.round(((b.y - a.y) * 1000) / dt), moving: true, since: m.since ?? (m.since = s.length > 1 ? s[s.length - 2].t : t) };
}

// 停了没有：停了就拟合整段，回 true（运动字段变了）
function moveSettle(e, t) {
  const m = e._m;
  if (!m || !e.motion || !e.motion.moving) return false;
  const s = m.s, last = s[s.length - 1];
  if (t - last.t < STOP_MS) return false;
  const seg = s.filter((q) => q.t >= m.since);
  const fit = fitPath(seg.length ? seg : s);
  e.motion = { vx: 0, vy: 0, moving: false, since: m.since, until: last.t, model: fit.model, dist: fit.dist, ms: fit.ms, ...(fit.peak != null ? { peak: fit.peak } : {}) };
  if (fit.tau != null || fit.spring) e.physics = { ...(e.physics || {}), ...(fit.tau != null ? { decay: fit.tau } : {}), ...(fit.spring ? { spring: fit.spring } : {}) };
  m.since = undefined;
  return true;
}

// 一段轨迹：主方向上的位置 p(t)
function fitPath(s) {
  const n = s.length, a = s[0], z = s[n - 1];
  const dx = z.x - a.x, dy = z.y - a.y, ax = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
  const dist = Math.round(Math.hypot(dx, dy)), ms = z.t - a.t;
  if (n < 4 || ms <= 0) return { model: "jump", dist, ms };
  const t = s.map((q) => q.t - a.t), p = s.map((q) => q[ax] - a[ax]), D = p[n - 1];
  const v = [];
  for (let i = 1; i < n; i++) v.push(Math.abs((p[i] - p[i - 1]) / Math.max(1, t[i] - t[i - 1])) * 1000);
  const peak = Math.round(Math.max(...v));
  // 冲过头：越过终点 2 像素以上又回来
  const over = p.map((x) => (x - D) * Math.sign(D || 1));
  // 过零：正好落在终点上（0）的样本跟前一个的符号走，不然一次过零会数成两次
  const sg = [];
  for (let i = 0; i < n; i++) sg.push(over[i] > 0 ? 1 : over[i] < 0 ? -1 : i ? sg[i - 1] : -1);
  const crossings = [];
  for (let i = 1; i < n; i++) if (sg[i] !== sg[i - 1]) crossings.push(t[i - 1] + ((t[i] - t[i - 1]) * Math.abs(over[i - 1])) / Math.max(1e-9, Math.abs(over[i - 1]) + Math.abs(over[i])));
  if (Math.max(...over) > 2 && crossings.length >= 2) {
    const amps = [];
    let cur = 0;
    for (let i = 0; i < n; i++) { if (i && sg[i] !== sg[i - 1]) { amps.push(cur); cur = 0; } cur = Math.max(cur, Math.abs(over[i])); }
    amps.push(cur);
    // 频率用最初几个半周期（后面幅度只剩一两个像素，取整的抖动会把它算快）
    const halfs = crossings.slice(1, 4).map((c, i) => c - crossings[i]);
    const half = halfs.reduce((x, y) => x + y, 0) / halfs.length;
    // 阻尼：相邻两个冲过头的峰值之比 r = exp(-ζπ/√(1-ζ²))
    const pk = amps.slice(1).filter((a) => a >= 1);
    const ratio = pk.length >= 2 ? Math.max(0.01, Math.min(0.99, pk[1] / pk[0])) : 0.2;
    const zeta = -Math.log(ratio) / Math.sqrt(Math.PI ** 2 + Math.log(ratio) ** 2);
    return { model: "spring", dist, ms, peak, spring: { hz: Math.round((1000 / (2 * half)) * 100) / 100, damping: Math.round(zeta * 100) / 100 } };
  }
  // 匀速：p 对 t 是直线；减速滑停：剩下的距离按指数衰减
  const r2lin = r2(t, p);
  const rem = [], tt = [];
  for (let i = 0; i < n; i++) { const r = Math.abs(D - p[i]); if (r >= 1) { rem.push(Math.log(r)); tt.push(t[i]); } }
  const lf = rem.length >= 3 ? linfit(tt, rem) : null;
  // 衰减常数从速度算：惯性滑动 v(t) = v0·e^(-t/τ)，ln v 对 t 是直线（停下时离真正的终点还差一截也不影响）；太慢的尾巴取整噪声大，不用
  const lv = [], tv = [];
  for (let i = 1; i < n; i++) { const vv = v[i - 1]; if (vv >= Math.max(30, 0.05 * peak)) { lv.push(Math.log(vv)); tv.push((t[i] + t[i - 1]) / 2); } }
  const vf = lv.length >= 3 ? linfit(tv, lv) : null;
  const tau = vf && vf.k < 0 && vf.r2 > 0.8 ? Math.round(-1 / vf.k) : lf && lf.k < 0 ? Math.round(-1 / lf.k) : null;
  // 先加速后减速：速度最大的地方在中间
  const vi = v.indexOf(Math.max(...v));
  if (lf && lf.r2 > 0.9 && tau && lf.r2 >= r2lin && vi <= 1) return { model: "ease-out", dist, ms, peak, tau };
  if (r2lin >= 0.985) return { model: "linear", dist, ms, peak };
  if (vi > 1 && vi < v.length - 2) return { model: "ease-in-out", dist, ms, peak };
  return tau ? { model: "ease-out", dist, ms, peak, tau } : { model: "linear", dist, ms, peak };
}
function linfit(x, y) {
  const n = x.length, mx = x.reduce((a, b) => a + b, 0) / n, my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (x[i] - mx) * (y[i] - my); sxx += (x[i] - mx) ** 2; syy += (y[i] - my) ** 2; }
  const k = sxx ? sxy / sxx : 0;
  return { k, b: my - k * mx, r2: sxx && syy ? (sxy * sxy) / (sxx * syy) : 1 };
}
const r2 = (x, y) => linfit(x, y).r2;

// ---------- 动画 ----------
// 外观指纹（或「不见了」）的时间序列
function lookSample(e, t, hash, color) {
  const a = e._a || (e._a = { s: [] });
  const last = a.s[a.s.length - 1];
  if (last && last.h === hash) return false;
  a.s.push({ t, h: hash, c: color });
  while (a.s.length > 2 && t - a.s[0].t > KEEP_MS) a.s.shift();
  const k = classify(a.s);
  const prev = e.anim;
  if (k) e.anim = { kind: k.kind, active: true, since: (prev && prev.kind === k.kind && prev.since) || a.s[0].t, ...(k.period ? { period: k.period } : {}) };
  return !!k && (!prev || prev.kind !== k.kind || !prev.active || Math.abs((prev.period || 0) - (k.period || 0)) > 40);
}
// 停了没有：超过两个周期（或一秒）没变，动画就不算在动了
function lookSettle(e, t) {
  if (!e.anim || !e.anim.active || !e._a) return false;
  const last = e._a.s[e._a.s.length - 1];
  if (t - last.t <= Math.max(1000, 2.5 * (e.anim.period || 0))) return false;
  e.anim = { ...e.anim, active: false, until: last.t };
  return true;
}
function classify(s) {
  if (s.length < 4) return null;
  const dts = [];
  for (let i = 1; i < s.length; i++) dts.push(s[i].t - s[i - 1].t);
  const med = dts.slice().sort((a, b) => a - b)[dts.length >> 1];
  const even = dts.filter((d) => Math.abs(d - med) <= Math.max(25, 0.35 * med)).length / dts.length >= 0.7;
  const hs = s.map((q) => q.h), uniq = new Set(hs);
  // 闪：两种样子来回切
  if (uniq.size === 2 && even) return { kind: "blink", period: Math.round(2 * med) };
  // 转：几种样子按固定顺序循环
  if (uniq.size >= 3 && uniq.size <= 16 && even) {
    const L = uniq.size;
    let cyc = 0;
    for (let i = L; i < hs.length; i++) if (hs[i] === hs[i - L]) cyc++;
    if (hs.length > L && cyc >= Math.min(3, hs.length - L)) return { kind: "spin", period: Math.round(L * med) };
  }
  // 渐变：颜色每步都往同一个方向挪一点
  const cs = s.map((q) => q.c).filter(Boolean);
  if (cs.length >= 4) {
    const first = cs[0], end = cs[cs.length - 1], dd = cs.map((c) => Math.hypot(c[0] - end[0], c[1] - end[1], c[2] - end[2]));
    let mono = true;
    for (let i = 1; i < dd.length; i++) if (dd[i] > dd[i - 1] + 2) mono = false;
    if (mono && dd[0] > 30 && Math.hypot(first[0] - end[0], first[1] - end[1], first[2] - end[2]) > 30) return { kind: "fade" };
  }
  // 连续画面：几乎每次都是新样子、换得又快
  if (uniq.size >= 0.8 * hs.length && med <= 120 && hs.length >= 6) return { kind: "video", period: med };
  if (uniq.size >= 0.8 * hs.length && hs.length >= 6) return { kind: "change" };
  return null;
}

module.exports = { moveSample, moveSettle, lookSample, lookSettle, fitPath, STOP_MS };
