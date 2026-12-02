// 操作电脑之前问一句（主进程 core/permit.js 发来 { type: "permit", id, kind, label, title, detail, code, who }）
//   不弹窗、不挡对话：一条横条贴在输入框上面；允许这一次 / 30 分钟都允许 / 始终允许（设置 → 安全里能改回来）/ 不允许
//   几个一起来就排队，一个一个问
(function () {
  "use strict";
  if (!window.lg) return;
  const q = [];
  let bar = null, cur = null;
  function build() {
    bar = document.createElement("div");
    bar.className = "pm-bar"; bar.hidden = true;
    bar.setAttribute("role", "region"); bar.setAttribute("aria-label", "捞小智想操作电脑，等你确认");
    bar.innerHTML = `<div class="pm-row"><span class="pm-ico" aria-hidden="true">!</span>
        <div class="pm-txt"><b class="pm-t" aria-live="polite"></b><small class="pm-w"></small></div>
        <div class="pm-btns">
          <button class="btn small primary" data-c="once">允许这一次</button>
          <button class="btn small" data-c="session" title="接下来 30 分钟里这一类不再问">30 分钟内都允许</button>
          <button class="btn small ghost" data-c="always" title="以后这一类不再问（设置 → 安全里能改回来）">始终允许</button>
          <button class="btn small ghost" data-c="deny">不允许</button>
        </div></div>
      <details class="pm-code" hidden><summary>看要执行的代码</summary><pre></pre></details>`;
    // 贴在输入框上面（捞小智 / 成品展示都有 #shComposer）；找不到就放在页面底部
    const comp = document.getElementById("shComposer");
    if (comp && comp.parentNode) comp.parentNode.insertBefore(bar, comp); else document.body.appendChild(bar);
    bar.addEventListener("click", (e) => { const b = e.target.closest("button[data-c]"); if (b) reply(b.dataset.c); });
    bar.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); reply("deny"); } });
  }
  function show() {
    if (cur || !q.length) return;
    if (!bar) build();
    cur = q.shift();
    bar.querySelector(".pm-t").textContent = (cur.who && cur.who !== "捞小智" ? "" : "捞小智想") + cur.title + (q.length ? `（还有 ${q.length} 个等着）` : "");
    bar.querySelector(".pm-w").textContent = [cur.detail, `这一类：${cur.label}`].filter(Boolean).join(" · ");
    const c = bar.querySelector(".pm-code"); c.hidden = !cur.code; c.open = cur.kind === "cmd"; c.querySelector("pre").textContent = cur.code || "";   // 命令：原文直接摊开给你看
    c.querySelector("summary").textContent = cur.kind === "cmd" ? "要执行的命令 / 要写的内容" : "看要执行的代码";
    // 要小心的（删一大片、改系统）：只能「允许这一次」或「不允许」
    bar.classList.toggle("pm-strict", !!cur.strict);
    for (const k of ["session", "always"]) bar.querySelector(`[data-c="${k}"]`).hidden = !!cur.strict;
    if (cur.strict) bar.querySelector(".pm-w").textContent = "这条会删东西或改系统设置，请看清楚再允许 · " + bar.querySelector(".pm-w").textContent;
    bar.hidden = false;
    // 不抢输入框的焦点；正在打字的话不打断
    const a = document.activeElement;
    if (!a || a === document.body) bar.querySelector('[data-c="once"]').focus({ preventScroll: true });
  }
  function reply(choice) {
    if (!cur) return;
    const id = cur.id; cur = null; bar.hidden = true;
    window.lg.call("showPermit", id, choice).catch(() => {});
    show();
  }
  window.lg.on("show", (e) => { if (e && e.type === "permit") { q.push(e); show(); } });
})();
