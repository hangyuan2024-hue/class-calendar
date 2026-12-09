// 世界引擎 lg-world 1.1.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 结构层：把一块画面拆成「面」（底色、面板、按钮这些成片的颜色）和「墨」（字、图标、图片、细线），
// 再把墨归成字行、图标、图片。只用像素，不用模型：
//   1. 逐行切「段」：相邻像素颜色几乎一样就连成一段；长段是面，短段是墨
//   2. 上下相邻、颜色一样的长段并成连通的面；按每行的左右端点量它方不方正（里面有字、有洞不影响）
//   3. 方正的面是形状（面板 / 控件）：圆角从缺掉的角的面积算，再看边框、渐变
//   4. 墨：去掉形状边缘的抗锯齿过渡色和边框，剩下的按 3 像素以内相邻聚成块，一块里有空行就按行切开，
//      再把同一条基线上、间隔不超过字高的块连成一行字；行首行尾的方块离得远就是图标
// 颜色阈值按「截屏里的界面是纯色」定：白 #FFFFFF 和浅灰 #F3F4F6 这种设计上常见的细差别也分得开。
const { cdist, iou: U_iou } = require("./lgw-util");

const CHAIN = 6;       // 相邻两像素差这么多以内算同一段（|dr|+|dg|+|db|），渐变每像素只差一两级，照样连得上
const VJOIN = 8;       // 上下两段的平均色差这么多以内并成一块面
const FLAT = 6;        // 段长到这么多算「面」

// 工作区：每次切段用到的大数组留着下次再用（整屏一帧上百万段，每帧新开会让垃圾回收卡住几百毫秒）
const POOL = new Map();
function pool(name, T, n) {
  let a = POOL.get(name);
  if (!a || a.length < n) { a = new T(Math.max(n, a ? a.length * 2 : 0, 4096)); POOL.set(name, a); }
  return a;
}

function segment(cv, R, opt = {}) {
  const W = cv.w, p = cv.px, x0r = R.x, y0r = R.y, x1r = R.x + R.w, y1r = R.y + R.h;
  // 被区域切开：碰到了区域的某条边，而那条边不是屏幕的边（屏幕边上的东西本来就到头了）
  const touches = (k) => (k.x0 <= x0r && x0r > 0) || (k.y0 <= y0r && y0r > 0) || (k.x1 >= x1r && x1r < cv.w) || (k.y1 >= y1r && y1r < cv.h);
  // ---- 1. 切段 ----
  let cap = Math.max(1024, R.h * 32), n = 0;
  cap = Math.max(cap, (POOL.get("RY") || []).length);
  let RY = pool("RY", Int32Array, cap), RX0 = pool("RX0", Int32Array, cap), RX1 = pool("RX1", Int32Array, cap), SR = pool("SR", Int32Array, cap), SG = pool("SG", Int32Array, cap), SB = pool("SB", Int32Array, cap);
  cap = RY.length;
  const rowStart = pool("rowStart", Int32Array, R.h + 1);
  const growTo = (m) => {
    const g = (name, A) => { const B = new Int32Array(m); B.set(A); POOL.set(name, B); return B; };
    RY = g("RY", RY); RX0 = g("RX0", RX0); RX1 = g("RX1", RX1); SR = g("SR", SR); SG = g("SG", SG); SB = g("SB", SB); cap = m;
  };
  for (let y = y0r; y < y1r; y++) {
    rowStart[y - y0r] = n;
    let o = (y * W + x0r) * 4, sx = x0r, r = p[o], g = p[o + 1], b = p[o + 2], sr = r, sg = g, sb = b, r0 = r, g0 = g, b0 = b;
    for (let x = x0r + 1; x <= x1r; x++) {
      o += 4;
      if (x < x1r) {
        const r2 = p[o], g2 = p[o + 1], b2 = p[o + 2];
        // 和前一个像素接近，而且四个像素以内没走太远（渐变每像素只走一点点；抗锯齿的过渡两三个像素就从一种颜色走到另一种，要断开）
        const ob = x - sx >= 4 ? o - 16 : -1, rb = ob >= 0 ? p[ob] : r0, gb = ob >= 0 ? p[ob + 1] : g0, bb = ob >= 0 ? p[ob + 2] : b0;
        if (Math.abs(r2 - r) + Math.abs(g2 - g) + Math.abs(b2 - b) <= CHAIN && Math.abs(r2 - rb) + Math.abs(g2 - gb) + Math.abs(b2 - bb) <= 16) { r = r2; g = g2; b = b2; sr += r2; sg += g2; sb += b2; continue; }
        if (n === cap) growTo(cap * 2);
        RY[n] = y; RX0[n] = sx; RX1[n] = x; SR[n] = sr; SG[n] = sg; SB[n] = sb; n++;
        sx = x; r = r2; g = g2; b = b2; sr = r2; sg = g2; sb = b2; r0 = r2; g0 = g2; b0 = b2;
      } else {
        if (n === cap) growTo(cap * 2);
        RY[n] = y; RX0[n] = sx; RX1[n] = x; SR[n] = sr; SG[n] = sg; SB[n] = sb; n++;
      }
    }
  }
  rowStart[R.h] = n;
  const MR = pool("MR", Float32Array, n), MG = pool("MG", Float32Array, n), MB = pool("MB", Float32Array, n);
  for (let i = 0; i < n; i++) { const L = RX1[i] - RX0[i]; MR[i] = SR[i] / L; MG[i] = SG[i] / L; MB[i] = SB[i] / L; }
  const len = (i) => RX1[i] - RX0[i];

  // ---- 2. 面：上下相邻、颜色一样的长段并起来 ----
  const par = pool("par", Int32Array, n), flatR = pool("flatR", Uint8Array, n), RN = pool("RN", Float64Array, n), RRs = pool("RRs", Float64Array, n), RGs = pool("RGs", Float64Array, n), RBs = pool("RBs", Float64Array, n);
  for (let i = 0; i < n; i++) { par[i] = i; flatR[i] = RX1[i] - RX0[i] >= FLAT ? 1 : 0; RN[i] = RX1[i] - RX0[i]; RRs[i] = SR[i]; RGs[i] = SG[i]; RBs[i] = SB[i]; }
  const find = (i) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  for (let yy = 1; yy < R.h; yy++) {
    let i = rowStart[yy - 1], j = rowStart[yy];
    const ie = rowStart[yy], je = rowStart[yy + 1];
    while (i < ie && j < je) {
      // 颜色一样就并（短段也并：被图标、圆钮挤窄的那一截面要挂上去，面的轮廓才完整；只由短段组成的不算面）
      if (RX0[i] < RX1[j] && RX0[j] < RX1[i]) {
        // 比交叠那一段正中上下两个像素（不比两段的平均色：渐变里长短不同的段平均色差很多，挨着的像素却一样）
        const xm = (Math.max(RX0[i], RX0[j]) + Math.min(RX1[i], RX1[j])) >> 1, o1 = ((yy + y0r - 1) * W + xm) * 4, o2 = o1 + W * 4;
        if (Math.abs(p[o1] - p[o2]) + Math.abs(p[o1 + 1] - p[o2 + 1]) + Math.abs(p[o1 + 2] - p[o2 + 2]) <= VJOIN && Math.abs(MR[i] - MR[j]) + Math.abs(MG[i] - MG[j]) + Math.abs(MB[i] - MB[j]) <= 3 * VJOIN + Math.abs(len(i) - len(j)) * 0.5) {
          const a = find(i), b = find(j);
          // 两块已经成形的面不经由短段（圆角上的抗锯齿过渡）连起来：只有长段和长段直接相接才并两块面；
          // 两块都已经不小了（各 200 像素以上），平均色还得几乎一样——白卡片和浅灰底中间那一行过渡色不能把它俩连成一块
          const big = RN[a] >= 200 && RN[b] >= 200, ca = (x, k) => x[k] / RN[k];
          const differ = big && Math.abs(ca(RRs, a) - ca(RRs, b)) + Math.abs(ca(RGs, a) - ca(RGs, b)) + Math.abs(ca(RBs, a) - ca(RBs, b)) > 8;
          if (a !== b && !differ && !(flatR[a] && flatR[b] && (len(i) < FLAT || len(j) < FLAT))) {
            const r = Math.min(a, b), q = Math.max(a, b); par[q] = r; flatR[r] = flatR[a] | flatR[b];
            RN[r] = RN[a] + RN[b]; RRs[r] = RRs[a] + RRs[b]; RGs[r] = RGs[a] + RGs[b]; RBs[r] = RBs[a] + RBs[b];
          }
        }
      }
      if (RX1[i] < RX1[j]) i++; else j++;
    }
  }
  const comp = pool("comp", Int32Array, n).fill(-1, 0, n), C = [], hasFlat = pool("hasFlat", Uint8Array, n).fill(0, 0, n);
  for (let i = 0; i < n; i++) if (len(i) >= FLAT) hasFlat[find(i)] = 1;
  for (let i = 0; i < n; i++) {
    const root = find(i);
    if (!hasFlat[root]) continue;
    let c = comp[root];
    if (c < 0) { c = comp[root] = C.length; C.push({ x0: RX0[i], y0: RY[i], x1: RX1[i], y1: RY[i] + 1, area: 0, r: 0, g: 0, b: 0, runs: [] }); }
    comp[i] = c;
    const k = C[c];
    if (RX0[i] < k.x0) k.x0 = RX0[i]; if (RX1[i] > k.x1) k.x1 = RX1[i]; if (RY[i] + 1 > k.y1) k.y1 = RY[i] + 1;
    k.area += len(i); k.r += SR[i]; k.g += SG[i]; k.b += SB[i]; k.runs.push(i);
  }
  for (const k of C) measure(k);
  // 被一条横贯的高亮行（选中的列表项、分组标题条）切成上下两截的同一块面板：并回一块，那一条是装在它里面的东西
  for (let a = 0; a < C.length; a++) {
    const A = C[a]; if (!A || A.dead || A.w < 40) continue;
    for (let b = 0; b < C.length; b++) {
      const B = C[b]; if (b === a || !B || B.dead || Math.abs(A.x0 - B.x0) > 1 || Math.abs(A.x1 - B.x1) > 1 || B.y0 < A.y1 || B.y0 - A.y1 > 240) continue;
      if (cdist(A.color[0], A.color[1], A.color[2], B.color[0], B.color[1], B.color[2]) > 10) continue;
      const band = C.find((M) => M !== A && M !== B && !M.dead && Math.abs(M.x0 - A.x0) <= 1 && Math.abs(M.x1 - A.x1) <= 1 && M.y0 <= A.y1 + 1 && M.y1 >= B.y0 - 1);
      if (!band) continue;
      for (const i of B.runs) comp[i] = a;
      A.bridged = (A.bridged || 0) + A.w * (B.y0 - A.y1);   // 中间那条的面积算进轮廓（量方不方正时不算缺）
      A.runs.push(...B.runs); A.area += B.area; A.r += B.r; A.g += B.g; A.b += B.b; A.y1 = B.y1; A.x0 = Math.min(A.x0, B.x0); A.x1 = Math.max(A.x1, B.x1);
      B.dead = true;
      measure(A);
    }
  }
  function measure(k) {
    k.w = k.x1 - k.x0; k.h = k.y1 - k.y0; k.color = [k.r / k.area, k.g / k.area, k.b / k.area].map(Math.round);
    // 按每行最左、最右端点围起来的面积：里面的字、图标是洞，不影响「方不方正」
    let ext = 0, full = 0, row = -1, lo = 0, hi = 0, tc = [0, 0, 0], tn = 0, bc = [0, 0, 0], bn = 0, lc = [0, 0, 0], rc = [0, 0, 0], ln = 0;
    const small = k.w <= 64 && k.h <= 64, prof = small ? new Float32Array(k.h) : null;     // 小块记下每行的宽度（看是不是圆）
    const LO = new Int32Array(k.h).fill(-1), HI = new Int32Array(k.h);                    // 每行的左右端点（量圆角）
    const flush = () => { if (row < 0) return; ext += hi - lo; if (hi - lo >= 0.9 * k.w) full++; if (prof) prof[row - k.y0] = hi - lo; LO[row - k.y0] = lo; HI[row - k.y0] = hi; };
    for (const i of k.runs) {
      if (RY[i] !== row) { flush(); row = RY[i]; lo = RX0[i]; hi = RX1[i]; } else { if (RX0[i] < lo) lo = RX0[i]; if (RX1[i] > hi) hi = RX1[i]; }
      const L = len(i);
      if (RY[i] <= k.y0 + 1) { tc[0] += SR[i]; tc[1] += SG[i]; tc[2] += SB[i]; tn += L; }
      if (RY[i] >= k.y1 - 2) { bc[0] += SR[i]; bc[1] += SG[i]; bc[2] += SB[i]; bn += L; }
      if (RX0[i] <= k.x0 + 1 || RX1[i] >= k.x1 - 1) { const lo2 = (RY[i] * W + RX0[i]) * 4, ro = (RY[i] * W + RX1[i] - 1) * 4; lc[0] += p[lo2]; lc[1] += p[lo2 + 1]; lc[2] += p[lo2 + 2]; rc[0] += p[ro]; rc[1] += p[ro + 1]; rc[2] += p[ro + 2]; ln++; }
    }
    flush();
    k.ext = Math.min(1, (ext + (k.bridged || 0)) / (k.w * k.h)); k.full = full / k.h;
    // 圆角：四个角各自缺掉的面积（每行端点离外接框边多远，加起来），一个圆角缺 (1-π/4)r²；取中间两个角的平均（一个角被别的东西挡了也不受影响）
    const half = Math.floor(Math.min(k.h, k.w, 128) / 2), miss = [0, 0, 0, 0];
    for (let j = 0; j < half; j++) {
      const a = j, b = k.h - 1 - j;                          // 没有段的行（被高亮条隔开的那几行）不算缺
      if (LO[a] >= 0) { miss[0] += Math.min(half, LO[a] - k.x0); miss[1] += Math.min(half, k.x1 - HI[a]); }
      if (LO[b] >= 0) { miss[2] += Math.min(half, LO[b] - k.x0); miss[3] += Math.min(half, k.x1 - HI[b]); }
    }
    miss.sort((x, y) => x - y);
    k.radius = Math.sqrt(((miss[1] + miss[2]) / 2) / (1 - Math.PI / 4));
    // 圆度：每行的宽度和同样大小的圆（椭圆）该有的宽度差多少
    if (prof) { let e2 = 0; for (let j = 0; j < k.h; j++) { const u = (j + 0.5 - k.h / 2) / (k.h / 2); e2 += Math.abs(prof[j] - k.w * Math.sqrt(Math.max(0, 1 - u * u))); } k.circ = e2 / (k.h * k.w); }
    k.top = tn ? tc.map((v) => v / tn) : k.color; k.bot = bn ? bc.map((v) => v / bn) : k.color;
    k.left = ln ? lc.map((v) => v / ln) : k.color; k.right = ln ? rc.map((v) => v / ln) : k.color;
    k.edge = k.x0 <= x0r || k.y0 <= y0r || k.x1 >= x1r || k.y1 >= y1r;    // 碰到区域的边
    k.touch = touches(k);                                                // 被区域切开了（碰到的边不是屏幕边）
  }
  // ---- 底色：碰到区域边的最大一块（增量时优先选和已知底色一样的）----
  //   按贴着区域边的长度挑（侧栏只贴左上下三条短边，主底色贴的边长得多）
  let bg = -1, bgScore = -1;
  for (let c = 0; c < C.length; c++) {
    const k = C[c]; if (!k.edge || k.dead) continue;
    let el = 0;
    for (const i of k.runs) { if (RY[i] === y0r || RY[i] === y1r - 1) el += len(i); if (RX0[i] === x0r) el++; if (RX1[i] === x1r) el++; }
    const sc = (el + k.area / Math.max(R.w, R.h)) * (opt.bg && cdist(k.color[0], k.color[1], k.color[2], opt.bg[0], opt.bg[1], opt.bg[2]) < 20 ? 4 : 1);
    if (sc > bgScore) { bg = c; bgScore = sc; }
  }
  const bgc = bg >= 0 ? C[bg].color : opt.bg || [255, 255, 255];

  // ---- 3. 方正的面是形状 ----
  // 方正：按行端点围出来的面积占外接框 75% 以上（圆角、药丸、圆都在里面），而且大部分行是满宽的，或者整体接近圆
  //   实心：自己的像素占围出来的面积 60% 以上；够大的（≥20）可以空一些（开关里有圆钮、面板里一排排字）。笔画围成的「口」不算
  const boxy = (k) => {
    if (!(k.area >= 64 && ((k.w >= 8 && k.h >= 8) || (Math.min(k.w, k.h) >= 3 && Math.max(k.w, k.h) >= 40)))) return false;   // 细长条（滑块的槽、进度条）也算
    // 圆：每行宽度贴着圆的轮廓走（边上的抗锯齿像素不算在里面，所以面积比 π/4 小一点）
    const round = Math.abs(k.w - k.h) <= 2 && k.ext >= 0.64 && k.circ != null && k.circ <= 0.12;
    if (!round && !(k.ext >= 0.74 && (k.full >= 0.5 || k.ext >= 0.86))) return false;
    const solid = k.area / (k.ext * k.w * k.h);
    // 小的要实心（勾选框、圆钮、色块）；大的可以空（按钮里有字、面板里有内容）
    if (k.w * k.h >= 0.02 * R.w * R.h) return solid >= 0.1;           // 大面板里装满了卡片、内容，自己的像素可以很少
    return Math.min(k.w, k.h) >= 20 ? solid >= 0.3 : solid >= 0.85;
  };
  const items = [], shapes = [], dropComp = new Uint8Array(C.length);
  function hole(k) {
    const c = k.color, lim = Math.max(4, Math.round(0.6 * Math.min(k.w, k.h))), cx = (k.x0 + k.x1) >> 1, cy = (k.y0 + k.y1) >> 1;
    // 四个方向往外走：都先碰到别的颜色、走过 2 格以上又回到它的颜色，而且左右、上下的圈差不多厚（洞在正中）
    const t = [];
    for (const [x, y, dx, dy] of [[k.x0 - 1, cy, -1, 0], [k.x1, cy, 1, 0], [cx, k.y0 - 1, 0, -1], [cx, k.y1, 0, 1]]) {
      let other = false, got = 0;
      for (let d = 0; d < lim; d++) {
        const xx = x + dx * d, yy = y + dy * d; if (xx < 0 || yy < 0 || xx >= cv.w || yy >= cv.h) break;
        const o = (yy * W + xx) * 4, near = cdist(p[o], p[o + 1], p[o + 2], c[0], c[1], c[2]) < 14;
        if (!near) other = true; else if (other) { got = d; break; }
      }
      if (!got) return false;
      t.push(got);
    }
    const even = (a, b) => Math.max(a, b) <= 2.5 * Math.min(a, b) + 1;
    return Math.min(...t) >= 2 && even(t[0], t[1]) && even(t[2], t[3]);
  }
  for (let c = 0; c < C.length; c++) {
    const k = C[c];
    if (k.dead) continue;
    // 整屏看时，底色那块方正的话也是一块面板（侧栏、主区哪个是「底」本来就是相对的）；不方正就只当屏幕的底色
    if (c === bg) { if (opt.whole && boxy(k) && k.w * k.h < 0.98 * R.w * R.h) { const s = shapeItem(cv, k, bgc, false); s.background = true; items.push(s); shapes.push(s); } continue; }
    const nearBg = cdist(k.color[0], k.color[1], k.color[2], bgc[0], bgc[1], bgc[2]) < 12;
    if (Math.max(k.w, k.h) <= 32 && !k.touch && hole(k)) { dropComp[c] = 2; continue; }   // 小块被一圈别的颜色围着、圈外又是它的颜色：图标、字里的洞
    if (k.h <= 2 && !k.touch && k.y0 > 0 && k.y1 < cv.h) {                                  // 一两行高、颜色介于上下之间：抗锯齿的边
      const xm = (k.x0 + k.x1) >> 1, a = ((k.y0 - 1) * W + xm) * 4, b = (k.y1 * W + xm) * 4;
      if (between(p[a], p[a + 1], p[a + 2], k.color[0], k.color[1], k.color[2], p[b], p[b + 1], p[b + 2])) { dropComp[c] = 2; continue; }
    }
    if (boxy(k) && !(nearBg && k.edge)) { const s = shapeItem(cv, k, bgc, k.touch); items.push(s); shapes.push(s); continue; }
    if (k.h <= 3 && k.w >= 24 && !k.touch) { const ln = hline(cv, k); if (ln) { items.push(ln); continue; } dropComp[c] = 2; continue; }
    // 1 = 当墨（字的粗笔画、图标的实心部分；和底色一样的白字在蓝按钮上也是墨）；2 = 连着区域边的底色碎片，丢掉
    dropComp[c] = nearBg && k.edge ? 2 : 1;
  }

  // 空心的形状：里面有一大块和它外面一样颜色的面——那是描边（图标的圆环、方框，或者带粗边框的卡片），里面那块是洞
  for (const s of shapes) {
    if (s.kind !== "shape") continue;
    const out = outside(cv, s.box, bgc);
    for (const h of shapes) {
      if (h === s || h.kind !== "shape" || !(h.box.x > s.box.x && h.box.y > s.box.y && h.box.x + h.box.w < s.box.x + s.box.w && h.box.y + h.box.h < s.box.y + s.box.h)) continue;
      if (h.box.w * h.box.h < 0.2 * s.box.w * s.box.h || cdist(h.style.fill[0], h.style.fill[1], h.style.fill[2], out[0], out[1], out[2]) >= 12) continue;
      // 洞在正中、四周一样厚（圆环、方框、粗边框的卡片）；偏在一边的、四周厚薄不一的是装在里面的东西（开关的圆钮、面板里的输入框）
      const th = [h.box.x - s.box.x, s.box.x + s.box.w - h.box.x - h.box.w, h.box.y - s.box.y, s.box.y + s.box.h - h.box.y - h.box.h];
      if (Math.max(...th) > 2 * Math.min(...th) + 2 || Math.max(...th) > 0.3 * Math.min(s.box.w, s.box.h) + 2) continue;
      h.kind = "hole";
      if (Math.max(s.box.w, s.box.h) <= 48) s.kind = "outline";        // 小的：图标
      else { s.style.border = { color: s.style.fill, width: Math.max(1, Math.round(Math.min(h.box.x - s.box.x, h.box.y - s.box.y))) }; s.style.fill = h.style.fill; }
    }
  }
  // 进度条：两段细条左右紧挨、等高，左边是走过的（强调色），右边是没走的（底槽）——合成一个，带进度值
  for (const a of shapes) for (const b of shapes) {
    if (a === b || a.kind !== "shape" || b.kind !== "shape" || a.box.h > 14 || Math.abs(a.box.y - b.box.y) > 1 || Math.abs(a.box.h - b.box.h) > 1) continue;
    if (!(a.box.x < b.box.x && a.box.x + a.box.w >= b.box.x - 2 && a.box.x + a.box.w <= b.box.x + 3 && a.box.w >= 4 && b.box.w >= 4)) continue;
    const x = a.box.x, w = b.box.x + b.box.w - x;
    b.box = { x, y: Math.min(a.box.y, b.box.y), w, h: Math.max(a.box.h, b.box.h) };
    b.style = { ...b.style, accent: a.style.fill, shape: a.style.shape === "pill" || b.style.shape === "pill" ? "pill" : b.style.shape, radius: Math.max(a.style.radius, b.style.radius) };
    b.value = Math.round((a.box.w / w) * 1000) / 1000; a.kind = "absorbed";
  }
  // 滑块：一条细槽被圆钮隔成左右两截（或者钮压在槽上）：两截并成一条槽，值是钮的中心在槽上的位置
  for (const a of shapes) for (const b of shapes) {
    if (a === b || a.kind !== "shape" || b.kind !== "shape" || a.box.h > 12 || Math.abs(a.box.y - b.box.y) > 1 || Math.abs(a.box.h - b.box.h) > 1 || !(a.box.x < b.box.x)) continue;
    const gap = b.box.x - (a.box.x + a.box.w);
    if (gap < 4 || gap > 40) continue;
    const cy = a.box.y + a.box.h / 2;
    const knob = shapes.find((k) => k !== a && k !== b && Math.abs(k.box.y + k.box.h / 2 - cy) <= 3 && k.box.x <= a.box.x + a.box.w + 2 && k.box.x + k.box.w >= b.box.x - 2 && k.box.h > a.box.h);
    if (!knob) continue;
    const x = a.box.x, w = b.box.x + b.box.w - x;
    b.box = { x, y: Math.min(a.box.y, b.box.y), w, h: Math.max(a.box.h, b.box.h) };
    b.style = { ...b.style, ...(cdist(a.style.fill[0], a.style.fill[1], a.style.fill[2], b.style.fill[0], b.style.fill[1], b.style.fill[2]) > 30 ? { accent: a.style.fill } : {}), radius: Math.max(a.style.radius, b.style.radius) };
    b.value = Math.round(((knob.box.x + knob.box.w / 2 - x) / w) * 1000) / 1000; b.slider = true; a.kind = "absorbed";
  }
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "hole" || it.kind === "absorbed") { items.splice(i, 1); continue; }
    // 小的实心形状、描边的小形状没有更多结构：是图标（圆点、圆钮、方块）
    if (it.kind === "outline" || (it.kind === "shape" && !it.style.border && Math.max(it.box.w, it.box.h) <= 28)) {
      it.density = it.kind === "outline" ? 0.5 : it.ext; it.kind = "icon"; it.parts = 1;
      it.style = { ink: it.style.fill, fill: outside(cv, it.box, bgc), shape: it.style.shape, radius: it.style.radius };
    }
  }

  // ---- 4. 墨 ----
  const ink = pool("ink", Uint8Array, n).fill(0, 0, n);
  for (let yy = 0; yy < R.h; yy++)
    for (let i = rowStart[yy]; i < rowStart[yy + 1]; i++) {
      if (comp[i] >= 0) { if (dropComp[comp[i]] === 1) ink[i] = 1; continue; }
      // 夹在两段之间、颜色也介于两者之间：抗锯齿的边，不是墨
      const a = i > rowStart[yy] ? i - 1 : -1, b = i + 1 < rowStart[yy + 1] ? i + 1 : -1;
      if (len(i) <= 2 && a >= 0 && b >= 0 && len(a) >= 3 && len(b) >= 3 && between(MR[a], MG[a], MB[a], MR[i], MG[i], MB[i], MR[b], MG[b], MB[b])) continue;
      // 上下方向的过渡色（形状的上沿、下沿）
      const y = RY[i], xm = (RX0[i] + RX1[i]) >> 1;
      if (y > 0 && y + 1 < cv.h) { const u = ((y - 1) * W + xm) * 4, d = ((y + 1) * W + xm) * 4; if (between(p[u], p[u + 1], p[u + 2], MR[i], MG[i], MB[i], p[d], p[d + 1], p[d + 2])) continue; }
      ink[i] = 1;
    }
  // 形状的边框、圆角边上的过渡色不是墨
  for (const s of shapes) {
    if (s.kind === "hole") continue;
    const f = s.kind === "icon" ? s.style.ink : s.style.fill, out = outside(cv, s.box, bgc, Math.max(3, (s.style.radius || 0) + 2)), bw = s.style.border ? s.style.border.width : 0, rr = Math.max(2, (s.style.radius || 0) + 1);
    const b = s.box, ya = Math.max(y0r, b.y - 1), yb = Math.min(y1r, b.y + b.h + 1);
    for (let y = ya; y < yb; y++) {
      const edgeRow = y < b.y + Math.max(bw, rr) || y >= b.y + b.h - Math.max(bw, rr);
      for (let i = rowStart[y - y0r]; i < rowStart[y - y0r + 1]; i++) {
        if (!ink[i] || RX1[i] < b.x - 1 || RX0[i] > b.x + b.w + 1) continue;
        const nearSide = RX0[i] <= b.x + Math.max(bw, rr) + 1 || RX1[i] >= b.x + b.w - Math.max(bw, rr) - 1;
        if (!edgeRow && !nearSide) continue;
        // 小的带边框形状（勾选框、单选，也可能是方块字里围出来的格子）先不吃掉边框——等认完字再定
        if (bw && s.style.border && Math.max(b.w, b.h) <= 32) continue;
        if (bw && s.style.border && cdist(MR[i], MG[i], MB[i], ...s.style.border.color) < 48) { ink[i] = 0; continue; }
        if (between(out[0], out[1], out[2], MR[i], MG[i], MB[i], f[0], f[1], f[2]) || (bw && between(...s.style.border.color, MR[i], MG[i], MB[i], f[0], f[1], f[2])) || (bw && between(out[0], out[1], out[2], MR[i], MG[i], MB[i], ...s.style.border.color))) ink[i] = 0;
      }
    }
  }
  // 边框的横边也会切出细横线：落在带边框的形状边上的线丢掉
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind !== "line") continue;
    if (shapes.some((s) => s.style.border && it.box.x >= s.box.x - 1 && it.box.x + it.box.w <= s.box.x + s.box.w + 1 && (Math.abs(it.box.y - s.box.y) <= s.style.border.width || Math.abs(it.box.y + it.box.h - s.box.y - s.box.h) <= s.style.border.width))) items.splice(i, 1);
  }

  // 墨段并成块（上下相邻、x 有交叠或斜着挨一格）
  const bpar = pool("bpar", Int32Array, n);
  for (let i = 0; i < n; i++) bpar[i] = i;
  const bfind = (i) => { while (bpar[i] !== i) { bpar[i] = bpar[bpar[i]]; i = bpar[i]; } return i; };
  for (let yy = 1; yy < R.h; yy++) {
    let i = rowStart[yy - 1], j = rowStart[yy];
    const ie = rowStart[yy], je = rowStart[yy + 1];
    while (i < ie && j < je) {
      if (ink[i] && ink[j] && RX0[i] <= RX1[j] && RX0[j] <= RX1[i]) { const a = bfind(i), b = bfind(j); if (a !== b) bpar[Math.max(a, b)] = Math.min(a, b); }
      if (RX1[i] < RX1[j]) i++; else j++;
    }
  }
  const bidx = pool("bidx", Int32Array, n).fill(-1, 0, n), B = [];
  for (let i = 0; i < n; i++) {
    if (!ink[i]) continue;
    const root = bfind(i);
    let c = bidx[root];
    if (c < 0) { c = bidx[root] = B.length; B.push({ x0: RX0[i], y0: RY[i], x1: RX1[i], y1: RY[i] + 1, px: 0, r: 0, g: 0, b: 0, cn: 0, sr: 0, sg: 0, sb: 0, sn: 0, runs: [] }); }
    bidx[i] = c;
    const k = B[c];
    if (RX0[i] < k.x0) k.x0 = RX0[i]; if (RX1[i] > k.x1) k.x1 = RX1[i]; if (RY[i] + 1 > k.y1) k.y1 = RY[i] + 1;
    k.px += len(i); k.runs.push(i);
    // 墨左右挨着的面：这块墨底下的颜色（字在白卡片上，底就是白，不是整屏的底色）
    for (const j of [i - 1, i + 1]) if (j >= 0 && j < n && RY[j] === RY[i] && !ink[j] && comp[j] >= 0) { const L2 = len(j); k.sr += MR[j] * L2; k.sg += MG[j] * L2; k.sb += MB[j] * L2; k.sn += L2; }
  }
  for (const k of B) {
    k.w = k.x1 - k.x0; k.h = k.y1 - k.y0;
    const sf = k.sn ? [k.sr / k.sn, k.sg / k.sn, k.sb / k.sn] : bgc;
    k.surf = sf;
    // 颜色只算真正的墨（和底一样的字缝、字里的空不算）；离底最远的那种颜色是这块墨的「墨色」
    for (const i of k.runs) {
      const dd = cdist(MR[i], MG[i], MB[i], sf[0], sf[1], sf[2]);
      if (dd >= 30) { k.r += SR[i]; k.g += SG[i]; k.b += SB[i]; k.cn += len(i); }
      if (dd > (k.inkD || 0)) { k.inkD = dd; k.ink = [MR[i], MG[i], MB[i]]; }
    }
    const d = k.cn || 1; k.c = [k.r / d, k.g / d, k.b / d];
  }

  // ---- 5. 块 → 行 ----
  // 5a. 3 像素以内相邻的块聚在一起（一个字的几笔、一个图标的几部分）
  const lines = [], rows0 = [];
  const pieces = cluster(B.filter((k) => !(k.w <= 3 && k.h >= 16 && k.px >= k.h * 0.8 && (lines.push(k), true))), 3, 3);
  // 5b. 一团里有整行空白就按行切开（挨得很近的两行字）
  const segs = [];
  for (const g of pieces) for (const s of splitRows(g)) segs.push(s);
  // 5c. 大块、密的（照片、视频）直接是图片，不参与连行；其余同一条基线上的块连成一行
  const rows = joinLine(segs.filter((g) => !(g.x1 - g.x0 >= 40 && g.y1 - g.y0 >= 40 && g.px / ((g.x1 - g.x0) * (g.y1 - g.y0)) >= 0.45 && rows0.push(g))));
  for (const k of lines) items.push({ kind: "line", box: { x: k.x0, y: k.y0, w: k.w, h: k.h }, style: { fill: k.c.map(Math.round) }, dir: "v", touch: touches(k) });
  for (const g of rows0.concat(rows)) {
    const box = { x: g.x0, y: g.y0, w: g.x1 - g.x0, h: g.y1 - g.y0 };
    if (g.px < 4 && box.w * box.h < 9) continue;                 // 孤立的一两个点：噪点
    const st = inkStats(cv, box, bgc), fill = g.px / (box.w * box.h);
    let kind;
    if ((st.colors >= 20 && Math.min(box.w, box.h) >= 16) || (box.w >= 40 && box.h >= 40 && fill >= 0.5)) kind = "image";   // 颜色多（照片、头像）
    else if (box.h <= 48 && box.w <= 1.3 * box.h && g.n <= 4) kind = "icon";
    else if (box.h >= 5 && box.h <= 72 && box.w > 1.3 * box.h && fill < 0.75) kind = "text";
    else if (box.w <= 128 && box.h <= 128) kind = "icon";
    else kind = "image";
    items.push({ kind, box, style: { ink: st.ink, fill: st.bg }, density: st.density, colors: st.colors, parts: g.n, touch: touches(g) });
  }
  // 叠着的几道（三道杠、列表图标）：同一列上、间隔 5 像素以内、合起来是个小方块——是一个图标
  const small = items.filter((i) => i.kind === "icon" && i.box.h <= 12 && i.box.w <= 48 && i.ext == null);
  small.sort((a, b) => a.box.y - b.box.y);
  for (let i = 0; i < small.length; i++) {
    const a = small[i];
    if (a.kind !== "icon") continue;
    let u = a.box, got = [a];
    for (let j = i + 1; j < small.length; j++) {
      const b = small[j];
      if (b.kind !== "icon" || b.box.y - (u.y + u.h) > 5) continue;
      const ov = Math.min(u.x + u.w, b.box.x + b.box.w) - Math.max(u.x, b.box.x);
      if (ov < 0.7 * Math.min(u.w, b.box.w)) continue;
      const nu = { x: Math.min(u.x, b.box.x), y: u.y, w: Math.max(u.x + u.w, b.box.x + b.box.w) - Math.min(u.x, b.box.x), h: b.box.y + b.box.h - u.y };
      if (nu.w > 48 || nu.h > 48) break;
      u = nu; got.push(b);
    }
    if (got.length < 2 || u.h < 0.6 * u.w || u.h > 1.6 * u.w) continue;
    for (const g of got.slice(1)) g.kind = "merged";
    const st = inkStats(cv, u, bgc);
    a.box = u; a.parts = got.reduce((s, g) => s + (g.parts || 1), 0); a.style = { ...a.style, ink: st.ink }; a.density = st.density;
  }
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "merged") items.splice(i, 1);

  // 小的带边框形状：落在一行字里的，是方块字的笔画围出来的格子，丢掉；不在字里的（勾选框、单选），它边框那一圈墨丢掉
  const texts = items.filter((t) => t.kind === "text");
  const inText = (b) => texts.some((t) => b.x >= t.box.x - 2 && b.y >= t.box.y - 2 && b.x + b.w <= t.box.x + t.box.w + 2 && b.y + b.h <= t.box.y + t.box.h + 2);
  for (const sh of items) {
    if (sh.kind !== "shape" || !sh.style.border || Math.max(sh.box.w, sh.box.h) > 32) continue;
    if (inText(sh.box)) { sh.kind = "drop"; continue; }
    for (const it of items) if ((it.kind === "icon" || it.kind === "text") && U_iou(it.box, sh.box) >= 0.6) it.kind = "drop";
  }
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === "drop") items.splice(i, 1);
  // 贴在形状边上的细碎墨点（几个形状叠在一起时边上的抗锯齿）：丢掉
  const solids = items.filter((i) => i.kind === "shape");
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i], b = it.box;
    if ((it.kind !== "icon" && it.kind !== "text") || it.ext != null || Math.min(b.w, b.h) > 3 || b.w * b.h > 32) continue;
    if (solids.some((s2) => { const q = s2.box; return b.x >= q.x - 1 && b.y >= q.y - 1 && b.x + b.w <= q.x + q.w + 1 && b.y + b.h <= q.y + q.h + 1 && (b.x <= q.x + 1 || b.y <= q.y + 1 || b.x + b.w >= q.x + q.w - 1 || b.y + b.h >= q.y + q.h - 1); })) items.splice(i, 1);
  }
  // 字里的小洞（细笔画围出来的，前面没认成洞）：小图标整个落在一行字里，丢掉
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    if (it.kind === "icon" && it.ext != null && texts.some((t) => it.box.x >= t.box.x && it.box.y >= t.box.y - 1 && it.box.x + it.box.w <= t.box.x + t.box.w && it.box.y + it.box.h <= t.box.y + t.box.h + 1)) items.splice(i, 1);
  }
  return { bg: bgc, items };

  // 块按距离聚类：外接框之间横向、纵向的间隙都不超过 gx / gy
  function cluster(bs, gx, gy) {
    bs.sort((a, b) => a.x0 - b.x0);
    const up = bs.map((_, i) => i), f = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
    for (let i = 0; i < bs.length; i++) {
      const a = bs[i];
      for (let j = i + 1; j < bs.length && bs[j].x0 <= a.x1 + gx; j++) {
        const b = bs[j];
        if (b.y0 > a.y1 + gy || a.y0 > b.y1 + gy) continue;
        const ra = f(i), rb = f(j); if (ra !== rb) up[Math.max(ra, rb)] = Math.min(ra, rb);
      }
    }
    const m = new Map();
    bs.forEach((k, i) => { const r = f(i); let g = m.get(r); if (!g) m.set(r, (g = { x0: k.x0, y0: k.y0, x1: k.x1, y1: k.y1, px: 0, n: 0, r: 0, g: 0, b: 0, cn: 0, parts: [] })); add(g, k); });
    return [...m.values()];
  }
  function add(g, k) {
    g.x0 = Math.min(g.x0, k.x0); g.y0 = Math.min(g.y0, k.y0); g.x1 = Math.max(g.x1, k.x1); g.y1 = Math.max(g.y1, k.y1);
    g.px += k.px; g.n += k.n || 1; g.r += k.r; g.g += k.g; g.b += k.b; if (k.ink && (k.cn || 0) > (g.inkN || 0)) { g.ink = k.ink; g.inkN = k.cn || 0; } g.cn += k.cn; if (k.parts) g.parts.push(...k.parts); else g.parts.push(k);
  }
  function splitRows(g) {
    const H = g.y1 - g.y0;
    if (H < 16 || g.parts.length < 2) return [g];
    const prof = new Int32Array(H);
    for (const k of g.parts) for (const i of k.runs) prof[RY[i] - g.y0] += len(i);
    const bands = [];
    for (let y = 0; y < H; ) { while (y < H && !prof[y]) y++; const s = y; while (y < H && prof[y]) y++; if (y > s) bands.push([s, y]); }
    if (bands.length < 2) return [g];
    // 太薄的带（一个字里的一横）并到最近的带上，只切真正的两行
    const tall = Math.max(...bands.map(([a, b]) => b - a));
    if (g.x1 - g.x0 < 2.5 * tall) return [g];        // 不够宽：是一个图标（几道杠叠着），不是两行字
    const merged = [];
    for (const bd of bands) { const last = merged[merged.length - 1]; if (last && (bd[1] - bd[0] < 0.45 * tall || last[1] - last[0] < 0.45 * tall) && bd[0] - last[1] <= 3) last[1] = bd[1]; else merged.push(bd.slice()); }
    if (merged.length < 2) return [g];
    return merged.map(([a, b]) => {
      const s = { x0: 1e9, y0: g.y0 + a, x1: -1, y1: g.y0 + b, px: 0, n: 0, r: 0, g: 0, b: 0, cn: 0, parts: [] };
      for (const k of g.parts) { const cy = (k.y0 + k.y1) / 2; if (cy >= s.y0 && cy < s.y1) add(s, k); }
      return s;
    }).filter((s) => s.n);
  }
  function joinLine(ss) {
    // 高的块先定下一行一行，矮的（一个字的一横、标点）再挂到最近的行上；间距按两块框之间的距离算
    ss.sort((a, b) => (b.y1 - b.y0) - (a.y1 - a.y0) || a.x0 - b.x0);
    const out = [];
    const fits = (L, s) => {
      const h = s.y1 - s.y0, lh = L.y1 - L.y0, ov = Math.min(L.y1, s.y1) - Math.max(L.y0, s.y0), inBand = s.y0 >= L.y0 - 2 && s.y1 <= L.y1 + 2;
      if (!(ov >= 0.6 * Math.min(h, lh) || inBand)) return -1;
      const gap = Math.max(0, s.x0 - L.x1, L.x0 - s.x1), ratio = Math.max(h, lh) / Math.max(1, Math.min(h, lh));
      // 被框边裁得只剩一两像素高的一行字（滚到边上）：同一高度上的碎片按字距连起来
      const sliver = h <= 4 && lh <= 4 && Math.abs(s.y0 - L.y0) <= 1;
      const lim = sliver ? 10 : inBand && h <= lh ? Math.max(2, 0.7 * lh) : ratio <= 2.5 ? Math.max(2, 0.75 * Math.min(h, lh)) : -1;
      if (gap > lim) return -1;
      if (L.ink && s.ink && cdist(L.ink[0], L.ink[1], L.ink[2], s.ink[0], s.ink[1], s.ink[2]) > 90) return -1;   // 墨色差太多：图标和旁边的字
      return gap;
    };
    for (const s of ss) {
      let best = null, bestGap = 1e9;
      for (const L of out) { const g = fits(L, s); if (g >= 0 && g < bestGap) { best = L; bestGap = g; } }
      if (best) { add(best, s); best.segs.push(s); }
      else out.push({ x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, px: s.px, n: s.n, r: s.r, g: s.g, b: s.b, cn: s.cn, ink: s.ink, inkN: s.inkN, parts: s.parts.slice(), segs: [s] });
    }
    // 两行其实是同一行（各自从一个字长出来，后来挨上了）：并
    for (let again = true; again; ) {
      again = false;
      for (let a = 0; a < out.length && !again; a++) for (let b = 0; b < out.length; b++) {
        if (a === b) continue;
        const A = out[a], B = out[b];
        if (fits(A, B) < 0 && fits(B, A) < 0) continue;
        add(A, B); A.segs.push(...B.segs); out.splice(b, 1); again = true; break;
      }
    }
    for (const L of out) {
      L.segs.sort((a, b) => a.x0 - b.x0);
      L.gaps = [];
      let x1 = L.segs[0].x1;
      for (const s of L.segs.slice(1)) { L.gaps.push(Math.max(0, s.x0 - x1)); x1 = Math.max(x1, s.x1); }
    }
    // 行首、行尾的方块隔得比字间距远得多：那是图标，拆出来
    const res = [];
    for (const L of out) {
      if (L.segs.length >= 3) {
        const med = L.gaps.slice().sort((a, b) => a - b)[L.gaps.length >> 1], lh = L.y1 - L.y0;
        const sq = (s) => s.x1 - s.x0 <= 1.3 * (s.y1 - s.y0) && s.y1 - s.y0 >= 0.8 * lh;
        const cut = (s, g) => sq(s) && g >= Math.max(4, 2.5 * med);
        if (cut(L.segs[0], L.gaps[0])) { res.push(seg1(L.segs[0])); L.segs.shift(); L.gaps.shift(); }
        if (L.segs.length >= 3 && cut(L.segs[L.segs.length - 1], L.gaps[L.gaps.length - 1])) { res.push(seg1(L.segs.pop())); L.gaps.pop(); }
        const R2 = { x0: 1e9, y0: 1e9, x1: -1, y1: -1, px: 0, n: 0, r: 0, g: 0, b: 0, cn: 0, parts: [] };
        for (const s of L.segs) add(R2, s);
        res.push(R2);
      } else res.push(L);
    }
    return res;
  }
  function seg1(s) { return { x0: s.x0, y0: s.y0, x1: s.x1, y1: s.y1, px: s.px, n: s.n, r: s.r, g: s.g, b: s.b, cn: s.cn, ink: s.ink, parts: s.parts }; }
}

// m 的颜色在 a、b 之间（抗锯齿过渡色）
function between(ar, ag, ab, mr, mg, mb, br, bg, bb) {
  const d = cdist(ar, ag, ab, br, bg, bb);
  if (d <= 16) return false;
  const da = cdist(ar, ag, ab, mr, mg, mb), db = cdist(mr, mg, mb, br, bg, bb);
  return da + db <= d * 1.12 + 8 && da >= 6 && db >= 6;   // 真在中间（和哪头都不完全一样），才是过渡色
}
// 形状外面贴着的颜色（左边、上边中点再往外一格）
function outside(cv, b, bgc, d = 3) {
  // 离开几格取：紧贴着的那一圈常是抗锯齿的过渡色
  const W = cv.w, p = cv.px, pts = [[b.x - d, b.y + (b.h >> 1)], [b.x + (b.w >> 1), b.y - d], [b.x + b.w + d - 1, b.y + (b.h >> 1)], [b.x + (b.w >> 1), b.y + b.h + d - 1]];
  for (const [x, y] of pts) if (x >= 0 && y >= 0 && x < cv.w && y < cv.h) { const o = (y * W + x) * 4; return [p[o], p[o + 1], p[o + 2]]; }
  return bgc;
}

// 一块形状：圆角从缺掉的角的面积算（四个角共缺 (4-π)r²），再看边框、渐变
function shapeItem(cv, k, bgc, touch) {
  const box = { x: k.x0, y: k.y0, w: k.w, h: k.h }, style = { fill: k.color, radius: 0, shape: "rect" };
  let r = k.radius;
  const half = Math.min(k.w, k.h) / 2;
  if (r >= half * 0.8) { r = half; style.shape = Math.abs(k.w - k.h) <= 2 ? "circle" : "pill"; }
  else if (r >= 1.6) style.shape = "round";
  else r = 0;
  style.radius = Math.round(r);
  const tb = cdist(k.top[0], k.top[1], k.top[2], k.bot[0], k.bot[1], k.bot[2]), lr = cdist(k.left[0], k.left[1], k.left[2], k.right[0], k.right[1], k.right[2]);
  if (Math.max(tb, lr) > 14 && k.h >= 8) style.gradient = tb >= lr ? { dir: "v", from: k.top.map(Math.round), to: k.bot.map(Math.round) } : { dir: "h", from: k.left.map(Math.round), to: k.right.map(Math.round) };
  const bd = border(cv, k);
  if (bd) { style.border = bd; box.x -= bd.width; box.y -= bd.width; box.w += 2 * bd.width; box.h += 2 * bd.width; if (style.radius) style.radius += bd.width; }
  return { kind: "shape", box, style, ext: k.ext, area: k.area, touch };
}

// 边框：形状外面紧贴着一圈 1~3 像素的同一种颜色，再往外又变了（不然那只是外面的底色）
function border(cv, k) {
  const W = cv.w, H = cv.h, p = cv.px;
  const ring = (d) => {
    const cs = [], sx = Math.max(1, Math.floor(k.w / 12)), sy = Math.max(1, Math.floor(k.h / 12)), mx = Math.floor(Math.min(k.w, k.h) * 0.25) + 2;
    const pts = [];
    for (let x = k.x0 + mx; x < k.x1 - mx; x += sx) pts.push([x, k.y0 - d], [x, k.y1 - 1 + d]);
    for (let y = k.y0 + mx; y < k.y1 - mx; y += sy) pts.push([k.x0 - d, y], [k.x1 - 1 + d, y]);
    for (const [x, y] of pts) { if (x < 0 || y < 0 || x >= W || y >= H) return null; const o = (y * W + x) * 4; cs.push([p[o], p[o + 1], p[o + 2]]); }
    if (cs.length < 4) return null;
    const m = [0, 1, 2].map((i) => cs.reduce((s, c) => s + c[i], 0) / cs.length);
    return { m, same: cs.filter((c) => cdist(c[0], c[1], c[2], m[0], m[1], m[2]) < 40).length / cs.length };
  };
  const r1 = ring(1);
  if (!r1 || r1.same < 0.85 || cdist(r1.m[0], r1.m[1], r1.m[2], k.color[0], k.color[1], k.color[2]) < 24) return null;
  let w = 1;
  for (; w < 4; w++) { const r = ring(w + 1); if (!r || r.same < 0.85 || cdist(r.m[0], r.m[1], r.m[2], r1.m[0], r1.m[1], r1.m[2]) >= 30) break; }
  const out = w < 4 && ring(w + 1);
  if (!out || out.same < 0.85) return null;                 // 边框外面得是一片匀净的底（不是旁边别的东西）
  // 一圈介于里外两色之间的：抗锯齿的边，不是边框
  if (between(out.m[0], out.m[1], out.m[2], r1.m[0], r1.m[1], r1.m[2], k.color[0], k.color[1], k.color[2])) return null;
  return { color: r1.m.map(Math.round), width: w };
}

// 细横线：上下颜色一样（或者它不是两者之间的过渡色），而且它和上下都明显不同
function hline(cv, k) {
  const W = cv.w, H = cv.h, p = cv.px, x = Math.floor((k.x0 + k.x1) / 2), c = k.color;
  const box = { x: k.x0, y: k.y0, w: k.w, h: k.h };
  if (k.y0 < 1 || k.y1 >= H) return { kind: "line", box, style: { fill: c }, dir: "h" };
  const a = ((k.y0 - 1) * W + x) * 4, b = (k.y1 * W + x) * 4;
  if (between(p[a], p[a + 1], p[a + 2], c[0], c[1], c[2], p[b], p[b + 1], p[b + 2])) return null;
  if (cdist(p[a], p[a + 1], p[a + 2], c[0], c[1], c[2]) < 14 || cdist(p[b], p[b + 1], p[b + 2], c[0], c[1], c[2]) < 14) return null;
  return { kind: "line", box, style: { fill: c }, dir: "h" };
}

// 一块墨的颜色：离底色最远的那些像素的平均（抗锯齿的半透明像素不算）；浓度 = 平均多「墨」；colors = 粗分的颜色数
function inkStats(cv, b, bgHint) {
  const W = cv.w, p = cv.px;
  const pick = [[b.x - 1, b.y - 1], [b.x + b.w, b.y - 1], [b.x - 1, b.y + b.h], [b.x + b.w, b.y + b.h], [b.x - 1, b.y + (b.h >> 1)], [b.x + b.w, b.y + (b.h >> 1)]]
    .filter(([x, y]) => x >= 0 && y >= 0 && x < cv.w && y < cv.h).map(([x, y]) => { const o = (y * W + x) * 4; return [p[o], p[o + 1], p[o + 2]]; });
  let bg = bgHint;
  if (pick.length) { let best = -1; for (const c of pick) { const nn = pick.filter((d) => cdist(c[0], c[1], c[2], d[0], d[1], d[2]) < 20).length; if (nn > best) { best = nn; bg = c; } } }
  const step = b.w * b.h > 4096 ? 2 : 1, seen = new Set();
  let mx = 0;
  for (let y = b.y; y < b.y + b.h; y += step) for (let x = b.x; x < b.x + b.w; x += step) {
    const o = (y * W + x) * 4, d = cdist(p[o], p[o + 1], p[o + 2], bg[0], bg[1], bg[2]); if (d > mx) mx = d;
    if (seen.size < 64) seen.add(((p[o] >> 5) << 6) | ((p[o + 1] >> 5) << 3) | (p[o + 2] >> 5));
  }
  let r = 0, g = 0, bb = 0, k = 0, dens = 0, cnt = 0;
  for (let y = b.y; y < b.y + b.h; y += step) for (let x = b.x; x < b.x + b.w; x += step) {
    const o = (y * W + x) * 4, d = cdist(p[o], p[o + 1], p[o + 2], bg[0], bg[1], bg[2]);
    if (mx > 0 && d >= 0.75 * mx) { r += p[o]; g += p[o + 1]; bb += p[o + 2]; k++; }
    dens += mx > 0 ? Math.min(1, d / mx) : 0; cnt++;
  }
  return { ink: k ? [r / k, g / k, bb / k].map(Math.round) : bg.slice(), bg: bg.map(Math.round), density: Math.round((dens / cnt) * 1000) / 1000, colors: seen.size };
}

module.exports = { segment, inkStats };
