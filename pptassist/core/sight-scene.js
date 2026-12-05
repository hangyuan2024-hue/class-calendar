// 慧眼 · 场面：从颜色和明暗看出软件现在是什么局面（不认字、不框按钮，也不调模型，几毫秒）
//
//   · 弹窗挡着：背后一大片整体变暗（或者变白），中间冒出一块亮的——背后那些东西现在点不了，要先处理弹窗。
//       看法：半透明的罩子盖上去，罩子底下每一小块的亮度都按「同一个比例」变——
//         黑罩：新亮度 = k × 旧亮度；白罩：255 − 新 = k × (255 − 旧)；块里的明暗起伏（字、图）也按同一个 k 缩小。
//       换页、滚动、列表刷新是各块乱变，凑不出同一个 k；鼠标移上去的高亮只有一两块，成不了一大片。
//       所以：找「按同一个 k 变暗」连成的一大片 = 罩子；罩子里面没按 k 变、反而亮起来的那一块 = 弹窗本身。
//       罩子可以只盖一部分（酷狗的「暂无音源」只盖右边内容区，左边导航、底下播放条照样亮）。
//   · 罩子还在不在：拿罩子出现以前的那一眼当底子比，罩子那片还按 k 暗着、或者弹窗那块还是原样 → 还在；都回去了 → 关掉了。
//   · 字的颜色：笔画和底色比对比度。比这个窗口里正常的字淡一截、又没颜色 → 灰字（常常是用不了、没音源、过期、没权限）；
//       有颜色的（蓝、红、绿…）→ 常常是正在放的、选中的、链接。
//       灰不一定就是不能用（歌手名、时长也是灰的）——同一列里有的灰有的不灰，灰才有意思；到底能不能用，看点了以后会怎样（经验库 exp.js 学）
"use strict";

const lumOf = (d, i) => (d[i] * 29 + d[i + 1] * 150 + d[i + 2] * 77) >> 8;   // BGRA
const median = (a) => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---------- 亮度格子：每块（默认 32 像素）的平均亮度和明暗起伏 ----------
function grid(img, tile = 32, stride = 4) {
  const W = img.w, H = img.h, d = img.data, cols = Math.ceil(W / tile), rows = Math.ceil(H / tile);
  const mean = new Float32Array(cols * rows), sd = new Float32Array(cols * rows);
  for (let ty = 0; ty < rows; ty++) {
    const y0 = ty * tile, y1 = Math.min(H, y0 + tile);
    for (let tx = 0; tx < cols; tx++) {
      const x0 = tx * tile, x1 = Math.min(W, x0 + tile);
      let s = 0, s2 = 0, n = 0;
      for (let y = y0 + (stride >> 1); y < y1; y += stride) {
        const row = y * W * 4;
        for (let x = x0 + (stride >> 1); x < x1; x += stride) { const g = lumOf(d, row + x * 4); s += g; s2 += g * g; n++; }
      }
      const m = n ? s / n : 0, i = ty * cols + tx;
      mean[i] = m; sd[i] = n ? Math.sqrt(Math.max(0, s2 / n - m * m)) : 0;
    }
  }
  return { w: W, h: H, tile, cols, rows, mean, sd };
}

// 连成一片：8 邻接的每一团（on：Uint8Array）；biggest 只要最大的那团
function biggest(on, cols, rows) { let best = []; for (const c of groups(on, cols, rows)) if (c.length > best.length) best = c; return best; }
function groups(on, cols, rows) {
  const seen = new Uint8Array(on.length), all = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || seen[s]) continue;
    const comp = [], st = [s]; seen[s] = 1;
    while (st.length) {
      const p = st.pop(); comp.push(p);
      const px = p % cols, py = (p / cols) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const q = ny * cols + nx; if (on[q] && !seen[q]) { seen[q] = 1; st.push(q); }
      }
    }
    all.push(comp);
  }
  return all;
}
const bboxOf = (tiles, G) => {
  let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (const i of tiles) { const x = i % G.cols, y = (i / G.cols) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x: x0 * G.tile, y: y0 * G.tile, w: Math.min(G.w, (x1 + 1) * G.tile) - x0 * G.tile, h: Math.min(G.h, (y1 + 1) * G.tile) - y0 * G.tile, t: { x0, y0, x1, y1 } };
};

// ---------- 罩子：两眼之间，有没有一大片「按同一个比例」变暗 / 变白 ----------
//   prev、cur：grid()；area：只在这一块里找（要操作的窗口，像素；不给就整屏）
//   返回 { mode:"dark"|"light", k, rect, panel, tiles, panelTiles, panelMean, fit } 或 null
function scrim(prev, cur, area, opt = {}) {
  if (!prev || !cur || prev.cols !== cur.cols || prev.rows !== cur.rows || prev.tile !== cur.tile) return null;
  const { cols, rows, tile } = cur, N = cols * rows;
  const inA = (i) => { if (!area) return true; const x = (i % cols + 0.5) * tile, y = (((i / cols) | 0) + 0.5) * tile; return x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h; };
  let total = 0; for (let i = 0; i < N; i++) if (inA(i)) total++;
  const minTiles = Math.max(opt.minTiles || 12, Math.round(total * (opt.minFrac || 0.12)));
  let best = null;
  for (const mode of ["dark", "light"]) {
    const v = mode === "dark" ? (m) => m : (m) => 255 - m;
    const idx = [], ratios = [];
    for (let i = 0; i < N; i++) {
      if (!inA(i)) continue;
      const a = v(prev.mean[i]), b = v(cur.mean[i]);
      if (a < 24 || Math.abs(prev.mean[i] - cur.mean[i]) < 5) continue;   // 本来就太暗（白罩：太白）看不出比例；没怎么变
      const r = b / a;
      if (r < 0.2 || r > 0.93) continue;
      idx.push(i); ratios.push(r);
    }
    if (idx.length < minTiles) continue;
    const k = median(ratios), tol = 0.06 + 0.04 * k;
    const fit = new Uint8Array(N);
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j];
      if (Math.abs(ratios[j] - k) > tol) continue;
      const s0 = prev.sd[i], s1 = cur.sd[i];
      if (s0 > 6 && Math.abs(s1 / s0 - k) > 0.25) continue;            // 块里有字有图：明暗起伏也得按 k 缩
      fit[i] = 1;
    }
    const comp = biggest(fit, cols, rows);
    if (comp.length < minTiles) continue;
    const bb = bboxOf(comp, cur), { x0, y0, x1, y1 } = bb.t;
    // 罩子范围里变了的块，大半得是「按 k 变暗」的（剩下的是弹窗本身和它的边）
    let changed = 0, holes = new Uint8Array(N);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * cols + x;
      if (Math.abs(prev.mean[i] - cur.mean[i]) >= 5 || Math.abs(prev.sd[i] - cur.sd[i]) >= 5) { changed++; if (!fit[i]) holes[i] = 1; }
    }
    const share = comp.length / Math.max(1, changed);
    if (share < 0.5) continue;
    // 弹窗：罩子范围里变了、又没按 k 变的那几团里挑——四周大半是罩子（被罩子围着）、里面平（弹窗底色是一整片，
    //   不像一直在变的视频、轮播图那样花）、靠罩子中间；至少 4 块
    let panel = null, panelMean = null, pc = [], bestScore = 0;
    const rcx = (x0 + x1 + 1) / 2, rcy = (y0 + y1 + 1) / 2, half = Math.hypot((x1 - x0 + 1) / 2, (y1 - y0 + 1) / 2) || 1;
    for (const g of groups(holes, cols, rows)) {
      if (g.length < 4) continue;
      const pb = bboxOf(g, cur);
      let ring = 0, rf = 0;
      for (let y = pb.t.y0 - 1; y <= pb.t.y1 + 1; y++) for (let x = pb.t.x0 - 1; x <= pb.t.x1 + 1; x++) {
        if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
        if (x >= pb.t.x0 && x <= pb.t.x1 && y >= pb.t.y0 && y <= pb.t.y1) continue;
        ring++; if (fit[y * cols + x]) rf++;
      }
      const enclosed = ring ? rf / ring : 0; if (enclosed < 0.35) continue;
      const flat = median(g.map((i) => cur.sd[i])) < 40 ? 1 : 0.3;
      const cx = (pb.t.x0 + pb.t.x1 + 1) / 2, cy = (pb.t.y0 + pb.t.y1 + 1) / 2, central = Math.max(0.25, 1 - Math.hypot(cx - rcx, cy - rcy) / half);
      const sc = Math.sqrt(g.length) * enclosed * flat * central;
      if (sc > bestScore) { bestScore = sc; pc = g; panel = { x: pb.x, y: pb.y, w: pb.w, h: pb.h }; }
    }
    if (panel) panelMean = pc.map((i) => [i, cur.mean[i]]);
    // 没有弹窗、罩子底下又几乎全是空白（没有字、没有图跟着按比例变）：多半是换成了一个深色的空页面，不算罩子
    if (!panel && comp.filter((i) => prev.sd[i] > 6).length < comp.length * 0.15) continue;
    const cand = { mode, k: Math.round(k * 1000) / 1000, rect: { x: bb.x, y: bb.y, w: bb.w, h: bb.h }, panel, tiles: comp, panelTiles: panel ? pc : [], panelMean, fit: Math.round(share * 100) / 100 };
    if (!best || comp.length > best.tiles.length) best = cand;
  }
  return best;
}

// ---------- 弹窗的边按像素对准：格子只准到 32 像素，弹窗边上一排背景里的字会被算进弹窗 ----------
//   弹窗和罩子之间是一条又长又直的明暗台阶：在格子边界上下（左右）一格之内，找整条边上台阶最陡、方向一致的那一行（列）
function refine(img, r, tile = 32) {
  if (!img || !r || r.w < 24 || r.h < 24) return r;
  const W = img.w, H = img.h, d = img.data, L = (x, y) => lumOf(d, (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4);
  const xs = [], ys = [];
  for (let x = Math.round(r.x + r.w * 0.15); x < r.x + r.w * 0.85; x += 3) xs.push(x);
  for (let y = Math.round(r.y + r.h * 0.15); y < r.y + r.h * 0.85; y += 3) ys.push(y);
  if (xs.length < 4 || ys.length < 4) return r;
  // 弹窗比罩子亮还是暗：里面一圈和外面一圈比
  let inS = 0, outS = 0, n = 0;
  for (const x of xs) { inS += L(x, r.y + Math.round(r.h / 2)); outS += L(x, r.y - Math.round(tile * 0.75)) + L(x, r.y + r.h + Math.round(tile * 0.75)); n++; }
  const sgn = inS / n >= outS / (2 * n) ? 1 : -1;
  const rowStep = (y) => { let s = 0; for (const x of xs) s += L(x, y) - L(x, y - 1); return s / xs.length; };
  const colStep = (x) => { let s = 0; for (const y of ys) s += L(x, y) - L(x - 1, y); return s / ys.length; };
  const best = (lo, hi, f, sign) => { let b = null, bv = 10; for (let v = Math.max(1, Math.round(lo)); v <= Math.round(hi); v++) { const e = f(v) * sign; if (e > bv) { bv = e; b = v; } } return b; };
  const top = best(r.y - tile, r.y + tile, rowStep, sgn), bot = best(r.y + r.h - tile, r.y + r.h + tile, rowStep, -sgn);
  const left = best(r.x - tile, r.x + tile, colStep, sgn), right = best(r.x + r.w - tile, r.x + r.w + tile, colStep, -sgn);
  const x0 = left != null ? left : r.x, y0 = top != null ? top : r.y, x1 = right != null ? right : r.x + r.w, y1 = bot != null ? bot : r.y + r.h;
  if (x1 - x0 < 24 || y1 - y0 < 24) return r;
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---------- 后面几眼弹窗还在：弹窗那团里一直在变的块（罩子底下还在放的视频、动图）不是弹窗，剔掉、重新框 ----------
//   头一眼只有两张图，分不出「弹窗」和「紧挨着它、一直在变的东西」；第二眼一比就分得出：弹窗是不动的
function settlePanel(ov, cur) {
  if (!ov || !ov.panelMean || ov.panelMean.length < 4 || !cur) return false;
  const keep = ov.panelMean.filter(([i, m]) => Math.abs(cur.mean[i] - m) <= 8);
  if (keep.length === ov.panelMean.length || keep.length < 4) return false;
  const on = new Uint8Array(cur.cols * cur.rows); for (const [i] of keep) on[i] = 1;
  const g = biggest(on, cur.cols, cur.rows); if (g.length < 4) return false;
  const pb = bboxOf(g, cur), was = new Map(ov.panelMean);
  ov.panel = { x: pb.x, y: pb.y, w: pb.w, h: pb.h };
  ov.panelMean = g.map((i) => [i, was.get(i)]);
  ov.panelTiles = g;
  return true;
}

// ---------- 罩子还在不在：base 是罩子出现以前那一眼，ov 是 scrim() 找到的，cur 是现在 ----------
function still(ov, cur, base) {
  if (!ov || !cur) return false;
  if (base && base.cols === cur.cols && base.rows === cur.rows) {
    const v = ov.mode === "dark" ? (m) => m : (m) => 255 - m, tol = 0.08 + 0.04 * ov.k;
    let n = 0, ok = 0;
    const step = Math.max(1, Math.floor(ov.tiles.length / 240));
    for (let j = 0; j < ov.tiles.length; j += step) {
      const i = ov.tiles[j], a = v(base.mean[i]); if (a < 24) continue;
      n++; if (Math.abs(v(cur.mean[i]) / a - ov.k) <= tol) ok++;
    }
    if (n >= 6 && ok / n >= 0.6) return true;
  }
  // 罩子底下的东西变了（列表刷新）也不要紧：弹窗那块还是原样 → 还在
  if (ov.panelMean && ov.panelMean.length) {
    let ok = 0; for (const [i, m] of ov.panelMean) if (Math.abs(cur.mean[i] - m) <= 8) ok++;
    if (ok / ov.panelMean.length >= 0.7) return true;
  }
  return false;
}

// ---------- 字的颜色 ----------
//   一个字块：底色 = 块里最多的那种亮度（字块里底子占大半）；笔画 = 和底色差得最多的那一半像素
//   返回 { ink:[r,g,b], bg:[r,g,b], c: 对比度 0..1, chroma: 0..1, hue: 0..360 }
function ink(img, box) {
  if (!img || !box || box.w < 4 || box.h < 4) return null;
  const W = img.w, H = img.h, d = img.data;
  const x0 = Math.max(0, Math.round(box.x)), y0 = Math.max(0, Math.round(box.y)), x1 = Math.min(W, Math.round(box.x + box.w)), y1 = Math.min(H, Math.round(box.y + box.h));
  if (x1 - x0 < 3 || y1 - y0 < 3) return null;
  const step = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 360)));   // 一段字取三四百个点就够
  const L = [], C = [];
  for (let y = y0; y < y1; y += step) for (let x = x0; x < x1; x += step) { const i = (y * W + x) * 4; L.push(lumOf(d, i)); C.push(i); }
  if (L.length < 8) return null;
  // 底色：亮度分 16 档，人数最多的那档
  const hist = new Array(16).fill(0); for (const v of L) hist[v >> 4]++;
  let mb = 0; for (let b = 1; b < 16; b++) if (hist[b] > hist[mb]) mb = b;
  const bgIdx = []; for (let j = 0; j < L.length; j++) if (L[j] >> 4 === mb) bgIdx.push(j);
  const bgL = median(bgIdx.map((j) => L[j]));
  const dev = L.map((v) => Math.abs(v - bgL)), maxDev = Math.max(...dev);
  if (maxDev < 18) return null;                                   // 一片平的：不是字
  const inkIdx = []; for (let j = 0; j < L.length; j++) if (dev[j] >= Math.max(18, maxDev * 0.5)) inkIdx.push(j);
  const ch = (idx, k) => median(idx.map((j) => d[C[j] + k]));
  const ink3 = [ch(inkIdx, 2), ch(inkIdx, 1), ch(inkIdx, 0)], bg3 = [ch(bgIdx, 2), ch(bgIdx, 1), ch(bgIdx, 0)];
  const lInk = (ink3[0] * 77 + ink3[1] * 150 + ink3[2] * 29) / 256, lBg = (bg3[0] * 77 + bg3[1] * 150 + bg3[2] * 29) / 256;
  const mx = Math.max(...ink3), mn = Math.min(...ink3), chroma = (mx - mn) / 255;
  let hue = 0;
  if (mx > mn) { const [r, g, b] = ink3; hue = mx === r ? ((g - b) / (mx - mn)) * 60 : mx === g ? (2 + (b - r) / (mx - mn)) * 60 : (4 + (r - g) / (mx - mn)) * 60; if (hue < 0) hue += 360; }
  return { ink: ink3.map(Math.round), bg: bg3.map(Math.round), c: Math.round((Math.abs(lInk - lBg) / 255) * 1000) / 1000, chroma: Math.round(chroma * 1000) / 1000, hue: Math.round(hue) };
}
const HUES = [[20, "红"], [45, "橙"], [70, "黄"], [165, "绿"], [195, "青"], [255, "蓝"], [295, "紫"], [340, "粉"], [361, "红"]];
const hueName = (h) => { for (const [lim, n] of HUES) if (h < lim) return n; return ""; };

// 一批字块定颜色：e.tone = "gray"（灰字）/ "color"（彩色字，e.hue 是颜色名）/ ""（正常）；e.ink 留着原始数据
//   skip(e)：罩子底下的不重算（被罩暗了，颜色不准）——保留以前算的
function tones(img, els, area, skip) {
  const info = [];
  for (const e of els) {
    if (!e || !e.box || !(e.kind === "text" || e.label) || e.kind === "input" || e.kind === "combo") continue;   // 输入框里的灰字是提示语，不算
    if (area && !(e.box.x + e.box.w / 2 >= area.x && e.box.x + e.box.w / 2 <= area.x + area.w && e.box.y + e.box.h / 2 >= area.y && e.box.y + e.box.h / 2 <= area.y + area.h)) continue;
    if (skip && skip(e)) continue;
    if (e.kind !== "text" && e.box.h > 60) continue;              // 大块（卡片、图）不是一行字
    const t = ink(img, e.box); if (t) info.push([e, t]);
  }
  // 这个窗口里「正常的字」有多清楚：没颜色的字里第 80% 那个的对比度
  const cs = info.filter(([, t]) => t.chroma < 0.12).map(([, t]) => t.c).sort((a, b) => a - b);
  const ref = cs.length >= 3 ? cs[Math.floor(cs.length * 0.8)] : 0.75;
  for (const [e, t] of info) {
    e.ink = t;
    if (t.chroma >= 0.25 && t.c >= 0.12) { e.tone = "color"; e.hue = hueName(t.hue); }
    else if (t.c < Math.max(0.12, ref * 0.62)) { e.tone = "gray"; e.hue = ""; }
    else { e.tone = ""; e.hue = ""; }
  }
  // 灰得有意思：同一列（左边对齐）里有灰有不灰——只有这种才在说明里点出来（歌手名一整列都是灰的，不用说）
  const cols = new Map();
  for (const [e] of info) { const k = Math.round(e.box.x / 24); if (!cols.has(k)) cols.set(k, []); cols.get(k).push(e); }
  //   表头那一个灰的（「歌曲」「歌手」）不算：灰的、不灰的都得有两个以上；彩色的一个就够（正在放的、选中的那一行）
  for (const [, g] of cols) {
    const nG = g.filter((e) => e.tone === "gray").length, nN = g.filter((e) => !e.tone).length, nC = g.filter((e) => e.tone === "color").length;
    for (const e of g) e.toneNote = g.length >= 3 && ((e.tone === "gray" && nG >= 2 && nN + nC >= 2) || (e.tone === "color" && nC <= 2 && nN + nG >= 2));
  }
  return { ref: Math.round(ref * 1000) / 1000, n: info.length };
}

// ---------- 弹窗里哪个像关闭：写着 × / 关闭 的；没有就是右上角又小的那个 ----------
const CLOSEISH = /^(×|x|✕|✖|╳|关闭|close)$/i;
function closeOf(panel, els) {
  if (!panel) return null;
  const inP = els.filter((e) => e.box && e.box.x + e.box.w / 2 >= panel.x && e.box.x + e.box.w / 2 <= panel.x + panel.w && e.box.y + e.box.h / 2 >= panel.y && e.box.y + e.box.h / 2 <= panel.y + panel.h);
  const named = inP.find((e) => CLOSEISH.test(String(e.label || e.name || "").trim()));
  if (named) return named;
  const corner = { x: panel.x + panel.w, y: panel.y };
  const small = inP.filter((e) => e.box.w <= 48 && e.box.h <= 48 && e.box.x + e.box.w / 2 > panel.x + panel.w * 0.7 && e.box.y + e.box.h / 2 < panel.y + panel.h * 0.4);
  small.sort((a, b) => Math.hypot(a.box.x + a.box.w - corner.x, a.box.y - corner.y) - Math.hypot(b.box.x + b.box.w - corner.x, b.box.y - corner.y));
  return small[0] || null;
}

module.exports = { grid, scrim, refine, settlePanel, still, ink, tones, closeOf, hueName, CLOSEISH };
