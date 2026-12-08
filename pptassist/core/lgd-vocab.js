// 通话字典 lg-dict 1.0.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// 词表：读 dict/core.json，建好「说法 → 词」的查找。字典里没有任何软件、任何控件的位置——只有通用的动作、状态、条件
"use strict";
const fs = require("fs"), path = require("path");

function loadData() {
  try { return require("./lgd-data"); } catch (e) { /* 独立仓库里没有打包好的 data.js：直接读 dict/ */ }
  return { core: JSON.parse(fs.readFileSync(path.join(__dirname, "..", "dict", "core.json"), "utf8")) };
}
const DATA = loadData();
const SPEC = "lg.dict/1";
const C = DATA.core;
const norm = (s) => String(s == null ? "" : s).toLowerCase().replace(/[\s　·•・,，。.!！?？:：;；"'“”‘’「」『』()（）\[\]【】<>《》\-_—~～|/\\]+/g, "");
// 先登记 id、中文、英文说法（先到先得）
function table(list) {
  const m = new Map(), put = (s, w) => { const k = norm(s); if (k && !m.has(k)) m.set(k, w); };
  for (const w of list) { put(w.id, w); for (const s of [...(w.cn ? [].concat(w.cn) : []), ...(w.en ? [].concat(w.en) : [])]) put(s, w); }
  return m;
}
const VERBS = [...C.primitives.map((v) => ({ ...v, primitive: true })), ...C.steps];
const T = { verb: table(VERBS), state: table(C.states), cond: table(C.conds) };
const KEYS = new Map(Object.entries(C.keys || {}).map(([k, v]) => [norm(k), v]));
const HIGH = new RegExp(C.risk.highWords);
const of = (kind) => (word) => (word == null ? null : T[kind].get(norm(word)) || null);
const verbOf = of("verb"), stateOf = of("state"), condOf = of("cond");
const keyOf = (w) => KEYS.get(norm(w)) || null;
// 通用的元素说法（按钮、输入框、行……）：给模型看的描述里常出现，字典不拿它们做定位
const ELEMENTS = (C.elements && C.elements.words) || [];
const elementOf = (word) => { const w = norm(word); return ELEMENTS.find((e) => e.cn.some((c) => w.includes(norm(c)))) || null; };

module.exports = { SPEC, DATA, norm, verbOf, stateOf, condOf, keyOf, elementOf, ELEMENTS, HIGH, VERBS, PRIMITIVES: C.primitives.map((v) => v.id), codes: C.codes.map((c) => c.id) };
