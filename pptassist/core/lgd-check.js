// 通话字典 lg-dict 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 校验：程序里每个词都得是字典里的、该有的都有；错了给一句能直接改的话
"use strict";
const V = require("./lgd-vocab");
const VERBS = new Set(V.VERBS.map((v) => v.id)), STATES = new Set(V.DATA.core.states.map((s) => s.id));
const CONDS = new Set([...V.DATA.core.conds.map((c) => c.id), "and", "or", "not"]);
const LIMIT = { repeat: 50, depth: 8, timeout: 120, text: 4000, doMax: 15 };
function check(prog) {
  const errors = [], bad = (path, msg) => errors.push({ path, msg });
  const target = (t, path) => {
    if (!t || typeof t !== "object") return bad(path, "要写 [描述]");
    if (!t.desc && !t.text) bad(path, "要写 [描述] 或者它上面的字");
    if (t.text && ![t.text.is, t.text.has, t.text.re].some((x) => x != null)) bad(path, "字要写成 is / has / re 之一");
    for (const s of t.states || []) if (!STATES.has(s)) bad(path, `状态「${s}」字典里没有`);
    if (t.nth != null && (!Number.isInteger(t.nth) || t.nth === 0)) bad(path, "第几个写整数（倒数用负数）");
  };
  const cond = (c, path) => {
    if (!c || typeof c !== "object" || !CONDS.has(c.c)) return bad(path, `条件「${c && c.c}」字典里没有（见 conds）`);
    if (c.c === "and") (c.all || []).forEach((x, i) => cond(x, `${path}.all[${i}]`));
    if (c.c === "or") (c.any || []).forEach((x, i) => cond(x, `${path}.any[${i}]`));
    if (c.c === "not") cond(c.not, path + ".not");
    if (["appear", "gone", "becomes", "value"].includes(c.c)) { if (!c.target) bad(path, "要写 [描述]"); else target(c.target, path + ".target"); }
    if (c.c === "becomes" && !STATES.has(c.state)) bad(path, "「变成」后面写一个状态");
    if ((c.c === "text" || c.c === "title") && !c.text) bad(path, "要写是什么字");
  };
  const steps = (list, path, depth) => {
    if (!Array.isArray(list)) return bad(path, "步骤要是数组");
    if (depth > LIMIT.depth) return bad(path, "套得太深");
    list.forEach((s, i) => {
      const p = `${path}[${i}]`;
      if (!s || typeof s !== "object") return bad(p, "一步要是对象");
      if (s.if) { cond(s.if, p + ".if"); steps(s.then || [], p + ".then", depth + 1); if (s.else) steps(s.else, p + ".else", depth + 1); return; }
      if (s.repeat) { steps(s.repeat, p + ".repeat", depth + 1); if (s.until) cond(s.until, p + ".until"); if (!(s.max > 0 && s.max <= LIMIT.repeat)) bad(p, `「重复」要写最多几次（1～${LIMIT.repeat}）`); return; }
      if (s.try) { if (!Array.isArray(s.try) || !s.try.length) bad(p, "「试」至少一种做法"); else s.try.forEach((a, k) => steps(a, `${p}.try[${k}]`, depth + 1)); return; }
      if (s.par) { if (!Array.isArray(s.par)) bad(p, "「同时」里面是几条线"); else s.par.forEach((l, k) => steps(l.steps || [], `${p}.par[${k}]`, depth + 1)); return; }
      if (!VERBS.has(s.do)) return bad(p, `「${s.do}」不是字典里的动作（8 个原语：点 双击 右键 拖 按 输入 滚 等；另有 打开 切到 做 看看 读 说 问 结束）`);
      if ((s.do === "open" || s.do === "focus") && !s.app) bad(p, "要写软件名");
      if (["click", "double", "right", "read", "drag"].includes(s.do)) { if (!s.target) bad(p, "要写 [描述]"); else target(s.target, p + ".target"); }
      if (s.do === "drag") { if (!s.to) bad(p, "拖到哪？"); else target(s.to, p + ".to"); }
      if (s.do === "type") { if (typeof s.text !== "string" || !s.text) bad(p, "要写打什么字"); else if (s.text.length > LIMIT.text) bad(p, "字太长"); if (s.into) target(s.into, p + ".into"); }
      if (s.do === "keys" && !s.keys) bad(p, "要写按什么键");
      if (s.do === "wait" && !s.until && !(s.seconds > 0)) bad(p, "等什么？写条件或者几秒");
      if (s.do === "check" && !s.cond) bad(p, "要写确认什么");
      if (s.do === "do" && !s.goal) bad(p, "「做」要写 [想要的结果]");
      if (s.do === "do" && s.max != null && !(s.max > 0 && s.max <= LIMIT.doMax)) bad(p, `「做」最多 ${LIMIT.doMax} 下`);
      if (s.do === "read" && s.as && !/^\$/.test(s.as)) bad(p, "记作 $名字");
      if (s.scroll && s.target) target(s.target, p + ".target");
      if (s.expect) cond(s.expect, p + ".expect");
      if (s.until && s.do !== "wait") cond(s.until, p + ".until");
      if (s.until && s.do === "wait") cond(s.until, p + ".until");
      if (s.timeout != null && !(s.timeout > 0 && s.timeout <= LIMIT.timeout)) bad(p, `超时写 1～${LIMIT.timeout} 秒`);
      if (s.else) steps(s.else, p + ".else", depth + 1);
    });
  };
  if (!prog || typeof prog !== "object") return { ok: false, errors: [{ path: "", msg: "程序是空的" }] };
  steps(prog.steps, "steps", 0);
  if (!prog.steps || !prog.steps.length) bad("steps", "一步都没有");
  return { ok: !errors.length, errors };
}
module.exports = { check, LIMIT };
