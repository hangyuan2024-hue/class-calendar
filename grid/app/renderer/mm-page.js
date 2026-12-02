// 思维导图页（捞小智自己的，不嵌网页）：左边导图库（文件夹、搜索、回收站），右边编辑器（renderer/mm-core.js）；
//   顶上一条：撤销重做、布局、连线、配色、自动整理、逻辑连线；和上课连起来的「跟着听写实时画」「投到投影上」。
//   导图存在这台电脑上（app/mmstore.js），格式和网站 / 课程表电脑版一样，两边互通。
(function () {
  "use strict";
  const $ = (s, r) => (r || document).querySelector(s);
  if (!$("#p-mindmap") || !window.lg || !window.LaoMM) return;
  const L = window.LaoMM;
  const call = (...a) => window.lg.call(...a);
  const mm = (op, ...a) => call("showMm", op, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t, good) { const el = document.createElement("div"); el.className = "toast" + (good ? "" : " bad"); el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), good ? 3000 : 6000); }
  const today = () => { const d = new Date(); return `${d.getMonth() + 1}月${d.getDate()}日`; };
  const when = (t) => { const d = new Date(t), n = new Date(); return d.toDateString() === n.toDateString() ? d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" }) : `${d.getMonth() + 1}月${d.getDate()}日`; };

  // ---------- 下拉框 ----------
  const opts = (o) => Object.entries(o).map(([k, v]) => `<option value="${k}">${typeof v === "string" ? v : v.name}</option>`).join("");
  $("#mmLayout").innerHTML = opts(L.LAYOUTS); $("#mmLine").innerHTML = opts(L.LINES); $("#mmTheme").innerHTML = opts(L.THEMES);

  // ---------- 编辑器 ----------
  let cur = null;   // { id, title }
  const ed = L.create($("#mmCanvas"), {
    onChange: () => { autoTitle(); saveSoon(); paintBar(); pushSoon(); },
    onSelect: () => { paintBar(); paintCtx(); },
    onSave: () => save(false),
    onMode: (m) => { $("#mmLinkBtn").classList.toggle("on", m === "link"); $("#mmSt").textContent = m === "link" ? "逻辑连线：点起点节点，再点终点节点（Esc 取消）" : stText; },
    onPick: (p) => pick(p),
    onEdgeLabel: (p) => ask("连线上写什么", p.label, 60).then((v) => { if (v != null) p.set(v); }),
    onAsk: (p) => ask(p.title, p.value, 40).then((v) => { if (v != null) p.set(v); }),
    onFind: () => openFind(),
    onOpenPdf: (p) => openPdf(p.id, p.media),
    onCopied: (p) => { lastCopied = p.text; try { navigator.clipboard.writeText(p.text).catch(() => {}); } catch (e) {} },
    ...shared(),
    onFocus: () => { active = ed; },
  });
  let active = ed, ed2 = null;   // active：最后点过的那个画布（分屏时）
  // 两个画布（左边主的、分屏右边的）共用：图片、PDF、复制图片、引用卡片、生成讲解导图
  function shared() {
    return {
      mediaUrl: (mid, mp) => mediaUrl(mid, mp),
      pdfRender: (mid, page, cv, mp) => pdfRender(mid, page, cv, 472, mp),
      copyMedia: (from, to, items) => mm("copyMedia", from, to, items),
      refInfo: (id) => { const m = lib.maps.find((x) => x.id === id); return m ? { title: m.title } : (lib.loaded ? { gone: true } : {}); },
      onOpenRef: (p) => openRef(p.mapId, p.split),
      onLecture: (p) => lectureFromNode(p.media),
    };
  }
  // 新建的导图还叫「新导图」：给中心起了名，导图就跟着叫这个名
  function autoTitle() {
    const m = ed.map(); if (!cur || !m || cur.title !== "新导图") return;
    const r = ed.index().roots[0], n = r && m.nodes.find((x) => x.id === r);
    const t = n && String(n.text || "").replace(/[*_~`#>$=]/g, "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (t && t !== "中心主题") { cur.title = t; m.title = t; }
  }
  let stText = "";
  function status(t) { stText = t; $("#mmSt").textContent = t; }
  function paintBar() {
    const m = ed.map(); const has = !!(m && cur);
    $("#mmEmpty").hidden = has; $("#mmCanvas").hidden = !has;
    for (const id of ["mmUndo", "mmRedo", "mmStyleBtn", "mmOrganize", "mmLinkBtn", "mmFit", "mmTitle", "mmShow", "mmInsert", "mmExport", "mmFindBtn"]) $("#" + id).disabled = !has;
    if (!has) return;
    $("#mmUndo").disabled = !ed.canUndo(); $("#mmRedo").disabled = !ed.canRedo();
    $("#mmLayout").value = m.layout; $("#mmLine").value = m.line; $("#mmTheme").value = m.theme;
    if (document.activeElement !== $("#mmTitle")) $("#mmTitle").value = cur.title || "";
  }
  $("#mmUndo").onclick = () => ed.undo(); $("#mmRedo").onclick = () => ed.redo();
  $("#mmLayout").onchange = () => ed.set("layout", $("#mmLayout").value);
  $("#mmLine").onchange = () => ed.set("line", $("#mmLine").value);
  $("#mmTheme").onchange = () => ed.set("theme", $("#mmTheme").value);
  $("#mmOrganize").onclick = () => ed.organize();
  $("#mmFit").onclick = () => ed.fit();
  $("#mmLinkBtn").onclick = () => ed.link();
  $("#mmTitle").addEventListener("change", () => { if (!cur) return; cur.title = $("#mmTitle").value.trim() || "思维导图"; ed.map().title = cur.title; saveSoon(0); });

  // 焦点在顶上的按钮、下拉框上时，Ctrl+Z / Ctrl+Y / Ctrl+S 也管用（在输入框里打字时不管）
  document.addEventListener("keydown", (e) => {
    if (!$("#p-mindmap").classList.contains("on") || !cur || !(e.ctrlKey || e.metaKey)) return;
    const t = e.target; if (t.closest && t.closest(".mm-stage")) return;
    if (/^(INPUT|TEXTAREA)$/.test(t.tagName) || t.isContentEditable || (t.closest && t.closest("dialog"))) return;
    const k = e.key.toLowerCase();
    const E = active && active.map() ? active : ed;
    if (k === "z") { e.preventDefault(); e.shiftKey ? E.redo() : E.undo(); } else if (k === "y") { e.preventDefault(); E.redo(); } else if (k === "s") { e.preventDefault(); E === ed ? save(false) : save2(); }
  });

  // ---------- 存（改了 1 秒后自动存） ----------
  let saveT = null, saving = false, again = false;
  function saveSoon(ms = 1000) { clearTimeout(saveT); status("改了，马上自动存…"); saveT = setTimeout(() => save(true), ms); }
  async function save(quiet) {
    clearTimeout(saveT);
    if (!cur || !ed.map()) return;
    if (saving) { again = true; return; }
    saving = true;
    try {
      const m = ed.map(); m.id = cur.id; m.title = cur.title;
      await mm("save", m); ed.clean(); status("已存 · " + when(Date.now()));
      refreshLib();
      if (!quiet) toast("存好了", true);
    } catch (e) { status("没存上：" + msg(e)); if (!quiet) toast("没存上：" + msg(e)); }
    finally { saving = false; if (again) { again = false; save(true); } }
  }
  window.addEventListener("beforeunload", () => { if (cur && ed.dirty()) save(true); });

  // ---------- 导图库 ----------
  let lib = { maps: [], folders: { folders: [], placements: {} } }, open = new Set(JSON.parse(localStorage.getItem("lg-mm-open") || "[]"));
  async function refreshLib() {
    try { const [maps, folders] = await Promise.all([mm("list"), mm("folders")]); const ch = lib.maps.map((m) => m.id + m.title).join() !== maps.map((m) => m.id + m.title).join(); lib = { maps, folders, loaded: true }; if (ch) { ed.redraw(); if (ed2) ed2.redraw(); } } catch (e) { toast("导图库打不开：" + msg(e)); }
    paintLib();
  }
  function paintLib() {
    const q = $("#mmFind").value.trim(), F = lib.folders.folders || [], P = lib.folders.placements || {};
    const inFolder = (fid) => lib.maps.filter((m) => (P[m.id] || null) === fid && (!q || m.title.includes(q)));
    const mapRow = (m) => `<div class="mml-map${cur && cur.id === m.id ? " on" : ""}" data-id="${esc(m.id)}" draggable="true" role="treeitem" tabindex="0" aria-selected="${!!(cur && cur.id === m.id)}"><span class="mml-t">${esc(m.title)}</span><small>${when(m.updated)}</small><button class="mml-more" type="button" aria-label="更多" data-more="${esc(m.id)}">⋯</button></div>`;
    const folder = (f, d) => {
      const isOpen = open.has(f.id) || !!q;
      const kids = F.filter((x) => x.parentId === f.id), maps = inFolder(f.id);
      if (q && !maps.length && !kids.length) return "";
      return `<div class="mml-folder" data-fid="${esc(f.id)}" style="--d:${d}"><button class="mml-fh" type="button" aria-expanded="${isOpen}" data-toggle="${esc(f.id)}"><span class="mml-arrow">${isOpen ? "▾" : "▸"}</span><span class="mml-t">${esc(f.name)}</span><small>${maps.length}</small><span class="mml-more" role="button" tabindex="-1" aria-label="文件夹操作" data-fmore="${esc(f.id)}">⋯</span></button>${isOpen ? `<div class="mml-in">${kids.map((k) => folder(k, d + 1)).join("")}${maps.map(mapRow).join("")}</div>` : ""}</div>`;
    };
    const loose = inFolder(null);
    $("#mmList").innerHTML = F.filter((f) => !f.parentId).map((f) => folder(f, 0)).join("") +
      (loose.length || !F.length ? `<div class="mml-loose" data-fid="">${F.length ? '<div class="mml-cap">没归类的</div>' : ""}${loose.map(mapRow).join("")}</div>` : "") +
      (!lib.maps.length ? '<p class="muted small mml-none">还没有导图。点上面的「新建」，或者在上课时勾「跟着听写实时画」。</p>' : q && !$("#mmList").textContent.trim() ? '<p class="muted small mml-none">没找到</p>' : "");
    // 首页（没开导图的时候）：最近的几张
    $("#mmRecent").innerHTML = lib.maps.slice(0, 8).map((m) => `<button class="mmh-card" type="button" data-id="${esc(m.id)}"><b>${esc(m.title)}</b><small>${m.nodeCount} 个节点 · ${when(m.updated)}</small><span>${m.preview.slice(1, 4).map(esc).join(" · ")}</span></button>`).join("") || '<p class="muted small">还没有导图</p>';
  }
  $("#mmFind").oninput = paintLib;
  async function openMap(id) {
    if (cur && cur.id === id) return;
    if (split.id === id) await closeSplit();
    if (live.on) return toast("正在跟着听写画：先关掉「跟着听写实时画」再打开别的导图");
    if (cur && ed.dirty()) await save(true);
    try {
      const m = await mm("get", id);
      cur = { id: m.id, title: m.title || "思维导图" };
      $("#mmCanvas").hidden = false; $("#mmEmpty").hidden = true;
      ed.load(m); status("已存 · " + when(m.updated || Date.now())); if (!$("#mmAi").hidden) { loadLog(); paintCtx(); }
      paintLib(); paintBar(); $("#mmCanvas").focus();
      try { localStorage.setItem("lg-mm-last", id); } catch (e) {}
    } catch (e) { toast("打不开：" + msg(e)); }
  }
  async function newMap(folderId, title, opt = {}) {
    if (cur && ed.dirty()) await save(true);
    const m = { title: title || "新导图", nodes: [], edges: [], pos: {}, size: {}, theme: "xiaozhi", layout: "mind", line: "curve", from: "捞小智" };
    const r = await mm("save", m);
    if (folderId) await mm("place", r.id, folderId);
    await refreshLib(); await openMap(r.id);
    if (opt.edit !== false) setTimeout(() => ed.edit(ed.index().roots[0]), 60);   // 新建好直接给中心起名
    return r.id;
  }
  $("#mmNew").onclick = () => newMap(null).catch((e) => toast(msg(e)));
  $("#mmNew2").onclick = () => newMap(null).catch((e) => toast(msg(e)));
  $("#mmNewFolder").onclick = async () => { const n = await ask("新文件夹叫什么", "", 80); if (n) try { const f = await mm("addFolder", n, null); open.add(f.id); await refreshLib(); } catch (e) { toast(msg(e)); } };
  $("#mmRecent").addEventListener("click", (e) => { const b = e.target.closest("[data-id]"); if (b) openMap(b.dataset.id); });
  $("#mmList").addEventListener("click", async (e) => {
    const more = e.target.closest("[data-more]"), fmore = e.target.closest("[data-fmore]"), tog = e.target.closest("[data-toggle]"), row = e.target.closest(".mml-map");
    if (more) { e.stopPropagation(); return mapMenu(more.dataset.more, more); }
    if (fmore) { e.stopPropagation(); return folderMenu(fmore.dataset.fmore, fmore); }
    if (tog) { const id = tog.dataset.toggle; open.has(id) ? open.delete(id) : open.add(id); try { localStorage.setItem("lg-mm-open", JSON.stringify([...open])); } catch (err) {} return paintLib(); }
    if (row) openMap(row.dataset.id);
  });
  $("#mmList").addEventListener("keydown", (e) => { const row = e.target.closest(".mml-map"); if (row && e.key === "Enter") openMap(row.dataset.id); });
  // 拖导图到文件夹上 = 移进去
  $("#mmList").addEventListener("dragstart", (e) => { const row = e.target.closest(".mml-map"); if (row) e.dataTransfer.setData("text/lg-map", row.dataset.id); });
  $("#mmList").addEventListener("dragover", (e) => { if (e.target.closest("[data-fid]")) e.preventDefault(); });
  $("#mmList").addEventListener("drop", async (e) => { const f = e.target.closest("[data-fid]"), id = e.dataTransfer.getData("text/lg-map"); if (!f || !id) return; e.preventDefault(); try { await mm("place", id, f.dataset.fid || null); await refreshLib(); } catch (err) { toast(msg(err)); } });

  // 小菜单
  const pop = $("#mmPop");
  function popup(anchor, items, onPick) {
    const r = anchor.getBoundingClientRect(), pr = $("#p-mindmap").getBoundingClientRect();
    pop.innerHTML = items.map((it) => it === "-" ? "<hr>" : `<button type="button" data-a="${it[0]}" class="${it[2] || ""}">${esc(it[1])}</button>`).join("");
    pop.hidden = false; pop.style.left = Math.min(r.left - pr.left, pr.width - 220) + "px"; pop.style.top = (r.bottom - pr.top + 4) + "px";
    pop.onclick = (e) => { const b = e.target.closest("button[data-a]"); if (!b) return; pop.hidden = true; onPick(b.dataset.a); };
    const f = pop.querySelector("button"); if (f) f.focus();
  }
  document.addEventListener("pointerdown", (e) => { if (!pop.hidden && !e.target.closest("#mmPop")) pop.hidden = true; if (!pk.hidden && !e.target.closest("#mmPick")) pk.hidden = true; });
  // ---------- 顶栏：窗口窄了，放不下的收进「⋯」；样式（布局、连线、配色）收在一个小面板里；导图库能收起来 ----------
  const bar = $("#p-mindmap .mmp-bar"), more = $("#mmMore");
  const ovItems = () => [...bar.querySelectorAll("[data-ov]")].sort((a, b) => +a.dataset.ov - +b.dataset.ov);
  function fitBar() {
    for (const el of ovItems()) el.classList.remove("mmp-ov");
    more.hidden = true;
    if (bar.scrollWidth <= bar.clientWidth + 1) return;
    more.hidden = false;
    for (const el of ovItems()) { if (bar.scrollWidth <= bar.clientWidth + 1) break; el.classList.add("mmp-ov"); }
  }
  new ResizeObserver(() => fitBar()).observe(bar);
  more.onclick = () => {
    const hid = ovItems().filter((el) => el.classList.contains("mmp-ov") && !el.classList.contains("mmp-div") && !el.hidden);
    popup(more, hid.map((el) => [el.id || el.querySelector("input").id, (el.dataset.ovt || el.textContent.replace(/\s*▾$/, "").trim()) + (el.querySelector && el.querySelector("input") ? (el.querySelector("input").checked ? "（开着）" : "") : ""), el.disabled ? "off" : ""]), (id) => {
      const el = $("#" + id); if (!el || el.disabled) return;
      if (id === "mmStyleBtn") return styleOpen(more);
      if (id === "mmInsert" || id === "mmExport") return setTimeout(() => el.onclick({ currentTarget: more }), 0);
      el.click();
    });
  };
  function styleOpen(anchor) {
    const sp = $("#mmStylePop"), r = anchor.getBoundingClientRect(), pr = $("#p-mindmap").getBoundingClientRect();
    sp.hidden = false; sp.style.left = Math.min(r.left - pr.left, pr.width - 230) + "px"; sp.style.top = (r.bottom - pr.top + 4) + "px";
    $("#mmStyleBtn").setAttribute("aria-expanded", "true"); $("#mmLayout").focus();
  }
  $("#mmStyleBtn").onclick = (e) => { if (!$("#mmStylePop").hidden) { $("#mmStylePop").hidden = true; return; } styleOpen(e.currentTarget); };
  document.addEventListener("pointerdown", (e) => { if (!$("#mmStylePop").hidden && !e.target.closest("#mmStylePop, #mmStyleBtn")) { $("#mmStylePop").hidden = true; $("#mmStyleBtn").setAttribute("aria-expanded", "false"); } });
  $("#mmStylePop").addEventListener("keydown", (e) => { if (e.key === "Escape") { $("#mmStylePop").hidden = true; $("#mmStyleBtn").focus(); } });
  function libShown(on, keep) {
    $("#p-mindmap .mmp").classList.toggle("lib-hidden", !on); $("#mmLibShow").hidden = on;
    if (keep) try { localStorage.setItem("lg-mm-lib", on ? "1" : "0"); } catch (e) {}
    requestAnimationFrame(fitBar);
  }
  $("#mmLibHide").onclick = () => libShown(false, true); $("#mmLibShow").onclick = () => libShown(true, true);
  try { if (localStorage.getItem("lg-mm-lib") === "0") libShown(false); } catch (e) {}

  function mapMenu(id, anchor) {
    const F = lib.folders.folders || [];
    popup(anchor, [["rename", "改名"], ["move", "移到文件夹…"], ["dup", "复制一份"], "-", ["del", "删掉（进回收站）", "danger"]], async (a) => {
      const m = lib.maps.find((x) => x.id === id) || {};
      try {
        if (a === "rename") { const t = await ask("导图改名", m.title, 80); if (!t) return; const full = await mm("get", id); full.title = t; await mm("save", full); if (cur && cur.id === id) { cur.title = t; ed.map().title = t; paintBar(); } }
        if (a === "move") { const opts2 = [["", "没归类的"]].concat(F.map((f) => [f.id, f.name])); const v = await choose("移到哪个文件夹", opts2); if (v == null) return; await mm("place", id, v || null); }
        if (a === "dup") await mm("duplicate", id);
        if (a === "del") { if (cur && cur.id === id) { cur = null; ed.load({ nodes: [] }, { fit: false }); paintBar(); } await mm("remove", id); toast("放进回收站了，在左下角「回收站」里能找回来", true); }
        await refreshLib();
      } catch (e) { toast(msg(e)); }
    });
  }
  function folderMenu(fid, anchor) {
    popup(anchor, [["new", "在这里新建导图"], ["sub", "新建子文件夹"], ["rename", "改名"], "-", ["del", "删掉文件夹（导图不删，回到没归类的）", "danger"]], async (a) => {
      const f = (lib.folders.folders || []).find((x) => x.id === fid) || {};
      try {
        if (a === "new") { open.add(fid); return void (await newMap(fid)); }
        if (a === "sub") { const n = await ask("子文件夹叫什么", "", 80); if (n) { await mm("addFolder", n, fid); open.add(fid); } }
        if (a === "rename") { const n = await ask("文件夹改名", f.name, 80); if (n) await mm("renameFolder", fid, n); }
        if (a === "del") await mm("removeFolder", fid);
        await refreshLib();
      } catch (e) { toast(msg(e)); }
    });
  }
  // 回收站
  $("#mmTrash").onclick = async () => {
    const d = $("#mmTrashDlg");
    const paint = async () => {
      const items = await mm("trashList");
      $("#mmTrashList").innerHTML = items.length ? items.map((it) => `<div class="mmt-row" data-key="${esc(it.key)}"><span><b>${esc(it.title)}</b><small>${when(it.deleted)} 删的</small></span><button class="btn small" data-r="restore">找回来</button><button class="btn small ghost danger" data-r="purge">彻底删掉</button></div>`).join("") : '<p class="muted small">回收站是空的</p>';
    };
    await paint(); d.showModal();
    $("#mmTrashList").onclick = async (e) => {
      const b = e.target.closest("[data-r]"); if (!b) return;
      const key = b.closest(".mmt-row").dataset.key;
      try {
        if (b.dataset.r === "restore") { await mm("restore", key); toast("找回来了", true); }
        else { if (b.dataset.sure !== "1") { b.dataset.sure = "1"; b.textContent = "再点一下彻底删掉"; return; } await mm("purge", key); }
        await paint(); refreshLib();
      } catch (err) { toast(msg(err)); }
    };
  };

  // ---------- 小窗：输入、选择、颜色、标记、备注 ----------
  function ask(title, value, max) {
    return new Promise((resolve) => {
      const d = $("#mmAsk"); $("#mmAskT").textContent = title; const inp = $("#mmAskIn"); inp.value = value || ""; inp.maxLength = max || 200;
      $("#mmAskSel").hidden = true; inp.hidden = false;
      d.onclose = () => resolve(d.returnValue === "ok" ? inp.value.trim() : null);
      d.returnValue = ""; d.showModal(); inp.select();
    });
  }
  function choose(title, items) {
    return new Promise((resolve) => {
      const d = $("#mmAsk"); $("#mmAskT").textContent = title; const s = $("#mmAskSel");
      s.innerHTML = items.map(([v, t]) => `<option value="${esc(v)}">${esc(t)}</option>`).join(""); s.hidden = false; $("#mmAskIn").hidden = true;
      d.onclose = () => resolve(d.returnValue === "ok" ? s.value : null);
      d.returnValue = ""; d.showModal(); s.focus();
    });
  }
  const pk = $("#mmPick");
  function pick(p, E = ed) {
    const r = E.host.getBoundingClientRect(), pr = $("#p-mindmap").getBoundingClientRect();
    if (p.kind === "note") {
      const n = E.index().byId.get(p.ids[0]);
      return ask("备注（只在节点上显示一个小记号，鼠标放上去能看）", n && n.note, 2000).then((v) => { if (v != null) E.update(p.ids, (x) => { if (v) x.note = v; else delete x.note; }); });
    }
    const th = L.THEMES[E.map().theme];
    pk.innerHTML = p.kind === "color"
      ? `<b>颜色</b><div class="mmk-row">${["", ...th.colors, "#111111", "#868e96"].map((c) => `<button type="button" class="mmk-c" data-c="${c}" style="--c:${c || "transparent"}" aria-label="${c || "跟着分支"}">${c ? "" : "↺"}</button>`).join("")}</div>`
      : `<b>标记</b><div class="mmk-row">${Object.entries(L.MARKS).map(([k, v]) => `<button type="button" class="mmk-m" data-m="${k}" title="${L.MARK_NAMES[k]}">${v}</button>`).join("")}<button type="button" class="mmk-m" data-m="" title="清掉标记">↺</button></div>`;
    pk.hidden = false; pk.style.left = (r.left - pr.left + r.width / 2 - 140) + "px"; pk.style.top = (r.top - pr.top + 60) + "px";
    pk.onclick = (e) => {
      const c = e.target.closest("[data-c]"), m = e.target.closest("[data-m]");
      if (c) { E.update(p.ids, (n) => { if (c.dataset.c) n.color = c.dataset.c; else delete n.color; }); pk.hidden = true; }
      if (m) { E.update(p.ids, (n) => { const k = m.dataset.m; if (!k) { delete n.marks; return; } const s = new Set(n.marks || []); s.has(k) ? s.delete(k) : s.add(k); n.marks = [...s]; }); }
    };
  }

  // ---------- 图片、PDF ----------
  const urls = new Map();   // "导图id|文件id" → blob 地址
  // 图片、PDF 都按「哪张导图」找（分屏时右边那张也用这些）
  const mapId = (mp) => (mp && mp.id) || (cur && cur.id);
  const mediaRec = (mid, mp = ed.map()) => ((mp && mp.media) || []).find((m) => m.id === mid);
  async function mediaBlob(mid, mp = ed.map()) {
    const m = mediaRec(mid, mp); if (!m || !mapId(mp)) return null;
    const r = await mm("media", mapId(mp), m.name);
    const bin = atob(r.b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: m.mime || (/\.pdf$/i.test(m.name) ? "application/pdf" : "image/" + m.name.split(".").pop().replace("jpg", "jpeg")) });
  }
  function mediaUrl(mid, mp = ed.map()) {
    const k = mapId(mp) + "|" + mid;
    if (!urls.has(k)) urls.set(k, mediaBlob(mid, mp).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => { urls.delete(k); return null; }));
    return urls.get(k);
  }
  // PDF.js：用到 PDF 才加载；字体、CMap 从捞小智自带的文件里读（走 showMm，不联网）
  let pdfLibP = null;
  class LgPdfData { constructor(o) { Object.assign(this, o); } }
  LgPdfData.prototype.fetch = async function ({ kind, filename }) { return new Uint8Array(await mm("pdfAsset", kind, filename)); };   // 不走网络，走 showMm
  function pdfLib() {
    if (!pdfLibP) pdfLibP = (async () => {
      await new Promise((ok) => { const sc = document.createElement("script"); sc.src = "vendor/pdfjs/pdf-polyfill.js"; sc.onload = sc.onerror = ok; document.head.appendChild(sc); });
      const lib = await import(new URL("vendor/pdfjs/build/pdf.mjs", document.baseURI).href);
      lib.GlobalWorkerOptions.workerSrc = new URL("vendor/pdfjs/build/pdf.worker.lg.mjs", document.baseURI).href;
      return lib;
    })().catch((e) => { pdfLibP = null; throw e; });
    return pdfLibP;
  }
  const docs = new Map();
  const pdfOpen = async (u8) => (await pdfLib()).getDocument({ data: u8, BinaryDataFactory: LgPdfData, useWorkerFetch: false, cMapUrl: "lg/", cMapPacked: true, standardFontDataUrl: "lg/", wasmUrl: "lg/", isEvalSupported: false, enableXfa: false }).promise;
  function pdfDoc(mid, mp = ed.map()) {
    const k = mapId(mp) + "|" + mid;
    if (!docs.has(k)) docs.set(k, (async () => {
      const blob = await mediaBlob(mid, mp); if (!blob) throw new Error("PDF 文件找不到了");
      return pdfOpen(new Uint8Array(await blob.arrayBuffer()));
    })().catch((e) => { docs.delete(k); throw e; }));
    return docs.get(k);
  }
  async function pdfRender(mid, page, cv, width, mp) {
    const doc = await pdfDoc(mid, mp), n = Math.max(1, Math.min(doc.numPages, page | 0 || 1));
    const pg = await doc.getPage(n), v1 = pg.getViewport({ scale: 1 }), k = width / v1.width, dpr = Math.min(2, window.devicePixelRatio || 1);
    const vp = pg.getViewport({ scale: k * dpr });
    cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height); cv.style.width = Math.floor(vp.width / dpr) + "px";
    if (cv._task) try { cv._task.cancel(); } catch (e) {}
    cv._task = pg.render({ canvasContext: cv.getContext("2d"), canvas: cv, viewport: vp });
    try { await cv._task.promise; } catch (e) { if (!/cancel/i.test(String(e && e.name) + e)) throw e; }
    return { pages: doc.numPages, page: n };
  }
  // 插进来：选文件、粘贴截图、拖进画布
  async function addFiles(files, at) {
    if (!cur) return;
    let n = 0;
    for (const f of [...files].slice(0, 20)) {
      const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
      if (!isPdf && !/^image\/(png|jpeg|gif|webp)$/.test(f.type)) { toast(`${f.name || "这个文件"}：只能放图片（png、jpg、gif、webp）或 PDF`); continue; }
      try {
        const name = f.name || "截图-" + Date.now() + "." + (f.type.split("/")[1] || "png").replace("jpeg", "jpg");
        const r = await mm("addMedia", cur.id, name, new Uint8Array(await f.arrayBuffer()));
        const rec = { id: r.id, name: r.name, mime: r.mime, bytes: r.bytes, sourceMap: cur.id };
        if (!isPdf) { try { const bm = await createImageBitmap(f); rec.width = bm.width; rec.height = bm.height; bm.close(); } catch (e) {} }
        ed.addMediaNode(rec, isPdf ? "pdf" : "image", at ? { x: at.x + n * 30, y: at.y + n * 30 } : null); n++;
      } catch (e) { toast(`${f.name}：${msg(e)}`); }
    }
    if (n) { save(true); $("#mmCanvas").focus(); }
  }
  $("#mmFile").onchange = () => { const fs = $("#mmFile").files; if (fs && fs.length) addFiles(fs); $("#mmFile").value = ""; };
  $("#mmInsert").onclick = (e) => popup(e.currentTarget, [["img", "图片或 PDF…"], ["ref", "别的导图（引用卡片）…"], ["media", "这张导图用到的文件"], "-", ["lecture", "PDF 生成讲解导图…（后台做）"], ["group", "把选中的框成一组（Ctrl+G）"]], (a) => {
    if (a === "ref") insertRef().catch((err) => toast(msg(err)));
    if (a === "lecture") $("#mmLectFile").click();
    if (a === "img") $("#mmFile").click();
    if (a === "media") mediaPanel();
    if (a === "group") { if (!ed.selected().length) return toast("先选几个节点（Shift 拖一个框，或者 Ctrl 点）"); ed.group(); }
  });
  const cv0 = $("#mmCanvas");
  cv0.addEventListener("dragover", (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes("Files")) { e.preventDefault(); cv0.classList.add("drop"); } });
  cv0.addEventListener("dragleave", () => cv0.classList.remove("drop"));
  cv0.addEventListener("drop", (e) => {
    cv0.classList.remove("drop");
    if (!e.dataTransfer || !e.dataTransfer.files.length) return; e.preventDefault();
    const r = cv0.getBoundingClientRect(), v = ed.view();
    addFiles(e.dataTransfer.files, { x: (e.clientX - r.left - v.x) / v.k - 130, y: (e.clientY - r.top - v.y) / v.k - 90 });
  });
  // 粘贴：截图 → 图片节点；刚在导图里复制的 → 原样贴（连图片）；别的文字 → 按行长成下一级（缩进、「-」分层）
  let lastCopied = null;
  cv0.addEventListener("paste", async (e) => {
    if (!cur || e.target.tagName === "TEXTAREA" || e.target.isContentEditable) return;
    const cd = e.clipboardData; if (!cd) return;
    const files = [...cd.files].filter((f) => /^image\//.test(f.type) || f.type === "application/pdf");
    if (files.length) { e.preventDefault(); return addFiles(files); }
    const text = cd.getData("text/plain");
    e.preventDefault();
    if (lastCopied != null && (text === lastCopied || !text)) { await ed.paste(); return; }
    const tree = textTree(text); if (tree.length) ed.addTree(tree);
  });
  function textTree(text) {
    const root = { children: [] }, stack = [{ d: -1, n: root }];
    for (const raw of String(text || "").replace(/\r/g, "").split("\n").slice(0, 300)) {
      if (!raw.trim()) continue;
      const m = raw.match(/^(\s*)(?:[-*+•]|\d+[.、)]|#{1,6})?\s*(.*)$/), d = m[1].replace(/\t/g, "  ").length + (/^\s*#{1,6}/.test(raw) ? 0 : 0), t = m[2].trim();
      if (!t) continue;
      const node = { text: t, children: [] };
      while (stack.length > 1 && stack[stack.length - 1].d >= d) stack.pop();
      stack[stack.length - 1].n.children.push(node); stack.push({ d, n: node });
    }
    return root.children;
  }
  // 用到的文件：看在哪、删掉没人用的
  async function mediaPanel() {
    const d = $("#mmMediaDlg");
    const paint = () => {
      const m = ed.map(), list = m.media || [];
      $("#mmMediaList").innerHTML = list.map((f) => {
        const used = m.nodes.filter((n) => n.image === f.id || n.pdf === f.id);
        return `<div class="mmp-media"><span class="mmp-mi">${/pdf/.test(f.mime || f.name) ? "PDF" : "图"}</span><span class="mmp-mn">${esc(f.name)}<small class="muted">${used.length ? `用在 ${used.length} 处` : "没有节点在用"}${f.bytes ? " · " + Math.max(1, Math.round(f.bytes / 1024)) + " KB" : ""}</small></span>${used.length ? `<button class="btn small ghost" type="button" data-go="${esc(used[0].id)}">看在哪</button>` : `<button class="btn small ghost" type="button" data-put="${esc(f.id)}">放到画布上</button><button class="btn small ghost danger" type="button" data-del="${esc(f.id)}">删掉</button>`}</div>`;
      }).join("") || '<p class="muted small">这张导图还没有图片、PDF。可以点「插入 → 图片或 PDF」，或者把文件拖进画布、Ctrl+V 粘贴截图。</p>';
    };
    paint();
    $("#mmMediaList").onclick = async (e) => {
      const go = e.target.closest("[data-go]"), put = e.target.closest("[data-put]"), del = e.target.closest("[data-del]");
      if (go) { d.close(); ed.select([go.dataset.go]); }
      if (put) { const f = mediaRec(put.dataset.put); d.close(); ed.addMediaNode(f, /pdf/.test(f.mime || f.name) ? "pdf" : "image"); }
      if (del) { const f = mediaRec(del.dataset.del); try { await mm("removeMedia", cur.id, f.name); const m = ed.map(); m.media = m.media.filter((x) => x.id !== f.id); save(true); paint(); } catch (err) { toast(msg(err)); } }
    };
    d.showModal();
  }
  // 看 PDF：大一点、能翻页；「节点停在这页」把节点上显示的那页也换过去
  const pdfv = { id: null, media: null, page: 1, pages: 0 };
  async function openPdf(id, media, E = ed) {
    Object.assign(pdfv, { id, media, E, page: (((E.map().pdfViews || {})[id]) || {}).page || 1 });
    $("#mmPdfName").textContent = (mediaRec(media, E.map()) || {}).name || "PDF";
    $("#mmPdfDlg").showModal(); await pdfPage(0);
  }
  async function pdfPage(dlt) {
    const np = pdfv.page + dlt; if (np < 1 || (pdfv.pages && np > pdfv.pages)) return;
    pdfv.page = np;
    try { const r = await pdfRender(pdfv.media, np, $("#mmPdfCv"), Math.min(1100, $("#mmPdfDlg").clientWidth - 40), pdfv.E.map()); pdfv.pages = r.pages; $("#mmPdfPg").textContent = `${r.page} / ${r.pages}`; } catch (e) { toast("PDF 打不开：" + msg(e)); }
  }
  $("#mmPdfPrev").onclick = () => pdfPage(-1); $("#mmPdfNext").onclick = () => pdfPage(1);
  $("#mmPdfX").onclick = () => $("#mmPdfDlg").close();
  $("#mmPdfDlg").addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "PageUp") pdfPage(-1); if (e.key === "ArrowRight" || e.key === "PageDown") pdfPage(1); });
  $("#mmPdfKeep").onclick = () => { const E = pdfv.E || ed, m = E.map(); m.pdfViews = m.pdfViews || {}; m.pdfViews[pdfv.id] = { ...(m.pdfViews[pdfv.id] || {}), page: pdfv.page }; E.draw(); if (E === ed) saveSoon(0); else save2(); $("#mmPdfDlg").close(); };

  // ---------- 查找 ----------
  const fnd = { list: [], i: -1 };
  function openFind() { if (!cur) return; $("#mmNFind").hidden = false; const i = $("#mmFindIn"); i.focus(); i.select(); if (i.value) runFind(); }
  function runFind() { fnd.list = ed.find($("#mmFindIn").value); fnd.i = -1; $("#mmFindN").textContent = $("#mmFindIn").value.trim() ? (fnd.list.length ? `${fnd.list.length} 处` : "没找到") : ""; }
  function stepFind(dir) { if (!fnd.list.length) return; fnd.i = (fnd.i + dir + fnd.list.length) % fnd.list.length; ed.select([fnd.list[fnd.i]]); $("#mmFindN").textContent = `${fnd.i + 1} / ${fnd.list.length}`; }
  function closeFind() { $("#mmNFind").hidden = true; ed.find(""); $("#mmCanvas").focus(); }
  $("#mmFindBtn").onclick = openFind;
  $("#mmFindIn").oninput = runFind;
  $("#mmFindIn").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); stepFind(e.shiftKey ? -1 : 1); } if (e.key === "Escape") { e.preventDefault(); closeFind(); } };
  $("#mmFindNext").onclick = () => stepFind(1); $("#mmFindPrev").onclick = () => stepFind(-1); $("#mmFindX").onclick = closeFind;

  // ---------- 导出 ----------
  $("#mmExport").onclick = (e) => popup(e.currentTarget, [["png", "图片（PNG）"], ["pdf", "PDF"], ["md", "Markdown 大纲"]], (a) => exportAs(a));
  async function exportAs(kind) {
    if (!cur) return;
    try {
      status("正在导出…");
      let bytes, w, h;
      if (kind === "md") bytes = new TextEncoder().encode(`# ${cur.title}\n\n` + ed.outline() + "\n");
      else {
        await Promise.all([...document.querySelectorAll("#mmCanvas img.mm-img")].map((im) => (im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; setTimeout(r, 3000); }))));
        const r = ed.exportCanvas(kind === "pdf" ? 2 : 2); w = r.w; h = r.h;
        const blob = await new Promise((ok) => r.canvas.toBlob(ok, "image/png"));
        bytes = new Uint8Array(await blob.arrayBuffer());
      }
      const out = await mm("export", cur.title, kind, bytes, w, h);
      status("已存 · " + when(Date.now()));
      toast("导出好了：文档 / 捞小智导图 / " + String(out.file).split(/[\\/]/).pop(), true);
      return out;
    } catch (err) { status(""); toast("导出没成功：" + msg(err)); }
  }

  // ---------- 问捞小智（第 3 期）：问答、生成、展开、总结、检查结构、检查公式、多张汇总 ----------
  const AI = { busy: false, log: [] };
  const aiCall = (op, b) => call("showMmAi", op, { ...b, bg: getBg() });
  function getBg() { try { return JSON.parse(localStorage.getItem("lg-mm-bg") || "{}") || {}; } catch (e) { return {}; } }
  function paintBg() { const b = getBg(), t = [b.stage, b.subject].filter(Boolean).join(" · "); $("#mmAiBg").textContent = "学习背景：" + (t || (b.goal ? "已设置" : "没设置")); }
  const logKey = () => "lg-mm-ai-" + (cur && cur.id);
  function loadLog() { try { AI.log = cur ? JSON.parse(localStorage.getItem(logKey()) || "[]") : []; } catch (e) { AI.log = []; } paintLog(); }
  function keepLog() { if (!cur) return; AI.log = AI.log.slice(-60); try { localStorage.setItem(logKey(), JSON.stringify(AI.log)); } catch (e) {} }
  const nodeOf = (id) => ed.map() && ed.map().nodes.find((n) => n.id === id);
  const short = (t, n = 16) => { t = String(t || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n) + "…" : t || "（空）"; };
  function paintCtx() {
    if ($("#mmAi").hidden) return;
    const ids = ed.selected().filter((x) => nodeOf(x));
    $("#mmAiCtx").textContent = !cur ? "" : ids.length ? `问的是：选中的「${ids.slice(0, 3).map((x) => short(nodeOf(x).text, 12)).join("」「")}」${ids.length > 3 ? ` 等 ${ids.length} 个` : ""}（连它的上下级）` : "问的是：整张导图（点一个节点就只问它）";
  }
  function bubble(m, i) {
    if (m.role === "user") return `<div class="mai-u">${esc(m.content)}</div>`;
    const a = m.act || {}, btn = (k, t, x = "") => `<button class="btn small ghost" type="button" data-act="${k}" data-i="${i}" ${x}>${t}</button>`;
    let extra = "";
    if (a.kind === "review" && a.plan) extra = `<div class="mai-acts">${btn("plan", "按方案重排")}</div>`;
    if (a.kind === "math") extra = (a.items || []).map((it, j) => { const n = nodeOf(it.id); return `<div class="mai-fix"><div class="mai-fixh">「${esc(short(n ? n.text : "（这个节点已经删了）", 24))}」</div><div>${esc(it.problem)}</div>${it.fix ? `<div class="mai-fixto">改成：${L.md(it.fix)}</div>` : ""}<div class="mai-acts">${n ? btn("go", "看在哪", `data-j="${j}"`) : ""}${n && it.fix && !it.done ? btn("fix", "改成这样", `data-j="${j}"`) : it.done ? '<span class="small muted">已改</span>' : ""}</div></div>`; }).join("");
    if (!a.kind || a.kind === "ask" || a.kind === "summary") extra = `<div class="mai-acts">${btn("tree", "加到导图")}${btn("note", "放进备注")}</div>`;
    return `<div class="mai-a${m.err ? " err" : ""}">${m.content ? L.md(m.content) : ""}${m.note ? `<div class="small muted">${esc(m.note)}</div>` : ""}${m.err ? "" : extra}</div>`;
  }
  function paintLog() {
    const el = $("#mmAiLog");
    el.innerHTML = AI.log.map(bubble).join("") + (AI.busy ? `<div class="mai-a mai-wait">捞小智在想… <span class="small muted">${esc(AI.busy)}</span></div>` : "") || '<p class="muted small mai-none">可以问这张导图里的任何问题；也可以用上面的按钮：把一段文字整理成导图、给节点长出下一级、检查结构和公式。</p>';
    el.scrollTop = el.scrollHeight;
    $("#mmAiSend").disabled = !!AI.busy; for (const b of document.querySelectorAll("[data-ai]")) b.disabled = !!AI.busy || (!cur && !/^(multi|generate)$/.test(b.dataset.ai));
  }
  function say(m) { sayTo(AI.busy && AI.mid ? AI.mid : cur && cur.id, m); }
  // 对话记到哪张导图：问的时候换了别的导图，回答记回原来那张
  function sayTo(mid, m) {
    if (!mid || (cur && cur.id === mid)) { AI.log.push(m); keepLog(); paintLog(); return; }
    try { const k = "lg-mm-ai-" + mid, l = JSON.parse(localStorage.getItem(k) || "[]"); l.push(m); localStorage.setItem(k, JSON.stringify(l.slice(-60))); } catch (e) {}
  }
  // 结果写回发问的那张导图（换了导图也不会写错地方）
  const into = (mid, fn) => (cur && cur.id === mid ? Promise.resolve(fn(ed)) : writeMap(mid, fn));
  async function run(label, fn) {
    if (AI.busy) return;
    AI.busy = label; AI.mid = cur && cur.id; paintLog();
    try { await fn(); } catch (e) { say({ role: "assistant", content: "没做成：" + msg(e), err: true }); }
    finally { AI.busy = false; paintLog(); }
  }
  function openAi(v) {
    const on = v == null ? $("#mmAi").hidden : v;
    $("#mmAi").hidden = !on; $("#mmAiBtn").setAttribute("aria-expanded", String(on)); $("#mmAiBtn").classList.toggle("on", on);
    $("#p-mindmap").classList.toggle("ai-open", on); if (cur) setTimeout(() => { const ids = ed.selected(); if (ids.length) ed.select(ids); else ed.draw(); }, 0);   // 画布让出地方，选中的别被挡住
    if (on) { paintBg(); loadLog(); paintCtx(); $("#mmAiIn").focus(); }
  }
  $("#mmAiBtn").onclick = () => openAi(); $("#mmAiX").onclick = () => openAi(false);
  document.addEventListener("keydown", (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "j" && $("#p-mindmap").classList.contains("on") && cur) { e.preventDefault(); openAi(); } });
  $("#mmAiClear").onclick = () => { AI.log = []; keepLog(); paintLog(); };
  $("#mmAiBg").onclick = () => {
    const d = $("#mmBgDlg"), b = getBg(); $("#mmBgStage").value = b.stage || ""; $("#mmBgSubject").value = b.subject || ""; $("#mmBgGoal").value = b.goal || "";
    d.onclose = () => { if (d.returnValue !== "ok") return; try { localStorage.setItem("lg-mm-bg", JSON.stringify({ stage: $("#mmBgStage").value, subject: $("#mmBgSubject").value.trim(), goal: $("#mmBgGoal").value.trim() })); } catch (e) {} paintBg(); };
    d.returnValue = ""; d.showModal();
  };
  // 连着问
  $("#mmAiIn").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#mmAiForm").requestSubmit(); } });
  $("#mmAiForm").onsubmit = (e) => {
    e.preventDefault(); const q = $("#mmAiIn").value.trim(); if (!q || !cur || AI.busy) return;
    const history = AI.log.filter((m) => !m.err && m.content && (m.role === "user" || !m.act || m.act.kind === "ask")).map((m) => ({ role: m.role, content: m.content }));
    $("#mmAiIn").value = ""; say({ role: "user", content: q });
    const ids = ed.selected();
    run("在看导图", async () => { const r = await aiCall("ask", { map: ed.map(), ids, question: q, history }); say({ role: "assistant", content: r.text, act: { kind: "ask", ids } }); });
  };
  async function tool(k) {
    const sel = ed.selected();
    if (k === "generate") {
      const d = $("#mmGenDlg"); $("#mmGenHere").disabled = !cur || sel.length !== 1; if ($("#mmGenHere").disabled) d.querySelector('[value="new"]').checked = true;
      d.returnValue = ""; d.showModal(); $("#mmGenIn").focus();
      await new Promise((ok) => { d.onclose = ok; });
      const text = $("#mmGenIn").value.trim(); if (d.returnValue !== "ok" || !text) return;
      const here = d.querySelector('[name="mmGenTo"]:checked').value === "here" && sel.length === 1 ? sel[0] : null;
      say({ role: "user", content: "把这段文字整理成导图：" + short(text, 60) });
      if (here && cur) return run("在整理", async () => {
        const r = await aiCall("generate", { text, title: short(nodeOf(here).text, 30) });
        await into(AI.mid, (E) => E.addTree(r.children, here, { layout: here }));
        say({ role: "assistant", content: `在选中的节点下面长了 ${r.count} 个节点（Ctrl+Z 能撤销）`, act: { kind: "done" } });
      });
      // 新建一张：放到后台做，不占着这里
      const mid = cur && cur.id;
      say({ role: "assistant", content: "在后台整理，好了自动打开（顶栏 ⏳ 能看进度）", act: { kind: "done" } });
      return bgMap("新导图", () => aiCall("generate", { text }), "文字生成导图：" + short(text, 20)).then((r) => { $("#mmGenIn").value = ""; sayTo(cur && cur.id === r.mapId ? r.mapId : mid, { role: "assistant", content: `新建了导图「${r.title}」，${r.count} 个节点`, act: { kind: "done" } }); }).catch(() => {});
    }
    if (!cur) return;
    if (k === "expand") {
      if (sel.length !== 1) return toast("先点一个要展开的节点");
      say({ role: "user", content: `展开「${short(nodeOf(sel[0]).text)}」` });
      return run("在想下一级", async () => { const r = await aiCall("expand", { map: ed.map(), ids: sel }); await into(AI.mid, (E) => E.addTree(r.children, r.id, { layout: r.id })); say({ role: "assistant", content: `长出了 ${r.children.length} 个：` + r.children.map((c) => c.text).join("；"), act: { kind: "done" } }); });
    }
    if (k === "summary") {
      say({ role: "user", content: sel.length ? `总结「${short(nodeOf(sel[0]).text)}」这一支` : "总结整张导图" });
      return run("在总结", async () => { const r = await aiCall("summary", { map: ed.map(), ids: sel }); say({ role: "assistant", content: r.text, act: { kind: "summary", ids: [r.id] } }); });
    }
    if (k === "review") {
      say({ role: "user", content: "检查一下结构" });
      return run("在看结构", async () => { const r = await aiCall("review", { map: ed.map() }); say({ role: "assistant", content: r.text, note: r.plan ? (r.note ? r.note + "。" : "") + "「按方案重排」只挪节点、可能加几个分组标题，不改原来的字，Ctrl+Z 能撤销" : r.note, act: { kind: "review", plan: r.plan, root: r.root } }); });
    }
    if (k === "math") {
      say({ role: "user", content: "检查公式" });
      return run("在查公式", async () => {
        const local = [];   // 先在这边用 KaTeX 查写法
        for (const n of ed.map().nodes) for (const mm2 of String(n.text || "").matchAll(/\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g)) {
          try { window.katex && window.katex.renderToString(mm2[1] || mm2[2], { throwOnError: true, displayMode: !!mm2[1] }); }
          catch (err) { local.push({ id: n.id, problem: "公式写法有错：" + String(err.message || err).replace(/^KaTeX parse error:\s*/, "").slice(0, 120), fix: "" }); break; }
        }
        const r = await aiCall("math", { map: ed.map() });
        const items = local.concat(r.items.filter((x) => !local.some((y) => y.id === x.id && !x.fix)));
        if (!r.checked && !local.length) return say({ role: "assistant", content: "这张导图里没有公式（公式写在 $...$ 里）", act: { kind: "done" } });
        say({ role: "assistant", content: items.length ? `查了 ${r.checked} 个带公式的节点，${items.length} 处要看一下：` : `查了 ${r.checked} 个带公式的节点，没发现问题`, act: { kind: "math", items } });
      });
    }
    if (k === "multi") {
      const d = $("#mmMultiDlg");
      $("#mmMultiList").innerHTML = lib.maps.slice(0, 200).map((m) => `<label class="mmp-mrow"><input type="checkbox" value="${esc(m.id)}" ${cur && cur.id === m.id ? "checked" : ""}><span>${esc(m.title)}</span><small class="muted">${m.nodeCount} 个节点</small></label>`).join("") || '<p class="muted small">还没有导图</p>';
      d.returnValue = ""; d.showModal();
      await new Promise((ok) => { d.onclose = ok; });
      const ids = [...d.querySelectorAll("input:checked")].map((x) => x.value);
      if (d.returnValue !== "ok") return; if (ids.length < 2 || ids.length > 8) return toast("选 2～8 张");
      if (cur && ed.dirty()) await save(true);
      say({ role: "user", content: `汇总 ${ids.length} 张导图：` + ids.map((id) => "「" + short((lib.maps.find((m) => m.id === id) || {}).title) + "」").join("") });
      const mid = cur && cur.id;
      return bgMap("汇总", () => aiCall("multi", { ids }), `多张汇总（${ids.length} 张）`).then((r) => sayTo(cur && cur.id === r.mapId ? r.mapId : mid, { role: "assistant", content: `汇总成了新导图「${r.title}」，${r.count} 个节点`, act: { kind: "done" } })).catch((e) => sayTo(mid, { role: "assistant", content: "没做成：" + msg(e), err: true }));
    }
  }
  $("#mmAi").querySelector(".mmp-aitools").onclick = (e) => { const b = e.target.closest("[data-ai]"); if (b) tool(b.dataset.ai).catch((err) => toast(msg(err))); };
  // 回答下面的按钮
  $("#mmAiLog").onclick = (e) => {
    const b = e.target.closest("[data-act]"); if (!b || !cur) return;
    const m = AI.log[+b.dataset.i]; if (!m) return; const a = m.act || {};
    const target = () => { const s2 = ed.selected().filter(nodeOf); return s2.length === 1 ? s2[0] : (a.ids || []).find(nodeOf) || ed.index().roots[0]; };
    if (b.dataset.act === "tree") {   // 回答里有列表：按列表长；没有：一个节点（第一句），全文放进它的备注
      const id = target(), items = m.content.split("\n").filter((l) => /^\s*([-*+]|\d+[.)])\s+\S/.test(l));
      if (items.length) ed.addTree(textTree(items.join("\n")), id, { layout: id });
      else { const first = m.content.replace(/^#+\s*/gm, "").split(/\n|(?<=[。！？])/).map((x) => x.trim()).find(Boolean) || "捞小智的回答"; const made = ed.addTree([{ text: short(first, 40), children: [] }], id, { layout: id }); if (made[0]) ed.update([made[0]], (n) => { n.note = m.content; }); }
      ed.select([id]); toast(`加到「${short(nodeOf(id).text)}」下面了`, true);
    }
    if (b.dataset.act === "note") { const id = target(); ed.update([id], (n) => { n.note = (n.note ? n.note + "\n\n" : "") + m.content; }); toast(`放进「${short(nodeOf(id).text)}」的备注了`, true); }
    if (b.dataset.act === "plan" && a.plan) { if (!nodeOf(a.root)) return toast("导图改过了，再检查一次"); ed.restructure(a.root, a.plan); a.plan = null; keepLog(); paintLog(); toast("重排好了（Ctrl+Z 能撤销）", true); }
    const it = (a.items || [])[+b.dataset.j];
    if (b.dataset.act === "go" && it) ed.select([it.id]);
    if (b.dataset.act === "fix" && it && nodeOf(it.id)) { ed.update([it.id], (n) => { n.text = it.fix; }); it.done = true; keepLog(); paintLog(); }
  };

  // ---------- 后台任务（PDF 讲解导图、文字生成、多张汇总）：边做边能干别的；关掉捞小智就停了 ----------
  const TK = [];
  const STOP = "STOP";
  function task(title) { const t = { id: L.uid("t"), title, state: "run", text: "开始…", pct: 0, stop: false, from: cur && cur.id }; TK.unshift(t); paintTasks(); return t; }
  function tset(t, o) { Object.assign(t, o); paintTasks(); }
  function paintTasks() {
    const run = TK.filter((t) => t.state === "run").length, b = $("#mmTaskBtn");
    b.hidden = !TK.length; b.classList.toggle("run", !!run); $("#mmTaskN").textContent = run ? String(run) : "";
    b.title = run ? `后台任务：${run} 个在做` : "后台任务：都做完了";
    $("#mmTaskList").innerHTML = TK.map((t) => `<div class="mmp-tk${t.state === "fail" ? " fail" : ""}"><b>${esc(t.title)}</b><span class="small">${esc(t.text)}</span>${t.state === "run" ? `<div class="mmp-tkbar"><i style="width:${Math.round(t.pct * 100)}%"></i></div>` : ""}<div class="mai-acts">${t.mapId && lib.maps.some((m) => m.id === t.mapId) ? `<button class="btn small ghost" type="button" data-topen="${esc(t.id)}">${t.state === "run" ? "打开看看" : "打开"}</button>` : ""}${t.state === "run" && !t.stop ? `<button class="btn small ghost" type="button" data-tstop="${esc(t.id)}">停下</button>` : ""}</div></div>`).join("") || '<p class="muted small">没有任务</p>';
    requestAnimationFrame(fitBar);
  }
  $("#mmTaskBtn").onclick = () => { $("#mmTaskPop").hidden = !$("#mmTaskPop").hidden; };
  $("#mmTaskList").onclick = (e) => {
    const o = e.target.closest("[data-topen]"), st = e.target.closest("[data-tstop]"), tid = o ? o.dataset.topen : st ? st.dataset.tstop : null, t = TK.find((x) => x.id === tid);
    if (o && t) { $("#mmTaskPop").hidden = true; openMap(t.mapId); }
    if (st && t) tset(t, { stop: true, text: "在停…（这一段做完就停）" });
  };
  $("#mmTaskClear").onclick = () => { for (let i = TK.length - 1; i >= 0; i--) if (TK[i].state !== "run") TK.splice(i, 1); paintTasks(); if (!TK.length) $("#mmTaskPop").hidden = true; };
  document.addEventListener("pointerdown", (e) => { if (!$("#mmTaskPop").hidden && !e.target.closest("#mmTaskPop, #mmTaskBtn")) $("#mmTaskPop").hidden = true; });
  window.addEventListener("beforeunload", (e) => { if (TK.some((t) => t.state === "run")) { e.preventDefault(); e.returnValue = ""; } });
  // 往一张导图里写东西：开着的就直接改（能撤销），没开着的用一个看不见的画布改完存
  async function writeMap(id, fn) {
    if (cur && cur.id === id) { const r = fn(ed); await save(true); return r; }
    if (ed2 && split.id === id) { const r = fn(ed2); await save2(); return r; }
    const host = document.createElement("div"); host.className = "mmp-ghost"; document.body.appendChild(host);
    try { const e3 = L.create(host, { ...shared() }); e3.load(await mm("get", id)); const r = fn(e3); const m = e3.map(); m.id = id; await mm("save", m); return r; }
    finally { host.remove(); }
  }
  async function blankMap(title, layout = "mind") {
    const rid = L.uid();
    const r = await mm("save", { title, nodes: [{ id: rid, text: title }], edges: [], pos: { [rid]: { x: 0, y: 0 } }, size: {}, theme: "xiaozhi", layout, line: "curve", from: "捞小智" });
    await refreshLib();
    return { id: r.id, root: rid };
  }
  // 生成的、汇总的：后台建一张新导图；做的时候没换别的导图，做好了就打开
  async function bgMap(title, job, label) {
    const t = task(label);
    try {
      tset(t, { text: "捞小智在整理…", pct: 0.15 });
      const r = await job(t);
      if (t.stop) throw new Error(STOP);
      tset(t, { text: "建导图…", pct: 0.9 });
      const b = await blankMap(r.title || title);
      t.mapId = b.id;
      await writeMap(b.id, (E) => E.addTree(r.children, b.root, { layout: true }));
      r.mapId = b.id;
      tset(t, { state: "done", pct: 1, text: `做好了：「${r.title || title}」，${r.count || ""} 个节点` });
      if (!cur || cur.id === t.from) await openMap(b.id);
      else toast(`「${r.title || title}」做好了（⏳ 后台任务里能打开）`, true);
      return r;
    } catch (e) { tset(t, msg(e) === STOP ? { state: "stop", text: "停了" } : { state: "fail", text: "没做成：" + msg(e) }); throw e; }
  }

  // ---------- PDF 生成讲解导图 ----------
  $("#mmLectFile").onchange = async () => { const f = $("#mmLectFile").files[0]; $("#mmLectFile").value = ""; if (f) lecture(f.name, new Uint8Array(await f.arrayBuffer())).catch(() => {}); };
  async function lectureFromNode(mid) { const m = mediaRec(mid); const b = await mediaBlob(mid); if (!b) return toast("PDF 文件找不到了"); lecture(m.name, new Uint8Array(await b.arrayBuffer())).catch(() => {}); }
  async function pdfPagesText(doc, t) {
    const pages = [], N = Math.min(doc.numPages, 400);
    for (let i = 1; i <= N; i++) {
      if (t.stop) throw new Error(STOP);
      const pg = await doc.getPage(i), tc = await pg.getTextContent();
      pages.push({ n: i, text: tc.items.map((it) => (it.str || "") + (it.hasEOL ? "\n" : "")).join("").normalize("NFKC").replace(/[ \t\u00a0]+/g, " ").replace(/([\u3400-\u9fff，、；：（])\n(?=[\u3400-\u9fff])/g, "$1").replace(/\n{3,}/g, "\n\n").trim() });   // NFKC：有的 PDF 把「一」存成部首「⼀」；中文句子中间的断行接回去
      if (i % 5 === 0 || i === N) tset(t, { text: `读第 ${i} / ${N} 页`, pct: 0.1 * i / N });
    }
    return pages;
  }
  async function lecture(name, u8) {
    const base = String(name || "讲义").replace(/\.pdf$/i, ""), title = "讲解：" + base.slice(0, 50);
    const t = task(title);
    say && !$("#mmAi").hidden && say({ role: "assistant", content: `在后台把《${base}》整理成讲解导图，可以接着干别的；顶栏 ⏳ 能看进度。`, act: { kind: "done" } });
    try {
      tset(t, { text: "读 PDF…" });
      const doc = await pdfOpen(u8.slice());
      const pages = await pdfPagesText(doc, t);
      if (!pages.some((p) => p.text.length >= 20)) throw new Error("这个 PDF 里认不出字（可能是扫描的图片）");
      const b = await blankMap(title, "right"); t.mapId = b.id; paintTasks();
      const med = await mm("addMedia", b.id, name.endsWith(".pdf") ? name : name + ".pdf", u8);
      await writeMap(b.id, (E) => { const id = E.addMediaNode({ id: med.id, name: med.name, mime: med.mime, bytes: med.bytes, sourceMap: b.id }, "pdf", { x: -560, y: -40 }); return id; });
      // 一段几页：字数够了（约 3500 字）或者满 8 页就送去整理
      const chunks = []; let c = [], len = 0;
      for (const p of pages) { if (c.length && (len + p.text.length > 3500 || c.length >= 8)) { chunks.push(c); c = []; len = 0; } c.push(p); len += p.text.length; }
      if (c.length) chunks.push(c);
      const prev = []; let made = 0, empty = 0;
      for (const [i, ch] of chunks.entries()) {
        if (t.stop) throw new Error(STOP);
        const a = ch[0].n, z = ch[ch.length - 1].n, pgs = a === z ? `第 ${a} 页` : `第 ${a}–${z} 页`;
        tset(t, { text: `整理${pgs}（${i + 1} / ${chunks.length} 段）`, pct: 0.1 + 0.88 * i / chunks.length });
        if (!ch.some((p) => p.text.length >= 20)) { empty++; continue; }
        const r = await aiCall("lecture", { title: base, pages: ch, prev });
        if (!r.children.length) continue;
        made += await writeMap(b.id, (E) => {
          const ids = E.addTree(r.children, b.root, { layout: b.root }), par = E.index().parent, top = ids.filter((x) => par.get(x) === b.root);
          E.update(top, (n) => { n.note = (n.note ? n.note + "\n" : "") + `来源：PDF ${pgs}`; });
          return ids.length;
        });
        prev.push(...r.children.map((x) => x.text));
      }
      tset(t, { state: "done", pct: 1, text: `做好了：${made} 个节点，${pages.length} 页` + (empty ? `（${empty} 段没有字，跳过了）` : "") });
      toast(`讲解导图「${title}」做好了`, true);
      if (!cur || cur.id === t.from) await openMap(b.id);
    } catch (e) {
      tset(t, msg(e) === STOP ? { state: "stop", text: "停了（已经整理的留在导图里）" } : { state: "fail", text: "没做成：" + msg(e) });
      if (msg(e) !== STOP) toast(`「${title}」没做成：${msg(e)}`);
    }
  }

  // ---------- 引用卡片 ----------
  function chooseMap(title, hint, exclude) {
    const d = $("#mmRefDlg"); $("#mmRefDlgT").textContent = title; $("#mmRefDlgP").textContent = hint;
    const paint = () => { const q = $("#mmRefFind").value.trim(); $("#mmRefList").innerHTML = lib.maps.filter((m) => !exclude.includes(m.id) && (!q || m.title.includes(q))).slice(0, 200).map((m) => `<button type="button" data-id="${esc(m.id)}"><span>${esc(m.title)}</span><small class="muted">${m.nodeCount} 个节点 · ${when(m.updated)}</small></button>`).join("") || '<p class="muted small">没有别的导图</p>'; };
    $("#mmRefFind").value = ""; paint(); $("#mmRefFind").oninput = paint;
    d.returnValue = ""; d.showModal(); $("#mmRefFind").focus();
    return new Promise((ok) => {
      $("#mmRefList").onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) { d.returnValue = b.dataset.id; d.close(); } };
      d.onclose = () => ok(d.returnValue && d.returnValue !== "cancel" ? d.returnValue : null);
    });
  }
  async function insertRef(at) {
    if (!cur) return;
    const id = await chooseMap("放一张导图进来", "放成一张「引用卡片」：双击或点「打开」就跳过去，点「分屏打开」两张对着看。", [cur.id]); if (!id) return;
    const m = await mm("get", id);
    ed.addRef({ mapId: id, title: m.title || "导图", revision: m.revision || 0, preview: L.preview(m) }, at);
  }
  function openRef(id, inSplit) {
    if (!lib.maps.some((m) => m.id === id)) return toast("找不到这张导图了（可能删了，回收站里看看）");
    if (inSplit) return openSplit(id);
    if (split.id === id) closeSplit();
    openMap(id);
  }

  // ---------- 分屏：右边再开一张，两张对着看；Ctrl+C / Ctrl+V 在两边之间复制（图片跟着走） ----------
  const split = { id: null };
  let save2T = null;
  function ensureEd2() {
    if (ed2) return ed2;
    ed2 = L.create($("#mmCanvas2"), {
      ...shared(),
      onChange: () => { $("#mmSplitSt").textContent = "改了…"; clearTimeout(save2T); save2T = setTimeout(save2, 1000); },
      onSave: () => save2(),
      onFocus: () => { active = ed2; },
      onPick: (p) => pick(p, ed2),
      onEdgeLabel: (p) => ask("连线上写什么", p.label, 60).then((v) => { if (v != null) p.set(v); }),
      onAsk: (p) => ask(p.title, p.value, 40).then((v) => { if (v != null) p.set(v); }),
      onOpenPdf: (p) => openPdf(p.id, p.media, ed2),
      onCopied: (p) => { lastCopied = p.text; try { navigator.clipboard.writeText(p.text).catch(() => {}); } catch (e) {} },
    });
    $("#mmCanvas2").addEventListener("paste", async (e) => { if (e.target.tagName === "TEXTAREA") return; e.preventDefault(); const t = e.clipboardData && e.clipboardData.getData("text/plain"); if (lastCopied != null && (t === lastCopied || !t)) await ed2.paste(); else if (t) ed2.addTree(textTree(t)); });
    return ed2;
  }
  async function save2() {
    clearTimeout(save2T); if (!ed2 || !split.id || !ed2.map()) return;
    try { const m = ed2.map(); m.id = split.id; await mm("save", m); ed2.clean(); $("#mmSplitSt").textContent = "已存"; refreshLib(); } catch (e) { $("#mmSplitSt").textContent = "没存上：" + msg(e); }
  }
  async function openSplit(id) {
    if (!cur) return;
    if (id === cur.id) return toast("左边开着的就是这张；右边开另一张");
    if (ed2 && ed2.dirty()) await save2();
    const E = ensureEd2(), m = await mm("get", id);
    split.id = id; $("#mmSplit").hidden = false; $("#p-mindmap").classList.add("split-open"); $("#mmSplitBtn").setAttribute("aria-pressed", "true"); $("#mmSplitBtn").classList.add("on");
    $("#mmSplitSel").innerHTML = lib.maps.filter((x) => x.id !== cur.id).map((x) => `<option value="${esc(x.id)}"${x.id === id ? " selected" : ""}>${esc(x.title)}</option>`).join("");
    E.load(m); $("#mmSplitSt").textContent = "";
    setTimeout(() => { E.fit(); ed.draw(); }, 0);
  }
  async function closeSplit() {
    if (ed2 && ed2.dirty()) await save2();
    split.id = null; $("#mmSplit").hidden = true; $("#p-mindmap").classList.remove("split-open"); $("#mmSplitBtn").setAttribute("aria-pressed", "false"); $("#mmSplitBtn").classList.remove("on");
    active = ed; setTimeout(() => ed.draw(), 0);
  }
  $("#mmSplitBtn").onclick = async () => {
    if (split.id) return closeSplit();
    const id = await chooseMap("右边开哪张导图", "两张对着看：选中节点 Ctrl+C，点另一边 Ctrl+V 就复制过去（图片、PDF 跟着走）。", cur ? [cur.id] : []);
    if (id) openSplit(id).catch((e) => toast(msg(e)));
  };
  $("#mmSplitX").onclick = () => closeSplit();
  $("#mmSplitSel").onchange = () => openSplit($("#mmSplitSel").value).catch((e) => toast(msg(e)));
  $("#mmSplitSwap").onclick = async () => { const a = cur && cur.id, b = split.id; if (!a || !b) return; if (ed2.dirty()) await save2(); split.id = null; await openMap(b); await openSplit(a); };

  // ---------- 投到投影上、学生手机 ----------
  let shown = false, pushT = null;
  function pushSoon() { if (!live.on && !shown) return; clearTimeout(pushT); pushT = setTimeout(async () => { try { await call("cls", "mapPush", await call("showMapTree", ed.map())); } catch (e) {} }, 800); }
  $("#mmShow").onclick = async () => {
    try {
      if (!shown) await call("cls", "mapPush", await call("showMapTree", ed.map()));
      const st = await call("cls", "mapShow", !shown); shown = !!(st.map && st.map.show); paintShow();
    } catch (e) { toast(msg(e)); }
  };
  function paintShow() { $("#mmShow").textContent = shown ? "收起投影上的导图" : "投到投影上"; $("#mmShow").classList.toggle("on", shown); }
  window.lg.on("class", (st) => { if (st && st.map) { shown = !!st.map.show; paintShow(); } if (st && st.dm && st.dm.dict) onDict(st); });

  // ---------- 跟着听写实时画 ----------
  const live = { on: false, id: null, after: 0, busy: false, at: 0, pending: [], fails: 0 };
  function onDict(st) { if (!live.on) return; for (const l of st.dm.dict.lines || []) if (l.n > live.after) { live.pending.push(l); live.after = l.n; } tick(); }
  async function tick() {
    if (!live.on || live.busy || !live.pending.length) return;
    if (live.pending.length < 3 && Date.now() - live.at < 25000) return;   // 攒几句再整理（不够 3 句就等 25 秒）
    const lines = live.pending.splice(0);
    live.busy = true; paintLive();
    try {
      if (ed.dirty()) await save(true);
      const r = await call("showMapLiveMap", { id: live.id, map: cur && cur.id === live.id ? ed.map() : null, text: lines.map((l) => l.text).join("\n") });
      live.fails = 0;
      if (!r.same && r.map && cur && cur.id === live.id) {
        ed.replace(r.map, { fresh: r.fresh || [] }); ed.layout(); cur.title = r.map.title || cur.title; paintBar(); ed.fit();
        await save(true);
        call("cls", "mapPush", r.tree).catch(() => {});
      }
    } catch (e) {
      live.pending = lines.concat(live.pending);
      if (++live.fails >= 2) { toast("实时画导图出错了（" + msg(e) + "），先停下"); setLive(false); }
    } finally { live.at = Date.now(); live.busy = false; paintLive(); }
  }
  setInterval(tick, 5000);
  function paintLive() { $("#mmLive").checked = live.on; $("#p-mindmap").classList.toggle("living", live.on); if (live.on) status(live.busy ? "跟着听写在画，正在整理新讲的…" : "跟着听写在画"); }
  async function setLive(v) {
    if (!v) { live.on = false; paintLive(); status("已存"); return; }
    try {
      live.on = false;
      const id = await newMap(null, `上课导图 ${today()}`, { edit: false });
      live.on = true; paintLive();
      const m = ed.map(); m.nodes[0].text = "课堂笔记"; ed.draw(); await save(true);
      live.id = id; live.pending = []; live.at = Date.now(); live.fails = 0;
      const st = await call("cls", "state");
      const ls = (st.dm && st.dm.dict && st.dm.dict.lines) || [];
      live.after = ls.length ? ls[ls.length - 1].n : 0;   // 开之前说的不算
      if (!(st.dict && st.dict.on)) {
        if (window.LaoDict && window.LaoDict.start) { await window.LaoDict.start(); toast("开了上课听写：讲几句以后导图就开始长", true); }
        else toast("先在「上课」页开「上课听写」，导图跟着听写的文字画");
      }
      call("cls", "mapPush", { text: "课堂笔记", children: [] }).catch(() => {});
    } catch (e) { toast(msg(e)); live.on = false; }
    paintLive();
  }
  $("#mmLive").onchange = () => setLive($("#mmLive").checked);

  // ---------- 进来 ----------
  let inited = false;
  window.addEventListener("lg-page", async (e) => {
    document.body.classList.toggle("page-mindmap", e.detail === "mindmap");
    if (e.detail !== "mindmap") { if (cur && ed.dirty()) save(true); return; }
    await refreshLib();
    if (!inited) {
      inited = true; paintBar();
      let last = null; try { last = localStorage.getItem("lg-mm-last"); } catch (err) {}
      if (last && lib.maps.some((m) => m.id === last)) openMap(last);
    } else if (cur) setTimeout(() => ed.draw(), 0);
  });
  $("#mmBack").onclick = () => window.dispatchEvent(new CustomEvent("lg-go", { detail: "class" }));
  $("#mmHome").onclick = async () => { if (live.on) return toast("正在跟着听写画：先关掉「跟着听写实时画」"); if (cur && ed.dirty()) await save(true); cur = null; paintLib(); paintBar(); };
  window.__mmpage = { ed, live, tick, setLive, openMap, newMap, save, refreshLib, cur: () => cur, AI, openAi, tool, TK, lecture, insertRef, openSplit, closeSplit, ed2: () => ed2, split, writeMap, fitBar, addFiles, exportAs, openFind, stepFind, textTree, pdfRender, mediaPanel };   // 测试用
})();
