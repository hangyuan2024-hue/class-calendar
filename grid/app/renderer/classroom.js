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
