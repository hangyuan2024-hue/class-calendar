// 捞小智的手：动手之前，先把「要做什么」显示在屏幕上，老师看得见、来得及拦；然后快速、准确地做完。
//   · 意图层（Windows 上是一层透明、点不到的窗口，grid/app/pcwin.js 画）：
//       要点哪里 → 那里画一个圈、标「点击「发送」」，光标沿着虚线滑过去；要按键 → 亮出键帽「Ctrl + S  保存」；
//       要打字 → 「将输入：……」；要发送 / 删除 / 付款这类 → 倒数几秒，老师动一下鼠标或按任意键就取消
//   · 低延迟：预览的时间和光标滑过去的时间是同一段（光标本来就要移过去），每一步只多一两百毫秒；
//       找得很准的步骤预览短，看图模型才认出来的步骤预览长一点（让老师有机会发现认错）
//   · 一碰就停：Windows 底层钩子分得清「老师的手」和「捞小智发的模拟输入」。老师一动，手马上停下、在旁边看着；
//       老师停手以后（几秒没动），用 hand-watch.js 比较「我刚才要做什么」和「老师做了什么」，说出为什么被打断、接下来怎么办；
//       纠正过的（我要点「张珊」、老师点了「张三」）记下来，下次说「张珊」先找「张三」
//   · 隐私：键盘只知道按了哪种键（回车、Esc、Ctrl+Z…）和打了几个字，不知道打的什么字；只在替老师做事、看老师接手时才听
//   · 检测不到意图层和钩子（老驱动、测试里的假驱动）：手就是原来的样子，直接动手，不加任何等待
"use strict";
const fs = require("fs");
const path = require("path");
const WATCH = require("./hand-watch");
const TXT = require("./sight-text");

const CAP = { ctrl: "Ctrl", control: "Ctrl", shift: "Shift", alt: "Alt", win: "Win", windows: "Win", meta: "Win", cmd: "Win", enter: "Enter", return: "Enter", esc: "Esc", escape: "Esc", tab: "Tab", backspace: "退格", delete: "Del", del: "Del", space: "空格", up: "↑", down: "↓", left: "←", right: "→", pageup: "PgUp", pagedown: "PgDn", home: "Home", end: "End", insert: "Ins",
  回车: "Enter", 空格: "空格", 退格: "退格", 上: "↑", 下: "↓", 左: "←", 右: "→", play_pause: "播放/暂停", play: "播放/暂停", pause: "播放/暂停", next: "下一首", prev: "上一首", previous: "上一首", volume_up: "音量+", volume_down: "音量-", mute: "静音", stop: "停止" };
const MEAN = { "ctrl+s": "保存", "ctrl+c": "复制", "ctrl+v": "粘贴", "ctrl+x": "剪切", "ctrl+z": "撤销", "ctrl+y": "重做", "ctrl+a": "全选", "ctrl+f": "查找", "ctrl+n": "新建", "ctrl+o": "打开", "ctrl+p": "打印", "ctrl+w": "关闭标签", "ctrl+t": "新标签", "ctrl+l": "地址栏", "ctrl+enter": "发送",
  "alt+tab": "切换窗口", "alt+f4": "关闭窗口", "win+d": "显示桌面", "win+e": "打开资源管理器", enter: "确认 / 发送", esc: "取消", tab: "下一个", f5: "刷新", delete: "删除" };
const RISKY = /发送|付款|支付|转账|删除|提交|下单|购买|清空|卸载|格式化|退出登录|注销|确认付款/;
const clip = (s, n) => { const a = [...String(s == null ? "" : s)]; return a.length > n ? a.slice(0, n - 1).join("") + "…" : a.join(""); };
const normCombo = (c) => String(c || "").toLowerCase().replace(/\s+/g, "");
const keycaps = (c) => normCombo(c).split("+").filter(Boolean).map((k) => CAP[k] || (k.length === 1 ? k.toUpperCase() : k.toUpperCase()));

function create(o = {}) {
  const drv = o.driver || {};
  const now = o.now || (() => Date.now());
  const sleep = o.sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const log = o.log || (() => {});
  const sight = typeof o.sight === "function" ? o.sight : () => o.sight || null;
  const cursor = o.cursor || (() => ({ x: 0.5, y: 0.5 }));
  //   idle：老师一点不动（连鼠标都不挪）多久算做完；actIdle：老师不再点、不再按键、不再滚多久算做完（光挪鼠标——比如挪回来跟捞小智说话——不算还在忙）
  const L = { click: 240, keys: 180, type: 200, scroll: 140, glide: 200, unsure: 180, risky: 2500, send: 3000, idle: 2500, actIdle: 2200, goalIdle: 1200, maxObserve: 45000, ...(o.lead || {}) };
  const BASE = { ...L };   // 「正常速度」就是创建时的设置
  const memFile = typeof o.memFile === "function" ? o.memFile : () => o.memFile || null;
  let caps = null, capsP = null, fast = !!o.fast, watching = false;
  let active = false, cur = null, last = null, intr = null, plan = null, planAt = -1, cd = null, lastPhys = 0, moveAnchor = null, perT = null, mem = null;

  // ---------- 这台电脑有没有意图层、钩子 ----------
  async function getCaps() {
    if (caps) return caps;
    if (!capsP) capsP = (async () => {
      let c = {};
      if (drv.handCaps) { try { c = (await drv.handCaps()) || {}; } catch (e) { c = {}; } }
      caps = { overlay: !!(c.overlay && drv.intent), captureSafe: !!c.captureSafe, hooks: !!(c.hooks && drv.watch && drv.onUser) };
      caps.on = caps.overlay || caps.hooks;
      if (drv.onUser) { try { drv.onUser((e) => user(e)); } catch (e) {} }
      log(`手：意图层 ${caps.overlay ? "有" + (caps.captureSafe ? "（截屏看不见它）" : "（截屏时先收起）") : "没有"}，分辨老师的手 ${caps.hooks ? "有" : "没有"}`);
      return caps;
    })();
    return capsP;
  }
  const show = (ev) => { if (caps && caps.overlay) { try { drv.intent(ev); } catch (e) {} } };
  async function watch(on) {
    if (!caps || !caps.hooks || on === watching) return;
    watching = on;
    try { await drv.watch(on); } catch (e) { log("手：钩子没开起来：" + e.message); }
  }

  // ---------- 意图 → 意图层上画什么 ----------
  function describe(it) { return WATCH.describeIntent(it); }
  function view(it) {
    const base = { op: "show", kind: it.kind, label: it.label ? clip(it.label, 24) : "", risky: !!it.risky, unsure: !!it.unsure, step: it.step || null };
    if (it.kind === "click") return { ...base, x: it.x, y: it.y, box: it.box || null, from: cursor(), double: !!it.double, button: it.button || "left", text: (it.double ? "双击" : it.button === "right" ? "右键点" : "点击") + (it.label ? "「" + clip(it.label, 20) + "」" : "") };
    if (it.kind === "keys") { const k = keycaps(it.combo); return { ...base, keys: k, mean: it.mean || MEAN[normCombo(it.combo)] || "", box: it.box || null, text: (it.label || "按 " + k.join(" + ")) }; }
    if (it.kind === "type") return { ...base, typed: clip(it.text, 80), box: it.box || null, text: "将输入：" + clip(it.text, 30) };
    if (it.kind === "scroll") return { ...base, x: it.x, y: it.y, dir: it.dir || "down", text: it.dir === "up" ? "往上滚" : "往下滚" };
    if (it.kind === "drag") return { ...base, x: it.x, y: it.y, from: cursor(), text: it.label || "按住拖动" };   // 拖窗口：在按住的地方画圈
    return { ...base, text: it.label || "" };
  }
  // 预览多久：找得准的短、看图才认出来的长；同一个键连按只预览第一下；快速模式最短
  function leadOf(it) {
    const base = L[it.kind] == null ? 150 : L[it.kind];
    if (fast) return Math.min(80, base);
    if (it.repeat) return Math.min(60, base);
    if (it.known && !it.risky && !it.unsure) return Math.min(120, base);   // 点过好几次都管用的：预览短一点
    return base + (it.unsure ? L.unsure : 0);
  }
  // 光标滑过去：缓入缓出的一段，分成两批发（中间看一眼老师有没有接手）
  function glide(from, to, ms) {
    const dx = to.x - from.x, dy = to.y - from.y;
    if (!(Math.hypot(dx, dy) >= 0.004) || ms < 30) return [];
    const n = Math.max(4, Math.min(14, Math.round(ms / 16))), ev = [];
    for (let i = 1; i <= n; i++) {
      const t = i / n, e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      ev.push({ t: "moveq", x: from.x + dx * e, y: from.y + dy * e });   // 途中的移动不核对（核对、补位会让光标来回跳）
      if (i < n) ev.push({ t: "sleep", ms: Math.round(ms / n) });
    }
    return ev;
  }
  // 去掉动作开头那段移动（保留到达后停一下再按的那一小段）
  function arrived(ev) {
    const i = ev.findIndex((e) => e.t !== "move" && e.t !== "moveq" && e.t !== "sleep");
    if (i <= 0) return ev;
    const pre = ev.slice(0, i), rest = ev.slice(i), lastMove = [...pre].reverse().find((e) => e.t === "move" || e.t === "moveq");
    const pause = pre[pre.length - 1] && pre[pre.length - 1].t === "sleep" ? [pre[pre.length - 1]] : [];
    return [...(lastMove ? [{ t: "move", x: lastMove.x, y: lastMove.y }] : []), ...pause, ...rest];
  }
  const stopErr = (code = "INTERRUPTED") => Object.assign(new Error(code === "CANCELLED" ? "老师动了鼠标键盘，这一步取消了" : "老师接手了，我先停下"), { code });
  async function waitWatching(ms) { const end = now() + ms; while (now() < end) { if (intr) return; await sleep(Math.min(30, Math.max(1, end - now()))); } }

  // ---------- 动手：先亮意图，再做 ----------
  //   it：{ kind:"click"|"keys"|"type"|"scroll", x, y, box, label, query, el, double, button, combo, text, dir, risky, confirmed, unsure, repeat, cdText }
  //   ev：真正的鼠标键盘动作；inject：发给驱动（core/pc.js 的 inject：查前台窗口、看回报）
  async function act(it, ev, inject) {
    await getCaps();
    if (!caps.on) return inject(ev);
    if (intr) throw stopErr();
    it = { ...it, risky: !!(it.risky || (it.label && RISKY.test(it.label))) };
    cur = it; last = it;
    const t0 = now(), lead = leadOf(it);
    show(view(it));
    try {
      if (it.risky && !it.confirmed) {
        const go = await countdown(it.cdText || (describe(it) || "做这一步"), it.cdMs || L.risky, { observe: !it.quietCancel });
        if (!go) throw stopErr("CANCELLED");
        show(view(it));
      }
      let glided = false;
      if ((it.kind === "click" || it.kind === "scroll") && it.x != null && lead > 0) {
        const g = glide(it.from || cursor(), { x: it.x, y: it.y }, Math.min(L.glide, lead));
        if (g.length) { glided = true; const h = Math.ceil(g.length / 2) | 1; await inject(g.slice(0, h)); if (intr) throw stopErr(); if (g.length > h) await inject(g.slice(h)); }
      }
      // 光标已经滑到了：真正的动作里那段「从原来的位置走过去」就不要了——以前光标到了目标又跳回起点再走一遍，软件看到的鼠标轨迹很怪
      if (glided) ev = arrived(ev);
      const rest = lead - (now() - t0);
      if (rest > 0) await waitWatching(rest);
      if (intr) throw stopErr();
      // 按下去之前最后核对一次位置（it.retarget）：预览那零点几秒里列表还在滚、窗口挪了、东西换了位置——跟着挪过去点；不见了就不点
      if (it.retarget) {
        let rt = null; try { rt = await it.retarget(); } catch (e) { rt = null; }
        if (rt && rt.gone) { show({ op: "clear" }); const e = new Error(rt.why || "要点的东西不见了"); e.code = "GONE"; throw e; }
        if (rt && (rt.dx || rt.dy)) { ev = ev.map((q) => (q.x != null && q.y != null ? { ...q, x: Math.max(0, Math.min(1, q.x + rt.dx)), y: Math.max(0, Math.min(1, q.y + rt.dy)) } : q)); it = { ...it, x: it.x + rt.dx, y: it.y + rt.dy, moved: true }; show(view(it)); }
      }
      if (!caps.captureSafe) { show({ op: "clear" }); await sleep(34); }   // 老 Windows 截屏会把意图层截进去：动手前收起
      else show({ op: "fire", kind: it.kind });
      const r = await inject(ev);
      cur = null;
      return r;
    } catch (e) { cur = null; if (!intr) show({ op: "clear" }); throw e; }
  }

  // ---------- 倒数：动一下鼠标 / 按任意键就取消 ----------
  //   observe：取消以后要不要接着看老师做什么（替老师做事时要；主动帮忙时取消就是取消）
  async function countdown(text, ms, co = {}) {
    await getCaps();
    if (!caps.on) return true;
    const was = watching; await watch(true);
    show({ op: "countdown", ms, text: clip(text, 40) + " · 动一下鼠标或按任意键就取消" });
    let cx0 = null;
    if (!caps.hooks && drv.cursor) { try { cx0 = (await drv.cursor()).cursor; } catch (e) {} }
    const ok = await new Promise((resolve) => {
      cd = { resolve, observe: co.observe !== false };
      cd.t = setTimeout(() => { if (cd) { cd = null; resolve(true); } }, ms);
      // 没有钩子：看光标有没有被挪开
      if (cx0 && drv.cursor) {
        const poll = async () => { while (cd) { await sleep(100); if (!cd) return; try { const c = (await drv.cursor()).cursor; if (c && Math.hypot(c.x - cx0.x, c.y - cx0.y) > 0.02 && cd) { clearTimeout(cd.t); const r = cd.resolve; cd = null; r(false); } } catch (e) {} } };
        poll();
      }
    });
    if (!was && !active) await watch(false);
    show({ op: "countdown-end", ok });
    return ok;
  }

  // ---------- 老师的手（驱动从钩子推过来的，只有真人的输入，没有模拟的） ----------
  //   e：{ k:"m" 移动 | "d" 按下 | "u" 松开 | "w" 滚轮 | "kd" 按键, x, y（0～1）, b, vk, p（打了一个字，不说是什么）, mods }
  function significant(e) {
    if (e.k === "d" || e.k === "kd" || e.k === "w") return true;
    if (e.k === "m") {
      const t = now();
      if (!moveAnchor || t - moveAnchor.t > 500) { moveAnchor = { x: e.x, y: e.y, t }; return false; }
      return Math.hypot(e.x - moveAnchor.x, e.y - moveAnchor.y) > 0.03;   // 半秒内挪了一大截才算（碰了一下桌子不算）
    }
    return false;
  }
  function user(e) {
    if (!e || typeof e !== "object") return;
    lastPhys = now();
    const sig = significant(e);
    if (cd && sig) { clearTimeout(cd.t); const r = cd.resolve, obs = cd.observe; cd = null; r(false); if (!obs) return; }
    if (intr) {
      // 老师点回捞小智自己的窗口（要跟它说话了）：这就是「做完了，还给你」
      if (e.k === "d" && e.self) { intr.handBack = true; return; }
      record(e); return;
    }
    if (!active || !sig) return;   // （老师「我来操作」时 intr 早就有了，上面一行就记了）
    const s = sight();
    let ov0 = null; try { ov0 = s && s.overlay ? s.overlay() : null; } catch (x) {}
    let stuck = null; try { stuck = o.stuck ? o.stuck() : null; } catch (x) {}
    intr = { at: now(), intent: cur || last, plan: plan ? plan.slice(Math.max(0, planAt)) : null, goal: goalWords, events: [], before: texts(), fgBefore: s ? s.world.title() : null, ov0: !!ov0, stuck, lastAct: now() };
    record(e);
    show({ op: "clear" }); show({ op: "toast", text: "你接手了，我先停下，在旁边看着", tone: "info" });
    log("手：老师接手了");
    try { o.onInterrupt && o.onInterrupt(intr); } catch (x) {}
  }
  function record(e) {
    if (e.k !== "d" && e.k !== "kd" && e.k !== "w") return;
    const t = now(), ev = { ...e, t };
    intr.lastAct = t;
    if (e.k === "d") {
      const prev = [...intr.events].reverse().find((x) => x.k === "d");
      if (prev && t - prev.t < 450 && Math.hypot(prev.x - e.x, prev.y - e.y) < 0.006) { prev.double = true; return; }   // 双击
      ev.el = elementAt(e.x, e.y);
      // 看老师做：老师点之前在哪个界面、有没有弹窗挡着（点完稳一点再看一遍，就是下一下的「点之前」）
      const s = sight();
      if (s) { try { ev.scr = s.screen ? s.screen() : null; const ov = s.overlay ? s.overlay() : null; ev.ov = ov ? { from: ov.from || null, say: ov.say || "" } : null; } catch (x) {} }
      freshen();
    }
    // 连着滚的几下并成一下（记位置和一共滚了多少，教结构用：这一块能滚）
    if (e.k === "w" && intr.events.length) { const pw = intr.events[intr.events.length - 1]; if (pw.k === "w" && (pw.x == null || e.x == null || Math.hypot(pw.x - e.x, pw.y - e.y) < 0.03)) { pw.d = (pw.d || -120) + (e.d || -120); pw.n = (pw.n || 1) + 1; return; } }
    intr.events.push(ev);
    if (intr.events.length > 200) intr.events.shift();
  }
  // 老师点的是什么：慧眼世界模型里包住这个点的最小的东西（老师点之前的画面）
  function elementAt(x, y) {
    const s = sight(); const F = s && s.frame && s.frame(); if (!F) return null;
    const px = x * F.w, py = y * F.h;
    let best = null, ba = Infinity;
    for (const e of s.world.list()) {
      const b = e.box;
      if (px < b.x - 2 || px > b.x + b.w + 2 || py < b.y - 2 || py > b.y + b.h + 2) continue;
      const a = b.w * b.h * (e.label ? 1 : 4);
      if (a < ba) { ba = a; best = e; }
    }
    return best ? { id: best.id, label: best.label || "", kind: best.kind, box: { x: best.box.x / F.w, y: best.box.y / F.h, w: best.box.w / F.w, h: best.box.h / F.h }, tone: best.tone || "", ...(best.closeGuess ? { closeGuess: true } : {}) } : null;
  }
  function texts() { const s = sight(); try { return s ? s.world.list().map((e) => e.label).filter(Boolean) : []; } catch (e) { return []; } }
  // 老师点了以后，画面稳一点再看一遍（下一次点的时候，世界模型是点之前的样子）
  function freshen() { clearTimeout(perT); perT = setTimeout(() => { const s = sight(); if (s) s.perceive().catch(() => {}); }, 350); if (perT.unref) perT.unref(); }

  // ---------- 老师停手以后：说出为什么被打断、接下来怎么办 ----------
  async function observe() {
    if (!intr) return null;
    const t0 = now();
    // 什么时候算老师做完了：点回捞小智的窗口；或者要找的东西出来了、停了 1.2 秒；或者不再点 / 按键 / 滚 2.2 秒（光挪鼠标不算）；
    //   或者一下都没点、连鼠标都不动 2.5 秒。以前只看「鼠标停没停」：老师挪回来打字时一直在动，就一直当他还在忙，看懂的要到下一句才说
    const s0 = sight(), goalNow = () => { try { if (!s0 || !intr.goal || !intr.goal.length) return false; const g = intr.goal.map((w) => String(w)); return texts().some((t) => g.some((w) => w && (t === w || t.includes(w)))); } catch (x) { return false; } };
    let lastGoalCheck = 0, goalSeen = false;
    while (now() - t0 < L.maxObserve) {
      if (intr.handBack) break;
      const acted = intr.events.length > 0, sinceAct = now() - intr.lastAct;
      if (acted && sinceAct >= L.actIdle) break;
      if (acted && sinceAct >= L.goalIdle && now() - lastGoalCheck > 400) { lastGoalCheck = now(); if (s0) { try { await s0.perceive({ quick: true }); } catch (x) {} } goalSeen = goalNow(); if (goalSeen) break; }
      if (!acted && now() - lastPhys >= L.idle) break;
      await sleep(80);
    }
    const still = !intr.handBack && !goalSeen && (intr.events.length ? now() - intr.lastAct < L.actIdle : now() - lastPhys < L.idle);
    clearTimeout(perT);
    const s = sight();
    let after = [], fgAfter = null;
    if (s) { try { await s.perceive(); after = texts(); fgAfter = s.world.title(); } catch (e) {} }
    const rep = WATCH.analyze({ intent: intr.intent, events: intr.events, before: intr.before, after, fgBefore: intr.fgBefore, fgAfter });
    if (still) { rep.next = "wait"; rep.understood = "你还在忙，我先不动。" + rep.understood.replace(/。?$/, "。") + "忙完了跟我说一声「接着做」"; }
    // 看老师做：老师点的每一下，点之前在哪个界面、点完到了哪个界面、是不是弹了框 / 关了框（交给经验库记，见 pc.js）
    if (s && !still) { try { rep.demo = demoSteps(intr.events, s); } catch (x) {} }
    if (!still) { try { const f = feelOf(intr.events); if (f) rep.feel = f; } catch (x) {} }
    if (s && intr.ov0) { try { rep.closedOverlay = !(s.overlay && s.overlay()); } catch (x) {} }
    // 在帮我，还是暂时干别的（只从帮我的里面学；干别的不记、等老师忙完）
    try {
      rep.purpose = WATCH.purposeOf({ intent: intr.intent, events: intr.events, plan: intr.plan || [], goal: intr.goal || [], stuck: intr.stuck, handBack: !!intr.handBack, before: intr.before, after, fgBefore: intr.fgBefore, fgAfter, ms: now() - intr.at, teach: !!intr.teach, closedOverlay: !!rep.closedOverlay }, rep);
      if (rep.purpose.kind === "side" && !still) { rep.next = "wait"; rep.understood = `看起来你在忙自己的事（${rep.purpose.why}），不是在教我——这些我不记。忙完了跟我说一声「接着做」`; }
      else if (rep.purpose.kind === "unclear" && !still && rep.demo && rep.next !== "abort") rep.understood = rep.understood.replace(/。?$/, "。") + `（刚才你是在教我，还是忙自己的事？是教我的话说一声，我就记下来）`;
    } catch (x) {}
    if (rep.purpose && rep.purpose.kind !== "help" && rep.correction) { rep.correctionHeld = rep.correction; delete rep.correction; rep.understood = rep.understood.replace(/我记住了：[^。]*。/, ""); }
    if (rep.correction && !still) {
      // 记下老师点的那个东西在窗口里的位置：同一个名字屏幕上有两处（会话列表里的「张三」、聊天标题的「张三」）时按位置挑
      let rel = null; const F = s && s.frame && s.frame(), wr = s && s.world.win(), b = rep.correction.box;
      if (F && wr && b) rel = { x: Math.round(((b.x + b.w / 2) * F.w - wr.x) / wr.w * 1000) / 1000, y: Math.round(((b.y + b.h / 2) * F.h - wr.y) / wr.h * 1000) / 1000 };
      learn(rep.correction.want, rep.correction.got, s && s.app ? s.app() : "", { kind: rep.correction.kind, rel });
    }
    rep.ms = now() - intr.at;
    intr = null;
    show({ op: "toast", text: "我明白了：" + clip(rep.understood, 60), tone: "ok" });
    try { o.onUnderstood && o.onUnderstood(rep); } catch (x) {}   // 马上告诉「它眼里的样子」小窗、聊天里（不等下一句话）
    return rep;
  }

  // 老师滚了哪儿、点了哪儿以后打了字（只记位置和按了几下，不记打了什么）→ pc.js 记成结构：这块能滚、这块能打字
  function feelOf(events) {
    const wheels = [], typed = [];
    let last = null, n = 0;
    for (const e of events || []) {
      if (e.k === "w" && e.x != null) wheels.push({ x: e.x, y: e.y, d: e.d || -120, n: e.n || 1 });
      else if (e.k === "d") { if (last && n >= 2) typed.push({ x: last.x, y: last.y, n }); last = e; n = 0; }
      else if (e.k === "kd" && e.p) n++;
    }
    if (last && n >= 2) typed.push({ x: last.x, y: last.y, n });
    return wheels.length || typed.length ? { wheels: wheels.slice(0, 10), typed: typed.slice(0, 6) } : null;
  }
  function demoSteps(events, s) {
    const clicks = (events || []).filter((e) => e.k === "d" && e.el);
    if (!clicks.length) return null;
    const endScr = s.screen ? s.screen() : null, endOvO = s.overlay ? s.overlay() : null, endOv = endOvO ? { from: endOvO.from || null, say: endOvO.say || "" } : null;
    return clicks.slice(0, 12).map((c, i) => {
      const nx = clicks[i + 1], to = nx ? nx.scr || null : endScr, ovA = nx ? nx.ov || null : endOv;
      let res = null;
      if (!c.ov && ovA) res = "overlay";
      else if (c.ov && !ovA) res = to && c.ov.from && to === c.ov.from ? "closed" : "page";
      else if (to && c.scr && to !== c.scr) res = "page";
      return { el: c.el, act: c.double ? "double" : "click", from: c.scr || null, to, res, say: res === "overlay" && ovA ? ovA.say : "" };
    });
  }

  // ---------- 纠正记忆（存在本机：慧眼记忆/纠正.json） ----------
  function loadMem() {
    if (mem) return mem;
    mem = { list: [] };
    try { const f = memFile(); if (f && fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, "utf8")); if (Array.isArray(j.list)) mem.list = j.list; } } catch (e) {}
    return mem;
  }
  function saveMem() { try { const f = memFile(); if (!f) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(mem, null, 1)); } catch (e) {} }
  function learn(want, got, app, extra = {}) {
    const M = loadMem(), w = TXT.norm(want);
    if (!w || !TXT.norm(got) || w === TXT.norm(got)) return null;
    let e = M.list.find((x) => x.want === w && (x.app || "") === (app || ""));
    if (e) { e.got = got; e.n++; e.at = now(); } else { e = { want: w, wantRaw: String(want).slice(0, 40), got: String(got).slice(0, 40), app: app || "", n: 1, at: now() }; M.list.push(e); }
    if (extra.kind) e.kind = extra.kind;
    if (extra.rel) e.rel = extra.rel;
    if (M.list.length > 300) M.list.splice(0, M.list.length - 300);
    saveMem();
    return e;
  }
  function correction(what, app) { const w = TXT.norm(what); if (!w) return null; return loadMem().list.find((x) => x.want === w && (!x.app || !app || x.app === app)) || null; }
  function forget(what, app) { const w = TXT.norm(what), M = loadMem(); const n = M.list.length; M.list = M.list.filter((x) => !(x.want === w && (!app || x.app === app))); if (M.list.length !== n) saveMem(); }

  // ---------- 开始 / 结束替老师做事；计划一览 ----------
  async function start() { await getCaps(); if (!caps.on) return; active = true; await watch(true); }
  // 老师在操控台上点「我来操作」：开始看老师做（只在这时候听鼠标键盘，老师点「还给捞小智」就停）
  //   teach(true, 我正要做的) → 开始记；teach(false) → 不用再等老师停手（老师已经点了还回来），整理成和「打断」一样的报告（带 demo）
  async function teach(on, intent) {
    await getCaps();
    if (on) {
      if (!caps.hooks) return false;
      const s = sight(); let ov0 = null; try { ov0 = s && s.overlay ? s.overlay() : null; } catch (x) {}
      intr = { at: now(), intent: intent ? { kind: "click", label: String(intent).slice(0, 40) } : null, plan: null, goal: goalWords, events: [], before: texts(), fgBefore: s ? s.world.title() : null, ov0: !!ov0, teach: true };
      await watch(true);
      return true;
    }
    if (!intr || !intr.teach) return null;
    lastPhys = 0;   // 老师已经点了「还给捞小智」：不再等他停手
    const rep = await observe();
    if (!active) await watch(false);
    return rep;
  }
  async function stop() {
    active = false; plan = null; planAt = -1;
    if (cd) { clearTimeout(cd.t); const r = cd.resolve; cd = null; r(false); }
    if (caps && caps.on) { show({ op: "clear", all: true }); if (!intr) await watch(false); }
  }
  let goalWords = [];
  function goal(words) { goalWords = (words || []).filter(Boolean).map((t) => String(t).slice(0, 20)).slice(0, 8); if (intr) intr.goal = goalWords; }
  function showPlan(steps) { plan = (steps || []).slice(0, 30).map((t) => clip(t, 40)); planAt = 0; if (caps && caps.overlay && caps.captureSafe) show({ op: "plan", steps: plan, at: 0 }); }
  function step(i) { planAt = i; if (plan && caps && caps.overlay && caps.captureSafe) show({ op: "plan", steps: plan, at: i }); }
  function say(text, tone) { show({ op: "toast", text: clip(text, 60), tone: tone || "info" }); }
  // 驱动的本事变了（排查时关掉 / 打开意图层、钩子）：重新问一遍，不重复挂老师的手
  async function recheck() {
    await getCaps();
    let c = {}; if (drv.handCaps) { try { c = (await drv.handCaps()) || {}; } catch (e) {} }
    caps.overlay = !!(c.overlay && drv.intent); caps.captureSafe = !!c.captureSafe; caps.hooks = !!(c.hooks && drv.watch && drv.onUser);
    caps.on = caps.overlay || caps.hooks;
    if (!caps.hooks && watching) { try { await drv.watch(false); } catch (e) {} watching = false; }
    log(`手：意图层 ${caps.overlay ? "开" : "关"}，分辨老师的手 ${caps.hooks ? "开" : "关"}`);
    return { ...caps };
  }
  // 快慢：fast 意图只闪一下就做；normal 每步先亮约 0.2 秒（默认）；slow 演示用，每步先亮 0.6 秒以上，看得清清楚楚
  const SPEED = { fast: { click: 80, keys: 60, type: 60, scroll: 60, glide: 80, unsure: 80 }, normal: { click: BASE.click, keys: BASE.keys, type: BASE.type, scroll: BASE.scroll, glide: BASE.glide, unsure: BASE.unsure }, slow: { click: 700, keys: 550, type: 650, scroll: 450, glide: 450, unsure: 300 } };
  function setSpeed(mode) { const v = SPEED[mode]; if (!v) return false; Object.assign(L, v); fast = false; return true; }
  // 不看了（主动帮忙时被老师碰了一下：取消就是取消，不用分析）
  function dismiss() { intr = null; clearTimeout(perT); show({ op: "clear" }); }

  return {
    act, countdown, start, stop, user, observe, dismiss, correction, learn, forget, plan: showPlan, step, say, describe, teach, goal,
    caps: getCaps, recheck, interrupted: () => intr, busy: () => active, setFast: (v) => { fast = !!v; }, setSpeed, lead: L,
    // 老师多久没动鼠标键盘了（几条线同时做时，老师一动所有线先停：core/conductor.js）
    idleMs: () => (lastPhys ? now() - lastPhys : Infinity),
  };
}

module.exports = { create, keycaps, MEAN, RISKY };
