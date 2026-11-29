// 照片预览：对话里、附件栏里的图片（class="zoom"，还有回答里的图）点一下看大图
//   ← → 换同一组里的上一张 / 下一张，滚轮放大缩小，拖着挪，双击回到合适大小，Esc 或点空白处关掉
(function () {
  "use strict";
  const SEL = "img.zoom, .sh-msg.bot .t img, .sh-shot img";
  let box = null, list = [], i = 0, k = 1, dx = 0, dy = 0, drag = null;
  function build() {
    box = document.createElement("div");
    box.className = "lbx"; box.hidden = true; box.setAttribute("role", "dialog"); box.setAttribute("aria-label", "看大图");
    box.innerHTML = '<img alt=""><button class="lbx-x" aria-label="关掉">×</button><button class="lbx-p" aria-label="上一张">‹</button><button class="lbx-n" aria-label="下一张">›</button><div class="lbx-c"></div>';
    document.body.appendChild(box);
    const img = box.querySelector("img");
    box.addEventListener("click", (e) => { if (e.target === box || e.target.classList.contains("lbx-x")) close(); });
    box.querySelector(".lbx-p").onclick = () => show(i - 1);
    box.querySelector(".lbx-n").onclick = () => show(i + 1);
    box.addEventListener("wheel", (e) => { e.preventDefault(); k = Math.min(8, Math.max(0.2, k * (e.deltaY < 0 ? 1.15 : 1 / 1.15))); paint(); }, { passive: false });
    img.addEventListener("dblclick", () => { k = 1; dx = dy = 0; paint(); });
    img.addEventListener("pointerdown", (e) => { drag = { x: e.clientX - dx, y: e.clientY - dy }; img.setPointerCapture(e.pointerId); e.preventDefault(); });
    img.addEventListener("pointermove", (e) => { if (!drag) return; dx = e.clientX - drag.x; dy = e.clientY - drag.y; paint(); });
    img.addEventListener("pointerup", () => (drag = null));
    document.addEventListener("keydown", (e) => {
      if (!box || box.hidden) return;
      if (e.key === "Escape") close(); else if (e.key === "ArrowLeft") show(i - 1); else if (e.key === "ArrowRight") show(i + 1);
    });
  }
  function paint() { box.querySelector("img").style.transform = `translate(${dx}px, ${dy}px) scale(${k})`; }
  function show(n) {
    if (!list.length) return;
    i = (n + list.length) % list.length; k = 1; dx = dy = 0;
    const img = box.querySelector("img");
    img.src = list[i].src; img.alt = list[i].alt || "";
    box.querySelector(".lbx-c").textContent = (list[i].alt ? list[i].alt + "　" : "") + (list.length > 1 ? `${i + 1} / ${list.length}` : "");
    box.querySelector(".lbx-p").hidden = box.querySelector(".lbx-n").hidden = list.length < 2;
    paint();
  }
  function open(img) {
    if (!box) build();
    // 同一组：同一条消息 / 附件栏里的图
    const grp = img.closest(".sh-msg, .sh-atts, .sh-shot") || document.body;
    list = [...grp.querySelectorAll(SEL)].filter((x) => x.src);
    if (!list.length) list = [img];
    box.hidden = false; document.body.classList.add("lbx-on");
    show(Math.max(0, list.indexOf(img)));
  }
  function close() { if (box) { box.hidden = true; box.querySelector("img").src = ""; } document.body.classList.remove("lbx-on"); }
  document.addEventListener("click", (e) => {
    const img = e.target.closest && e.target.closest(SEL);
    if (!img || e.target.closest(".lbx")) return;
    if (img.closest("a[href]") && !img.classList.contains("zoom")) return;   // 网页卡片里的图：点开的是网页
    e.preventDefault(); e.stopPropagation(); open(img);
  }, true);
  window.LaoLightbox = { open, close };
})();
