// 记忆、规划、软件的逻辑、自己学、看懂老师是在帮忙还是忙自己的、换个比例照样用（core/exp.js 的 reveal / plan / logic，
//   core/pc.js 的 pc_plan / pc_learn / pc_remember 和 pc_find 里按记忆走，core/hand-watch.js 的 purposeOf）
//   · 刚打开的微信（还没选中会话）：要「表情」——屏幕上没有，记忆里也没有 → pc_learn 先学（打开 ≡ ⋯ 这些看看、都没有就点会话列表第一项），
//     学会了；下次（新的一次，同一个经验本）pc_plan 说出「点张三 → 就有表情」，pc_find 照着走、每步核对
//   · 记忆跟着结果变：微信改版，「设置」从 ≡ 挪到了 ⋯ 里 → 按老路走不通，记一笔（「以前还会出设置，最近没有了」），学到新路；再下次直接走新路
//   · 软件的逻辑：点了两个会话都冒出表情 → 「表情 要先点会话列表里的一项才出现」
//   · 自己学的时候只点「打开看看」的东西：锁定、清空聊天记录这些不点，看完关上、回到原样
//   · 老师接手：点 ≡ 再点设置（帮我）→ 记下路线；点开别人的会话打一大段字（忙自己的）→ 什么都不记、等着；拿不准 → 先不记，老师说「是教你的」再记
//   · 换个比例：在 100% 的窗口里学的，到 125%（窗口更宽）、150%（大屏）照样按记忆走
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PC = require("../core/pc");
const EXP = require("../core/exp");
const WATCH = require("../core/hand-watch");
const FD = require("./fake-desktop");

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "plan-"));
const by = (T, n) => T.find((t) => t.name === n);
const ok = (m) => console.log("✓ " + m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let finished = false;
process.on("exit", (c) => { if (!finished && !c) { console.error("记忆和规划：测试没跑完就退出了"); process.exitCode = 1; } });
const session = (dir, opt, extra = {}) => { const d = FD.create(opt), pc = PC.create({ driver: d.drv, workdir: dir, rng: () => 0.5, sight: true, debugFind: false, ...extra }), T = pc.tools({ look: null }); return { d, pc, T }; };
const close = async (pc) => { pc.stop(); await wait(1800); };   // 经验本 1.5 秒后写盘

(async () => {
  const dir = tmpDir();
  // ================= 1. 第一次：刚打开的微信，要「表情」——先学 =================
  {
    const { d, pc, T } = session(dir, { app: "wechat", glyphs: "line", blank: true });
    await by(T, "pc_see").run({});
    const p0 = await by(T, "pc_plan").run({ what: "表情" });
    assert.ok(p0.ok && !p0.plan && /pc_learn/.test(p0.note), "一开始记忆里没有：" + p0.note);
    const L = await by(T, "pc_learn").run({ what: "表情" });
    assert.ok(L.found && /先点列表里的一项（「张三」）以后出现「表情」/.test(L.note) && d.st.chat === "张三", "学会了：要先点一个会话：" + JSON.stringify(L).slice(0, 300));
    assert.ok(!d.st.locked && d.st.chats["张三"].length && !d.st.wsettings && !d.st.menu, "学的时候没锁定、没清空、打开的都关上了");
    const f = await by(T, "pc_find").run({ what: "表情" }); await d.waitIdle();
    assert.ok(f.clicked && d.st.emoji, "学会以后点到了表情");
    await close(pc);
    ok("第一次：记忆里没有「表情」→ pc_learn 先学（打开 ≡ 这些看看、都没有就点会话列表第一项）→ 学会「先点一个会话才有表情」");
  }
  // ================= 2. 下次：按记忆规划、照着走 =================
  {
    const { d, pc, T } = session(dir, { app: "wechat", glyphs: "line", blank: true });
    await by(T, "pc_see").run({});
    const p = await by(T, "pc_plan").run({ what: "表情" });
    assert.ok(p.plan && p.plan[0].click === "张三" && /点「张三」 → 就有「表情」/.test(p.note) && /\d\/\d 次/.test(p.note), "按记忆想出来的路：" + p.note);
    const clicks0 = d.st.clicks.length;
    const f = await by(T, "pc_find").run({ what: "表情", learn: false }); await d.waitIdle();
    assert.ok(f.clicked && d.st.emoji && f.planned && /按记忆走的：点「张三」 → 找到「表情」/.test(f.note), "照着记忆走：" + f.note);
    assert.equal(d.st.clicks.length - clicks0, 2, "直接走：只点了两下（张三、表情），没有到处试");
    // 设置：第一次靠「设置常藏在 ≡ 里」点开找到，也记住了
    await by(T, "pc_keys").run({ keys: "esc" }); await d.waitIdle();
    const s1 = await by(T, "pc_find").run({ what: "设置" }); await d.waitIdle();
    assert.ok(s1.clicked && d.st.wsettings, "找到设置：" + s1.note);
    await close(pc);
    ok("下次：pc_plan 说出「点张三 → 就有表情（几次里几次）」，pc_find 照着走、每步核对，没有到处试");
  }
  // ================= 3. 记忆跟着结果变：改版了，「设置」挪到 ⋯ 里 =================
  {
    let { d, pc, T } = session(dir, { app: "wechat", glyphs: "line", settingsIn: "info" });
    await by(T, "pc_see").run({});
    const p = await by(T, "pc_plan").run({ what: "设置" });
    assert.ok(p.plan && p.plan[0].click === "菜单/更多", "按老记忆想的是 ≡：" + p.note);
    const f = await by(T, "pc_find").run({ what: "设置" }); await d.waitIdle();
    assert.ok(f.clicked && d.st.wsettings && /聊天信息/.test(f.note), "老路走不通，学到了新路（⋯ 聊天信息）：" + f.note);
    const lg = pc.sight().exp.logic(pc.sight().app());
    assert.ok(lg.some((x) => x.by === "菜单/更多" && x.gone && x.gone.some((n) => /设/.test(n))), "记下了：≡ 里以前有设置，最近没有了：" + JSON.stringify(lg.map((x) => x.say)));
    await close(pc);
    ({ d, pc, T } = session(dir, { app: "wechat", glyphs: "line", settingsIn: "info" }));
    await by(T, "pc_see").run({});
    const p2 = await by(T, "pc_plan").run({ what: "设置" });
    assert.ok(p2.plan && p2.plan[0].click === "聊天信息", "再下次想的是新路：" + p2.note);
    const f2 = await by(T, "pc_find").run({ what: "设置", learn: false }); await d.waitIdle();
    assert.ok(f2.clicked && d.st.wsettings && f2.planned, "直接走新路：" + f2.note);
    await close(pc);
    ok("记忆跟着结果变：改版以后老路（≡）走不通 → 记一笔「以前有设置，最近没有了」→ 学到新路（⋯）→ 再下次直接走新路");
  }
  // ================= 4. 软件的逻辑：两个会话都冒出表情 → 要先点会话列表里的一项 =================
  {
    const { d, pc, T } = session(dir, { app: "wechat", glyphs: "line", blank: true });
    await by(T, "pc_see").run({});
    await by(T, "pc_find").run({ what: "李四" }); await d.waitIdle();
    await by(T, "pc_find").run({ what: "张珊" }); await d.waitIdle();
    const lg = pc.sight().exp.logic(pc.sight().app());
    const need = lg.find((x) => x.kind === "needs" && x.shows.includes("表情"));
    assert.ok(need && /要先点.*列表里的字.*里的一项/.test(need.say), "说成人话的逻辑：" + JSON.stringify(lg.map((x) => x.say)));
    await close(pc);
    const s2 = session(dir, { app: "wechat", glyphs: "line", blank: true });
    await by(s2.T, "pc_see").run({});
    const p = await by(s2.T, "pc_plan").run({ what: "表情" });
    assert.ok(p.logic && p.logic.length && /要先点/.test(p.note), "下次刚打开时 pc_plan 也说：" + p.note);
    await close(s2.pc);
    ok("软件的逻辑：点了好几个会话都冒出表情 →「表情…要先点会话列表里的一项才出现」（不是某一个特定的会话）");
  }
  // ================= 5. 自己学的时候：只点打开看看的、看完关上 =================
  {
    const { d, pc, T } = session(tmpDir(), { app: "wechat", glyphs: "line" });
    await by(T, "pc_see").run({});
    const L = await by(T, "pc_learn").run({ max: 8 });
    assert.ok(L.ok && L.learned.length >= 3, "一页能打开的都看了：" + JSON.stringify(L.learned.map((x) => x.opened)));
    assert.ok(!d.st.locked && d.st.chats["张三"].length && !d.st.wsettings && !d.st.menu && !d.st.winfo && !d.st.emoji, "没点锁定、没清空聊天、打开的都关上了：" + JSON.stringify({ locked: d.st.locked, menu: d.st.menu, winfo: d.st.winfo, emoji: d.st.emoji }));
    assert.ok(!d.st.chats["张三"].some((m) => m.me), "没发东西");
    const lg = pc.sight().exp.logic(pc.sight().app());
    assert.ok(lg.some((x) => /菜单/.test(x.by) && x.shows.includes("意见反馈")), "看到的记下了：" + JSON.stringify(lg.map((x) => x.say)));
    pc.stop();
    ok(`自己学：把一页能打开的（${L.learned.map((x) => x.opened).join("、")}）打开看看、记下、关上；锁定、清空聊天记录这类不点，没发东西`);
  }
  // ================= 6. 老师接手：帮我，还是忙自己的 =================
  {
    // 帮我：我要点 ≡ 找设置，老师自己点了 ≡、再点设置
    {
      const { d, pc, T } = session(tmpDir(), { app: "wechat", glyphs: "line" }, { handLead: { idle: 400, click: 260 } });
      await by(T, "pc_see").run({});
      const orig = d.drv.intent; let fired = false;
      d.drv.intent = (e) => { orig(e); if (!fired && e.op === "show") { fired = true; setTimeout(async () => { const m = d.where((w) => w.name === "更多"); d.user({ k: "d", x: m.x / d.W, y: m.y / d.H }); await wait(250); const s = d.where((w) => w.text === "设置"); d.user({ k: "d", x: s.x / d.W, y: s.y / d.H }); }, 60); } };
      const r = await by(T, "pc_find").run({ what: "设置" });
      assert.ok(r.interrupted && r.purpose === "help" && /要找的东西出来了/.test(r.purposeWhy) && r.watched && d.st.wsettings, "帮我：记下路线：" + JSON.stringify({ purpose: r.purpose, why: r.purposeWhy, watched: r.watched }));
      pc.stop();
    }
    // 忙自己的：我要点张珊，老师点开李四、打了一大段字、发了
    {
      const work = tmpDir(), { d, pc, T } = session(work, { app: "wechat" }, { handLead: { idle: 400, click: 260 } });
      const ls = d.where((w) => w.text === "李四" && w.x < 700), box = d.where((w) => w.ibeam);
      const orig = d.drv.intent; let fired = false;
      d.drv.intent = (e) => { orig(e); if (!fired && e.op === "show" && /张珊/.test(e.text || "")) { fired = true; setTimeout(async () => { d.user({ k: "d", x: ls.x / d.W, y: ls.y / d.H }); await wait(150); d.user({ k: "d", x: box.x / d.W, y: box.y / d.H }); await wait(80); d.typeUser("晚上一起吃饭吗我订好位置了七点见"); d.user({ k: "kd", vk: 13 }); }, 60); } };
      const r = await by(T, "pc_find").run({ what: "张珊" });
      assert.ok(r.interrupted && r.purpose === "side" && /不是在教我/.test(r.understood) && !r.learned && !r.watched, "忙自己的：不记、等着：" + JSON.stringify({ purpose: r.purpose, why: r.purposeWhy, understood: r.understood }));
      assert.ok(!fs.existsSync(path.join(work, "慧眼记忆", "纠正.json")), "没记成「张珊要找李四」");
      pc.stop();
    }
    // 规则本身：切到别的软件去了 = 忙自己的；拿不准时不记、老师说了再记
    const side = WATCH.purposeOf({ intent: { kind: "click", label: "播放" }, events: [{ k: "d", t: 0, el: { label: "收件箱" } }, { k: "d", t: 9000, el: { label: "写邮件" } }], before: [], after: [], fgBefore: "酷狗音乐", fgAfter: "Outlook", ms: 30000 }, { kind: "detour" });
    assert.equal(side.kind, "side", JSON.stringify(side));
    const help = WATCH.purposeOf({ intent: { kind: "click", label: "设置" }, plan: ["点「菜单/更多」", "点「设置」"], events: [{ k: "d", t: 0, el: { label: "菜单/更多" } }], before: ["张三"], after: ["张三", "设置"], ms: 3000 }, { kind: "unknown" });
    assert.equal(help.kind, "help", JSON.stringify(help));
    ok("老师接手：点 ≡ 再点设置（和我要找的有关、很快）= 帮我 → 记下路线；点开别人的会话打一大段字 = 忙自己的 → 不记、等着；切到别的软件 = 忙自己的");
  }
  // ================= 7. 换个比例：100% 学的，125%（宽窗口）、150%（大屏）照样按记忆走 =================
  {
    const d0 = tmpDir();
    let { d, pc, T } = session(d0, { app: "wechat", glyphs: "line", blank: true });
    await by(T, "pc_see").run({});
    await by(T, "pc_learn").run({ what: "表情" });
    await close(pc);
    for (const [nm, opt] of [["125% 宽窗口", { scale: 1.25, winSize: { w: 1900, h: 1000 } }], ["150% 大屏", { scale: 1.5, screen: { w: 2880, h: 1800 }, winSize: { w: 2100, h: 1300 } }]]) {
      ({ d, pc, T } = session(d0, { app: "wechat", glyphs: "line", blank: true, ...opt }));
      const see = await by(T, "pc_see").run({});
      assert.ok(/菜单\/更多/.test(see.screen) && /张三/.test(see.screen), nm + "：看得懂这一屏：\n" + see.screen.split("\n").slice(0, 4).join("\n"));
      const p = await by(T, "pc_plan").run({ what: "表情" });
      assert.ok(p.plan && p.plan[0].click === "张三", nm + "：按记忆想得出路：" + p.note);
      const f = await by(T, "pc_find").run({ what: "表情", learn: false }); await d.waitIdle();
      assert.ok(f.clicked && d.st.emoji && f.planned, nm + "：照着走到了：" + f.note);
      await close(pc);
    }
    ok("换个比例：100% 窗口里学会的，到 125%（窗口更宽）、150%（大屏、窗口也变了形）照样看得懂、按记忆走到");
  }
  // ================= 8. 经验本里的东西：分享不带记下的名字以外的东西 =================
  {
    const X = EXP.create({ dir: tmpDir() }), win = { x: 0, y: 0, w: 1000, h: 600 };
    const el = { label: "≡", kind: "icon", box: { x: 20, y: 560, w: 20, h: 20 } };
    X.observe({ app: "T", win, els: [el, { label: "张三", kind: "text", box: { x: 80, y: 80, w: 40, h: 16 } }] });
    X.reveal({ app: "T", win, el, appeared: ["设置", "张三的聊天记录很长很长", "ico:0011223344556677" + "11"] });
    const E = Object.values(X.book("T").els).find((e) => e.rv);
    assert.ok(E.rv["设置"] && !Object.keys(E.rv).some((k) => /聊天记录很长/.test(k)), "长句子（内容）不记，只记短的界面名字：" + JSON.stringify(E.rv));
    const pl = X.plan({ app: "T", what: "设置", visible: ["≡"] });
    assert.ok(pl && pl.steps.length === 1 && pl.steps[0].name === "≡", "一步的路：" + JSON.stringify(pl));
    X.revealFail({ app: "T", win, el, want: "设置" }); X.revealFail({ app: "T", win, el, want: "设置" });
    const pl2 = X.plan({ app: "T", what: "设置", visible: ["≡"] });
    assert.ok(!pl2 || pl2.p < pl.p, "按记忆点了没出来两次：这条路不那么信了：" + JSON.stringify({ before: pl.p, after: pl2 && pl2.p }));
    ok("经验本：只记短的界面名字（长句子是内容，不记）；按记忆点了没出来，这条路的把握往下掉");
  }

  finished = true;
  console.log("记忆和规划：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
