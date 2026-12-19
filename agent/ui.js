// 捞小智 · 说话的面板。课程表首页放进原来捞捞助手的对话框里，别的页面右下角放一个按钮
(function () {
  "use strict";
  const A = window.LaoAgent, esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const md = (s) => esc(s).replace(/```[a-z+]*\n?([\s\S]*?)```/g, (m, c) => `<pre>${c.trim()}</pre>`).replace(/`([^`\n]+)`/g, "<code>$1</code>").replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>").split(/(<pre>[\s\S]*?<\/pre>)/).map((x) => (x.startsWith("<pre>") ? x : x.replace(/^\s*[-*]\s+/gm, "· ").replace(/\n/g, "<br>"))).join("");
  const home = document.getElementById("isPanel"), log = document.createElement("div"); log.className = "ag-log"; log.dataset.ag = "1"; log.setAttribute("aria-live", "polite"); let box, body, inp, form;
  const CHIPS = { calendar: ["明天有什么课", "明天下午三点开会，提醒我", "开始专注 25 分钟", "把群消息整理成待办"], course: ["开始练习", "打开错题", "传资料", "哪些还没懂"], code: ["运行一下", "这个报错什么意思", "给我讲讲这道题的思路"], manage: ["这一页能做什么"], xiaozhi: [] };
  if (home) {
    box = document.getElementById("lao"); body = document.getElementById("isBody"); form = document.getElementById("isForm"); const old = document.getElementById("isQ"); inp = document.createElement("textarea"); inp.id = "isQ"; inp.rows = 1; inp.maxLength = 8000; inp.placeholder = "说一声，我去做"; inp.setAttribute("enterkeyhint", "send"); inp.setAttribute("aria-label", "跟捞小智说"); old.replaceWith(inp); document.getElementById("isChat").after(log);
  } else {
    box = document.createElement("div"); box.className = "ag"; box.dataset.ag = "1";
    box.innerHTML = `<button type="button" class="ag-fab" aria-label="捞小智" aria-expanded="false"><svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><path d="M5 6.5h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-6l-4.5 3v-3H5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M8.5 11v2.5M15.5 11v2.5M9 3v3.5M15 3v3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span>捞小智</span></button>
      <section class="ag-panel" role="dialog" aria-label="捞小智" hidden><header><b>捞小智</b><button type="button" data-agx="close">收起</button></header><div class="ag-body"></div><form autocomplete="off"><textarea rows="1" maxlength="8000" aria-label="跟捞小智说" placeholder="想做什么，直接说" enterkeyhint="send"></textarea><button>发送</button></form></section>`;
    document.body.append(box); body = box.querySelector(".ag-body"); form = box.querySelector("form"); inp = box.querySelector("textarea"); body.append(log);
    form.addEventListener("submit", (e) => { e.preventDefault(); send(); });
  }
  const foot = document.createElement("div"); foot.className = "ag-foot"; foot.dataset.ag = "1"; foot.innerHTML = `<button type="button" data-agx="stop" hidden>停</button><button type="button" data-agx="clear" hidden>清空对话</button><button type="button" data-agx="set">设置</button>`; form.after(foot);
  const isOpen = () => (home ? box.classList.contains("open") : !box.querySelector(".ag-panel").hidden);
  function open(on, quiet) { if (home) { if (isOpen() !== on) islandOpen(on, quiet); } else { box.querySelector(".ag-panel").hidden = !on; box.querySelector(".ag-fab").setAttribute("aria-expanded", on); box.classList.toggle("open", on); if (on && !log.children.length) hello(); if (on && !quiet && !matchMedia("(pointer: coarse)").matches) inp.focus(); } }
  const end = () => { body.scrollTop = body.scrollHeight; };
  const add = (cls, html) => { const d = document.createElement("div"); d.className = cls; d.innerHTML = html; log.append(d); while (log.children.length > 120) log.firstChild.remove(); box.classList.add("ag-on"); end(); return d; };
  function hello() { const c = CHIPS[A.here()] || []; add("ag-ai", `想做什么直接说，我来点、来填。${c.length ? `<div class="ag-chips">${c.map((x) => `<button type="button" data-agq="${esc(x)}">${esc(x)}</button>`).join("")}</div>` : ""}`); }
  function send(q) { const t = String(q != null ? q : inp.value).trim(); if (!t || A.running) return; if (q == null) { inp.value = ""; size(); } A.ask(t); }
  const size = () => { inp.style.height = "auto"; inp.style.height = Math.min(inp.scrollHeight + 2, 130) + "px"; }; inp.addEventListener("input", size);
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });

  // ---------- 每一步 ----------
  const rows = new Map(); let think = null, steps = null; const noThink = () => { if (think) think.remove(); think = null; };
  const STATE = { run: "正在", ask: "等你同意：", ok: "", bad: "没做成：", no: "你没同意：", undone: "撤销了：" };
  A.on((e, x) => {
    if (e === "me") { noThink(); steps = null; add("ag-me", esc(x.text)); }
    if (e === "think") { if (!think) think = add("ag-think", "<i></i><i></i><i></i>"); else { log.append(think); end(); } }
    if (e === "step") {
      let r = rows.get(x.id); if (!r) { noThink(); if (!steps || steps !== log.lastElementChild) steps = add("ag-steps", ""); r = document.createElement("div"); steps.append(r); rows.set(x.id, r); if (rows.size > 200) rows.delete(rows.keys().next().value); }
      r.className = "ag-step " + x.state; r.innerHTML = `<span>${x.by ? esc(x.by) + "：" : ""}${STATE[x.state]}${esc(x.title)}${x.note ? "「" + esc(x.note) + "」" : ""}</span>${x.undo && x.state === "ok" ? `<button type="button" data-agundo="${x.id}">撤销</button>` : ""}${x.state === "bad" && x.by ? "" : x.state === "bad" ? `<small>${esc(String(x.text).split("\n")[0].slice(0, 120))}</small>` : ""}`; if (isOpen()) end(); if (x.by && x.risk !== "read" && x.state === "run") open(true, true);
    }
    if (e === "say") { noThink(); const rich = home && (x.list || x.lines || x.chips || x.action || x.html) && typeof islandMsgHtml === "function"; if (rich) add("ag-rich", islandMsgHtml(x)); else if (x.text) add("ag-ai" + (x.bad ? " bad" : "") + (x.mid ? " mid" : ""), md(String(x.text).replace(/（key=[^）]*）/g, ""))); }
    if (e === "busy") { foot.querySelector("[data-agx=stop]").hidden = !x.on; foot.querySelector("[data-agx=clear]").hidden = x.on || !log.children.length; box.classList.toggle("ag-busy", x.on); if (!x.on) { noThink(); if (home && typeof renderIsland === "function") renderIsland(true); } end(); }
    if (e === "reset") { log.textContent = ""; rows.clear(); steps = null; box.classList.remove("ag-on"); foot.querySelector("[data-agx=clear]").hidden = true; if (home) renderIsland(true); else hello(); }
  });

  // ---------- 要本人点头的 ----------
  // 只认真的手指 / 鼠标 / 键盘点的（isTrusted），网页里的脚本和捞小智自己点的都不算
  function card(html, sig) { return new Promise((ok) => { open(true, true); noThink(); box.classList.add("ag-ask"); const md0 = [...document.querySelectorAll("dialog:modal")].filter((x) => !x.matches("[data-ag]")).pop(); let hold = null; const d = add("ag-card", html); if (md0) { hold = document.createElement("div"); hold.className = "ag-log ag-hold"; hold.dataset.ag = "1"; hold.append(d); md0.append(hold); }   // 页面开着弹窗时外面点不到，把这张卡放进弹窗里
    const fin = (v) => { d.querySelectorAll("button").forEach((b) => (b.disabled = true)); d.remove(); if (hold) hold.remove(); box.classList.toggle("ag-ask", !!document.querySelector(".ag-card")); off(); ok(v); }, off = A.on((e) => { if (e === "busy" && d.isConnected && !A.running && d.dataset.self) fin(null); }); if (!sig) d.dataset.self = "1"; d.addEventListener("click", (e) => { const b = e.target.closest("[data-agy]"); if (!b || !e.isTrusted) return; e.stopPropagation(); fin(b.dataset.agy); }); stops.push(() => d.isConnected && fin(null)); d.scrollIntoView({ block: "end" }); const y = d.querySelector("[data-agy='0'], button"); if (y && !matchMedia("(pointer: coarse)").matches) y.focus({ preventScroll: true }); }); }
  let stops = [];
  A.confirm = async (x) => (await card(`<b>${x.by ? esc("外部 AI「" + x.by + "」想：") : ""}${esc(x.title)}</b>${x.text ? `<p>${esc(x.text)}</p>` : ""}<div><button type="button" data-agy="0">不要</button><button type="button" class="${x.danger ? "no" : "yes"}" data-agy="1">${esc(x.yes || "可以")}</button></div>`, !!x.by)) === "1";
  A.consent = async () => { const r = await card(`<b>这句要用云端大脑才听得懂</b><p>打开后，你说的话，和为了做这件事查到的内容（比如日程、课程资料、你正在看的页面和代码），会经过捞捞的服务器发给 DeepSeek 处理，不带姓名账号。密码不会被看到。在「设置」里随时能关。</p><div><button type="button" data-agy="0">先不用</button><button type="button" class="yes" data-agy="1">打开</button></div>`); return r == null ? null : r === "1"; };

  // ---------- 设置 ----------
  let dlg = null; const N = () => A.net;
  async function settings() {
    if (!dlg) { dlg = document.createElement("dialog"); dlg.className = "ag-set"; dlg.dataset.ag = "1"; document.body.append(dlg); dlg.addEventListener("click", onSet); dlg.addEventListener("change", onSet); }
    const s = await N().session(), o = N().opt(); dlg.innerHTML = `<header><b>捞小智设置</b><button type="button" data-ags="close">关闭</button></header>
      <label><input type="checkbox" data-ags="cloud" ${o.cloud === true ? "checked" : ""} ${s ? "" : "disabled"}><span><b>云端大脑</b>听得懂复杂的话、能连着做好几步。你说的话和做事时查到的内容会发给 DeepSeek 处理，不带姓名账号。关掉后只听得懂简单的话，什么都不发出去。${s ? "" : "登录以后才能开。"}</span></label>
      <label><input type="checkbox" data-ags="link" ${o.link === true ? "checked" : ""} ${s ? "" : "disabled"}><span><b>让外部 AI 操作这台设备上的网页</b>给支持 MCP 的 AI 用（比如 Claude Code、Cursor、Codex）。它能做的和捞小智一样；发布、删除这类还是要你在这里点同意。网页关着它就做不了。</span></label>
      <div class="ag-links">${o.link === true && s ? "<p>正在看有哪些连接</p>" : ""}</div><p class="ag-note">能做的事：${A.list().length} 种。登录、密码、付款、签到、传文件永远由你自己来。</p>`;
    if (!dlg.open) dlg.showModal(); if (o.link === true && s) links();
  }
  async function links(tok) {
    const el = dlg.querySelector(".ag-links"); let r; try { r = tok || (await N().call("GET", "/agent/links")); } catch (e) { el.innerHTML = `<p>${esc(e.message)}</p>`; return; }
    const cfg = tok && tok.token ? JSON.stringify({ mcpServers: { laolao: { type: "http", url: N().mcp, headers: { Authorization: "Bearer " + tok.token } } } }, null, 2) : "";
    el.innerHTML = `${cfg ? `<p><b>把这段填进那个 AI 的 MCP 设置。只显示这一次，不要发给别人，也不要截图。</b></p><pre>${esc(cfg)}</pre><button type="button" data-ags="copy">复制</button>` : ""}${(r.links || []).map((l) => `<p class="ln"><span>${esc(l.name)}<small>${l.scope === "write" ? "能看能改" : "只能看"}，${l.seen ? "上次用：" + new Date(l.seen).toLocaleString("zh-CN", { hour12: false }) : "还没用过"}</small></span><button type="button" data-ags="del" data-id="${l.id}">删掉</button></p>`).join("")}${cfg ? "" : `<form class="nw"><input maxlength="20" placeholder="给它起个名字，比如 Cursor" aria-label="名字"><select aria-label="能做什么"><option value="read">只能看</option><option value="write">能看能改</option></select><button>新建连接</button></form>`}`;
    el.dataset.cfg = cfg; const f = el.querySelector("form"); if (f) f.onsubmit = async (e) => { e.preventDefault(); if (!e.isTrusted) return; try { links(await N().call("POST", "/agent/links", { name: f.querySelector("input").value || "外部 AI", scope: f.querySelector("select").value })); } catch (x) { alert(x.message); } };
  }
  async function onSet(e) {
    if (!e.isTrusted) return; if (e.target === dlg) { dlg.close(); return; } const t = e.target.closest("[data-ags]"); if (!t) return; const k = t.dataset.ags; if (t.type === "checkbox") { if (e.type !== "change") return; N().set({ [k]: t.checked }); if (k === "link") settings(); return; } if (e.type !== "click") return;
    if (k === "close") dlg.close(); if (k === "copy") { try { await navigator.clipboard.writeText(dlg.querySelector(".ag-links").dataset.cfg); t.textContent = "复制好了"; } catch (x) { t.textContent = "没复制上，手动选中复制"; } } if (k === "del") { try { links(await N().call("DELETE", "/agent/links/" + t.dataset.id)); } catch (x) { alert(x.message); } }
  }
  (document.querySelector("#lao") || box).addEventListener("click", async (e) => {
    const t = e.target, u = t.closest("[data-agundo]"), q = t.closest("[data-agq]"), x = t.closest("[data-agx]");
    if (u || q || x) e.stopPropagation();   // 点完那个按钮可能就没了，别让首页以为点在了面板外面
    if (t.closest(".ag-fab")) return open(!isOpen()); if (u) { u.disabled = true; try { await A.undo(u.dataset.agundo); } catch (er) { add("ag-ai bad", "没撤销成：" + esc(er.message)); } return; } if (q) return send(q.dataset.agq);
    if (x) { const k = x.dataset.agx; if (k === "close") open(false); if (k === "stop") { A.stop(); stops.splice(0).forEach((f) => f()); } if (k === "clear") A.reset(); if (k === "set") settings(); }
  });
  if (!home) addEventListener("keydown", (e) => { if (e.key === "Escape" && isOpen() && !document.querySelector("dialog[open]")) open(false); });
  A.ui = { ask: (q) => { open(true, true); send(q); }, open, settings, size };

  // ---------- 开工：等页面自己的东西装好，接着做上一页没做完的，告诉浏览器里的 AI 有哪些能力 ----------
  async function start() {
    await new Promise((r) => setTimeout(r, home ? 1200 : 700)); const s = A.store.load(); if (s && s.msgs) { for (const m of s.msgs.slice(-12)) if (m.content && (m.role === "user" || (m.role === "assistant" && !m.tool_calls))) add(m.role === "user" ? "ag-me" : "ag-ai", m.role === "user" ? esc(m.content) : md(m.content)); if (s.msgs.length) foot.querySelector("[data-agx=clear]").hidden = false; if (s.busy && Date.now() - s.at < 90e3) open(true, true); }
    try { await A.resume(`页面换好了，现在在：${document.title}。能用的能力也换成这一页的了`); } catch (e) {}
    A.webmcp(document, navigator); A.net.link();
  }
  if (document.readyState === "complete") start(); else addEventListener("load", start);
})();
