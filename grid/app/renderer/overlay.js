// 投影上那一层（盖在 PowerPoint / WPS 放映上面）：画笔、荧光笔、橡皮、显示鼠标轨迹的笔。
//   这一层自己不决定什么时候「点得着」：主进程（classroom.js）按工具切换穿透；这里只管画
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const bridge = window.cls || { send() {}, on() {} };
  const cv = { hl: $("#hl"), ink: $("#ink"), trail: $("#trail") };
  const ctx = { hl: cv.hl.getContext("2d"), ink: cv.ink.getContext("2d"), trail: cv.trail.getContext("2d") };
  let W = 0, H = 0, dpr = 1;
  let tool = "mouse", color = "#ff3b30", width = 4;
  const strokes = [];   // { tool: "pen" | "highlight", color, w, pts: [[x, y], ...] }
  let cur = null;
  const trail = [];     // { x, y, t }
  const TRAIL_MS = 650;

  function size() {
    dpr = window.devicePixelRatio || 1; W = window.innerWidth; H = window.innerHeight;
    for (const k of Object.keys(cv)) { cv[k].width = Math.round(W * dpr); cv[k].height = Math.round(H * dpr); ctx[k].setTransform(dpr, 0, 0, dpr, 0, 0); }
    redraw();
  }
  function path(g, s) {
    const p = s.pts; g.beginPath();
    if (p.length === 1) { g.arc(p[0][0], p[0][1], s.w / 2, 0, Math.PI * 2); g.fillStyle = s.color; g.fill(); return; }
    g.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length - 1; i++) { const mx = (p[i][0] + p[i + 1][0]) / 2, my = (p[i][1] + p[i + 1][1]) / 2; g.quadraticCurveTo(p[i][0], p[i][1], mx, my); }
    g.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    g.strokeStyle = s.color; g.lineWidth = s.w; g.lineCap = "round"; g.lineJoin = "round"; g.stroke();
  }
  function redraw() {
    ctx.hl.clearRect(0, 0, W, H); ctx.ink.clearRect(0, 0, W, H);
    for (const s of strokes) path(s.tool === "highlight" ? ctx.hl : ctx.ink, s);
    if (cur) path(cur.tool === "highlight" ? ctx.hl : ctx.ink, cur);
  }
  // 荧光笔整层半透明：叠在一起也不会越涂越深，像真的荧光笔；画笔是实的
  const strokeW = () => (tool === "highlight" ? Math.max(18, width * 5) : width);

  // ---------- 画 ----------
  function hit(x, y) {
    const r = 16;
    for (let i = strokes.length - 1; i >= 0; i--) {
      const s = strokes[i], rr = (r + s.w / 2) ** 2;
      if (s.pts.some(([a, b]) => (a - x) ** 2 + (b - y) ** 2 <= rr)) strokes.splice(i, 1);
    }
  }
  document.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    if (tool === "eraser") { hit(e.clientX, e.clientY); redraw(); cur = { erasing: true }; return; }
    if (tool !== "pen" && tool !== "highlight") return;
    cur = { tool, color, w: strokeW(), pts: [[e.clientX, e.clientY]] };
    try { document.body.setPointerCapture(e.pointerId); } catch (err) {}
    redraw();
  });
  document.addEventListener("pointermove", (e) => {
    if (tool === "eraser") { const er = $("#er"); er.style.left = e.clientX + "px"; er.style.top = e.clientY + "px"; }
    if (!cur) return;
    if (cur.erasing) { hit(e.clientX, e.clientY); redraw(); return; }
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const v of evs.length ? evs : [e]) {
      const l = cur.pts[cur.pts.length - 1];
      if ((l[0] - v.clientX) ** 2 + (l[1] - v.clientY) ** 2 >= 2) cur.pts.push([v.clientX, v.clientY]);
    }
    redraw();
  });
  const up = () => { if (cur && !cur.erasing && cur.pts.length) strokes.push(cur); cur = null; redraw(); };
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);

  // ---------- 显示鼠标轨迹的笔：一条会自己淡掉的光尾巴 ----------
  let raf = 0;
  function addPt(x, y) { trail.push({ x, y, t: performance.now() }); if (!raf) raf = requestAnimationFrame(tick); }
  function tick() {
    raf = 0;
    const now = performance.now(), g = ctx.trail;
    while (trail.length && now - trail[0].t > TRAIL_MS) trail.shift();
    g.clearRect(0, 0, W, H);
    if (trail.length >= 2) {
      g.lineCap = "round"; g.lineJoin = "round"; g.shadowColor = color; g.shadowBlur = 14;
      for (let i = 1; i < trail.length; i++) {
        const a = trail[i - 1], b = trail[i], k = 1 - (now - b.t) / TRAIL_MS;   // 越新越粗越亮
        g.strokeStyle = color; g.globalAlpha = Math.max(0, k) * 0.9; g.lineWidth = 2 + 7 * Math.max(0, k);
        g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke();
      }
      g.globalAlpha = 1; g.shadowBlur = 0;
    }
    if (trail.length) {
      const l = trail[trail.length - 1], k = 1 - (now - l.t) / TRAIL_MS;
      g.globalAlpha = Math.max(0, k); g.fillStyle = color; g.shadowColor = color; g.shadowBlur = 18;
      g.beginPath(); g.arc(l.x, l.y, 6, 0, Math.PI * 2); g.fill(); g.globalAlpha = 1; g.shadowBlur = 0;
      raf = requestAnimationFrame(tick);
    }
  }

  // ---------- 主进程来的 ----------
  bridge.on((m) => {
    if (!m || typeof m !== "object") return;
    if (m.t === "tool") {
      tool = m.tool; color = m.color || color; width = m.width || width; cur = null;
      document.body.className = tool === "pen" || tool === "highlight" ? "ink" : tool === "eraser" ? "eraser" : "";
    } else if (m.t === "pt") { if (tool === "trail") addPt(m.x, m.y); }
    else if (m.t === "undo") { strokes.pop(); redraw(); }
    else if (m.t === "clear") { strokes.length = 0; cur = null; trail.length = 0; ctx.trail.clearRect(0, 0, W, H); redraw(); }
  });
  window.addEventListener("resize", size);
  size();
  bridge.send({ t: "hello" });
  // 测试用：看看现在画了什么
  window.__overlay = { strokes: () => strokes.map((s) => ({ tool: s.tool, color: s.color, n: s.pts.length })), trail: () => trail.length };
})();
