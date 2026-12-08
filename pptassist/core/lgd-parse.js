// 通话字典 lg-dict 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 字典语 → 程序（JSON）。一行一步：
//   打开 酷狗音乐
//   输入 "晴天 周杰伦" 到 [顶部的搜索框] 回车 => 出现 [搜索结果列表] 超时 10
//   双击 [周杰伦唱的《晴天》那一行] => 在放音乐 来自 酷狗音乐
//   做 [关掉这个弹窗] => 不 有弹窗
//   [方括号] 里是给本地视觉语言模型看的描述（是哪一个），"引号" 里是它上面写着的字。字典不管东西在哪
"use strict";
const V = require("./lgd-vocab");

const KW = {
  到: "to", 进: "to", 回车: "enter", 超时: "timeout", 否则: "else", 记作: "as", 记成: "as", 存进: "as", 在: "at", 含: "has", 包含: "has",
  来自: "from", 直到: "until", 最多: "max", 要确认: "risky", 那么: "then", 就: "then", 且: "and", 并且: "and", 而且: "and", 或: "or", 变成: "becomes",
  选项: "choices", 次: "times", 格: "units", 下: "times",
};
const BLOCK = { 如果: "if", if: "if", 否则: "else", else: "else", 结束: "end", end: "end", 重复: "repeat", repeat: "repeat", 试: "try", try: "try", 或者: "or", or: "or", 同时: "par", par: "par", 线: "lane", lane: "lane", 设: "set", set: "set" };
const DIRS = { 上: "up", 下: "down", 左: "left", 右: "right", up: "up", down: "down", left: "left", right: "right", 往上: "up", 往下: "down", 向上: "up", 向下: "down" };
const OPEN = { '"': '"', "“": "”", "「": "」", "『": "』" }, BR = { "[": "]", "【": "】" };

function known(w) {
  if (KW[w] || BLOCK[w] || DIRS[w]) return true;
  if (/^(第|倒数第)\d+(个|首|行|项)?$|^最后一个$|^\d+(\.\d+)?(秒|s|次|格|个|下|%)?$/.test(w)) return true;
  return !!(V.verbOf(w) || V.stateOf(w) || V.condOf(w));
}
// 粘在一起的（「点搜索框」）：整个词能全部切成认得的词才切开；否则留给描述
function splitWord(w) {
  if (known(w) || w.length < 2) return [w];
  const n = w.length, best = new Array(n + 1).fill(null); best[0] = [];
  for (let i = 0; i < n; i++) { if (!best[i]) continue; for (let j = Math.min(n, i + 12); j > i; j--) { const p = w.slice(i, j); if (known(p) && (!best[j] || best[j].length > best[i].length + 1)) best[j] = [...best[i], p]; } }
  return best[n] && best[n].length > 1 ? best[n] : [w];
}
function tokens(line) {
  const s = String(line), out = []; let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (OPEN[c] || BR[c]) {
      const close = OPEN[c] || BR[c]; let j = i + 1, buf = "";
      while (j < s.length && s[j] !== close) { if (s[j] === "\\" && j + 1 < s.length) { buf += s[j + 1]; j += 2; continue; } buf += s[j++]; }
      out.push(BR[c] ? { d: buf.trim() } : { q: buf }); i = j + 1; continue;
    }
    if (c === "=" && s[i + 1] === ">") { out.push({ w: "=>" }); i += 2; continue; }
    if (c === "$") { const m = s.slice(i).match(/^\$[\p{L}\p{N}_]+/u); if (m) { out.push({ v: m[0] }); i += m[0].length; continue; } }
    let j = i; while (j < s.length && !/\s/.test(s[j]) && !OPEN[s[j]] && !BR[s[j]] && !(s[j] === "=" && s[j + 1] === ">") && s[j] !== "$") j++;
    if (j === i) j = i + 1;
    for (const p of splitWord(s.slice(i, j))) out.push({ w: p });
    i = j;
  }
  return out;
}
function cursor(toks) {
  let i = 0;
  return { peek: (k = 0) => toks[i + k] || null, next: () => toks[i++] || null, done: () => i >= toks.length, isW: (k, ...ws) => { const t = toks[i + k]; return !!(t && t.w != null && ws.includes(t.w)); }, kw: (k = 0) => { const t = toks[i + k]; return t && t.w != null ? KW[t.w] || null : null; }, rest: () => toks.slice(i) };
}
const err = (msg, line) => Object.assign(new Error(msg + (line != null ? `（第 ${line} 行）` : "")), { code: "INVALID" });
const numOf = (w) => { const m = String(w).match(/^(\d+(?:\.\d+)?)/); return m ? +m[1] : null; };

// 指代：[描述] "写着的字" 状态词 第N个；没加方括号的词也算进描述
const STOP_T = new Set(["timeout", "else", "as", "enter", "risky", "from", "until", "then", "and", "or", "becomes", "choices", "max", "times", "units", "to"]);
function parseTarget(c) {
  const t = {}, desc = [];
  while (!c.done()) {
    const tok = c.peek(), k = c.kw();
    if (tok.w === "=>") break;
    if (k && STOP_T.has(k)) break;
    if (/^\d+(\.\d+)?(秒|s)$/.test(tok.w || "")) break;
    if (tok.d != null) { c.next(); if (tok.d) desc.push(tok.d); continue; }
    if (tok.q != null) { c.next(); t.text = t.text && t.text.is != null ? { is: t.text.is + " " + tok.q } : { is: tok.q }; continue; }
    if (tok.v != null) { c.next(); desc.push(tok.v); continue; }
    const w = tok.w;
    if (k === "has") { c.next(); const q = c.next(); if (q) t.text = { has: q.q != null ? q.q : q.w }; continue; }
    let m;
    if ((m = w.match(/^(第|倒数第)(\d+)(个|首|行|项)?$/))) { c.next(); t.nth = m[1] === "第" ? +m[2] : -(+m[2]); continue; }
    if (w === "最后一个") { c.next(); t.nth = -1; continue; }
    const st = V.stateOf(w); if (st) { c.next(); (t.states = t.states || []).push(st.id); continue; }
    if (V.condOf(w) && (desc.length || t.text)) break;   // 「… 有声音」：后面是条件了
    c.next(); desc.push(w);
  }
  if (desc.length) t.desc = desc.join(" ");
  return t;
}
const emptyT = (t) => !t.desc && !t.text;

function parseCond(c) {
  let left = parseCond1(c);
  while (!c.done() && (c.kw() === "and" || c.kw() === "or")) {
    const op = KW[c.next().w], right = parseCond1(c), key = op === "and" ? "all" : "any";
    left = left.c === op ? { ...left, [key]: [...left[key], right] } : { c: op, [key]: [left, right] };
  }
  return left;
}
function parseCond1(c) {
  const tok = c.peek(); if (!tok) throw err("条件是空的");
  if (tok.w === "不" || tok.w === "没有" || tok.w === "not") { c.next(); return { c: "not", not: parseCond1(c) }; }
  const cw = tok.w && V.condOf(tok.w);
  if (cw) {
    c.next(); const id = cw.id;
    if (id === "appear" || id === "gone") { const tg = parseTarget(c); if (emptyT(tg)) throw err(`「${tok.w}」后面要写 [描述]`); return { c: id, target: tg }; }
    if (id === "text" || id === "title") { const q = c.next(); return { c: id, text: q ? (q.q != null ? q.q : q.d != null ? q.d : q.w) : "" }; }
    if (id === "focused") { const tg = !c.done() && (c.peek().d != null || c.peek().q != null) ? parseTarget(c) : null; return tg ? { c: id, target: tg } : { c: id }; }
    if (id === "sound" || id === "silent" || id === "music") { let app = null; if (c.kw() === "from") { c.next(); const a = c.next(); app = a ? (a.q != null ? a.q : a.d != null ? a.d : a.w) : null; } return app ? { c: id, app } : { c: id }; }
    if (id === "value") { const tg = parseTarget(c); const op = c.next(), n = c.next(); const v = n ? numOf(n.w || n.q) : null; return { c: "value", target: tg, op: op ? op.w : ">=", value: v == null ? 0 : /%$/.test(n.w || "") ? v / 100 : v }; }
    return { c: id };
  }
  const tg = parseTarget(c);
  if (c.kw() === "becomes") { c.next(); const s = c.next(); const st = s && V.stateOf(s.w || s.q); if (!st) throw err("「变成」后面写一个状态（勾上的、选中的、灰的……）"); return { c: "becomes", target: tg, state: st.id }; }
  if (!emptyT(tg)) return { c: "appear", target: tg };
  throw err("看不懂这个条件");
}
function parseTail(c, step, lineNo) {
  while (!c.done()) {
    const tok = c.peek(), k = c.kw();
    if (tok.w === "=>") { c.next(); step.expect = parseCond(c); continue; }
    if (k === "timeout") { c.next(); const n = c.next(); step.timeout = n ? numOf(n.w || n.q) : null; if (c.isW(0, "秒", "s")) c.next(); continue; }
    if (/^\d+(\.\d+)?(秒|s)$/.test(tok.w || "")) { c.next(); step.timeout = numOf(tok.w); continue; }
    if (k === "risky") { c.next(); step.risk = "high"; continue; }
    if (k === "max") { c.next(); const n = c.next(); step.max = n ? numOf(n.w) : null; if (c.kw() === "times") c.next(); continue; }
    if (k === "as") { c.next(); const v = c.next(); if (!v || !v.v) throw err("「记作」后面写 $名字", lineNo); step.as = v.v; continue; }
    if (k === "else") { c.next(); const sub = parseStep(cursor(c.rest()), lineNo); while (!c.done()) c.next(); step.else = [sub]; continue; }
    throw err("这一步后面多了看不懂的「" + (tok.q != null ? tok.q : tok.d != null ? "[" + tok.d + "]" : tok.w || tok.v) + "」", lineNo);
  }
  return step;
}
// 动作在行首；粘着写（「点搜索框」）也认：取能对上的最长动作说法
function verbAt(c) {
  const t = c.peek(); if (!t || t.w == null) return null;
  const v = V.verbOf(t.w); if (v) { c.next(); return v; }
  for (let n = Math.min(4, t.w.length - 1); n >= 1; n--) { const v2 = V.verbOf(t.w.slice(0, n)); if (v2) { c.next(); const rest = t.w.slice(n); const toks = splitWord(rest).map((w) => ({ w })); c.rest(); return Object.assign({}, v2, { _rest: toks }); } }
  return null;
}
function parseStep(c0, lineNo) {
  let c = c0;
  const v = verbAt(c);
  if (!v) { const t = c.peek(); throw err("这一行开头不是字典里的动作：「" + (t ? t.q || t.d || t.w || t.v : "") + "」", lineNo); }
  if (v._rest) c = cursor([...v._rest, ...c.rest()]);
  const step = { do: v.id };
  switch (v.id) {
    case "open": case "focus": { const a = c.next(); if (!a) throw err(`「${v.cn[0]}」后面要写软件名`, lineNo); step.app = a.q != null ? a.q : a.d != null ? a.d : a.v || a.w; break; }
    case "click": case "double": case "right": case "read": { step.target = parseTarget(c); if (emptyT(step.target)) throw err(`「${v.cn[0]}」后面要写 [描述]`, lineNo); break; }
    case "drag": { step.target = parseTarget(c); if (c.kw() !== "to") throw err("「拖」要写「拖 [描述] 到 [描述]」", lineNo); c.next(); step.to = parseTarget(c); break; }
    case "type": {
      const q = c.next(); if (!q || (q.q == null && q.v == null)) throw err("「输入」后面先写要打的字（加引号）", lineNo);
      step.text = q.q != null ? q.q : q.v;
      while (!c.done()) { const k = c.kw(); if (k === "to") { c.next(); step.into = parseTarget(c); continue; } if (k === "enter") { c.next(); step.enter = true; continue; } break; }
      break;
    }
    case "keys": {
      const parts = [];
      while (!c.done() && c.peek().w !== "=>" && !["timeout", "risky", "else", "times"].includes(c.kw()) && !/^\d+(次)?$/.test(c.peek().w || "")) { const t = c.next(); parts.push(t.q != null ? t.q : t.d != null ? t.d : t.w); }
      if (!parts.length) throw err("「按」后面写键名（回车、Esc、ctrl+a、播放暂停……）", lineNo);
      step.keys = parts.map((p) => V.keyOf(p) || p).join(" ");
      if (!c.done() && /^\d+(次)?$/.test(c.peek().w || "")) { step.times = numOf(c.next().w); if (c.kw() === "times") c.next(); }
      break;
    }
    case "scroll": {
      const d = c.peek(); if (d && d.w && DIRS[d.w]) { c.next(); step.dir = DIRS[d.w]; } else step.dir = "down";
      if (!c.done() && /^\d+(格)?$/.test(c.peek().w || "")) { step.amount = numOf(c.next().w); if (c.kw() === "units") c.next(); }
      if (c.kw() === "at") { c.next(); step.target = parseTarget(c); }
      if (c.kw() === "until") { c.next(); step.until = parseCond(c); }
      break;
    }
    case "wait": {
      const t = c.peek();
      if (t && /^\d+(\.\d+)?(秒|s)?$/.test(t.w || "")) { c.next(); step.seconds = numOf(t.w); if (c.isW(0, "秒", "s")) c.next(); }
      else { if (c.kw() === "until") c.next(); step.until = parseCond(c); }
      break;
    }
    case "do": { const tg = parseTarget(c); if (!tg.desc && !tg.text) throw err("「做」后面写 [想要的结果]", lineNo); step.goal = tg.desc || tg.text.is || tg.text.has; break; }
    case "check": step.cond = parseCond(c); break;
    case "say": case "stop": { const q = c.next(); if (q) step.text = q.q != null ? q.q : q.d != null ? q.d : q.w; break; }
    case "ask": { const q = c.next(); step.text = q ? (q.q != null ? q.q : q.d != null ? q.d : q.w) : ""; if (c.kw() === "choices") { c.next(); step.choices = []; while (!c.done() && c.peek().q != null) step.choices.push(c.next().q); } break; }
    default: break;
  }
  return parseTail(c, step, lineNo);
}

function blockHead(c) { const t = c.peek(); return t && t.w != null ? BLOCK[t.w] || null : null; }
function parseText(src) {
  const prog = { dict: V.SPEC, steps: [] }, vars = {};
  const stack = [{ kind: "root", steps: prog.steps }], top = () => stack[stack.length - 1];
  const push = (st) => { const b = top(); (b.cur || b.steps).push(st); };
  String(src || "").split(/\r?\n|；(?=(?:[^"“”]*["“”][^"“”]*["“”])*[^"“”]*$)/).forEach((raw, idx) => {
    const lineNo = idx + 1;
    const line = raw.replace(/^\s*\d+[.、)）]\s*/, "").replace(/\s*(#|\/\/).*$/, (m0) => (/["“「\]】]/.test(m0) ? m0 : "")).trim();
    if (!line) return;
    const g = line.match(/^(目标|goal)\s*[:：]\s*(.+)$/i); if (g) { prog.goal = g[2].trim(); return; }
    const c = cursor(tokens(line)), h = blockHead(c);
    if (h === "if") { c.next(); const cond = parseCond(c); if (c.kw() === "then") c.next(); const st = { if: cond, then: [] }; push(st); stack.push({ kind: "if", st, cur: st.then }); return; }
    if (h === "else" && c.rest().length === 1) { const b = top(); if (b.kind !== "if") throw err("「否则」要在「如果」里面", lineNo); b.st.else = []; b.cur = b.st.else; return; }
    if (h === "end" && c.rest().length === 1) { if (stack.length === 1) throw err("多了一个「结束」", lineNo); stack.pop(); return; }
    if (h === "repeat") { c.next(); const st = { repeat: [], max: 10 }; while (!c.done()) { const k = c.kw(); if (k === "max") { c.next(); const n = c.next(); st.max = numOf(n && n.w) || 10; if (c.kw() === "times") c.next(); } else if (k === "until") { c.next(); st.until = parseCond(c); } else c.next(); } push(st); stack.push({ kind: "repeat", st, cur: st.repeat }); return; }
    if (h === "try" && c.rest().length === 1) { const st = { try: [[]] }; push(st); stack.push({ kind: "try", st, cur: st.try[0] }); return; }
    if (h === "or" && c.rest().length === 1) { const b = top(); if (b.kind !== "try") throw err("「或者」要在「试」里面", lineNo); const alt = []; b.st.try.push(alt); b.cur = alt; return; }
    if (h === "par" && c.rest().length === 1) { const st = { par: [] }; push(st); stack.push({ kind: "par", st, cur: null }); return; }
    if (h === "lane") { const b = top(); if (b.kind !== "par") throw err("「线」要在「同时」里面", lineNo); c.next(); const nm = c.next(); const lane = { lane: nm ? nm.q || nm.d || nm.w : "线" + (b.st.par.length + 1), steps: [] }; if (c.kw() === "at") { c.next(); const a = c.next(); if (a) lane.app = a.q || a.d || a.w; } b.st.par.push(lane); b.cur = lane.steps; return; }
    if (h === "set") { c.next(); const v = c.next(); if (!v || !v.v) throw err("「设」后面写 $名字 = 值", lineNo); if (c.isW(0, "=")) c.next(); const val = c.next(); vars[v.v.slice(1)] = val ? (val.q != null ? val.q : val.w) : ""; return; }
    push(parseStep(c, lineNo));
  });
  if (stack.length > 1) throw err("少了「结束」：「" + { if: "如果", repeat: "重复", try: "试", par: "同时" }[top().kind] + "」没有收尾");
  if (Object.keys(vars).length) prog.vars = vars;
  return prog;
}
// JSON：动作可以写中文，目标、条件可以写字典语字符串
function normSteps(steps) {
  return (steps || []).map((s) => {
    if (typeof s === "string") return parseText(s).steps[0];
    if (!s || typeof s !== "object") throw err("步骤要是对象或者字典语字符串");
    const o = { ...s };
    if (o.do) { const v = V.verbOf(o.do); if (v) o.do = v.id; }
    for (const k of ["target", "into", "to"]) if (typeof o[k] === "string") o[k] = parseTarget(cursor(tokens(o[k].includes("[") || /^["“「]/.test(o[k]) ? o[k] : "[" + o[k] + "]")));
    for (const k of ["expect", "until", "cond", "if"]) if (typeof o[k] === "string") o[k] = parseCond(cursor(tokens(o[k])));
    for (const k of ["then", "else", "repeat"]) if (Array.isArray(o[k])) o[k] = normSteps(o[k]);
    if (Array.isArray(o.try)) o.try = o.try.map((a) => normSteps(a));
    if (Array.isArray(o.par)) o.par = o.par.map((l) => ({ ...l, steps: normSteps(l.steps) }));
    return o;
  });
}
function parse(src) {
  if (src && typeof src === "object" && !Array.isArray(src)) {
    if (typeof src.program === "string" || typeof src.text === "string") { const p = parseText(src.program || src.text); return { ...p, ...(src.goal ? { goal: src.goal } : {}), ...(src.vars ? { vars: { ...(p.vars || {}), ...src.vars } } : {}) }; }
    return { dict: V.SPEC, ...src, steps: normSteps(src.steps) };
  }
  if (Array.isArray(src)) return { dict: V.SPEC, steps: normSteps(src) };
  return parseText(src);
}
module.exports = { parse, parseText, parseTarget: (s) => parseTarget(cursor(tokens(s))), parseCond: (s) => parseCond(cursor(tokens(s))), tokens, splitWord };
