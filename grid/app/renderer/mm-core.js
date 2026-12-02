// 捞捞思维导图（捞小智版）的编辑器：捞小智自己写的，不嵌网页。
//   数据就是网站 / 课程表电脑版那种 map.json（v3、平级）：
//     nodes [{ id, text(Markdown，$公式$), color, bold, fontSize, marks, …别的字段原样留着 }]
//     edges [{ id, from: { node, side }, to: { node, side }, kind: "hierarchy" | "relation", dir, label }]
//     pos { 编号: { x, y } }（左上角）  size { 编号: { w, h } }  fold { 编号: true }  theme  line  layout
//   LaoMM.create(容器, { onChange, onSelect, onEdit }) → 编辑器
(function (root) {
  "use strict";
  const THEMES = {
    xiaozhi: { name: "捞小智", bg: "#fafafa", grid: "#efefef", root: "#111111", rootText: "#ffffff", text: "#111111", colors: ["#d9480f", "#1971c2", "#2b8a3e", "#9c36b5", "#e67700", "#0b7285", "#c2255c", "#5c940d"] },
    fresh: { name: "纸感", bg: "#f4f1e8", grid: "#dedfce", root: "#637747", rootText: "#fffef8", text: "#343b2e", colors: ["#77885e", "#6c8a94", "#b17a63", "#a18db1", "#b39758", "#749385", "#a27c87", "#838d70"] },
    warm: { name: "暖阳", bg: "#fffaf2", grid: "#f6ead6", root: "#e0683a", rootText: "#ffffff", text: "#3b2a1c", colors: ["#e0683a", "#d99a1e", "#7aa33c", "#c4567a", "#4b8bc9", "#9a6bd3", "#2f9e8f", "#b0743a"] },
    night: { name: "夜空", bg: "#121826", grid: "#1b2335", root: "#7c8cff", rootText: "#0e1220", text: "#e8edf7", colors: ["#7c8cff", "#45d1a2", "#ffc94d", "#ff8a6b", "#c08bff", "#4fc3f7", "#ff7eb6", "#a5d86a"] },
    board: { name: "黑板", bg: "#24382f", grid: "#2b4237", root: "#f5f1e3", rootText: "#24382f", text: "#f5f1e3", colors: ["#f9e27d", "#9fd8ff", "#ffb3a7", "#b8f2a8", "#e0c3ff", "#ffd1a1", "#a8f0e6", "#f5f1e3"] },
  };
  const LAYOUTS = { mind: "左右分布", right: "向右", down: "向下" };
  const LINES = { curve: "曲线", elbow: "折线", straight: "直线" };
  const MARKS = { p1: "①", p2: "②", p3: "③", done: "✅", star: "⭐", ask: "❓", warn: "⚠️", idea: "💡", pin: "📌", book: "📖", calc: "✏️", heart: "❤️" };
  const MARK_NAMES = { p1: "优先级 1", p2: "优先级 2", p3: "优先级 3", done: "完成", star: "重点", ask: "疑问", warn: "易错", idea: "想法", pin: "记住", book: "要看书", calc: "要练习", heart: "喜欢" };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const tint = (hex, a) => { const n = parseInt(String(hex).slice(1, 7), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  let seq = 0, CLIP = null;
  // 引用卡片上的小缩略图（数据和网站一样：mapLink.preview = { nodes:[{id,x,y,w,h,color}], edges:[{from,to}] }）
  function preview(map) {
    const ns = (map.nodes || []).slice(0, 240).map((n, i) => { const p = (map.pos || {})[n.id], s = (map.size || {})[n.id]; return { id: n.id, x: Number.isFinite(p && p.x) ? p.x : (i % 5) * 190, y: Number.isFinite(p && p.y) ? p.y : Math.floor(i / 5) * 110, w: Math.max(45, Math.min(800, Number(s && s.w) || 150)), h: Math.max(30, Math.min(1200, Number(s && s.h) || 70)), color: /^#[0-9a-f]{6}$/i.test(n.color || "") ? n.color : "#77885e" }; });
    const ids = new Set(ns.map((n) => n.id));
    return { nodes: ns, edges: (map.edges || []).filter((e) => e && e.from && e.to && ids.has(e.from.node) && ids.has(e.to.node)).slice(0, 400).map((e) => ({ from: e.from.node, to: e.to.node })), partial: (map.nodes || []).length > 240 };
  }
  function refSvg(v) {
    const bx = ((v && v.nodes) || []).filter((b) => [b.x, b.y, b.w, b.h].every(Number.isFinite)).slice(0, 240);
    if (!bx.length) return '<svg viewBox="0 0 300 142" aria-hidden="true"></svg>';
    const x0 = Math.min(...bx.map((b) => b.x)), y0 = Math.min(...bx.map((b) => b.y)), w = Math.max(...bx.map((b) => b.x + b.w)) - x0, h = Math.max(...bx.map((b) => b.y + b.h)) - y0, k = Math.min(274 / (w + 40), 120 / (h + 30));
    const X = (x) => ((300 - w * k) / 2 + (x - x0) * k).toFixed(1), Y = (y) => ((142 - h * k) / 2 + (y - y0) * k).toFixed(1), by = new Map(bx.map((b) => [b.id, b]));
    const ed = ((v && v.edges) || []).map((e) => { const a = by.get(e.from), b = by.get(e.to); return a && b ? `<line x1="${X(a.x + a.w / 2)}" y1="${Y(a.y + a.h / 2)}" x2="${X(b.x + b.w / 2)}" y2="${Y(b.y + b.h / 2)}"/>` : ""; }).join("");
    return `<svg viewBox="0 0 300 142" aria-hidden="true"><g fill="none" stroke="#adb5bd" stroke-width="1">${ed}</g>${bx.map((b) => `<rect x="${X(b.x)}" y="${Y(b.y)}" width="${Math.max(1, b.w * k).toFixed(1)}" height="${Math.max(1, b.h * k).toFixed(1)}" rx="2" fill="${/^#[0-9a-f]{6}$/i.test(b.color) ? b.color : "#77885e"}" fill-opacity=".35" stroke="#adb5bd" stroke-width=".6"/>`).join("")}</svg>`;
  }   // CLIP：复制的节点（同一个窗口里的导图之间都能贴）
  const uid = (p = "n") => p + Date.now().toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);

  // ---------- 节点里的字：Markdown（加粗、斜体、代码、列表、标题）+ 公式（KaTeX） ----------
  function tex(src, display) {
    try { return window.katex ? window.katex.renderToString(src, { displayMode: display, throwOnError: false, output: "html" }) : esc(src); } catch (e) { return esc(src); }
  }
  function inline(s) {
    const parts = [];
    s = s.replace(/\$\$([^$]+)\$\$|\$([^$\n]+)\$|\\\(([^]*?)\\\)/g, (m, a, b, c) => { parts.push(tex(a || b || c, !!a)); return "\u0000" + (parts.length - 1) + "\u0000"; });
    s = esc(s)
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<i>$2</i>")
      .replace(/~~([^~]+)~~/g, "<s>$1</s>")
      .replace(/==([^=]+)==/g, "<mark>$1</mark>");
    return s.replace(/\u0000(\d+)\u0000/g, (m, i) => parts[+i]);
  }
  function md(text) {
    const lines = String(text || "").split(/\r?\n/), out = [];
    let list = null;
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (/^\s*\$\$\s*$/.test(l)) { const buf = []; i++; while (i < lines.length && !/^\s*\$\$\s*$/.test(lines[i])) buf.push(lines[i++]); close(); out.push(`<div class="mm-math">${tex(buf.join("\n"), true)}</div>`); continue; }
      let m;
      if ((m = /^\s*[-*+]\s+(.*)$/.exec(l))) { if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(m[1])}</li>`); continue; }
      if ((m = /^\s*\d+[.)]\s+(.*)$/.exec(l))) { if (list !== "ol") { close(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(m[1])}</li>`); continue; }
      close();
      if ((m = /^(#{1,3})\s+(.*)$/.exec(l))) { out.push(`<div class="mm-h${m[1].length}">${inline(m[2])}</div>`); continue; }
      out.push(l.trim() ? `<div>${inline(l)}</div>` : "<div class=\"mm-gap\"></div>");
    }
    close();
    return out.join("");
  }

  // ---------- 图的结构 ----------
  function index(map) {
    const byId = new Map((map.nodes || []).map((n) => [String(n.id), n]));
    const parent = new Map(), kids = new Map();
    for (const e of map.edges || []) {
      if (!e || e.kind === "relation" || !e.from || !e.to) continue;
      const a = String(e.from.node), b = String(e.to.node);
      if (!byId.has(a) || !byId.has(b) || parent.has(b) || a === b) continue;
      parent.set(b, a); (kids.get(a) || kids.set(a, []).get(a)).push(b);
    }
    const pos = map.pos || {};
    for (const [, l] of kids) l.sort((x, y) => ((pos[x] || {}).y || 0) - ((pos[y] || {}).y || 0) || ((pos[x] || {}).x || 0) - ((pos[y] || {}).x || 0));
    const roots = [...byId.keys()].filter((id) => !parent.has(id));
    const depth = new Map(), branch = new Map();
    const walk = (id, d, b, seen) => { if (seen.has(id)) return; seen.add(id); depth.set(id, d); branch.set(id, b); (kids.get(id) || []).forEach((k, i) => walk(k, d + 1, d === 0 ? i : b, seen)); };
    for (const r of roots) walk(r, 0, -1, new Set());
    return { byId, parent, kids, roots, depth, branch };
  }
  function descendants(ix, id) { const out = []; const w = (x) => { for (const k of ix.kids.get(x) || []) { out.push(k); w(k); } }; w(id); return out; }

  // ---------- 编辑器 ----------
  function create(host, o = {}) {
    host.classList.add("mm-stage");
    host.tabIndex = 0;
    host.innerHTML = `<div class="mm-world"><div class="mm-groups"></div><svg class="mm-edges" aria-hidden="true"></svg><div class="mm-nodes"></div></div><div class="mm-marquee" hidden></div><textarea class="mm-editbox" hidden aria-label="改节点文字"></textarea><div class="mm-menu" hidden role="menu"></div><div class="mm-measure" aria-hidden="true"></div>`;
    const world = host.querySelector(".mm-world"), svg = host.querySelector(".mm-edges"), layer = host.querySelector(".mm-nodes"), glayer = host.querySelector(".mm-groups");
    let selGroup = null, hits = new Set();
    const editbox = host.querySelector(".mm-editbox"), menu = host.querySelector(".mm-menu"), marq = host.querySelector(".mm-marquee"), meas = host.querySelector(".mm-measure");
    let map = null, ix = null, sel = new Set(), selEdge = null, view = { x: 60, y: 60, k: 1 }, editing = null, linking = null, dirty = false, fresh = new Set();
    const undo = [], redo = [];
    const emit = (ev, d) => { const f = o["on" + ev]; if (f) try { f(d); } catch (e) {} };

    // ----- 数据 -----
    function norm(m) {
      m = m || {};
      m.nodes = Array.isArray(m.nodes) ? m.nodes : []; m.edges = Array.isArray(m.edges) ? m.edges : [];
      m.pos = m.pos && typeof m.pos === "object" ? m.pos : {}; m.size = m.size && typeof m.size === "object" ? m.size : {};
      m.fold = m.fold && typeof m.fold === "object" ? m.fold : {};
      m.theme = THEMES[m.theme] ? m.theme : "xiaozhi"; m.line = LINES[m.line] ? m.line : "curve"; m.layout = LAYOUTS[m.layout] ? m.layout : "mind";
      m.v = 3; m.flat = true;
      for (const n of m.nodes) n.id = String(n.id);
      if (!m.nodes.length) { const id = uid(); m.nodes.push({ id, text: m.title || "中心主题" }); m.pos[id] = { x: 0, y: 0 }; }
      return m;
    }
    const snapshot = () => JSON.stringify({ nodes: map.nodes, edges: map.edges, pos: map.pos, size: map.size, fold: map.fold, theme: map.theme, line: map.line, layout: map.layout, groups: map.groups || [], media: map.media || [], pdfViews: map.pdfViews || {} });
    function apply(s) { const d = JSON.parse(s); Object.assign(map, d); }
    function change(fn, opt = {}) {
      undo.push(snapshot()); if (undo.length > 120) undo.shift(); redo.length = 0;
      fn();
      dirty = true; draw(); emit("Change", { map });
    }
    const hidden = (id) => { for (let p = ix.parent.get(id); p; p = ix.parent.get(p)) if (map.fold[p]) return true; return false; };
    const colorOf = (id) => { const n = ix.byId.get(id); if (n && n.color) return n.color; const th = THEMES[map.theme]; const d = ix.depth.get(id) || 0; if (d === 0) return th.root; const b = ix.branch.get(id); return th.colors[((b < 0 ? 0 : b) + th.colors.length) % th.colors.length]; };

    // ----- 量节点多大（没存过大小的、改了字的） -----
    function measure(n) {
      const d = ix.depth.get(n.id) || 0;
      if (n.pdf) return { w: 480, h: 570 };
      if (n.mapLink) return { w: 300, h: 260 };
      if (n.image) { const m = mediaOf(n.image) || {}, r = m.width && m.height ? m.height / m.width : 0.7, w = 260; return { w, h: Math.round(w * r) + (String(n.text || "").trim() ? 34 : 0) + 16 }; }
      meas.className = "mm-measure mm-node d" + Math.min(d, 2);
      meas.style.fontSize = n.fontSize ? n.fontSize + "px" : "";
      meas.innerHTML = nodeInner(n);
      const w = Math.ceil(Math.min(d === 0 ? 420 : 340, Math.max(d === 0 ? 110 : 60, meas.scrollWidth + 2)));
      meas.style.width = w + "px";
      const h = Math.ceil(Math.max(d === 0 ? 50 : 36, meas.scrollHeight + 2));
      meas.style.width = ""; meas.innerHTML = "";
      return { w, h };
    }
    const sizeOf = (id) => { let s = map.size[id]; if (!s || !(s.w > 0) || !(s.h > 0)) { s = measure(ix.byId.get(id)); map.size[id] = s; } return s; };
    const posOf = (id) => map.pos[id] || (map.pos[id] = { x: 0, y: 0 });
    const mediaOf = (mid) => (map.media || []).find((m) => m.id === mid);
    function nodeInner(n) {
      if (n.mapLink) { const r = n.mapLink, info = (o.refInfo && o.refInfo(r.mapId)) || {}, title = info.title || r.title || String(n.text || "").replace(/^#+\s*/, "") || "导图";
        return `<div class="mm-ref${info.gone ? " gone" : ""}"><div class="mm-refk">导图引用${info.gone ? " · 找不到这张导图了" : ""}</div><b class="mm-reft">${esc(title)}</b><div class="mm-refp">${refSvg(r.preview)}</div><div class="mm-refb">${info.gone ? "" : `<button type="button" class="mm-refbtn" data-ref="open">打开 ↗</button><button type="button" class="mm-refbtn" data-ref="split">分屏打开</button>`}</div></div>`; }
      if (n.pdf) { const m = mediaOf(n.pdf), v = (map.pdfViews || {})[n.id] || {}; return `<div class="mm-pdf" data-pdf="${esc(n.pdf)}" data-page="${v.page || 1}"><div class="mm-pdfh"><span class="mm-pdfname">${esc((m && m.name) || "PDF")}</span><button type="button" class="mm-pdfbtn" data-pg="-1" aria-label="上一页">‹</button><span class="mm-pdfpg">${v.page || 1}</span><button type="button" class="mm-pdfbtn" data-pg="1" aria-label="下一页">›</button></div><canvas></canvas></div>`; }
      const img = n.image ? `<img class="mm-img" data-media="${esc(n.image)}" alt="${esc(((mediaOf(n.image) || {}).name) || "图片")}" draggable="false">` : "";
      const marks = (Array.isArray(n.marks) ? n.marks : []).map((k) => MARKS[k] ? `<span class="mm-mark" title="${MARK_NAMES[k]}">${MARKS[k]}</span>` : "").join("");
      const note = n.note ? `<span class="mm-note-dot" title="${esc(String(n.note).slice(0, 200))}">✎</span>` : "";
      return `${img}${n.image && !String(n.text || "").trim() && !marks ? "" : `<div class="mm-text">${marks}${md(n.text || "")}</div>`}${note}`;
    }

    // ----- 画 -----
    function anchor(id, side) {
      const p = posOf(id), s = sizeOf(id);
      return side === "n" ? { x: p.x + s.w / 2, y: p.y } : side === "s" ? { x: p.x + s.w / 2, y: p.y + s.h } : side === "w" ? { x: p.x, y: p.y + s.h / 2 } : { x: p.x + s.w, y: p.y + s.h / 2 };
    }
    function autoSides(a, b) {
      const pa = posOf(a), sa = sizeOf(a), pb = posOf(b), sb = sizeOf(b);
      const dx = pb.x + sb.w / 2 - (pa.x + sa.w / 2), dy = pb.y + sb.h / 2 - (pa.y + sa.h / 2);
      if (Math.abs(dx) * 0.8 >= Math.abs(dy)) return dx >= 0 ? ["e", "w"] : ["w", "e"];
      return dy >= 0 ? ["s", "n"] : ["n", "s"];
    }
    function pathFor(e) {
      const a = String(e.from.node), b = String(e.to.node);
      let [sa, sb] = autoSides(a, b);
      if (e.kind !== "relation" && map.layout !== "free") { if (e.from.side && e.to.side) { sa = e.from.side; sb = e.to.side; } }
      const p = anchor(a, sa), q = anchor(b, sb);
      const vec = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] };
      if (map.line === "straight") return { d: `M${p.x},${p.y} L${q.x},${q.y}`, p, q };
      if (map.line === "elbow") {
        if (sa === "e" || sa === "w") { const mx = (p.x + q.x) / 2; return { d: `M${p.x},${p.y} H${mx} V${q.y} H${q.x}`, p, q }; }
        const my = (p.y + q.y) / 2; return { d: `M${p.x},${p.y} V${my} H${q.x} V${q.y}`, p, q };
      }
      const k = Math.max(40, Math.min(160, Math.hypot(q.x - p.x, q.y - p.y) * 0.45));
      const c1 = { x: p.x + vec[sa][0] * k, y: p.y + vec[sa][1] * k }, c2 = { x: q.x + vec[sb][0] * k, y: q.y + vec[sb][1] * k };
      return { d: `M${p.x},${p.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${q.x},${q.y}`, p, q };
    }
    function draw() {
      if (!map) return;
      ix = index(map);
      const th = THEMES[map.theme];
      host.style.setProperty("--mm-bg", th.bg); host.style.setProperty("--mm-grid", th.grid); host.style.setProperty("--mm-fg", th.text);
      world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`; world.style.setProperty("--k", Math.max(0.05, view.k));
      host.style.backgroundPosition = `${view.x}px ${view.y}px`; host.style.backgroundSize = `${24 * view.k}px ${24 * view.k}px`;
      // 节点
      const have = new Map([...layer.children].map((el) => [el.dataset.id, el]));
      const keep = new Set();
      for (const n of map.nodes) {
        if (hidden(n.id)) continue;
        keep.add(n.id);
        let el = have.get(n.id);
        if (!el) { el = document.createElement("div"); el.dataset.id = n.id; el.setAttribute("role", "treeitem"); layer.appendChild(el); }
        const d = ix.depth.get(n.id) || 0, c = colorOf(n.id), p = posOf(n.id), s = sizeOf(n.id);
        const key = JSON.stringify([n.text, n.marks, n.note, n.bold, n.fontSize, c, d, map.theme, n.image, n.pdf, n.pdf && ((map.pdfViews || {})[n.id] || {}).page, n.mapLink && [n.mapLink.mapId, o.refInfo && o.refInfo(n.mapLink.mapId)]]);
        if (el._key !== key) { el._key = key; el.innerHTML = nodeInner(n) + `<i class="mm-resize" aria-hidden="true"></i>` + ["n", "e", "s", "w"].map((sd) => `<i class="mm-lh" data-side="${sd}" title="拖到别的节点上：连一条线；拖到空白处：长出一个新节点"></i>`).join(""); }
        el.className = "mm-node d" + Math.min(d, 2) + (sel.has(n.id) ? " sel" : "") + (n.bold ? " bold" : "") + (fresh.has(n.id) ? " fresh" : "") + (linking && linking.from === n.id ? " linking" : "");
        el.style.cssText = `left:${p.x}px;top:${p.y}px;width:${s.w}px;height:${s.h}px;--c:${c};--tint:${tint(c, d === 1 ? 0.14 : 0.08)};` + (d === 0 ? `--rt:${th.rootText};` : `color:${th.text};`) + (n.fontSize ? `font-size:${n.fontSize}px;` : "");
        el.setAttribute("aria-label", String(n.text || "").slice(0, 80)); el.setAttribute("aria-selected", String(sel.has(n.id)));
        const kids = ix.kids.get(n.id) || [];
        let fb = el.querySelector(".mm-fold");
        if (kids.length) {
          if (!fb) { fb = document.createElement("button"); fb.className = "mm-fold"; fb.type = "button"; el.appendChild(fb); }
          fb.textContent = map.fold[n.id] ? String(descendants(ix, n.id).length) : "−";
          fb.title = map.fold[n.id] ? "展开" : "收起";
          const side = map.layout === "down" ? "s" : (posOf(kids[0]).x < p.x ? "w" : "e");
          fb.dataset.side = side;
        } else if (fb) fb.remove();
      }
      for (const [id, el] of have) if (!keep.has(id)) el.remove();
      for (const im of layer.querySelectorAll("img.mm-img:not([src])")) if (o.mediaUrl) Promise.resolve(o.mediaUrl(im.dataset.media, map)).then((u) => { if (u) im.src = u; }).catch(() => {});
      for (const pd of layer.querySelectorAll(".mm-pdf")) { const cv = pd.querySelector("canvas"), want = pd.dataset.pdf + "#" + pd.dataset.page; if (cv._done !== want && o.pdfRender) { cv._done = want; Promise.resolve(o.pdfRender(pd.dataset.pdf, +pd.dataset.page, cv, map)).then((r) => { if (r && r.pages) { pd.querySelector(".mm-pdfpg").textContent = pd.dataset.page + " / " + r.pages; pd._pages = r.pages; } }).catch(() => { cv._done = null; }); } }
      for (const el of layer.children) el.classList.toggle("hit", hits.has(el.dataset.id));
      // 分组框（在节点下面）
      glayer.innerHTML = (map.groups || []).filter((g) => g && [g.x, g.y, g.w, g.h].every(Number.isFinite)).map((g) => `<div class="mm-group${selGroup === g.id ? " sel" : ""}" data-gid="${esc(g.id)}" style="left:${g.x}px;top:${g.y}px;width:${g.w}px;height:${g.h}px;--g:${g.color || "#868e96"};--go:${(g.opacity == null ? 6 : g.opacity) / 100}"><span class="mm-glabel" data-gid="${esc(g.id)}">${esc(g.title || "组")}</span></div>`).join("");
      // 连线
      let out = "";
      for (const e of map.edges) {
        if (!e || !e.from || !e.to) continue;
        const a = String(e.from.node), b = String(e.to.node);
        if (!ix.byId.has(a) || !ix.byId.has(b) || hidden(a) || hidden(b) || (map.fold[a] && e.kind !== "relation")) continue;
        const r = pathFor(e), rel = e.kind === "relation", c = rel ? (e.color || "#868e96") : colorOf(b);
        const w = rel ? 1.6 : (ix.depth.get(a) === 0 ? 3 : 2);
        out += `<g class="mm-edge${rel ? " rel" : ""}${selEdge === e.id ? " sel" : ""}" data-edge="${esc(e.id)}"><path class="hit" d="${r.d}"/><path d="${r.d}" stroke="${c}" stroke-width="${w}" fill="none" ${rel ? 'stroke-dasharray="6 5" marker-end="url(#mmArrow)"' : ""} stroke-linecap="round"/>` +
          (e.label ? `<text x="${(r.p.x + r.q.x) / 2}" y="${(r.p.y + r.q.y) / 2 - 6}" text-anchor="middle" class="mm-elabel">${esc(e.label)}</text>` : "") + `</g>`;
      }
      svg.innerHTML = `<defs><marker id="mmArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#868e96"/></marker></defs>` + out;
      emit("Draw");
    }

    // ----- 视图 -----
    function bounds(ids) {
      let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
      for (const n of map.nodes) { if (hidden(n.id) || (ids && !ids.includes(n.id))) continue; const p = posOf(n.id), s = sizeOf(n.id); x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x + s.w); y2 = Math.max(y2, p.y + s.h); }
      return isFinite(x1) ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : { x: 0, y: 0, w: 100, h: 100 };
    }
    function fit() {
      const b = bounds(), W = host.clientWidth || 900, H = host.clientHeight || 600;
      view.k = Math.max(0.15, Math.min(1.25, Math.min((W - 80) / b.w, (H - 80) / b.h)));
      view.x = (W - b.w * view.k) / 2 - b.x * view.k; view.y = (H - b.h * view.k) / 2 - b.y * view.k;
      draw(); emit("View", view);
    }
    function zoom(f, cx, cy) {
      const W = host.clientWidth, H = host.clientHeight; cx = cx == null ? W / 2 : cx; cy = cy == null ? H / 2 : cy;
      const k = Math.max(0.15, Math.min(3, view.k * f));
      view.x = cx - (cx - view.x) * k / view.k; view.y = cy - (cy - view.y) * k / view.k; view.k = k; draw(); emit("View", view);
    }
    function ensureVisible(id) {
      const p = posOf(id), s = sizeOf(id), W = host.clientWidth, H = host.clientHeight;
      const x = view.x + p.x * view.k, y = view.y + p.y * view.k, w = s.w * view.k, h = s.h * view.k;
      if (x < 20) view.x += 20 - x; else if (x + w > W - 20) view.x -= x + w - W + 20;
      if (y < 20) view.y += 20 - y; else if (y + h > H - 20) view.y -= y + h - H + 20;
      draw();
    }
    const toWorld = (cx, cy) => { const r = host.getBoundingClientRect(); return { x: (cx - r.left - view.x) / view.k, y: (cy - r.top - view.y) / view.k }; };

    // ----- 自动整理（三种布局） -----
    function organize(scope) {
      change(() => layout(scope === "branch" && sel.size === 1 ? [...sel][0] : null));
      fit();
    }
    function layout(onlyId, keep) {   // keep：{ fresh: Set }，一级分支按现在在左还是在右放（新加的才平衡着放）
      ix = index(map);
      const GAPX = 70, GAPY = 18, lay = map.layout;
      const vis = (id) => (map.fold[id] ? [] : ix.kids.get(id) || []);
      const S = (id) => sizeOf(id);
      if (lay === "down") {
        const W = new Map();
        const wid = (id) => { const ks = vis(id); const w = Math.max(S(id).w, ks.reduce((a, k) => a + wid(k), 0) + Math.max(0, ks.length - 1) * 24); W.set(id, w); return w; };
        const put = (id, x, y) => { const s = S(id), w = W.get(id); map.pos[id] = { x: x + (w - s.w) / 2, y }; let cx = x; const ks = vis(id); const kw = ks.reduce((a, k) => a + W.get(k), 0) + Math.max(0, ks.length - 1) * 24; cx = x + (w - kw) / 2; for (const k of ks) { put(k, cx, y + s.h + 60); cx += W.get(k) + 24; setSides(id, k, "s", "n"); } };
        const roots = onlyId ? [onlyId] : ix.roots;
        let x0 = onlyId ? posOf(onlyId).x - (wid(onlyId) - S(onlyId).w) / 2 : 0;
        for (const r of roots) { const w = wid(r); put(r, x0, onlyId ? posOf(onlyId).y : 0); x0 += w + 80; }
        return;
      }
      const H = new Map();
      const hei = (id) => { const ks = vis(id); const h = Math.max(S(id).h, ks.reduce((a, k) => a + hei(k), 0) + Math.max(0, ks.length - 1) * GAPY); H.set(id, h); return h; };
      // 往右（dir 1）/ 往左（dir -1）摆一棵子树：子节点从 top 开始往下排
      const putSide = (id, kids, x, top, dir) => {
        const kh = kids.reduce((a, k) => a + H.get(k), 0) + Math.max(0, kids.length - 1) * GAPY;
        const s = S(id), p = posOf(id), cyParent = p.y + s.h / 2;
        let y = cyParent - kh / 2;
        if (top != null) y = top;
        for (const k of kids) {
          const ks = S(k), h = H.get(k);
          const kx = dir > 0 ? x : x - ks.w;
          map.pos[k] = { x: kx, y: y + h / 2 - ks.h / 2 };
          setSides(id, k, dir > 0 ? "e" : "w", dir > 0 ? "w" : "e");
          putSide(k, vis(k), dir > 0 ? kx + ks.w + GAPX : kx - GAPX, null, dir);
          y += h + GAPY;
        }
      };
      const roots = onlyId ? [onlyId] : ix.roots;
      let y0 = 0;
      for (const r of roots) {
        const ks = vis(r); ks.forEach(hei); hei(r);
        if (!onlyId) map.pos[r] = { x: 0, y: y0 };
        const s = S(r), p = posOf(r);
        const d0 = ix.depth.get(r) || 0;
        if (lay === "mind" && d0 === 0 && ks.length > 1) {
          // 一级分支左右分：两边高度差不多
          const right = [], left = []; let hr = 0, hl = 0;
          for (const k of ks) { const old = keep && !keep.fresh.has(k) && map.pos[k] ? (posOf(k).x + S(k).w / 2 < p.x + s.w / 2 ? "l" : "r") : null; const want = old || (hr <= hl ? "r" : "l"); if (want === "r") { right.push(k); hr += H.get(k) + GAPY; } else { left.push(k); hl += H.get(k) + GAPY; } }
          putSide(r, right, p.x + s.w + GAPX, null, 1);
          putSide(r, left, p.x - GAPX, null, -1);
          y0 += Math.max(hr, hl, s.h) + 80;
        } else {
          const dir = onlyId && ks.length && posOf(ks[0]).x < p.x ? -1 : 1;
          putSide(r, ks, dir > 0 ? p.x + s.w + GAPX : p.x - GAPX, null, dir);
          y0 += Math.max(H.get(r), s.h) + 80;
        }
      }
    }
    function setSides(a, b, sa, sb) { const e = map.edges.find((x) => x.kind !== "relation" && String(x.from.node) === a && String(x.to.node) === b); if (e) { e.from.side = sa; e.to.side = sb; } }

    // ----- 增删改 -----
    function addChild(pid, text = "") {
      const id = uid(), p = posOf(pid), s = sizeOf(pid), ks = ix.kids.get(pid) || [];
      const left = ks.length && posOf(ks[0]).x < p.x, down = map.layout === "down";
      const last = ks.length ? posOf(ks[ks.length - 1]) : null;
      map.nodes.push({ id, text });
      map.edges.push({ id: "e" + id, from: { node: pid, side: down ? "s" : left ? "w" : "e" }, to: { node: id, side: down ? "n" : left ? "e" : "w" }, dir: "fwd", kind: "hierarchy" });
      ix = index(map);
      const ns = measure({ id, text: text || "新节点" }); map.size[id] = ns;
      map.pos[id] = down ? { x: last ? last.x + sizeOf(ks[ks.length - 1]).w + 24 : p.x, y: p.y + s.h + 60 } : { x: left ? p.x - 70 - ns.w : p.x + s.w + 70, y: last ? last.y + sizeOf(ks[ks.length - 1]).h + 18 : p.y + (s.h - ns.h) / 2 };
      delete map.fold[pid];
      return id;
    }
    function addSibling(id) {
      const pid = ix.parent.get(id); if (!pid) return addChild(id);
      const nid = addChild(pid), p = posOf(id), s = sizeOf(id);
      // 放在它下面（向下布局放右边），后面的兄弟往下挪
      const sibs = ix.kids.get(pid) || [];
      if (map.layout === "down") map.pos[nid] = { x: p.x + s.w + 24, y: p.y };
      else { map.pos[nid] = { x: p.x + (posOf(id).x < posOf(pid).x ? s.w - sizeOf(nid).w : 0), y: p.y + s.h + 18 }; for (const k of sibs) if (k !== nid && k !== id && posOf(k).y > p.y) { posOf(k).y += sizeOf(nid).h + 18; for (const dd of descendants(ix, k)) posOf(dd).y += sizeOf(nid).h + 18; } }
      return nid;
    }
    function removeNodes(ids) {
      const all = new Set(); for (const id of ids) { all.add(id); for (const d of descendants(ix, id)) all.add(d); }
      map.nodes = map.nodes.filter((n) => !all.has(n.id));
      map.edges = map.edges.filter((e) => !all.has(String(e.from.node)) && !all.has(String(e.to.node)));
      for (const id of all) { delete map.pos[id]; delete map.size[id]; delete map.fold[id]; }
      if (!map.nodes.length) { const id = uid(); map.nodes.push({ id, text: "中心主题" }); map.pos[id] = { x: 0, y: 0 }; }
    }
    function setText(id, text) { const n = ix.byId.get(id); if (!n) return; n.text = text; delete map.size[id]; }

    // ----- 改字 -----
    function edit(id, isNew) {
      const n = ix.byId.get(id); if (!n) return;
      if (!sel.has(id) || sel.size !== 1) { sel = new Set([id]); emit("Select", [id]); }
      ensureVisible(id);
      const p = posOf(id), s = sizeOf(id);
      editing = { id, isNew, before: n.text || "" };
      editbox.hidden = false; editbox.value = n.text || "";
      const r = host.getBoundingClientRect();
      Object.assign(editbox.style, { left: view.x + p.x * view.k + "px", top: view.y + p.y * view.k + "px", width: Math.max(180, s.w * view.k + 40) + "px", minHeight: Math.max(36, s.h * view.k) + "px", fontSize: Math.max(12, 15 * view.k) + "px" });
      void r; editbox.focus(); editbox.select();
      emit("Edit", { id, on: true });
    }
    function commit(keep) {
      if (!editing) return;
      const e = editing; editing = null; editbox.hidden = true;
      const v = editbox.value.replace(/\s+$/, "");
      if (!keep) { if (e.isNew) { const s = undo.pop(); if (s) apply(s); } draw(); host.focus(); emit("Edit", { id: e.id, on: false }); return; }
      if (e.isNew) { setText(e.id, v || "新节点"); dirty = true; draw(); emit("Change", { map }); }
      else if (v !== e.before) change(() => setText(e.id, v));
      host.focus(); emit("Edit", { id: e.id, on: false });
    }
    editbox.addEventListener("keydown", (ev) => {
      if (ev.isComposing) return;
      if (ev.key === "Enter" && !ev.shiftKey) { ev.preventDefault(); const id = editing && editing.id; commit(true); if (id && ev.ctrlKey) newSibling(id); }
      else if (ev.key === "Escape") { ev.preventDefault(); commit(false); }
      else if (ev.key === "Tab") { ev.preventDefault(); const id = editing && editing.id; commit(true); if (id) newChild(id); }
    });
    editbox.addEventListener("blur", () => { if (editing) commit(true); });
    function newChild(id) { undo.push(snapshot()); redo.length = 0; const nid = addChild(id); sel = new Set([nid]); draw(); edit(nid, true); }
    function newSibling(id) { undo.push(snapshot()); redo.length = 0; const nid = addSibling(id); sel = new Set([nid]); draw(); edit(nid, true); }

    // ----- 鼠标 -----
    let drag = null;
    host.addEventListener("focusin", () => emit("Focus"));
    host.addEventListener("pointerdown", (e) => {
      if (e.target === editbox || e.target.closest(".mm-menu")) return;
      hideMenu();
      if (e.button === 2) return;
      const rb = e.target.closest(".mm-refbtn");
      if (rb) { const nd = rb.closest(".mm-node"), n = ix.byId.get(nd.dataset.id); if (n && n.mapLink) emit("OpenRef", { mapId: n.mapLink.mapId, split: rb.dataset.ref === "split" }); return; }
      const lh = e.target.closest(".mm-lh");
      if (lh) {   // 从节点边上的小圆点拉线
        const id = lh.closest(".mm-node").dataset.id;
        const tmp = document.createElementNS("http://www.w3.org/2000/svg", "path"); tmp.setAttribute("class", "mm-tmp"); svg.appendChild(tmp);
        drag = { kind: "connect", from: id, side: lh.dataset.side, sx: e.clientX, sy: e.clientY, tmp, moved: false };
        host.setPointerCapture(e.pointerId); host.classList.add("connecting"); return;
      }
      const fold = e.target.closest(".mm-fold"), node = e.target.closest(".mm-node"), edge = e.target.closest(".mm-edge"), rs = e.target.closest(".mm-resize"), glabel = e.target.closest(".mm-glabel"), pgb = e.target.closest(".mm-pdfbtn");
      host.focus();
      if (pgb && node) { const id = node.dataset.id, pd = node.querySelector(".mm-pdf"), n = +pd.dataset.page + +pgb.dataset.pg; if (n >= 1 && (!pd._pages || n <= pd._pages)) { map.pdfViews = map.pdfViews || {}; map.pdfViews[id] = { ...(map.pdfViews[id] || {}), page: n }; dirty = true; draw(); emit("Change", { map }); } return; }
      if (glabel) {   // 拖分组框的标题：框和框里的节点一起走
        const g = (map.groups || []).find((x) => x.id === glabel.dataset.gid); if (!g) return;
        selGroup = g.id; sel = new Set(); draw();
        const inside = map.nodes.filter((n) => { const p = posOf(n.id), s = sizeOf(n.id); return p.x >= g.x && p.y >= g.y && p.x + s.w <= g.x + g.w && p.y + s.h <= g.y + g.h; }).map((n) => n.id);
        drag = { kind: "group", g, gx: g.x, gy: g.y, sx: e.clientX, sy: e.clientY, start: inside.map((i) => ({ i, x: posOf(i).x, y: posOf(i).y })), snap: snapshot(), moved: false };
        host.setPointerCapture(e.pointerId); return;
      }
      if (selGroup) { selGroup = null; draw(); }
      if (fold && node) { const id = node.dataset.id; change(() => { if (map.fold[id]) delete map.fold[id]; else map.fold[id] = true; }); return; }
      if (node) {
        const id = node.dataset.id;
        if (linking) { finishLink(id); return; }
        if (e.shiftKey || e.ctrlKey || e.metaKey) { sel.has(id) ? sel.delete(id) : sel.add(id); selEdge = null; draw(); emit("Select", [...sel]); return; }
        if (!sel.has(id)) { sel = new Set([id]); selEdge = null; draw(); emit("Select", [...sel]); }
        if (rs) { drag = { kind: "resize", id, sx: e.clientX, sy: e.clientY, w: sizeOf(id).w, h: sizeOf(id).h, snap: snapshot() }; }
        else {
          // 拖节点：连它下面的一起走（按住 Alt 只拖它自己）
          const ids = new Set(); for (const s of sel) { ids.add(s); if (!e.altKey) for (const d of descendants(ix, s)) ids.add(d); }
          drag = { kind: "move", ids: [...ids], sx: e.clientX, sy: e.clientY, start: [...ids].map((i) => ({ i, x: posOf(i).x, y: posOf(i).y })), snap: snapshot(), moved: false };
        }
        host.setPointerCapture(e.pointerId); return;
      }
      if (edge) { selEdge = edge.dataset.edge; sel = new Set(); draw(); emit("Select", []); return; }
      if (linking) { linking = null; draw(); emit("Mode", "select"); }
      if (e.shiftKey) { const w = toWorld(e.clientX, e.clientY); drag = { kind: "marquee", x: e.clientX, y: e.clientY, w }; }
      else { drag = { kind: "pan", sx: e.clientX, sy: e.clientY, x: view.x, y: view.y, moved: false }; host.classList.add("panning"); }
      host.setPointerCapture(e.pointerId);
    });
    host.addEventListener("pointermove", (e) => {
      if (!drag) return;
      if (drag.kind === "pan") { view.x = drag.x + e.clientX - drag.sx; view.y = drag.y + e.clientY - drag.sy; drag.moved = true; world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`; host.style.backgroundPosition = `${view.x}px ${view.y}px`; }
      else if (drag.kind === "move") { const dx = (e.clientX - drag.sx) / view.k, dy = (e.clientY - drag.sy) / view.k; if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true; for (const s of drag.start) map.pos[s.i] = { x: Math.round(s.x + dx), y: Math.round(s.y + dy) }; draw(); }
      else if (drag.kind === "group") { const dx = (e.clientX - drag.sx) / view.k, dy = (e.clientY - drag.sy) / view.k; if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true; drag.g.x = Math.round(drag.gx + dx); drag.g.y = Math.round(drag.gy + dy); for (const s2 of drag.start) map.pos[s2.i] = { x: Math.round(s2.x + dx), y: Math.round(s2.y + dy) }; draw(); }
      else if (drag.kind === "resize") { const w = Math.max(50, drag.w + (e.clientX - drag.sx) / view.k), h = Math.max(30, drag.h + (e.clientY - drag.sy) / view.k); map.size[drag.id] = { w: Math.round(w), h: Math.round(h) }; drag.moved = true; draw(); }
      else if (drag.kind === "connect") {
        if (Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 6) drag.moved = true;
        const p = posOf(drag.from), s = sizeOf(drag.from), sd = drag.side, a = { x: p.x + (sd === "e" ? s.w : sd === "w" ? 0 : s.w / 2), y: p.y + (sd === "s" ? s.h : sd === "n" ? 0 : s.h / 2) }, b = toWorld(e.clientX, e.clientY);
        drag.tmp.setAttribute("d", `M${a.x},${a.y} L${b.x},${b.y}`);
        const t = document.elementFromPoint(e.clientX, e.clientY), tn = t && t.closest && t.closest(".mm-node");
        const tid = tn && host.contains(tn) && tn.dataset.id !== drag.from ? tn.dataset.id : null;
        if (tid !== drag.over) { for (const x of layer.querySelectorAll(".mm-node.drop")) x.classList.remove("drop"); if (tid) tn.classList.add("drop"); drag.over = tid; }
      }
      else if (drag.kind === "marquee") { const r = host.getBoundingClientRect(); const x1 = Math.min(drag.x, e.clientX) - r.left, y1 = Math.min(drag.y, e.clientY) - r.top; marq.hidden = false; Object.assign(marq.style, { left: x1 + "px", top: y1 + "px", width: Math.abs(e.clientX - drag.x) + "px", height: Math.abs(e.clientY - drag.y) + "px" }); drag.to = toWorld(e.clientX, e.clientY); }
    });
    host.addEventListener("pointerup", (ev) => {
      const d = drag; drag = null; host.classList.remove("panning");
      if (!d) return;
      if (d.kind === "connect") {
        d.tmp.remove(); host.classList.remove("connecting"); for (const x of layer.querySelectorAll(".mm-node.drop")) x.classList.remove("drop");
        if (!d.moved) return;
        const a = d.from;
        if (d.over && ix.byId.has(d.over)) {   // 拖到节点上：逻辑连线（已经连着就不重复）
          const b = d.over;
          if (!map.edges.some((x) => x.kind === "relation" && ((String(x.from.node) === a && String(x.to.node) === b) || (String(x.from.node) === b && String(x.to.node) === a)))) change(() => map.edges.push({ id: uid("r"), from: { node: a, side: d.side }, to: { node: b }, dir: "fwd", kind: "relation", label: "" }));
          selEdge = null; sel = new Set([a]); draw(); emit("Select", [a]); return;
        }
        // 拖到空白处：在那里长出一个下一级节点，马上能打字
        const w = toWorld(ev.clientX, ev.clientY), nid = uid();
        undo.push(snapshot()); redo.length = 0;
        map.nodes.push({ id: nid, text: "" });
        map.edges.push({ id: "e" + nid, from: { node: a, side: d.side }, to: { node: nid, side: { e: "w", w: "e", n: "s", s: "n" }[d.side] }, dir: "fwd", kind: "hierarchy" });
        delete map.fold[a]; ix = index(map);
        const ns = measure(map.nodes[map.nodes.length - 1]);
        map.pos[nid] = { x: Math.round(w.x - (d.side === "w" ? ns.w : d.side === "e" ? 0 : ns.w / 2)), y: Math.round(w.y - (d.side === "n" ? ns.h : d.side === "s" ? 0 : ns.h / 2)) };
        sel = new Set([nid]); dirty = true; draw(); emit("Change", { map }); edit(nid, true); return;
      }
      if ((d.kind === "move" || d.kind === "resize" || d.kind === "group") && d.moved) { undo.push(d.snap); redo.length = 0; dirty = true; emit("Change", { map }); }
      if (d.kind === "pan" && !d.moved) { sel = new Set(); selEdge = null; draw(); emit("Select", []); }
      if (d.kind === "marquee") {
        marq.hidden = true;
        if (d.to) { const x1 = Math.min(d.w.x, d.to.x), x2 = Math.max(d.w.x, d.to.x), y1 = Math.min(d.w.y, d.to.y), y2 = Math.max(d.w.y, d.to.y);
          sel = new Set(map.nodes.filter((n) => { if (hidden(n.id)) return false; const p = posOf(n.id), s = sizeOf(n.id); return p.x >= x1 && p.y >= y1 && p.x + s.w <= x2 && p.y + s.h <= y2; }).map((n) => n.id)); draw(); emit("Select", [...sel]); }
      }
    });
    host.addEventListener("dblclick", (ev) => {
      // 按下时抓了指针（拖节点用），双击事件会落在画布上：按鼠标位置找真正点到的东西
      const real = document.elementFromPoint(ev.clientX, ev.clientY);
      const e = { target: real && host.contains(real) ? real : ev.target, clientX: ev.clientX, clientY: ev.clientY, preventDefault: () => ev.preventDefault() };
      const gl = e.target.closest(".mm-glabel");
      if (gl) { const g = (map.groups || []).find((x) => x.id === gl.dataset.gid); if (g) emit("Ask", { title: "分组的名字", value: g.title || "", set: (t) => change(() => { g.title = String(t || "").slice(0, 40); }) }); return; }
      if (e.target.closest(".mm-ref")) { const n = ix.byId.get(e.target.closest(".mm-node").dataset.id); if (n && n.mapLink) emit("OpenRef", { mapId: n.mapLink.mapId }); return; }
      if (e.target.closest(".mm-pdf")) { const nd = e.target.closest(".mm-node"); emit("OpenPdf", { id: nd.dataset.id, media: e.target.closest(".mm-pdf").dataset.pdf }); return; }
      const node = e.target.closest(".mm-node"), edge = e.target.closest(".mm-edge");
      if (node && !e.target.closest(".mm-fold")) { sel = new Set([node.dataset.id]); edit(node.dataset.id, false); }
      else if (edge) editEdgeLabel(edge.dataset.edge);
      else if (!node) { // 空白处双击：加一个自由节点
        const w = toWorld(e.clientX, e.clientY);
        undo.push(snapshot()); redo.length = 0;
        const id = uid(); map.nodes.push({ id, text: "" }); map.pos[id] = { x: Math.round(w.x - 60), y: Math.round(w.y - 18) };
        ix = index(map); map.size[id] = measure({ id, text: "新节点" }); sel = new Set([id]); draw(); edit(id, true);
      }
    });
    host.addEventListener("wheel", (e) => {
      e.preventDefault();
      const r = host.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0 && !e.shiftKey && Math.abs(e.deltaX) < 1 && e.deltaMode === 0 && Math.abs(e.deltaY) >= 50) zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
      else { view.x -= e.shiftKey ? e.deltaY : e.deltaX; view.y -= e.shiftKey ? 0 : e.deltaY; draw(); }
    }, { passive: false });

    // ----- 逻辑连线（两个节点之间的关系，不是上下级） -----
    function startLink() { if (sel.size !== 1) { linking = { from: null }; } else linking = { from: [...sel][0] }; draw(); emit("Mode", "link"); }
    function finishLink(id) {
      if (!linking.from) { linking.from = id; draw(); return; }
      if (linking.from !== id) { const a = linking.from; change(() => map.edges.push({ id: uid("r"), from: { node: a }, to: { node: id }, dir: "fwd", kind: "relation", label: "" })); }
      linking = null; draw(); emit("Mode", "select");
    }
    function editEdgeLabel(eid) {
      const e = map.edges.find((x) => x.id === eid); if (!e) return;
      emit("EdgeLabel", { id: eid, label: e.label || "", set: (t) => change(() => { e.label = String(t || "").slice(0, 60); }) });
    }

    // ----- 右键菜单 -----
    function hideMenu() { menu.hidden = true; }
    host.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const node = e.target.closest(".mm-node"), edge = e.target.closest(".mm-edge");
      const r = host.getBoundingClientRect();
      let items = [];
      if (node) {
        const id = node.dataset.id; if (!sel.has(id)) { sel = new Set([id]); draw(); emit("Select", [...sel]); }
        const n = ix.byId.get(id);
        items = [["child", "加下一级（Tab）"], ["sibling", "加同级（Enter）"], ["edit", "改字（F2）"], ["-"], ["bold", n.bold ? "取消加粗" : "加粗"], ["big", "字大一点"], ["small", "字小一点"], ["color", "颜色"], ["mark", "标记"], ["note", n.note ? "改备注" : "加备注"], ["-"],
          ["fold", map.fold[id] ? "展开" : "收起下面的"], ["branch", "整理这一支"], ["link", "从这里连到…（逻辑连线）"], ["group", "框成一组（Ctrl+G）"], ["-"]].concat(n.pdf ? [["lecture", "用这个 PDF 生成讲解导图"], ["-"]] : [], n.mapLink ? [["refopen", "打开这张导图"], ["refsplit", "在右边分屏打开"], ["-"]] : [], [["del", "删掉（Delete）", "danger"]]);
      } else if (edge) { selEdge = edge.dataset.edge; draw(); items = [["elabel", "连线上写字"], ["edel", "删掉这条线", "danger"]]; }
      else items = [["root", "在这里加一个节点"], ["organize", "自动整理"], ["fit", "适应窗口"]];
      menu.innerHTML = items.map((it) => it[0] === "-" ? '<hr>' : `<button type="button" role="menuitem" data-a="${it[0]}" class="${it[2] || ""}">${it[1]}</button>`).join("");
      menu.hidden = false;
      menu._at = toWorld(e.clientX, e.clientY);
      const mw = 200, mh = items.length * 32;
      menu.style.left = Math.min(e.clientX - r.left, r.width - mw - 8) + "px"; menu.style.top = Math.min(e.clientY - r.top, r.height - mh - 8) + "px";
      const first = menu.querySelector("button"); if (first) first.focus();
    });
    menu.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-a]"); if (!b) return;
      const a = b.dataset.a, id = [...sel][0]; hideMenu();
      if (a === "child") newChild(id); else if (a === "sibling") newSibling(id); else if (a === "edit") edit(id, false);
      else if (a === "bold") change(() => { const n = ix.byId.get(id); n.bold = !n.bold; delete map.size[id]; });
      else if (a === "big" || a === "small") change(() => { for (const x of sel) { const n = ix.byId.get(x); const d = ix.depth.get(x) || 0, base = n.fontSize || (d === 0 ? 18 : d === 1 ? 15 : 14); n.fontSize = Math.max(10, Math.min(40, base + (a === "big" ? 2 : -2))); delete map.size[x]; } });
      else if (a === "group") makeGroup();
      else if (a === "lecture") emit("Lecture", { id, media: ix.byId.get(id).pdf });
      else if (a === "refopen" || a === "refsplit") emit("OpenRef", { mapId: ix.byId.get(id).mapLink.mapId, split: a === "refsplit" });
      else if (a === "color") emit("Pick", { kind: "color", ids: [...sel] });
      else if (a === "mark") emit("Pick", { kind: "mark", ids: [...sel] });
      else if (a === "note") emit("Pick", { kind: "note", ids: [id] });
      else if (a === "fold") change(() => { if (map.fold[id]) delete map.fold[id]; else map.fold[id] = true; });
      else if (a === "branch") organize("branch");
      else if (a === "link") startLink();
      else if (a === "del") change(() => removeNodes([...sel]));
      else if (a === "elabel") editEdgeLabel(selEdge);
      else if (a === "edel") change(() => { map.edges = map.edges.filter((x) => x.id !== selEdge); selEdge = null; });
      else if (a === "root") { const w = menu._at; undo.push(snapshot()); const nid = uid(); map.nodes.push({ id: nid, text: "" }); map.pos[nid] = { x: Math.round(w.x), y: Math.round(w.y) }; ix = index(map); map.size[nid] = measure({ id: nid, text: "新节点" }); sel = new Set([nid]); draw(); edit(nid, true); }
      else if (a === "organize") organize(); else if (a === "fit") fit();
    });

    // ----- 键盘 -----
    function nav(dir) {
      const id = [...sel][0] || ix.roots[0]; if (!id) return;
      const p = posOf(id), s = sizeOf(id), c = { x: p.x + s.w / 2, y: p.y + s.h / 2 };
      let best = null, bd = Infinity;
      for (const n of map.nodes) {
        if (n.id === id || hidden(n.id)) continue;
        const q = posOf(n.id), t = sizeOf(n.id), d = { x: q.x + t.w / 2 - c.x, y: q.y + t.h / 2 - c.y };
        const ok = dir === "left" ? d.x < -5 : dir === "right" ? d.x > 5 : dir === "up" ? d.y < -5 : d.y > 5;
        if (!ok) continue;
        const main = dir === "left" || dir === "right" ? Math.abs(d.x) : Math.abs(d.y), side = dir === "left" || dir === "right" ? Math.abs(d.y) : Math.abs(d.x);
        const score = main + side * 2.5; if (score < bd) { bd = score; best = n.id; }
      }
      if (best) { sel = new Set([best]); ensureVisible(best); emit("Select", [...sel]); }
    }
    host.addEventListener("keydown", (e) => {
      if (e.target !== host) return;
      const ctrl = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (ctrl && k === "z") { e.preventDefault(); return e.shiftKey ? doRedo() : doUndo(); }
      if (ctrl && k === "y") { e.preventDefault(); return doRedo(); }
      if (ctrl && k === "a") { e.preventDefault(); sel = new Set(map.nodes.filter((n) => !hidden(n.id)).map((n) => n.id)); draw(); return emit("Select", [...sel]); }
      if (ctrl && k === "s") { e.preventDefault(); return emit("Save"); }
      if (ctrl && (k === "=" || k === "+")) { e.preventDefault(); return zoom(1.15); }
      if (ctrl && k === "-") { e.preventDefault(); return zoom(1 / 1.15); }
      if (ctrl && k === "0") { e.preventDefault(); return fit(); }
      if (ctrl && k === "c" && sel.size) { e.preventDefault(); return copy(); }
      if (ctrl && k === "x" && sel.size) { e.preventDefault(); copy(); return change(() => removeNodes([...sel])); }
      if (ctrl && k === "g") { e.preventDefault(); return makeGroup(); }
      if (ctrl && k === "f") { e.preventDefault(); return emit("Find"); }
      if (selGroup && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); const gid = selGroup; selGroup = null; return change(() => { map.groups = (map.groups || []).filter((g) => g.id !== gid); }); }
      if (e.key === "Escape") { if (linking) { linking = null; draw(); emit("Mode", "select"); } else { sel = new Set(); selEdge = null; draw(); emit("Select", []); } return; }
      if (selEdge && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); return change(() => { map.edges = map.edges.filter((x) => x.id !== selEdge); selEdge = null; }); }
      if (!sel.size) { if (e.key.startsWith("Arrow") || e.key === "Tab" || e.key === "Enter") { e.preventDefault(); sel = new Set([ix.roots[0]]); draw(); } return; }
      const id = [...sel][0];
      if (e.key === "Tab") { e.preventDefault(); newChild(id); }
      else if (e.key === "Enter") { e.preventDefault(); newSibling(id); }
      else if (e.key === "F2") { e.preventDefault(); edit(id, false); }
      else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); change(() => removeNodes([...sel])); sel = new Set(); emit("Select", []); }
      else if (e.key === " ") { e.preventDefault(); if ((ix.kids.get(id) || []).length) change(() => { if (map.fold[id]) delete map.fold[id]; else map.fold[id] = true; }); }
      else if (e.key.startsWith("Arrow")) { e.preventDefault(); nav(e.key.slice(5).toLowerCase()); }
      else if (e.key.length === 1 && !ctrl && !e.altKey) { edit(id, false); editbox.value = ""; }   // 直接打字就是改字
    });
    // 框成一组：把选中的节点框起来（数据和网站一样：map.groups，框里有哪些节点按位置算）
    function makeGroup() {
      if (!sel.size) return;
      const b = bounds([...sel]), pad = 28;
      change(() => { (map.groups = map.groups || []).push({ id: uid("g"), title: "组 " + (map.groups.length + 1), x: Math.round(b.x - pad), y: Math.round(b.y - pad - 14), w: Math.round(b.w + pad * 2), h: Math.round(b.h + pad * 2 + 14), color: "#868e96", opacity: 6, width: 1 }); });
    }
    // 复制：选中的节点（连它们之间的线、大小、图片）；粘贴到选中的节点下面，没选就放在旁边
    function copy() {
      const ids = new Set([...sel]); for (const id of [...ids]) for (const d of descendants(ix, id)) ids.add(d);
      const nodes = map.nodes.filter((n) => ids.has(n.id)).map((n) => JSON.parse(JSON.stringify(n)));
      const edges = map.edges.filter((e) => ids.has(String(e.from.node)) && ids.has(String(e.to.node))).map((e) => JSON.parse(JSON.stringify(e)));
      const used = new Set(nodes.flatMap((n) => [n.image, n.pdf].filter(Boolean)));
      CLIP = { from: map.id, nodes, edges, pos: Object.fromEntries([...ids].map((i) => [i, { ...posOf(i) }])), size: Object.fromEntries([...ids].map((i) => [i, { ...sizeOf(i) }])), media: (map.media || []).filter((m) => used.has(m.id)) };
      emit("Copied", { text: nodes.filter((n) => !ix.parent.has(n.id) || !ids.has(ix.parent.get(n.id))).map((n) => outline(n.id, 0, ids)).join("\n") });
    }
    function outline(id, d, only) { const n = ix.byId.get(id); return "  ".repeat(d) + "- " + String(n.text || "").replace(/\n/g, " ") + (ix.kids.get(id) || []).filter((k) => !only || only.has(k)).map((k) => "\n" + outline(k, d + 1, only)).join(""); }
    async function paste() {
      if (!CLIP) return false;
      const c = CLIP, idMap = new Map(c.nodes.map((n) => [n.id, uid()]));
      let media = c.media;
      if (c.from !== map.id && media.length && o.copyMedia) { try { media = await o.copyMedia(c.from, map.id, media); } catch (e) { media = []; } }
      const target = sel.size === 1 ? [...sel][0] : null;
      const roots = c.nodes.filter((n) => !c.edges.some((e) => e.kind !== "relation" && String(e.to.node) === n.id)).map((n) => n.id);
      const minX = Math.min(...roots.map((r) => c.pos[r].x)), minY = Math.min(...roots.map((r) => c.pos[r].y));
      const tp = target ? posOf(target) : null, ts = target ? sizeOf(target) : null;
      const ox = target ? tp.x + ts.w + 70 - minX : 40, oy = target ? belowKids(target) - minY : 40;
      change(() => {
        for (const n of c.nodes) { const nn = { ...JSON.parse(JSON.stringify(n)), id: idMap.get(n.id) }; map.nodes.push(nn); map.pos[nn.id] = { x: c.pos[n.id].x + ox, y: c.pos[n.id].y + oy }; map.size[nn.id] = { ...c.size[n.id] }; }
        for (const e of c.edges) map.edges.push({ ...JSON.parse(JSON.stringify(e)), id: uid("e"), from: { ...e.from, node: idMap.get(String(e.from.node)) }, to: { ...e.to, node: idMap.get(String(e.to.node)) } });
        if (target) for (const r of roots) map.edges.push({ id: uid("e"), from: { node: target, side: "e" }, to: { node: idMap.get(r), side: "w" }, dir: "fwd", kind: "hierarchy" });
        map.media = map.media || []; for (const m of media) if (!map.media.some((x) => x.id === m.id)) map.media.push(m);
      });
      sel = new Set(roots.map((r) => idMap.get(r))); draw(); emit("Select", [...sel]);
      return true;
    }
    // 查找：节点文字里有这个词的
    function find(q) {
      q = String(q || "").trim().toLowerCase();
      hits = new Set(q ? map.nodes.filter((n) => String(n.text || "").toLowerCase().includes(q) || String(n.note || "").toLowerCase().includes(q)).map((n) => n.id) : []);
      for (const id of hits) for (let p = ix.parent.get(id); p; p = ix.parent.get(p)) delete map.fold[p];   // 藏在收起来的分支里也翻出来
      draw();
      return map.nodes.filter((n) => hits.has(n.id)).map((n) => n.id).sort((a, b) => posOf(a).y - posOf(b).y || posOf(a).x - posOf(b).x);
    }
    // 导出成图片：自己画一遍（白底、连线、节点、图片、PDF 那一页）
    function exportCanvas(scale = 2) {
      const b = bounds(), pad = 40, W = Math.ceil(b.w + pad * 2), H = Math.ceil(b.h + pad * 2);
      const k = Math.min(scale, 8000 / W, 8000 / H), cv = document.createElement("canvas");
      cv.width = Math.ceil(W * k); cv.height = Math.ceil(H * k);
      const g = cv.getContext("2d"), th = THEMES[map.theme];
      g.scale(k, k); g.translate(pad - b.x, pad - b.y);
      g.fillStyle = th.bg; g.fillRect(b.x - pad, b.y - pad, W, H);
      for (const gr of map.groups || []) { g.fillStyle = tint(gr.color || "#868e96", 0.08); g.strokeStyle = gr.color || "#868e96"; g.setLineDash([6, 5]); rr(g, gr.x, gr.y, gr.w, gr.h, 12); g.fill(); g.stroke(); g.setLineDash([]); g.fillStyle = gr.color || "#495057"; g.font = "600 13px sans-serif"; g.fillText(gr.title || "组", gr.x + 10, gr.y + 18); }
      for (const pth of svg.querySelectorAll(".mm-edge path:not(.hit)")) { g.strokeStyle = pth.getAttribute("stroke"); g.lineWidth = +pth.getAttribute("stroke-width") || 2; g.setLineDash(pth.getAttribute("stroke-dasharray") ? [6, 5] : []); g.stroke(new Path2D(pth.getAttribute("d"))); }
      g.setLineDash([]);
      for (const el of layer.children) {
        const id = el.dataset.id, n = ix.byId.get(id); if (!n) continue;
        const p = posOf(id), s = sizeOf(id), d = ix.depth.get(id) || 0, c = colorOf(id);
        const media = n.image || n.pdf;
        g.fillStyle = media ? "#ffffff" : d === 0 ? c : d === 1 ? tint(c, 0.14) : "#ffffff"; g.strokeStyle = c; g.lineWidth = d === 2 ? 1.2 : 1.6;
        rr(g, p.x, p.y, s.w, s.h, d === 0 ? 13 : 10); g.fill(); g.stroke();
        const im = el.querySelector("img.mm-img"); if (im && im.complete && im.naturalWidth) try { g.drawImage(im, p.x + 8, p.y + 8, s.w - 16, (s.w - 16) * im.naturalHeight / im.naturalWidth); } catch (e) {}
        const pc = el.querySelector(".mm-pdf canvas"); if (pc && pc.width) try { g.save(); rr(g, p.x, p.y, s.w, s.h, 10); g.clip(); g.drawImage(pc, p.x + 4, p.y + 34, s.w - 8, (s.w - 8) * pc.height / pc.width); g.restore(); g.fillStyle = th.text; g.font = "600 12.5px sans-serif"; g.textBaseline = "top"; g.fillText(((mediaOf(n.pdf) || {}).name || "PDF").slice(0, 40), p.x + 10, p.y + 10); continue; } catch (e) {}
        if (n.pdf) continue;
        const fs = n.fontSize || (d === 0 ? 18 : d === 1 ? 15 : 14);
        g.fillStyle = d === 0 && !media ? th.rootText : th.text; g.font = `${d <= 1 || n.bold ? 700 : 400} ${fs}px "Microsoft YaHei UI", "PingFang SC", sans-serif`; g.textBaseline = "top";
        const txt = n.mapLink ? "↗ 导图引用：" + ((o.refInfo && (o.refInfo(n.mapLink.mapId) || {}).title) || n.mapLink.title || "") : ((n.marks || []).map((m) => MARKS[m] || "").join("") + String(n.text || "")).replace(/\*\*|==|~~|`/g, "");
        let y = p.y + (n.image ? s.h - 30 : d === 0 ? 12 : 9);
        for (const line of wrapText(g, txt, s.w - (d === 0 ? 36 : 24))) { if (y > p.y + s.h - fs) break; g.fillText(line, p.x + (d === 0 ? 18 : 12), y); y += fs * 1.5; }
      }
      return { canvas: cv, w: W, h: H };
    }
    function rr(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
    function wrapText(g, t, max) { const out = []; for (const para of t.split("\n")) { let cur = ""; for (const ch of para) { if (g.measureText(cur + ch).width > max && cur) { out.push(cur); cur = ch; } else cur += ch; } out.push(cur); } return out; }
    function addMediaNode(m, kind, at) {
      const id = uid(), c = at;
      change(() => {
        map.media = map.media || []; if (!map.media.some((x) => x.id === m.id)) map.media.push(m);
        const node = { id, text: "" }; node[kind] = m.id; map.nodes.push(node);
        const t = !at && sel.size === 1 ? [...sel][0] : null;
        if (t && kind === "image") { map.edges.push({ id: "e" + id, from: { node: t, side: "e" }, to: { node: id, side: "w" }, dir: "fwd", kind: "hierarchy" }); const tp = posOf(t), ts = sizeOf(t); map.pos[id] = { x: tp.x + ts.w + 70, y: tp.y }; }
        else { const W = host.clientWidth, H = host.clientHeight; const w = c || { x: (W / 2 - view.x) / view.k - 130, y: (H / 2 - view.y) / view.k - 100 }; map.pos[id] = { x: Math.round(w.x), y: Math.round(w.y) }; }
        ix = index(map); delete map.size[id];
      });
      sel = new Set([id]); draw(); ensureVisible(id); emit("Select", [id]);
      return id;
    }

    // 父节点已有的下级（连更下级）最下面再往下一点；没有下级就和父节点齐平
    function belowKids(id) {
      const ds = descendants(ix, id).filter((x) => !hidden(x)); if (!ds.length) return posOf(id).y;
      return Math.max(...ds.map((x) => posOf(x).y + sizeOf(x).h)) + 24;
    }
    // 按「检查结构」的方案重排：plan = [{ ref: 原节点id | null（新的分组标题）, text, children }]，挂在 rootId 下面。
    //   只挪方案里提到的节点（原来的字、备注、图片都不动），没提到的留在原来的上一级下面；然后把这一棵重新排版
    function restructure(rootId, plan) {
      if (!ix.byId.has(rootId) || !Array.isArray(plan)) return [];
      const inTree = new Set([rootId, ...descendants(ix, rootId)]), used = new Set(), made = [];
      const walkRefs = (list) => { for (const it of list) { if (it.ref && inTree.has(String(it.ref)) && String(it.ref) !== rootId) used.add(String(it.ref)); walkRefs(it.children || []); } };
      walkRefs(plan);
      change(() => {
        map.edges = map.edges.filter((e) => e.kind === "relation" || !used.has(String(e.to.node)));
        const placed = new Set();
        const put = (list, par) => { for (const it of list) {
          let id = it.ref != null ? String(it.ref) : null;
          if (id && (!used.has(id) || placed.has(id))) id = null;
          if (!id) { if (!String(it.text || "").trim()) { put(it.children || [], par); continue; } id = uid(); map.nodes.push({ id, text: String(it.text).slice(0, 200), bold: true }); made.push(id); }
          placed.add(id);
          map.edges.push({ id: "e" + uid(), from: { node: par, side: "e" }, to: { node: id, side: "w" }, dir: "fwd", kind: "hierarchy" });
          put(it.children || [], id);
        } };
        put(plan, rootId);
        for (const id of used) if (!placed.has(id)) map.edges.push({ id: "e" + uid(), from: { node: rootId, side: "e" }, to: { node: id, side: "w" }, dir: "fwd", kind: "hierarchy" });
        ix = index(map); layout(rootId, { fresh: new Set(made) });
      });
      fit();
      return made;
    }

    // 贴进来一段分了层的文字（每行一个，用缩进或「-」分层）：长成选中节点下面的一串
    function addTree(items, parent, opt = {}) {
      parent = parent || [...sel][0] || ix.roots[0];
      if (!items.length || !parent) return [];
      const made = [];
      change(() => {
        const pp = posOf(parent), ps = sizeOf(parent); let y = belowKids(parent);
        const put = (list, par, x) => { for (const it of list) { const id = uid(); map.nodes.push({ id, text: String(it.text).slice(0, 2000) }); map.edges.push({ id: "e" + id, from: { node: par, side: "e" }, to: { node: id, side: "w" }, dir: "fwd", kind: "hierarchy" }); map.pos[id] = { x, y }; y += 52; made.push(id); delete map.fold[par]; if (it.children && it.children.length) put(it.children, id, x + 220); } };
        put(items, parent, pp.x + ps.w + 70);
        if (opt.layout) { ix = index(map); let top = opt.layout === true ? null : opt.layout; while (top && ix.parent.get(top)) top = ix.parent.get(top); layout(top, { fresh: new Set(made) }); }   // 整棵重排（原来在左边的还在左边），不会压着别的分支
      });
      if (opt.layout) fit();
      sel = new Set(made.slice(0, 1)); draw(); emit("Select", [...sel]);
      return made;
    }

    // 引用卡片：放一张别的导图进来（双击、点「打开」就过去）
    function addRef(t, at) {
      const id = uid();
      change(() => {
        map.nodes.push({ id, text: "# " + String(t.title || "导图").slice(0, 80), mapLink: { mapId: t.mapId, title: t.title, revision: t.revision || 0, preview: t.preview } });
        const W = host.clientWidth, H = host.clientHeight, w = at || { x: (W / 2 - view.x) / view.k - 150, y: (H / 2 - view.y) / view.k - 130 };
        map.pos[id] = { x: Math.round(w.x), y: Math.round(w.y) }; map.size[id] = { w: 300, h: 260 };
      });
      sel = new Set([id]); draw(); ensureVisible(id); emit("Select", [id]);
      return id;
    }
    function doUndo() { if (!undo.length) return; redo.push(snapshot()); apply(undo.pop()); dirty = true; draw(); emit("Change", { map }); }
    function doRedo() { if (!redo.length) return; undo.push(snapshot()); apply(redo.pop()); dirty = true; draw(); emit("Change", { map }); }

    // ----- 对外 -----
    return {
      load(m, opt = {}) { map = norm(m); ix = index(map); sel = new Set(); selEdge = null; undo.length = 0; redo.length = 0; dirty = false; fresh = new Set(); layer.innerHTML = ""; draw(); if (opt.fit !== false) fit(); },
      // 外面（跟着听写实时画）换了内容：留着能撤销；新长的按字量量大小
      replace(m, opt = {}) { undo.push(snapshot()); const keep = view; map = norm(m); view = keep; for (const id of opt.fresh || []) delete map.size[id]; draw(); if (opt.fresh) { fresh = new Set(opt.fresh); sel = new Set(opt.fresh); draw(); setTimeout(() => { fresh = new Set(); draw(); }, 4000); } dirty = true; },
      map: () => map, dirty: () => dirty, clean: () => { dirty = false; },
      draw, fit, zoom, organize, layout: () => { layout(); draw(); }, view: () => ({ ...view }),
      select(ids) { sel = new Set(ids || []); draw(); if (ids && ids.length) ensureVisible(ids[ids.length - 1]); emit("Select", [...sel]); },
      selected: () => [...sel], index: () => index(map),
      set(k, v) { change(() => { map[k] = v; if (k === "layout") layout(); }); if (k === "layout") fit(); },
      update(ids, fn) { change(() => { for (const id of ids) { const n = ix.byId.get(id); if (n) { fn(n); delete map.size[id]; } } }); },
      addChild: (id) => newChild(id || [...sel][0] || ix.roots[0]), addSibling: (id) => newSibling(id || [...sel][0] || ix.roots[0]), edit: (id) => edit(id || [...sel][0], false),
      remove: () => { if (sel.size) change(() => removeNodes([...sel])); sel = new Set(); },
      link: startLink, undo: doUndo, redo: doRedo, canUndo: () => undo.length > 0, canRedo: () => redo.length > 0,
      measure: (n) => measure(n), md,
      find, paste, copy, addTree, restructure, addRef, redraw: () => { for (const el of layer.children) el._key = null; draw(); }, host, group: makeGroup, exportCanvas, addMediaNode, refreshMedia: () => { for (const el of layer.children) el._key = null; draw(); },
      outline: () => ix.roots.map((r) => outline(r, 0)).join("\n"),
    };
  }
  const api = { create, THEMES, LAYOUTS, LINES, MARKS, MARK_NAMES, md, index, uid, preview, refSvg };
  if (typeof module === "object" && module.exports) module.exports = api; else root.LaoMM = api;
})(typeof window !== "undefined" ? window : this);
