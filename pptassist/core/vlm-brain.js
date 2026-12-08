// 决策大脑：本地视觉语言模型（2B～3B：UI-TARS-2B、Qwen2.5-VL-3B、Qwen3-VL-2B/4B……，跑在本机的看图引擎 llama-server 上）
//   字典（lg.dict/1）里每一步说的是「对 [描述] 做 8 个原语之一」或者「做 [想要的结果]」：
//     · locate：看着这一屏的画面，指出 [描述] 是哪里（模型自己的动作格式：UI-TARS 的 click(start_box='(x,y)')，Qwen 的 {"point_2d":[x,y]}）
//     · decide：只给想要的结果，模型挑下一下做什么（8 个原语之一，或者 finished）
//   指出来的点再对到世界引擎（lg.world/1）的实体上：拿到编号，手按编号盯着它走过去（挪了、变色了也是它），点完按世界的状态核对。
//   同一屏、同一个问题只问一次（答案一样，鼠标不会在几个同名的东西之间来回跑）。没有任何软件的规则、任何挑选规则。
"use strict";
const RASTER = require("./raster");

// 各家模型的格式：坐标是 0～1000 归一化的（UI-TARS 2B、Qwen3-VL），还是送进去那张图的像素（Qwen2.5-VL）
//   用像素的：图先缩成 28 的整数倍、不超过 1024 个图块（模型自己不再缩，它说的像素就是这张图的像素）
const PROFILES = {
  uitars: { fmt: "uitars", coord: "rel1000" },
  qwen3vl: { fmt: "json", coord: "rel1000" },
  qwen25vl: { fmt: "json", coord: "abs", align: 28, maxPx: 1024 * 28 * 28 },
};
function sizeFor(img, prof, maxW) {
  let k = Math.min(1, maxW / img.w);
  if (prof.maxPx) k = Math.min(k, Math.sqrt(prof.maxPx / (img.w * img.h)));
  let w = Math.round(img.w * k), h = Math.round(img.h * k);
  if (prof.align) { w = Math.max(prof.align, Math.floor(w / prof.align) * prof.align); h = Math.max(prof.align, Math.floor(h / prof.align) * prof.align); }
  return { w, h };
}
const COORD = (prof, sz) => (prof.coord === "abs" ? `坐标用这张图的像素（图宽 ${sz.w}、高 ${sz.h}）` : "坐标按图片的宽和高归一化到 0～1000");
const CN = { click: "点击", double: "双击", right: "右键点击", drag: "按住拖动", drop: "拖到", scroll: "在这里滚动", read: "读出上面的字", find: "找到" };
const UITARS_PRIM = { click: "click", double: "left_double", right: "right_single", drag: "drag", keys: "hotkey", type: "type", scroll: "scroll", wait: "wait" };
const FROM_UITARS = { click: "click", left_single: "click", left_double: "double", right_single: "right", drag: "drag", select: "drag", hotkey: "keys", press: "keys", type: "type", scroll: "scroll", wait: "wait" };
// UI-TARS 训练时用的电脑操作提示（照它的格式说话，它才答得准）
const UITARS = (instruction, history) => `You are a GUI agent. You are given a task and your action history, with screenshots. You need to perform the next action to complete the task.

## Output Format
\`\`\`
Thought: ...
Action: ...
\`\`\`

## Action Space
click(start_box='<|box_start|>(x1,y1)<|box_end|>')
left_double(start_box='<|box_start|>(x1,y1)<|box_end|>')
right_single(start_box='<|box_start|>(x1,y1)<|box_end|>')
drag(start_box='<|box_start|>(x1,y1)<|box_end|>', end_box='<|box_start|>(x3,y3)<|box_end|>')
hotkey(key='')
type(content='')
scroll(start_box='<|box_start|>(x1,y1)<|box_end|>', direction='down or up or right or left')
wait()
finished()
call_user()

## Note
- Use Chinese in \`Thought\` part.
- Write a small plan and finally summarize your next action (with its target element) in one sentence in \`Thought\` part.

## User Instruction
${instruction}${history && history.length ? "\n\n## Action History\n" + history.map((h, i) => `${i + 1}. ${h}`).join("\n") : ""}`;

function describe(q) {
  let s = String(q.desc || "").trim();
  if (q.text) s += q.text.is != null ? `（上面写着「${q.text.is}」）` : q.text.has != null ? `（上面的字含「${q.text.has}」）` : "";
  if (q.states && q.states.length) s += `（状态：${q.states.join("、")}）`;
  if (q.nth) s += q.nth > 0 ? `（一样的有好几个，要从上往下第 ${q.nth} 个）` : `（一样的有好几个，要倒数第 ${-q.nth} 个）`;
  return s || "（没写）";
}

// 模型的回答 → 一下动作。坐标换成屏幕像素
function parse(text, prof, W, H, sentW, sentH) {
  const t = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const toPx = (x, y) => (prof.coord === "abs" ? { x: (x * W) / sentW, y: (y * H) / sentH } : { x: (x * W) / 1000, y: (y * H) / 1000 });
  const pt = (s) => { if (!s) return null; const n = String(s).match(/-?\d+(\.\d+)?/g); if (!n || n.length < 2) return null; const v = n.map(Number); return v.length >= 4 ? toPx((v[0] + v[2]) / 2, (v[1] + v[3]) / 2) : toPx(v[0], v[1]); };
  // UI-TARS：Action: click(start_box='(x,y)')
  const am = t.match(/Action:\s*([a-z_]+)\(([\s\S]*?)\)\s*$/m) || t.match(/\b(click|left_single|left_double|right_single|drag|select|hotkey|press|type|scroll|wait|finished|call_user)\(([\s\S]*?)\)/);
  if (am) {
    const name = am[1], args = am[2], arg = (k) => { const m = args.match(new RegExp(k + "\\s*=\\s*['\"]([\\s\\S]*?)['\"](?=\\s*(,\\s*\\w+\\s*=|$))")); return m ? m[1] : null; };
    if (name === "finished") return { done: true, text: arg("content") || "" };
    if (name === "call_user") return { none: true, ask: true };
    const prim = FROM_UITARS[name]; if (!prim) return { none: true };
    const a = { prim }, p0 = pt(arg("start_box")), p1 = pt(arg("end_box"));
    if (p0) { a.x = p0.x; a.y = p0.y; }
    if (p1) { a.x2 = p1.x; a.y2 = p1.y; }
    if (prim === "keys") a.keys = String(arg("key") || "").replace(/\s+/g, "+").toLowerCase();
    if (prim === "type") a.text = String(arg("content") || "").replace(/\\n$/, "");
    if (prim === "scroll") a.dir = (String(arg("direction") || "down").match(/up|down|left|right/) || ["down"])[0];
    return a;
  }
  // Qwen：{"point_2d":[x,y]} / {"bbox_2d":[x1,y1,x2,y2]} / {"action":"click","point_2d":[..]} / {"none":true}
  const jm = t.match(/\{[\s\S]*\}/);
  if (jm) {
    let j = null; try { j = JSON.parse(jm[0]); } catch (e) { try { j = JSON.parse(jm[0].replace(/'/g, '"')); } catch (e2) { j = null; } }
    if (Array.isArray(j)) j = j[0];
    if (j && typeof j === "object") {
      if (j.none || j.found === false) return { none: true };
      if (j.done || j.action === "finished") return { done: true };
      const a = { prim: FROM_UITARS[j.action] || j.action || "click" };
      const p0 = j.point_2d || j.coordinate || j.point || j.bbox_2d || j.box || j.start;
      const pp = Array.isArray(p0) ? (p0.length >= 4 ? toPx((p0[0] + p0[2]) / 2, (p0[1] + p0[3]) / 2) : toPx(p0[0], p0[1])) : null;
      if (pp) { a.x = pp.x; a.y = pp.y; }
      const p1 = j.end_2d || j.end; if (Array.isArray(p1)) { const q = toPx(p1[0], p1[1]); a.x2 = q.x; a.y2 = q.y; }
      if (j.key || j.keys) a.keys = String(j.key || j.keys).toLowerCase();
      if (j.text != null) a.text = String(j.text);
      if (j.direction) a.dir = String(j.direction);
      return a;
    }
  }
  return { none: true, raw: t.slice(0, 120) };
}

// 指出来的点对到世界的实体上：点在里面的、最小的那一个能动的东西（框、图标、字、图片）——拿到编号，手按编号跟着它
function snap(view, x, y) {
  const ok = new Set(["control", "icon", "text", "image", "line", "unknown"]);
  const hit = (view.entities || []).filter((e) => e.box && ok.has(e.kind) && x >= e.box.x - 2 && x <= e.box.x + e.box.w + 2 && y >= e.box.y - 2 && y <= e.box.y + e.box.h + 2);
  if (!hit.length) return null;
  hit.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
  // 点在一个框里的字或光标上：算这个框（点框就是点进去打字）——输入框，或者扁长的一块（没有边线的框看着像按钮）
  const box = hit.find((e) => e.role === "input") || hit.find((e) => e.kind === "control" && e.box.w >= e.box.h * 3 && e.box.h <= 80);
  return box && hit[0].kind !== "icon" && hit[0] !== box && (hit[0].kind === "text" || hit[0].kind === "line") ? box : hit[0];
}

function create(o = {}) {
  const log = o.log || (() => {});
  const profName = () => (typeof o.profile === "function" ? o.profile() : o.profile) || "qwen3vl";
  const maxW = o.maxW || 1280;
  const cache = new Map(), stat = { asks: 0, cached: 0, ms: 0, maxMs: 0, fails: 0 };
  const now = o.now || Date.now;
  async function ask(img, prompt, key, sz) {
    if (!o.call) return { code: "NO_MODEL", why: "本地视觉语言模型没装好（看图引擎没开）" };
    if (key && cache.has(key)) { stat.cached++; return cache.get(key); }
    const sent = sz.w !== img.w || sz.h !== img.h ? RASTER.scale(img, sz.w, sz.h) : img;
    const t0 = now(); let text = "";
    try { stat.asks++; text = String((await o.call([RASTER.toDataUrl(sent)], prompt, { temperature: 0, maxTokens: 300, gui: true })) || ""); }
    catch (e) { stat.fails++; return { code: "NO_MODEL", why: "本地视觉语言模型没答上来：" + String(e.message || e).slice(0, 80) }; }
    const d = now() - t0; stat.ms += d; if (d > stat.maxMs) stat.maxMs = d;
    const r = { text, sentW: sent.w, sentH: sent.h };
    if (key) { cache.set(key, r); if (cache.size > 200) cache.delete(cache.keys().next().value); }
    return r;
  }
  // 指出 [描述] 是哪里
  async function locate(q, view, img) {
    const pn = profName(), prof = PROFILES[pn] || PROFILES.qwen3vl, what = describe(q), verb = CN[q.prim] || "点击", sz = sizeFor(img, prof, maxW);
    const prompt = prof.fmt === "uitars"
      ? UITARS(q.prim === "find" || q.prim === "read" ? `在屏幕上找到这个：${what}。找到了就 click 它的位置；屏幕上没有就 call_user()。` : `${verb}：${what}`)
      : `这是电脑屏幕的截图。找到：${what}。只回一行 JSON：{"point_2d":[x,y]}（它的中心，${COORD(prof, sz)}）。屏幕上没有就回 {"none":true}。不要解释。`;
    const r = await ask(img, prompt, pn + "|" + prompt + "|" + (view.sig || ""), sz);
    if (r.code) return { ok: false, code: r.code, why: r.why };
    const a = parse(r.text, prof, img.w, img.h, r.sentW, r.sentH);
    if (a.none || a.x == null) return { ok: false, code: a.ask ? "AMBIGUOUS" : "NOT_FOUND", why: a.ask ? "模型说看不准，要问人" : `模型在屏幕上没认出「${what.slice(0, 30)}」` };
    const e = snap(view, a.x, a.y);
    // 输入框：点框里打字的那一侧（模型指在框上就行，不必正好指在字上）
    return { ok: true, x: Math.round(a.x), y: Math.round(a.y), id: e ? e.id : null, box: e ? e.box : null, why: `模型指出：${what.slice(0, 40)}`, kind: e ? e.kind : "" };
  }
  // 只给想要的结果：模型挑下一下做什么
  async function decide(g, view, img) {
    const pn = profName(), prof = PROFILES[pn] || PROFILES.qwen3vl, sz = sizeFor(img, prof, maxW);
    const hist = (g.history || []).map((h) => `${h.prim}${h.label ? " " + h.label : ""}`);
    const prompt = prof.fmt === "uitars"
      ? UITARS(`${g.goal}${g.expect ? `（做到：${g.expect}）` : ""}`, hist)
      : `你在操作这台电脑，屏幕截图见图。要做到：${g.goal}${g.expect ? `（做到：${g.expect}）` : ""}。${hist.length ? `已经做了：${hist.join("；")}。` : ""}下一步只能是这些之一：click、left_double、right_single、drag、hotkey、type、scroll、wait；已经做到了就是 finished。只回一行 JSON，比如 {"action":"click","point_2d":[x,y]}、{"action":"hotkey","key":"esc"}、{"action":"type","text":"…"}、{"action":"finished"}（${COORD(prof, sz)}）。不要解释。`;
    const r = await ask(img, prompt, pn + "|" + prompt + "|" + (view.sig || ""), sz);
    if (r.code) return { code: r.code, why: r.why };
    const a = parse(r.text, prof, img.w, img.h, r.sentW, r.sentH);
    if (a.done) return { done: true };
    if (a.none || !a.prim) return { code: a.ask ? "ASK" : "NO_EFFECT", why: a.ask ? "模型说要问人" : "模型没给出能做的一下" };
    if (a.x != null) { const e = snap(view, a.x, a.y); if (e) { a.id = e.id; a.box = e.box; a.label = String((e.text && e.text.value) || e.name || "").slice(0, 16); } a.x = Math.round(a.x); a.y = Math.round(a.y); }
    return { action: a };
  }
  return { locate, decide, stats: () => ({ ...stat, avgMs: stat.asks ? Math.round(stat.ms / stat.asks) : 0, profile: profName() }), clear: () => cache.clear() };
}

module.exports = { create, parse, snap, describe, sizeFor, PROFILES, UITARS };
