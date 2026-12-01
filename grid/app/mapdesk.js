// 思维导图电脑版（捞小智里的「思维导图」页）的后台：
//   · 导图库就是网站 / 捞捞课程表电脑版的那一个（app/ppt/mindmap.js：开着导图服务走服务，没开直接读写它的文件夹），在哪边改都看得到
//   · 编辑器只改上下级和文字；存回去时原来节点上的备注、图片、公式、位置、逻辑连线都留着（mindmap.fromEdit）
//   · 上课实时导图：听写来了几句，连同现在的大纲一起问大模型，拿回更新后的大纲（老师讲到哪画到哪）
"use strict";
const MAX_TEXT = 6000;

const SYS = `你是课堂思维导图助手。老师正在讲课，课堂听写的文字一段一段送来，你要把讲的内容整理成思维导图的大纲，并随着新内容不断更新。
输出格式：完整的大纲，第一行是中心主题（不缩进、不加「- 」），下面每行「- 」开头，每深一层多缩进两个空格。
规则：
1. 已有大纲里的节点保持文字和位置不变，只在合适的位置加新节点；听写明显识别错了的字可以改正。
2. 只记知识：概念、定义、公式、步骤、方法、例子、易错点、结论。忽略寒暄、点名、组织课堂的话（「安静」「翻到第几页」「好，我们来看」）。
3. 每个节点是短语，不超过 18 个字；最多 4 层；同一层按讲的先后排。
4. 中心主题是这节课讲的内容（还看不出来就写「课堂笔记」，看出来了可以改）。
5. 新内容里没有新的知识要点，就把原大纲原样输出。
只输出大纲，不要解释、不要代码块。`;

function count(t) { return t ? 1 + (t.children || []).reduce((a, c) => a + count(c), 0) : 0; }
// 树 → 缩进大纲（给大模型看）；大纲 → 树（mindmap.parseOutline：第一行当中心）
function outlineOf(t) {
  if (!t) return "";
  const lines = [String(t.text || "课堂笔记")];
  const walk = (n, d) => { lines.push("  ".repeat(d) + "- " + n.text); for (const c of n.children || []) walk(c, d + 1); };
  for (const c of t.children || []) walk(c, 0);
  return lines.join("\n");
}
function parse(MM, text) {
  let rows = String(text || "").replace(/```[a-z]*\n?|```/g, "").split(/\r?\n/).map((r) => r.replace(/\s+$/, "")).filter((r) => r.trim());
  if (!rows.length) throw new Error("大模型没给出大纲");
  let title = "课堂笔记";
  if (!/^\s*[-*+•]\s/.test(rows[0]) && !/^\s/.test(rows[0])) { title = rows[0].replace(/^#+\s*/, "").replace(/^中心主题[:：]\s*/, "").trim().slice(0, 40) || title; rows = rows.slice(1); }
  if (!rows.length) return { text: title, children: [] };
  return MM.parseOutline(rows.join("\n"), title);
}
// 新树里和旧树文字一样（同一条路）的节点，用回旧的 id；新出来的标 fresh（界面上闪一下）
function carry(old, t) {
  const ids = new Map();
  const index = (n, p) => { const k = p + "/" + n.text; if (n.id) ids.set(k, n.id); (n.children || []).forEach((c) => index(c, k)); };
  if (old) index(old, "");
  const oldTexts = new Set(); const all = (n) => { oldTexts.add(n.text); (n.children || []).forEach(all); }; if (old) all(old);
  const walk = (n, p) => { const k = p + "/" + n.text; const out = { id: ids.get(k) || null, text: n.text, children: [] }; if (!ids.has(k) && !oldTexts.has(n.text)) out.fresh = true; out.children = (n.children || []).map((c) => walk(c, k)); return out; };
  const r = walk(t, ""); if (old && old.id) r.id = old.id; if (old) delete r.fresh;
  return r;
}

function create(o) {
  const MM = o.MM;                 // mindmap.js 模块（parseOutline、toTree、fromEdit）
  const lib = () => o.lib();       // mindmap.create() 的实例（list、get、save）
  const ask = o.ask;               // (messages, opt) → 文字
  return {
    async list() { const r = await lib().list(); return { via: r.via, maps: r.maps.slice(0, 200) }; },
    async open(id) { const m = await lib().get(String(id)); return { id: m.id, title: m.title || "", tree: MM.toTree(m), from: m.from || "" }; },
    // 存：有 id 就在原来那张上改（别的东西都留着）；没有就新建
    async save(b = {}) {
      if (!b.tree || typeof b.tree !== "object") throw new Error("没有导图内容");
      if (count(b.tree) > 1500) throw new Error("节点太多（最多 1500 个）");
      let old = null;
      if (b.id) { try { old = await lib().get(String(b.id)); } catch (e) { old = null; } }
      const map = MM.fromEdit(old, b.tree, b.title);
      if (!old) map.from = "捞小智";
      const r = await lib().save(map);
      return { id: map.id, title: map.title, nodes: map.nodes.length, via: r.via };
    },
    // 电脑版思维导图里开着的那张「上课导图」：拿它现在的样子（老师在导图里改过的也算），长上新讲的，存回去；
    //   原来的节点（备注、公式、图片、位置、连线）都留着，新长的告诉界面选中、闪一下
    async liveMap(b = {}) {
      const id = String(b.id || "");
      if (!id) throw new Error("没有上课导图");
      const old = b.map && b.map.id === id ? b.map : await lib().get(id);
      const base = MM.toTree(old);
      const r = await this.live({ base, text: b.text });
      if (r.same || !r.tree) return { same: true, warn: r.warn || "", tree: base };
      let title = old.title || "";
      if (/^上课导图/.test(title) && r.tree.text && r.tree.text !== "课堂笔记") title = title.replace(/ · .*$/, "") + " · " + r.tree.text;
      const map = MM.fromEdit(old, r.tree, title);
      const had = new Set((old.nodes || []).map((n) => String(n.id)));
      const fresh = map.nodes.map((n) => String(n.id)).filter((x) => !had.has(x));
      await lib().save(map);
      return { same: false, map, tree: MM.toTree(map), fresh };
    },
    async tree(map) { return MM.toTree(map && typeof map === "object" ? map : await lib().get(String(map))); },
    // 上课实时导图：base 是现在的树，text 是新听写到的话
    async live(b = {}) {
      if (!ask) throw new Error("捞小智的大脑还没准备好");
      const text = String(b.text || "").slice(-MAX_TEXT).trim();
      if (!text) return { tree: b.base || null, same: true };
      const base = b.base && typeof b.base === "object" ? b.base : null;
      const msgs = [{ role: "system", content: SYS }, { role: "user", content: `现在的大纲：\n${base ? outlineOf(base) : "（还没有，第一次整理）"}\n\n老师新讲的话（听写，可能有错字）：\n${text}` }];
      const out = await ask(msgs, { maxTokens: 1800, temperature: 0.2 });
      let t;
      try { t = parse(MM, out); } catch (e) { return { tree: base, same: true, warn: "这一次没整理出来" }; }
      if (base && count(t) < count(base) * 0.7) return { tree: base, same: true, warn: "大模型这次丢了不少节点，没用它" };   // 宁可不更新，也别把画好的弄没了
      return { tree: carry(base, t), same: false };
    },
  };
}
module.exports = { create, outlineOf, parse, carry, count, SYS };
