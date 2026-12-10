// 决策大脑：本机的看图模型（Qwen3-VL-2B，跑在本机的看图引擎 llama-server 上，6G 显卡整个放得下；以后换成照 lg.step/1 微调过的本机小模型）
//   字典（lg.dict/1）里每一步说的是「对 [描述] 做 8 个原语之一」或者「做 [想要的结果]」：
//     · locate：指出 [描述] 是哪一个
//     · decide：只给想要的结果，模型挑下一下做什么（8 个原语之一，或者做到了 / 先关弹窗 / 要问人）
//   模型看的不只是截图：世界引擎从同一个画面认出来的东西（「这一帧」，每个东西带 #编号）一起给它。
//     以前只给截图：小模型认不准界面上的小字、小框，指的坐标常常偏到旁边（乱点）。
//     现在它可以直接说「点 #12」：编号是世界引擎给的，手按编号盯着那个东西走过去（挪了、变色了也是它），点完按世界的状态核对；
//     这一帧里没有的（没有字的图标、画面里的东西）才用图上的坐标（0～1000），坐标再对到世界的实体上。
//   回答是我们自己的一行 JSON：动作名就是字典的 8 个原语（click / double / right / drag / keys / type / scroll / wait）。
//   同一屏、同一个问题只问一次（答案一样，鼠标不会在几个同名的东西之间来回跑）。没有任何软件的规则、任何挑选规则。
"use strict";
const RASTER = require("./raster");
const LGD = require("./lgd-index");

// maxTok：一次最多写多少 token——一下动作只要一行（JSON 二三十个 token）。
//   以前一律 300：小模型偶尔不听「不要解释」一路写下去，一秒三四十个 token，就是好几秒白等
const PROFILES = {
  // 本机看图模型（Qwen3-VL）：截图 + 这一帧（#编号），回一行 JSON
  qwen3vl: { fmt: "json", maxTok: 64 },
  // 照 lg.step/1 微调过的本机小模型（我们自己的格式）：输入 = 目标 + 世界引擎这一帧（字典词）+ 最近 3 下，输出一行字典语（点 #编号、GOAL_DONE、DISMISS_MODAL……）
  lgstep: { fmt: "lgstep", maxTok: 48 },
};
const sizeFor = (img, prof, maxW) => { const k = Math.min(1, maxW / img.w); return { w: Math.round(img.w * k), h: Math.round(img.h * k) }; };
// 动作名：字典的 8 个原语；模型偶尔写成别的叫法也认
const ACT = { click: "click", tap: "click", left_single: "click", double: "double", double_click: "double", left_double: "double", right: "right", right_click: "right", right_single: "right",
  drag: "drag", select: "drag", keys: "keys", key: "keys", hotkey: "keys", press: "keys", type: "type", input: "type", scroll: "scroll", wait: "wait" };
const VERB = { click: "点击", double: "双击", right: "右键点击", drag: "按住拖动", drop: "拖到", scroll: "在这里滚动", read: "读出上面的字", find: "找到" };
// 这一帧给看图模型的那一份：每一行后面标上它在图上的位置 @(x,y)（0～1000，和 point_2d 一样），模型把编号和图上看到的东西对上；
//   截短一些（它还看着图），弹窗里的、靠上的在前面（frame 已经这样排好了）
const FRAME_CHARS = 1500;
function anchor(fr, view, R) {
  if (!fr || !view || !R || !R.w || !R.h) return fr || "";
  const by = new Map((view.entities || []).map((e) => [e.id, e]));
  return String(fr).split("\n").map((l) => {
    const m = l.match(/^#(\d+)\s/), e = m && by.get(+m[1]);
    if (!e || !e.box) return l;
    const x = Math.round(((e.box.x + e.box.w / 2 - R.x) / R.w) * 1000), y = Math.round(((e.box.y + e.box.h / 2 - R.y) / R.h) * 1000);
    return x < 0 || y < 0 || x > 1000 || y > 1000 ? l : `${l} @(${x},${y})`;
  }).join("\n");
}
function clip(fr) {
  const ls = String(fr || "").split("\n"); const out = []; let n = 0;
  for (let i = 0; i < ls.length; i++) { if (n + ls[i].length > FRAME_CHARS) { out.push(`…（还有 ${ls.length - i} 个）`); break; } out.push(ls[i]); n += ls[i].length + 1; }
  return out.join("\n");
}
const PT = "按图的宽和高归一化到 0～1000";

function describe(q) {
  let s = String(q.desc || "").trim();
  if (q.text) s += q.text.is != null ? `（上面写着「${q.text.is}」）` : q.text.has != null ? `（上面的字含「${q.text.has}」）` : "";
  if (q.states && q.states.length) s += `（状态：${q.states.join("、")}）`;
  if (q.nth) s += q.nth > 0 ? `（一样的有好几个，要从上往下第 ${q.nth} 个）` : `（一样的有好几个，要倒数第 ${-q.nth} 个）`;
  return s || "（没写）";
}

// 模型的回答（一行 JSON）→ 一下动作。坐标（0～1000）换成送进去那张图上的像素；#编号原样留着（后面核对这一帧里有没有）
//   {"action":"click","id":12} / {"action":"double","point_2d":[x,y]} / {"action":"keys","key":"ctrl+a"} / {"action":"type","text":"…"}
//   {"action":"scroll","id":3,"direction":"down"} / {"action":"drag","id":5,"to":9} / {"action":"wait"}
//   {"action":"finished","text":"…"} / {"action":"dismiss_modal"} / {"action":"ask_user"} / {"none":true}；找东西时 {"id":12} / {"point_2d":[x,y]}
function parse(text, W, H) {
  const t = String(text || "").replace(/<think>[\s\S]*?<\/think>/g, "");
  const toPx = (v) => (Array.isArray(v) && v.length >= 2 && v.slice(0, 4).every((x) => Number.isFinite(+x)) ? (v.length >= 4 ? { x: ((+v[0] + +v[2]) / 2) * W / 1000, y: ((+v[1] + +v[3]) / 2) * H / 1000 } : { x: (+v[0] * W) / 1000, y: (+v[1] * H) / 1000 }) : null);
  const idOf = (v) => { const m = v == null ? null : String(v).match(/^\s*#?\s*(\d+)\s*$/); return m ? +m[1] : null; };
  const jm = t.match(/\{[\s\S]*\}/);
  let j = null;
  if (jm) { try { j = JSON.parse(jm[0]); } catch (e) { try { j = JSON.parse(jm[0].replace(/'/g, '"')); } catch (e2) { j = null; } } }
  if (Array.isArray(j)) j = j[0];
  if (!j || typeof j !== "object") {
    // 没写 JSON、写成了一行字典语（点 #12、GOAL_DONE……）：也认
    const x = LGD.parseAction(t);
    if (!x) return { none: true, raw: t.slice(0, 120) };
    if (x.x != null && x.id == null) { x.x = (x.x * W) / 1000; x.y = (x.y * H) / 1000; }
    if (x.x2 != null && x.id2 == null) { x.x2 = (x.x2 * W) / 1000; x.y2 = (x.y2 * H) / 1000; }
    return x;
  }
  const act = String(j.action || "").toLowerCase();
  if (j.none || j.found === false) return { none: true };
  if (act === "ask_user" || act === "call_user" || j.ask) return { none: true, ask: true };
  if (j.done || act === "finished" || act === "goal_done" || act === "done") return { done: true, text: j.text != null ? String(j.text) : j.content != null ? String(j.content) : "" };
  if (act === "dismiss_modal" || j.dismiss) return { dismiss: true };
  const prim = act ? ACT[act] : "click";
  if (!prim) return { none: true, raw: t.slice(0, 120) };
  const a = { prim };
  const id = idOf(j.id != null ? j.id : j.target);
  if (id != null) a.id = id;
  const p0 = toPx(j.point_2d || j.point || j.coordinate || j.bbox_2d || j.box);
  if (p0) { a.x = p0.x; a.y = p0.y; }
  const id2 = idOf(j.to != null ? j.to : j.id2);
  if (id2 != null) a.id2 = id2;
  const p1 = toPx(j.end_2d || j.end); if (p1) { a.x2 = p1.x; a.y2 = p1.y; }
  if (j.key != null || j.keys != null) a.keys = String(j.key != null ? j.key : j.keys).trim().replace(/\s+/g, "+").toLowerCase();
  if (j.text != null) a.text = String(j.text);
  if (j.direction) a.dir = (String(j.direction).match(/up|down|left|right/i) || ["down"])[0].toLowerCase();
  if (j.n != null && Number.isFinite(+j.n)) a.n = Math.max(1, Math.min(30, Math.round(+j.n)));
  return a;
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
const labelOf = (e) => String((e && e.text && e.text.value) || (e && e.name) || "").slice(0, 16);
// 模型回的这一下用不了的原因（null = 能用）
function unusable(a, g, view, region) {
  if (!a) return "没看懂";
  if (a.done || a.ask) return null;
  if (a.dismiss) return g.modal || (g.overlay && !g.noDismiss) ? null : "这一帧里没有弹窗";
  if (a.none) return "什么动作都没给";
  if (!a.prim) return "什么动作都没给";
  const known = a.id != null && (view.entities || []).some((e) => e.id === a.id && e.box);
  if (a.id != null && !known && a.x == null && a.prim !== "type") return `编号 #${a.id} 这一帧里没有`;
  if ((a.prim === "click" || a.prim === "double" || a.prim === "right" || a.prim === "drag") && a.id == null && a.x == null) return "要点却没说点哪（编号或坐标）";
  return null;
}

function create(o = {}) {
  const profName = () => (typeof o.profile === "function" ? o.profile() : o.profile) || "qwen3vl";
  const profOf = () => { const pn = profName(); return { pn, prof: PROFILES[pn] || PROFILES.qwen3vl }; };
  const maxW = o.maxW || 1280;
  const cache = new Map(), stat = { asks: 0, cached: 0, ms: 0, maxMs: 0, fails: 0, byId: 0, byPoint: 0, badId: 0, reasks: 0 };
  const now = o.now || Date.now;
  // 图片编码：宿主给了原生的（Electron 的 JPEG，几毫秒）就用它，没有用 PNG
  const encode = (im) => { try { const u = o.encode ? o.encode(im) : null; if (u) return u; } catch (e) {} return RASTER.toDataUrl(im); };
  async function ask(img, prompt, key, sz, region, maxTok) {
    if (!o.call) return { code: "NO_MODEL", why: "本机看图模型没准备好（看图引擎没开）" };
    if (key && cache.has(key)) { stat.cached++; const c = cache.get(key); return { ...c, timing: { cached: true } }; }
    const tP = now();
    const sent = sz.w !== img.w || sz.h !== img.h ? RASTER.scale(img, sz.w, sz.h) : img;
    const url = encode(sent), prepMs = now() - tP;
    const t0 = now(); let text = "", mt = null;
    // region：这张图是从整屏的哪一块裁下来的（模型用不着，调试、测试用）；onTiming：本机模型报回这一次读、写各花了多久
    try { stat.asks++; text = String((await o.call([url], prompt, { temperature: 0, maxTokens: maxTok || 64, gui: true, ...(region ? { region } : {}), onTiming: (x) => { mt = x; } })) || ""); }
    catch (e) { stat.fails++; return { code: "NO_MODEL", why: "本机看图模型没答上来：" + String(e.message || e).slice(0, 80) }; }
    const d = now() - t0; stat.ms += d; if (d > stat.maxMs) stat.maxMs = d;
    const r = { text };
    if (key) { cache.set(key, r); if (cache.size > 200) cache.delete(cache.keys().next().value); }
    return { ...r, timing: { prepMs, callMs: d, w: sent.w, h: sent.h, ...(mt ? { model: mt } : {}) } };
  }
  // 锁定的窗口：只把这一块裁下来给模型看（小图更快，也看不到别的窗口），指出来的坐标再加回窗口的左上角
  const cut = (img, region) => (region ? { img: RASTER.crop(img, region.x, region.y, region.w, region.h), dx: region.x, dy: region.y, key: `@${region.x},${region.y},${region.w}x${region.h}` } : { img, dx: 0, dy: 0, key: "" });
  // 模型说的 #编号：这一帧里真有、而且（锁定了窗口时）在这个窗口里才算；不然看它有没有给坐标
  const entOf = (view, id, region) => { const e = (view.entities || []).find((x) => x.id === id && x.box); if (!e) return null; if (region) { const cx = e.box.x + e.box.w / 2, cy = e.box.y + e.box.h / 2; if (cx < region.x || cy < region.y || cx > region.x + region.w || cy > region.y + region.h) return null; } return e; };
  const frameOf = (view, within) => { try { return view && view.entities ? LGD.frame(view, { within, max: 40, chars: FRAME_CHARS }) : ""; } catch (e) { return ""; } };

  // 指出 [描述] 是哪里
  async function locate(q, view, img0, region) {
    const cu = cut(img0, region), img = cu.img;
    const { pn, prof } = profOf(), what = describe(q), sz = sizeFor(img, prof, maxW);
    const fr = clip(anchor(q.frame || frameOf(view, q.within), view, region || { x: 0, y: 0, w: img0.w, h: img0.h }));
    const prompt = `图是电脑屏幕的截图（${region ? "只是锁定的那个软件窗口" : "整个屏幕"}）。「这一帧」是世界引擎从同一个画面认出来的东西：#编号是它给的，@(x,y) 是它在图上的位置（0～1000）。
【找】${what}${q.prim && VERB[q.prim] && q.prim !== "find" ? `（要${VERB[q.prim]}它）` : ""}
【这一帧】
${fr || "（没认出东西：只看图）"}
【回答】只回一行 JSON：找到了回 {"id":编号}；这一帧里没有、只在图上看得到的，回 {"point_2d":[x,y]}（它的中心，${PT}）；屏幕上没有就回 {"none":true}。不要解释。`;
    const r = await ask(img, prompt, pn + "|" + prompt + "|" + (view.sig || "") + cu.key, sz, region, Math.min(64, prof.maxTok || 64));
    if (r.code) return { ok: false, code: r.code, why: r.why };
    const a = parse(r.text, img.w, img.h);
    if (a.id != null) {
      const e = entOf(view, a.id, region);
      if (e) { stat.byId++; return { ok: true, x: Math.round(e.box.x + e.box.w / 2), y: Math.round(e.box.y + e.box.h / 2), id: e.id, box: e.box, why: `模型指出：${what.slice(0, 40)}（#${e.id}）`, kind: e.kind }; }
      stat.badId++; delete a.id;
    }
    // 模型说找不到：当没找到——执行器等画面变了再问，还没有就先试「返回」、再请大模型重新拆
    if (a.none || a.x == null) return { ok: false, code: "NOT_FOUND", why: `模型在${region ? "这个窗口里" : "屏幕上"}没认出「${what.slice(0, 30)}」${a.ask ? "（它说要问人）" : ""}` };
    stat.byPoint++;
    a.x += cu.dx; a.y += cu.dy;
    const e = snap(view, a.x, a.y, region, q.prim);
    return { ok: true, x: Math.round(a.x), y: Math.round(a.y), id: e ? e.id : null, box: e ? e.box : null, why: `模型指出：${what.slice(0, 40)}`, kind: e ? e.kind : "" };
  }
  // 单步状态转移函数：目标 + 这一帧 + 最近 3 下 → 1 个原子动作，或 GOAL_DONE / DISMISS_MODAL（执行器 30 毫秒一拍，每一下都来问）
  //   g = { goal, history: ["点 #12「搜索框」 → 变了", …], frame: 世界引擎这一帧压成的字典词, modal }
  async function decide(g, view, img0, region) {
    const cu = cut(img0, region), img = cu.img;
    const { pn, prof } = profOf(), sz = sizeFor(img, prof, maxW);
    const hist = (g.history || []).slice(-3).map((h) => (typeof h === "string" ? h : `${h.prim}${h.label ? " " + h.label : ""}`));
    // 弹窗那一行：在关弹窗那一层 → 只说怎么关；这一帧有（还算数的）弹窗 → 可以说先关；没有、或者刚认定那块不是弹窗 → 不许说关弹窗，做正事
    const modalLine = g.modal ? `这一层是关弹窗：点弹窗自己的关闭 / 取消 / 确定（写它的编号），或者 {"action":"keys","key":"esc"}；图上根本没有弹窗就回 {"action":"finished"}`
      : g.overlay && !g.noDismiss ? `有弹窗挡着、要先关掉：{"action":"dismiss_modal"}` : `这一帧没有弹窗：不要回 dismiss_modal，直接做正事`;
    // 刚点的搜索框正下方冒出来的热搜 / 历史（世界之眼认成「搜索下拉联想框」）：不是弹窗，接着打字；要的那一项正好在里面也可以直接点
    const ddLine = view && view.dropdown && !g.modal ? `\n搜索框下面弹出的是下拉联想（热搜 / 搜索历史），不是弹窗：接着打字就行；要的那一项正好在里面，也可以直接点它` : "";
    const prompt = prof.fmt === "lgstep" ? LGD.step.input({ goal: g.goal, frame: g.frame, history: hist })
      : `你在操作这台电脑。图是${region ? "锁定的那个软件窗口" : "整个屏幕"}的截图；「这一帧」是世界引擎从同一个画面认出来的东西：#编号是它给的（点编号最准），@(x,y) 是它在图上的位置（0～1000）。
【目标】${g.goal}${g.expect ? `（做到：${g.expect}）` : ""}
【最近做了】${hist.length ? "\n" + hist.map((h, i) => `${i + 1}. ${h}`).join("\n") : "（还没动手）"}
【这一帧】
${clip(anchor(g.frame, view, region || { x: 0, y: 0, w: img0.w, h: img0.h })) || "（没认出东西：只看图）"}
【回答】只回一行 JSON，下一下只做一件事：
点 / 双击 / 右键：{"action":"click","id":编号}（double、right 一样写）；这一帧里没有、只在图上看得到的，写 "point_2d":[x,y]（${PT}）
拖：{"action":"drag","id":编号,"to":编号}　按键：{"action":"keys","key":"ctrl+a"}　滚动：{"action":"scroll","id":编号,"direction":"down"}　等一下：{"action":"wait"}
打字：{"action":"type","id":框的编号,"text":"要打的字"}（先点进框才打得进去：写上框的编号，没点进去执行器先替你点）
已经做到了：{"action":"finished","text":"要读的字（没有就空着）"}　做不到、要问人：{"action":"ask_user"}
${modalLine}${ddLine}
必须回一个具体动作，不要空着。不要解释。`;
    let r = await ask(img, prompt, pn + "|" + prompt + "|" + (view.sig || "") + cu.key, sz, region, prof.maxTok);
    if (r.code) return { code: r.code, why: r.why };
    // 回的用不了（空着、没弹窗还说关弹窗、编号这一帧里没有、点却没说点哪）：马上再问一次，说清楚哪里不对、这次必须给正事的下一下——不让主循环空转
    if (prof.fmt !== "lgstep") {
      const bad = unusable(parse(r.text, img.w, img.h), g, view, region);
      if (bad) {
        stat.reasks++;
        const p2 = prompt + `\n【上一次】你回的「${String(r.text).replace(/\s+/g, " ").slice(0, 60)}」用不了：${bad}。这次必须回${g.modal ? "关掉这个弹窗的那一下（或者 finished）" : "主目标的下一下具体动作（点 / 打字 / 按键 / 滚动），不要回 dismiss_modal，不要空着"}。`;
        const r2 = await ask(img, p2, pn + "|" + p2 + "|" + (view.sig || "") + cu.key, sz, region, prof.maxTok);
        if (!r2.code) r = { ...r2, timing: { ...r2.timing, reasked: true } };
      }
    }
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
      a = parse(r.text, img.w, img.h);
      if (a.done) return { done: true, text: a.text || "", timing };
      if (a.dismiss) return { dismiss: true, timing };
      if (a.none || !a.prim) return { code: a.ask ? "ASK" : "NO_EFFECT", why: a.ask ? "模型说要问人" : "模型没给出能做的一下", timing };
      if (a.x != null) { a.x += cu.dx; a.y += cu.dy; } if (a.x2 != null) { a.x2 += cu.dx; a.y2 += cu.dy; }
      // #编号：这一帧里真有才用（手按编号盯着它）；编错了的扔掉，有坐标就按坐标，都没有就算没给出能做的一下
      //   （位置、上面的字由执行器按编号从这一帧里取：输入框点打字的那一侧）
      if (a.id != null) { if (entOf(view, a.id, region)) stat.byId++; else { stat.badId++; delete a.id; } }
      if (a.prim === "type") { delete a.x; delete a.y; return { action: a, timing }; }   // 打字：编号是往哪个框打（执行器没点进去就先替它点）
      if (a.id2 != null && !entOf(view, a.id2, region)) delete a.id2;
      if (a.id != null) { delete a.x; delete a.y; return { action: a, timing }; }
      const needsPlace = a.prim === "click" || a.prim === "double" || a.prim === "right" || a.prim === "drag";
      if (needsPlace && a.x == null) return { code: "NO_EFFECT", why: "模型给的编号这一帧里没有：" + String(r.text).slice(0, 40), timing };
      if (a.prim === "drag" && a.id2 == null && a.x2 == null) return { code: "NO_EFFECT", why: "拖到哪里没说清", timing };
    }
    // 指出来的点对到世界的实体上：拿到编号，手按编号跟着它
    if (a.x != null) { stat.byPoint++; const e = snap(view, a.x, a.y, region); if (e) { a.id = e.id; a.box = e.box; a.label = labelOf(e); } a.x = Math.round(a.x); a.y = Math.round(a.y); }
    return { action: a, timing };
  }
  // 看视频（跟着教程做的那一层）：一个流最近的 2×2 关键帧拼图（左上 T1 最早 → 右下 T4 最新）→ 一句话说出新示范的操作。
  //   之前记下的一起给它，一样的就回「没有新的」（不重复播报）
  async function watch(grid, g) {
    const { pn, prof } = profOf(), sz = sizeFor(grid.img, prof, maxW), hist = (g.history || []).slice(-4);
    const prompt = `图里是一段教程视频按时间排的 ${grid.n} 张截图（左上 T1 最早，右边、下面越来越晚）。视频在示范怎么操作电脑上的软件。要做的事：${g.goal}。` +
      `用一句话说出这几张里新示范的那一个操作（点了哪里、打了什么字、按了什么键）。${hist.length ? "已经记下的：" + hist.join("；") + "。和它们一样就回「没有新的」。" : ""}` +
      (prof.fmt === "lgstep" ? `只回一行：示范 "做了什么" 或者 没有新的。` : "只回这一句，不要解释。");
    const r = await ask(grid.img, prompt, pn + "|watch|" + (grid.t || []).join(",") + "|" + hist.join("|"), sz, null, 120);
    if (r.code) return { code: r.code, why: r.why };
    const tx = String(r.text || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim().split("\n").filter(Boolean).pop() || "";
    let said = tx.replace(/^示范\s*[:：]?\s*/, "").trim();
    const q = said.match(/^["“]([\s\S]*)["”]$/); if (q) said = q[1].trim();   // 整句带引号才去掉（句子里的「稻香」留着）
    return { text: said.slice(0, 200), timing: r.timing };
  }
  return { locate, decide, watch, stats: () => ({ ...stat, avgMs: stat.asks ? Math.round(stat.ms / stat.asks) : 0, profile: profName() }), clear: () => cache.clear() };
}

module.exports = { create, parse, snap, describe, sizeFor, PROFILES, clip, anchor, unusable };
