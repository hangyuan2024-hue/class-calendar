// GCA v3 · 素描层（gca-sketch）：把窗口的真截图重绘成一张「草图」交给云端看——云端只看草图，看不到真截图。
//   不是给截图加滤镜（铅笔画会把小字、图标糊掉，也去不掉隐私），是按本机认出来的东西重新画：
//     1. 底：窗口缩到长边 1280，颜色压到 6×6×6 档——分块、弹窗、遮罩、选中行一眼看得出，照片的细节没了
//     2. 照片区：颜色又多又杂的一片（照片、头像、封面、视频画面）换成一块平均色 + 「IMG」，不上传内容
//     3. 界面上的字、图标：原样贴回（字是决定点哪的依据，必须清楚）
//     4. 敏感的字（手机号、身份证号、银行卡号、邮箱、金额；严谨模式下和这件事无关的长段文字也算）：换成一块底色 + 占位编号（PH1、ID1……），
//        同一个值在一件事里编号不变；文字清单里写成〈手机号#PH1〉，云端说「点〈名字#TX2〉那一行」本机按编号找回真位置
//     5. 每个东西标上编号（和文字清单的 [编号] 一样），图标也标——云端看着图标的样子按编号点，不用再让本机眼手找；
//        认得不确定的（控件报的名字和认出的字对不上）画虚线框、编号后面加「?」
//   纯 JS（raster.js），不靠浏览器、不占显卡；1280×800 一张约几十毫秒。
"use strict";
const R = require("./raster");
const TXT = require("./sight-text");

// ---- 敏感字：按格式认（不靠模型）；kind 决定占位前缀 ----
const PII = [
  { k: "ID", name: "身份证号", re: /\d{17}[\dXx]|\d{15}/ },
  { k: "CARD", name: "卡号", re: /(?:\d[ -]?){16,19}/ },
  { k: "PH", name: "手机号", re: /(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}/ },
  { k: "MAIL", name: "邮箱", re: /[\w.+-]+@[\w-]+\.[\w.]+/ },
  { k: "AMT", name: "金额", re: /[¥￥$]\s?\d[\d,]*(\.\d+)?|\d[\d,]*(\.\d+)?\s?(元|万元|块钱)/ },
  { k: "PWD", name: "密码", re: /^[•●*·]{4,}$/ },
];
// 目标里的关键字（书名号、引号里的，和两个字以上的中文词）：含这些字的段落和这件事有关，严谨模式下也照样露
function goalWords(goal) {
  const g = String(goal || ""), out = new Set();
  for (const m of g.matchAll(/[《「“"]([^》」”"]{1,30})[》」”"]/g)) out.add(TXT.norm(m[1]));
  for (const m of g.matchAll(/[一-龥A-Za-z0-9]{2,}/g)) if (m[0].length <= 12) out.add(TXT.norm(m[0]));
  return [...out].filter((x) => x.length >= 2);
}
// 一段字要不要换成占位：返回 { k, name } 或 null
//   policy：pii（默认，只换敏感格式）/ strict（另外把主区里和目标无关的长段文字也换掉：聊天内容、文档正文这些）
function sensitive(e, o = {}) {
  const t = String(e.text || "");
  if (!t || e.src === "icon") return null;
  for (const p of PII) if (p.re.test(t.replace(/\s+/g, "")) || p.re.test(t)) return p;
  if (o.policy === "strict" && e.zone === "main" && [...t].length > 8 && !(o.keep || []).some((w) => TXT.norm(t).includes(w))) return { k: "TX", name: "文字" };
  return null;
}

// ---- 图像的小工具（BGRA） ----
const at = (im, x, y) => (y * im.w + x) * 4;
function posterize(im, step = 51) {
  const d = im.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = Math.round(d[i] / step) * step; d[i + 1] = Math.round(d[i + 1] / step) * step; d[i + 2] = Math.round(d[i + 2] / step) * step; }
  return im;
}
function paste(dst, src, x, y, w, h) {
  x = Math.max(0, x | 0); y = Math.max(0, y | 0); w = Math.min(dst.w - x, Math.ceil(w)); h = Math.min(dst.h - y, Math.ceil(h));
  for (let j = 0; j < h; j++) src.data.copy(dst.data, at(dst, x, y + j), at(src, x, y + j), at(src, x + w, y + j));
}
// 一块的平均色（[r,g,b]）和边上的颜色（给占位块当底色，和周围融在一起）
function meanOf(im, x, y, w, h) {
  let r = 0, g = 0, b = 0, n = 0;
  for (let j = Math.max(0, y | 0); j < Math.min(im.h, (y + h) | 0); j += 2) for (let i = Math.max(0, x | 0); i < Math.min(im.w, (x + w) | 0); i += 2) { const q = at(im, i, j); b += im.data[q]; g += im.data[q + 1]; r += im.data[q + 2]; n++; }
  return n ? [r / n | 0, g / n | 0, b / n | 0] : [200, 200, 200];
}
function edgeColor(im, x, y, w, h) {
  const pts = [];
  for (let i = 0; i < 8; i++) { pts.push([x - 2 + (w + 4) * i / 7, y - 2], [x - 2 + (w + 4) * i / 7, y + h + 2]); }
  const c = pts.map(([px, py]) => { px = Math.max(0, Math.min(im.w - 1, px | 0)); py = Math.max(0, Math.min(im.h - 1, py | 0)); const q = at(im, px, py); return [im.data[q + 2], im.data[q + 1], im.data[q]]; });
  c.sort((a, b) => a[0] + a[1] + a[2] - (b[0] + b[1] + b[2]));
  return c[c.length >> 1];
}
const lum = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
// 照片区：24 像素一格，颜色种类多（> 28 种，按 3 位一通道分桶）又起伏大的格子连成片；字、图标盖着的格子不算
function photoBlocks(im, skip, T = 24) {
  const cols = Math.ceil(im.w / T), rows = Math.ceil(im.h / T), hot = new Uint8Array(cols * rows);
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    const seen = new Set(); let s = 0, s2 = 0, n = 0;
    for (let y = ty * T; y < Math.min(im.h, ty * T + T); y += 2) for (let x = tx * T; x < Math.min(im.w, tx * T + T); x += 2) {
      const q = at(im, x, y), b = im.data[q], g = im.data[q + 1], r = im.data[q + 2];
      seen.add(((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5)); const l = 0.299 * r + 0.587 * g + 0.114 * b; s += l; s2 += l * l; n++;
    }
    const sd = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    if (seen.size > 28 && sd > 22) hot[ty * cols + tx] = 1;
  }
  for (const b of skip) { const x0 = Math.floor(b.x / T), x1 = Math.floor((b.x + b.w) / T), y0 = Math.floor(b.y / T), y1 = Math.floor((b.y + b.h) / T); for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (x >= 0 && y >= 0 && x < cols && y < rows) { const cover = Math.min(b.x + b.w, x * T + T) - Math.max(b.x, x * T); if (cover > T * 0.5) hot[y * cols + x] = 0; } }
  // 连成片（4 邻接），至少 4 格才算照片（零散的几格是花哨按钮、渐变）
  const seen = new Uint8Array(cols * rows), out = [];
  for (let i = 0; i < hot.length; i++) {
    if (!hot[i] || seen[i]) continue;
    const st = [i]; seen[i] = 1; let n = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
    while (st.length) { const c = st.pop(), cx = c % cols, cy = (c / cols) | 0; n++; x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = Math.max(y1, cy);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = cx + dx, ny = cy + dy, k = ny * cols + nx; if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && hot[k] && !seen[k]) { seen[k] = 1; st.push(k); } } }
    if (n >= 4) out.push({ x: x0 * T, y: y0 * T, w: (x1 - x0 + 1) * T, h: (y1 - y0 + 1) * T, n });
  }
  return out;
}
// 虚线框（不确定的东西）
function dashed(im, x, y, w, h, c) { for (let i = 0; i < w; i += 8) { R.fill(im, x + i, y, 4, 2, c); R.fill(im, x + i, y + h - 2, 4, 2, c); } for (let j = 0; j < h; j += 8) { R.fill(im, x, y + j, 2, 4, c); R.fill(im, x + w - 2, y + j, 2, 4, c); } }

// ---- 一件事里的占位编号表：同一个值编号不变 ----
function codebook() {
  const by = new Map(), cnt = {};
  return {
    code(kind, text) { const key = kind + "|" + TXT.norm(text); if (!by.has(key)) { cnt[kind] = (cnt[kind] || 0) + 1; by.set(key, kind + cnt[kind]); } return by.get(key); },
    size: () => by.size,
  };
}

// 主函数：S = gca-see 认出来的这一屏；img = 窗口那一块的真截图（BGRA，和 S.win 同一块）
//   o.goal（决定哪些字和这件事有关）、o.policy（pii / strict）、o.maxEdge（默认 1280）、o.book（一件事共用的占位编号表）、o.marks（标编号，默认标）
function render(S, img, o = {}) {
  const t0 = Date.now();
  const book = o.book || codebook(), keep = goalWords(o.goal);
  const k = Math.min(1, (o.maxEdge || 1280) / Math.max(img.w, img.h));
  const W = Math.max(1, Math.round(img.w * k)), H = Math.max(1, Math.round(img.h * k));
  const orig = k < 1 ? R.scale(img, W, H) : R.copy(img);
  const im = posterize(R.copy(orig));
  const sx = (v) => (v - S.win.x) * (W / S.win.w), sy = (v) => (v - S.win.y) * (H / S.win.h);
  const box = (e) => ({ x: sx(e.box.x), y: sy(e.box.y), w: e.box.w * (W / S.win.w), h: e.box.h * (H / S.win.h) });
  const els = (S.els || []).filter((e) => e.box && e.box.w > 0 && e.box.h > 0);
  // 照片区（字、图标盖着的格子不算照片）
  const photos = o.photos === false ? [] : photoBlocks(orig, els.map(box));
  for (const p of photos) { const c = meanOf(orig, p.x, p.y, p.w, p.h); R.fill(im, p.x, p.y, p.w, p.h, c); R.rect(im, p.x, p.y, p.w, p.h, lum(c) > 128 ? [90, 90, 90] : [220, 220, 220], 2); R.text(im, p.x + 4, p.y + 4, "IMG", 2, lum(c) > 128 ? [60, 60, 60] : [235, 235, 235], null); }
  // 先定哪些要占位：一段一段看，再把同一行挨着的几段拼起来看（OCR 常把「138 1234 5678」拆成两三段，单看每段都不像手机号）
  const masked = new Map(), uncertain = [], hide = new Map();
  for (const e of els) { const s = sensitive(e, { policy: o.policy, keep }); if (s) hide.set(e, s); }
  for (const z of Object.values(S.rows || {})) for (const r of z) {
    const seq = r.els.filter((e) => e.src !== "icon").sort((a, b) => a.box.x - b.box.x);
    for (let i = 0; i < seq.length; i++) for (let j = i + 1; j < Math.min(seq.length, i + 4); j++) {
      const part = seq.slice(i, j + 1); if (part.some((e) => hide.has(e))) continue;
      const s2 = sensitive({ text: part.map((e) => e.text).join(""), zone: part[0].zone }, { policy: "pii" });
      if (s2) { const code = book.code(s2.k, part.map((e) => e.text).join("")); for (const e of part) hide.set(e, { ...s2, code }); }
    }
  }
  // 字和图标：原样贴回（先贴完，占位块最后画——挨着的字贴的时候多贴的一像素边不会盖到占位块上）
  for (const e of els) {
    if (hide.has(e)) continue;
    const b = box(e); paste(im, orig, b.x - 1, b.y - 1, b.w + 2, b.h + 2);
    // 不确定：控件报的名字和认出的字对不上（两个来源打架，不替它挑）；多帧投票也定不下来的（gca-vote 标的）；图标原样贴着、云端自己看形状，不算不确定
    if (e.uncertain || (e.uia && e.uia.name && e.src === "ocr" && TXT.sim(e.uia.name, e.text) < 0.5)) uncertain.push(e.id);
  }
  const maskBoxes = [];
  for (const [e, s] of hide) {
    const b = box(e), code = s.code || book.code(s.k, e.text), bg = edgeColor(orig, b.x, b.y, b.w, b.h), fg = lum(bg) > 128 ? [70, 70, 70] : [225, 225, 225];
    R.fill(im, b.x, b.y, b.w, b.h, bg); R.rect(im, b.x, b.y, b.w, b.h, fg, 1);
    const kk = b.h >= 20 ? 2 : 1; R.text(im, b.x + 2, b.y + Math.max(0, (b.h - 9 * kk) / 2), code, kk, fg, null);
    masked.set(e.id, { code, name: s.name }); maskBoxes.push({ b, bg });
  }
  // 编号：找一个不盖住任何字、图标、别的编号的位置（左上外 → 右上外 → 左下外 → 左边中间 → 右边中间），都占了才退回左上外；
  //   不确定的画虚线框、编号后加「?」
  let marks = 0, moved = 0;
  const boxes = els.map(box), placed = [];
  const hit = (r) => boxes.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y) || placed.some((q) => r.x < q.x + q.w && r.x + r.w > q.x && r.y < q.y + q.h && r.y + r.h > q.y);
  if (o.marks !== false) {
    const unc = new Set(uncertain);
    for (const e of els.slice(0, o.maxMarks || 180)) {
      const b = box(e), c = R.COLORS[e.id % R.COLORS.length], kk = W >= 900 ? 2 : 1;
      if (unc.has(e.id)) dashed(im, b.x - 2, b.y - 2, b.w + 4, b.h + 4, [245, 130, 48]);
      const label = String(e.id) + (unc.has(e.id) ? "?" : ""), lw = (label.length * 6 + 1) * kk, lh = 9 * kk;
      const clampR = (r) => ({ x: Math.max(0, Math.min(W - lw, r.x)), y: Math.max(0, Math.min(H - lh, r.y)), w: lw, h: lh });
      const cands = [{ x: b.x - lw - 1, y: b.y - lh + 2 }, { x: b.x + b.w + 1, y: b.y - lh + 2 }, { x: b.x - lw - 1, y: b.y + b.h - 2 }, { x: b.x - lw - 2, y: b.y + (b.h - lh) / 2 }, { x: b.x + b.w + 2, y: b.y + (b.h - lh) / 2 }].map(clampR);
      let r = cands.find((q) => !hit(q)); if (!r) r = cands[0]; else if (r !== cands[0]) moved++;
      R.text(im, r.x, r.y, label, kk, [255, 255, 255], c); placed.push(r); marks++;
    }
  }
  // 往返核对：草图上每一段露出来的字，像素要和原图一模一样（一样 = 云端看到的和真屏幕上写的一个字不差），
  //   被编号压了的、被照片色块盖了的，当场重贴一遍；占位块里不能留一点原图（抽样核对）；敏感格式不能在露出来的字里漏网
  const check = verify(S, { im, orig, W, H, box, hide, masked, maskBoxes, placed, keep, policy: o.policy });
  return { im, url: () => R.toDataUrl(im), w: W, h: H, k, masked, uncertain, photos: photos.length, marks, moved, check, ms: Date.now() - t0, book };
}

// 草图画完以后的核对（往返）：三件事，查出来就当场修，修不了的记在 issues 里（交给云端前 gca.js 看得到）
function verify(S, c) {
  const issues = []; let repasted = 0;
  const same = (b) => {
    let bad = 0, n = 0;
    for (let y = Math.max(0, b.y | 0); y < Math.min(c.H, (b.y + b.h) | 0); y++) for (let x = Math.max(0, b.x | 0); x < Math.min(c.W, (b.x + b.w) | 0); x++) { const q = at(c.im, x, y); n++; if (c.im.data[q] !== c.orig.data[q] || c.im.data[q + 1] !== c.orig.data[q + 1] || c.im.data[q + 2] !== c.orig.data[q + 2]) bad++; }
    return n ? bad / n : 0;
  };
  // 1. 露出来的字和原图逐像素一样；不一样（被编号压了）→ 重贴，再把压它的编号挪不了也认了（字比编号要紧）
  for (const e of S.els || []) {
    if (c.hide.has(e) || !e.box || e.src === "icon") continue;
    const b = c.box(e); if (b.w < 1 || b.h < 1) continue;
    if (same(b) > 0.002) { paste(c.im, c.orig, b.x, b.y, b.w, b.h); repasted++; if (same(b) > 0.002) issues.push(`[${e.id}] 的字贴不回原样`); }
  }
  // 2. 占位块里不能有原图：抽样核对（重贴字的时候若碰到占位块，占位块重画）
  for (const m of c.maskBoxes) {
    let leak = 0; for (let y = m.b.y + 2; y < m.b.y + m.b.h - 2; y += 3) for (let x = m.b.x + 2; x < m.b.x + m.b.w - 2; x += 5) { if (x < 0 || y < 0 || x >= c.W || y >= c.H) continue; const q = at(c.im, x | 0, y | 0); const px = [c.im.data[q + 2], c.im.data[q + 1], c.im.data[q]]; if (Math.abs(px[0] - m.bg[0]) + Math.abs(px[1] - m.bg[1]) + Math.abs(px[2] - m.bg[2]) > 30 && lum(px) !== lum(m.bg)) { const o2 = at(c.orig, x | 0, y | 0); if (c.im.data[q] === c.orig.data[o2] && c.im.data[q + 1] === c.orig.data[o2 + 1] && c.im.data[q + 2] === c.orig.data[o2 + 2]) leak++; } }
    if (leak > 3) { R.fill(c.im, m.b.x, m.b.y, m.b.w, m.b.h, m.bg); issues.push("一个占位块里漏了原图，重画了"); }
  }
  // 3. 露出来的字里不能有敏感格式（拆开的、拼起来的都在 render 里查过；这里是最后一道）
  for (const e of S.els || []) if (!c.hide.has(e) && e.src !== "icon" && sensitive(e, { policy: "pii" })) issues.push(`[${e.id}] 像是敏感信息却露着`);
  return { repasted, issues };
}

// 文字清单的去标识版本：敏感的字换成〈手机号#PH1〉（和草图上的占位编号一样）
function redact(S, masked, o = {}) {
  if (!masked || !masked.size) return S.text(o);
  const rep = new Map();
  const cl = (e) => { if (!masked.has(e.id)) return e; if (!rep.has(e)) { const m = masked.get(e.id); rep.set(e, { ...e, text: `〈${m.name}#${m.code}〉`, words: undefined }); } return rep.get(e); };
  const rows = {}; for (const z of Object.keys(S.rows || {})) rows[z] = S.rows[z].map((r) => ({ ...r, els: r.els.map(cl) }));
  const SEE = require("./gca-see");
  return SEE.describe({ win: S.win, els: S.els.map(cl), rows, lists: S.lists, windows: S.windows }, o);
}

// 占位编号 → 真的那个东西（云端说「点 PH1」时本机找回来）
function lookup(S, masked, code) { for (const [id, m] of masked) if (m.code === String(code).replace(/^#/, "").toUpperCase()) return S.byId.get(id) || null; return null; }

// 变了多少、变在哪（两张同样大的草图 / 截图）：只传变化区用
function changed(a, b, T = 16) {
  if (!a || !b || a.w !== b.w || a.h !== b.h) return { frac: 1, box: { x: 0, y: 0, w: b ? b.w : 0, h: b ? b.h : 0 } };
  let n = 0, tot = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
  for (let ty = 0; ty < b.h; ty += T) for (let tx = 0; tx < b.w; tx += T) {
    tot++; let diff = 0;
    for (let y = ty; y < Math.min(b.h, ty + T) && !diff; y += 4) for (let x = tx; x < Math.min(b.w, tx + T); x += 4) { const q = at(b, x, y); if (Math.abs(a.data[q] - b.data[q]) + Math.abs(a.data[q + 1] - b.data[q + 1]) + Math.abs(a.data[q + 2] - b.data[q + 2]) > 36) { diff = 1; break; } }
    if (diff) { n++; x0 = Math.min(x0, tx); y0 = Math.min(y0, ty); x1 = Math.max(x1, tx + T); y1 = Math.max(y1, ty + T); }
  }
  return { frac: tot ? n / tot : 0, box: n ? { x: x0, y: y0, w: Math.min(b.w, x1) - x0, h: Math.min(b.h, y1) - y0 } : null };
}

// 交给云端的一组图（两三帧一起看）：变化小（< 30%）就送「做之前的缩略图 + 做之后的缩略图 + 变化那块的清晰裁剪」，变化大就送整张草图
function packet(before, after, o = {}) {
  const ch = changed(before && before.im, after.im);
  const thumb = (sk, e) => R.toDataUrl(R.fitTo(sk.im, e));
  if (!before || ch.frac >= (o.big || 0.3) || !ch.box) return { imgs: [...(before ? [thumb(before, 480)] : []), after.url()], kind: "full", frac: ch.frac };
  const pad = 24, b = ch.box, x = Math.max(0, b.x - pad), y = Math.max(0, b.y - pad), w = Math.min(after.w - x, b.w + pad * 2), h = Math.min(after.h - y, b.h + pad * 2);
  return { imgs: [thumb(before, 480), thumb(after, 640), R.toDataUrl(R.crop(after.im, x, y, w, h))], kind: "delta", frac: ch.frac, crop: { x, y, w, h } };
}

module.exports = { render, redact, lookup, sensitive, goalWords, codebook, packet, changed, photoBlocks, PII };
