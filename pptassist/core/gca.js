// GCA v1.0 · 总调度（gca）：看（gca-see）→ 想（云端规划 gca-plan / 记忆 gca-mem / 转正的 2B）→ 指（gca-ground）→ 做（手）
//   → 等画面稳 → 再看 → 按预期核对 → 对不上马上停、带着新清单重新规划。
//   防打转：同一个页面同一下做到第 3 次换办法、第 4 次停；连着 4 下画面一点没变停；每件事的规划次数、步数、时间都有上限。
//   和执行无关的东西（屏幕怎么认、手怎么动、云端怎么问）全在 env 里，测试里换成假的；pc.js 里换成真驱动和真的手。
"use strict";
const SEE = require("./gca-see");
const PLAN = require("./gca-plan");
const GROUND = require("./gca-ground");
const MEM = require("./gca-mem");
const LEARN = require("./gca-learn");
const ICONS = require("./gca-icons");
const AUDIT = require("./gca-audit");
const DETECT = require("./gca-detect");
const DELTA = require("./gca-delta");
const TXT = require("./sight-text");

const VERSION = "1.0.0";
// 撤不回的动作：目标上写着这些字，规划没标风险也当有风险（倒数，老师能拦）
const RISKY_TXT = /发送|提交|付款|支付|删除|移除|退出登录|注销|清空|转账|购买|下单|确认订单|开通|续费|充值|订阅|开会员|升级会员/;
const REVIEW_NAME = `另外给这件事起一个通用的名字（把这次具体的歌名、人名、要打的字换掉，比如「放一首歌」「给某人发消息」），并列出这次目标里会变的部分在步骤里出现的值：slots 例如 [{"name":"歌名","value":"稻香"}]。`;
const REVIEW = `你是复盘员。下面是一件刚在电脑上做成的事，每一步做了什么、屏幕有什么变化。
判断哪些步骤是把这件事做成必需的，哪些是试错、绕路（点错又退回来、没效果的）。
- 给输入框焦点的点击、打开下一项要做的点击，都是必需的。
- 如果这件事本身要对好几项一项项处理（比如逐封回复、逐行填写），来回的步骤是必需的；这种事下次步数会随内容变，不适合照搬，replay 回 false。
- 给了「以前记的做法」时，再说哪种做法更好：better 回 "new"（这次的，去掉多余步骤以后）或 "old"。
- ${REVIEW_NAME}
只回一个 JSON：{"keep":[保留的步骤编号],"replay":true 或 false,"better":"new" 或 "old","name":"通用名字","slots":[{"name":"空位名","value":"这次的值"}],"why":"一句话"}`;
const READS = /读出|读一下|念一下|告诉我|是多少|是什么|是谁|是几|查一下|查查|查出|找出.*(信息|资料|号码|名字)/;
const quoted = (s) => [...String(s || "").matchAll(/[「“"]([^」”"]{1,40})[」”"]/g)].map((m) => m[1]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function create(o = {}) {
  // 本机 2B 只有一个，排队：前台（指位置、凑近看、转正的 2B 出手）优先、马上跑；后台（影子、认图标样子）等前台空了才跑，
  //   排不下（超过 6 个）就丢掉——后台的东西慢一点、少一点都不影响这一下做不做得成
  const nowF = o.now || Date.now, vstat = { fg: 0, fgMs: 0, bg: 0, bgMs: 0, bgDrop: 0 };
  let fgActive = 0, bgChain = Promise.resolve(), bgQueued = 0;
  const vfg = o.vlm ? async (...a) => { fgActive++; const t = nowF(); try { return await o.vlm(...a); } finally { fgActive--; vstat.fg++; vstat.fgMs += nowF() - t; } } : null;
  const vbg = o.vlm ? (...a) => {
    if (bgQueued >= 6) { vstat.bgDrop++; return Promise.resolve(""); }
    bgQueued++;
    const p = bgChain.then(async () => { while (fgActive) await sleep(40); const t = nowF(); try { return await o.vlm(...a); } finally { vstat.bg++; vstat.bgMs += nowF() - t; } }).finally(() => { bgQueued--; });
    bgChain = p.catch(() => {}); return p;
  } : null;
  // 2B 平均一次多久：快（< 300 毫秒，显卡上）就当场等它认图标；慢（CPU 上）就放后台，这一下先不等
  const vAvg = () => (vstat.fg + vstat.bg ? (vstat.fgMs + vstat.bgMs) / (vstat.fg + vstat.bg) : 0);
  const learn = o.learn || LEARN.create({ workdir: o.workdir, vlm: vfg, vlmBg: vbg, encode: o.encode, capture: o.capture, now: o.now });
  const mem = o.mem || MEM.create({ workdir: o.workdir });
  const ground = o.ground || GROUND.create({ vlm: vfg, encode: o.encode, now: o.now, zoom: () => learn.params().zoom });
  const icons = o.icons || ICONS.create({ vlm: vbg, encode: o.encode, workdir: o.workdir, waitNames: () => vAvg() < 300 });
  const audit = o.audit || AUDIT.create({ dir: o.workdir, now: o.now });
  const detector = o.detector !== undefined ? o.detector : o.visionDir ? DETECT.create({ dir: o.visionDir, log: o.log, now: o.now }) : null;
  let taskSeq = 0;
  const total = { tasks: 0, ok: 0, plans: 0, memory: 0, local: 0, steps: 0, mismatches: 0, loops: 0 };

  // ---- 复盘：做成以后，让云端看一遍每一步，说哪些是必需的、适不适合照搬；以前记过的做法也拿来比 ----
  //   不写「回到之前的页面就是绕路」这种规则：要逐个处理的事天生会在几个页面之间来回，只有看得懂目标的模型分得清
  let lastReview = null;
  async function review(app, goal, trace, env) {
    if (!trace.length) return null;
    const ask = env.review || env.plan;
    if (!ask) { mem.record(app, goal, trace, { replay: false }); mem.flush(); return { kept: trace.length, replay: false, why: "没有云端复盘：只当提示" }; }
    const om = mem.match(app, goal), old = om ? mem.peekKey(app, om.key) : null;
    const msgs = [{ role: "system", content: REVIEW }, { role: "user", content: `【目标】${goal}\n【这次做的每一步】\n${trace.map((t, i) => `${i + 1}. ${t.said} → ${t.effect}`).join("\n")}${old ? `\n【以前记的做法】\n${old.steps.map((x, i) => `${i + 1}. ${x.a.do}${x.a.find ? "「" + x.a.find + "」" : ""}${x.a.do === "type" ? " 打字" : ""}${x.a.keys ? " " + x.a.keys : ""}`).join("\n")}` : ""}` }];
    let j = null; try { j = PLAN.firstJson(await ask(msgs, {})); } catch (e) {}
    const keep = j && Array.isArray(j.keep) ? [...new Set(j.keep.map(Number).filter((n) => n >= 1 && n <= trace.length))].sort((a, b) => a - b) : null;
    if (!keep || !keep.length) { mem.record(app, goal, trace, { replay: false }); mem.flush(); return { kept: trace.length, replay: false, why: "复盘没回成：只当提示" }; }
    const steps = keep.map((n) => trace[n - 1]), replay = j.replay !== false, better = j.better === "old" ? "old" : "new";
    const slots = Array.isArray(j.slots) ? j.slots.filter((x) => x && typeof x === "object" && x.value != null).slice(0, 6) : [];
    if (!(old && better === "old")) mem.record(app, goal, steps, { replay, replace: !!old, name: j.name ? String(j.name) : undefined, slots });
    else mem.confirm(app, om.key, goal, om.values);
    try { mem.flush(); } catch (e) {}
    return { kept: steps.length, of: trace.length, replay, better: old ? better : undefined, why: String(j.why || "").slice(0, 120) };
  }

  // task：{ goal, done（做完的样子，一句话）, scope（软件）}；env 见文件头
  async function run(task, env, opt = {}) {
    const P = { ...learn.params(), ...(opt.params || {}) };
    const now = env.now || Date.now, t0 = now(), maxMs = opt.maxMs || 180000;
    const log = env.log || (() => {});
    const goal = String(task.goal || ""), done = String(task.done || "");
    // 严谨模式：只听云端（不让 2B 自己出手）；结果必须原样出现在屏幕上、换个放大倍数再认一遍还一样才算；附上原处的小图给人确认
    //   只读：不打字、不按会提交的键、不点有风险的东西
    const strict = !!task.strict, readonly = !!(task.readonly || (task.strict && task.strict.readonly));
    const tid = `${now().toString(36)}-${++taskSeq}`;
    const aud = (k, d) => { try { audit.write({ k, id: tid, ...d }); } catch (e) {} };
    aud("task", { goal: goal.slice(0, 200), done: done.slice(0, 200), scope: String(task.scope || "").slice(0, 40), strict, readonly });
    const hist = [], trace = [], tm = { plans: 0, planMs: 0, seeMs: 0, actMs: 0, settleMs: 0, groundMs: 0 };
    const src = { cloud: 0, memory: 0, local: 0 }, sh = { asked: 0, agree: 0 };
    let replans = 0, steps = 0, noChange = 0, bad = 0, roBad = 0, ambBad = 0, doneBad = 0, note = "", memBad = false, localBad = 0, lastShadow = null;
    const sigAct = [], traceT = [];   // 每一下花在哪（给界面上那张表）
    let chunkThink = 0;
    // 影子：2B 的答案在后台到了以后再比（返回一个 promise，不挡着动手）
    const shadowOf = (p, teacher, S1) => p.then((sp) => { if (!sp || !sp.act) return null; sh.asked++; const agree = learn.judge(app(), teacher, sp.act, S1); if (agree) sh.agree++; return { student: sp.act, agree }; }).catch(() => null);
    let usedMem = null, useSel = null;
    const from0 = () => (src.memory && !src.cloud && !src.local ? "memory-only" : "");
    total.tasks++;
    const see = async () => { const a = now(); try { return await env.see(); } finally { tm.seeMs += now() - a; } };
    let S = await see();
    if (!S && task.scope && env.act.open) { await env.act.open(task.scope); await env.settle({ max: 4000 }); S = await see(); }
    const app = () => (S && S.win && (S.win.app || S.win.title)) || task.scope || "";
    const page = () => (S ? S.text({ max: 120 }) : "");
    const end = (r) => {
      r.ms = now() - t0; r.acts = hist; r.trace = traceT; r.ticks = steps; r.timing = { ...tm }; r.gca = { v: VERSION, replans, src, shadow: sh, ground: ground.stats() };
      total.steps += steps; if (r.ok) total.ok++;
      try { learn.outcome(!!r.ok); } catch (e) {}
      // 做成了：哪些步骤是必需的、适不适合下次照搬，交给云端复盘（后台做，不让用户等）；照记忆做成的不用复盘
      if (r.ok && from0() === "memory-only" && usedMem) { try { mem.record(app(), goal, trace, { same: true, key: usedMem.key, values: usedMem.values }); } catch (e) {} }
      else if (r.ok) lastReview = review(app(), goal, trace.slice(), env).catch(() => {});
      else if (src.memory && usedMem) { try { mem.failed(app(), usedMem.key); } catch (e) {} }
      try { mem.flush(); } catch (e) {}
      if (!r.ok && r.failed && !r.failed.page && S) r.failed.page = page();
      log("gca", { ok: !!r.ok, code: r.failed ? r.failed.code : "", steps, replans, ms: r.ms, src });
      aud("end", { ok: !!r.ok, code: r.failed ? r.failed.code : "", why: r.failed ? String(r.failed.why || "").slice(0, 120) : String(r.why || "").slice(0, 120), value: r.value != null ? String(r.value).slice(0, 200) : undefined, verified: r.verified, evidence: r.evidence, steps, ms: r.ms });
      return r;
    };
    const fail = (code, why, ex = {}) => end({ ok: false, failed: { code, why, ...ex } });
    if (!S) return fail("NOT_FOUND", task.scope ? `没找到「${task.scope}」的窗口，也打不开` : "看不见要操作的窗口");
    const S0 = S, want = quoted(done);
    const NAV = /^(pageup|pagedown|page_up|page_down|up|down|left|right|home|end|tab|shift\+tab|esc|escape)$/i;
    if (strict) note = "严谨模式：要读出来的结果放在 value 里，原样抄清单上的字（不改写、不补全、不推测）；清单上看不清或有两个说法就回 ask" + (readonly ? "。只读：不能打字、不能按回车这类会提交的键、不能点发送 / 删除 / 提交" : "");
    // 严谨模式下核对结果：原样在屏幕上 → 换个放大倍数再认一遍那一块 → 两遍一样才算；附原处小图
    async function verifyValue(v) {
      const want2 = String(v || "").trim(); if (!want2) return { ok: false, why: "没给出要读的结果" };
      const n = TXT.norm(want2);
      const hits = S.els.filter((e) => TXT.norm(e.text).includes(n));
      if (!hits.length) return { ok: false, why: `「${want2.slice(0, 30)}」在屏幕上找不到原样的字（可能是改写过或认错了）` };
      const ev = [];
      for (const e of hits.slice(0, 3)) {
        if (env.reread) { let t2 = ""; try { t2 = String((await env.reread(e.box)) || ""); } catch (er) {} if (!TXT.norm(t2).includes(n)) return { ok: false, why: `第二遍认字对不上：第一遍「${e.text.slice(0, 30)}」，第二遍「${t2.slice(0, 30)}」` }; }
        if (env.evidence) { try { const f = await env.evidence(e.box); if (f) ev.push(f); } catch (er) {} }
      }
      return { ok: true, evidence: ev, twice: !!env.reread };
    }

    while (true) {
      if (env.stopped && env.stopped()) return fail("INTERRUPTED", env.stopWhy ? env.stopWhy() : "停下了");
      if (now() - t0 > maxMs) return fail("TIMEOUT", `做了 ${Math.round((now() - t0) / 1000)} 秒还没做完`);
      // 做完的样子里写了引号里的字：做过至少一下、这些字全出现了（而且开始时不全在）→ 不用再问云端
      // （严谨模式、或者目标是要读出点什么：不走这条捷径，让规划看着屏幕给出结果）
      if (!strict && !READS.test(goal) && steps > 0 && want.length && want.every((t) => SEE.has(S, t)) && want.some((t) => !SEE.has(S0, t))) return end({ ok: true, goalMet: "screen", value: undefined });

      // ---- 这一块动作从哪来：记忆（做成过两次以上）→ 转正的 2B → 云端 ----
      let plan = null, from = "cloud", shadowRec = null; chunkThink = 0;
      const m = mem.suggest(app(), goal, S, useSel);
      if (m && m.trusted && !memBad && !note) { plan = { status: "go", actions: m.acts.slice(0, P.chunk), why: "照以前做成过的做" }; from = "memory"; usedMem = { key: m.key, values: m.values }; }
      else if (!strict && o.vlm && learn.promoted(app()) && localBad < 1 && !note) {
        const img = env.grab ? await env.grab() : null, p = await learn.propose({ goal, screen: S.text(), history: hist }, S, img);
        if (p && p.act && p.act.do !== "done") { plan = { status: "go", actions: [p.act], why: "本机 2B（这个软件已转正）" }; from = "local"; }
      }
      if (!plan) {
        if (!env.plan) return fail("NO_PLANNER", "没有能用的云端规划（GCA 要联网的大模型来规划）");
        if (replans >= P.replans) return fail("REPLAN", `重新规划了 ${replans} 次还没做完`);
        let routes = []; try { routes = mem.routes(app(), S.landmarks); } catch (e) {}
        // 没认出是哪条做法：把这个软件里记过的做法列给规划认（说法不同也能认出来）；这个软件一条都没有：别的软件里做过的给它参考
        const catalog = !m && !memBad ? mem.catalog(app()) : [], others = !m && !catalog.length ? mem.others(app()) : [];
        const req = { goal, done, screen: S.text({ strict }), history: hist, note, memory: m && !m.trusted ? m.text : "", routes, catalog, others, hovers: mem.hovers(app()), budget: P.budget };
        const msgs0 = PLAN.messages(req); tm.promptChars = (tm.promptChars || 0) + msgs0[1].content.length; tm.prompts = (tm.prompts || 0) + 1;
        // 影子：和云端同时问 2B（不等它、不用它的结果动手）
        let shadowP = null;
        if (o.vlm && P.shadow && env.grab) shadowP = (async () => { const img = await env.grab(); return learn.propose({ goal, screen: req.screen, history: hist }, S, img, { bg: true }); })().catch(() => null);
        // 边收边做：云端第一下动作写完整就先做（后面几下接着收），省掉等它写完的时间
        const a0 = now(); let text = "", buf = "", early = null, firstRes = null;
        const firstP = new Promise((r) => { firstRes = r; });
        const fullP = Promise.resolve().then(() => env.plan(msgs0, P.stream ? { onDelta: (x) => { buf += String(x || ""); if (!early) { const f = PLAN.streamFirst(buf); if (f) { early = f; firstRes(f); } } } } : {}));
        fullP.catch(() => {});
        const won = await Promise.race([firstP.then((f) => ({ f })), fullP.then((t) => ({ t }), (e) => ({ e }))]);
        if (won.f) {
          tm.firstMs = (tm.firstMs || 0) + (now() - a0); chunkThink = now() - a0; tm.plans++; replans++; total.plans++; bad = 0;
          plan = { status: "go", why: "", actions: [won.f], pending: fullP.then((t) => { tm.planMs += now() - a0; return t; }) };
          if (shadowP) shadowRec = shadowOf(shadowP, won.f, S);
        }
        if (!plan) try { if (won.e) throw won.e; text = won.t; } catch (e) { tm.planMs += now() - a0; tm.plans++; replans++; if (++bad >= 3) return fail("NO_PLANNER", "云端规划连着出错：" + String(e.message || e).slice(0, 80)); note = "（上一次没问到）"; await sleep(400); continue; }
        if (!plan) {
        tm.planMs += now() - a0; chunkThink = now() - a0; tm.plans++; replans++; total.plans++;
        const pr = PLAN.parse(text, P.chunk);
        if (!pr.ok) { if (++bad >= 3) return fail("REPLAN", "云端规划的回答连着看不懂：" + pr.why); note = pr.why + "：只回一个 JSON"; continue; }
        bad = 0; plan = pr;
        // 规划认出来了：这句目标就是记过的某条做法（空位它填好了）
        if (pr.use) {
          const m2 = mem.suggest(app(), goal, S, { id: pr.use, fill: pr.fill });
          if (m2) useSel = { id: pr.use, fill: pr.fill };
          if (m2 && m2.trusted && !memBad) { plan = { status: "go", actions: m2.acts.slice(0, P.chunk), why: `照「${m2.name}」的做法做` }; from = "memory"; usedMem = { key: m2.key, values: m2.values }; }
          else if (!pr.actions.length) { note = m2 ? `「${m2.name}」只做成过 ${m2.ok} 次，还不能直接照做：照它的步骤给出动作（${m2.text}）` : `没有「${pr.use}」这条做法，或者空位没填全：直接给出动作`; continue; }
        }
        if (shadowP && plan.actions[0]) shadowRec = shadowOf(shadowP, plan.actions[0], S);
        }
      }
      src[from]++; if (from !== "cloud") total[from]++;
      note = "";
      aud("plan", { from, status: plan.status, n: plan.actions.length, why: String(plan.why || "").slice(0, 120) });
      // 规划说做完了，但「做完的样子」里引号写着的字没在屏幕上：不收（先让它再看看；两次都这样就照实回「没核实」）
      if (plan.status === "done" && want.length && !want.every((t) => SEE.has(S, t))) {
        const lack = want.filter((t) => !SEE.has(S, t));
        if (++doneBad >= 2) return fail("UNSURE", `规划说做完了，可是「${lack.join("」「")}」不在屏幕上`);
        note = `你说做完了，可是做完的样子里的「${lack.join("」「")}」现在屏幕上没有：再看看，没做完就接着做`; continue;
      }
      if (plan.status === "done") {
        if (strict && plan.value != null && String(plan.value).trim()) {
          const vv = await verifyValue(plan.value);
          if (!vv.ok) return fail("UNSURE", vv.why, { value: String(plan.value) });
          return end({ ok: true, goalMet: "planner", value: String(plan.value), why: plan.why, verified: vv.twice ? "twice" : "once", evidence: vv.evidence, needHuman: true });
        }
        return end({ ok: true, goalMet: from === "cloud" ? "planner" : from, value: plan.value || undefined, why: plan.why });
      }
      if (plan.status === "fail") return fail("FAILED", plan.why || "规划说做不到");
      if (plan.status === "ask") return fail("ASK", plan.why || "要先问老师");

      // ---- 一块一块做：每一下指、做、等、看、核对 ----
      const planS = S;
      // 边收边做时，后面几下还在路上：做完手上的再等它（等到的第一下要和已经做的那下一样，不一样就不接着做）
      const sameA = (x, y) => !!(x && y && x.do === y.do && x.id === y.id && (x.find || "") === (y.find || "") && (x.desc || "") === (y.desc || "") && (x.text || "") === (y.text || "") && (x.keys || "") === (y.keys || ""));
      const more = async () => {
        if (!plan.pending) return false;
        const pend = plan.pending; plan.pending = null;
        let full = null; try { full = PLAN.parse(await pend, P.chunk); } catch (e) { return false; }
        if (!full || !full.ok || full.status !== "go" || !sameA(full.actions[0], plan.actions[0])) return false;
        plan.actions = full.actions; plan.why = full.why; return true;
      };
      for (let i = 0; ; i++) {
        if (i >= plan.actions.length && !(await more())) break;
        if (i >= plan.actions.length) break;
        const a = plan.actions[i], said = PLAN.say(a, planS);
        if (env.stopped && env.stopped()) return fail("INTERRUPTED", env.stopWhy ? env.stopWhy() : "停下了");
        if (++steps > P.steps) return fail("TIMEOUT", `做了 ${steps - 1} 下还没做完`);
        // 只读：打字、会提交的键、有风险的点击一律不做
        if (readonly && (a.do === "type" || (a.do === "keys" && !NAV.test(String(a.keys).replace(/\s+/g, ""))) || a.risky)) { steps--; note = `只读模式：「${said}」不能做，只能看、翻页、点开查看`; hist.push({ said, effect: "没做（只读）" }); aud("step", { n: steps, said, effect: "只读拦下" }); if (++roBad >= 3) return fail("READONLY", "规划一直要做只读模式不允许的事"); break; }
        if (a.do === "wait") { await sleep(a.ms); S = await see() || S; hist.push({ said, effect: "等了一下" }); continue; }
        // 防打转：同一个页面同一下
        // 「同一个页面」不按指纹死比（轮换的热搜词、广告、时钟会让指纹一直变）：字有 85% 一样就算同一页
        const tset = [...new Set(S.els.map((e) => e.text))];
        let rec = sigAct.find((q) => q.said === said && MEM.jacc(q.t, tset) >= 0.85);
        if (!rec) { rec = { said, t: tset, n: 0 }; sigAct.push(rec); }
        const cnt = ++rec.n;
        if (cnt >= 4) { total.loops++; return fail("LOOP", `「${said}」在同一个页面上做了 ${cnt - 1} 次还是没到`); }
        if (cnt >= 3) { total.loops++; note = `「${said}」在同一个页面上已经做了 ${cnt - 1} 次都没到目标：这条路不通，换个办法`; hist.push({ said, effect: "没做（原地打转）" }); steps--; break; }
        // 指
        let g = null;
        const needPt = a.do === "click" || a.do === "hover" || a.do === "look" || ((a.do === "type" || a.do === "scroll") && (a.id != null || a.find || a.desc));
        if (needPt) {
          var gMs0 = now(); const ga = gMs0; const img = a.desc && env.grab ? await env.grab() : null;
          g = await ground.resolve(a, planS, S, img, { strict });
          tm.groundMs += now() - ga; var gMs = now() - ga;
          if (!g.ok && g.code === "AMBIGUOUS") { rec.n--; if (++ambBad >= 3) return fail(strict ? "UNSURE" : "AMBIGUOUS", g.why); }
          if (!g.ok) { note = `第 ${i + 1} 下（${said}）没做：${g.why}`; hist.push({ said, effect: "没做：" + g.why }); steps--; if (from === "memory") memBad = true; if (from === "local") { localBad++; learn.demote(app()); } break; }
        }
        // 凑近看：本机放大那一块客观描述，交回规划（不动手）
        if (a.do === "look") {
          steps--; let dsc = "";
          try { dsc = env.look && g ? String((await env.look(g.el ? g.el.box : { x: g.x - 30, y: g.y - 30, w: 60, h: 60 })) || "") : ""; } catch (e) { dsc = ""; }
          note = dsc ? `凑近看${g.el ? "[" + (S.byId.get(g.el.id) === g.el ? g.el.id : "?") + "]" : "那一块"}：${dsc.slice(0, 200)}` : "凑近看不了（本机看图模型没开）：只能凭清单判断，或者 hover 试试";
          hist.push({ said, effect: dsc ? "看了：" + dsc.slice(0, 60) : "看不了" }); learn.log({ k: "ask", kind: "look", app: app(), ok: !!dsc }); aud("step", { n: steps, said, effect: "凑近看" });
          break;
        }
        // 撤不回的那一下：规划标了、或者要点的那段字上写着「发送 / 提交 / 删除 / 开通……」（长一段字里只点其中一截时，看那一截）
        const tgtText = g && g.el ? (a.find && g.how === "text" && TXT.norm(g.el.text).length > TXT.norm(a.find).length * 2 ? a.find : String(g.el.text || "")) : "";
        const risky = a.do !== "hover" && (!!a.risky || RISKY_TXT.test(tgtText));
        // 落点检查：要点的位置紧挨着（4 像素内）另一个撤不回的东西（「9.9元开通」旁边的「HQ」）→ 往远离它的方向挪；挪了还贴着就不点
        if (g && (a.do === "click" || a.do === "type") && !risky) {
          const bad = [];
          for (const e of S.els) { if (e === g.el && !(e.words && e.words.length)) continue; if (e === g.el) { for (const w of e.words) if (RISKY_TXT.test(w.t) || RISKY_TXT.test(e.text) && /开|通|续|费|充|值|删|除|发|送|付|款|购|买/.test(w.t)) bad.push(w.box); } else if (RISKY_TXT.test(String(e.text || ""))) bad.push(e.box); }
          const dist = (p, b) => Math.hypot(Math.max(b.x - p.x, 0, p.x - (b.x + b.w)), Math.max(b.y - p.y, 0, p.y - (b.y + b.h)));
          const near = bad.filter((b) => dist(g, b) < 4);
          if (near.length && g.el) {
            const tb = g.how === "text" && a.find ? GROUND.subBox(g.el, a.find) : g.el.box, b0 = near[0];
            const cand = [{ x: tb.x + tb.w * 0.8, y: tb.y + tb.h / 2 }, { x: tb.x + tb.w * 0.2, y: tb.y + tb.h / 2 }, { x: tb.x + tb.w / 2, y: tb.y + tb.h * 0.8 }, { x: tb.x + tb.w / 2, y: tb.y + tb.h * 0.2 }];
            const best = cand.map((p) => ({ p, d: Math.min(...near.map((b) => dist(p, b))) })).sort((x, y) => y.d - x.d)[0];
            void b0;
            if (best && best.d >= 4) { g.x = best.p.x; g.y = best.p.y; g.nudged = true; }
            else { steps--; note = `「${said}」的位置紧挨着会花钱 / 撤不回的东西，怕点错没点：用 look 凑近看一下，或者换个办法`; hist.push({ said, effect: "没做（离撤不回的东西太近）" }); aud("step", { n: steps, said, effect: "落点太近拦下" }); break; }
          }
        }
        if (strict && g) {
          // 严谨模式：撤不回的只能点看到的字或软件自报的控件；同样的字好几处又没说清：不挑，交回去
          let why2 = "";
          if (risky && !(g.basis === "ocr" || g.basis === "uia")) why2 = `「${said}」撤不回，可目标是${g.basis === "guess" ? "猜出来的图标" : g.basis === "memory" ? "记忆里的位置" : "小模型指的位置"}：严谨模式只点屏幕上看得到的字或软件自报的控件`;
          else if (g.ambiguous) why2 = `屏幕上有 ${g.ambiguous} 处一样的「${String(a.find).slice(0, 16)}」：严谨模式不替你挑，用 near 或编号说清是哪一处`;
          if (why2) { steps--; rec.n--; note = why2; hist.push({ said, effect: "没做（严谨模式）" }); aud("step", { n: steps, said, effect: "严谨模式拦下", basis: g.basis }); if (++roBad >= 3) return fail("UNSURE", why2); break; }
        }
        // 严谨模式：动手之前把要点的那一块存成小图（审计里记着当时凭什么点这里）
        let evid; if (strict && g && g.el && env.evidence) { try { evid = await env.evidence(g.el.box); } catch (e) {} }
        // 做
        const aa = now(); let r = { ok: true };
        try {
          if (a.do === "click") r = await env.act.click({ x: g.x, y: g.y }, { double: !!a.double, button: a.button, risky, label: g.el ? g.el.text : a.desc || "" });
          else if (a.do === "type") { if (g) { r = await env.act.click({ x: g.x, y: g.y }, { label: g.el ? g.el.text : "" }); await env.settle({ max: 900, quiet: 150 }); } if (!r || r.ok !== false && !r.code) r = await env.act.type(a.text, { risky: !!a.risky }); }
          else if (a.do === "keys") r = await env.act.keys(a.keys, { risky: !!a.risky });
          else if (a.do === "scroll") r = await env.act.scroll(a.dir, a.n, g ? { x: g.x, y: g.y } : null);
          else if (a.do === "open") r = await env.act.open(a.app);
          else if (a.do === "hover") r = env.act.hover ? await env.act.hover({ x: g.x, y: g.y }, { label: g.el ? g.el.text : "" }) : { code: "NO_HOVER", why: "这里不能悬停" };
        } catch (e) { r = { code: e.code || "ACT_FAILED", why: String(e.message || e), fatal: !!e.halt }; }
        tm.actMs += now() - aa; const aMs = now() - aa;
        if (r && (r.code || r.ok === false)) {
          const code = r.code || "ACT_FAILED";
          if (r.fatal || /^(DECLINED|INTERRUPTED|ASK|UIPI|INPUT_BLOCKED|DANGER|PAUSED)$/.test(code)) return fail(code, r.why || "", r.question ? { question: r.question } : {});
          note = `「${said}」没做成：${r.why || code}`; hist.push({ said, effect: "没做成：" + (r.why || code) }); break;
        }
        // 等画面稳、再看
        const sa = now(); const st = (await env.settle({ max: a.do === "open" ? Math.max(P.settleMax, 4000) : P.settleMax, quiet: P.settleQuiet })) || {}; tm.settleMs += now() - sa;
        const sMs = now() - sa, se0 = now();
        const S2 = (await see()) || S;
        const seeMs = now() - se0;
        const d = SEE.diff(S, S2), moved = !d.same || !!st.changed;
        // 核对
        const miss = [], ex = a.expect || {};
        for (const t of ex.appear || []) if (!SEE.has(S2, t)) miss.push(`没出现「${t}」`);
        for (const t of ex.gone || []) if (SEE.has(S2, t)) miss.push(`「${t}」还在`);
        if (ex.change === true && !moved) miss.push("画面没变");
        if (!a.expect && a.do === "click" && !moved && i + 1 >= plan.actions.length && plan.pending) await more();
        const nx = plan.actions[i + 1];
        if (!a.expect && a.do === "click" && !moved && !(nx && (nx.do === "type" || nx.do === "keys"))) miss.push("点了画面没变化");
        if (a.do === "type" && [...a.text].length <= 30 && !/\n/.test(a.text) && !SEE.has(S2, a.text) && !SEE.has(S2, a.text.slice(0, 8))) miss.push("打的字没在屏幕上认出来");
        const eff = !moved ? "画面没变化" : [d.appear.length ? "出现了 " + d.appear.slice(0, 6).map((t) => "「" + String(t).slice(0, 14) + "」").join("") : "", d.gone.length ? "不见了 " + d.gone.slice(0, 4).map((t) => "「" + String(t).slice(0, 14) + "」").join("") : ""].filter(Boolean).join("；") || "画面变了";
        hist.push({ said, effect: eff + (miss.length ? "（和预期不符：" + miss.join("，") + "）" : "") });
        trace.push({ said, effect: eff.slice(0, 120), lm: S.landmarks, act: a, text: g && g.el ? g.el.text : undefined, at: g ? { fx: +((g.x - S.win.x) / S.win.w).toFixed(3), fy: +((g.y - S.win.y) / S.win.h).toFixed(3) } : undefined, appear: d.appear.slice(0, 4), ok: !miss.length });
        if (a.do === "click" && g && g.el && moved && S.landmarks.join() !== S2.landmarks.join()) { try { mem.edge(app(), S.landmarks, g.el.text, S2.landmarks); } catch (e) {} }
        if (i === 0 && from === "cloud") {
          // 影子在后台：2B 的答案到了再记（不等它）
          const scr0 = planS.text({ max: 160 }), his0 = hist.slice(-4, -1), okNow = !miss.length;
          if (shadowRec) shadowRec.then((sr) => { learn.log({ k: "step", app: app(), goal, screen: scr0, teacher: a, ...(sr ? { student: sr.student, agree: sr.agree } : {}), ok: okNow }); if (sr && !sr.agree && okNow) learn.log({ k: "dpo", app: app(), goal, screen: scr0, history: his0, chosen: a, rejected: sr.student }); }).catch(() => {});
          else learn.log({ k: "step", app: app(), goal, screen: scr0, teacher: a, ok: okNow });
        }
        // 审计：凭的是什么（来源）、撤不回没有；严谨模式把点的那一块存成小图
        // 悬停：冒出来的东西记进这个软件的记忆（哪里悬停会出什么）；然后让规划看新清单
        if (a.do === "hover") { const where = g && g.el ? (g.el.list ? "列表的行" : ({ top: "顶部", left: "左侧", main: "主区", bottom: "底部" }[g.el.zone] || "")) : ""; if (d.appear.length) { try { mem.hover(app(), where, d.appear); } catch (e) {} } learn.log({ k: "ask", kind: "hover", app: app(), appear: d.appear.length }); }
        // 点了一个图标：把真实发生的变化记到这个图标上（下次清单里写「点过：…」，用途从结果里学）
        if (a.do === "click" && g && g.el && g.el.src === "icon" && g.el.hash) { try { const iconT = new Set(S2.els.filter((e) => e.src === "icon").map((e) => TXT.norm(e.text))), fresh = d.appear.filter((t) => !iconT.has(TXT.norm(t)) && !S.els.some((e) => TXT.norm(e.text) === TXT.norm(t))).sort((x, y) => String(y).length - String(x).length); icons.learn(app(), g.el.hash, !moved ? "没反应" : fresh.length ? "出现" + fresh.slice(0, 3).map((t) => "「" + String(t).slice(0, 10) + "」").join("") : "画面变了"); } catch (e) {} }
        aud("step", { n: steps, said, effect: eff.slice(0, 160), from, how: g ? g.how : "", basis: g ? g.basis : undefined, target: g && g.el ? String(g.el.text || "").slice(0, 40) : undefined, risky: risky || undefined, evidence: evid, miss: miss.length ? miss.join("，").slice(0, 120) : undefined });
        traceT.push({ n: steps, said, effect: eff.slice(0, 80), from, thinkMs: i === 0 ? chunkThink : 0, actMs: aMs, settleMs: sMs, seeMs, groundMs: needPt ? gMs || 0 : 0, how: g ? g.how : "", settleTimedOut: !!st.timedOut, miss: miss.length ? miss.join("，").slice(0, 60) : "" });
        if (env.onStep) try { env.onStep({ n: steps, said, effect: eff, from, miss, how: g ? g.how : "" }); } catch (e) {}
        S = S2;
        noChange = moved ? 0 : noChange + 1;
        if (noChange >= 4) return fail("NO_PROGRESS", "连着 4 下画面一点没变");
        if (a.do === "hover" && !miss.length) { note = d.appear.length ? `悬停以后冒出来了：${d.appear.slice(0, 8).map((t) => "「" + String(t).slice(0, 10) + "」").join("")}，看新清单再决定` : "悬停以后什么都没冒出来"; break; }
        if (miss.length) {
          total.mismatches++;
          note = `「${said}」做完和预期不符：${miss.join("，")}。看现在的屏幕重新规划`;
          if (from === "memory") memBad = true;
          if (from === "local") { localBad++; learn.demote(app()); }
          break;
        }
      }
      void lastShadow;
    }
  }
  return { run, vlmStats: () => ({ ...vstat, avgMs: Math.round(vAvg()) }), lastReview: () => lastReview, mem, learn, ground, icons, audit, detector, stats: () => ({ ...total, mem: mem.stats(), icons: icons.stats() }), version: VERSION };
}

module.exports = { create, VERSION, SEE, PLAN, GROUND, MEM, LEARN, ICONS, AUDIT, DETECT, DELTA };
