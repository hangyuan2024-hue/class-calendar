// 本地「看屏幕找东西」的定位层（不用任何模型,纯算法):在一张截图上把"像能点的东西"(按钮、图标、输入框、
//   列表项、标签页…)的框找出来,给出像素级的位置。这是云端大模型做不到的——它只会描述,不会给你准确的框。
//   用途(core/pc.js 的 pc_find):
//     · 软件读不出按钮(酷狗、新版微信这种自己画界面的)时,靠它框出候选,再标号让识别模型挑一个——把"估坐标"这种难题
//       变成"选几号"这种易题,而且整次查找只要 1 次识别调用(不像画格子要来回好几次),离线、零成本、毫秒级、可无限次。
//   做法:把截图缩小 → 算边缘(颜色突变处)→ 把边缘加粗封住缝 → 边缘把画面切成一块块"平整区域",每块就是一个按钮/
//     图标/输入框的底;挑出大小、形状合适的,去掉背景和大面板,按"像不像一个能点的东西"排序。
"use strict";

// img: { w, h, data }  data 是 BGRA 的 Buffer（和 core/raster.js、grid/app/pcwin.js 的截图一致）
// 返回:[{ x, y, w, h, area, kind, score }]  x/y/w/h 是 0~1 的比例(对应整张图),按 score 从高到低
function detect(img, opt = {}) {
  if (!img || !img.w || !img.h || !img.data) return [];
  const MAXW = opt.workWidth || 1100;
  const k = Math.min(1, MAXW / img.w);
  const W = Math.max(1, Math.round(img.w * k)), H = Math.max(1, Math.round(img.h * k));
  const scaleX = img.w / W, scaleY = img.h / H;

  // 1. 缩小 + 转灰度(最近邻够用,快)
  const gray = new Uint8Array(W * H), sd = img.data, iw = img.w;
  for (let y = 0; y < H; y++) {
    const sy = Math.min(img.h - 1, (y * scaleY) | 0);
    for (let x = 0; x < W; x++) {
      const sx = Math.min(iw - 1, (x * scaleX) | 0), i = (sy * iw + sx) * 4;
      gray[y * W + x] = (sd[i] * 29 + sd[i + 1] * 150 + sd[i + 2] * 77) >> 8;   // BGR → 灰
    }
  }
  // 2. 边缘:和右边、下边的灰度差超过阈值就算边(比 Sobel 省,够用)
  const thr = opt.edge || 22;
  const edge = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, g = gray[i];
    if ((x + 1 < W && Math.abs(g - gray[i + 1]) > thr) || (y + 1 < H && Math.abs(g - gray[i + W]) > thr)) edge[i] = 1;
  }
  // 3. 边缘加粗一圈(封住抗锯齿留下的小缝,免得平整区域从缝里漏出去连成一片)
  const dil = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!edge[y * W + x]) continue;
    for (let dy = -1; dy <= 1; dy++) { const yy = y + dy; if (yy < 0 || yy >= H) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx >= 0 && xx < W) dil[yy * W + xx] = 1; } }
  }
  // 4. 非边缘像素淹水成"平整区域"(每块 = 一个按钮/图标/输入框的底)
  const label = new Int32Array(W * H).fill(0);
  const boxes = [];
  const stack = new Int32Array(W * H); let lab = 0;
  for (let s = 0; s < W * H; s++) {
    if (dil[s] || label[s]) continue;
    lab++; let sp = 0; stack[sp++] = s; label[s] = lab;
    let minx = s % W, maxx = minx, miny = (s / W) | 0, maxy = miny, cnt = 0;
    while (sp) {
      const p = stack[--sp], px = p % W, py = (p / W) | 0; cnt++;
      if (px < minx) minx = px; if (px > maxx) maxx = px; if (py < miny) miny = py; if (py > maxy) maxy = py;
      if (px + 1 < W && !dil[p + 1] && !label[p + 1]) { label[p + 1] = lab; stack[sp++] = p + 1; }
      if (px - 1 >= 0 && !dil[p - 1] && !label[p - 1]) { label[p - 1] = lab; stack[sp++] = p - 1; }
      if (py + 1 < H && !dil[p + W] && !label[p + W]) { label[p + W] = lab; stack[sp++] = p + W; }
      if (py - 1 >= 0 && !dil[p - W] && !label[p - W]) { label[p - W] = lab; stack[sp++] = p - W; }
    }
    boxes.push({ x0: minx, y0: miny, x1: maxx + 1, y1: maxy + 1, cnt });
  }

  // 5. 挑出大小、形状合适的(去掉太小的噪点、太大的背景和整块面板)
  const minPx = Math.max(8, (opt.minPx || 11) * k);
  const maxWFrac = opt.maxWFrac || 0.55, maxHFrac = opt.maxHFrac || 0.5;
  const cand = [];
  for (const b of boxes) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0, area = w * h, fill = b.cnt / area;
    if (w < minPx || h < minPx * 0.7) continue;                         // 太小:噪点、单个字
    if (w > W * maxWFrac && h > H * maxHFrac) continue;                 // 太大:背景、大面板
    if (w > W * 0.9 || h > H * 0.9) continue;
    const ar = w / h;
    if (ar > 18 || ar < 1 / 18) continue;                              // 太细长:分割线、滚动条
    if (fill < 0.5) continue;                                          // 不实:弯弯曲曲的缝隙,不是一块
    cand.push({ x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1, w, h, area, fill });
  }
  // 6. 去掉"大容器"(里面套着好几个候选的,多半是面板不是按钮);近乎重合的留一个
  cand.sort((p, q) => q.area - p.area);
  const inside = (a, b) => a.x0 >= b.x0 - 2 && a.y0 >= b.y0 - 2 && a.x1 <= b.x1 + 2 && a.y1 <= b.y1 + 2;
  const keep = [];
  for (const c of cand) {
    const contains = cand.filter((o) => o !== c && inside(o, c)).length;
    if (contains >= 4 && c.area > 60 * 60 * k * k) continue;            // 套了 ≥4 个:当容器丢掉
    if (keep.some((o) => iou(c, o) > 0.75)) continue;                  // 和已留的几乎重合
    keep.push(c);
  }
  // 7. 按"像不像一个能点的东西"排序:图标/按钮大小的、不太方也不太扁的、填得实的靠前
  const px = (v) => v;   // 工作分辨率像素
  const scored = keep.map((c) => {
    const w = c.w * scaleX, h = c.h * scaleY, ar = w / h;             // 换算回原始像素来判断大小
    let sc = 0;
    const longEdge = Math.max(w, h);
    sc += longEdge >= 16 && longEdge <= 240 ? 1 : longEdge < 16 ? 0.2 : longEdge <= 420 ? 0.6 : 0.25;   // 按钮/图标大小最可能可点
    sc += ar >= 0.33 && ar <= 6 ? 0.5 : 0.1;                         // 别太扁太方
    sc += c.fill > 0.8 ? 0.3 : 0;                                    // 填得实(纯色底的按钮)
    const kind = ar >= 3 && h < 46 ? "input" : ar > 5 ? "bar" : ar < 1.5 && longEdge < 64 ? "icon" : "button";
    sc += kind === "icon" || kind === "button" ? 0.2 : 0;
    return { ...c, kind, score: sc };
  }).sort((p, q) => q.score - p.score).slice(0, opt.max || 80);

  return scored.map((c) => ({ x: (c.x0 * scaleX) / img.w, y: (c.y0 * scaleY) / img.h, w: (c.w * scaleX) / img.w, h: (c.h * scaleY) / img.h, area: c.area, kind: c.kind, score: Math.round(c.score * 100) / 100 }));
  void px;
}

function iou(a, b) {
  const x0 = Math.max(a.x0, b.x0), y0 = Math.max(a.y0, b.y0), x1 = Math.min(a.x1, b.x1), y1 = Math.min(a.y1, b.y1);
  if (x1 <= x0 || y1 <= y0) return 0;
  const inter = (x1 - x0) * (y1 - y0);
  return inter / (a.area + b.area - inter);
}

// 只有笔画、没有底色的小图标（齿轮、放大镜、▶、♡、×、≡…）：detect 找的是「被边围起来的平整块」，这种图标里面没有平整块，找不出来。
//   换个找法（core/sight.js 用）：颜色突变的点连成一团一团——每团是一笔、一个字或一个图标；同一行里挨得很近的团并起来
//   （一个字的几笔、一个词的几个字），大小像图标（10～64 像素、不太扁、不太空）的留下。
//   字也会被找出来，但字有 OCR 认：世界模型（core/sight-world.js）会把落在一段字里的团丢掉，剩下的就是没写字的图标
function glyphs(img, opt = {}) {
  if (!img || !img.w || !img.h || !img.data) return [];
  const k = Math.min(1, (opt.workWidth || 1600) / img.w);
  const W = Math.max(1, Math.round(img.w * k)), H = Math.max(1, Math.round(img.h * k)), sx = img.w / W, sy = img.h / H, sd = img.data, iw = img.w;
  const gray = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) { const yy = Math.min(img.h - 1, (y * sy) | 0); for (let x = 0; x < W; x++) { const i = (yy * iw + Math.min(iw - 1, (x * sx) | 0)) * 4; gray[y * W + x] = (sd[i] * 29 + sd[i + 1] * 150 + sd[i + 2] * 77) >> 8; } }
  const thr = opt.edge || 38, on = new Uint8Array(W * H);
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) { const i = y * W + x, g = gray[i]; if (Math.abs(g - gray[i + 1]) > thr || Math.abs(g - gray[i + W]) > thr) { on[i] = 1; on[i + 1] = 1; on[i + W] = 1; } }
  // 连成团（8 邻接）；太大的团（面板边框、分割线）不要
  const maxPx = (opt.maxPx || 72) * k, lab = new Int32Array(W * H).fill(-1), comps = [], st = [];
  for (let s = 0; s < W * H; s++) {
    if (!on[s] || lab[s] >= 0) continue;
    let x0 = s % W, x1 = x0, y0 = (s / W) | 0, y1 = y0, n = 0, big = false;
    lab[s] = comps.length; st.push(s);
    while (st.length) {
      const p = st.pop(), px = p % W, py = (p / W) | 0; n++;
      if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
      if (!big && (x1 - x0 > maxPx * 3 || y1 - y0 > maxPx * 3)) big = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = px + dx, ny = py + dy; if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx; if (on[q] && lab[q] < 0) { lab[q] = comps.length; st.push(q); }
      }
    }
    comps.push({ x0, y0, x1: x1 + 1, y1: y1 + 1, n, big, parts: 1, dots: x1 - x0 + 1 <= 7 && y1 - y0 + 1 <= 7 ? 1 : 0 });
  }
  let cs = comps.filter((c) => !c.big && c.x1 - c.x0 <= maxPx && c.y1 - c.y0 <= maxPx && (c.n >= 6 || c.dots));
  // 同一行里挨得很近的并起来（间隙不到矮的那个高度的 0.35）
  cs.sort((a, b) => a.x0 - b.x0);
  for (let again = true; again;) {
    again = false;
    for (let i = 0; i < cs.length; i++) {
      const a = cs[i];
      for (let j = i + 1; j < cs.length; j++) {
        const b = cs[j];
        if (b.x0 > a.x1 + maxPx * 0.5) break;
        const h = Math.min(a.y1 - a.y0, b.y1 - b.y0), vo = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        const gap = Math.max(b.x0 - a.x1, a.x0 - b.x1);
        const nested = b.x0 >= a.x0 && b.x1 <= a.x1 && b.y0 >= a.y0 && b.y1 <= a.y1;
        // 一排小圆点（⋯）：点和点之间空得多一些也连起来
        const dotRow = a.dots && b.dots && vo > h * 0.5 && gap <= 9;
        if (nested || dotRow || (vo > h * 0.5 && gap <= Math.max(2, h * 0.35))) { a.x0 = Math.min(a.x0, b.x0); a.y0 = Math.min(a.y0, b.y0); a.x1 = Math.max(a.x1, b.x1); a.y1 = Math.max(a.y1, b.y1); a.n += b.n; a.parts += b.parts; a.dots = a.dots && b.dots ? a.dots + b.dots : 0; cs.splice(j, 1); again = true; j--; }
      }
    }
  }
  // 竖着叠的几道细线（≡）：左右几乎重合、宽窄差不多、上下挨得近、每道都很细 → 并成一个图标
  for (let again = true; again;) {
    again = false;
    // 扁扁的一条（缩小后两道线会糊成一团，所以按「宽是高的 1.5 倍以上、不超过 9 像素高」算）
    const bar = (c) => c.y1 - c.y0 <= 9 && c.x1 - c.x0 >= (c.y1 - c.y0) * 1.5;
    for (let i = 0; i < cs.length && !again; i++) {
      const a = cs[i]; if (!bar(a) && !a.stack) continue;
      for (let j = 0; j < cs.length; j++) {
        if (i === j) continue;
        const b = cs[j], wa = a.x1 - a.x0, wb = b.x1 - b.x0;
        if (!bar(b) || wb < 6 || wa < 6) continue;
        const ho = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), gap = b.y0 >= a.y1 ? b.y0 - a.y1 : a.y0 - b.y1;
        if (ho < Math.min(wa, wb) * 0.7 || Math.abs(wa - wb) > Math.max(wa, wb) * 0.4 || gap < 1 || gap > 8) continue;
        a.x0 = Math.min(a.x0, b.x0); a.y0 = Math.min(a.y0, b.y0); a.x1 = Math.max(a.x1, b.x1); a.y1 = Math.max(a.y1, b.y1); a.n += b.n; a.parts += b.parts; a.stack = (a.stack || 1) + 1;
        cs.splice(j, 1); again = true; break;
      }
    }
  }
  const out = [];
  for (const c of cs) {
    // 一排三个以上的小圆点（⋯ ⋮）：本来就扁，框成一个方一点的图标
    //   扁的一小团也一样：⋯ 三个点缩小后糊成一条、窗口右上角的「—」（字下面的下划线由世界模型挑出去）
    const cw = c.x1 - c.x0, chh = c.y1 - c.y0, flat = chh >= 3 && chh <= 7 && cw >= 8 && cw <= 34 && cw / Math.max(1, chh) >= 2.2;
    if (c.dots >= 3 || flat) { const cy = (c.y0 + c.y1) / 2, half = Math.max(chh / 2, cw * 0.42); c.y0 = Math.max(0, Math.round(cy - half)); c.y1 = Math.min(H, Math.round(cy + half)); c.flat = true; }
    let w = (c.x1 - c.x0) * sx, h = (c.y1 - c.y0) * sy;
    // 很小的一团（墨迹只有 7～9 像素见方，广告角上的小 ×、关闭提示条的 ×）：笔画够密、近似方的，按 12 像素的「能点的范围」框
    if (!c.flat && w >= 7 && h >= 7 && (w < 10 || h < 10) && w <= 11.5 && h <= 11.5 && w / h > 0.75 && w / h < 1.33 && c.n / Math.max(1, (c.x1 - c.x0) * (c.y1 - c.y0)) >= 0.35) {
      const cx = (c.x0 + c.x1) / 2, cy = (c.y0 + c.y1) / 2, hw = 6 / sx, hh = 6 / sy;
      c.x0 = Math.max(0, cx - hw); c.x1 = Math.min(W, cx + hw); c.y0 = Math.max(0, cy - hh); c.y1 = Math.min(H, cy + hh); c.small = true;
      w = (c.x1 - c.x0) * sx; h = (c.y1 - c.y0) * sy;
    }
    const ar = w / h, dens = c.n / Math.max(1, (c.x1 - c.x0) * (c.y1 - c.y0));
    if (w < 10 || h < 10 || w > 64 || h > 64 || ar < 0.4 || ar > 2.6 || (dens < 0.08 && !c.flat)) continue;
    out.push({ x: (c.x0 * sx) / img.w, y: (c.y0 * sy) / img.h, w: w / img.w, h: h / img.h, kind: Math.max(w, h) <= 40 && ar > 0.6 && ar < 1.7 ? "icon" : "button", score: 0.7, glyph: true });
  }
  return out.slice(0, opt.max || 400);
}

module.exports = { detect, glyphs };
