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

module.exports = { detect };
