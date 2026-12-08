// 通话字典 lg-dict 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 讲给人听：程序 → 一行一句的中文（操控台、意图层上给用户看「它打算怎么做」）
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
    case "not": return "不是「" + cond(c.not) + "」";
    case "and": return c.all.map(cond).join("，而且");
    case "or": return c.any.map(cond).join("，或者");
    default: return c.c;
  }
}
function step(s) {
  const tail = () => (s.expect ? ` → 要看到：${cond(s.expect)}${s.timeout ? `（最多 ${s.timeout} 秒）` : ""}` : "") + (s.risk === "high" ? " ⚠ 要确认" : "") + (s.as ? `，记作 ${s.as}` : "");
  switch (s.do) {
    case "open": return `打开「${s.app}」` + tail();
    case "focus": return `切到「${s.app}」` + tail();
    case "click": return `点 ${target(s.target)}` + tail();
    case "double": return `双击 ${target(s.target)}` + tail();
    case "right": return `右键点 ${target(s.target)}` + tail();
    case "drag": return `把 ${target(s.target)} 拖到 ${target(s.to)}` + tail();
    case "type": return (s.into ? `在 ${target(s.into)} 里` : "") + `打「${s.text}」` + (s.enter ? "，回车" : "") + tail();
    case "keys": return `按 ${s.keys}${s.times > 1 ? ` ${s.times} 次` : ""}` + tail();
    case "scroll": return `往${{ up: "上", down: "下", left: "左", right: "右" }[s.dir] || "下"}滚${s.target ? `（在 ${target(s.target)}）` : ""}${s.until ? `，直到${cond(s.until)}` : ""}` + tail();
    case "wait": return s.seconds ? `等 ${s.seconds} 秒` : `等到${cond(s.until)}${s.timeout ? `（最多 ${s.timeout} 秒）` : ""}`;
    case "do": return `让本地模型看着画面做：[${s.goal}]${s.max ? `（最多 ${s.max} 下）` : ""}` + tail();
    case "check": return `确认：${cond(s.cond)}`;
    case "read": return `读出 ${target(s.target)} 上的字` + tail();
    case "say": return `告诉你：「${s.text || ""}」`;
    case "ask": return `问你：「${s.text || ""}」${s.choices ? "（" + s.choices.join(" / ") + "）" : ""}`;
    case "stop": return `结束${s.text ? `：${s.text}` : ""}`;
    default: return JSON.stringify(s);
  }
}
function lines(steps, ind = "") {
  const out = [];
  for (const s of steps || []) {
    if (s.if) { out.push(`${ind}如果${cond(s.if)}：`); out.push(...lines(s.then, ind + "  ")); if (s.else) { out.push(`${ind}不然：`); out.push(...lines(s.else, ind + "  ")); } continue; }
    if (s.repeat) { out.push(`${ind}重复（最多 ${s.max} 次${s.until ? `，直到${cond(s.until)}` : ""}）：`); out.push(...lines(s.repeat, ind + "  ")); continue; }
    if (s.try) { s.try.forEach((alt, k) => { out.push(`${ind}${k ? "不行就换：" : "先试："}`); out.push(...lines(alt, ind + "  ")); }); continue; }
    if (s.par) { out.push(`${ind}同时做：`); for (const l of s.par) { out.push(`${ind}  线「${l.lane}」${l.app ? `（${l.app}）` : ""}：`); out.push(...lines(l.steps, ind + "    ")); } continue; }
    out.push(ind + step(s) + (s.else ? `；不行就：${s.else.map(step).join("；")}` : ""));
  }
  return out;
}
function explain(prog) { let k = 0; return (prog.goal ? [`要做的事：${prog.goal}`] : []).concat(lines(prog.steps).map((l) => (/^\s|^(不然|不行就换)/.test(l) ? l : `${++k}. ${l}`))).join("\n"); }
module.exports = { explain, step, target, cond, lines };
