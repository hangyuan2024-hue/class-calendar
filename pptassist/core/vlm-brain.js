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
// maxTok：一次最多写多少 token——一下动作只要一行（JSON 二三十个 token；UI-TARS 先写一句想法再写动作）。
//   以前一律 300：2B 模型偶尔不听「不要解释」一路写下去，一秒三四十个 token，就是好几秒白等
const PROFILES = {
  uitars: { fmt: "uitars", coord: "rel1000", maxTok: 192 },
  qwen3vl: { fmt: "json", coord: "rel1000", maxTok: 64 },
  qwen25vl: { fmt: "json", coord: "abs", align: 28, maxPx: 1024 * 28 * 28, maxTok: 64 },
  // 照 lg.step/1 微调过的本机 2B 模型（我们自己的格式）：输入 = 目标 + 世界引擎这一帧（字典词）+ 最近 3 下，输出一行字典语（点 #编号、GOAL_DONE、DISMISS_MODAL……）
  lgstep: { fmt: "lgstep", coord: "rel1000", maxTok: 48 },
};
const LGD = require("./lgd-index");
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
      if (j.done || j.action === "finished" || j.action === "goal_done") return { done: true, text: j.text != null ? String(j.text) : j.content != null ? String(j.content) : "" };
      if (j.action === "dismiss_modal" || j.dismiss) return { dismiss: true };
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
//   region（锁定的窗口）：只对这个窗口里的东西（别的窗口压在上面的不算）
function snap(view, x, y, region, prim) {
  const ok = new Set(["control", "icon", "text", "image", "line", "unknown"]);
  const inR = (e) => !region || (e.box.x + e.box.w / 2 >= region.x && e.box.y + e.box.h / 2 >= region.y && e.box.x + e.box.w / 2 <= region.x + region.w && e.box.y + e.box.h / 2 <= region.y + region.h);
  const hit = (view.entities || []).filter((e) => e.box && ok.has(e.kind) && inR(e) && x >= e.box.x - 2 && x <= e.box.x + e.box.w + 2 && y >= e.box.y - 2 && y <= e.box.y + e.box.h + 2);
  if (!hit.length) return null;
  hit.sort((a, b) => a.box.w * a.box.h - b.box.w * b.box.h);
  if (prim === "read") return hit.find((e) => e.kind === "text") || hit[0];   // 读字：就要那一块字本身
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
  // 图片编码：宿主给了原生的（Electron 的 JPEG，几毫秒）就用它，没有用 PNG
  const encode = (im) => { try { const u = o.encode ? o.encode(im) : null; if (u) return u; } catch (e) {} return RASTER.toDataUrl(im); };
  async function ask(img, prompt, key, sz, region, maxTok) {
    if (!o.call) return { code: "NO_MODEL", why: "本地视觉语言模型没装好（看图引擎没开）" };
    if (key && cache.has(key)) { stat.cached++; const c = cache.get(key); return { ...c, timing: { cached: true } }; }
    const tP = now();
    const sent = sz.w !== img.w || sz.h !== img.h ? RASTER.scale(img, sz.w, sz.h) : img;
    const url = encode(sent), prepMs = now() - tP;
    const t0 = now(); let text = "", mt = null;
    // region：这张图是从整屏的哪一块裁下来的（模型用不着，调试、测试用）；onTiming：本机模型报回这一次读、写各花了多久
    try { stat.asks++; text = String((await o.call([url], prompt, { temperature: 0, maxTokens: maxTok || 300, gui: true, ...(region ? { region } : {}), onTiming: (x) => { mt = x; } })) || ""); }
    catch (e) { stat.fails++; return { code: "NO_MODEL", why: "本地视觉语言模型没答上来：" + String(e.message || e).slice(0, 80) }; }
    const d = now() - t0; stat.ms += d; if (d > stat.maxMs) stat.maxMs = d;
    const r = { text, sentW: sent.w, sentH: sent.h };
    if (key) { cache.set(key, r); if (cache.size > 200) cache.delete(cache.keys().next().value); }
    return { ...r, timing: { prepMs, callMs: d, w: sent.w, h: sent.h, ...(mt ? { model: mt } : {}) } };
  }
  // 锁定的窗口：只把这一块裁下来给模型看（小图更快，也看不到别的窗口），指出来的坐标再加回窗口的左上角
  const cut = (img, region) => (region ? { img: RASTER.crop(img, region.x, region.y, region.w, region.h), dx: region.x, dy: region.y, key: `@${region.x},${region.y},${region.w}x${region.h}` } : { img, dx: 0, dy: 0, key: "" });
  // 指出 [描述] 是哪里
  async function locate(q, view, img0, region) {
    const cu = cut(img0, region), img = cu.img;
    const pn = profName(), prof = PROFILES[pn] || PROFILES.qwen3vl, what = describe(q), verb = CN[q.prim] || "点击", sz = sizeFor(img, prof, maxW);
    const prompt = prof.fmt === "uitars"
      ? UITARS(q.prim === "find" || q.prim === "read" ? `在屏幕上找到这个：${what}。找到了就 click 它的位置；屏幕上没有就 call_user()。` : `${verb}：${what}`)
      : `这是电脑屏幕的截图。找到：${what}。只回一行 JSON：{"point_2d":[x,y]}（它的中心，${COORD(prof, sz)}）。屏幕上没有就回 {"none":true}。不要解释。`;
    const r = await ask(img, prompt, pn + "|" + prompt + "|" + (view.sig || "") + cu.key, sz, region, Math.min(64, prof.maxTok || 64) + (prof.fmt === "uitars" ? 128 : 0));
    if (r.code) return { ok: false, code: r.code, why: r.why };
    const a = parse(r.text, prof, img.w, img.h, r.sentW, r.sentH);
    // 模型说找不到（UI-TARS 回 call_user()、Qwen 回 none）：当没找到——执行器等画面变了再问，还没有就先试「返回」、再请大模型重新拆
    if (a.none || a.x == null) return { ok: false, code: "NOT_FOUND", why: `模型在${region ? "这个窗口里" : "屏幕上"}没认出「${what.slice(0, 30)}」${a.ask ? "（它说要问人）" : ""}` };
    a.x += cu.dx; a.y += cu.dy;
    const e = snap(view, a.x, a.y, region, q.prim);
    // 输入框：点框里打字的那一侧（模型指在框上就行，不必正好指在字上）
    return { ok: true, x: Math.round(a.x), y: Math.round(a.y), id: e ? e.id : null, box: e ? e.box : null, why: `模型指出：${what.slice(0, 40)}`, kind: e ? e.kind : "" };
  }
  // 单步状态转移函数：目标 + 这一帧 + 最近 3 下 → 1 个原子动作，或 GOAL_DONE / DISMISS_MODAL（执行器 30 毫秒一拍，每一下都来问）
  //   g = { goal, history: ["点 #12「搜索框」 → 变了", …], frame: 世界引擎这一帧压成的字典词, modal }
  async function decide(g, view, img0, region) {
    const cu = cut(img0, region), img = cu.img;
    const pn = profName(), prof = PROFILES[pn] || PROFILES.qwen3vl, sz = sizeFor(img, prof, maxW);
    const hist = (g.history || []).slice(-3).map((h) => (typeof h === "string" ? h : `${h.prim}${h.label ? " " + h.label : ""}`));
    const prompt = prof.fmt === "lgstep" ? LGD.step.input({ goal: g.goal, frame: g.frame, history: hist })
      : prof.fmt === "uitars" ? UITARS(`${g.goal}${g.expect ? `（做到：${g.expect}）` : ""}`, hist)
      : `你在操作这台电脑，屏幕截图见图（只是锁定的那个软件窗口）。要做到：${g.goal}。${hist.length ? `最近做了：${hist.join("；")}。` : ""}下一步只能是这些之一：click、left_double、right_single、drag、hotkey、type、scroll、wait；已经做到了是 finished（要读东西的把读到的字写进 text）；有弹窗挡着先要关掉它是 dismiss_modal。只回一行 JSON，比如 {"action":"click","point_2d":[x,y]}、{"action":"hotkey","key":"esc"}、{"action":"type","text":"…"}、{"action":"finished","text":"…"}、{"action":"dismiss_modal"}（${COORD(prof, sz)}）。不要解释。`;
    const r = await ask(img, prompt, pn + "|" + prompt + "|" + (view.sig || "") + cu.key, sz, region, prof.maxTok);
    if (r.code) return { code: r.code, why: r.why };
    const timing = { ...r.timing, crop: region ? `${region.w}×${region.h}` : "整屏" };
    let a;
    if (prof.fmt === "lgstep") {
      // 我们自己的格式：#编号直接是世界引擎的实体（执行器按编号找位置）；(x,y) 是这张图上的 0～1000
      const x = LGD.parseAction(r.text);
      if (!x) return { code: "NO_EFFECT", why: "模型的回答不是一行字典语：" + String(r.text).slice(0, 40), timing };
      if (x.done) return { done: true, text: x.text || "", timing };
      if (x.dismiss) return { dismiss: true, timing };
      a = { ...x };
      if (a.x != null && a.id == null) { a.x = (a.x * img.w) / 1000 + cu.dx; a.y = (a.y * img.h) / 1000 + cu.dy; }
      if (a.x2 != null && a.id2 == null) { a.x2 = (a.x2 * img.w) / 1000 + cu.dx; a.y2 = (a.y2 * img.h) / 1000 + cu.dy; }
      if (a.id != null) return { action: a, timing };
    } else {
      a = parse(r.text, prof, img.w, img.h, r.sentW, r.sentH);
      if (a.done) return { done: true, text: a.text || "", timing };
      if (a.dismiss) return { dismiss: true, timing };
      if (a.x != null) { a.x += cu.dx; a.y += cu.dy; } if (a.x2 != null) { a.x2 += cu.dx; a.y2 += cu.dy; }
      if (a.none || !a.prim) return { code: a.ask ? "ASK" : "NO_EFFECT", why: a.ask ? "模型说要问人" : "模型没给出能做的一下", timing };
    }
    // 指出来的点对到世界的实体上：拿到编号，手按编号跟着它
    if (a.x != null) { const e = snap(view, a.x, a.y, region); if (e) { a.id = e.id; a.box = e.box; a.label = String((e.text && e.text.value) || e.name || "").slice(0, 16); } a.x = Math.round(a.x); a.y = Math.round(a.y); }
    return { action: a, timing };
  }
  // 看视频（跟着教程做的那一层）：一个流最近的 2×2 关键帧拼图（左上 T1 最早 → 右下 T4 最新）→ 一句话说出新示范的操作。
  //   之前记下的一起给它，一样的就回「没有新的」（不重复播报）
  async function watch(grid, g) {
    const pn = profName(), prof = PROFILES[pn] || PROFILES.qwen3vl, sz = sizeFor(grid.img, prof, maxW), hist = (g.history || []).slice(-4);
    const prompt = `图里是一段教程视频按时间排的 ${grid.n} 张截图（左上 T1 最早，右边、下面越来越晚）。视频在示范怎么操作电脑上的软件。要做的事：${g.goal}。` +
      `用一句话说出这几张里新示范的那一个操作（点了哪里、打了什么字、按了什么键）。${hist.length ? "已经记下的：" + hist.join("；") + "。和它们一样就回「没有新的」。" : ""}` +
      (prof.fmt === "lgstep" ? `只回一行：示范 "做了什么" 或者 没有新的。` : "只回这一句，不要解释。");
    const r = await ask(grid.img, prompt, pn + "|watch|" + (grid.t || []).join(",") + "|" + hist.join("|"), sz, null, 120 + (prof.fmt === "uitars" ? 64 : 0));
    if (r.code) return { code: r.code, why: r.why };
    const tx = String(r.text || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim().split("\n").filter(Boolean).pop() || "";
    let said = tx.replace(/^(示范|Thought|Action)\s*[:：]?\s*/i, "").trim();
    const q = said.match(/^["“]([\s\S]*)["”]$/); if (q) said = q[1].trim();   // 整句带引号才去掉（句子里的「稻香」留着）
    return { text: said.slice(0, 200), timing: r.timing };
  }
  return { locate, decide, watch, stats: () => ({ ...stat, avgMs: stat.asks ? Math.round(stat.ms / stat.asks) : 0, profile: profName() }), clear: () => cache.clear() };
}

module.exports = { create, parse, snap, describe, sizeFor, PROFILES, UITARS };
