// 「上课」（捞捞PPT助手）：老师上课用的工具。现在：讲课视频；画笔投屏、扫码弹幕、上课听写、思维导图一个个接上
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#p-class")) return;
  const go = (p) => window.dispatchEvent(new CustomEvent("lg-go", { detail: p }));
  $("#clGrid").addEventListener("click", (e) => { const t = e.target.closest("[data-go]"); if (t) go(t.dataset.go); });
  // 插件页的「讲课视频」卡片、捞小智做好的 PPT 卡片上的「做成讲课视频」
  const lc = $("#lvCardGo"); if (lc) lc.onclick = () => go("lecvid");
  const pl = $("#shPptLec");
  if (pl) pl.onclick = async () => {
    let l = null; try { l = await window.lg.call("showLastPpt"); } catch (e) {}
    window.dispatchEvent(new CustomEvent("lg-lecture", { detail: l ? { file: l.file } : {} }));
  };
})();

// ---------- 画笔和投屏 ----------
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#clLive") || !window.lg) return;
  const C = (m, ...a) => window.lg.call("cls", m, ...a);
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function toast(t) { const el = document.createElement("div"); el.className = "toast bad"; el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 5000); }
  let st = null, pick = null;
  const NAMES = { mouse: "鼠标", trail: "轨迹笔", highlight: "荧光笔", pen: "画笔", eraser: "橡皮" };
  function paint(s) {
    st = s || st; if (!st) return;
    const ds = st.displays || [], proj = st.on ? st.proj : (pick != null ? pick : (ds.find((d) => !d.primary) || {}).id);
    const box = $("#clScreens"), maxW = Math.max(...ds.map((d) => d.w), 1);
    box.innerHTML = ds.length <= 1
      ? `<div class="muted small">只有一块屏（投影是「复制」模式，跟电脑上一模一样）：工具栏贴在屏幕右边，不用时缩成一小条，鼠标碰到再展开。想让工具只在老师电脑上：Win+P 选「扩展」。</div>`
      : ds.map((d) => { const w = Math.round(64 + 90 * d.w / maxW), h = Math.round(w * d.h / d.w); const isP = !d.primary && d.id === proj;
        return `<button class="cl-scr${isP ? " proj" : ""}${d.primary ? " teacher" : ""}" data-id="${d.id}" role="radio" aria-checked="${isP}" style="width:${w}px;height:${h}px" ${d.primary || st.on ? "disabled" : ""}><b>${d.primary ? "老师屏" : isP ? "投影" : "屏幕"}</b><small>${d.w}×${d.h}</small></button>`; }).join("");
    $("#clGo").textContent = st.on ? "下课" : "开始上课";
    $("#clGo").classList.toggle("primary", !st.on);
    $("#clTools").hidden = !st.on;
    $("#clTidy").disabled = st.on || ds.length <= 1;
    for (const b of document.querySelectorAll("#clTools [data-tool]")) b.classList.toggle("on", b.dataset.tool === st.tool);
    $("#clScr").textContent = st.on ? `上课中 · 现在是${NAMES[st.tool] || ""}${st.single ? " · 只有一块屏，工具栏不用时缩在右边" : " · 工具栏在老师屏右边"}` : "盖在 PowerPoint / WPS 放映上面：荧光笔、画笔、显示鼠标轨迹的笔；工具栏在老师屏上";
  }
  $("#clScreens").addEventListener("click", (e) => { const b = e.target.closest(".cl-scr"); if (!b || b.disabled) return; pick = +b.dataset.id; paint(); });
  $("#clGo").onclick = async () => {
    try { paint(st && st.on ? await C("stop") : await C("start", { proj: pick, tidy: $("#clTidy").checked })); } catch (e) { toast(msg(e)); }
  };
  $("#clTools").addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    try { paint(b.dataset.tool ? await C("tool", b.dataset.tool) : await C(b.dataset.act)); } catch (err) { toast(msg(err)); }
  });
  window.lg.on("class", paint);
  window.addEventListener("lg-page", async (e) => { if (e.detail === "class") try { paint(await C("state")); } catch (err) {} });
})();
