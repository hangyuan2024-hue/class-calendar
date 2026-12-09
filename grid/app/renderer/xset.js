// 捞小智 · 设置页（左下角，id=p-xset）：存储位置、安全、开机启动、关窗口留后台、版本；大脑和本地模型的卡片由 show.js / models-ui.js 照常管
//   捞小智电脑版（xz）和合进捞捞算力的捞小智（app）都用这一份
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#p-xset")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return alert(t); el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => (el.hidden = true), err ? 6000 : 2800); };
  function paint(v) {
    $("#stDataDir").textContent = v.dataDir || "";
    $("#stStoreDir").textContent = v.storeDir || "（这个版本没有共用仓库）";
    $("#stAuto").checked = !!v.autostart; $("#stTray").checked = !!v.tray;
    const tr = $("#stTray").closest("label"); if (tr) tr.hidden = !!v.trayFixed;   // 合进捞捞算力的版本：关窗口一直缩到托盘（算力要接着算），不给开关
    $("#stVer").textContent = "捞小智 " + (v.version || "");
    const g = $("#stGrid"); if (g) g.hidden = !v.gridSettings;
  }
  // 安全：每一类「每次问我 / 始终允许 / 不允许」
  const POL = [["ask", "每次问我"], ["always", "始终允许"], ["never", "不允许"]];
  function paintSafe(list) {
    $("#stSafeList").innerHTML = (list || []).map((k) => `<div class="st-row"><span>${k.label}<small class="muted">${k.desc}${k.session ? " · 这 30 分钟里都允许" : ""}</small></span>
      <select data-perm="${k.kind}" aria-label="${k.label}">${POL.map(([v, t]) => `<option value="${v}"${k.policy === v ? " selected" : ""}>${t}</option>`).join("")}</select></div>`).join("");
  }
  $("#stSafeList").addEventListener("change", (e) => { const s = e.target.closest("select[data-perm]"); if (s) call("permitSet", s.dataset.perm, s.value).then(paintSafe).then(() => toast("改好了")).catch((x) => toast(msg(x), true)); });
  $("#stSafeReset").onclick = () => call("permitReset").then(paintSafe).then(() => toast("都改回「每次问我」了")).catch((x) => toast(msg(x), true));
  // 学到的经验：经验地图（单独的窗口）、分享开关
  function paintExp(v) {
    if (!$("#stExp")) return;
    const apps = (v && v.apps) || [];
    $("#stExpInfo").textContent = apps.length ? `已经在 ${apps.length} 个软件里学到东西：${apps.slice(0, 6).map((a) => a.app).join("、")}${apps.length > 6 ? " 等" : ""}` : (v && v.note) || "还没学到东西：让捞小智替你操作几次软件，这里就有了。";
    $("#stExpShare").checked = !!(v && v.share); $("#stExpShare").disabled = !(v && v.canShare);
  }
  if ($("#stExp")) {
    $("#stExpMap").onclick = () => call("showExpMapOpen").then((r) => { if (!r || !r.ok) toast("这个版本打不开经验地图", true); }).catch((e) => toast(msg(e), true));
    $("#stExpShare").onchange = () => call("showExpMap", "share", { on: $("#stExpShare").checked }).then((r) => { paintExp({ ...r, apps: null }); call("showExpMap", "list").then(paintExp).catch(() => {}); toast(r.share ? "会把学到的结构经验分享给其他电脑" : "不再分享了"); }).catch((e) => toast(msg(e), true));
  }
  // 练兵采集：手动打开才存截图（只这一次开着），存了多少，一键销毁原始截图
  const mb = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round((b || 0) / 1024)) + " KB");
  function paintDrill(v) {
    if (!$("#stDrillCard")) return;
    $("#stDrillOn").checked = !!(v && v.on);
    $("#stDrillInfo").textContent = !v ? "这个版本没有练兵采集" : (v.on ? "正在采集。" : "没在采集（截图不存）。") + (v.frames || v.samples ? `练兵缓存里有 ${v.samples || 0} 条样本、${v.frames || 0} 张截图（${mb(v.bytes)}）` : "练兵缓存是空的");
    $("#stDrillPurge").disabled = !(v && v.frames);
  }
  if ($("#stDrillCard")) {
    $("#stDrillOn").onchange = () => call("showDrill", "set", { on: $("#stDrillOn").checked }).then((v) => { paintDrill(v); toast(v.on ? "练兵采集开了：每做一下都会存下那个软件窗口的画面（只在本机）" : "练兵采集关了：截图不再存"); }).catch((e) => { toast(msg(e), true); call("showDrill", "get").then(paintDrill).catch(() => paintDrill(null)); });
    $("#stDrillPurge").onclick = async () => {
      try {
        const v = await call("showDrill", "get");
        if (!v.frames) return toast("练兵缓存里没有截图");
        if (!confirm(`把练兵缓存里的 ${v.frames} 张原始截图销毁？销毁了就找不回来（样本的文字部分留着）。`)) return;
        const r = await call("showDrill", "purge"); paintDrill(r); toast(`销毁了 ${r.removed} 张原始截图`);
      } catch (e) { toast(msg(e), true); }
    };
    $("#stDrillOpen").onclick = () => call("showDrillOpen").catch((e) => toast(msg(e), true));
  }
  const load = () => { call("settingsGet").then(paint).catch(() => {}); call("permitList").then(paintSafe).catch(() => {}); if ($("#stExp")) call("showExpMap", "list").then(paintExp).catch(() => paintExp(null)); if ($("#stDrillCard")) call("showDrill", "get").then(paintDrill).catch(() => paintDrill(null)); };
  window.addEventListener("lg-page", (e) => { if (e.detail === "xset") load(); });
  $("#stAuto").onchange = () => call("settingsSet", { autostart: $("#stAuto").checked }).then((v) => { paint(v); toast(v.autostart ? "开机会自动启动（缩在托盘里）" : "开机不自动启动了"); }).catch((e) => toast(msg(e), true));
  $("#stTray").onchange = () => call("settingsSet", { tray: $("#stTray").checked }).then((v) => { paint(v); toast(v.tray ? "关掉窗口时会留在后台，定时任务照常做" : "关掉窗口就退出（定时任务也停）"); }).catch((e) => toast(msg(e), true));
  document.querySelectorAll("[data-st-open]").forEach((b) => (b.onclick = () => call("settingsOpen", b.dataset.stOpen).catch((e) => toast(msg(e), true))));
  if ($("#stGrid")) $("#stGrid").onclick = () => window.dispatchEvent(new CustomEvent("lg-go", { detail: "settings" }));
  $("#stSite").onclick = () => call("openSite").catch(() => {});
  $("#stMove").onclick = async () => {
    try {
      const r = await call("settingsMoveData"); if (!r) return;
      $("#stDataDir").textContent = r.dataDir;
      if (r.restart) { if (confirm(r.note + "\n\n现在重启捞小智？")) call("relaunch"); } else toast(r.note);
    } catch (e) { toast(msg(e), true); }
  };
})();
