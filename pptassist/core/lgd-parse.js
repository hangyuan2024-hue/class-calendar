// 通话字典 lg-dict 2.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 字典语里还要「读」的两样（lg.dict/2 没有步骤了）：
//   条件（任务的 done_condition）：在放音乐 来自 酷狗音乐｜出现 [搜索结果列表]｜[「开机启动」那一行的开关] 变成 关着的｜不 有弹窗 ……
//   动作（单步状态转移函数的输出，lg.step/1）：点 #12｜双击 #41｜按 回车｜输入 "晴天 周杰伦"｜滚 下 3｜等｜GOAL_DONE "晴天"｜DISMISS_MODAL
//   [方括号] 里是给本地视觉语言模型看的描述（是哪一个），"引号" 里是上面写着的字，#编号 是世界引擎这一帧里的实体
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
// 输入的「替换」：只在「输入」这一步里算词（别的地方「替换」还是描述，比如 Word 里 [替换] 按钮）
const REPL = ["替换", "覆盖"];
function parseTarget(c, stop) {
  const t = {}, desc = [];
  while (!c.done()) {
    const tok = c.peek(), k = c.kw();
    if (tok.w === "=>") break;
    if (stop && tok.w != null && stop.includes(tok.w)) break;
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
// ---------- 条件：一段字典语 → 条件（任务的 done_condition） ----------
function parseCondText(src) {
  const c = cursor(tokens(String(src == null ? "" : src).trim()));
  if (c.done()) throw err("条件是空的");
  const r = parseCond(c);
  if (!c.done()) throw err("条件后面多了：" + c.rest().map((t) => (t.q != null ? `"${t.q}"` : t.d != null ? `[${t.d}]` : t.w || t.v)).join(" "));
  return r;
}
// ---------- 动作：单步状态转移函数回的一行 → 一个原子动作（lg.step/1） ----------
//   #编号：世界引擎这一帧的实体（「这一帧」里给了）；(x,y)：模型看到的那张图上的位置，0～1000
function refOf(s) {
  let m = String(s || "").match(/#\s*(\d+)/); if (m) return { id: +m[1] };
  m = String(s || "").match(/[(\[（]\s*(-?\d+(?:\.\d+)?)\s*[,，]\s*(-?\d+(?:\.\d+)?)\s*[)\]）]/); if (m) return { x: +m[1], y: +m[2] };
  return null;
}
function parseAction(src) {
  const lines = String(src == null ? "" : src).replace(/<think>[\s\S]*?<\/think>/g, "").split("\n").map((x) => x.trim()).filter(Boolean);
  let t = (lines[lines.length - 1] || "").replace(/^(动作|下一下|输出|action)\s*[:：]\s*/i, "").trim();
  let m;
  if ((m = t.match(/^(GOAL_DONE|做完了|finished|done)\b\s*[(（]?\s*(?:["“「'](.*?)["”」'])?/i))) return { done: true, ...(m[2] != null && m[2] !== "" ? { text: m[2] } : {}) };
  if (/^(DISMISS_MODAL|关弹窗)/i.test(t)) return { dismiss: true };
  const w0 = t.split(/\s+/)[0]; let v = V.verbOf(w0), rest = t.slice(w0.length).trim();
  if (!v) for (let n = Math.min(4, w0.length); n >= 1; n--) { const v2 = V.verbOf(w0.slice(0, n)); if (v2) { v = v2; rest = (w0.slice(n) + " " + t.slice(w0.length)).trim(); break; } }
  if (!v) return null;
  const a = { prim: v.id };
  switch (v.id) {
    case "click": case "double": case "right": { const r = refOf(rest); return r ? Object.assign(a, r) : null; }
    case "drag": { const ps = rest.split(/\s*(?:到|->|→|\bto\b)\s*/), r0 = refOf(ps[0]), r1 = refOf(ps[1]); if (!r0 || !r1) return null; Object.assign(a, r0); if (r1.id != null) a.id2 = r1.id; else { a.x2 = r1.x; a.y2 = r1.y; } return a; }
    case "keys": { const k = rest.replace(/^["“「']|["”」']$/g, "").trim(); if (!k) return null; a.keys = V.keyOf(k) || k.toLowerCase().replace(/\s*\+\s*/g, "+"); return a; }
    case "type": { const q = rest.match(/^["“「']([\s\S]*)["”」']$/); a.text = q ? q[1] : rest; return a.text ? a : null; }
    case "scroll": { const d = rest.match(/上|下|左|右|up|down|left|right/i); a.dir = d ? DIRS[d[0].toLowerCase()] || "down" : "down"; const n = rest.match(/(\d+)/); if (n) a.n = Math.max(1, Math.min(30, +n[1])); return a; }
    case "wait": { const n = rest.match(/(\d+(?:\.\d+)?)/); a.sec = n ? Math.max(0.1, Math.min(10, +n[1])) : 1; return a; }
    default: return null;
  }
}
module.exports = { parseCondText, parseAction, parseTarget: (s) => parseTarget(cursor(tokens(s))), parseCond: (s) => parseCondText(s), tokens, splitWord, refOf };
