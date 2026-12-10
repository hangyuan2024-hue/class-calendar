// 世界引擎 lg-world 1.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 作用：从结构推这个东西是干什么的（按钮、输入框、开关、勾选框、进度条、列表项、标题、侧栏……）。
// 只看形状、颜色、大小、谁装着谁、和兄弟怎么排——这些规则对绝大多数界面成立，认不准的留给无障碍信息或识别器覆盖：
// role 一旦来自无障碍树或识别器（src 里有），这里不再改它。
const { luma } = require("./lgw-util");

const sat = (c) => (c ? Math.max(...c) - Math.min(...c) : 0);

function inferRoles(list, byId, screen) {
  const kids = new Map();
  for (const e of list) { if (!e.parent) continue; let a = kids.get(e.parent); if (!a) kids.set(e.parent, (a = [])); a.push(e); }
  const texts = list.filter((e) => e.kind === "text");
  const hs = texts.map((e) => e.box.h).sort((a, b) => a - b), medH = hs.length ? hs[hs.length >> 1] : 14;
  const set = (e, role, conf, extra) => {
    if (e._roleFixed) return;
    if (e.role !== role) e.role = role;
    e.roleConf = conf;
    if (extra) Object.assign(e, extra);
  };
  for (const e of list) {
    const ch = kids.get(e.id) || [], b = e.box, par = byId.get(e.parent);
    if (e.kind === "line") { set(e, b.w <= 3 && b.h <= 40 && par && (par.role === "input" || par.role === "editor") ? "caret" : "separator", 0.8); continue; }
    if (e.kind === "control") {
      if (!e.style || !e.style.fill) continue;              // 只有无障碍信息、没看到样子的：作用以无障碍树为准
      const st = e.style || {}, tx = ch.filter((c) => c.kind === "text"), ic = ch.filter((c) => c.kind === "icon");
      if (e.value != null) { set(e, ch.some((c) => c.kind === "icon" && c.style && c.style.shape === "circle") ? "slider" : "progress", 0.85); continue; }
      if (st.shape === "pill" && b.h <= 40 && b.w >= 1.4 * b.h && b.w <= 3.2 * b.h && ic.length === 1 && ic[0].style.shape === "circle") {
        const on = ic[0].box.x + ic[0].box.w / 2 > b.x + b.w / 2;
        set(e, "toggle", 0.9); e.state = { ...(e.state || {}), checked: on };
        set(ic[0], "knob", 0.9);
        continue;
      }
      if (b.w <= 26 && b.h <= 26 && Math.abs(b.w - b.h) <= 3 && !tx.length) {
        set(e, st.shape === "circle" ? "radio" : "checkbox", 0.75); e.state = { ...(e.state || {}), checked: !st.border && (sat(st.fill) > 60 || luma(st.fill) < 120) };
        continue;
      }
      if (st.border && b.w >= 3 * b.h && b.h <= 64 && luma(st.fill) >= 200 && tx.length <= 1 && (!tx.length || tx[0].box.x - b.x < 0.3 * b.w)) {
        set(e, "input", 0.8);
        if (tx.length && tx[0].style && Math.abs(luma(tx[0].style.ink) - luma(st.fill)) < 110) { set(tx[0], "placeholder", 0.7); e.state = { ...(e.state || {}), empty: true }; }
        else e.state = { ...(e.state || {}), empty: !tx.length };
        continue;
      }
      if (b.h >= 16 && b.h <= 72 && b.w <= 480 && (tx.length || ic.length) && ch.length <= 4) {
        set(e, "button", 0.75);
        for (const c of tx.concat(ic)) set(c, "label", 0.75);
        continue;
      }
      if (b.h >= 16 && b.h <= 72 && b.w <= 96 && !ch.length) { set(e, "button", 0.5); continue; }
      set(e, ch.length >= 3 ? "card" : "shape", 0.4);
      continue;
    }
    if (e.kind === "panel") {
      const W = screen.w, H = screen.h;
      if (b.x <= 2 && b.h >= 0.6 * H && b.w <= 0.3 * W) set(e, "sidebar", 0.7);
      else if (b.y <= 2 && b.h <= 96 && b.w >= 0.4 * W) set(e, "header", 0.6);
      else if (b.y + b.h >= H - 2 && b.h <= 120 && b.w >= 0.4 * W) set(e, "footer", 0.6);
      else set(e, list_(ch) ? "list" : "panel", list_(ch) ? 0.7 : 0.4);
      continue;
    }
    if (e.kind === "text") {
      if (e.role === "label" || e.role === "placeholder") continue;
      if (e.box.h >= 1.4 * medH) set(e, "title", 0.7);
      else if (par && par.role === "list") set(e, "listitem", 0.6);
      else if (e.style && sat(e.style.ink) > 90 && e.style.ink[2] > e.style.ink[0] + 40) set(e, "link", 0.5);
      else set(e, "text", 0.5);
      continue;
    }
    if (e.kind === "icon") { if (!["label", "knob"].includes(e.role)) set(e, "icon", 0.5); continue; }
    if (e.kind === "image") { set(e, e.anim && e.anim.kind === "video" ? "video" : "image", 0.6); continue; }
  }
  // 列表：装着三行以上等间距、结构一样的东西
  function list_(ch) {
    const rows = ch.filter((c) => c.kind === "text" || c.kind === "icon").map((c) => Math.round(c.box.y + c.box.h / 2)).sort((a, b) => a - b);
    const bands = [];
    for (const y of rows) if (!bands.length || y - bands[bands.length - 1] > 6) bands.push(y);
    if (bands.length < 3) return false;
    const d = bands.slice(1).map((y, i) => y - bands[i]), m = d.slice().sort((a, b) => a - b)[d.length >> 1];
    return d.filter((x) => Math.abs(x - m) <= 3).length >= 0.7 * d.length;
  }
}

// 名字：控件的名字是它里面的字（认出来了的话）
function nameOf(e, kids) {
  if (e.text && e.text.value) return e.text.value;
  const t = (kids || []).filter((c) => c.text && c.text.value).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x).map((c) => c.text.value);
  return t.length ? t.join(" ").slice(0, 120) : null;
}

module.exports = { inferRoles, nameOf };
