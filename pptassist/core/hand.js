// 捞小智的手：动手之前，先把「要做什么」显示在屏幕上，老师看得见、来得及拦；然后快速、准确地做完。
//   · 意图层（Windows 上是一层透明、点不到的窗口，grid/app/pcwin.js 画）：
//       要点哪里 → 那里画一个圈、标「点击「发送」」，光标沿着虚线滑过去；要按键 → 亮出键帽「Ctrl + S  保存」；
//       要打字 → 「将输入：……」；要发送 / 删除 / 付款这类 → 倒数几秒，老师动一下鼠标或按任意键就取消
//   · 低延迟：预览的时间和光标滑过去的时间是同一段（光标本来就要移过去），每一步只多一两百毫秒；
//       找得很准的步骤预览短，看图模型才认出来的步骤预览长一点（让老师有机会发现认错）
//   · 独占：一段程序真正在做的那几秒（run），老师的鼠标键盘先不往下传（钩子挡住真人的、放过模拟的），底下一直亮着
//       「连按两下 Esc 马上拿回」；按了就是老师主动接手。没在做（模型在想、做完了在等下一句）时，老师动鼠标就是在用自己的电脑，不算接手
//   · 一碰就停（没有独占的电脑）：Windows 底层钩子分得清「老师的手」和「捞小智发的模拟输入」。程序在做时老师一动，手马上停下、在旁边看着；
//       老师停手以后（几秒没动），用 hand-watch.js 比较「我刚才要做什么」和「老师做了什么」，说出为什么被打断、接下来怎么办；
//       纠正过的（我要点「张珊」、老师点了「张三」）记下来，下次说「张珊」先找「张三」
//   · 借鼠标（控制大屏开着，o.borrowable()）：程序在做时老师一动，不算接手、不算教——是老师要借一下鼠标（放首歌、回个微信）：
//       手停在原地（这一下没做完的作废，code PAUSED），什么都不记；老师点「还给它」（giveBack）接着做。借着的时候不独占鼠标键盘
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
  const L = { click: 240, keys: 180, type: 200, scroll: 140, unsure: 180, risky: 2500, send: 3000, idle: 2500, actIdle: 2200, goalIdle: 1200, maxObserve: 45000, ...(o.lead || {}) };
  const BASE = { ...L };   // 「正常速度」就是创建时的设置
  const memFile = typeof o.memFile === "function" ? o.memFile : () => o.memFile || null;
  let caps = null, capsP = null, fast = !!o.fast, watching = false;
  let active = false, cur = null, last = null, intr = null, plan = null, planAt = -1, cd = null, lastPhys = 0, moveAnchor = null, perT = null, mem = null;
  let running = 0, grabs = 0, grabbing = false, grabT = null;   // 在动手（几段叠着算一层层）；其中要独占的有几层；独占开着没有；定时续独占
  let lent = null, lentEsc = 0;   // 老师借走了鼠标（控制大屏开着时老师一动）：{ at }；还回来是 null。借着时没有独占，连按两下 Esc 自己认
  // 接手监听开没开（arm）：一件事刚开始、切窗口那一下（置顶酷狗）到做完第一下之前不认「老师接手 / 借鼠标」——
  //   实测：步数 0、小模型 0.0 秒就判成老师接手。这段时间里只有连按两下 Esc 算数（整个停下）
  let armed = true, armEsc = 0, mutedN = 0;
  // 最近一次「老师接手」是什么触发的（诊断日志里写清楚：鼠标挪了多远 / 按了哪个键 / 点了 / 滚了 / 连按两下 Esc）
  let lastWhy = null;
  const whyOf = (e, dist) => ({ trigger: e.k === "brake" ? "brake" : e.k === "m" ? "mouse_delta" : e.k === "kd" ? "key_code" : e.k === "d" ? "mouse_down" : e.k === "w" ? "wheel" : e.k || "?",
    ...(e.k === "m" && dist != null ? { mouse_delta: Math.round(dist * 1000) / 1000 } : {}), ...(e.k === "kd" ? { key_code: e.vk || 0 } : {}), ...(e.k === "d" ? { button: e.b || 0 } : {}), at: now() });
  const borrowable = () => { try { return !!(o.borrowable && o.borrowable()); } catch (e) { return false; } };

  // ---------- 这台电脑有没有意图层、钩子 ----------
  async function getCaps() {
    if (caps) return caps;
    if (!capsP) capsP = (async () => {
      let c = {};
      if (drv.handCaps) { try { c = (await drv.handCaps()) || {}; } catch (e) { c = {}; } }
      caps = { overlay: !!(c.overlay && drv.intent), captureSafe: !!c.captureSafe, hooks: !!(c.hooks && drv.watch && drv.onUser) };
      caps.hold = !!(c.hold && drv.hold && caps.hooks && o.exclusive !== false);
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

  // ---------- 独占：程序在做的那几秒，鼠标键盘先交给捞小智 ----------
  //   驱动那边到点没续会自己松开（JS 卡住也不会把老师锁在外面）；这里每隔几秒续一次
  const GRAB_MS = 20000;
  async function setGrab(on) {
    if (!caps || !caps.hold) return false;
    try { await drv.hold(on, GRAB_MS); } catch (e) { log("手：独占没开起来：" + e.message); return false; }
    grabbing = on; show({ op: "grab", on });
    clearInterval(grabT); grabT = null;
    if (on) { grabT = setInterval(() => { if (grabbing && grabs) setGrab(true).catch(() => {}); }, GRAB_MS / 3); if (grabT.unref) grabT.unref(); }
    return true;
  }
  //   run(true) / run(false)：开始 / 结束动手（几条线叠着做时一层层算）。这段时间里老师动手才算接手；
  //   grab：这一段要独占（模型的一段程序 pc_do 要；本机内部的老工具不要，老师一碰就停）——最后一层独占的结束才松开
  async function run(on, ro = {}) {
    await getCaps();
    const g = ro.grab !== false;
    // 借鼠标模式（控制大屏开着）：不独占——老师随时能借走，借走了程序停在原地
    if (on) { running++; if (g) grabs++; if (running === 1 && caps.hooks) await watch(true); if (g && grabs === 1 && !intr && !borrowable()) await setGrab(true); return; }
    running = Math.max(0, running - 1); if (g) grabs = Math.max(0, grabs - 1);
    if (!grabs && grabbing) await setGrab(false);
  }

  // ---------- 意图 → 意图层上画什么 ----------
  function describe(it) { return WATCH.describeIntent(it); }
  function view(it) {
    const base = { op: "show", kind: it.kind, label: it.label ? clip(it.label, 24) : "", risky: !!it.risky, unsure: !!it.unsure, step: it.step || null };
    const held = it.mods && it.mods.length ? "按住 " + keycaps(it.mods.join("+")).join(" + ") + " " : "";
    if (it.kind === "click") return { ...base, x: it.x, y: it.y, box: it.box || null, from: cursor(), double: !!it.double, button: it.button || "left", text: held + (it.double ? "双击" : it.button === "right" ? "右键点" : "点击") + (it.label ? "「" + clip(it.label, 20) + "」" : "") };
    if (it.kind === "keys") { const k = keycaps(it.combo); return { ...base, keys: k, mean: it.mean || MEAN[normCombo(it.combo)] || "", box: it.box || null, text: (it.label || "按 " + k.join(" + ")) }; }
    if (it.kind === "type") return { ...base, typed: clip(it.text, 80), box: it.box || null, text: "将输入：" + clip(it.text, 30) };
    if (it.kind === "scroll") return { ...base, x: it.x, y: it.y, dir: it.dir || "down", text: it.dir === "up" ? "往上滚" : "往下滚" };
    if (it.kind === "drag") return { ...base, x: it.x, y: it.y, to: it.to || null, from: cursor(), text: held + (it.label || "按住拖动") };   // 拖：在按住的地方画圈，to 是放下的地方
    return { ...base, text: it.label || "" };
  }
  // 预览多久：找得准的短、看图才认出来的长；同一个键连按只预览第一下；快速模式最短
  function leadOf(it) {
    if (it.lead != null && !it.risky && !it.unsure) return Math.max(0, +it.lead || 0);   // 调用的一方说了预览多久（字典执行器：意图早就亮过了，不另外停）
    const base = L[it.kind] == null ? 150 : L[it.kind];
    if (fast) return Math.min(80, base);
    if (it.repeat) return Math.min(60, base);
    if (it.known && !it.risky && !it.unsure) return Math.min(120, base);   // 点过好几次都管用的：预览短一点
    return base + (it.unsure ? L.unsure : 0);
  }
  // 一个动作拆成两段：走过去（开头那一串 move / sleep）和到了以后做的（停一下、按下、松开……）
  function split(ev) {
    const i = ev.findIndex((e) => e.t !== "move" && e.t !== "moveq" && e.t !== "sleep");
    if (i <= 0) return { go: [], rest: ev };
    let j = i; while (j > 0 && ev[j - 1].t === "sleep") j--;   // 到了以后的那一下停顿归「到了以后」
    return { go: ev.slice(0, j), rest: ev.slice(j) };
  }
  const stopErr = (code = "INTERRUPTED") => Object.assign(new Error(code === "CANCELLED" ? "老师动了鼠标键盘，这一步取消了" : code === "PAUSED" ? "老师借走了鼠标，这一下先不做" : "老师接手了，我先停下"), { code });
  const halt = () => { if (lent) throw stopErr("PAUSED"); if (intr) throw stopErr(); };
  async function waitWatching(ms, each) { const end = now() + ms; while (now() < end) { if (intr || lent) return; if (each) each(); await sleep(Math.min(each ? 16 : 30, Math.max(1, end - now()))); } }

  // ---------- 动手：先亮意图，再做 ----------
  //   it：{ kind:"click"|"keys"|"type"|"scroll", x, y, box, label, query, el, double, button, combo, text, dir, risky, confirmed, unsure, repeat, cdText }
  //   ev：真正的鼠标键盘动作；inject：发给驱动（core/pc.js 的 inject：查前台窗口、看回报）
  async function act(it, ev, inject) {
    await getCaps();
    if (!caps.on) { if (lent) throw stopErr("PAUSED"); if (it.onFire) { try { it.onFire(); } catch (e) {} } return inject(ev); }
    halt();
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
      // 边走边看（it.track）：光标沿着拟人的路线一小段一小段走过去，眼睛同时盯着目标那一小块——不停下来、不另花时间。
      //   目标挪了（列表在滚、窗口被拖）：剩下的路线当场改成从这儿到它现在的位置（it.reroute），按下的位置跟着挪；没了就不按。
      //   以前是「走之前核对一次、按下前再核对一次」：两次都要停下来等；中间挪了也看不见
      let { go, rest } = split(ev);
      //   眼睛跟着视频流（core/sight-stream.js）：看一眼只是比一比手里现成的方块指纹，几乎不花时间；目标那几块变了才真去认。
      //   所以每走一小段都看——最多一帧（16 毫秒）一眼，再快屏幕也不会出新画面
      let pend = null, seen = null, first = true, lookAt = 0;
      const look = (force) => {
        if (!it.track || pend || (!force && now() - lookAt < 16)) return;
        const strict = !first; first = false; lookAt = now();
        pend = Promise.resolve().then(() => it.track(strict)).then((r) => { if (r && (r.gone || r.dx || r.dy)) seen = r; }, () => {}).then(() => { pend = null; });
      };
      const follow = async () => {
        const r = seen; seen = null;
        if (!r) return;
        if (r.gone) { show({ op: "clear" }); const e = new Error(r.why || "要点的东西不见了"); e.code = "GONE"; throw e; }
        const mv = (q) => (q.x != null && q.y != null ? { ...q, x: Math.max(0, Math.min(1, q.x + r.dx)), y: Math.max(0, Math.min(1, q.y + r.dy)) } : q);
        it = { ...it, x: it.x + r.dx, y: it.y + r.dy, box: it.box ? { ...it.box, x: it.box.x + r.dx, y: it.box.y + r.dy } : null, moved: true };
        //   拖：只挪「按下」那一截（按下和越过门槛的那一小步），放下的地方是另一个目标，不跟着挪
        const dn = rest.findIndex((q) => q.t === "down"), nudge = rest.findIndex((q, i) => i > dn && (q.t === "move" || q.t === "moveq"));
        const lim = it.kind === "drag" && dn >= 0 ? (nudge < 0 ? dn : nudge) : rest.length;
        rest = rest.map((q, i) => (i <= lim ? mv(q) : q));
        go = it.reroute ? it.reroute(it.x, it.y) : [{ t: "move", x: it.x, y: it.y }];
        show(view(it));
      };
      look();
      // 走过去：一段一段发（每段 4 个点），段和段之间看一眼目标挪没挪。同一下动作的后面几段告诉驱动「接着上一段」（不用再查前台窗口）
      let sent = 0;
      while (go.length) {
        let k = 0, n = 0; while (k < go.length && n < 4) { if (go[k].t === "move" || go[k].t === "moveq") n++; k++; }
        while (k < go.length && go[k].t === "sleep") k++;
        const part = go.slice(0, k); go = go.slice(k);
        await inject(part, { cont: sent++ > 0 }); halt();
        await follow(); look();
      }
      // 到了：预览还没亮够的那一会儿、按下前停的那一下（软件要先知道鼠标到它上面了），眼睛一直盯着——不另花时间；
      //   按下前最后再看一眼（只是比一比现成的指纹），看见挪了就再走过去。只把开头那一下停顿先发出去：修饰键的按下要和鼠标按下在同一批里
      //   （驱动每一批结束都会松开这一批按下的键，免得 Ctrl 卡住——分开发，Ctrl 就在点之前松开了）
      look(true);
      const left = lead - (now() - t0);
      if (left > 0) await waitWatching(left, look);
      halt();
      const dn = rest.findIndex((q) => q.t !== "sleep");
      if (dn > 0) { await inject(rest.slice(0, dn), { cont: sent++ > 0 }); rest = rest.slice(dn); halt(); }
      if (pend) await pend;
      await follow(); look(true);
      if (pend) await pend;
      await follow();
      if (go.length) { await inject(go, { cont: sent++ > 0 }); go = []; halt(); }
      ev = rest;
      if (!caps.captureSafe) { show({ op: "clear" }); await sleep(34); }   // 老 Windows 截屏会把意图层截进去：动手前收起
      else show({ op: "fire", kind: it.kind });
      if (it.onFire) { try { it.onFire(); } catch (e) {} }   // 真正按下去的那一刻（看画面变没变从这一刻算）
      const r = await inject(ev, { cont: sent > 0 });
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
    const held = grabbing; if (held) await setGrab(false);   // 倒数时把鼠标键盘还给老师：动一下就能拦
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
    if (held && ok && grabs && !intr) await setGrab(true);
    return ok;
  }

  // ---------- 老师的手（驱动从钩子推过来的，只有真人的输入，没有模拟的） ----------
  //   e：{ k:"m" 移动 | "d" 按下 | "u" 松开 | "w" 滚轮 | "kd" 按键, x, y（0～1）, b, vk, p（打了一个字，不说是什么）, mods }
  function significant(e) {
    if (e.k === "brake" || e.k === "d" || e.k === "kd" || e.k === "w") return true;
    if (e.k === "m") {
      const t = now();
      if (!moveAnchor || t - moveAnchor.t > 500) { moveAnchor = { x: e.x, y: e.y, t }; return false; }
      const d = Math.hypot(e.x - moveAnchor.x, e.y - moveAnchor.y); e._d = d;
      return d > 0.03;   // 半秒内挪了一大截才算（碰了一下桌子不算）
    }
    return false;
  }
  function user(e) {
    if (!e || typeof e !== "object") return;
    if (e.k === "grab-end") { grabbing = false; show({ op: "grab", on: false }); log("手：独占到点自己松开了"); return; }
    if (e.k === "brake") { grabbing = false; clearInterval(grabT); grabT = null; show({ op: "grab", on: false }); }
    lastPhys = now();
    // 借着鼠标呢：老师在用自己的电脑（听歌、回微信）——什么都不记，也不算接手；只有连按两下 Esc 是「不用做了」：整个停下
    if (lent) {
      let brake = e.k === "brake";
      if (!brake && e.k === "kd" && e.vk === 27) { const t = now(); if (lentEsc && t - lentEsc < 700) { brake = true; lentEsc = 0; } else lentEsc = t; }
      if (!brake) return;
      lent = null; lastWhy = whyOf({ k: "brake" });
      intr = { at: now(), intent: cur || last, plan: null, goal: goalWords, events: [], before: [], fgBefore: null, ov0: false, stuck: null, lastAct: now(), brake: true, why: lastWhy };
      show({ op: "clear" }); show({ op: "toast", text: "鼠标键盘还给你了，我先停下", tone: "info" });
      log("手：借着鼠标时连按了两下 Esc：整个停下");
      try { o.onLend && o.onLend(false, 0); } catch (x) {}
      try { o.onInterrupt && o.onInterrupt(intr); } catch (x) {}
      return;
    }
    // 刚开始的缓冲期（没 arm）：不认接手、不认借鼠标；连按两下 Esc 照样整个停下
    if (!armed && (running || cur)) {
      let brake = e.k === "brake";
      if (!brake && e.k === "kd" && e.vk === 27) { const t = now(); if (armEsc && t - armEsc < 700) { brake = true; armEsc = 0; } else armEsc = t; }
      if (!brake) {
        const sg = significant(e);
        // 要确认的那一下正在倒数：老师一动照样拦下（安全的事不等缓冲期）
        if (cd && sg) { clearTimeout(cd.t); const r = cd.resolve; cd = null; r(false); return; }
        if (sg) mutedN++;
        return;
      }
      lastWhy = whyOf({ k: "brake" });
      intr = { at: now(), intent: cur || last, plan: null, goal: goalWords, events: [], before: [], fgBefore: null, ov0: false, stuck: null, lastAct: now(), brake: true, why: lastWhy };
      show({ op: "clear" }); show({ op: "toast", text: "鼠标键盘还给你了，我先停下", tone: "info" });
      log("手：刚开始就连按了两下 Esc：整个停下");
      try { o.onInterrupt && o.onInterrupt(intr); } catch (x) {}
      return;
    }
    const sig = significant(e);
    if (cd && sig) { clearTimeout(cd.t); const r = cd.resolve, obs = cd.observe; cd = null; r(false); if (!obs) return; }
    if (intr) {
      // 老师点回捞小智自己的窗口（要跟它说话了）：这就是「做完了，还给你」
      if (e.k === "d" && e.self) { intr.handBack = true; return; }
      record(e); return;
    }
    //   只在程序真正在做的时候算接手（老师「我来操作」时 intr 早就有了，上面一行就记了）：
    //   模型在想、一件事做完了在等下一句时老师动鼠标，是在用自己的电脑——以前这时也记成「接手」，憋到下次做事才冒出来，
    //   一上来就把新的事打断，还说「看起来你在忙自己的事」
    if (!active || !sig || !(running || cur)) return;
    // 控制大屏开着：老师一动 = 借走鼠标（不是接手、不是在教）。手停在原地，等老师点「还给它」
    if (borrowable() && e.k !== "brake") {
      lent = { at: now() };
      if (cd) { clearTimeout(cd.t); const r = cd.resolve; cd = null; r(false); }
      show({ op: "clear" });
      log("手：老师借走了鼠标，我停在这里等着");
      try { o.onLend && o.onLend(true); } catch (x) {}
      return;
    }
    const s = sight();
    let ov0 = null; try { ov0 = s && s.overlay ? s.overlay() : null; } catch (x) {}
    let stuck = null; try { stuck = o.stuck ? o.stuck() : null; } catch (x) {}
    lastWhy = whyOf(e, e._d);
    intr = { at: now(), intent: cur || last, plan: plan ? plan.slice(Math.max(0, planAt)) : null, goal: goalWords, events: [], before: texts(), fgBefore: s ? s.world.title() : null, ov0: !!ov0, stuck, lastAct: now(), brake: e.k === "brake", why: lastWhy };
    log("手：老师接手的触发：" + JSON.stringify(lastWhy));
    record(e);
    show({ op: "clear" }); show({ op: "toast", text: e.k === "brake" ? "鼠标键盘还给你了，我先停下，看你怎么做" : "你接手了，我先停下，在旁边看着", tone: "info" });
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
      rep.purpose = WATCH.purposeOf({ intent: intr.intent, events: intr.events, plan: intr.plan || [], goal: intr.goal || [], stuck: intr.stuck, handBack: !!intr.handBack, before: intr.before, after, fgBefore: intr.fgBefore, fgAfter, ms: now() - intr.at, teach: !!(intr.teach || intr.brake), closedOverlay: !!rep.closedOverlay }, rep);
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
    active = false; plan = null; planAt = -1; running = 0; grabs = 0;
    if (grabbing) await setGrab(false);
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
  const SPEED = { fast: { click: 80, keys: 60, type: 60, scroll: 60, unsure: 80 }, normal: { click: BASE.click, keys: BASE.keys, type: BASE.type, scroll: BASE.scroll, unsure: BASE.unsure }, slow: { click: 700, keys: 550, type: 650, scroll: 450, unsure: 300 } };
  function setSpeed(mode) { const v = SPEED[mode]; if (!v) return false; Object.assign(L, v); fast = false; return true; }
  // 不看了（主动帮忙时被老师碰了一下：取消就是取消，不用分析）
  function dismiss() { intr = null; clearTimeout(perT); show({ op: "clear" }); }
  // 接手监听：off（一件事刚开始、切窗口那一下）/ on（做完第一下、过了缓冲期）
  function arm(on) { armed = !!on; if (on) { armEsc = 0; if (mutedN) log(`手：缓冲期里老师的手动了 ${mutedN} 下，没当成接手`); mutedN = 0; } return armed; }
  // 一件事开始前把手的状态清干净：上一件留下的「老师接手」（没人处理就一直挂着，后面每件事第一下就被打断）、借鼠标、倒数确认
  function fresh(why) {
    const was = { intr: !!intr, lent: !!lent, cd: !!cd };
    if (intr) { log("手：上一件留下的接手标记清掉了（" + (why || "新的一件") + "）"); intr = null; clearTimeout(perT); }
    if (lent) { lent = null; try { o.onLend && o.onLend(false, 0); } catch (x) {} }
    if (cd) { clearTimeout(cd.t); const r = cd.resolve; cd = null; r(false); }
    moveAnchor = null; armEsc = 0; lentEsc = 0;
    return was;
  }
  // 老师借完了（控制大屏上点了「还给它」）：接着做
  function giveBack() { if (!lent) return false; const ms = now() - lent.at; lent = null; lastPhys = 0; log(`手：鼠标还回来了（借了 ${(ms / 1000).toFixed(1)} 秒），接着做`); try { o.onLend && o.onLend(false, ms); } catch (x) {} return true; }
  // 自己借走（控制大屏上点了「我用一下」，还没动鼠标）
  function lend() { if (lent) return false; lent = { at: now() }; show({ op: "clear" }); try { o.onLend && o.onLend(true); } catch (x) {} return true; }

  return {
    act, countdown, start, stop, run, user, observe, dismiss, correction, learn, forget, plan: showPlan, step, say, describe, teach, goal,
    grabbing: () => grabbing, running: () => running, lent: () => lent, giveBack, lend, arm, armed: () => armed, fresh, lastWhy: () => lastWhy, intrWhy: () => (intr ? intr.why || null : null),
    caps: getCaps, recheck, interrupted: () => intr, busy: () => active, setFast: (v) => { fast = !!v; }, setSpeed, lead: L,
    // 老师多久没动鼠标键盘了（几条线同时做时，老师一动所有线先停：core/conductor.js）
    idleMs: () => (lastPhys ? now() - lastPhys : Infinity),
  };
}

module.exports = { create, keycaps, MEAN, RISKY };
