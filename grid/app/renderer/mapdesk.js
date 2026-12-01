// 思维导图电脑版（「上课」→ 思维导图；插件里也能进）：
//   · 导图库和网站 / 捞捞课程表电脑版是同一个（后台 app/mapdesk.js）；在这里改、在那边改都看得到
//   · 编辑：Tab 加下一级、Enter 加同级、F2 / 双击改字、Delete 删、方向键换节点、拖空白处挪、滚轮缩放、Ctrl+Z 撤销、Ctrl+S 存
//   · 跟着听写实时画：上课听写来了几句，就让捞小智把新讲的要点长到导图上（新长出来的闪一下）；学生手机上、投影上都能看
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#p-mindmap") || !window.lg || !window.LaoMap) return;
  const M = window.LaoMap;
  const call = (...a) => window.lg.call(...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t, good) { const el = document.createElement("div"); el.className = "toast" + (good ? "" : " bad"); el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), good ? 3500 : 6000); }
  const today = () => { const d = new Date(); return `${d.getMonth() + 1}月${d.getDate()}日`; };

  let doc = blank(), sel = null, collapsed = new Set(), fresh = new Set(), zoom = 1, pan = { x: 40, y: 40 }, R = null;
  const hist = [], fut = [];
  function blank(title) { return { id: null, title: title || "", tree: M.keyed({ text: title || "中心主题", children: [] }), dirty: false }; }

  // ---------- 画 ----------
  function render() {
    R = M.svg(doc.tree, { collapsed, sel, fresh, label: doc.title || doc.tree.text });
    const c = $("#mdCanvas");
    c.innerHTML = R.svg;
    const s = c.firstElementChild; s.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`; s.style.transformOrigin = "0 0";
    $("#mdSt").textContent = (doc.dirty ? "改了还没存 · " : doc.id ? "存好了 · " : "") + `${M.count(doc.tree)} 个节点` + (live.on ? ` · 跟着听写在画${live.busy ? "（整理中…）" : ""}` : "");
    if (document.activeElement !== $("#mdTitle")) $("#mdTitle").value = doc.title;
  }
  const itemOf = (k) => R && R.layout.items.find((i) => (i.n.k != null ? i.n.k : i.n.id) === k);
  function fit() {
    if (!R) render();
    const st = $("#mdStage"), W = st.clientWidth || 800, H = st.clientHeight || 500;
    zoom = Math.max(0.2, Math.min(1.4, Math.min((W - 40) / R.w, (H - 60) / R.h)));
    pan = { x: Math.max(10, (W - R.w * zoom) / 2), y: Math.max(10, (H - 40 - R.h * zoom) / 2) };
    render();
  }
  function ensureVisible(k) {
    const it = itemOf(k), st = $("#mdStage"); if (!it || !st.clientWidth) return;
    const x = pan.x + (it.x + R.pad) * zoom, y = pan.y + (it.y + R.pad) * zoom, w = it.w * zoom, h = it.h * zoom;
    if (x < 10) pan.x += 10 - x; else if (x + w > st.clientWidth - 10) pan.x -= x + w - st.clientWidth + 10;
    if (y < 10) pan.y += 10 - y; else if (y + h > st.clientHeight - 50) pan.y -= y + h - st.clientHeight + 50;
  }

  // ---------- 改 ----------
  function snap() { hist.push(JSON.stringify({ t: doc.tree, title: doc.title })); if (hist.length > 80) hist.shift(); fut.length = 0; }
  function changed() { doc.dirty = true; render(); pushSoon(); }
  function addChild(k) {
    const f = M.find(doc.tree, k); if (!f) return;
    snap(); collapsed.delete(k);
    const n = M.keyed({ text: "", children: [] }); f.n.children.push(n);
    sel = n.k; changed(); edit(n.k, true);
  }
  function addSibling(k) {
    const f = M.find(doc.tree, k); if (!f) return;
    if (!f.parent) return addChild(k);
    snap();
    const n = M.keyed({ text: "", children: [] }), i = f.parent.children.indexOf(f.n); f.parent.children.splice(i + 1, 0, n);
    sel = n.k; changed(); edit(n.k, true);
  }
  function remove(k) {
    const f = M.find(doc.tree, k); if (!f || !f.parent) return;
    snap();
    const i = f.parent.children.indexOf(f.n); f.parent.children.splice(i, 1);
    sel = (f.parent.children[i] || f.parent.children[i - 1] || f.parent).k; changed();
  }
  function undo() { if (!hist.length) return; fut.push(JSON.stringify({ t: doc.tree, title: doc.title })); const h = JSON.parse(hist.pop()); doc.tree = h.t; doc.title = h.title; doc.dirty = true; render(); pushSoon(); }
  function redo() { if (!fut.length) return; hist.push(JSON.stringify({ t: doc.tree, title: doc.title })); const h = JSON.parse(fut.pop()); doc.tree = h.t; doc.title = h.title; doc.dirty = true; render(); pushSoon(); }
  // 改字：在节点上面摆一个输入框
  let editing = null;
  function edit(k, isNew) {
    render(); ensureVisible(k); render();
    const it = itemOf(k); if (!it) return;
    const inp = $("#mdEdit"), f = M.find(doc.tree, k);
    editing = { k, isNew, before: f.n.text };
    inp.hidden = false; inp.value = f.n.text;
    const fs = [22, 17, 15][Math.min(it.level, 2)] * zoom;
    Object.assign(inp.style, { left: pan.x + (it.x + R.pad) * zoom + "px", top: pan.y + (it.y + R.pad) * zoom + "px", width: Math.max(140, it.w * zoom + 40) + "px", height: Math.max(28, it.h * zoom) + "px", fontSize: Math.max(12, fs) + "px" });
    inp.focus(); inp.select();
  }
  function commit(keep) {
    if (!editing) return;
    const e = editing; editing = null;
    const inp = $("#mdEdit"), f = M.find(doc.tree, e.k), v = inp.value.trim().slice(0, 200);
    inp.hidden = true;
    if (!f) return;
    if (!keep) { if (e.isNew) { const i = f.parent.children.indexOf(f.n); f.parent.children.splice(i, 1); hist.pop(); sel = f.parent.k; } render(); $("#mdStage").focus(); return; }
    if (!v) { if (e.isNew && f.parent) { f.parent.children.splice(f.parent.children.indexOf(f.n), 1); hist.pop(); sel = f.parent.k; render(); $("#mdStage").focus(); return; } }
    else if (v !== e.before) { if (!e.isNew) snap(); f.n.text = v; if (!f.parent && !doc.title) doc.title = v; changed(); }
    else render();
    $("#mdStage").focus();
  }
  $("#mdEdit").addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter") { e.preventDefault(); commit(true); }
    else if (e.key === "Escape") { e.preventDefault(); commit(false); }
    else if (e.key === "Tab") { e.preventDefault(); const k = editing && editing.k; commit(true); if (k && M.find(doc.tree, k)) addChild(k); }
  });
  $("#mdEdit").addEventListener("blur", () => { if (editing) commit(true); });

  // ---------- 鼠标、键盘 ----------
  const stage = $("#mdStage");
  let drag = null;
  stage.addEventListener("pointerdown", (e) => {
    if (e.target === $("#mdEdit") || e.target.closest(".md-tools")) return;
    const fold = e.target.closest(".mm-fold"), node = e.target.closest(".mm-n");
    if (fold) { const k = fold.dataset.fold; collapsed.has(k) ? collapsed.delete(k) : collapsed.add(k); render(); return; }
    if (node) { sel = node.dataset.k; render(); stage.focus(); return; }
    drag = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }; stage.setPointerCapture(e.pointerId); stage.classList.add("panning");
  });
  stage.addEventListener("pointermove", (e) => { if (!drag) return; pan = { x: drag.px + e.clientX - drag.x, y: drag.py + e.clientY - drag.y }; const s = $("#mdCanvas svg"); if (s) s.style.transform = `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`; });
  stage.addEventListener("pointerup", () => { drag = null; stage.classList.remove("panning"); });
  stage.addEventListener("dblclick", (e) => { const node = e.target.closest(".mm-n"); if (node) { sel = node.dataset.k; edit(sel, false); } });
  stage.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = stage.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top, z = Math.max(0.2, Math.min(2.5, zoom * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    pan = { x: mx - (mx - pan.x) * z / zoom, y: my - (my - pan.y) * z / zoom }; zoom = z; render();
  }, { passive: false });
  function nav(dir) {
    const it = itemOf(sel); if (!it) { sel = doc.tree.k; return render(); }
    const f = M.find(doc.tree, sel);
    if (dir === "left" && f.parent) sel = f.parent.k;
    else if (dir === "right" && f.n.children.length) { collapsed.delete(sel); sel = f.n.children[0].k; }
    else if ((dir === "up" || dir === "down") && f.parent) { const sib = f.parent.children, i = sib.indexOf(f.n), j = i + (dir === "up" ? -1 : 1); if (sib[j]) sel = sib[j].k; }
    render(); ensureVisible(sel); render();
  }
  stage.addEventListener("keydown", (e) => {
    if (e.target !== stage) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.key.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
    if (ctrl && e.key.toLowerCase() === "y") { e.preventDefault(); return redo(); }
    if (ctrl && e.key.toLowerCase() === "s") { e.preventDefault(); return save(); }
    if (sel == null) sel = doc.tree.k;
    if (e.key === "Tab") { e.preventDefault(); addChild(sel); }
    else if (e.key === "Enter") { e.preventDefault(); addSibling(sel); }
    else if (e.key === "F2" || e.key === " ") { e.preventDefault(); edit(sel, false); }
    else if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(sel); }
    else if (e.key.startsWith("Arrow")) { e.preventDefault(); nav(e.key.slice(5).toLowerCase()); }
  });
  $("#mdFit").onclick = fit;
  $("#mdZin").onclick = () => { zoom = Math.min(2.5, zoom * 1.2); render(); };
  $("#mdZout").onclick = () => { zoom = Math.max(0.2, zoom / 1.2); render(); };
  $("#mdTitle").addEventListener("input", () => { doc.title = $("#mdTitle").value; doc.dirty = true; $("#mdSt").textContent = "改了还没存"; });

  // ---------- 导图库：打开、存、新建 ----------
  let maps = [];
  async function loadLib() {
    try { maps = (await call("showMapList")).maps || []; } catch (e) { maps = []; $("#mdList").innerHTML = `<p class="muted small">${esc(msg(e))}</p>`; return; }
    paintLib();
  }
  function paintLib() {
    const q = $("#mdFind").value.trim();
    const ls = maps.filter((m) => !q || (m.title || "").includes(q));
    $("#mdList").innerHTML = ls.length ? ls.map((m) => `<button class="md-item${m.id === doc.id ? " on" : ""}" data-id="${esc(m.id)}"><b>${esc(m.title || "（没有名字）")}</b><small>${m.updated ? new Date(m.updated).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : ""}</small></button>`).join("")
      : `<p class="muted small">${q ? "没找到" : "还没有导图。点「新建」，或者在上课时勾「跟着听写实时画」"}</p>`;
  }
  $("#mdFind").oninput = paintLib;
  $("#mdRefresh").onclick = loadLib;
  async function save(quiet) {
    if (editing) commit(true);
    if (!doc.title.trim()) doc.title = doc.tree.text || "思维导图";
    try {
      const r = await call("showMapSave", { id: doc.id, title: doc.title.trim(), tree: M.plain(doc.tree) });
      const isNew = !doc.id; doc.id = r.id; doc.dirty = false;
      // 存好以后拿回节点编号（下次存还是改同一个节点，备注、图片这些不会丢）
      try { const o = await call("showMapOpen", r.id); adoptIds(doc.tree, o.tree); } catch (e) {}
      render(); loadLib();
      if (!quiet) toast(isNew ? `存好了：「${r.title}」（网站和课程表电脑版的导图库里也有了）` : "存好了", true);
    } catch (e) { if (!quiet) toast("没存成：" + msg(e)); }
  }
  function adoptIds(a, b) {
    if (!a || !b) return;
    if (b.id) a.id = b.id;
    const used = new Set();
    for (const c of a.children || []) { const m = (b.children || []).find((x, i) => !used.has(i) && x.text === c.text && (used.add(i), true)); if (m) adoptIds(c, m); }
  }
  $("#mdSave").onclick = () => save(false);
  $("#mdList").addEventListener("click", async (e) => {
    const b = e.target.closest(".md-item"); if (!b) return;
    if (live.on) return toast("正在跟着听写画：先关掉「跟着听写实时画」再打开别的导图");
    if (doc.dirty && (M.count(doc.tree) > 1 || doc.title.trim())) await save(true);   // 改过的先存上
    try { const o = await call("showMapOpen", b.dataset.id); doc = { id: o.id, title: o.title, tree: M.keyed(o.tree), dirty: false }; sel = doc.tree.k; collapsed = new Set(); hist.length = 0; fut.length = 0; fit(); paintLib(); pushSoon(); }
    catch (err) { toast("打不开：" + msg(err)); }
  });
  $("#mdNew").onclick = async () => {
    if (live.on) return toast("正在跟着听写画：先关掉「跟着听写实时画」");
    if (doc.dirty && (M.count(doc.tree) > 1 || doc.title.trim())) await save(true);   // 改过的先存上
    doc = blank(); sel = doc.tree.k; hist.length = 0; collapsed = new Set(); fit(); paintLib(); edit(sel, false);
  };
  setInterval(() => { if (doc.dirty && (doc.id || M.count(doc.tree) > 3) && !editing) save(true); }, 60000);   // 一分钟自动存一次

  // ---------- 上课：投影、学生手机 ----------
  let shown = false, pushT = null;
  function pushSoon() {
    if (!live.on && !shown) return;
    clearTimeout(pushT); pushT = setTimeout(() => call("cls", "mapPush", M.plain(doc.tree)).catch(() => {}), 800);
  }
  $("#mdShow").onclick = async () => {
    try {
      await call("cls", "mapPush", M.plain(doc.tree));
      const st = await call("cls", "mapShow", !shown);
      shown = !!(st.map && st.map.show); paintShow();
    } catch (e) { toast(msg(e)); }
  };
  function paintShow() { $("#mdShow").textContent = shown ? "收起投影上的导图" : "投到投影上"; }
  window.lg.on("class", (st) => {
    if (st && st.map) { shown = !!st.map.show; paintShow(); }
    if (st && st.dm && st.dm.dict) onDict(st);
  });

  // ---------- 跟着听写实时画 ----------
  const live = { on: false, after: 0, busy: false, at: 0, pending: [], fails: 0 };
  function onDict(st) {
    if (!live.on) return;
    for (const l of st.dm.dict.lines || []) if (l.n > live.after) { live.pending.push(l); live.after = l.n; }
    tick();
  }
  async function tick() {
    if (!live.on || live.busy || !live.pending.length) return;
    if (live.pending.length < 3 && Date.now() - live.at < 25000) return;   // 攒几句再整理（不够 3 句就等 25 秒）
    const lines = live.pending.splice(0);
    live.busy = true; render();
    try {
      const r = await call("showMapLive", { base: M.plain(doc.tree), text: lines.map((l) => l.text).join("\n") });
      live.fails = 0;
      if (r && !r.same && r.tree) {
        const was = new Set(); (function w(n) { was.add(n.text); (n.children || []).forEach(w); })(doc.tree);
        snap();
        doc.tree = M.keyed(r.tree);
        fresh = new Set(); (function w(n) { if (!was.has(n.text)) fresh.add(n.k); (n.children || []).forEach(w); })(doc.tree);
        if (!doc.title || doc.title.startsWith("上课导图")) doc.title = `上课导图 ${today()}` + (doc.tree.text && doc.tree.text !== "课堂笔记" ? " · " + doc.tree.text : "");
        doc.dirty = true; render(); pushSoon();
        setTimeout(() => { fresh = new Set(); render(); }, 4000);
        save(true);
      }
    } catch (e) {
      live.pending = lines.concat(live.pending);   // 这几句下次再整理
      if (++live.fails >= 2) { toast("实时画导图出错了（" + msg(e) + "），先停下"); setLive(false); }
    } finally { live.at = Date.now(); live.busy = false; render(); }
  }
  setInterval(tick, 5000);
  async function setLive(v) {
    live.on = !!v; $("#mdLive").checked = live.on;
    if (live.on) {
      if (M.count(doc.tree) <= 1 && !doc.id) { doc = blank(`上课导图 ${today()}`); doc.tree.text = "课堂笔记"; render(); }
      live.pending = []; live.at = Date.now(); live.fails = 0;
      try {
        const st = await call("cls", "state");
        live.after = st.dm && st.dm.dict && st.dm.dict.lines.length ? st.dm.dict.lines[st.dm.dict.lines.length - 1].n : 0;
        if (!(st.dict && st.dict.on)) {
          if (window.LaoDict && window.LaoDict.start) { await window.LaoDict.start(); toast("开了上课听写：讲几句以后导图就开始长", true); }
          else toast("先在「上课」页开「上课听写」，导图跟着听写的文字画");
        }
        await call("cls", "mapPush", M.plain(doc.tree));
      } catch (e) { toast(msg(e)); }
    }
    render();
  }
  $("#mdLive").onchange = () => setLive($("#mdLive").checked);

  // ---------- 进来 ----------
  let inited = false;
  window.addEventListener("lg-page", (e) => {
    if (e.detail !== "mindmap") return;
    loadLib();
    if (!inited) { inited = true; sel = doc.tree.k; setTimeout(fit, 30); } else render();
    setTimeout(() => stage.focus(), 50);
  });
  $("#mdBack").onclick = () => window.dispatchEvent(new CustomEvent("lg-go", { detail: "class" }));
  window.__mapdesk = { doc: () => doc, setLive, tick, live, save, fit };   // 测试用
})();
