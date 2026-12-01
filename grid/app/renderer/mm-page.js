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
    onSelect: () => paintBar(),
    onSave: () => save(false),
    onMode: (m) => { $("#mmLinkBtn").classList.toggle("on", m === "link"); $("#mmSt").textContent = m === "link" ? "逻辑连线：点起点节点，再点终点节点（Esc 取消）" : stText; },
    onPick: (p) => pick(p),
    onEdgeLabel: (p) => ask("连线上写什么", p.label, 60).then((v) => { if (v != null) p.set(v); }),
    onAsk: (p) => ask(p.title, p.value, 40).then((v) => { if (v != null) p.set(v); }),
    onFind: () => openFind(),
    onOpenPdf: (p) => openPdf(p.id, p.media),
    onCopied: (p) => { lastCopied = p.text; try { navigator.clipboard.writeText(p.text).catch(() => {}); } catch (e) {} },
    mediaUrl: (mid) => mediaUrl(mid),
    pdfRender: (mid, page, cv) => pdfRender(mid, page, cv, 472),
    copyMedia: (from, to, items) => mm("copyMedia", from, to, items),
  });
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
    for (const id of ["mmUndo", "mmRedo", "mmLayout", "mmLine", "mmTheme", "mmOrganize", "mmLinkBtn", "mmFit", "mmTitle", "mmShow"]) $("#" + id).disabled = !has;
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
    if (k === "z") { e.preventDefault(); e.shiftKey ? ed.redo() : ed.undo(); } else if (k === "y") { e.preventDefault(); ed.redo(); } else if (k === "s") { e.preventDefault(); save(false); }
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
    try { const [maps, folders] = await Promise.all([mm("list"), mm("folders")]); lib = { maps, folders }; } catch (e) { toast("导图库打不开：" + msg(e)); }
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
    if (live.on) return toast("正在跟着听写画：先关掉「跟着听写实时画」再打开别的导图");
    if (cur && ed.dirty()) await save(true);
    try {
      const m = await mm("get", id);
      cur = { id: m.id, title: m.title || "思维导图" };
      $("#mmCanvas").hidden = false; $("#mmEmpty").hidden = true;
      ed.load(m); status("已存 · " + when(m.updated || Date.now()));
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
  function pick(p) {
    const r = $("#mmCanvas").getBoundingClientRect(), pr = $("#p-mindmap").getBoundingClientRect();
    if (p.kind === "note") {
      const n = ed.index().byId.get(p.ids[0]);
      return ask("备注（只在节点上显示一个小记号，鼠标放上去能看）", n && n.note, 2000).then((v) => { if (v != null) ed.update(p.ids, (x) => { if (v) x.note = v; else delete x.note; }); });
    }
    const th = L.THEMES[ed.map().theme];
    pk.innerHTML = p.kind === "color"
      ? `<b>颜色</b><div class="mmk-row">${["", ...th.colors, "#111111", "#868e96"].map((c) => `<button type="button" class="mmk-c" data-c="${c}" style="--c:${c || "transparent"}" aria-label="${c || "跟着分支"}">${c ? "" : "↺"}</button>`).join("")}</div>`
      : `<b>标记</b><div class="mmk-row">${Object.entries(L.MARKS).map(([k, v]) => `<button type="button" class="mmk-m" data-m="${k}" title="${L.MARK_NAMES[k]}">${v}</button>`).join("")}<button type="button" class="mmk-m" data-m="" title="清掉标记">↺</button></div>`;
    pk.hidden = false; pk.style.left = (r.left - pr.left + r.width / 2 - 140) + "px"; pk.style.top = (r.top - pr.top + 60) + "px";
    pk.onclick = (e) => {
      const c = e.target.closest("[data-c]"), m = e.target.closest("[data-m]");
      if (c) { ed.update(p.ids, (n) => { if (c.dataset.c) n.color = c.dataset.c; else delete n.color; }); pk.hidden = true; }
      if (m) { ed.update(p.ids, (n) => { const k = m.dataset.m; if (!k) { delete n.marks; return; } const s = new Set(n.marks || []); s.has(k) ? s.delete(k) : s.add(k); n.marks = [...s]; }); }
    };
  }

  // ---------- 图片、PDF ----------
  const urls = new Map();   // "导图id|文件id" → blob 地址
  const mediaRec = (mid) => ((ed.map() && ed.map().media) || []).find((m) => m.id === mid);
  async function mediaBlob(mid) {
    const m = mediaRec(mid); if (!m || !cur) return null;
    const r = await mm("media", cur.id, m.name);
    const bin = atob(r.b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Blob([u8], { type: m.mime || (/\.pdf$/i.test(m.name) ? "application/pdf" : "image/" + m.name.split(".").pop().replace("jpg", "jpeg")) });
  }
  function mediaUrl(mid) {
    const k = (cur && cur.id) + "|" + mid;
    if (!urls.has(k)) urls.set(k, mediaBlob(mid).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => { urls.delete(k); return null; }));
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
  function pdfDoc(mid) {
    const k = (cur && cur.id) + "|" + mid;
    if (!docs.has(k)) docs.set(k, (async () => {
      const [lib, blob] = await Promise.all([pdfLib(), mediaBlob(mid)]); if (!blob) throw new Error("PDF 文件找不到了");
      return lib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), BinaryDataFactory: LgPdfData, useWorkerFetch: false, cMapUrl: "lg/", cMapPacked: true, standardFontDataUrl: "lg/", wasmUrl: "lg/", isEvalSupported: false, enableXfa: false }).promise;
    })().catch((e) => { docs.delete(k); throw e; }));
    return docs.get(k);
  }
  async function pdfRender(mid, page, cv, width) {
    const doc = await pdfDoc(mid), n = Math.max(1, Math.min(doc.numPages, page | 0 || 1));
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
  $("#mmInsert").onclick = (e) => popup(e.currentTarget, [["img", "图片或 PDF…"], ["media", "这张导图用到的文件"], "-", ["group", "把选中的框成一组（Ctrl+G）"]], (a) => {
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
  async function openPdf(id, media) {
    Object.assign(pdfv, { id, media, page: (((ed.map().pdfViews || {})[id]) || {}).page || 1 });
    $("#mmPdfName").textContent = (mediaRec(media) || {}).name || "PDF";
    $("#mmPdfDlg").showModal(); await pdfPage(0);
  }
  async function pdfPage(dlt) {
    const np = pdfv.page + dlt; if (np < 1 || (pdfv.pages && np > pdfv.pages)) return;
    pdfv.page = np;
    try { const r = await pdfRender(pdfv.media, np, $("#mmPdfCv"), Math.min(1100, $("#mmPdfDlg").clientWidth - 40)); pdfv.pages = r.pages; $("#mmPdfPg").textContent = `${r.page} / ${r.pages}`; } catch (e) { toast("PDF 打不开：" + msg(e)); }
  }
  $("#mmPdfPrev").onclick = () => pdfPage(-1); $("#mmPdfNext").onclick = () => pdfPage(1);
  $("#mmPdfX").onclick = () => $("#mmPdfDlg").close();
  $("#mmPdfDlg").addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "PageUp") pdfPage(-1); if (e.key === "ArrowRight" || e.key === "PageDown") pdfPage(1); });
  $("#mmPdfKeep").onclick = () => { const m = ed.map(); m.pdfViews = m.pdfViews || {}; m.pdfViews[pdfv.id] = { ...(m.pdfViews[pdfv.id] || {}), page: pdfv.page }; ed.draw(); saveSoon(0); $("#mmPdfDlg").close(); };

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
  window.__mmpage = { ed, live, tick, setLive, openMap, newMap, save, refreshLib, cur: () => cur, addFiles, exportAs, openFind, stepFind, textTree, pdfRender, mediaPanel };   // 测试用
})();
