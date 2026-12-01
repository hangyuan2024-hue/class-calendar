// 上课工具栏（在老师那块屏上）。只有一块屏的时候投影也看得见它：不用就缩成屏幕边上的一小条，碰一下展开
(function () {
  "use strict";
  const bridge = window.cls || { send() {}, on() {} };
  const $$ = (s) => [...document.querySelectorAll(s)];
  let st = { tool: "mouse", color: "#ff3b30", single: false }, idle = null;
  function paint() {
    for (const b of $$("[data-tool]")) b.classList.toggle("on", b.dataset.tool === st.tool);
    for (const b of $$("[data-color]")) b.classList.toggle("on", b.dataset.color === st.color);
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.tool) bridge.send({ t: "tool", tool: b.dataset.tool });
    else if (b.dataset.color) bridge.send({ t: "tool", color: b.dataset.color, tool: st.tool === "mouse" || st.tool === "eraser" ? "pen" : st.tool });   // 点颜色就是要画
    else if (b.dataset.act) bridge.send({ t: b.dataset.act });
  });
  const later = () => { clearTimeout(idle); if (st.single) idle = setTimeout(() => bridge.send({ t: "idle" }), 2500); };
  document.getElementById("tab").addEventListener("mouseenter", () => bridge.send({ t: "expand" }));
  document.addEventListener("mouseenter", () => clearTimeout(idle));
  document.addEventListener("mouseleave", later);
  bridge.on((m) => {
    if (!m) return;
    if (m.t === "state") { st = { ...st, ...m }; paint(); }
    if (m.t === "collapsed") { document.body.classList.toggle("collapsed", !!m.v); if (!m.v) later(); }
  });
  paint();
  bridge.send({ t: "hello" });
})();
