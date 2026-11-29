// 捞小智电脑版：页面一打开就进入「捞小智」（show.js 靠 lg-page 事件知道进来了）
//   顶上的「体验版」说明：还有没训练好的部分就一直显示（每次打开都显示）；全部训练好了自动消失
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  $("#xzHide").onclick = () => { $("#xzTrial").hidden = true; };
  $("#xzSite").onclick = () => window.lg.call("openSite").catch(() => {});
  window.dispatchEvent(new CustomEvent("lg-page", { detail: "show" }));
  async function check() {
    try {
      const S = await window.lg.call("showState");
      const parts = (S && S.product && S.product.parts) || [];
      if (parts.length && parts.every((p) => p.ready)) $("#xzTrial").hidden = true;
    } catch (e) {}
  }
  setTimeout(check, 3000); setInterval(check, 10 * 60e3);
})();
// 左边栏：新对话、插件、最近的对话（show.js 管列表）；插件页顶上「回到对话」；对话框下面「接自己的模型…」也跳到插件页
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  let page = "show";
  const go = (p) => {
    page = p;
    document.querySelectorAll(".page").forEach((x) => x.classList.toggle("on", x.id === "p-" + p));
    document.querySelectorAll(".side a[data-p]").forEach((a) => a.classList.toggle("on", a.dataset.p === p));
    pptLayout();
    window.dispatchEvent(new CustomEvent("lg-page", { detail: p }));
  };
  // PPT 讲课（原捞捞PPT助手）：界面由主进程放在 #pptHost 这一块上；换到别的页就藏起来
  function pptLayout() {
    const h = $("#pptHost"); if (!h) return;
    if (page !== "ppt") { window.lg.call("pptLayout", { show: false }).catch(() => {}); return; }
    const r = h.getBoundingClientRect();
    window.lg.call("pptLayout", { show: true, x: r.left, y: r.top, w: r.width, h: r.height }).catch((e) => { h.innerHTML = '<div class="muted">PPT 讲课打不开：' + String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "") + "</div>"; });
  }
  if ($("#pptHost") && window.ResizeObserver) new ResizeObserver(() => { if (page === "ppt") pptLayout(); }).observe($("#pptHost"));
  window.addEventListener("resize", () => { if (page === "ppt") pptLayout(); });
  // PPT 讲课那边点了「回捞小智」之类：切回对话
  window.lg.on("show", (e) => { if (e && e.type === "go" && e.page) go(e.page); });
  document.querySelectorAll(".side a[data-p]").forEach((a) => (a.onclick = () => go(a.dataset.p)));
  const back = document.createElement("button"); back.className = "btn small"; back.textContent = "← 回到对话"; back.style.marginLeft = "12px"; back.onclick = () => go("show");
  for (const id of ["#p-plugins h2", "#p-settings h2", "#p-tasks h2"]) { const h2 = $(id); if (h2) { const b = back.cloneNode(true); b.onclick = () => go("show"); h2.appendChild(b); } }
  window.addEventListener("lg-go", (e) => go(e.detail));
})();

// 设置（左下角）：存储位置、开机启动、关窗口留后台、版本；大脑和本地模型的卡片由 show.js / models-ui.js 照常管
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#p-settings")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return alert(t); el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => (el.hidden = true), err ? 6000 : 2800); };
  function paint(v) {
    $("#stDataDir").textContent = v.dataDir || "";
    $("#stStoreDir").textContent = v.storeDir || "（这个版本没有共用仓库）";
    $("#stAuto").checked = !!v.autostart; $("#stTray").checked = !!v.tray;
    $("#stVer").textContent = "捞小智 " + (v.version || "");
  }
  // 安全：每一类「每次问我 / 始终允许 / 不允许」
  const POL = [["ask", "每次问我"], ["always", "始终允许"], ["never", "不允许"]];
  function paintSafe(list) {
    $("#stSafeList").innerHTML = (list || []).map((k) => `<div class="st-row"><span>${k.label}<small class="muted">${k.desc}${k.session ? " · 这 30 分钟里都允许" : ""}</small></span>
      <select data-perm="${k.kind}" aria-label="${k.label}">${POL.map(([v, t]) => `<option value="${v}"${k.policy === v ? " selected" : ""}>${t}</option>`).join("")}</select></div>`).join("");
  }
  $("#stSafeList").addEventListener("change", (e) => { const s = e.target.closest("select[data-perm]"); if (s) call("permitSet", s.dataset.perm, s.value).then(paintSafe).then(() => toast("改好了")).catch((x) => toast(msg(x), true)); });
  $("#stSafeReset").onclick = () => call("permitReset").then(paintSafe).then(() => toast("都改回「每次问我」了")).catch((x) => toast(msg(x), true));
  const load = () => { call("settingsGet").then(paint).catch(() => {}); call("permitList").then(paintSafe).catch(() => {}); };
  window.addEventListener("lg-page", (e) => { if (e.detail === "settings") load(); });
  $("#stAuto").onchange = () => call("settingsSet", { autostart: $("#stAuto").checked }).then((v) => { paint(v); toast(v.autostart ? "开机会自动启动（缩在托盘里）" : "开机不自动启动了"); }).catch((e) => toast(msg(e), true));
  $("#stTray").onchange = () => call("settingsSet", { tray: $("#stTray").checked }).then((v) => { paint(v); toast(v.tray ? "关掉窗口时会留在后台，定时任务照常做" : "关掉窗口就退出（定时任务也停）"); }).catch((e) => toast(msg(e), true));
  document.querySelectorAll("[data-st-open]").forEach((b) => (b.onclick = () => call("settingsOpen", b.dataset.stOpen).catch((e) => toast(msg(e), true))));
  $("#stSite").onclick = () => call("openSite").catch(() => {});
  $("#stMove").onclick = async () => {
    try {
      const r = await call("settingsMoveData"); if (!r) return;
      $("#stDataDir").textContent = r.dataDir;
      if (confirm(r.note + "\n\n现在重启捞小智？")) call("relaunch");
    } catch (e) { toast(msg(e), true); }
  };
})();
