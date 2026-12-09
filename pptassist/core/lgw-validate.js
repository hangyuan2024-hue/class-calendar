// 世界引擎 lg-world 1.1.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
"use strict";
// 核对一份快照、一条变化是不是合 lg.world/1 的约定。使用方拿它把关，引擎自己的测试也用它——
// 接口说定了不改，就靠这个守住。回 [] 是合格；否则是一条条说哪里不对。
const { KINDS, OPS } = require("./lgw-vocab");

const isInt = (v) => Number.isInteger(v);
const isBox = (b) => b && isInt(b.x) && isInt(b.y) && isInt(b.w) && isInt(b.h) && b.w >= 0 && b.h >= 0;
const isRGB = (c) => Array.isArray(c) && c.length === 3 && c.every((v) => isInt(v) && v >= 0 && v <= 255);

function validateEntity(e, where = "entity") {
  const bad = [], need = (ok, msg) => { if (!ok) bad.push(where + "#" + (e && e.id) + "：" + msg); };
  need(e && typeof e === "object", "不是对象");
  if (!e || typeof e !== "object") return bad;
  need(isInt(e.id) && e.id > 0, "id 要是正整数");
  need(KINDS.includes(e.kind), "kind 不在词表里：" + e.kind);
  need(isBox(e.box), "box 要是整数的 {x,y,w,h}");
  need(e.parent === undefined || isInt(e.parent), "parent 要是整数");
  need(e.role === undefined || typeof e.role === "string", "role 要是字符串");
  need(e.name === undefined || typeof e.name === "string", "name 要是字符串");
  need(Array.isArray(e.src) && e.src.length > 0 && e.src.every((s) => typeof s === "string"), "src 要是非空字符串数组");
  need(typeof e.conf === "number" && e.conf >= 0 && e.conf <= 1, "conf 在 0..1");
  for (const k of ["born", "seen", "changed"]) need(typeof e[k] === "number", k + " 要是毫秒数");
  const st = e.style;
  if (st !== undefined) {
    need(typeof st === "object", "style 要是对象");
    if (st) {
      for (const k of ["fill", "ink", "accent"]) need(st[k] === undefined || isRGB(st[k]), "style." + k + " 要是 [r,g,b]");
      need(st.border === undefined || (isRGB(st.border.color) && isInt(st.border.width)), "style.border 要是 {color,width}");
      need(st.gradient === undefined || (["v", "h"].includes(st.gradient.dir) && isRGB(st.gradient.from) && isRGB(st.gradient.to)), "style.gradient 要是 {dir,from,to}");
      need(st.shape === undefined || ["rect", "round", "pill", "circle"].includes(st.shape), "style.shape 不对：" + st.shape);
      need(st.density === undefined || (st.density >= 0 && st.density <= 1), "style.density 在 0..1");
    }
  }
  if (e.text !== undefined) need(e.text && (e.text.value === undefined || e.text.value === null || typeof e.text.value === "string") && typeof e.text.size === "number", "text 要是 {value,size,lines}");
  if (e.look !== undefined) need(e.look && (e.look.hash === null || e.look.hash === undefined || /^[0-9a-f]{16}$/.test(e.look.hash)), "look.hash 要是 16 位十六进制");
  if (e.look && e.look.thumb) need(isInt(e.look.thumb.w) && isInt(e.look.thumb.h) && typeof e.look.thumb.rgb === "string", "look.thumb 要是 {w,h,rgb}");
  if (e.value !== undefined) need(typeof e.value === "number" && e.value >= 0 && e.value <= 1, "value 在 0..1");
  if (e.state !== undefined) need(e.state && typeof e.state === "object", "state 要是对象");
  if (e.motion !== undefined) need(e.motion && typeof e.motion.moving === "boolean" && typeof e.motion.vx === "number" && typeof e.motion.vy === "number", "motion 要有 moving、vx、vy");
  if (e.anim !== undefined) need(e.anim && typeof e.anim.kind === "string" && typeof e.anim.active === "boolean", "anim 要有 kind、active");
  if (e.flow !== undefined) need(e.flow && typeof e.flow.kind === "string" && typeof e.flow.since === "number", "flow 要有 kind、since");
  if (e.physics !== undefined) need(e.physics && typeof e.physics === "object", "physics 要是对象");
  if (e.ext !== undefined) need(e.ext && typeof e.ext === "object", "ext 要是对象");
  return bad;
}

function validate(w) {
  const bad = [];
  if (!w || w.schema !== "lg.world/1") return ["schema 要是 lg.world/1"];
  if (!isInt(w.seq) || w.seq < 0) bad.push("seq 要是非负整数");
  if (!w.screen || !isInt(w.screen.w) || !isInt(w.screen.h)) bad.push("screen 要是 {w,h}");
  if (!Array.isArray(w.entities)) return bad.concat("entities 要是数组");
  const ids = new Set();
  for (const e of w.entities) { bad.push(...validateEntity(e)); if (ids.has(e.id)) bad.push("id 重复：" + e.id); ids.add(e.id); }
  if (!ids.has(1) || w.entities.find((e) => e.id === 1).kind !== "screen") bad.push("要有 id 1 的 screen");
  for (const e of w.entities) if (e.parent && !ids.has(e.parent)) bad.push("#" + e.id + " 的 parent " + e.parent + " 不存在");
  if (!Array.isArray(w.sounds)) bad.push("sounds 要是数组");
  return bad;
}

function validateChange(c) {
  const bad = [];
  if (!OPS.includes(c.op)) bad.push("op 不在词表里：" + c.op);
  if (!isInt(c.seq)) bad.push("seq 要是整数");
  if (typeof c.t !== "number") bad.push("t 要是毫秒数");
  if (c.op === "sound") { if (!["start", "stop"].includes(c.kind) || typeof c.source !== "string") bad.push("sound 要有 kind（start/stop）和 source"); }
  else if (!isInt(c.id)) bad.push("id 要是整数");
  if ((c.op === "update" || c.op === "move") && !(Array.isArray(c.fields) && c.fields.length)) bad.push(c.op + " 要带 fields");
  return bad;
}

module.exports = { validate, validateEntity, validateChange };
