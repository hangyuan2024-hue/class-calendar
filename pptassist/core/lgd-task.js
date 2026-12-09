// 通话字典 lg-dict 2.5.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 任务：云端交给本机的只有 { goal, scope, done_condition }（lg.dict/2 不再有步骤）
//   也认几行字：目标：… / 软件：… / 做到：…
"use strict";
const V = require("./lgd-vocab");
const P = require("./lgd-parse");
const K = require("./lgd-check");

const LINE = { goal: /^(目标|goal)\s*[:：]\s*/i, scope: /^(软件|范围|在哪|scope)\s*[:：]\s*/i, done: /^(做到|终态|做到了|验收|done_condition|done)\s*[:：]\s*/i };
function fromLines(s) {
  const t = {};
  for (const raw of String(s).split("\n")) {
    const line = raw.trim(); if (!line) continue;
    if (LINE.goal.test(line)) t.goal = line.replace(LINE.goal, "");
    else if (LINE.scope.test(line)) t.scope = line.replace(LINE.scope, "");
    else if (LINE.done.test(line)) t.done_condition = line.replace(LINE.done, "");
    else if (!t.goal) t.goal = line;
    else return { _bad: "一个任务只写 目标 / 软件 / 做到 三行，不写步骤（本机每一拍自己看着做）" };
  }
  return t;
}
function parseTask(src) {
  const errors = [], bad = (msg, path = "") => ({ ok: false, task: null, errors: [{ path, msg }] });
  let t = src;
  if (typeof t === "string") {
    const s = t.trim();
    if (/^\{/.test(s)) { try { t = JSON.parse(s); } catch (e) { return bad("JSON 写错了：" + e.message); } }
    else t = fromLines(s);
  }
  if (!t || typeof t !== "object" || Array.isArray(t)) return bad("任务要写成 {\"goal\":…, \"scope\":…, \"done_condition\":…}");
  if (t._bad) return bad(t._bad);
  if (t.steps != null || t.program != null) return bad("不要写步骤（steps / program）：只写 goal、scope、done_condition，本机每一拍自己看着做");
  const goal = String(t.goal == null ? "" : t.goal).trim();
  if (!goal) errors.push({ path: "goal", msg: "goal（要做到什么）没写" });
  else if (goal.length > K.LIMIT.goal) errors.push({ path: "goal", msg: "goal 太长：一个任务只做一件事" });
  const scope = t.scope == null ? "" : String(t.scope).trim();
  if (scope.length > K.LIMIT.scope) errors.push({ path: "scope", msg: "scope 写软件名或窗口标题就行" });
  let done = null;
  const dc = t.done_condition != null ? t.done_condition : t.done;
  if (dc != null && dc !== "") {
    try { done = typeof dc === "string" ? P.parseCondText(dc) : dc; } catch (e) { errors.push({ path: "done_condition", msg: e.message }); }
    if (done) errors.push(...K.checkCond(done, "done_condition"));
  }
  // 要读出来传给下一个任务的：goal 里写「…记作 $名字」
  const as = (goal.match(/(?:记作|记成|存进|存成)\s*\$([\p{L}\p{N}_]+)/u) || [])[1] || null;
  const intent = V.intentIn(goal);
  return { ok: !errors.length, task: errors.length ? null : { goal, scope, done, as, intent }, errors };
}
module.exports = { parseTask };
