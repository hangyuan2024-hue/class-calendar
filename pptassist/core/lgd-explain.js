// 通话字典 lg-dict 2.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 讲给人听（也是喂给模型、记进样本的字典语）：条件、[描述]、一个动作、一个任务
"use strict";
const V = require("./lgd-vocab");
const C = V.DATA.core;
const cn = (list, id) => { const w = list.find((x) => x.id === id); return w ? [].concat(w.cn)[0] : id; };
function target(t) {
  if (!t) return "";
  let s = t.desc ? `[${t.desc}]` : "";
  if (t.text) s += t.text.is != null ? `（写着「${t.text.is}」）` : t.text.has != null ? `（含「${t.text.has}」）` : `（像 /${t.text.re}/）`;
  if (t.states && t.states.length) s += "（" + t.states.map((x) => cn(C.states, x)).join("、") + "）";
  if (t.nth) s = (t.nth > 0 ? `第 ${t.nth} 个` : t.nth === -1 ? "最后一个" : `倒数第 ${-t.nth} 个`) + s;
  return s || "？";
}
function cond(c) {
  if (!c) return "";
  switch (c.c) {
    case "appear": return `出现${target(c.target)}`;
    case "gone": return `${target(c.target)}没了`;
    case "text": return `屏幕上有「${c.text}」`;
    case "title": return `窗口标题有「${c.text}」`;
    case "becomes": return `${target(c.target)}变成${cn(C.states, c.state)}`;
    case "focused": return c.target ? `${target(c.target)}能打字了` : "能打字了";
    case "overlay": return "有弹窗";
    case "sound": return c.app ? `「${c.app}」有声音` : "有声音";
    case "silent": return c.app ? `「${c.app}」没声音` : "没声音";
    case "music": return c.app ? `「${c.app}」在放音乐` : "在放音乐";
    case "settled": return "画面停下来";
    case "changed": return "画面有反应";
    case "value": return `${target(c.target)}的值 ${c.op} ${c.value}`;
    case "not": return c.not && c.not.c === "overlay" ? "没有弹窗" : "不是「" + cond(c.not) + "」";
    case "and": return (c.all || []).map(cond).join("，而且");
    case "or": return (c.any || []).map(cond).join("，或者");
    default: return c.c;
  }
}
// 一个动作 → 一行字典语（给模型看的「最近 3 下」、意图层、微调样本）。mask：打的字只记几个字
const VERB = { click: "点", double: "双击", right: "右键", drag: "拖", keys: "按", type: "输入", scroll: "滚", wait: "等" };
const DIR = { up: "上", down: "下", left: "左", right: "右" };
function ref(id, label) { return (id != null ? `#${id}` : "") + (label ? `「${String(label).slice(0, 16)}」` : "") || "（那里）"; }
function action(a, o = {}) {
  if (!a) return "";
  if (a.done) return "GOAL_DONE" + (a.text ? ` "${a.text}"` : "");
  if (a.dismiss) return "DISMISS_MODAL";
  switch (a.prim) {
    case "click": case "double": case "right": return `${VERB[a.prim]} ${ref(a.id, a.label)}`;
    case "drag": return `拖 ${ref(a.id, a.label)} 到 ${ref(a.id2, a.label2)}`;
    case "keys": return `按 ${a.keys}`;
    case "type": return o.mask ? `输入 <${[...String(a.text || "")].length} 字>` : `输入 "${a.text}"`;
    case "scroll": return `滚 ${DIR[a.dir] || "下"}${a.n ? " " + a.n : ""}`;
    case "wait": return `等${a.sec && a.sec !== 1 ? " " + a.sec + " 秒" : ""}`;
    default: return String(a.prim || "?");
  }
}
function task(t) {
  if (!t) return "";
  return [`要做到：${t.goal}`, t.scope ? `在：${t.scope}` : "", t.done ? `做到了就是：${cond(t.done)}` : "做到了：本机小模型说 GOAL_DONE"].filter(Boolean).join("\n");
}
module.exports = { target, cond, action, task, VERB };
