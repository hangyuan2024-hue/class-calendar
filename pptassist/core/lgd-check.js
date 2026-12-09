// 通话字典 lg-dict 2.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 校验：任务里的条件（done_condition）、[描述] 写得对不对。只看字典里有没有这些词，不看任何软件
"use strict";
const V = require("./lgd-vocab");
const C = V.DATA.core;
const LIMIT = { goal: 300, scope: 60, desc: 120, text: 200, depth: 8 };
const COND_IDS = new Set([...C.conds.map((c) => c.id), "and", "or", "not"]);
const STATE_IDS = new Set(C.states.map((s) => s.id));

function checkTarget(t, path, out) {
  if (!t || typeof t !== "object") { out.push({ path, msg: "要写 [描述] 或者 \"写着的字\"" }); return; }
  if (!t.desc && !t.text) out.push({ path, msg: "要写 [描述] 或者 \"写着的字\"" });
  if (t.desc && String(t.desc).length > LIMIT.desc) out.push({ path, msg: "描述太长" });
  for (const s of t.states || []) if (!STATE_IDS.has(s)) out.push({ path, msg: "字典里没有这个状态：" + s });
}
// 条件 → 错误列表（空的就是对的）
function checkCond(c, path = "done_condition", depth = 0) {
  const out = [];
  if (!c || typeof c !== "object") return [{ path, msg: "条件要是字典里的条件" }];
  if (depth > LIMIT.depth) return [{ path, msg: "条件套得太深" }];
  if (!COND_IDS.has(c.c)) return [{ path, msg: "字典里没有这个条件：" + c.c }];
  switch (c.c) {
    case "appear": case "gone": case "value": checkTarget(c.target, path, out); break;
    case "becomes": checkTarget(c.target, path, out); if (!STATE_IDS.has(c.state)) out.push({ path, msg: "「变成」后面要是一个状态词" }); break;
    case "focused": if (c.target) checkTarget(c.target, path, out); break;
    case "text": case "title": if (!c.text || String(c.text).length > LIMIT.text) out.push({ path, msg: "要写引号里的字（不太长）" }); break;
    case "not": out.push(...checkCond(c.not, path, depth + 1)); break;
    case "and": case "or": { const L = c.c === "and" ? c.all : c.any; if (!Array.isArray(L) || L.length < 2) out.push({ path, msg: "「且」「或」两边都要有条件" }); else L.forEach((x, i) => out.push(...checkCond(x, `${path}.${i}`, depth + 1))); break; }
    default: break;
  }
  return out;
}
module.exports = { checkCond, checkTarget, LIMIT };
