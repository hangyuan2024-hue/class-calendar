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

  // ---------- 弹幕：从右往左飘，上面大半屏分几条道，前一条走开了后一条才进同一条道 ----------
  const LANE_H = 46, SPEED = 170;   // 每秒多少像素
  const lanes = [];   // 每条道：什么时候能放下一条（时间戳）
  function danmaku(m) {
    const n = Math.max(3, Math.floor((H * 0.62 - 20) / LANE_H));
    while (lanes.length < n) lanes.push(0);
    const box = $("#dm");
    if (box.children.length > 60) box.firstChild.remove();
    const el = document.createElement("div");
    el.className = "dm" + (m.kind === "react" ? " react" : "");
    if (m.nick) { const s = document.createElement("small"); s.textContent = m.nick; el.appendChild(s); }
    el.appendChild(document.createTextNode(String(m.text || "")));
    el.style.visibility = "hidden"; box.appendChild(el);
    const w = el.offsetWidth, now = performance.now();
    let k = 0; for (let i = 1; i < n; i++) if (lanes[i] < lanes[k]) k = i;
    for (let i = 0; i < n; i++) if (lanes[i] <= now) { k = i; break; }
    const start = Math.max(now, lanes[k]);
    lanes[k] = start + ((w + 40) / SPEED) * 1000;
    el.style.top = 20 + k * LANE_H + "px";
    el.style.visibility = "";
    const dur = ((W + w) / SPEED) * 1000;
    const a = el.animate([{ transform: `translateX(${W}px)` }, { transform: `translateX(${-w - 10}px)` }], { duration: dur, delay: start - now, easing: "linear", fill: "both" });
    a.onfinish = () => el.remove();
  }

  // ---------- 主进程来的 ----------
  bridge.on((m) => {
    if (!m || typeof m !== "object") return;
    if (m.t === "tool") {
      tool = m.tool; color = m.color || color; width = m.width || width; cur = null;
      document.body.className = tool === "pen" || tool === "highlight" ? "ink" : tool === "eraser" ? "eraser" : "";
    } else if (m.t === "pt") { if (tool === "trail") addPt(m.x, m.y); }
    else if (m.t === "undo") { strokes.pop(); redraw(); }
    else if (m.t === "map") {   // 上课实时导图整屏投上去
      const box = $("#map"); box.classList.toggle("on", !!(m.show && m.tree));
      if (m.show && m.tree && window.LaoMap) { try { const r = window.LaoMap.svg(window.LaoMap.keyed(JSON.parse(JSON.stringify(m.tree))), { noFold: true, pad: 30 }); box.innerHTML = r.svg; const sv = box.firstElementChild; sv.removeAttribute("width"); sv.removeAttribute("height"); sv.setAttribute("preserveAspectRatio", "xMidYMid meet"); } catch (e) {} }
    }
    else if (m.t === "dm") danmaku(m);
    else if (m.t === "cap") {   // 上课听写的字幕：最新一句，8 秒后淡掉
      const c = $("#cap"); clearTimeout(c._t);
      c.textContent = String(m.text || ""); c.classList.toggle("on", !!m.text);
      if (m.text) c._t = setTimeout(() => c.classList.remove("on"), 8000);
    }
    else if (m.t === "dmclear") { for (const e of [...$("#dm").children]) e.remove(); lanes.fill(0); }
    else if (m.t === "qr") {
      $("#qr").classList.toggle("on", !!(m.show && m.url));
      if (m.show && m.url && $("#qr").dataset.url !== m.url) {
        $("#qr").dataset.url = m.url;
        try { $("#qrImg").innerHTML = window.LaoQR.svg(m.url, { margin: 2 }); } catch (e) { $("#qrImg").textContent = ""; }
        $("#qrUrl").textContent = m.url.replace(/^https?:\/\//, "");
      }
    }
    else if (m.t === "clear") { strokes.length = 0; cur = null; trail.length = 0; ctx.trail.clearRect(0, 0, W, H); redraw(); }
  });
  window.addEventListener("resize", size);
  size();
  bridge.send({ t: "hello" });
  // 测试用：看看现在画了什么
  window.__overlay = { strokes: () => strokes.map((s) => ({ tool: s.tool, color: s.color, n: s.pts.length })), trail: () => trail.length };
})();
