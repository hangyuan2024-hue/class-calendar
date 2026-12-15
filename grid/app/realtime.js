// 捞小智 · 实时模式（像 Skydive 那样：一边说一边做）
//   耳朵：本机流式听写（rtasr.js），一直在出字
//   反射：上课常用的话（reflex.js）听到就按键——不经过大模型，几十毫秒；一句里先做认得的
//   大脑：别的话（「打开上次那个 PPT」「搜个讲光合作用的视频」）说完一停，交给捞小智（show.send：大模型 + 看屏幕 + 动手）
//   字幕条：屏幕下方一直显示「听到了什么 → 做了什么」，有「停」；老师连按两下 Esc（手那边）也停
//   安全：要老师在界面上打开（第一次要勾同意：会一直听麦克风、会直接按键）；关窗口这种要再说一次「确定」；
//         声音只在内存里过，不录、不存、不上传（大脑那一步只发文字）
"use strict";
const path = require("path");
const PPT = (f) => require(path.join(__dirname, "ppt", f));

function create(o) {
  const log = o.log || (() => {});
  const RF = o.reflex || require("./reflex");
  const PC = o.pcLib || PPT("pc.js");
  const now = o.now || Date.now;
  let on = false, s = null, timer = null, risky = null, hist = [], heard = "", busyLLM = false, startedAt = 0;
  // 上课的技能：计时（小精灵上倒数、外圈进度）、随机点名（不连着点到最近点过的）
  let clock = null, call = null, picked = [], lvAt = 0;
  // 大脑在做的那件事：做到哪一步了（小精灵上显示）、它说了什么（做完念出来）
  let step = "", answer = "", heardBusy = "";
  // 学生模式：学生问作业，捞小智一步步引着想（不直接给答案），不碰电脑；聊的几句只记在内存里，关了就清
  let mode = "teacher", tutorHist = [], tutorQ = null, lookAt = 0;
  // 说完就念：大脑的回答出来第一句就念（spoke = 念过的那句）；seg = 最后一次动手以后说的话（做完的结果在这里）
  let spoke = "", seg = "", lastHands = "", lastSaid = "";
  // 打断：大脑、直驱（看着屏幕动手的那个）、等着老师说「确定」的，全停
  function abortAll() {
    try { o.abort && o.abort(); } catch (e) {}
    try { o.cua && o.cua.stop(); } catch (e) {}
    if (risky && risky.res) { try { risky.res(false); } catch (e) {} risky = null; caption(); }
  }
  // 直驱要做收不回来的事：灵动条上问一句，老师说「确定」（8 秒内）才做
  const askConfirm = (what) => new Promise((res) => { if (risky && risky.res) risky.res(false); risky = { say: `${what}？说「确定」`, at: now(), res, ttl: 8000 }; caption(); if (o.speak) o.speak(`要${what}吗？说确定`).catch(() => {}); });
  const firstSentence = (x) => { const t = String(x || "").replace(/[#*`>_\[\]]/g, "").replace(/\s+/g, " ").trim(); const m = t.match(/^.{4,80}?[。！？!?]/); return m ? m[0] : ""; };
  // 老师自己教的口令：整句话就是这个口令（前后带「请」「一下」也算）
  const normT = (x) => String(x || "").replace(/[\s。，,.!！?？「」“”"']/g, "");
  const escRe = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  function matchCmd(text) {
    let list = []; try { list = (o.cmds && o.cmds()) || []; } catch (e) {}
    const t = normT(text);
    for (const c of list) { const k = normT(c.say); if (k && new RegExp("^" + RF.FILL + escRe(k) + RF.TAIL + "$").test(t)) return c; }
    return null;
  }
  const stats = { utt: 0, acts: 0, llm: 0, lat: [] };
  const emit = (ev) => { try { o.emit && o.emit(ev); } catch (e) {} };
  // 字幕条：听到的、做了的（最近 3 条）
  function caption() {
    if (!on) return;
    const t = now();
    if (call && t > call.until) call = null;
    const timerSt = clock ? { left: Math.max(0, Math.ceil((clock.end - t) / 1000)), total: clock.total, rang: !!clock.rang } : null;
    const st = { on: true, ...(mode === "student" ? { mode } : {}), heard, done: hist.slice(-3), risky: risky ? risky.say : null, thinking: busyLLM, ...(busyLLM && step ? { step } : {}), ...(timerSt ? { timer: timerSt } : {}), ...(call ? { call: call.text } : {}) };
    try { o.bar && o.bar(st); } catch (e) {}
    emit({ type: "rt", ...st });
  }
  const note = (t, kind = "ok") => { hist.push({ t, kind, at: now() }); if (hist.length > 20) hist.shift(); caption(); };

  // 按键：组合键拆成「先按住修饰键 → 按键 → 松开」
  function keyEvents(combo) {
    const vks = PC.parseKeys(combo), ev = [];
    for (const vk of vks) ev.push({ t: "key", vk, down: true });
    for (const vk of vks.slice().reverse()) ev.push({ t: "key", vk, down: false });
    return ev;
  }
  async function run(a, heardAt) {
    const D = o.driver;
    if (!D || !D.input) throw new Error("这台电脑上用不了模拟按键");
    let ev = [];
    if (a.kind === "keys") ev = keyEvents(a.combo);
    else if (a.kind === "media") { const vk = PC.MEDIA[a.action]; for (let i = 0; i < (a.n || 1); i++) ev.push({ t: "key", vk, down: true }, { t: "key", vk, down: false }); }
    else if (a.kind === "goto") { for (const c of String(a.n)) ev.push({ t: "key", vk: 48 + +c, down: true }, { t: "key", vk: 48 + +c, down: false }); ev.push(...keyEvents("enter")); }
    else if (a.kind === "wheel") ev.push({ t: "wheel", d: a.d });
    else if (a.kind === "type") ev.push({ t: "text", s: a.s });
    else if (a.kind === "tool") {
      // 「点右上角的关闭」：有直驱就截一张图让云端看图模型找、点一下（本机不用一直认字，省电脑）
      if (a.name === "pc_find" && o.cua && o.cua.point) {
        const r = await o.cua.point(a.args.what, { confirm: askConfirm, onStep: (t) => { step = String(t || "").slice(0, 24); caption(); } });
        step = ""; lastTalk = now();
        if (!r || !r.ok) throw new Error(String((r && r.say) || "没找到").slice(0, 40));
        stats.acts++; if (heardAt) stats.lat.push(now() - heardAt); return r.say;
      }
      // 直接用手：和大模型用的是同一套（先问老师、意图层、找不到会说）
      if (!o.pcDo) throw new Error("这里用不了");
      const r = await o.pcDo(a.name, a.args);
      if (r && (r.found === false || r.ok === false || r.clicked === false)) throw new Error(String(r.note || r.error || "没找到").slice(0, 40));
      stats.acts++; if (heardAt) stats.lat.push(now() - heardAt); return;
    }
    else if (a.kind === "skill") { skill(a); return; }
    else if (a.kind === "board") {
      // 讲解板 / 灵动条：「把刚才那句放大」= 把捞小智刚说的话写到讲解板上
      if (!o.board) throw new Error("这里用不了讲解板");
      if (a.op === "last") { if (!lastSaid) throw new Error("我刚才还没说什么"); o.board({ op: "text", a: lastSaid }); return; }
      o.board(a); return;
    }
    else if (a.kind === "win") {
      // 窗口放大缩小、放中间：量一下最前面的窗口，按屏幕夹住
      if (!D.winRect || !D.place) throw new Error("这台电脑上挪不了窗口");
      const r0 = await D.winRect(0);
      if (!r0 || r0.self || !(r0.w > 0)) throw new Error("最前面没有能挪的窗口");
      const SW = r0.fw > 0 ? r0.w / r0.fw : 1920, SH = r0.fh > 0 ? r0.h / r0.fh : 1080, ox = r0.fx != null ? r0.x - r0.fx * SW : 0, oy = r0.fy != null ? r0.y - r0.fy * SH : 0;
      const k = a.op === "bigger" ? 1.2 : a.op === "smaller" ? 1 / 1.2 : 1;
      const w = Math.round(Math.max(320, Math.min(SW, r0.w * k))), h = Math.round(Math.max(240, Math.min(SH, r0.h * k)));
      const cx = a.op === "center" ? ox + SW / 2 : r0.x + r0.w / 2, cy = a.op === "center" ? oy + SH / 2 : r0.y + r0.h / 2;
      const x = Math.round(Math.max(ox, Math.min(ox + SW - w, cx - w / 2))), y = Math.round(Math.max(oy, Math.min(oy + SH - h, cy - h / 2)));
      const ok = await D.place(r0.id, { x, y, w, h });
      if (!ok) throw new Error("这个窗口挪不动（可能是最大化的，先说「窗口还原」或者「窗口最小化」再打开）");
      stats.acts++; return;
    }
    else if (a.kind === "screen") {
      // 屏幕记忆：刚弹出来的那个、第几个——在世界之眼记住的里面找，直接点
      if (!o.screen) throw new Error("这里用不了");
      const said = await o.screen.run(a, {
        keys: async (c) => { const r = await D.input(keyEvents(c)); if (r && r.failed && !r.sent) throw new Error("按键被系统拦下了"); },
        click: async (x, y) => { const r = await D.input([{ t: "move", x, y }, { t: "down", b: 0, x, y }, { t: "up", b: 0, x, y }]); if (r && r.failed && !r.sent) throw new Error("点不了：前面的软件是管理员身份打开的？"); },
      });
      stats.acts++; if (heardAt) stats.lat.push(now() - heardAt); return said;
    }
    const r = await D.input(ev);
    if (r && r.failed && !r.sent) throw new Error("按键被系统拦下了（前面的软件是管理员身份打开的？）");
    stats.acts++; if (heardAt) stats.lat.push(now() - heardAt); if (stats.lat.length > 50) stats.lat.shift();
  }
  function skill(a) {
    if (a.name === "timer") { clock = { end: now() + a.sec * 1000, total: a.sec, rang: false }; return; }
    if (a.name === "timerStop") { clock = null; return; }
    if (a.name === "learn" || a.name === "forget") {
      if (!o.learn) { note("✗ 这里存不了口令", "err"); return; }
      Promise.resolve(o.learn(a.name === "learn" ? { say: a.phrase, do: a.todo } : { say: a.phrase, del: true }))
        .then(() => note(a.name === "learn" ? `🔑 记住了：说「${a.phrase}」就${a.todo.slice(0, 20)}` : `🔑 口令「${a.phrase}」删掉了`))
        .catch((e) => note("✗ " + (e.message || e), "err"));
      return;
    }
    if (a.name === "resume") {
      if (!o.cua || !o.cua.canResume || !o.cua.canResume()) { note("没有做到一半的事"); return; }
      if (busyLLM) return;
      hands("", true).catch(() => {}); return;
    }
    if (a.name === "unlearn") { if (o.cua && o.cua.forget && lastHands) { o.cua.forget(lastHands); note(`好，「${lastHands.slice(0, 12)}」下次重新看着屏幕做`); } else note("没有要忘掉的"); return; }
    if (a.name === "abort") { if (busyLLM) abortAll(); return; }
    if (a.name === "rollcall") {
      let names = []; try { names = (o.roster && o.roster()) || []; } catch (e) {}
      const pool = names.length ? names.slice() : Array.from({ length: Math.max(2, +(o.seats && o.seats()) || 40) }, (_, i) => `${i + 1} 号`);
      const fresh = pool.filter((x) => !picked.includes(x)), from = fresh.length ? fresh : pool;
      const who = from[Math.floor((o.random || Math.random)() * from.length)];
      picked.push(who); if (picked.length > Math.min(8, pool.length - 1)) picked.shift();
      call = { text: `请 ${who} 回答`, until: now() + 8000 };
    }
  }
  async function doActs(acts, heardAt) {
    for (const a of acts) {
      if (a.risky) { risky = { a, at: now(), say: `${a.say}？说「确定」` }; caption(); continue; }
      // 等着确认的危险操作：说了「确定」（反射成 enter）就做那个危险操作，不按回车
      if (risky && risky.res && a.kind === "keys" && a.combo === "enter" && now() - risky.at < risky.ttl) { const x = risky; risky = null; x.res(true); note("✓ 好，继续"); continue; }
      if (risky && !risky.res && a.kind === "keys" && a.combo === "enter" && now() - risky.at < 5000) { const x = risky.a; risky = null; try { await run(x, heardAt); note("✓ " + x.say); } catch (e) { note("✗ " + e.message, "err"); } continue; }
      // 大脑正在做事时说「停 / 停下 / 等一下」：是叫它停，不是按暂停键
      if (busyLLM && a.kind === "media" && a.action === "play_pause" && /^(?:请|你|捞小智|小智)*(?:停|停下|停止|等一下|等等|先停)/.test(heardBusy)) { abortAll(); note("■ 停下了"); continue; }
      try { const r = await run(a, heardAt); note("✓ " + (typeof r === "string" && r ? r : a.say)); } catch (e) { note("✗ " + a.say + "：" + e.message, "err"); }
    }
  }
  let firstAt = 0, q = Promise.resolve();
  // 按键排队一个个做（听写出字很快，前一个还没按完下一个就来了）；交给大脑的不占这个队（大脑做得慢，不挡后面的「下一页」）
  const enqueue = (acts, at) => (q = q.then(() => doActs(acts, at)).catch(() => {}));
  // 听写来字了
  const cardSet = (x) => { try { o.card && o.card(x); } catch (e) {} };
  // 叫名字：「小智，……」（听写常听成小知、小志、晓智、老小智）
  const WAKE_RE = /^(?:嗨|喂|哎|嘿|hey)?[，,\s]*(?:捞小智|老小智|劳小智|捞小知|小智|小知|小志|晓智|小治|小至)[，,\s啊呀吧]*/i;
  // 像是在叫电脑做事的话（不像的直接当讲课，不用问大脑）
  const CUE_RE = /帮我|给我|请你|你帮|你给|你去|你把|麻烦|打开|关掉|关闭|点一?下|点开|搜|播放|放一?首|放个|切到|切换|放大|缩小|发给|发到|下载|保存|看一?下|读一?下|念一?下|翻译|这道题|这一?页|屏幕|窗口|讲解板|讲解版|音量|声音|暂停|下一|上一/;
  const recentUtt = [];
  async function addressed(t, named) {
    recentUtt.push(t); if (recentUtt.length > 4) recentUtt.shift();
    const wm = o.wake ? o.wake() : "all";
    if (named || wm === "all" || handsBusy) return true;
    if (wm === "name") return false;
    if (!CUE_RE.test(t) || t.length > 60) return false;
    if (now() - lastTalk < 10000) return true;   // 捞小智刚说完话 10 秒内，接着说的像指令的话直接算
    if (!o.addressed) return true;
    let tm = null;
    try {
      const a = await Promise.race([o.addressed([{ role: "system", content: "老师在教室里上课，电脑上开着语音助手「捞小智」，它会听到老师说的所有话。判断老师刚说的这一句是不是要捞小智（电脑助手）去做事或回答，而不是在给学生讲课、跟学生说话、读课本、自言自语。拿不准就算不是。只回一个字：是 或 否。" },
        { role: "user", content: `前面几句：${recentUtt.slice(0, -1).join(" / ") || "（没有）"}\n这一句：${t}` }]), new Promise((_, no) => { tm = setTimeout(() => no(new Error("慢")), 3500); })]);
      return /^\s*是/.test(String(a || ""));
    } catch (e) { return false; } finally { clearTimeout(tm); }
  }
  const STOP_RE = /^(?:请|你|捞小智|小智)*(?:停|停停|停下|停止|等等|等一下|别动|住手|别说了|不用说了)[吧啊了]*$/;
  const ABORT_RE = /^(?:算了|不用了|别做了|不要做了|不问了|换一题|换个问题)[吧啊了]*$/;
  const TUTOR = "你是「捞小智」，在陪一个中小学生做作业。学生是用语音问的（口语，可能有听错的字，照意思理解）。规矩：\n" +
    "1. 不直接给最终答案。先问一句他是怎么想的、卡在哪，或者给一个小提示，一次只走一小步；他答对了就夸一句具体的，再引下一步。\n" +
    "2. 他试过两三次还不会、或者明确说「讲一下」：把思路完整讲清楚，最后让他自己说出答案或者再出一道类似的小题让他练。\n" +
    "3. 每次回答不超过三句话，口语，适合念出来：不用 markdown、不用公式符号（「x 的平方」不写 x²），数字写阿拉伯数字。\n" +
    "4. 只聊学习。别的事温和地拉回作业；涉及安全、身体、心情的问题，建议他告诉老师或家长。";
  async function onStudent(m) {
    heard = m.text; caption();
    if (!m.final) return;
    stats.utt++; heard = "";
    const t = String(m.text || "").replace(/[\s。，,.!！?？]/g, "");
    if (busyLLM && (STOP_RE.test(t) || ABORT_RE.test(t))) { try { tutorQ && tutorQ.abort && tutorQ.abort(); } catch (e) {} note("■ 停下了"); caption(); return; }
    if (ABORT_RE.test(t)) { tutorHist = []; note("好，换一题"); cardSet({ a: "好，换一题。说说新的题目吧" }); caption(); return; }
    if (t.length < 2 || busyLLM) { caption(); return; }
    if (!o.tutor && !o.look) { note("✗ 这里用不了学生模式", "err"); return; }
    stats.llm++; busyLLM = true; step = "在想"; note("🙋 " + m.text.slice(0, 30), "llm");
    cardSet({ q: m.text, thinking: true });
    // 问的是屏幕上的题（「这道题怎么做」）：带上屏幕截图问，照样一步步引导
    const look = o.look && require("./cua").wantsLook(m.text), before = tutorHist.slice(-8);
    tutorHist.push({ role: "user", content: (look ? "（看着屏幕问）" : "") + String(m.text).slice(0, 600) });
    try {
      tutorQ = look ? o.look(m.text, { system: TUTOR, history: before }) : o.tutor([{ role: "system", content: TUTOR }, ...tutorHist.slice(-12)]);
      const a = String((await tutorQ) || "").replace(/[#*`>_\[\]$\\]/g, "").replace(/\s+/g, " ").trim();
      if (a && on) {
        tutorHist.push({ role: "assistant", content: a.slice(0, 800) });
        note("💬 " + a.slice(0, 60), "llm"); lastSaid = a; emit({ type: "rt-qa", q: m.text, a }); cardSet({ q: m.text, a });
        if (o.speak) o.speak(a.slice(0, 200)).catch(() => {});
      }
    } catch (e) { tutorHist.pop(); if (on) { note("✗ " + String(e.message || e).slice(0, 40), "err"); cardSet({ q: m.text, a: "刚才没想出来，再问一次试试" }); } }
    finally { busyLLM = false; step = ""; tutorQ = null; caption(); }
  }
  // 看屏幕回答（老师模式）：答案念出来（前两句），卡片上显示全文，40 秒后收起
  let cardT = null;
  async function looking(q) {
    busyLLM = true; step = "看一下屏幕"; note("→ 看屏幕：" + q.slice(0, 24), "llm"); caption();
    cardSet({ q, thinking: true });
    try {
      const a = await o.look(q, {});
      if (!on) return;
      note("💬 " + a.slice(0, 40), "llm"); lastSaid = a; cardSet({ q, a });
      clearTimeout(cardT); cardT = setTimeout(() => { if (mode !== "student") cardSet(null); }, 40000); if (cardT.unref) cardT.unref();
      if (o.speak) { const m = a.match(/^(.{4,150}?[。！？!?]){1,2}/); o.speak(m ? m[0] : a.slice(0, 150)).catch(() => {}); }
    } catch (e) { note("✗ 看屏幕没成：" + String(e.message || e).slice(0, 40), "err"); cardSet(null); }
    finally { busyLLM = false; step = ""; lastTalk = now(); caption(); }
  }
  // 直驱：看着屏幕做一件事（resume：接着上一件停在半路的做）
  let handsAt = null, handsBusy = false, lastTalk = -1e15;
  async function hands(goal, resume) {
    busyLLM = true; handsBusy = true; step = resume ? "接着做" : "看一下屏幕"; if (!resume) lastHands = goal; handsAt = now();
    note(resume ? "→ 接着做：" + lastHands.slice(0, 24) : "→ 动手：" + goal.slice(0, 30), "llm");
    let r = null;
    const x = { onStep: (t) => { step = String(t || "").slice(0, 24); caption(); }, confirm: askConfirm };
    try { r = resume ? await o.cua.resume(x) : await o.cua.run(goal, x); }
    catch (e) { r = { ok: false, say: String(e.message || e).slice(0, 60), noModel: !!e.noModel }; }
    finally { busyLLM = false; handsBusy = false; step = ""; handsAt = now(); lastTalk = now(); }
    if (r && r.noModel) return r;
    if (r && r.stopped) { if (/接手|动了鼠标/.test(r.say || "")) note("■ 你接手了。弄好了说「你接着做」，我从这里接着", "tip"); }
    else if (r) { note((r.ok ? "✓ " : "✗ ") + r.say, r.ok ? "ok" : "err"); lastSaid = r.say || lastSaid; if (o.speak && on) o.speak(r.say).catch(() => {}); }
    caption(); return r;
  }
  async function onText(m) {
    if (!on) return;
    if (mode === "student") return onStudent(m);
    if (!firstAt) firstAt = now();
    heard = m.text; heardBusy = String(m.text || "").replace(/\s+/g, "");
    let r = s.feed(m.text, !!m.final, now());
    // 刚用直驱做完事（2 分钟内）：「点第二个视频」「点下载」这类接着说的，交给直驱（它知道刚才在做什么），不用屏幕记忆 / 找着点
    if (m.final && o.cua && handsAt != null && (handsBusy || (now() - handsAt < 120000 && !busyLLM)) && r.acts.some((a) => a.kind === "screen" || a.kind === "tool")) r = { ...r, acts: r.acts.filter((a) => a.kind !== "screen" && a.kind !== "tool"), rest: m.text };
    caption();
    const cm = m.final ? matchCmd(m.text) : null;
    const mine = r.acts.length && !cm ? enqueue(r.acts, firstAt) : q;
    if (m.final) {
      stats.utt++; firstAt = 0;
      let rest = String(r.rest || "").trim();
      heard = ""; caption();
      // 口令：要做的事认得出来（「开始放映」「回桌面」）就直接按；认不出的（「打开第三课的 PPT 并放映」）交给大脑
      if (cm) {
        note(`🔑 口令「${cm.say}」`);
        const p = RF.parse(cm.do);
        if (p.acts.length && !String(p.rest || "").replace(/[\s，。,.]/g, "")) { await enqueue(p.acts, firstAt); return; }
        rest = cm.do;
      }
      // 大脑在做事时单说一个「停」「等等」：叫它停下
      if (busyLLM && STOP_RE.test(rest.replace(/[\s。，,.!！]/g, ""))) { abortAll(); note("■ 停下了"); return; }
      // 是不是对捞小智说的（上课时老师在讲课，不当指令）
      if (rest && !cm && rest.replace(/[\s啊嗯呃哦。，,.]/g, "").length >= 2) {
        const named = WAKE_RE.test(rest);
        if (!(await addressed(rest, named))) { log("当讲课 / 不是对我说的：" + rest.slice(0, 30)); await mine; return; }
        rest = rest.replace(WAKE_RE, "").trim(); lastTalk = now();
        if (!rest) { note("我在听", "tip"); await mine; return; }
      }
      // 正在看着屏幕做事时又说了话：纠正、补充（「不对，是第二首」）并进正在做的事；明确的新事（「打开微信」）换成新的
      if (rest && handsBusy && o.cua && o.cua.steer) {
        const W2 = require("./cua").wantsHands;
        const isNew = W2(rest) && !/^(不对|不是|错了|换|改|应该|我说的是|是|再|另外|还有|顺便|先别|别|把它|那个|这个)/.test(rest) && !/它|刚才|第.{1,3}(个|首|条|集)/.test(rest);
        if (!isNew && o.cua.steer(rest)) { note("↪ 收到：" + rest.slice(0, 24), "llm"); await mine; return; }
      }
      if (rest && rest.replace(/[\s啊嗯呃哦。，,.]/g, "").length >= 2) {
        stats.llm++;
        await mine;   // 这句里认得的先做完，再交给大脑
        // 让电脑去做件事（打开、搜、点、发……）：交给直驱，看着屏幕一步步做；问问题、做课件还是交给大脑
        // 问屏幕上的东西（「这道题怎么做」「这页讲的什么」）：看一眼屏幕回答，念出来、大字卡片给全班看
        if (o.look && require("./cua").wantsLook(rest)) { await looking(rest); return; }
        if (o.cua && (o.wantsHands || require("./cua").wantsHands)(rest)) {
          const r = await hands(rest);
          if (r && r.noModel) { log("直驱用不了，交给大脑：" + r.say); }   // 看图模型用不了：照老办法交给大脑
          else return;
        }
        busyLLM = true; step = ""; answer = ""; spoke = ""; seg = ""; note("→ 交给捞小智：" + rest.slice(0, 30), "llm");
        // 带上现在在用哪个软件（老师说「这个」「这页」指的是哪儿），说明是语音说的（口语、可能有听错的字）
        let ctx = ""; try { const f = o.front ? await o.front() : null; if (f && (f.app || f.title)) ctx = `（老师现在用着：${[f.app, f.title].filter(Boolean).join(" · ").slice(0, 80)}）`; } catch (e) {}
        // 刚弹出来的东西（老师说「刚才那个」「这个提示」多半指它）
        try { const p = o.screen && o.screen.pops()[0]; if (p && now() - p.at < 20000 && p.labels.length) ctx += `（${Math.round((now() - p.at) / 1000)} 秒前屏幕上弹出来一块，上面有：${p.labels.join("、").slice(0, 80)}）`; } catch (e) {}
        try { await o.send(`${rest}\n\n（这是老师在实时模式里用语音说的：口语，可能有听错的字，照意思办；做完用一两句话说结果）${ctx}`); }
        catch (e) { note("✗ " + (e.message || e), "err"); }
        finally {
          busyLLM = false; step = ""; lastTalk = now();
          const say = String(answer || "").replace(/[#*`>_\[\]]/g, "").replace(/\s+/g, " ").trim();
          if (say) {
            note("💬 " + say.slice(0, 40), "llm"); lastSaid = say;
            // 最后说的那段（做完的结果）第一句还没念过就念；整段都没念过（没有句号）念前 80 个字
            const last = firstSentence(seg) || (!spoke ? say.slice(0, 80) : "");
            if (o.speak && on && last && last !== spoke) o.speak(last).catch(() => {});
          }
          caption();
        }
        return;
      }
    }
    await mine;
  }
  return {
    // consent：老师在界面上勾了同意（一直听麦克风、直接按键）
    async start(opt = {}) {
      if (on) return this.state();
      if (!opt.consent) throw new Error("要先勾选同意：实时模式会一直听麦克风（声音不录、不存、不上传），听到命令直接按键操作电脑");
      mode = opt.mode === "student" ? "student" : "teacher"; tutorHist = [];
      if (mode !== "student" && (!o.driver || !o.driver.input)) throw new Error("实时模式现在只能在 Windows 电脑上用（要模拟按键）");
      s = RF.stream({ stable: o.stable });
      hist = []; heard = ""; risky = null; startedAt = now(); clock = null; call = null;
      on = true; caption();
      try {
        await o.asr.start((m) => onText(m).catch((e) => log("实时模式：" + e.message)), (t, x) => emit({ type: "rt-prep", text: t, ...(x || {}) }));
      } catch (e) { on = false; try { o.bar && o.bar(null); } catch (x) {} throw e; }
      // 句尾的命令：字没再变也要叫一下，稳住了就做
      let lastSec = -1;
      timer = setInterval(() => {
        if (!on || !s) return;
        if (mode !== "student") { const acts = s.tick(now()); if (acts.length) enqueue(acts, firstAt); }
        // 屏幕记忆：每秒看一眼，记住刚弹出来的东西
        if (mode !== "student" && o.screen && now() - lookAt >= 1000) { lookAt = now(); try { o.screen.look(); } catch (e) {} }
        // 计时：每秒刷新一下小精灵；到点响一下、留着「时间到」8 秒
        if (clock) { const left = Math.ceil((clock.end - now()) / 1000); if (left !== lastSec) { lastSec = left; if (left <= 0 && !clock.rang) { caption(); clock.rang = true; note("⏰ 时间到"); } else caption(); } if (left < -8) { clock = null; caption(); } }
        if (call && now() > call.until) { call = null; caption(); } if (risky && now() - risky.at > (risky.ttl || 5000)) { if (risky.res) risky.res(false); risky = null; caption(); } }, 60);
      timer.unref && timer.unref();
      if (mode === "student") { note("学生模式开了：直接说你哪道题不会", "tip"); cardSet({ a: "我是捞小智。哪道题不会？直接说给我听" }); return this.state(); }
      note("实时模式开了：说「下一页」「暂停」「回桌面」试试", "tip");
      if (o.warm) Promise.resolve().then(() => o.warm()).catch(() => {});   // 眼睛先睁开：之后「点发送」不用现截现认
      return this.state();
    },
    stop(why) {
      if (!on) return this.state();
      // 关实时模式：正在看着屏幕动手的（直驱）、大脑在做的、等「确定」的，全部停下（以前关了它还在后台接着点）
      try { o.cua && o.cua.stop(); } catch (e) {}
      if (busyLLM) { try { o.abort && o.abort(); } catch (e) {} }
      if (risky && risky.res) { try { risky.res(false); } catch (e) {} }
      risky = null;
      on = false; clearInterval(timer); timer = null; tutorHist = [];
      try { tutorQ && tutorQ.abort && tutorQ.abort(); } catch (e) {} try { o.screen && o.screen.clear(); } catch (e) {} clearTimeout(cardT); cardSet(null);
      try { o.asr.stop(); } catch (e) {}
      try { o.bar && o.bar(null); } catch (e) {}
      emit({ type: "rt", on: false, why: why || "" });
      return this.state();
    },
    // 麦克风来的一小段（16k 单声道 Float32Array）
    audio(f32) {
      if (!on) return;
      o.asr.feed(f32);
      // 小精灵跟着声音动：大约 15 次一秒
      if (o.level && now() - lvAt > 66) { lvAt = now(); let e = 0; for (let i = 0; i < f32.length; i++) e += f32[i] * f32[i]; try { o.level(Math.min(1, Math.sqrt(e / Math.max(1, f32.length)) * 6)); } catch (x) {} }
    },
    // 大脑那边的事件（show 发给界面的那些）：做到哪一步、说了什么
    onShow(e) {
      if (!on || !e || !busyLLM) return;
      if (e.type === "tool" && e.stage === "start") { seg = ""; if (e.say) { step = String(e.say).slice(0, 30); caption(); } }
      else if (e.type === "note" && e.text && /正在想/.test(e.text)) { step = "在想"; caption(); }
      else if (e.type === "delta" && e.text) {
        answer += e.text; seg += e.text;
        // 第一句出来了就念（「好的，我来打开浏览器。」），不等全部写完
        if (!spoke && o.speak) { const f = firstSentence(seg); if (f) { spoke = f; o.speak(f).catch(() => {}); } }
      }
    },
    // 测试 / 打字：直接当成听写出来的字
    text: (t, final) => onText({ text: t, final }),
    state() { const lat = stats.lat.slice().sort((a, b) => a - b); return { on, heard, done: hist.slice(-5), stats: { ...stats, lat: undefined, p50: lat.length ? lat[lat.length >> 1] : null }, model: o.asr.modelOk ? o.asr.modelOk() : null, mode }; },
    get on() { return on; },
  };
}
module.exports = { create };
