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
  // 开口说话只有一张嘴：视频直连开着时 Omni 自己说，这边不再另外念（除了「要发吗？说确定」「这件事叫什么」这种得让老师听见的）
  const speak0 = o.speak;
  o = { ...o, speak: speak0 ? (t, force) => { if (!force && liveOk()) return Promise.resolve(); try { if (live && live.busy()) live.interrupt(); } catch (e) {} return speak0(t); } : null };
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
    if (askQ) { try { askQ.res(null); } catch (e) {} askQ = null; caption(); }
  }
  // 直驱要做收不回来的事：灵动条上问一句，老师说「确定」（8 秒内）才做
  // 直驱不懂就问老师：念出问题，灵动条上显示，老师下一句话就是回答（不当指令）；40 秒没回答 / 说「算了」就不等了
  let askQ = null;
  const askUser = (q) => new Promise((res) => {
    if (askQ) askQ.res(null);
    askQ = { q: String(q || ""), res, at: now() }; lastTalk = now(); caption();
    if (o.speak) o.speak(String(q || ""), true).catch(() => {});
  });
  const askConfirm = (what) => new Promise((res) => { if (risky && risky.res) risky.res(false); risky = { say: `${what}？说「确定」`, at: now(), res, ttl: 8000 }; caption(); if (o.speak) o.speak(`要${what}吗？说确定`, true).catch(() => {}); });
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
    const st = { on: true, ...(mode === "student" ? { mode } : {}), ...(tch && tch.on ? { teach: tch.count() } : {}), ...(teachName ? { teachAsk: true } : {}), heard, done: hist.slice(-3), risky: risky ? risky.say : askQ ? "❓ " + askQ.q.slice(0, 40) : null, thinking: busyLLM, ...(busyLLM && step ? { step } : {}), ...(timerSt ? { timer: timerSt } : {}), ...(call ? { call: call.text } : {}) };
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
    else if (a.kind === "win" && /^(min|max|restore|front)$/.test(a.op)) {
      // 最小化 / 最大化 / 还原 / 放到前面：按名字找到那个软件的窗口直接操作（不靠快捷键：快捷键只管当前窗口，还常被别的窗口抢走）
      if (!D.windows) throw new Error("这台电脑上管不了窗口");
      const w = await findWin(a.app, a.op !== "min");
      if (!w) {
        if (a.op === "front" && a.app && D.open) { const r = await D.open(a.app); if (r && r.ok === false) throw new Error(`没找到「${a.app}」`); stats.acts++; note(`「${a.app}」没开着，打开它`); return; }
        throw new Error(a.app ? `没找到「${a.app}」的窗口` : "最前面没有窗口");
      }
      let ok;
      if (a.op === "front") ok = D.show ? await D.show(w.id) : await D.focus(w.id);
      else if (D.winCmd) ok = await D.winCmd(w.id, a.op);
      else { if (D.focus) await D.focus(w.id); await o.driver.input(keyEvents(a.op === "min" ? "win+down" : a.op === "max" ? "win+up" : "win+down")); ok = true; }
      if (ok === false && a.op === "front") throw new Error(`「${w.title.slice(0, 16)}」切不到前面（可能是管理员身份开的）`);
      stats.acts++; return;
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
      // 「关掉这个弹窗」「点刚才弹出来的那个」「点第二个」：截一眼交给云端看图找（本机不再一直认字记屏幕）
      if (!o.cua || !o.cua.point) throw new Error("这里用不了");
      const what = a.what === "close" ? "最上面那个弹窗 / 对话框 / 广告的关闭按钮（×、关闭、取消、我知道了），没有弹窗就算了"
        : a.what === "pop" ? "刚弹出来的那个窗口 / 对话框里的主按钮（确定、允许、继续、打开）"
        : a.n === -1 ? "列表 / 搜索结果里的最后一个" : `列表 / 搜索结果 / 菜单里的第 ${a.n} 个`;
      const r = await o.cua.point(what, { confirm: askConfirm, onStep: (t) => { step = String(t || "").slice(0, 24); caption(); } });
      step = "";
      if (!r || !r.ok) throw new Error(String((r && r.say) || "没找到").slice(0, 40));
      stats.acts++; if (heardAt) stats.lat.push(now() - heardAt); return r.say;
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
    if (a.name === "teach") {
      if (!tch) { note("这里学不了（要在 Windows 上）"); return; }
      if (busyLLM) { note("先等我把手上的做完"); return; }
      teachName = null;
      tch.start({ onStep: () => caption() });
      note("在看你做：照常操作就行，做完说「好了」（打的字不记）", "tip");
      if (o.speak) o.speak("好，你做吧，做完说好了", true).catch(() => {});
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
  // 按名字找窗口：「微信」「网易云」「PPT」「浏览器」……标题或程序名里有就算；没说名字 = 最前面那个（最小化了的不算）
  const WIN_ALIAS = { 微信: "wechat|weixin|微信", qq: "qq\\b|qq.exe|^qq$", 网易云: "cloudmusic|网易云", 网易云音乐: "cloudmusic|网易云", 酷狗: "kugou|酷狗", 酷狗音乐: "kugou|酷狗", qq音乐: "qqmusic|qq音乐",
    谷歌浏览器: "chrome", 谷歌: "chrome", chrome: "chrome", 浏览器: "chrome|msedge|firefox|360se|qqbrowser|sogouexplorer", edge: "msedge", 火狐: "firefox",
    ppt: "powerpnt|wps|\\.pptx?|演示", powerpoint: "powerpnt", 幻灯片: "powerpnt|wps|\\.pptx?", word: "winword|\\.docx?", 文档: "winword|wps|\\.docx?", excel: "excel|\\.xlsx?", 表格: "excel|et\\b|\\.xlsx?",
    wps: "wps|\\bet\\b|wpp", 记事本: "notepad|记事本", 文件管理器: "explorer|文件资源管理器", 资源管理器: "explorer", 我的电脑: "explorer|此电脑", 此电脑: "explorer|此电脑", 设置: "systemsettings|^设置$",
    计算器: "calculator|计算器", 钉钉: "dingtalk|钉钉", 腾讯会议: "wemeet|腾讯会议", 希沃: "easinote|希沃|seewo", 白板: "easinote|whiteboard|白板", 捞小智: "\\b\\B" };
  async function findWin(app, withMin) {
    let ws = []; try { ws = (await o.driver.windows()) || []; } catch (e) {}
    ws = ws.filter((w) => w && w.id && w.title && !w.self);
    if (!app) return ws.find((w) => !w.min) || null;
    const k = String(app).replace(/\s/g, "").toLowerCase(), pat = WIN_ALIAS[k] || WIN_ALIAS[app] || "";
    const re = new RegExp(pat ? `${pat}|${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}` : k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
    const hit = ws.filter((w) => re.test(String(w.title)) || re.test(String(w.app || "")));
    return hit.find((w) => !w.min) || (withMin ? hit[0] : null) || hit[0] || null;
  }
  const askAddressed = (t, before) => Promise.resolve(o.addressed([{ role: "system", content: "老师在教室里上课，电脑上开着语音助手「捞小智」，它会听到老师说的所有话。判断老师刚说的这一句是不是要捞小智（电脑助手）去做事或回答，而不是在给学生讲课、跟学生说话、读课本、自言自语。拿不准就算不是。只回一个字：是 或 否。" },
    { role: "user", content: `前面几句：${before.join(" / ") || "（没有）"}\n这一句：${t}` }]));
  // ---------- 抢跑（像 Skydive：话没说完就开始准备） ----------
  //   话音一停（听写还要等 0.6 秒才断句），就先判断是不是对它说的、先想好怎么做；断句后话没变就直接拿结果。只想，不动手
  let early = null, partT = "", partAt = 0, opened = null;
  const FIX_RE = /^(?:不对|不是|错了|换|改|应该|我说的是|是第|再|另外|还有|顺便|先别|别|把它|那个|这个|第.{1,3}(?:个|首|条|集))/;
  function getAhead() {
    const raw = partT.trim(), t = raw.replace(WAKE_RE, "").trim(), key = normT(raw);
    if (!t || busyLLM || handsBusy || askQ || teachName || (tch && tch.on) || mode === "student" || playUntil > now() || (early && early.key === key)) return;
    if (!o.cua || !o.cua.prime || t.replace(/\s/g, "").length < 4) return;
    const W = require("./cua");
    if (!(o.wantsHands || W.wantsHands)(t) || W.wantsLook(t)) return;
    const me = early = { key, at: now(), ask: null };
    const sure = WAKE_RE.test(raw) || !o.wake || o.wake() === "all" || (CUE_RE.test(raw) && now() - lastTalk < 10000);
    if (sure) { o.cua.prime(t); return; }
    // 不一定是对它说的：一边问这一句是不是，一边先想着（两样都只发文字）；说「否」就作废
    if (o.wake() !== "smart" || !o.addressed || raw.length > 60 || (!CUE_RE.test(raw) && raw.length > 10)) return;
    if (CUE_RE.test(raw)) o.cua.prime(t);
    me.ask = askAddressed(raw, recentUtt.slice(-3));
    me.ask.then((a) => { if (early !== me || handsBusy) return; if (/^\s*是/.test(String(a || ""))) o.cua.prime(t); else if (o.cua.unprime) o.cua.unprime(); }).catch(() => {});
  }
  // 「小智，打开微信给张老师发……」：软件名一出来就先打开，后面的话还在说（只对确定是叫它的；只打开，别的不提前做）
  function openAhead(text) {
    if (opened || busyLLM || handsBusy || askQ || mode === "student" || playUntil > now() || (tch && tch.on) || teachName) return;
    const raw = String(text || "").replace(/[\s，,。]/g, "");
    if (!(WAKE_RE.test(raw) || (o.wake && o.wake() === "all"))) return;
    const m = raw.replace(WAKE_RE, "").match(/^(?:请|帮我|给我|你|麻烦)*(?:打开|启动)(.{1,12})$/); if (!m) return;
    const app = Object.keys(WIN_ALIAS).filter((k) => m[1].toLowerCase().startsWith(k.toLowerCase()) && k !== "捞小智").sort((x, y) => y.length - x.length)[0]; if (!app) return;
    const tail = m[1].slice(app.length); if (!/^(?:里|上|然后|接着|再|并|给|搜|找|放|播|发|点|新建|写|查|把)./.test(tail)) return;
    opened = { app, p: run({ kind: "win", op: "front", app }).then(() => { note("✓ 先打开「" + app + "」"); return true; }, () => false) };
  }
  // 做事做到一半老师开口「停……」「不对……」「等等……」：字还没听完就先按住手
  const HOLD_RE = /^(?:捞?小智|请|你|哎|诶|唉|喂)*(?:停|别|等|不对|不是|错了|先别|先不|不要|算了|住手|换)/;
  async function addressed(t, named) {
    recentUtt.push(t); if (recentUtt.length > 4) recentUtt.shift();
    const wm = o.wake ? o.wake() : "all";
    if (named || wm === "all") return true;
    // 正在做事：短的、像纠正 / 像指令的并进去；长长一句讲课的话不算（以前做事时说什么都当补充，会把事情带歪）
    if (handsBusy) return t.length <= 14 || CUE_RE.test(t) || FIX_RE.test(t);
    if (wm === "name") return false;
    if (t.length > 60) return false;
    const cue = CUE_RE.test(t);
    if (!cue && t.length > 10) return false;   // 长的、不像让电脑做事的：当讲课
    if (cue && now() - lastTalk < 10000) return true;   // 捞小智刚说完话 10 秒内，接着说的像指令的话直接算
    if (!o.addressed) return cue;
    let tm = null;
    try {
      // 断句之前已经问过同一句了：直接等那个回答
      const same = early && early.ask && early.key === normT(t) ? early.ask : null;
      const a = await Promise.race([same || askAddressed(t, recentUtt.slice(0, -1)), new Promise((_, no) => { tm = setTimeout(() => no(new Error("慢")), o.addressedMs || 2500); })]);
      return /^\s*是/.test(String(a || ""));
    } catch (e) {
      // 判断的模型没回 / 太慢：像指令的（带「打开」「播放」「下一页」这类词）照做，别的不做——以前一律当讲课，老师说了命令没反应
      log("判断是不是对我说的没成（" + (e.message || e) + "），" + (cue ? "像指令，照做" : "当讲课"));
      return cue;
    } finally { clearTimeout(tm); }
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
  // ---------- 看我做一遍 ----------
  const tch = o.teacher || null; let teachName = null;
  async function teachDone() {
    note("学完了，认一下你点的都是什么…", "tip"); busyLLM = true; step = "认一下你点的是什么"; caption();
    let r = null; try { r = await tch.stop(); } catch (e) { r = { steps: [] }; }
    busyLLM = false; step = "";
    if (!r.steps.filter((x) => x.act !== "wait").length) { note("没看到你点什么，这次不记了"); caption(); return; }
    teachName = { steps: r.steps, typed: r.typed, at: now() };
    const n = r.steps.filter((x) => x.act !== "wait").length;
    note(`记下了 ${n} 步${r.typed ? "（中间打的字没记）" : ""}。这件事叫什么？说「叫……」`, "tip");
    if (o.speak) o.speak("记下了。这件事叫什么？", true).catch(() => {});
    caption();
  }
  function saveTaught(name) {
    const t = teachName; teachName = null;
    const desc = o.cua && o.cua.teach ? o.cua.teach(name, t.steps, "照你教的做好了") : false;
    if (!desc) { note("没存上", "err"); caption(); return; }
    // 也记成口令：以后说这个名字就照着做
    if (o.learn) Promise.resolve(o.learn({ say: name, do: name })).catch(() => {});
    note(`🔑 学会了「${name}」：${String(desc).slice(0, 30)}`, "ok"); lastSaid = `学会了「${name}」，以后说「${name}」我就照这样做`;
    if (o.speak) o.speak(`学会了，以后说${name}，我就照这样做`, true).catch(() => {});
    caption();
  }
  // ---------- 视频直连（Qwen-Omni-Realtime）----------
  let live = null, liveDead = "", shotA = null, playUntil = 0; const ring = [];
  const liveOk = () => !!(o.liveOn && o.liveOn() && o.omni && !liveDead && mode !== "student");
  function liveFail(e) { liveDead = String((e && e.message) || e || "连不上").slice(0, 60); note("视频直连用不了（" + liveDead + "），先用普通模式", "err"); try { live && live.close(); } catch (x) {} }
  // 从某个时刻到现在的原声：16k Int16
  function pcmSince(t0) {
    const parts = ring.filter((c) => c.t >= t0 - 100); if (!parts.length) return null;
    const n = parts.reduce((a, c) => a + c.d.length, 0); if (n < 3200) return null;
    const out = new Int16Array(n); let k = 0; for (const c of parts) for (let i = 0; i < c.d.length; i++) out[k++] = Math.max(-32768, Math.min(32767, Math.round(c.d[i] * 32767)));
    return out;
  }
  // Omni 要动电脑时调的工具：都走这边已有的手（直驱、说哪点哪、按键、讲解板……）
  const BADK = /alt\+f4|ctrl\+w\b|ctrl\+q\b|shift\+delete|(?:^|\+)delete$|win\+l\b/i;
  const liveTools = {
    do_task: async (a) => { if (!o.cua) return "这里做不了"; const r = await hands(String(a.goal || "").slice(0, 200)); return r ? (r.ok ? "做好了：" : r.stopped ? "停下了：" : "没做成：") + (r.say || "") : "没做成"; },
    click: async (a) => { if (!o.cua || !o.cua.point) return "这里点不了"; step = "点" + String(a.target || "").slice(0, 10); caption(); const r = await o.cua.point(String(a.target || ""), { confirm: askConfirm }); return r && r.ok ? "点了" : "没点成：" + ((r && r.say) || ""); },
    open: async (a) => {
      const C = require("./cua");
      if (a.site && a.q && C.SITES[a.site]) { await o.pcDo("pc_open", { target: C.SITES[a.site](String(a.q)) }); return "打开了搜索结果"; }
      const t = String(a.target || "").trim(); if (!t) return "没说打开什么";
      if (/^https?:/i.test(t) && !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}/i.test(t)) return "这个网址不对";
      const r = await o.pcDo("pc_open", { target: t }); return r && r.ok === false ? "没打开：" + (r.error || r.note || "") : "打开了";
    },
    keys: async (a) => { const k = String(a.keys || "").toLowerCase(); if (!/^[a-z0-9+]{1,30}$/.test(k) || BADK.test(k)) return "这个键不能按"; await run({ kind: "keys", combo: k }); return "按了"; },
    type: async (a) => { await run({ kind: "type", s: String(a.text || "").slice(0, 500) }); if (a.enter) await run({ kind: "keys", combo: "enter" }); return "打好了"; },
    media: async (a) => { const k = String(a.action || ""); if (!PC.MEDIA[k]) return "没有这个媒体键"; await run({ kind: "media", action: k, n: /volume/.test(k) ? 3 : 1 }); return "按了"; },
    window: async (a) => { const m = { max: "win+up", min: "win+down", left: "win+left", right: "win+right" }[a.op]; if (m) await run({ kind: "keys", combo: m }); else if (["bigger", "smaller", "center"].includes(a.op)) await run({ kind: "win", op: a.op }); else return "不认识"; return "好了"; },
    board: async (a) => { if (!o.board) return "这里没有讲解板"; if (a.op === "text") { o.board({ op: "text", a: String(a.text || "").slice(0, 600) }); return "写上了"; } o.board({ op: a.op, pos: a.pos, d: a.d }); return "好了"; },
  };
  function liveMake() {
    if (live || !o.omni) return live;
    live = o.omni({ tools: liveTools,
      onAudio: (b64) => { const dur = ((b64.length * 3) / 4 / 2 / 24000) * 1000; playUntil = Math.max(now(), playUntil) + dur; emit({ type: "rt-pcm", b64 }); },
      onAudioStop: () => { playUntil = 0; emit({ type: "rt-pcm-stop" }); },
      // 灵动条上只显示它正在说的那一句的开头（每说完一句换一次，不跟着每个字跳）
      onText: (t) => { const ss = String(t).split(/(?<=[。！？!?])/).filter((x) => x.trim()); const cur = (ss[ss.length - 1] || "").trim(); const want = cur ? `说「${cur.slice(0, 14)}${cur.length > 14 ? "…" : ""}」` : step; if (want !== step) { step = want; caption(); } },
      onDone: (t) => { const say = String(t).trim(); if (say) { note("💬 " + say.slice(0, 40), "llm"); lastSaid = say; } lastTalk = now(); },
      onState: (s) => { if (s && s.thinking === false) { busyLLM = handsBusy; step = ""; caption(); } else if (s && s.tool) { step = "在做"; caption(); } },
      onError: (e) => { const m = String((e && (e.message || e.code)) || ""); if (/session|model|auth|key|权限|Invalid|not.?found|unsupported/i.test(m)) liveFail(new Error(m.slice(0, 50))); },
      log });
    return live;
  }
  // 直驱：看着屏幕做一件事（resume：接着上一件停在半路的做）
  let handsAt = null, handsBusy = false, lastTalk = -1e15;
  async function hands(goal, resume, already) {
    busyLLM = true; handsBusy = true; step = resume ? "接着做" : "看一下屏幕"; if (!resume) lastHands = goal; handsAt = now();
    note(resume ? "→ 接着做：" + lastHands.slice(0, 24) : "→ 动手：" + goal.slice(0, 30), "llm");
    let r = null;
    const x = { onStep: (t) => { step = String(t || "").slice(0, 24); caption(); }, confirm: askConfirm, askUser, ...(already ? { already: [already] } : {}) };
    try { r = resume ? await o.cua.resume(x) : await o.cua.run(goal, x); }
    catch (e) { r = { ok: false, say: String(e.message || e).slice(0, 60), noModel: !!e.noModel }; }
    finally { busyLLM = false; handsBusy = false; step = ""; handsAt = now(); lastTalk = now(); }
    if (r && r.noModel) return r;
    if (r && r.stopped) { if (/接手|动了鼠标/.test(r.say || "")) note("■ 你接手了。弄好了说「你接着做」，我从这里接着", "tip"); }
    else if (r) { note((r.ok ? "✓ " : "✗ ") + r.say, r.ok ? "ok" : "err"); lastSaid = r.say || lastSaid; if (o.speak && on) o.speak(r.say, liveOk() && !(live && live.busy())).catch(() => {}); }
    caption(); return r;
  }
  async function onText(m) {
    if (!on) return;
    if (!m.final) {
      if (m.text !== partT) { partT = String(m.text || ""); partAt = now(); openAhead(partT); }
      if (handsBusy && o.cua && o.cua.hold && HOLD_RE.test(partT.replace(/[\s，,。]/g, "")) && !askQ) { o.cua.hold(4000); if (step !== "你说，我听着") { step = "你说，我听着"; } }
      return hear(m);
    }
    partT = ""; partAt = 0;
    const mine = handsBusy;
    if (mine && o.cua && o.cua.hold) {
      // 说完了：停的停、改的改；都不是（听错了、讲课的话）就放开手接着做
      try { return await hear(m); } finally { if (handsBusy) o.cua.hold(0); }
    }
    try { return await hear(m); } finally { early = null; opened = null; }
  }
  async function hear(m) {
    if (mode === "student") return onStudent(m);
    // 正在等老师回答直驱的问题：这句话就是回答（「算了 / 不用了 / 停」= 不做了）
    if (askQ) {
      heard = m.final ? "" : m.text; caption();
      if (!m.final) return;
      const t = String(m.text || "").replace(WAKE_RE, "").replace(/^[，,\s]+/, "").trim(), tt = t.replace(/[\s。，,.!！?？]/g, "");
      if (!tt) return;
      const x = askQ; askQ = null;
      if (STOP_RE.test(tt) || ABORT_RE.test(tt)) { x.res(null); note("好，不做了"); caption(); return; }
      note("💬 " + t.slice(0, 30)); x.res(t); caption(); return;
    }
    // 看我做一遍：老师在示范，说的话都不当指令，只听「好了 / 算了」
    if (tch && tch.on) {
      heard = m.final ? "" : m.text; caption();
      if (!m.final) return;
      const t = String(m.text || "").replace(WAKE_RE, "").replace(/[\s，。,.!！?？]/g, "");
      if (/^(好了|好啦|做完了|做好了|就这样|就这些|教完了|完了|完事了|ok|好|行了|可以了)(吧|啦|了)?$/i.test(t)) await teachDone();
      else if (/^(算了|不教了|取消|不学了)/.test(t)) { tch.cancel(); note("好，不学了"); }
      return;
    }
    // 刚学完：老师给这件事起名字（「叫上课准备」）
    if (teachName && m.final) {
      const t = String(m.text || "").replace(WAKE_RE, "").replace(/[\s，。,.!！?？「」“”]/g, "");
      if (now() - teachName.at > 90000) teachName = null;
      else if (/^(算了|不要了|不用了|取消)/.test(t)) { teachName = null; note("好，这次学的不要了"); caption(); return; }
      else {
        const name = t.replace(/^(就|它|这个|这件事)?(叫做|叫|起名叫|名字叫|就叫)/, "").replace(/(吧|啊|好了)$/, "").slice(0, 12);
        if (name.length >= 2) { saveTaught(name); return; }
      }
    }
    if (!firstAt) { firstAt = now(); if (liveOk() && o.liveShot) { shotA = null; Promise.resolve().then(() => o.liveShot()).then((x) => { shotA = x; }).catch(() => {}); } }
    // 视频直连在说话：老师叫它名字或者喊停，马上闭嘴
    if (live && live.busy() && (WAKE_RE.test(m.text) || STOP_RE.test(String(m.text).replace(/[\s。，,.!！]/g, "")))) { try { live.interrupt(); } catch (e) {} }
    heard = m.text; heardBusy = String(m.text || "").replace(/\s+/g, "");
    let r = s.feed(m.text, !!m.final, now());
    // 刚用直驱做完事（2 分钟内）：「点第二个视频」「点下载」这类接着说的，交给直驱（它知道刚才在做什么），不用屏幕记忆 / 找着点
    if (m.final && o.cua && handsAt != null && (handsBusy || (now() - handsAt < 120000 && !busyLLM)) && r.acts.some((a) => a.kind === "screen" || a.kind === "tool")) r = { ...r, acts: r.acts.filter((a) => a.kind !== "screen" && a.kind !== "tool"), rest: m.text };
    caption();
    const cm = m.final ? matchCmd(m.text) : null;
    const mine = r.acts.length && !cm ? enqueue(r.acts, firstAt) : q;
    if (m.final) {
      stats.utt++; const uttAt = firstAt || now(); firstAt = 0;
      let rest = String(r.rest || "").trim();
      heard = ""; caption();
      // 口令：要做的事认得出来（「开始放映」「回桌面」）就直接按；认不出的（「打开第三课的 PPT 并放映」）交给大脑
      if (cm) {
        note(`🔑 口令「${cm.say}」`);
        // 老师教过的事：照着做
        if (o.cua && o.cua.hasSkill && o.cua.hasSkill(cm.do)) { await mine; await hands(cm.do); return; }
        const p = RF.parse(cm.do);
        if (p.acts.length && !String(p.rest || "").replace(/[\s，。,.]/g, "")) { await enqueue(p.acts, firstAt); return; }
        rest = cm.do;
      }
      // 大脑在做事时单说一个「停」「等等」：叫它停下
      if (busyLLM && STOP_RE.test(rest.replace(/[\s。，,.!！]/g, ""))) { abortAll(); note("■ 停下了"); return; }
      // 是不是对捞小智说的（上课时老师在讲课，不当指令）
      if (rest && !cm && rest.replace(/[\s啊嗯呃哦。，,.]/g, "").length >= 2) {
        const named = WAKE_RE.test(rest);
        if (!(await addressed(rest, named))) {
          log("当讲课 / 不是对我说的：" + rest.slice(0, 30));
          // 像是命令却没做：灵动条上轻轻提示一句（讲课的长句不提示，免得一直闪）
          if (CUE_RE.test(rest) && rest.length <= 30) note("没当成对我说的：要我做，先叫一声「小智」");
          await mine; return; }
        rest = rest.replace(WAKE_RE, "").trim(); lastTalk = now();
        if (!rest) { note("我在听", "tip"); await mine; return; }
      }
      // 正在看着屏幕做事时又说了话：纠正、补充（「不对，是第二首」）并进正在做的事；明确的新事（「打开微信」）换成新的
      if (rest && handsBusy && o.cua && o.cua.steer) {
        const W2 = require("./cua").wantsHands;
        const isNew = W2(rest) && !/^(不对|不是|错了|换|改|应该|我说的是|是|再|另外|还有|顺便|先别|别|把它|那个|这个)/.test(rest) && !/它|刚才|第.{1,3}(个|首|条|集)/.test(rest);
        if (!isNew && o.cua.steer(rest)) { note("↪ 收到：" + rest.slice(0, 24), "llm"); await mine; return; }
      }
      // 视频直连：这句话的原声 + 说话时的画面交给 Omni，它直接开口回答、要动电脑就调工具
      //   它自己在说话的时候听到的（多半是它自己的声音从喇叭里出来又进了麦克风）不算，除非叫名字 / 喊停
      if (rest && liveOk() && playUntil > 0 && uttAt < playUntil + 300 && !WAKE_RE.test(m.text)) { await mine; return; }
      //   清楚是要动手的（「在网易云放晴天」）：不绕 Omni 一圈，直接交给直驱（快一个来回）；聊天、问屏幕上的东西、别的还是它
      const W3 = require("./cua"), direct = !!o.cua && !W3.wantsLook(rest) && ((o.wantsHands || W3.wantsHands)(rest) || (!!o.cua.show && W3.wantsShow(rest)));
      if (rest && liveOk() && !direct && rest.replace(/[\s啊嗯呃哦。，,.]/g, "").length >= 2) {
        await mine;
        try {
          let shotB = null; try { shotB = o.liveShot ? await o.liveShot() : null; } catch (e) {}
          const imgs = [shotA, shotB].filter(Boolean);
          // 这句里前半截已经照反射做了（「暂停，然后……」）：只把剩下的话用文字交过去，免得它再做一遍
          const usedReflex = r.acts.length > 0 || !!cm;
          const pcm = usedReflex ? null : pcmSince(uttAt - 500);
          if (live.busy()) live.interrupt();
          note("→ " + rest.slice(0, 28), "llm"); busyLLM = true; step = "在想"; caption();
          await live.turn({ pcm, images: imgs, text: usedReflex || !pcm ? rest : "" });
          lastTalk = now(); return;
        } catch (e) {
          // 钥匙 / 开通 / 次数的问题：这次实时模式里不再用视频直连；网络抖一下：这句先用普通模式做，下句再连
          const msg = String((e && e.message) || e);
          if (/401|403|不让连|没开通|not_configured|没给钥匙|上限|登录/.test(msg)) liveFail(e);
          else { note("视频直连这句没连上，先用普通模式做", "err"); try { live.close(); } catch (x) {} }
          busyLLM = false; step = ""; caption();
        }
        // 没送出去：照下面的普通办法做这一句（不丢）
      }
      if (rest && rest.replace(/[\s啊嗯呃哦。，,.]/g, "").length >= 2) {
        stats.llm++;
        await mine;   // 这句里认得的先做完，再交给大脑
        // 让电脑去做件事（打开、搜、点、发……）：交给直驱，看着屏幕一步步做；问问题、做课件还是交给大脑
        // 问屏幕上的东西（「这道题怎么做」「这页讲的什么」）：看一眼屏幕回答，念出来、大字卡片给全班看
        if (o.look && require("./cua").wantsLook(rest)) { await looking(rest); return; }
        // 「发送按钮在哪」「教我怎么插图片」：在屏幕上圈出来给他看，不替他点
        if (o.cua && o.cua.show && require("./cua").wantsShow(rest)) {
          busyLLM = true; handsBusy = true; step = "找一下在哪"; note("→ 指给你看：" + rest.slice(0, 24), "llm");
          let r = null; try { r = await o.cua.show(rest, { onStep: (t) => { step = t; caption(); } }); } catch (e) { r = { ok: false, say: String(e.message || e).slice(0, 40) }; }
          busyLLM = false; handsBusy = false; step = ""; handsAt = now(); lastTalk = now();
          if (!r.stopped) { note((r.ok ? "👉 " : "✗ ") + r.say, r.ok ? "ok" : "err"); lastSaid = r.say; if (o.speak && on) o.speak(r.say, true).catch(() => {}); }
          caption(); return;
        }
        if (o.cua && (o.wantsHands || require("./cua").wantsHands)(rest)) {
          const ahead = opened; opened = null;
          const r = await hands(rest, false, ahead && (await ahead.p) ? ahead.app : null);
          if (r && r.noModel) { log("直驱用不了，交给大脑：" + r.say); }   // 看图模型用不了：照老办法交给大脑
          else return;
        }
        busyLLM = true; step = ""; answer = ""; spoke = ""; seg = ""; note("→ 交给捞小智：" + rest.slice(0, 30), "llm");
        // 带上现在在用哪个软件（老师说「这个」「这页」指的是哪儿），说明是语音说的（口语、可能有听错的字）
        let ctx = ""; try { const f = o.front ? await o.front() : null; if (f && (f.app || f.title)) ctx = `（老师现在用着：${[f.app, f.title].filter(Boolean).join(" · ").slice(0, 80)}）`; } catch (e) {}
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
      hist = []; heard = ""; risky = null; early = null; opened = null; partT = ""; partAt = 0; startedAt = now(); clock = null; call = null;
      on = true; caption();
      try {
        await o.asr.start((m) => onText(m).catch((e) => log("实时模式：" + e.message)), (t, x) => emit({ type: "rt-prep", text: t, ...(x || {}) }));
      } catch (e) { on = false; try { o.bar && o.bar(null); } catch (x) {} throw e; }
      // 句尾的命令：字没再变也要叫一下，稳住了就做
      let lastSec = -1, sig = "", sigAt = 0;
      timer = setInterval(() => {
        if (!on || !s) return;
        // 抢跑：话音停了 0.22 秒、字没再变，就先想着
        if (partT && partAt && now() - partAt > 220) { partAt = 0; try { getAhead(); } catch (e) {} }
        // 看门狗：「正在想」一直不动（模型没回、连接断了、哪儿卡住了）——45 秒没任何进展就自己收回来，别一直挂着
        if (busyLLM && !handsBusy && !/^认一下/.test(step)) {
          const g = step + "|" + answer.length + "|" + (playUntil > now() ? 1 : 0);
          if (g !== sig) { sig = g; sigAt = now(); }
          else if (now() - sigAt > (o.stuckMs || 45000)) {
            try { o.abort && o.abort(); } catch (e) {} try { tutorQ && tutorQ.abort && tutorQ.abort(); } catch (e) {} try { live && live.busy() && live.interrupt(); } catch (e) {}
            busyLLM = false; step = ""; sig = ""; note("✗ 这次没等到回答，先停下了；再说一次试试", "err"); caption();
          }
        } else sig = "";
        if (mode !== "student") { const acts = s.tick(now()); if (acts.length) enqueue(acts, firstAt); }
        if (tch && tch.on && tch.cancelled) { tch.cancel(); note("好，不学了（你连按了两下 Esc）"); }
        // 屏幕记忆：每秒看一眼，记住刚弹出来的东西
        // 计时：每秒刷新一下小精灵；到点响一下、留着「时间到」8 秒
        if (clock) { const left = Math.ceil((clock.end - now()) / 1000); if (left !== lastSec) { lastSec = left; if (left <= 0 && !clock.rang) { caption(); clock.rang = true; note("⏰ 时间到"); } else caption(); } if (left < -8) { clock = null; caption(); } }
        if (call && now() > call.until) { call = null; caption(); } if (risky && now() - risky.at > (risky.ttl || 5000)) { if (risky.res) risky.res(false); risky = null; caption(); } if (askQ && now() - askQ.at > (o.askMs || 40000)) { const x = askQ; askQ = null; x.res(null); caption(); } }, 60);
      timer.unref && timer.unref();
      // 视频直连：先连上（说第一句话时不用再等连接）
      liveDead = ""; ring.length = 0;
      if (o.liveOn && o.liveOn() && o.omni && mode !== "student") { try { liveMake(); live.open().then(() => note("视频直连连上了：直接跟我说话就行", "tip")).catch((e) => liveFail(e)); } catch (e) { liveFail(e); } }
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
      risky = null; if (askQ) { try { askQ.res(null); } catch (e) {} askQ = null; }
      try { live && live.close(); } catch (e) {} live = null; ring.length = 0;
      try { tch && tch.on && tch.cancel(); } catch (e) {} teachName = null;
      on = false; clearInterval(timer); timer = null; tutorHist = [];
      try { tutorQ && tutorQ.abort && tutorQ.abort(); } catch (e) {} clearTimeout(cardT); cardSet(null);
      try { o.asr.stop(); } catch (e) {}
      try { o.bar && o.bar(null); } catch (e) {}
      emit({ type: "rt", on: false, why: why || "" });
      return this.state();
    },
    // 麦克风来的一小段（16k 单声道 Float32Array）
    audio(f32) {
      if (!on) return;
      o.asr.feed(f32);
      // 视频直连：最近 20 秒的原声留在内存里（一句话说完把这一句的原声交给 Omni；不存盘）
      if (liveOk()) { ring.push({ t: now(), d: Float32Array.from(f32) }); while (ring.length && now() - ring[0].t > 20000) ring.shift(); }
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
