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
    document.querySelectorAll(".side a[data-p]").forEach((a) => a.classList.toggle("on", a.dataset.p === p || (p === "lecvid" && a.dataset.p === "plugins") || (p === "mindmap" && a.dataset.p === "class")));
    window.dispatchEvent(new CustomEvent("lg-page", { detail: p }));
  };
  document.querySelectorAll(".side a[data-p]").forEach((a) => (a.onclick = () => go(a.dataset.p)));
  const back = document.createElement("button"); back.className = "btn small"; back.textContent = "← 回到对话"; back.style.marginLeft = "12px"; back.onclick = () => go("show");
  for (const id of ["#p-plugins h2", "#p-xset h2", "#p-tasks h2", "#p-class h2"]) { const h2 = $(id); if (h2) { const b = back.cloneNode(true); b.onclick = () => go("show"); h2.appendChild(b); } }
  window.addEventListener("lg-go", (e) => go(e.detail));
})();
