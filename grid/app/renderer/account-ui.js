// 账号：左下角一行（谁登录了）+ 设置最上面的账号卡片
//   两种账号互不影响：捞捞课程表账号（老师 / 管理员 / 测试员，云端做形象、捞捞内置 DeepSeek）、捞捞算力的密钥（这台电脑参与算力）
//   登录、退出以后发 lg-account 事件，形象卡片等跟着刷新；形象卡片里登录了也发这个事件，这里跟着刷新
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#stAcct")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const msgOf = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '\w+': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return; el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), err ? 6000 : 3500); };
  const GRID_ROLE = { admin: "管理员", member: "成员" };
  let A = null, busy = false;

  function paint() {
    if (!A) return;
    const c = A.cal, g = A.grid;
    // 左下角
    const nav = $("#navAcct");
    nav.classList.toggle("in", !!(c || g));
    $("#navAcctName").textContent = c ? c.name || c.account : g ? g.member || "已加入捞捞算力" : "登录";
    $("#navAcctSub").textContent = c && g ? `课程表 · ${c.roleName}｜捞捞算力` : c ? `捞捞课程表 · ${c.roleName}` : g ? `捞捞算力 · ${g.device}` : "用捞捞课程表账号";
    nav.title = c || g ? "账号：" + [c && `捞捞课程表 ${c.name}（${c.account}，${c.roleName}）`, g && `捞捞算力 ${g.member}（${g.device}）`].filter(Boolean).join("；") : "还没登录：点这里用捞捞课程表账号登录";
    // 课程表
    $("#acCalIn").hidden = !!c; $("#acCalOn").hidden = !c;
    $("#acCalNow").textContent = c ? "已登录" : "没登录";
    if (c) { $("#acCalName").textContent = `${c.name || c.account}（${c.roleName}）`; $("#acCalMeta").textContent = `账号 ${c.account}${c.at ? " · " + new Date(c.at).toLocaleDateString() + " 登录" : ""} · 每 7 天要重新登录一次`; }
    $("#acCalGo").disabled = busy; $("#acCalOut").disabled = busy;
    // 捞捞算力
    $("#acGridOff").hidden = !!g; $("#acGridOn").hidden = !g;
    $("#acGridNow").textContent = g ? "已加入" : "没加入";
    if (g) { $("#acGridName").textContent = `${g.member || "成员"}（${GRID_ROLE[g.role] || "成员"}）`; $("#acGridMeta").textContent = `这台电脑：${g.device}${g.server ? " · 调度中心 " + g.server : ""}`; }
    // 每样东西用哪个身份
    const u = A.use || {};
    const calTxt = c ? `捞捞课程表账号（${c.name || c.account}）` : "";
    const gridTxt = g ? `捞捞算力（${g.member || "这台电脑"}）` : "";
    const rows = [
      ["捞捞内置 DeepSeek", u.llm === "grid" ? gridTxt + (c ? "；课程表账号备用" : "") : u.llm === "cal" ? calTxt : null, "登录任意一个就能用；也可以在下面「大脑」里填自己的 Key"],
      ["云端做形象", u.avatar === "cal" ? calTxt : u.avatar === "grid" ? gridTxt + "（管理员）" : null, g ? "只给老师用：要用捞捞课程表的老师账号登录（只加入捞捞算力不够）" : "只给老师用：要用捞捞课程表的老师账号登录"],
      ["参与算力（训练模型）", u.grid === "grid" ? gridTxt : null, "要管理员给的密钥；课程表账号不参与算力"],
    ];
    $("#acUse").innerHTML = rows.map(([k, v, no]) => `<b>${esc(k)}</b><span${v ? "" : ' class="no"'}>${esc(v || "用不了：" + no)}</span>`).join("");
  }
  async function refresh() { try { A = await call("account"); paint(); } catch (e) {} }
  const changed = () => window.dispatchEvent(new CustomEvent("lg-account"));
  async function act(fn, ok) {
    if (busy) return; busy = true; paint();
    try { A = await fn(); if (ok) toast(ok(A)); changed(); } catch (e) { toast(msgOf(e), true); }
    finally { busy = false; paint(); }
  }
  $("#acCalGo").onclick = () => act(async () => { const r = await call("accountCalLogin", $("#acCalAcct").value, $("#acCalPw").value); $("#acCalPw").value = ""; return r; }, (r) => `登录好了：${r.cal.name}（${r.cal.roleName}）`);
  $("#acCalPw").onkeydown = (e) => { if (e.key === "Enter") $("#acCalGo").click(); };
  $("#acCalOut").onclick = () => act(() => call("accountCalLogout"), () => "退出了捞捞课程表账号（捞捞算力不受影响）");
  $("#acGridJoin").onclick = () => { const b = $("#navJoin"); if (b) b.click(); };
  $("#acGridSet").onclick = () => window.dispatchEvent(new CustomEvent("lg-go", { detail: "settings" }));
  // 左下角「账号」：打开设置、滚到账号卡片；只亮它自己（它和「设置」进的是同一页）
  let viaAcct = false;
  const mark = () => { $("#navAcct").classList.toggle("on", viaAcct); $("#navSettings").classList.toggle("on", !viaAcct); };
  $("#navAcct").onclick = () => {
    viaAcct = true; window.dispatchEvent(new CustomEvent("lg-go", { detail: "xset" })); mark();
    requestAnimationFrame(() => { const el = $("#stAcctSec"); if (el && el.scrollIntoView) el.scrollIntoView({ block: "start" }); });
    if (!A || !A.cal) setTimeout(() => { const i = $("#acCalAcct"); if (i && !$("#acCalIn").hidden) i.focus(); }, 60);
  };
  $("#navSettings").addEventListener("click", () => { viaAcct = false; mark(); });
  window.addEventListener("lg-page", (e) => { if (e.detail === "xset") { refresh(); requestAnimationFrame(mark); } else viaAcct = false; });
  window.addEventListener("lg-account-changed", refresh);   // 形象卡片里登录 / 退出了
  if (window.lg.on) window.lg.on("kicked", refresh);       // 被移出捞捞算力
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
  $("#jBack") && $("#jBack").addEventListener("click", refresh);
  refresh();
})();
