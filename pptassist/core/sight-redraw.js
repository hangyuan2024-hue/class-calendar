// 慧眼 · 画出它理解的界面，再拿去和真的比（「画回去对照」）：
//   照着它认为屏幕上有什么重新画一张——窗口底色、切出来的几块面板（各自的底色）、框（圆角、胶囊、圆、边框、底色）、
//   字（颜色、粗细、下划线）、图标（照着认出来的轮廓画、用它的颜色）、能滚 / 能打字的块、广告、红点——
//   这张图给人看：和真窗口并排一比，哪里画错了就是哪里理解错了。
//   同时它自己也比：把画的缩小一半，和截图一格一格（16×16 像素）比颜色和细节——
//     · 颜色差得多：这块的底色 / 框没看对（或者整块没看出来）
//     · 截图里这格有很多细节（字、图、花纹），画的那格却是空的：这里有东西它没看懂（认不出的控件、图片、图表……）
//   画得像的比例就是「看懂了多少」；没看懂的那几块圈出来：人一眼看到，它自己也知道该去摸一摸、问一问
"use strict";
const SH = require("./sight-shape");

const r1 = (v) => Math.round(v * 10) / 10;
const hex = (c) => "#" + (c || [0, 0, 0]).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const clipR = (r, W, H) => { const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y)); return { x, y, w: Math.max(0, Math.min(W, Math.round(r.x + r.w)) - x), h: Math.max(0, Math.min(H, Math.round(r.y + r.h)) - y) }; };
function median(img, R) {
  const cs = [], st = Math.max(1, Math.round(Math.sqrt((R.w * R.h) / 900)));
  for (let y = R.y + 1; y < R.y + R.h - 1; y += st) for (let x = R.x + 1; x < R.x + R.w - 1; x += st) { const i = (y * img.w + x) * 4; cs.push([img.data[i + 2], img.data[i + 1], img.data[i]]); }
  return cs.length ? SH.modeColor(cs) : [128, 128, 128];
}

// ---------- 底色的分块：整个窗口按「一行一行最多的颜色」切成几条（标题栏、内容、播放条），每条再按「一列一列最多的颜色」切成几块 ----------
//   结构里切面板只认细线（免得列表里选中的那一行把列表切断）；画底色要的是颜色怎么分块，所以这里另外按颜色切
function blocks(img, W0) {
  const d = img.data, at = (x, y) => { const i = (y * img.w + x) * 4; return [d[i + 2], d[i + 1], d[i]]; };
  const rowMode = (y, xa, xb) => { const cs = []; for (let x = xa; x < xb; x += 4) cs.push(at(x, y)); return SH.modeColor(cs); };
  const colMode = (x, ya, yb) => { const cs = []; for (let y = ya; y < yb; y += 4) cs.push(at(x, y)); return SH.modeColor(cs); };
  const group = (n, f, min) => { const out = []; let a = 0, c = f(0); for (let i = 1; i <= n; i++) { const ci = i < n ? f(i) : null; if (!ci || SH.cdist(ci, c) > 18) { out.push({ a, b: i, c }); a = i; c = ci; } } const m = []; for (const g of out) { const l = m[m.length - 1]; if (l && (g.b - g.a < min || SH.cdist(l.c, g.c) <= 18)) l.b = g.b; else m.push({ ...g }); } return m; };
  // 一刀横一刀竖轮流切（切不动就换个方向再试一次），切到颜色一样为止：标题栏 → 内容 → 内容里的四块彩色方块 → 方块上下的空白
  const out = [];
  const split = (R, dir, depth, tried) => {
    const n = dir === "h" ? R.h : R.w;
    const gs = group(n, dir === "h" ? (i) => rowMode(R.y + i, R.x, R.x + R.w) : (i) => colMode(R.x + i, R.y, R.y + R.h), dir === "h" ? 10 : 14);
    if (gs.length <= 1 || depth >= 6) { if (gs.length <= 1 && !tried && depth < 6) return split(R, dir === "h" ? "v" : "h", depth + 1, true); out.push({ ...R, fill: gs.length ? gs[0].c : rowMode(R.y + (R.h >> 1), R.x, R.x + R.w) }); return; }
    for (const g of gs) {
      const S = dir === "h" ? { x: R.x, y: R.y + g.a, w: R.w, h: g.b - g.a } : { x: R.x + g.a, y: R.y, w: g.b - g.a, h: R.h };
      if (S.w >= 6 && S.h >= 6) split(S, dir === "h" ? "v" : "h", depth + 1, false);
    }
  };
  split({ x: W0.x, y: W0.y, w: W0.w, h: W0.h }, "h", 0, false);
  return out;
}

// ---------- 场景：它理解的这一屏（坐标是截图像素）----------
//   els：世界模型里这个窗口的东西（已经带了 shape / icon / tip / inAd）；panels：切出来的面板；regions：能滚 / 能打字的块；ads：广告
// opt.blocksOf / opt.styleOf：调用的人可以给算过的（「它眼里的样子」画面大体没变时不重新分块、同一段字不重新量颜色）
function scene({ img, win, els = [], panels = [], regions = [], ads = [], overlay = null, blocksOf = null, styleOf = null } = {}) {
  const W0 = clipR(win || { x: 0, y: 0, w: img.w, h: img.h }, img.w, img.h), items = [], marks = [];
  items.push({ t: "rect", x: W0.x, y: W0.y, w: W0.w, h: W0.h, fill: median(img, W0), src: "window" });
  for (const B of (blocksOf ? blocksOf(img, W0) : blocks(img, W0))) items.push({ t: "rect", x: B.x, y: B.y, w: B.w, h: B.h, fill: B.fill, src: "block" });
  void panels;
  const boxes = [], texts = [], glyphs = [];
  for (const e of els) {
    if (!e.box) continue;
    if (e.kind === "text") {
      const st = styleOf ? styleOf(img, e) : SH.textStyle(img, e.box); if (!st) continue;
      texts.push({ t: "text", x: r1(e.box.x), y: r1(e.box.y), w: r1(e.box.w), h: r1(e.box.h), s: String(e.text || e.label || ""), color: st.color, bold: st.bold, underline: st.underline, link: st.link, id: e.id, ad: !!e.inAd });
      continue;
    }
    const sh = e.shape; if (!sh) continue;
    const ct = sh.ct;
    if (ct && (ct.fill || ct.border)) {
      const g = ct.grow || 0, bx = e.box.x - g, by = e.box.y - g, bw = e.box.w + g * 2, bh = e.box.h + g * 2, mn = Math.min(bw, bh), r = ct.shape === "circle" || ct.shape === "pill" ? mn / 2 : ct.shape === "round" ? Math.min(ct.r || 4, mn / 2) : 0;
      boxes.push({ t: "rect", x: r1(bx), y: r1(by), w: r1(bw), h: r1(bh), r: r1(r), fill: ct.fill || null, stroke: ct.border ? ct.border.c : null, src: "box", shape: ct.shape, id: e.id, kind: e.kind });
    }
    if (sh.gbox && sh.path) {
      const j = e.icon || null;
      glyphs.push({ t: "glyph", x: sh.gbox.x, y: sh.gbox.y, w: sh.gbox.w, h: sh.gbox.h, d: sh.path, fill: sh.fg, id: e.id, means: j && (j.sure ? j.cn : ""), guess: j && !j.sure && j.cands && j.cands[0] && j.cands[0].sim >= 0.4 ? j.cands[0].id : "", src: j ? j.src : "", p: j ? j.p : 0, tip: e.tip || "", ad: !!e.inAd });
    }
  }
  items.push(...boxes.sort((a, b) => b.w * b.h - a.w * a.h), ...texts, ...glyphs);
  for (const R of regions || []) if (R && R.rect && (R.role === "scroll" || R.role === "type")) marks.push({ t: R.role, x: r1(R.rect.x), y: r1(R.rect.y), w: r1(R.rect.w), h: r1(R.rect.h), id: R.id || "", conf: R.conf || 0 });
  for (const a of ads || []) marks.push({ t: "ad", x: a.rect.x, y: a.rect.y, w: a.rect.w, h: a.rect.h, why: a.why, close: a.close ? a.close.id : null });
  if (overlay && overlay.panel) marks.push({ t: "overlay", x: overlay.panel.x, y: overlay.panel.y, w: overlay.panel.w, h: overlay.panel.h, say: overlay.say || "" });
  return { win: W0, items, marks, counts: { panels: panels.length, boxes: boxes.length, texts: texts.length, icons: glyphs.length, named: glyphs.filter((g) => g.means).length } };
}

// ---------- 画成 SVG（给人看）----------
//   opt.labels：图标旁边写上它认为的意思（绿 = 点过验证 / 老师说对，蓝 = 软件自己说的名字，黄 = 只是形状像，灰 = 不认识）
//   opt.miss：compare 的结果（没看懂的地方圈出来）
const SRC_COLOR = { learned: "#3ecf8e", user: "#3ecf8e", tip: "#4ea3ff", uia: "#4ea3ff", transfer: "#9b8cff", shape: "#f3c34b", place: "#f3c34b" };
function svg(sc, opt = {}) {
  const W0 = sc.win, out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${W0.x} ${W0.y} ${W0.w} ${W0.h}" width="${W0.w}" height="${W0.h}" font-family="Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif">`];
  for (const it of sc.items) {
    if (it.t === "rect") out.push(`<rect x="${it.x}" y="${it.y}" width="${it.w}" height="${it.h}"${it.r ? ` rx="${it.r}"` : ""} fill="${it.fill ? hex(it.fill) : "none"}"${it.stroke ? ` stroke="${hex(it.stroke)}" stroke-width="1"` : ""} data-src="${it.src}"${it.id ? ` data-id="${it.id}"` : ""}/>`);
    else if (it.t === "text") out.push(`<text x="${it.x}" y="${r1(it.y + it.h * 0.84)}" font-size="${r1(it.h * 0.92)}" fill="${hex(it.color)}"${it.bold ? ' font-weight="700"' : ""}${it.underline ? ' text-decoration="underline"' : ""} textLength="${it.w}" lengthAdjust="spacingAndGlyphs" data-id="${it.id}">${esc(it.s)}</text>`);
    else if (it.t === "glyph") out.push(`<path d="${it.d}" transform="translate(${it.x} ${it.y}) scale(${it.w} ${it.h})" fill="${hex(it.fill)}" fill-rule="evenodd" data-id="${it.id}"/>`);
  }
  if (opt.marks !== false) {
    out.push('<g class="marks" fill="none" stroke-width="2">');
    for (const m of sc.marks) {
      const col = m.t === "scroll" ? "#4ea3ff" : m.t === "type" ? "#3ecf8e" : m.t === "ad" ? "#ff5a5f" : "#e9edf2";
      const txt = m.t === "scroll" ? `能滚${m.id ? " " + m.id : ""}` : m.t === "type" ? `能打字${m.id ? " " + m.id : ""}` : m.t === "ad" ? "广告（别点）" : `弹窗${m.say ? "：" + m.say.slice(0, 12) : ""}`;
      out.push(`<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" stroke="${col}" stroke-dasharray="7 5" rx="6"/><text x="${m.x + 6}" y="${m.y + 16}" font-size="13" fill="${col}" stroke="none">${esc(txt)}</text>`);
    }
    out.push("</g>");
  }
  if (opt.labels !== false) {
    out.push('<g class="lbl" font-size="11">');
    for (const it of sc.items) {
      if (it.t !== "glyph" || !(it.means || it.guess)) continue;
      const col = it.means ? SRC_COLOR[it.src] || "#e9edf2" : "#8b95a3", t = it.means || ("像" + (require("./ui-lang").ICON[it.guess] || {}).cn).split(" / ")[0] + (it.means ? "" : "?");
      out.push(`<circle cx="${r1(it.x + it.w + 3)}" cy="${r1(it.y - 2)}" r="3" fill="${col}"/><text x="${r1(it.x + it.w + 8)}" y="${r1(it.y + 2)}" fill="${col}">${esc(t)}</text>`);
    }
    out.push("</g>");
  }
  if (opt.miss && opt.miss.misses) {
    out.push('<g class="miss">');
    for (const m of opt.miss.misses) out.push(`<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" fill="rgba(255,140,0,.18)" stroke="#ff8c00" stroke-width="2" stroke-dasharray="4 3"/><text x="${m.x + 4}" y="${m.y + m.h - 5}" font-size="12" fill="#ff8c00">没看懂</text>`);
    out.push("</g>");
  }
  out.push("</svg>");
  return out.join("");
}

// ---------- 画成像素（给它自己比）：缩成 k 倍；同时记下哪些地方「本来就该有细节」（字、图标）----------
function render(sc, k = 0.5) {
  const W0 = sc.win, cw = Math.max(1, Math.round(W0.w * k)), ch = Math.max(1, Math.round(W0.h * k)), C = new Float32Array(cw * ch * 3), X = new Uint8Array(cw * ch);
  const put = (x, y, c, a) => { if (x < 0 || y < 0 || x >= cw || y >= ch) return; const i = (y * cw + x) * 3; C[i] = C[i] * (1 - a) + c[0] * a; C[i + 1] = C[i + 1] * (1 - a) + c[1] * a; C[i + 2] = C[i + 2] * (1 - a) + c[2] * a; };
  const S = (v, o) => (v - o) * k;
  for (const it of sc.items) {
    const x0 = S(it.x, W0.x), y0 = S(it.y, W0.y), w = it.w * k, h = it.h * k;
    if (it.t === "rect") {
      const rr = (it.r || 0) * k;
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(ch, Math.ceil(y0 + h)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(cw, Math.ceil(x0 + w)); x++) {
        const px0 = x + 0.5, py0 = y + 0.5;
        if (rr > 0.5) { const qx = Math.abs(px0 - (x0 + w / 2)) - (w / 2 - rr), qy = Math.abs(py0 - (y0 + h / 2)) - (h / 2 - rr), d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr; if (d > 0.5) continue; }
        if (it.fill) put(x, y, it.fill, 1);
        if (it.stroke && (px0 - x0 < 1 || x0 + w - px0 < 1 || py0 - y0 < 1 || y0 + h - py0 < 1)) put(x, y, it.stroke, Math.min(1, k * 1.2));
      }
    } else if (it.t === "text") {
      const a = it.bold ? 0.34 : 0.26;
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(ch, Math.ceil(y0 + h)); y++) for (let x = Math.max(0, Math.floor(x0)); x < Math.min(cw, Math.ceil(x0 + w)); x++) { put(x, y, it.color, a); X[y * cw + x] = 1; }
    } else if (it.t === "glyph") {
      // 轮廓（0～1 坐标）放大到笔画框，按奇偶规则填
      const loops = String(it.d).split("Z").filter(Boolean).map((s) => s.replace(/[ML]/g, " ").trim().split(/\s+/).map(Number));
      for (let y = Math.max(0, Math.floor(y0)); y < Math.min(ch, Math.ceil(y0 + h)); y++) {
        const cy = (y + 0.5 - y0) / h, xs = [];
        for (const P of loops) { const n = P.length / 2; for (let i = 0; i < n; i++) { const ax = P[i * 2], ay = P[i * 2 + 1], bx = P[((i + 1) % n) * 2], by = P[((i + 1) % n) * 2 + 1]; if ((ay <= cy && by > cy) || (by <= cy && ay > cy)) xs.push(x0 + (ax + ((cy - ay) / (by - ay)) * (bx - ax)) * w); } }
        xs.sort((p, q) => p - q);
        for (let q = 0; q + 1 < xs.length; q += 2) for (let x = Math.max(0, Math.round(xs[q])); x < Math.min(cw, Math.round(xs[q + 1])); x++) put(x, y, it.fill, 1);
      }
      for (let y = Math.max(0, Math.floor(y0) - 1); y < Math.min(ch, Math.ceil(y0 + h) + 1); y++) for (let x = Math.max(0, Math.floor(x0) - 1); x < Math.min(cw, Math.ceil(x0 + w) + 1); x++) X[y * cw + x] = 1;
    }
  }
  return { w: cw, h: ch, C, X, k };
}

// ---------- 和截图比：一格一格（cell 是缩小后的 8 像素 = 原图 16 像素）----------
function compare(img, sc, opt = {}) {
  const k = opt.k || 0.5, R = render(sc, k), W0 = sc.win, cell = opt.cell || 8, cols = Math.ceil(R.w / cell), rows = Math.ceil(R.h / cell);
  // 截图缩成同样大小（每个缩小后的像素取原图对应一块的平均）
  const real = new Float32Array(R.w * R.h * 3), Lr = new Float32Array(R.w * R.h), step = 1 / k;
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) {
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) { const sx = Math.min(img.w - 1, Math.round(W0.x + x * step + i)), sy = Math.min(img.h - 1, Math.round(W0.y + y * step + j)), q = (sy * img.w + sx) * 4; b += img.data[q]; g += img.data[q + 1]; r += img.data[q + 2]; n++; }
    const o = (y * R.w + x) * 3; real[o] = r / n; real[o + 1] = g / n; real[o + 2] = b / n; Lr[y * R.w + x] = (real[o] * 77 + real[o + 1] * 150 + real[o + 2] * 29) / 256;
  }
  const miss = new Uint8Array(cols * rows), why = new Uint8Array(cols * rows);   // why：1 颜色不对，2 有细节没解释
  const DIFF = new Float32Array(cols * rows), DEV = new Float32Array(cols * rows), DEVD = new Float32Array(cols * rows), XS = new Float32Array(cols * rows), CH = new Float32Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    let cr = [0, 0, 0], cd = [0, 0, 0], n = 0, xs = 0, lm = 0, ld = 0;
    const x1 = Math.min(R.w, (cx + 1) * cell), y1 = Math.min(R.h, (cy + 1) * cell);
    for (let y = cy * cell; y < y1; y++) for (let x = cx * cell; x < x1; x++) { const o = (y * R.w + x) * 3; cr[0] += real[o]; cr[1] += real[o + 1]; cr[2] += real[o + 2]; cd[0] += R.C[o]; cd[1] += R.C[o + 1]; cd[2] += R.C[o + 2]; xs += R.X[y * R.w + x]; lm += Lr[y * R.w + x]; ld += (R.C[o] * 77 + R.C[o + 1] * 150 + R.C[o + 2] * 29) / 256; n++; }
    if (!n) continue;
    lm /= n; ld /= n; let dev = 0, devD = 0;
    for (let y = cy * cell; y < y1; y++) for (let x = cx * cell; x < x1; x++) { const o = (y * R.w + x) * 3; dev += Math.abs(Lr[y * R.w + x] - lm); devD += Math.abs((R.C[o] * 77 + R.C[o + 1] * 150 + R.C[o + 2] * 29) / 256 - ld); }
    const i = cy * cols + cx;
    DIFF[i] = (Math.abs(cr[0] - cd[0]) + Math.abs(cr[1] - cd[1]) + Math.abs(cr[2] - cd[2])) / n; DEV[i] = dev / n; DEVD[i] = devD / n; XS[i] = xs / n;
    // 色度起伏：红减绿、蓝减绿在这一格里变化多大（灰色的字三个通道一起变，这个是 0；照片、彩图很大）
    const mrg = (cr[0] - cr[1]) / n, mbg = (cr[2] - cr[1]) / n; let ch = 0; for (let y = cy * cell; y < y1; y++) for (let x = cx * cell; x < x1; x++) { const o = (y * R.w + x) * 3; ch += Math.abs(real[o] - real[o + 1] - mrg) + Math.abs(real[o + 2] - real[o + 1] - mbg); } CH[i] = ch / n / 2;
  }
  // 画的边：明暗跳变的像素，再往外扩两个像素（边画歪一两个像素、正好压在格子线上，也算解释了）
  const LD = new Float32Array(R.w * R.h); for (let i = 0; i < LD.length; i++) LD[i] = (R.C[i * 3] * 77 + R.C[i * 3 + 1] * 150 + R.C[i * 3 + 2] * 29) / 256;
  const Ed = new Uint8Array(R.w * R.h);
  for (let y = 0; y < R.h; y++) for (let x = 0; x < R.w; x++) { const i = y * R.w + x; if ((x + 1 < R.w && Math.abs(LD[i] - LD[i + 1]) > 18) || (y + 1 < R.h && Math.abs(LD[i] - LD[i + R.w]) > 18)) for (let dy = -2; dy <= 3; dy++) for (let dx = -2; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < R.w && yy < R.h) Ed[yy * R.w + xx] = 1; } }
  const ED = new Float32Array(cols * rows);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) { let e = 0, n = 0; for (let y = cy * cell; y < Math.min(R.h, (cy + 1) * cell); y++) for (let x = cx * cell; x < Math.min(R.w, (cx + 1) * cell); x++) { e += Ed[y * R.w + x]; n++; } ED[cy * cols + cx] = n ? e / n : 0; }
  // 截图这一格有起伏（字、图、边），画的这一格里有没有对应的边 / 字 / 图标
  let bad = 0;
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const i = cy * cols + cx; let nx = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x = cx + dx, y = cy + dy; if (x < 0 || y < 0 || x >= cols || y >= rows) continue; nx = Math.max(nx, XS[y * cols + x]); }
    let m = 0;
    if (DEV[i] > 12 && nx < 0.15 && ED[i] < 0.06 && DEVD[i] < DEV[i] * 0.35) m = 2;          // 有东西没解释（先看这个：照片、认不出的控件）
    else if (DIFF[i] > (XS[i] > 0.3 ? 120 : 54)) m = 1;                  // 颜色 / 框没看对
    if (m) { miss[i] = 1; why[i] = m; bad++; }
  }
  // 连成一块一块的「没看懂」（至少 3 格）
  const seen = new Uint8Array(cols * rows), misses = [];
  for (let i = 0; i < miss.length; i++) {
    if (!miss[i] || seen[i]) continue;
    let x0 = cols, y0 = rows, x1 = -1, y1 = -1, n = 0, c2 = 0; const st = [i]; seen[i] = 1;
    while (st.length) { const p = st.pop(), x = p % cols, y = (p / cols) | 0; n++; if (why[p] === 2) c2++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const nx = x + dx, ny = y + dy; if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue; const q = ny * cols + nx; if (miss[q] && !seen[q]) { seen[q] = 1; st.push(q); } } }
    if (n < 3) continue;
    const s = cell / k;
    // 满是各种颜色的细碎起伏：多半是一张图片（照片、封面）——内容没认，但知道是图
    let cn = 0; for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const q = y * cols + x; if (miss[q] && CH[q] > 8 && DEV[q] > 8) cn++; } const pic = cn >= n * 0.5 ? 1 : 0;
    misses.push({ x: Math.round(W0.x + x0 * s), y: Math.round(W0.y + y0 * s), w: Math.round((x1 - x0 + 1) * s), h: Math.round((y1 - y0 + 1) * s), cells: n, kind: pic ? "picture" : c2 >= n / 2 ? "detail" : "color" });
  }
  misses.sort((a, b) => b.cells - a.cells);
  return { score: Math.round((1 - bad / Math.max(1, cols * rows)) * 1000) / 1000, cells: { cols, rows, size: cell / k, miss: Buffer.from(miss).toString("base64") }, misses: misses.slice(0, 12), bad, total: cols * rows };
}
// 一句话（pc_see 里）：「画回去对照：像 91%；没看懂：右下角一块（有细节）」
function say(chk, win) {
  if (!chk) return "";
  const where = (m) => { const cx = (m.x + m.w / 2 - win.x) / win.w, cy = (m.y + m.h / 2 - win.y) / win.h; return (cy < 0.33 ? "上" : cy > 0.67 ? "下" : "中") + (cx < 0.33 ? "左" : cx > 0.67 ? "右" : "间"); };
  const ms = chk.misses.filter((m) => m.cells >= 4).slice(0, 3);
  return `画回去对照：像 ${Math.round(chk.score * 100)}%` + (ms.length ? "；没看懂：" + ms.map((m) => `${where(m)}一块 ${m.w}×${m.h}（${m.kind === "picture" ? "像是一张图片，内容没认" : m.kind === "detail" ? "有东西没认出来" : "颜色 / 框没看对"}）`).join("、") : "");
}

module.exports = { scene, svg, render, compare, say, hex, blocks };
