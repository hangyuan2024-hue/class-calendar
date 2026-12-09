// 通话字典 lg-dict 2.3.0（scripts/vendor-lg.js 拷来的，别在这里改：改源仓库再拷一次）
// lg.dict/2 参考执行器：实时状态机（不是步骤列表）。
//   云端只给任务 { goal, scope, done_condition }。本机每 30 毫秒一拍，跑一遍 OODA：
//     Observe  取世界引擎最新的一帧（lg.world/1 快照）
//     Orient   ① 终态到了没有（放音乐的事：一响就停）② 老师接手 / 又说话了没有 ③ 锁定的软件窗口在不在最前面（不在就按句柄切回）
//              ④ 有没有突然冒出来的弹窗（压一层「先关弹窗」，关掉了弹回原来的目标）⑤ 超时
//     Decide   本机小模型 = 单步状态转移函数：目标 + 这一帧 + 最近 3 下 → 1 个原子动作，或者 GOAL_DONE / DISMISS_MODAL。
//              它想的时候拍子照走：想完画面已经变了就作废重想（不盲跑）；想太久算卡住，重想、再卡就停（不卡死）
//     Act      意图层：在锁定的窗口里吗？弹窗挡着吗？要确认吗？→ 预览、动手；动完等画面有反应、停稳了，再想下一下
//   env（SPEC.md 第 5 节）：
//     world() → lg.world/1 快照 + { win, overlay, sounds, sig }    changes(t0)    wait(ms)（世界一变就醒）    now()
//     stopped?()   heard?(t0)（老师又说话了）   decide(req, view) → { action } | { done, text } | { dismiss } | { code, why }
//     locate?(q, view)（条件里的 [描述] 是哪一个）   page?(within)   fresh?()（窗口列表马上再要一次）
//     act: { open(app), focus(app,{win}), click(pt,{double,button,id,box,within,label}), drag(p0,p1,o), type(text), keys(k), scroll(dir,n,pt), confirm(text)→bool }
//     onAct?(action, said)（意图层预览）   learn?(fact)（经验，只有字典词）   practice?(sample, {seq})（微调样本 lg.step/1；seq 是第几次问小模型，和 decide 收到的 seq 一样）
//     watch?({ id, goal, history }, view) → { text } | { code, why }（跟着视频做：看流 id 最近的 2×2 关键帧拼图，说出新示范的操作）
"use strict";
const V = require("./lgd-vocab");
const S = require("./lgd-select");
const E = require("./lgd-explain");
const T = require("./lgd-task");
const F = require("./lgd-frame");
const SF = require("./lgd-stepfmt");

// 时间（毫秒）：一拍 tick；小模型想多久算卡住 think（第一下 thinkFirst：模型可能刚装进显卡）；
//   动完等画面 settle（有反应就停稳 calm 后走，一点反应没有最多等这么久）；放音乐的那一下 listen（最多听这么久），
//   quiet（这么久既没声音、画面也没反应 = 没点中，马上想下一下）；识别器还在认字时最多等 readWait 再问（只对看字的模型）
const DEF = { tick: 30, maxMs: 120000, maxActs: 40, think: 8000, thinkFirst: 30000, settle: 700, listen: 2500, quiet: 900, calm: 120, readWait: 250, open: 12000, modalActs: 4, stuck: 3 };
const fail = (code, why, extra) => ({ code, why, ...(extra || {}) });
const hasAudio = (c) => !!c && (c.c === "music" || c.c === "sound" || (c.all || c.any || []).some(hasAudio) || (c.not ? hasAudio(c.not) : false));
const MODEL_C = new Set(["appear", "gone", "becomes", "value"]);
const needsModel = (c) => !!c && (MODEL_C.has(c.c) || (c.c === "focused" && !!c.target) || (c.all || c.any || []).some(needsModel) || (c.not ? needsModel(c.not) : false));
const MODAL = { goal: "先关掉挡在前面的这个弹窗（点它自己的关闭、取消或确定；实在没有就按 Esc）", done: { c: "not", not: { c: "overlay" } }, modal: true };
const POINTY = new Set(["click", "double", "right", "drag"]);
const PLAYY = /播放|放|歌|曲|视频|play/i;
const exeOf = (w) => V.norm(String((w && w.ext && w.ext.app) || "").replace(/\.exe$/i, ""));
const boxKey = (b) => (b ? [b.x, b.y, b.w, b.h].map((v) => Math.round(v / 8)).join(",") : "");
const inB = (p, b, pad = 2) => !!b && p.x >= b.x - pad && p.y >= b.y - pad && p.x <= b.x + b.w + pad && p.y <= b.y + b.h + pad;
const hoverOnly = (c) => (c.op === "update" && (c.fields || []).every((f) => f === "state" || f === "style") && !c.cause) || !!c.stream;   // c.stream：流（在播放的视频）的关键帧，不算界面有反应、也不挡「停稳」

async function run(input, env, opt = {}) {
  const pt = T.parseTask(input);
  if (!pt.ok) return { ok: false, code: "INVALID", why: pt.errors.map((x) => `${x.path ? x.path + "：" : ""}${x.msg}`).join("；"), errors: pt.errors, acts: [] };
  const task = pt.task, o = { ...DEF, ...opt };
  const now = env.now || Date.now;
  const board = { ...(opt.board || {}) };
  const sub = (s) => String(s).replace(/\$([\p{L}\p{N}_]+)/gu, (m0, k) => (board[k] == null ? m0 : String(board[k])));
  const main = { goal: sub(task.goal), done: task.done, modal: false };
  const media = task.intent === "MEDIA_PLAY" || hasAudio(task.done);
  // 跟着视频做（乒乓注意力）：视频（流）有了新的关键帧 → 压一层「看一眼视频」，小模型看 2×2 的关键帧拼图说出示范了什么（记进黑板），再回到锁定的软件窗口里做
  const following = task.intent === "FOLLOW_VIDEO", demos = [], watched = {};
  const t0 = now();
  const out = { ok: false, goal: main.goal, plan: E.task({ ...task, goal: main.goal }), acts: [], ticks: 0, ms: 0 };
  const stack = [main], hist = [];
  let scope = null, phase = "start", pending = null, acting = null, settle = null, waitUntil = 0, finished = null;
  let noProgress = 0, discards = 0, hangs = 0, doneClaims = 0, sameAct = 0, lastActKey = "", modalActs = 0, escTried = false;
  let overlay0 = "", overlaySeen = "", readSince = 0, decSeq = 0, answered = 0, pauseSig = null;
  // 每一下的耗时（真实时间，给老师看「时间花在哪」）：等认字、小模型想、手动、等画面；env 交回来的细节（模型、手）一起记
  const trace = [];
  let stepT0 = 0, stepWait = 0, stepDisc = 0, stepThink = 0, stepModel = null;
  const doneMemo = { sig: undefined, val: false, busy: false, at: 0 };
  const located = new Map();
  // 经验（只有字典词：哪种动作、点在哪种东西上、世界怎么了）：带进来的 + 这一次学到的，都写进「这一帧」给小模型看
  const facts = (opt.facts || []).map((f) => ({ ...f }));

  const stopped = () => !!(env.stopped && env.stopped());
  const view = async () => (await env.world()) || { entities: [] };
  const within = () => (scope ? { app: scope.app, win: scope.win } : null);
  const top = () => stack[stack.length - 1];
  const finish = (f, met) => { if (!finished) finished = f ? { ok: false, failed: f } : { ok: true, goalMet: met }; };
  const pageOf = async () => { try { return env.page ? (await env.page(within())) || null : null; } catch (e) { return null; } };
  const note = (fn, x) => { if (env[fn]) { try { env[fn](x); } catch (e) {} } };
  // 微调样本交给执行的一方，带上是第几次问小模型（seq）：练兵采集时它按这个号配上那一次送给小模型的画面
  const prac = (sample, p) => { if (env.practice) { try { env.practice(sample, { seq: p && p.seq != null ? p.seq : null }); } catch (e) {} } };
  // 这个小模型看不看「这一帧」的字（字典词快照）：看字的才等识别器认完；只看图的不等（env.reads 不给 = 看字）
  const reads = () => { const r = typeof env.reads === "function" ? env.reads() : env.reads; return r == null ? true : !!r; };
  const ms = (v) => Math.max(0, Math.round(v));
  // 一下做完（或者小模型没让动手）：记一行耗时
  function stepDone(said, effect, extra = {}) {
    const e = { n: trace.length + 1, said, effect, waitMs: ms(stepWait), thinkMs: ms(stepThink), ...(stepDisc ? { discards: stepDisc } : {}), ...(stepModel ? { model: stepModel } : {}), ...extra };
    e.totalMs = stepT0 ? ms(now() - stepT0) : ms((e.thinkMs || 0) + (e.actMs || 0) + (e.settleMs || 0));
    trace.push(e); if (trace.length > 60) trace.shift();
    stepT0 = 0; stepWait = 0; stepDisc = 0; stepThink = 0; stepModel = null;
    if (env.onStep) { try { env.onStep(e); } catch (x) {} }
    return e;
  }
  // 想的时候世界变了：只有换了窗口、弹窗出来或没了、它挑的那个东西没了（或者没对上编号的点、画面变了）才作废重想。
  //   播放时间一秒一跳、识别器补认出几个字、动画——都不作废：动作对的是世界引擎的编号，手按编号盯着它走过去
  const CONTENT = new Set(["text", "control", "icon", "image"]);
  function staleWhy(p, r, w) {
    if ((w.win ? w.win.id : null) !== p.win) return "换了窗口";
    if ((w.overlay ? boxKey(w.overlay) : "") !== p.ov) return "弹窗变了";
    const a = r && r.action;
    if (a && a.id != null && !S.index(w).byId.get(a.id)) return "要点的东西没了";
    if (a && a.id == null && POINTY.has(a.prim) && p.sig && w.sig && p.sig !== w.sig) return "画面变了";
    // 换了一大块（翻页、搜索结果出来了）：锁定的窗口里，想的这段时间新冒出来的东西占了三成以上——照旧的一帧想的就不作数了。
    //   一个字的值变了（播放时间）、识别器把字补认出来，都是原来那个东西，不算新冒出来的
    const sb = scopeBox(w);
    const ents = (w.entities || []).filter((e) => e.box && CONTENT.has(e.kind) && (!sb || inB({ x: e.box.x + e.box.w / 2, y: e.box.y + e.box.h / 2 }, sb, 0)));
    const fresh = ents.filter((e) => e.born != null && e.born > p.at).length;
    if (fresh >= 5 && fresh >= ents.length * 0.3) return "画面换了一大块";
    return null;
  }

  // ---------- 条件：能用世界直接看的直接看；[描述] 要问模型（同一屏、同一个描述只问一次） ----------
  async function find(t, w) {
    if (!env.locate) return { ok: false };
    const key = JSON.stringify(t) + "|" + (w.sig || "");
    if (w.sig && located.has(key)) return located.get(key);
    const r = (await env.locate({ prim: "find", ...t, within: within() }, w)) || { ok: false };
    if (w.sig) { located.set(key, r); if (located.size > 100) located.delete(located.keys().next().value); }
    return r;
  }
  async function holds(c, w, op = {}) {
    switch (c.c) {
      case "appear": return !!(await find(c.target, w)).ok;
      case "gone": return !(await find(c.target, w)).ok;
      case "text": { const want = V.norm(sub(c.text)); return (w.entities || []).some((e) => V.norm((e.text && e.text.value) || e.name || "").includes(want)); }
      case "title": { const want = V.norm(sub(c.text)); return !!(w.win && V.norm(w.win.name || "").includes(want)); }
      case "becomes": { const r = await find(c.target, w); if (!r.ok || r.id == null) return false; const I = S.index(w), e = I.byId.get(r.id); return !!e && S.stateOk(e, c.state, I, {}); }
      case "value": { const r = await find(c.target, w); const e = r.ok && r.id != null ? S.index(w).byId.get(r.id) : null; if (!e || e.value == null) return false; const v = e.value; return c.op === "<=" ? v <= c.value : c.op === "<" ? v < c.value : c.op === ">" ? v > c.value : c.op === "=" ? Math.abs(v - c.value) < 0.02 : v >= c.value; }
      case "overlay": return !!w.overlay;
      case "focused": { const I = S.index(w); if (c.target) { const r = await find(c.target, w); const e = r.ok && r.id != null ? I.byId.get(r.id) : null; return !!e && S.focused(e, I, {}); } return I.ents.some((e) => (e.state && e.state.focused && e.role === "input") || e.role === "caret"); }
      case "sound": case "silent": case "music": {
        const want = c.app ? V.norm(String(c.app).replace(/\.exe$/i, "")) : null;
        // 声音的来源是进程名（KuGou.exe），条件里写的是软件名（酷狗音乐）：看世界里标题含这个名字的窗口是哪个进程——不用查表
        const winApps = want ? (w.entities || []).filter((e) => e.kind === "window" && V.norm(e.name || "").includes(want)).map(exeOf).filter(Boolean) : [];
        const match = (src) => { if (!want) return true; const s = V.norm(String(src || "").replace(/\.exe$/i, "")); return !!s && (s.includes(want) || want.includes(s) || winApps.some((a) => s.includes(a) || a.includes(s))); };
        // 只算这次任务开始以后响起来的（开始前就在放的不算「做到了」）
        const fresh = (s) => !op.fresh || (s.since != null && s.since >= t0 - 300), t1 = now();
        const cs = (env.changes(t0) || []).filter((x) => x.op === "sound" && x.kind === "start" && match(x.source));
        if (c.c === "music") return cs.some((x) => x.what === "music" || (!x.what && x.dur >= 1500)) || (w.sounds || []).some((s) => s.active && fresh(s) && match(s.source) && (s.what === "music" || (!s.what && s.since != null && t1 - s.since >= 1500)));
        const active = (w.sounds || []).some((s) => s.active && fresh(s) && match(s.source));
        return c.c === "sound" ? cs.length > 0 || active : !active;
      }
      case "settled": return !(env.changes(now() - 300) || []).some((x) => !hoverOnly(x));
      case "changed": return (env.changes(hist.length ? hist[hist.length - 1].t0 : t0) || []).some((x) => !hoverOnly(x) && x.kind !== "cursor");
      case "not": return !(await holds(c.not, w, op));
      case "and": { for (const x of c.all) if (!(await holds(x, w, op))) return false; return true; }
      case "or": { for (const x of c.any) if (await holds(x, w, op)) return true; return false; }
      default: return false;
    }
  }
  // ① 终态：便宜的条件每一拍都看；要问模型的，画面变了才问、不等它（问完下一拍用）
  async function doneNow(w) {
    const c = main.done;
    if (c) {
      if (!needsModel(c)) { if (await holds(c, w, { fresh: hasAudio(c) })) return "goal"; }
      else {
        const sig = w.sig || null;
        if (doneMemo.val && doneMemo.sig === sig) return "goal";
        if (!doneMemo.busy && (doneMemo.sig !== sig || !sig) && now() - doneMemo.at >= 400) {
          doneMemo.busy = true; doneMemo.at = now();
          holds(c, w, { fresh: hasAudio(c) }).then((v) => { doneMemo.sig = sig; doneMemo.val = !!v; doneMemo.busy = false; }, () => { doneMemo.busy = false; });
        }
      }
    }
    // 放音乐的事：这次开始以后响起了连续的音乐 → 熔断（剩下的一下都不做）
    if (media && !(c && hasAudio(c)) && (await holds({ c: "music", ...(task.scope ? { app: task.scope } : {}) }, w, { fresh: true }))) return "music";
    return null;
  }
  // ③ 聚光灯：锁定的软件窗口（按窗口句柄认）
  const inScope = (w) => {
    if (!scope) return true;
    const f = w.win; if (!f) return false;
    if (scope.win != null) return f.id === scope.win;
    const want = V.norm(String(scope.app || "").replace(/\.exe$/i, ""));
    return !!want && (V.norm(f.name || "").includes(want) || (!!scope.exe && exeOf(f) === scope.exe));
  };
  const winFor = (w, app) => {
    const want = V.norm(String(app || "").replace(/\.exe$/i, "")); if (!want) return null;
    const hit = (w.entities || []).filter((e) => e.kind === "window" && e.box && !(e.state && e.state.minimized) && (V.norm(e.name || "").includes(want) || (!!exeOf(e) && (exeOf(e) === want || want.includes(exeOf(e))))));
    return hit.find((e) => e.state && e.state.focused) || hit[0] || null;
  };
  const scopeBox = (w) => { if (!scope) return null; const f = (w.entities || []).find((e) => e.kind === "window" && e.id === scope.win); return f ? f.box : null; };
  // 最前面换了窗口：同一个软件（同一个进程）自己开的（对话框、设置窗口）就跟过去；别的软件跳出来的就按句柄切回来
  async function follow(w) {
    const f = w.win;
    if (f && scope.exe && exeOf(f) === scope.exe && f.id !== scope.win) { scope = { ...scope, win: f.id }; out.adopted = (out.adopted || 0) + 1; return null; }
    return refocus();
  }
  async function refocus() {
    if (!env.act.focus) return null;
    const r = await env.act.focus(scope.app, { win: scope.win });
    if (r && r.ok === false) return fail("OUT_OF_SCOPE", `锁定的「${scope.app || "窗口"}」不在最前面，也切不回去：${r.why || ""}`, { fatal: true });
    out.refocus = (out.refocus || 0) + 1;
    return null;
  }
  async function start(w) {
    overlay0 = w.overlay ? boxKey(w.overlay) : "";
    if (!task.scope) { if (w.win) scope = { app: w.win.name || "", win: w.win.id, exe: exeOf(w.win) }; phase = "decide"; return null; }
    const f = winFor(w, task.scope);
    if (f) {
      scope = { app: task.scope, win: f.id, exe: exeOf(f) }; phase = "decide";
      if (!(w.win && w.win.id === f.id)) return refocus();
      return null;
    }
    // 还没开着：系统打开（不点界面），等它的窗口出来
    if (!env.act.open) return fail("OUT_OF_SCOPE", `没找到「${task.scope}」的窗口`);
    const r = await env.act.open(task.scope);
    if (r && r.ok === false) return fail("NOT_FOUND", `打不开「${task.scope}」：${r.why || ""}`);
    phase = "opening"; waitUntil = now() + o.open;
    return null;
  }

  // ---------- Act：意图层核对 → 预览 → 动手 ----------
  function startAct(a0, w, p) {
    const a = { ...a0 }, I = S.index(w);
    const ent = (id) => (id != null ? I.byId.get(id) || null : null);
    const e = ent(a.id);
    if (a.id != null && !e) return skipAct(a, "这一帧里没有这个编号");
    if (e && a.x == null) { const q = S.pointOf(e, I); a.x = q.x; a.y = q.y; }
    if (e) { a.box = e.box; if (!a.label) a.label = String(I.own(e) || I.deep(e) || "").slice(0, 24); }
    if (a.prim === "drag") { const e2 = ent(a.id2); if (a.id2 != null && !e2) return skipAct(a, "这一帧里没有这个编号"); if (e2 && a.x2 == null) { const q = S.pointOf(e2, I); a.x2 = q.x; a.y2 = q.y; a.label2 = String(I.own(e2) || "").slice(0, 16); } }
    const said = E.action(a);
    if (POINTY.has(a.prim)) {
      if (a.x == null || (a.prim === "drag" && a.x2 == null)) return skipAct(a, "没说点哪里");
      const sb = scopeBox(w);
      if (sb && (!inB(a, sb) || (a.prim === "drag" && !inB({ x: a.x2, y: a.y2 }, sb)))) return skipAct(a, "在锁定的窗口外面，没点");
      // 弹窗挡着：点的地方不在弹窗里 → 不隔着弹窗点后面的东西，先关弹窗
      if (w.overlay && !top().modal && !inB(a, w.overlay)) { pushModal(w); hist.push({ a, said, effect: "有弹窗挡着，先关弹窗", t: now(), t0: now() }); phase = "decide"; return; }
    }
    // 要确认：点的东西写着「发送 / 删除 / 付款……」，或者目标里有这些字时按回车
    const risky = (!!a.label && V.HIGH.test(a.label)) || (a.prim === "keys" && /enter/.test(a.keys || "") && V.HIGH.test(main.goal));
    const key = e ? F.keyOf(e, I) : null;
    const A = { a, said, key, t: now(), t0: now(), pre: { sig: w.sig || null, overlay: !!w.overlay, title: w.win ? w.win.name || "" : null }, res: null, p };
    acting = A; phase = "act";
    (async () => {
      // 动手前最后看一眼：锁定的窗口还在最前面吗（窗口列表现在就再要一次）
      if (scope && env.fresh) { try { await env.fresh(); } catch (x) {} const w2 = await view(); if (!inScope(w2)) { const f = await follow(w2); if (f) return f; } }
      if (risky && env.act.confirm) { const ok = await env.act.confirm(`${said}（为了：${main.goal.slice(0, 30)}）`); if (ok === false) return { code: "DECLINED", why: "老师拦下了这一下" }; }
      note("onAct", a); if (env.onAct) { try { env.onAct(a, said); } catch (x) {} }
      A.t = now();
      return doAct(a);
    })().then((r) => { A.end = now(); A.res = r || { ok: true }; }, (x) => { A.end = now(); A.res = { code: (x && x.code) || "NO_EFFECT", why: String((x && x.message) || x) }; });
  }
  function skipAct(a, why) { hist.push({ a, said: E.action(a), effect: why, t: now(), t0: now() }); noProgress++; phase = "decide"; }
  function doAct(a, alt) {
    const wi = within(), base = { id: a.id, box: a.box, within: wi, label: a.label || "", ...(alt ? { alt } : {}) };
    switch (a.prim) {
      case "click": return env.act.click({ x: a.x, y: a.y }, base);
      case "double": return env.act.click({ x: a.x, y: a.y }, { ...base, double: true });
      case "right": return env.act.click({ x: a.x, y: a.y }, { ...base, button: "right" });
      case "drag": return env.act.drag({ x: a.x, y: a.y }, { x: a.x2, y: a.y2 }, { within: wi });
      case "keys": return env.act.keys(a.keys);
      case "type": return env.act.type(sub(a.text));
      case "scroll": return env.act.scroll(a.dir || "down", a.n || 3, a.x != null ? { x: a.x, y: a.y } : null);
      case "wait": return Promise.resolve({ ok: true, wait: Math.round(Math.min(10, a.sec || 1) * 1000) });
      default: return Promise.resolve({ code: "UNSUPPORTED", why: "不会这个动作：" + a.prim });
    }
  }
  // 一下做完、世界有了结果：记进历史（最近 3 下）、经验（字典词）、微调样本（lg.step/1）
  function record(s0, w, cs) {
    const eff = effectOf(s0.A, cs, w), alt = s0.A.alt;
    if (alt && eff !== "没反应" && env.act.learn) { try { env.act.learn({ what: s0.A.a.prim, how: alt, ok: true }); } catch (x) {} }
    hist.push({ a: s0.A.a, said: s0.A.said + (alt ? `（${alt.via === "post" ? "投进窗口点的" : "换了一种点法"}）` : ""), effect: eff, t: now(), t0: s0.t });
    if (s0.A.key) {
      const f = { fmt: "lg.fact/1", do: s0.A.a.prim, on: s0.A.key, effect: eff }; note("learn", f);
      const ex = facts.find((x) => x.do === f.do && x.on === f.on && x.effect === f.effect); if (ex) ex.n = (ex.n || 1) + 1; else facts.push({ ...f, n: 1 });
    }
    if (s0.A.p) prac(SF.sample({ goal: s0.A.p.goal, frame: s0.A.p.frameM, history: s0.A.p.historyM, output: E.action(s0.A.a, { mask: true }), effect: eff, ok: eff !== "没反应" }), s0.A.p);
    // 耗时：手（从决定动手到按完：最后核对窗口、预览、走过去、按下）、等画面（按完到停稳 / 听到 / 等满）
    const A = s0.A, end = A.end || now();
    stepDone(hist[hist.length - 1].said, eff, { actMs: ms((A.accAct || 0) + (end - (A.t0 || end))), settleMs: ms((A.accSettle || 0) + (now() - end)), settleWhy: s0.why || "", ...(A.res && A.res.timing ? { hand: A.res.timing } : {}) });
    return eff;
  }
  // 动手前就一直在变的东西（播放时间、转圈、跑马灯）：之前 2.5 秒里变过两次以上的。动手以后它们照样在变，不算「有反应」、也不挡「停稳」
  function tickersBefore(t) {
    const n = new Map();
    for (const x of env.changes(t - 2500) || []) if (x.t < t && x.op === "update" && x.id != null) n.set(x.id, (n.get(x.id) || 0) + 1);
    return new Set([...n].filter(([, k]) => k >= 2).map(([id]) => id));
  }
  const reaction = (s0) => (env.changes(s0.t) || []).filter((x) => !hoverOnly(x) && x.kind !== "cursor" && !(x.op === "update" && s0.tick && s0.tick.has(x.id)));
  function pushModal(w) { stack.push({ ...MODAL }); overlaySeen = w.overlay ? boxKey(w.overlay) : overlaySeen; modalActs = 0; escTried = false; out.modals = (out.modals || 0) + 1; }
  const playLike = (a) => a.prim === "double" || ((a.prim === "click" || a.prim === "right") && PLAYY.test(a.label || "")) || (a.prim === "keys" && /play|播放/i.test(a.keys || ""));
  function effectOf(A, cs, w) {
    if (w.overlay && !A.pre.overlay) return "弹出了一块";
    if (A.pre.title != null && w.win && (w.win.name || "") !== A.pre.title) return "标题变了";
    if (cs.some((x) => x.op === "sound" && x.kind === "start")) return "响了";
    if (cs.length) return "变了";
    return "没反应";
  }

  // ---------- 一拍 ----------
  async function tick() {
    let w = await view();                                                      // Observe
    if (phase === "start") { const f = await start(w); if (f) finish(f); return; }
    if (phase === "opening") {
      const f = winFor(w, task.scope);
      if (f) { scope = { app: task.scope, win: f.id, exe: exeOf(f) }; phase = "decide"; if (!(w.win && w.win.id === f.id)) { const r = await refocus(); if (r) finish(r); } }
      else if (now() > waitUntil) finish(fail("NOT_FOUND", `打开了「${task.scope}」，${Math.round(o.open / 1000)} 秒还没看到它的窗口`));
      return;
    }
    // Orient ① 终态（要读东西的，等小模型把读到的字交回来）
    const met = await doneNow(w);
    if (met && !(task.as && out.value == null)) { finish(null, met); return; }
    // ② 老师接手了、又说话了
    if (stopped()) { finish(fail("INTERRUPTED", "老师接手了")); return; }
    if (env.heard && env.heard(t0)) { finish(fail("INTERRUPTED", "老师又说话了：先停下来听")); return; }
    // ③ 锁定的窗口不在最前面：按句柄切回去（手上有动作在做就等它做完）；它想到一半的作废
    if (scope && !acting && !inScope(w)) {
      const f = await follow(w); if (f) { finish(f); return; }
      if (pending) { pending = null; phase = "decide"; }
      w = await view();
    }
    // ④ 弹窗：关掉了就弹回原来的目标；突然冒出来的（不是刚动完手冒的、开始时也没有）压一层「先关弹窗」
    if (top().modal && !w.overlay) { stack.pop(); hist.push({ a: null, said: "（弹窗）", effect: "关掉了", t: now(), t0: now() }); }
    if (w.overlay && !top().modal) {
      const k = boxKey(w.overlay), last = hist[hist.length - 1];
      const fromUs = !!acting || !!settle || (last && now() - last.t <= 1500);
      if (k !== overlaySeen && k !== overlay0 && !fromUs) { pushModal(w); if (pending) { pending = null; phase = "decide"; } }
    }
    // ⑥ 跟着视频做：视频（流，在锁定的窗口外面）有了没看过的关键帧，手上又没在做 → 压一层「看一眼视频」
    if (following && env.watch && !acting && !settle && (phase === "decide" || phase === "pause") && !top().modal && !top().watch) {
      const sb = scopeBox(w), ss = (w.entities || []).filter((e) => e.flow && (e.flow.keys || 0) > (watched[e.id] || 0) && (e.flow.kind === "stream" || now() - e.flow.since <= 3000) && !(sb && inB({ x: e.box.x + e.box.w / 2, y: e.box.y + e.box.h / 2 }, sb, 0))).sort((p, q) => q.box.w * q.box.h - p.box.w * p.box.h);
      if (ss.length) { stack.push({ watch: true, id: ss[0].id, keys: ss[0].flow.keys || 0, goal: "看视频里在示范什么" }); pending = null; phase = "decide"; out.watches = (out.watches || 0) + 1; }
    }
    // ⑤ 时间
    if (now() - t0 > o.maxMs) { finish(fail("TIMEOUT", `${Math.round(o.maxMs / 1000)} 秒还没做到`, { page: await pageOf() })); return; }

    switch (phase) {
      // 停一下：到点了，或者画面已经变了（不用等满）
      case "pause": if (now() >= waitUntil || (pauseSig && w.sig && w.sig !== pauseSig)) { pauseSig = null; phase = "decide"; } break;
      case "decide": {                                                         // Decide：问小模型，不等它
        if (hist.filter((h) => h.a).length >= o.maxActs) { finish(fail("REPLAN", `做了 ${o.maxActs} 下还没做到`, { page: await pageOf() })); return; }
        if (!stepT0) stepT0 = now();
        // 世界引擎的识别器还在认字（这一帧还没看清）：看字的模型等它认完再问，最多 readWait；只看图的模型不等
        if (w.pending > 0 && reads()) { if (!readSince) readSince = now(); if (now() - readSince < o.readWait) break; }
        if (readSince) { stepWait += now() - readSince; readSince = 0; }
        const g = top();
        // 看一眼视频：小模型看这个流最近的 2×2 关键帧拼图，说出新示范的操作（之前记下的一起给它，免得重复说）
        if (g.watch) {
          const p = { seq: ++decSeq, at: now(), res: null, watch: true };
          pending = p; phase = "think";
          Promise.resolve().then(() => env.watch({ id: g.id, goal: main.goal, history: demos.slice(-4) }, w)).then((r) => { p.end = now(); p.res = r || {}; }, (x) => { p.end = now(); p.res = { code: (x && x.code) || "NO_MODEL", why: String((x && x.message) || x) }; });
          break;
        }
        if (g.modal && modalActs >= o.modalActs) {
          if (!escTried) { escTried = true; startAct({ prim: "keys", keys: "esc" }, w, null); break; }
          finish(fail("BLOCKED", "有个弹窗关不掉", { page: await pageOf() })); return;
        }
        const history = hist.slice(-3).map((h) => `${h.said} → ${h.effect}`);
        const fr = F.frame(w, { within: within(), facts });
        const p = { seq: ++decSeq, sig: w.sig || null, win: w.win ? w.win.id : null, ov: w.overlay ? boxKey(w.overlay) : "", at: now(), res: null, goal: g.goal, history, frame: fr, frameM: env.practice ? F.frame(w, { within: within(), facts, maskInputs: true }) : "", historyM: hist.slice(-3).map((h) => `${h.a ? E.action(h.a, { mask: true }) : h.said} → ${h.effect}`) };
        pending = p; phase = "think";
        // 跟着视频做：目标后面带上视频里示范过的最近 3 步（最后一条最新）——视频走得比手快时，漏看的那一步还在
        const goalNow = !g.modal && demos.length ? `${g.goal}（视频里示范过的：${demos.slice(-3).map((d, i, a) => (a.length > 1 ? `${i + 1}. ` : "") + d).join("；")}）` : g.goal;
        p.goal = goalNow;
        Promise.resolve().then(() => env.decide({ seq: p.seq, goal: goalNow, history, frame: fr, within: within(), modal: !!g.modal }, w))
          .then((r) => { p.end = now(); p.res = r || { code: "NO_EFFECT", why: "模型没回" }; }, (x) => { p.end = now(); p.res = { code: (x && x.code) || "NO_MODEL", why: String((x && x.message) || x) }; });
        break;
      }
      case "think": {
        const p = pending; if (!p) { phase = "decide"; break; }
        if (!p.res) {
          // 想太久算卡住（第一下宽一点：看图模型可能刚装进显卡、第一次要编译）
          const lim = answered ? o.think : Math.max(o.think, o.thinkFirst);
          if (now() - p.at > lim) { hangs++; stepThink += now() - p.at; pending = null; phase = "decide"; out.hangs = hangs; if (hangs >= 2) { finish(fail("NO_MODEL", `本机小模型连着 ${hangs} 次想了 ${Math.round(lim / 1000)} 秒还没回：卡住了，先停下`)); return; } }
          break;
        }
        pending = null; answered++;
        stepThink += (p.end || now()) - p.at;
        if (p.res && p.res.timing) stepModel = p.res.timing;
        // 看视频回来了：记下新示范的（和记过的不重复），弹回原来的目标
        if (p.watch) {
          if (top().watch) { watched[top().id] = top().keys; stack.pop(); }
          const r = p.res, tx = String((r && r.text) || "").trim().slice(0, 200);
          if (r && r.code) hist.push({ a: null, said: "（看视频）", effect: "没看成：" + (r.why || r.code), t: now(), t0: now() });
          else if (tx && !/^没有新/.test(tx) && !demos.some((d) => V.norm(d) === V.norm(tx))) { demos.push(tx); board["示范"] = tx; out.demos = demos.slice(); hist.push({ a: null, said: "（看视频）", effect: "示范：" + tx.slice(0, 40), t: now(), t0: now() }); }
          stepDone("（看视频）", r && r.code ? "没看成" : tx && !/^没有新/.test(tx) ? "示范：" + tx.slice(0, 24) : "没有新的");
          phase = "decide"; break;
        }
        // 想的时候世界变了：换了窗口、弹窗变了、它挑的东西没了 → 这个答案作废，照新的一帧重想（不盲跑）；别的变化不作废（见 staleWhy）
        const stale = staleWhy(p, p.res, w);
        if (stale && discards < 2) { discards++; stepDisc++; out.discarded = (out.discarded || 0) + 1; (out.discardWhy = out.discardWhy || []).push(stale); phase = "decide"; break; }
        discards = 0; hangs = 0;
        const r = p.res;
        const learnOut = (output, effect) => prac(SF.sample({ goal: p.goal, frame: p.frameM, history: p.historyM, output, effect }), p);
        if (r.code === "NO_MODEL" || r.code === "BLIND") { finish(fail(r.code, r.why)); return; }
        if (r.code === "ASK") { finish(fail("ASK", r.why || "要先问老师")); return; }
        if (r.done) {
          if (top().modal) { if (!w.overlay) stack.pop(); else modalActs++; phase = "decide"; break; }
          if (r.text != null && r.text !== "") out.value = String(r.text).slice(0, 400);
          if (!main.done) { learnOut(E.action({ done: true, text: r.text }), "做完了"); finish(null, "model"); return; }
          // 小模型说做完了：照这一帧把终态核对一次（要问模型的条件这里等它答完——画面一直在补认字时，平时的终态检查可能还没赶上这一帧）
          if ((!task.as || out.value != null) && (await holds(main.done, w, { fresh: hasAudio(main.done) }))) { learnOut(E.action({ done: true, text: r.text }), "做完了"); stepDone("GOAL_DONE", "终态到了"); finish(null, "goal"); return; }
          // 写了终态：小模型说做完了，可终态还没到——不信它，记一笔接着看
          doneClaims++; hist.push({ a: null, said: "GOAL_DONE", effect: `可「${E.cond(main.done)}」还没到`, t: now(), t0: now() });
          stepDone("GOAL_DONE", "终态还没到");
          if (doneClaims >= o.stuck) { finish(fail("REPLAN", `小模型说做完了，可「${E.cond(main.done)}」一直没到`, { page: await pageOf() })); return; }
          waitUntil = now() + 400; pauseSig = w.sig || null; phase = "pause"; break;
        }
        if (r.dismiss) {
          if (w.overlay && !top().modal) { learnOut("DISMISS_MODAL", "压一层关弹窗"); pushModal(w); stepDone("DISMISS_MODAL", "压一层关弹窗"); }
          else { hist.push({ a: null, said: "DISMISS_MODAL", effect: "没看到弹窗", t: now(), t0: now() }); noProgress++; stepDone("DISMISS_MODAL", "没看到弹窗"); }
          phase = "decide"; break;
        }
        if (!r.action) {
          noProgress++; hist.push({ a: null, said: "（没想出来）", effect: r.why || "模型没给出能做的一下", t: now(), t0: now() });
          stepDone("（没想出来）", String(r.why || "模型没给出能做的一下").slice(0, 40));
          if (noProgress >= o.stuck) { finish(fail("REPLAN", `本机小模型想不出下一下：${r.why || ""}`, { page: await pageOf() })); return; }
          waitUntil = now() + 300; pauseSig = w.sig || null; phase = "pause"; break;
        }
        startAct(r.action, w, p);                                              // Act
        break;
      }
      case "act": {
        if (!acting || !acting.res) break;
        const A = acting, r = A.res; acting = null;
        if (r.code === "DECLINED" || r.code === "INTERRUPTED" || r.fatal) { finish(fail(r.code, r.why)); return; }
        if (r.code) {
          hist.push({ a: A.a, said: A.said, effect: r.code === "OUT_OF_SCOPE" ? "在锁定的窗口外面，没点" : "没做成：" + (r.why || r.code), t: now(), t0: A.t });
          stepDone(A.said, hist[hist.length - 1].effect, { actMs: ms((A.end || now()) - (A.t0 || now())) });
          noProgress++; if (noProgress >= o.stuck) { finish(fail("REPLAN", "连着几下都没做成：" + (r.why || r.code), { page: await pageOf() })); return; }
          phase = "decide"; break;
        }
        if (top().modal) modalActs++;
        const tA = r.at || A.t;
        settle = { A, t: tA, until: now() + (r.wait ? r.wait : media && playLike(A.a) ? o.listen : o.settle), hold: r.wait ? now() + r.wait : 0, listen: media && playLike(A.a), why: "", tick: tickersBefore(tA) };
        phase = "settle"; break;
      }
      case "settle": {
        const s0 = settle, cs = reaction(s0);
        const lastT = cs.reduce((m, x) => Math.max(m, x.t || 0), 0), timeUp = now() >= s0.until;
        const reacted = cs.length > 0 || (!!w.overlay !== !!s0.A.pre.overlay) || (s0.A.pre.title != null && !!w.win && (w.win.name || "") !== s0.A.pre.title);
        // 放音乐的那一下：响了（或者画面有反应、像在加载）就听下去，等耳朵认出连续的音乐（终态一到这一拍就停，不用等满）；
        //   quiet 这么久既没声音、画面也没反应 = 没点中，马上想下一下；弹出东西了也不等
        let why = "";
        if (s0.hold) why = now() >= s0.hold ? "等够了" : "";
        else if (s0.listen) {
          const popped = !!w.overlay && !s0.A.pre.overlay;
          const heard = (env.changes(s0.t) || []).some((x) => x.op === "sound" && x.kind === "start") || (w.sounds || []).some((x) => x.active && x.since != null && x.since >= s0.t - 300);
          why = popped ? "弹出了一块" : timeUp ? (heard ? "听满了" : "等满了") : !heard && !reacted && now() - s0.t >= o.quiet ? "没声音也没反应" : "";
        } else why = reacted && (!lastT || now() - lastT >= o.calm) ? "停稳了" : timeUp ? (reacted ? "等满了" : "没反应") : "";
        if (!why) break;
        s0.why = why;
        // 点了没反应：换一种点法再点这一下（不认模拟点击的软件：投进窗口），成了告诉执行的一方记住——不算小模型又想了一下
        if (!s0.A.alt && (s0.A.a.prim === "click" || s0.A.a.prim === "double" || s0.A.a.prim === "right") && effectOf(s0.A, cs, w) === "没反应" && env.act.alt) {
          let alts = []; try { alts = (await env.act.alt(s0.A.a.prim, { point: s0.A.a })) || []; } catch (x) { alts = []; }
          if (alts.length) {
            const A2 = { ...s0.A, alt: alts[0], res: null, t: now(), t0: now(), accAct: (s0.A.accAct || 0) + ((s0.A.end || now()) - (s0.A.t0 || now())), accSettle: (s0.A.accSettle || 0) + (now() - (s0.A.end || now())) }; settle = null; acting = A2; phase = "act";
            doAct(A2.a, alts[0]).then((r) => { A2.end = now(); A2.res = r || { ok: true }; }, (x) => { A2.end = now(); A2.res = { code: (x && x.code) || "NO_EFFECT", why: String((x && x.message) || x) }; });
            break;
          }
        }
        const eff = record(s0, w, cs);
        const k = s0.A.said + "|" + (s0.A.pre.sig || "");
        // 跟着视频做时「等」是在等视频示范下一步：不算没进展
        const waitingVideo = following && s0.A.a.prim === "wait";
        sameAct = k === lastActKey && !waitingVideo ? sameAct + 1 : 0; lastActKey = k;
        noProgress = eff === "没反应" ? (waitingVideo ? noProgress : noProgress + 1) : 0;
        settle = null;
        if (noProgress >= o.stuck || (sameAct >= 2 && eff === "没反应")) { finish(fail("REPLAN", `连着 ${noProgress} 下都没反应（${s0.A.said}）`, { page: await pageOf() })); return; }
        phase = "decide"; break;
      }
      default: break;
    }
  }

  while (!finished) {
    const ts = now();
    try { await tick(); } catch (x) { finish(fail((x && x.code) || "NO_EFFECT", String((x && x.message) || x))); }
    out.ticks++;
    if (finished) break;
    await env.wait(Math.max(1, o.tick - (now() - ts)));
  }
  // 手上还有动作在做：等它做完再交（最多 3 秒），别把鼠标丢在半路
  for (const end = now() + 3000; acting && !acting.res && now() < end; ) await env.wait(50);
  if (acting && acting.res && !acting.res.code) { const tA = acting.res.at || acting.t; settle = { A: acting, t: tA, tick: tickersBefore(tA) }; }
  // 最后一下（比如那一下双击，音乐一响终态就到了）还没记：照现在的世界记上
  if (settle) { try { const w = await view(); if (!settle.why) settle.why = finished.ok ? "终态到了" : "停下了"; record(settle, w, reaction(settle)); } catch (x) {} settle = null; }
  out.ok = finished.ok;
  if (finished.goalMet) out.goalMet = finished.goalMet;
  if (finished.failed) { out.failed = finished.failed; out.code = finished.failed.code; out.why = finished.failed.why; }
  out.acts = hist.map((h) => ({ said: h.said, effect: h.effect }));
  out.ms = now() - t0;
  // 时间花在哪：每一下一行（trace），加起来一份（timing）。other = 开软件、切窗口、开头准备、两下之间的空拍
  out.trace = trace.slice();
  const sum = (k) => trace.reduce((n, e) => n + (e[k] || 0), 0);
  const tm = { steps: trace.length, thinkMs: sum("thinkMs"), waitMs: sum("waitMs"), actMs: sum("actMs"), settleMs: sum("settleMs"), discards: out.discarded || 0, totalMs: out.ms };
  tm.otherMs = Math.max(0, tm.totalMs - tm.thinkMs - tm.waitMs - tm.actMs - tm.settleMs);
  out.timing = tm;
  out.scope = scope ? { app: scope.app, win: scope.win } : null;
  if (task.as && out.value != null) out.vars = { [task.as]: out.value };
  out.facts = facts.filter((f) => f.n);
  return out;
}
module.exports = { run, DEF };
