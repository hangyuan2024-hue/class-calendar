// 「它眼里的样子」画成一张 SVG：右下角的小窗（mind.html）和控制大屏（dash.html）共用这一份
//   m：{ app, title, state, w, h, score, bg, blocks, boxes, texts, glyphs, marks, doing, cursor, logic, memory }（坐标是窗口里的像素；core/mind.js 算好）
//   opt.trail：AI 的鼠标走过的点 [{x,y}]（大屏上画一条渐隐的轨迹）
"use strict";
(function () {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const hex = (c) => (Array.isArray(c) ? "#" + c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("") : "none");
  const SRC = { learned: "#3ecf8e", user: "#3ecf8e", tip: "#4ea3ff", uia: "#4ea3ff", transfer: "#9b8cff", shape: "#f3c34b", place: "#f3c34b" };
  const num = (v) => (Number.isFinite(+v) ? +v : 0);
  function svg(m, opt = {}) {
    const W = Math.max(1, num(m.w)), H = Math.max(1, num(m.h)), out = [];
    out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet" font-family="Microsoft YaHei UI, PingFang SC, Noto Sans CJK SC, sans-serif">`);
    out.push(`<rect x="0" y="0" width="${W}" height="${H}" fill="${hex(m.bg || [40, 46, 56])}"/>`);
    for (const b of m.blocks || []) out.push(`<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" fill="${hex(b.c)}"${b.mem ? ' opacity=".55"' : ""}/>`);
    for (const b of m.boxes || []) out.push(`<rect x="${num(b.x)}" y="${num(b.y)}" width="${num(b.w)}" height="${num(b.h)}" rx="${num(b.r)}" fill="${b.fill ? hex(b.fill) : "none"}"${b.stroke ? ` stroke="${hex(b.stroke)}" stroke-width="1.5"` : ""}/>`);
    for (const t of m.texts || []) out.push(`<text x="${num(t.x)}" y="${num(t.y) + num(t.h) * 0.84}" font-size="${Math.max(6, num(t.h) * 0.92)}" fill="${hex(t.c || [30, 30, 30])}"${t.b ? ' font-weight="700"' : ""} textLength="${Math.max(1, num(t.w))}" lengthAdjust="spacingAndGlyphs">${esc(t.s)}</text>`);
    for (const g of m.glyphs || []) {
      if (g.d) out.push(`<path d="${esc(g.d)}" transform="translate(${num(g.x)} ${num(g.y)}) scale(${num(g.w)} ${num(g.h)})" fill="${hex(g.c || [90, 90, 90])}" fill-rule="evenodd"/>`);
      if (!g.named) out.push(`<rect x="${num(g.x) - 3}" y="${num(g.y) - 3}" width="${num(g.w) + 6}" height="${num(g.h) + 6}" rx="3" fill="none" stroke="#f3c34b" stroke-width="1.5" stroke-dasharray="3 2"/><text x="${num(g.x) + num(g.w) + 3}" y="${num(g.y) + 6}" font-size="12" fill="#f3c34b">?</text>`);
      else if (g.label) out.push(`<circle cx="${num(g.x) + num(g.w) + 3}" cy="${num(g.y) - 2}" r="3" fill="${SRC[g.src] || "#e9edf2"}"/>`);
    }
    for (const k of m.marks || []) {
      const col = k.t === "scroll" ? "#4ea3ff" : k.t === "type" ? "#3ecf8e" : k.t === "ad" ? "#ff5a5f" : k.t === "video" ? "#9b8cff" : "#c9d3de";
      out.push(`<rect x="${num(k.x)}" y="${num(k.y)}" width="${num(k.w)}" height="${num(k.h)}" rx="6" fill="${k.t === "video" ? "rgba(155,140,255,.12)" : "none"}" stroke="${col}" stroke-width="2.5" stroke-dasharray="9 6"/>`);
      // 在播的流（视频）：里面是内容不是界面，只标「在播」
      if (k.t === "video") { const fs = Math.max(14, Math.min(num(k.h) / 6, W / 40)); out.push(`<text x="${num(k.x) + fs * 0.5}" y="${num(k.y) + fs * 1.3}" font-size="${fs}" fill="#cfc6ff">▶ 在播</text>`); }
    }
    // AI 的鼠标走过的路（大屏）：越早越淡
    const tr = (opt.trail || []).filter((p) => p && Number.isFinite(+p.x) && Number.isFinite(+p.y));
    if (tr.length > 1) {
      const sw = Math.max(2, W / 420);
      for (let i = 1; i < tr.length; i++) out.push(`<line x1="${num(tr[i - 1].x)}" y1="${num(tr[i - 1].y)}" x2="${num(tr[i].x)}" y2="${num(tr[i].y)}" stroke="#5cf2ff" stroke-width="${sw}" stroke-linecap="round" opacity="${(0.12 + 0.75 * (i / tr.length)).toFixed(2)}"/>`);
    }
    if (m.doing && m.doing.x != null) {
      const d = m.doing, r = Math.max(14, Math.max(num(d.w), num(d.h)) * 0.7);
      out.push(`<circle class="ring" cx="${num(d.x)}" cy="${num(d.y)}" r="${r}" fill="none" stroke="#ff5a5f" stroke-width="4"/>`);
      // 按记忆猜点了以后会冒出什么：虚线框里一行一行写出来（点完就知道猜得对不对）
      if (Array.isArray(d.expect) && d.expect.length) {
        const fs = Math.max(16, W / 46), lh = fs * 1.35, bw = Math.min(W * 0.4, fs * 9), bh = lh * (d.expect.length + 1) + fs * 0.5;
        const bx = Math.min(W - bw - 4, num(d.x) + r + 6), by = Math.min(H - bh - 4, Math.max(4, num(d.y) - lh));
        out.push(`<rect x="${bx}" y="${by}" width="${bw}" height="${bh}" rx="6" fill="rgba(16,21,28,.82)" stroke="#ff9f9f" stroke-width="2" stroke-dasharray="6 4"/>`);
        out.push(`<text x="${bx + fs * 0.5}" y="${by + lh}" font-size="${fs}" fill="#ffb4b4">我猜会出现：</text>`);
        d.expect.slice(0, 5).forEach((t, i) => out.push(`<text x="${bx + fs * 0.5}" y="${by + lh * (i + 2)}" font-size="${fs}" fill="#e9eef4">${esc(t)}</text>`));
      }
    }
    // 它的光标
    if (m.cursor) { const c = m.cursor, k = Math.max(1.4, W / 600); out.push(`<path d="M0 0 L0 17 L4.5 13 L7.5 20 L10 19 L7 12 L12.5 12 Z" transform="translate(${num(c.x)} ${num(c.y)}) scale(${k})" fill="#ffffff" stroke="#111" stroke-width="1.2" stroke-linejoin="round"/>`); }
    out.push("</svg>");
    return out.join("");
  }
  window.lgMindSvg = { svg, esc, hex, num };
})();
