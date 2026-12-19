// 我的课 · 录音转出来的字不能直接信：按课件里的词改同音字、看两遍听写对不对得上、核对大模型改的是不是「听起来像」
//   原始的字一直留着（chunks.raw），改错了能退回去；听不清的只给时间、让人去听原声，不当知识点、不进考前一页纸
"use strict";
const PY = require("./py");
const NUM = { 0: "零", 1: "一", 2: "二", 3: "三", 4: "四", 5: "五", 6: "六", 7: "七", 8: "八", 9: "九" };
// 模糊音：平翘舌、前后鼻音、n/l、f/h 教室里最容易混
const loose = (p) => p.replace(/^([zcs])h/, "$1").replace(/ng$/, "n").replace(/^l/, "n").replace(/^hu(?=[aeio])/, "f").replace(/^h(?=u$)/, "f");
const py = (c) => (c === "行" ? "xing" : PY.get(c)) || (/[a-z]/i.test(c) ? c.toLowerCase() : c), snd = (s) => [...s].map((c) => loose(py(NUM[c] || c)));
const seg = new Intl.Segmenter("zh", { granularity: "word" }), words = (s) => [...seg.segment(s)].map((x) => x.segment);
const isWord = (w) => words(w).length === 1;

// 这门课的词：课件、题目里出现过几次的两到六个字；标题里的出现一次也算
function vocab(titles, texts) {
  const n = new Map(), add = (w, k) => { if (/^[\u4e00-\u9fff]{2,6}$/.test(w)) n.set(w, (n.get(w) || 0) + k); };
  const eat = (s, k) => { for (const run of String(s || "").replace(/〔[^〕]*〕|\$[^$]*\$/g, " ").split(/[^\u4e00-\u9fff]+/)) { if (!run) continue; const W = words(run); W.forEach((w, i) => { add(w, k); if (W[i + 1]) add(w + W[i + 1], k); if (W[i + 1] && W[i + 2] && (w + W[i + 1] + W[i + 2]).length <= 5) add(w + W[i + 1] + W[i + 2], k * 0.6); }); if (run.length <= 6) add(run, k); } };
  for (const t of titles) eat(t, 3); for (const t of texts) eat(t, 1);
  const STOP = /[的了是在和与或个这那就都也不有为到把被从中上下后前时对其它及等一]/;   // 带虚字的串不是术语，拿去改只会添乱
  return new Map([...n].filter(([w, k]) => k >= 3 && !STOP.test(w)).sort((a, b) => b[1] - a[1]).slice(0, 600));
}
// 同音字按课件里的词改：「纸针」→「指针」。原来就是个正经词的不动，留给大模型看上下文
function snap(text, V) {
  if (!V || !V.size) return text; let by = V.by; if (!by) { by = new Map(); for (const w of V.keys()) { const k = [...w].map(py).join(" "); if (!by.has(k)) by.set(k, w); } Object.defineProperty(V, "by", { value: by }); }
  let out = ""; for (let i = 0; i < text.length; ) { let hit = null; for (let n = Math.min(6, text.length - i); n >= 2; n--) { const s = text.slice(i, i + n); if (!/^[\u4e00-\u9fff]+$/.test(s)) continue; if (V.has(s)) { hit = [s, n]; break; } const w = by.get([...s].map(py).join(" ")); if (w && w !== s && !isWord(s)) { hit = [w, n]; break; } } if (hit) { out += hit[0]; i += hit[1]; } else out += text[i++]; }
  return out;
}
// 大模型改过的，读音要和原来对得上才收：差太多就是它自己编的
function alike(a, b) {
  const A = snd(a.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "")), B = snd(b.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "")); if (!A.length || !B.length) return 0;
  let p = Array.from({ length: B.length + 1 }, (_, i) => i); const near = (x, y) => (x === y ? 0 : x.length > 1 && y.length > 1 && (x.slice(-2) === y.slice(-2) || x[0] === y[0]) ? 0.5 : 1);
  for (let i = 0; i < A.length; i++) { const q = [i + 1]; for (let j = 0; j < B.length; j++) q.push(Math.min(p[j + 1] + 1, q[j] + 1, p[j] + near(A[i], B[j]))); p = q; }
  return 1 - p[B.length] / Math.max(A.length, B.length);
}
// 两遍听写对得上多少（0～1）。试过 180 段：85% 以上的错字率 5%，60% 上下的 29%，40% 以下的一半是错的
function same(a, b) {
  const f = (s) => [...s.replace(/[^\u4e00-\u9fffA-Za-z0-9]/g, "").toLowerCase()].map((c) => NUM[c] || c), A = f(a), B = f(b); if (!A.length || !B.length) return 0;
  let p = Array.from({ length: B.length + 1 }, (_, i) => i); for (let i = 0; i < A.length; i++) { const q = [i + 1]; for (let j = 0; j < B.length; j++) q.push(Math.min(p[j + 1] + 1, q[j] + 1, p[j] + (A[i] === B[j] ? 0 : 1))); p = q; } return 1 - p[B.length] / Math.max(A.length, B.length);
}
module.exports = { vocab, snap, alike, same, words, py, isWord };
