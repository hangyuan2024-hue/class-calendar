// PPT 讲课（原来的捞捞PPT助手）：界面由主进程用 WebContentsView 放在 #pptHost 这一块上；换到别的页就藏起来
//   捞小智电脑版（xz）和合进捞捞算力的捞小智（app）都用这一份；主进程那边是 pptLayout
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#pptHost") || !window.lg) return;
  let page = "show";
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  function layout() {
    const h = $("#pptHost");
    if (page !== "ppt") { window.lg.call("pptLayout", { show: false }).catch(() => {}); return; }
    const r = h.getBoundingClientRect();
    window.lg.call("pptLayout", { show: true, x: r.left, y: r.top, w: r.width, h: r.height }).catch((e) => { h.innerHTML = '<div class="muted">PPT 讲课打不开：' + msg(e).replace(/[<>&]/g, "") + "</div>"; });
  }
  window.addEventListener("lg-page", (e) => { const was = page; page = e.detail; if (page === "ppt" || was === "ppt") layout(); });
  if (window.ResizeObserver) new ResizeObserver(() => { if (page === "ppt") layout(); }).observe($("#pptHost"));
  window.addEventListener("resize", () => { if (page === "ppt") layout(); });
  // PPT 讲课那边要回到对话
  window.lg.on("show", (e) => { if (e && e.type === "go" && e.page) window.dispatchEvent(new CustomEvent("lg-go", { detail: e.page })); });
})();
