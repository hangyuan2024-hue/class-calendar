// 思维导图怎么排、怎么画（思维导图页的编辑器、投影上整屏显示都用它）：中心在左，往右长，每个一级分支一个颜色
//   LaoMap.layout(树, { collapsed }) → { items: [{ n, x, y, w, h, level, color, lines, parent }], w, h }
//   LaoMap.svg(树, { collapsed, sel, fresh }) → SVG 字符串
(function (root) {
  "use strict";
  const COLORS = ["#d9480f", "#1971c2", "#2b8a3e", "#9c36b5", "#e67700", "#0b7285", "#c2255c", "#5c940d"];
  const STY = [
    { font: 700, size: 22, padX: 18, padY: 11, line: 30 },   // 中心
    { font: 600, size: 17, padX: 13, padY: 8, line: 24 },    // 一级
    { font: 400, size: 15, padX: 6, padY: 5, line: 21 },     // 再往下
  ];
  const sty = (l) => STY[Math.min(l, 2)];
  const MAXW = [360, 300, 260];
  const FAMILY = '"Microsoft YaHei UI", "PingFang SC", "Noto Sans CJK SC", system-ui, sans-serif';
  let cv = null;
  function measure(text, l) {
    const s = sty(l);
    try {
      cv = cv || document.createElement("canvas").getContext("2d");
      cv.font = `${s.font} ${s.size}px ${FAMILY}`;
      return (t) => cv.measureText(t).width;
    } catch (e) { return (t) => [...t].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? s.size : s.size * 0.56), 0); }
  }
  // 太长的字折成几行（中文按字折，英文尽量按词）
  function wrap(text, l) {
    const m = measure(text, l), max = MAXW[Math.min(l, 2)] - sty(l).padX * 2, out = [];
    let cur = "";
    for (const tok of String(text).match(/[A-Za-z0-9_.,'%+\-=/]+|\s+|./gu) || [""]) {
      if (m(cur + tok) <= max || !cur) cur += tok;
      else { out.push(cur.trim()); cur = tok.trimStart(); }
      while (m(cur) > max && cur.length > 1) { let i = cur.length - 1; while (i > 1 && m(cur.slice(0, i)) > max) i--; out.push(cur.slice(0, i)); cur = cur.slice(i); }
    }
    if (cur.trim() || !out.length) out.push(cur.trim());
    return { lines: out, w: Math.ceil(Math.max(...out.map(m))) + sty(l).padX * 2 };
  }
  const keyOf = (n) => n.k != null ? n.k : n.id;
  function layout(t, o = {}) {
    const col = o.collapsed || new Set(), items = [];
    const GAP = [26, 14, 8], HGAP = 52;
    function size(n, l) { const { lines, w } = wrap(n.text || "", l); const s = sty(l); return { lines, w: Math.max(w, l === 0 ? 120 : 40), h: lines.length * s.line + s.padY * 2 }; }
    // 先量每棵子树多高，再从上往下摆
    function measureTree(n, l) {
      const sz = size(n, l), kids = col.has(keyOf(n)) ? [] : n.children || [];
      const ks = kids.map((c) => measureTree(c, l + 1));
      const gap = GAP[Math.min(l, 2)];
      const kh = ks.reduce((a, c) => a + c.H, 0) + Math.max(0, ks.length - 1) * gap;
      return { n, l, ...sz, ks, H: Math.max(sz.h, kh), kh, gap };
    }
    function place(m, x, top, color, parent) {
      const y = top + m.H / 2 - m.h / 2;
      const it = { n: m.n, x, y, w: m.w, h: m.h, level: m.l, color, lines: m.lines, parent, kids: (m.n.children || []).length, folded: col.has(keyOf(m.n)) };
      items.push(it);
      let cy = top + (m.H - m.kh) / 2;
      m.ks.forEach((c, i) => { place(c, x + m.w + HGAP, cy, m.l === 0 ? COLORS[i % COLORS.length] : color, it); cy += c.H + m.gap; });
      return it;
    }
    if (!t) return { items, w: 0, h: 0 };
    const M = measureTree(t, 0);
    place(M, 0, 0, "#212529", null);
    const w = Math.max(...items.map((i) => i.x + i.w)), h = M.H;
    return { items, w, h };
  }
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  function tint(hex, a) { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; }
  function svg(t, o = {}) {
    const L = layout(t, o), P = o.pad == null ? 40 : o.pad;
    const W = Math.ceil(L.w + P * 2), H = Math.ceil(L.h + P * 2);
    let links = "", nodes = "";
    for (const it of L.items) {
      const s = sty(it.level), x = it.x + P, y = it.y + P, k = keyOf(it.n);
      const sel = o.sel != null && o.sel === k, fresh = o.fresh && o.fresh.has(k);
      if (it.parent) {
        const p = it.parent, x1 = p.x + P + p.w, y1 = p.level >= 2 ? p.y + P + p.h : p.y + P + p.h / 2, x2 = x, y2 = it.level >= 2 ? y + it.h : y + it.h / 2, mx = (x1 + x2) / 2;
        links += `<path d="M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}" fill="none" stroke="${it.color}" stroke-width="${it.level === 1 ? 3 : 2}" stroke-linecap="round"/>`;
      }
      const tx = it.lines.map((ln, i) => `<tspan x="${x + s.padX}" y="${y + s.padY + s.line * i + s.line / 2}">${esc(ln) || " "}</tspan>`).join("");
      let box;
      if (it.level === 0) box = `<rect x="${x}" y="${y}" width="${it.w}" height="${it.h}" rx="12" fill="#212529"/>`;
      else if (it.level === 1) box = `<rect x="${x}" y="${y}" width="${it.w}" height="${it.h}" rx="9" fill="${tint(it.color, 0.1)}" stroke="${it.color}" stroke-width="2"/>`;
      else box = `<rect x="${x}" y="${y}" width="${it.w}" height="${it.h}" rx="4" fill="transparent"/><path d="M${x},${y + it.h} H${x + it.w}" stroke="${it.color}" stroke-width="2" stroke-linecap="round"/>`;
      const ring = sel ? `<rect class="mm-sel" x="${x - 4}" y="${y - 4}" width="${it.w + 8}" height="${it.h + 8}" rx="12" fill="none" stroke="#228be6" stroke-width="2.5" stroke-dasharray="${it.level >= 2 ? "0" : "0"}"/>` : "";
      const glow = fresh ? `<rect class="mm-fresh" x="${x - 6}" y="${y - 6}" width="${it.w + 12}" height="${it.h + 12}" rx="14" fill="${tint("#fab005", 0.35)}"/>` : "";
      const fold = it.kids ? `<g class="mm-fold" data-fold="${esc(k)}"><circle cx="${x + it.w + 9}" cy="${y + (it.level >= 2 ? it.h : it.h / 2)}" r="${it.folded ? 9 : 6}" fill="#fff" stroke="${it.level === 0 ? "#212529" : it.color}" stroke-width="1.6"/>${it.folded ? `<text x="${x + it.w + 9}" y="${y + (it.level >= 2 ? it.h : it.h / 2) + 0.5}" font-size="10" text-anchor="middle" dominant-baseline="middle" fill="${it.level === 0 ? "#212529" : it.color}" font-family='${FAMILY}'>${it.kids}</text>` : ""}</g>` : "";
      nodes += `<g class="mm-n" data-k="${esc(k)}">${glow}${box}${ring}<text font-family='${FAMILY}' font-size="${s.size}" font-weight="${s.font}" fill="${it.level === 0 ? "#fff" : "#212529"}" dominant-baseline="middle">${tx}</text>${o.noFold ? "" : fold}</g>`;
    }
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" ${o.label ? `role="img" aria-label="${esc(o.label)}"` : ""}>${o.bg ? `<rect width="${W}" height="${H}" fill="${o.bg}"/>` : ""}<g>${links}</g><g>${nodes}</g></svg>`, w: W, h: H, layout: L, pad: P };
  }
  // 树的小工具：编号、找、数
  let seq = 0;
  function keyed(t) { const w = (n) => { n.k = n.k != null ? n.k : "k" + (++seq); (n.children = n.children || []).forEach(w); return n; }; return t ? w(t) : t; }
  function find(t, k, parent = null) { if (!t) return null; if (keyOf(t) === k) return { n: t, parent }; for (const c of t.children || []) { const r = find(c, k, t); if (r) return r; } return null; }
  function plain(t) { return t ? { ...(t.id ? { id: t.id } : {}), text: t.text, children: (t.children || []).map(plain) } : null; }
  function count(t) { return t ? 1 + (t.children || []).reduce((a, c) => a + count(c), 0) : 0; }
  const api = { layout, svg, wrap, keyed, find, plain, count, COLORS };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.LaoMap = api;
})(typeof window !== "undefined" ? window : this);
