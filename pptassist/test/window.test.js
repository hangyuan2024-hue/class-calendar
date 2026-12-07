// 窗口逻辑、「它眼里的样子」小窗、一串按键、看懂操作逻辑、少等（假桌面，没有看图模型）
//   1. 挪窗口、最大化（双击标题栏）、还原、拉大、贴左半边（Win+←）；快捷键被关掉时拖到屏幕边上；拖得动的地方记住，下次先用
//   2. pc_see 第一行说窗口现在是什么样
//   3. 小窗：看过屏幕就更新（另一个线程算），画出底色、字、图标；要点的地方有红圈，做完收掉；关掉就一次都不送
//   4. 小窗不影响干活：老 Windows 那样截得进去（右下角一直在变）——慧眼不看那一块，那里认不出东西；按 Esc 不会因为它一直变而多等
//   5. 小窗不拖慢：主线程每次只花几毫秒拷像素；一连串看屏幕时，开着和关着事件循环最长卡住差不多
//   6. 看懂操作逻辑：点 ≡ 是弹出一小块（Esc 能关），点侧栏「通讯录」是换页；两处同名（列表里一行、聊天框标题）点列表那行
//   7. 打字、按键的结果带着「做完以后屏幕上变了什么」，模型不用再 pc_see；只挪光标的键不多等
//   8. 打字不乱码：中文输入法、丢字、打乱了怎么补、记住这个软件要粘贴、剪贴板放回去
//   9. 点之前最后核对位置：窗口挪了跟着点，东西没了不点
//  10. 小窗实时、从理解生成：看完马上画、点之前画出猜会出现什么、光标
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PC = require("../core/pc");
const FD = require("../test/fake-desktop");

const ok = (m) => console.log("✓ " + m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
function session(dir, opt = {}, extra = {}) {
  const d = FD.create({ app: "wechat", glyphs: "line", ...opt });
  const pc = PC.create({ driver: d.drv, workdir: dir, rng: () => 0.5, sight: true, debugFind: false, ...extra });
  const T = pc.tools({ look: null });
  return { d, pc, by: (n) => T.find((x) => x.name === n) };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "window-"));

  // ---------- 1. 窗口逻辑 ----------
  {
    const { d, pc, by } = session(dir);
    await by("pc_see").run({});
    const w0 = { ...d.WIN };
    let r = await by("pc_window").run({ do: "move", where: "左上角" }); await d.waitIdle();
    assert.ok(r.ok && /标题栏/.test(r.note), JSON.stringify(r)); assert.ok(d.WIN.x < w0.x - 100 && d.WIN.y < w0.y - 50, "真挪到左上：" + JSON.stringify(d.WIN));
    assert.equal(d.st.wmoves, 1, "一次就拖动了");
    r = await by("pc_window").run({ do: "maximize" }); await d.waitIdle();
    assert.ok(r.ok && d.st.wmax && /最大化/.test(r.note), JSON.stringify(r));
    r = await by("pc_window").run({ do: "maximize" }); assert.ok(r.ok && /已经是最大化/.test(r.note), "已经最大化了就不再动");
    r = await by("pc_window").run({ do: "restore" }); await d.waitIdle();
    assert.ok(r.ok && !d.st.wmax && d.WIN.w === w0.w, JSON.stringify(r));
    r = await by("pc_window").run({ do: "resize", w: 700, h: 800 }); await d.waitIdle();
    assert.ok(r.ok && Math.abs(d.WIN.w / d.W - 0.7) < 0.02 && Math.abs(d.WIN.h / d.H - 0.8) < 0.02, "拖右下角拉到 70% × 80%：" + JSON.stringify(d.WIN));
    r = await by("pc_window").run({ do: "move", where: "右边" }); await d.waitIdle();
    assert.ok(r.ok && /记得的那个地方/.test(r.note) && d.WIN.x + d.WIN.w >= d.W - 2, "拖得动的地方记住了，第二次先用：" + r.note);
    r = await by("pc_window").run({ do: "snap_left" }); await d.waitIdle();
    assert.ok(r.ok && d.WIN.x === 0 && Math.abs(d.WIN.w - d.W / 2) <= 1 && /Win\+←/.test(r.note), JSON.stringify(r));
    // 2. pc_see 说窗口现在是什么样
    const s = await by("pc_see").run({});
    assert.match(String(s.screen).split("\n")[0], /^窗口：微信（贴在屏幕左半边）/);
    pc.stop();
    // 快捷键被关掉：拖到屏幕边上
    const B = session(dir, { app: "kugou", noWinKeys: true });
    await B.by("pc_see").run({});
    r = await B.by("pc_window").run({ do: "snap_right" }); await B.d.waitIdle();
    assert.ok(r.ok && /拖到屏幕右边/.test(r.note) && B.d.WIN.x + B.d.WIN.w >= B.d.W - 1, "Win+→ 不管用就拖到右边：" + JSON.stringify(r));
    const mem = B.pc.sight().exp.winOf("KuGou");
    assert.ok(mem["snap:keys"].fail === 1 && mem["snap:drag"].ok === 1 && mem.grab.ok >= 1, "记下哪种管用：" + JSON.stringify(mem));
    B.pc.stop();
  }
  ok("窗口逻辑：拖标题栏挪、双击标题栏最大化 / 还原、拖右下角改大小、Win+← 贴左半边；快捷键关了就拖到屏幕边上；拖得动的地方记住；pc_see 说窗口现在的样子");

  // ---------- 3. 小窗 ----------
  {
    const { d, pc, by } = session(dir);
    await by("pc_see").run({}); await wait(1200);
    let ms = d.st.minds.filter(Boolean);
    assert.ok(ms.length >= 1, "看过屏幕就画");
    const m = ms[ms.length - 1];
    assert.ok(m.w === 1200 && m.h === 750 && m.bg && m.blocks.length >= 3 && m.texts.length >= 6 && m.glyphs.length >= 8, "画出底色、几大块、字、图标：" + JSON.stringify({ b: m.blocks.length, t: m.texts.length, g: m.glyphs.length }));
    assert.ok(m.texts.some((t) => t.s === "张三") && m.glyphs.some((g) => g.named) && m.glyphs.some((g) => !g.named), "认得的图标、不认得的图标都画");
    assert.ok(m.score > 30 && m.score <= 100 && /看懂：/.test(m.memory), JSON.stringify({ score: m.score, memory: m.memory }));
    const st = pc.mind().stats(); assert.equal(st.inline, 0, "在另一个线程里算"); assert.ok(st.maxCopyMs < 30, "主线程只拷像素：" + st.maxCopyMs + " ms");
    d.st.minds.length = 0;
    await by("pc_find").run({ what: "设置" }); await wait(300);
    const rings = d.st.minds.filter((x) => x && x.doing && x.doing.x != null);
    assert.ok(rings.length >= 1 && rings.some((x) => /设|菜单|更多/.test(x.doing.label)), "要点的地方画红圈：" + JSON.stringify(rings.map((x) => x.doing.label)));
    await wait(1300);
    const lastM = d.st.minds.filter(Boolean).pop(); assert.ok(!lastM.doing, "做完红圈收掉");
    pc.stop();
    const off = session(dir, { mind: false });
    await off.by("pc_see").run({}); await wait(900);
    assert.equal(off.d.st.minds.length, 0, "关掉了：一次都不送"); off.pc.stop();
  }
  ok("「它眼里的样子」：看过屏幕就在另一个线程里算，画出底色、几大块、字、认得 / 不认得的图标；要点的地方红圈，做完收掉；关掉了一次都不送");

  // ---------- 4. 小窗不影响干活（老 Windows：截得进去） ----------
  {
    const { d, pc, by } = session(dir, { mindShown: true });
    await by("pc_see").run({}); await wait(1000); await by("pc_see").run({}); await wait(1000);
    const W0 = pc.sight();
    const MB = { x: d.W - 352, y: d.H - 48 - 276, w: 340, h: 264 };
    const inMB = W0.world.list().filter((e) => { if (!e.box) return false; const cx = e.box.x + e.box.w / 2, cy = e.box.y + e.box.h / 2; return cx > MB.x && cx < MB.x + MB.w && cy > MB.y && cy < MB.y + MB.h; });
    assert.equal(inMB.length, 0, "小窗那一块不看：" + JSON.stringify(inMB.map((e) => e.label || e.kind)));
    assert.ok(d.st.minds.filter(Boolean).length >= 2, "小窗在变");
    const t0 = Date.now(); await by("pc_keys").run({ keys: "esc" }); const tEsc = Date.now() - t0;
    assert.ok(tEsc < 1800, "小窗一直在变，按 Esc 也不会一直等画面稳：" + tEsc + " ms");
    pc.stop();
  }
  ok("小窗不影响干活：老 Windows 上截得进去、一直在变，慧眼不看那一块（认不出东西），按键也不会因为它多等");

  // ---------- 5. 小窗不拖慢 ----------
  {
    const run = async (mindOn) => {
      const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wlat-")), mindOn ? {} : { mind: false });
      let maxGap = 0, last = Date.now(); const tk = setInterval(() => { const n = Date.now(); maxGap = Math.max(maxGap, n - last - 10); last = n; }, 10);
      const t0 = Date.now();
      await by("pc_see").run({});
      for (let i = 0; i < 3; i++) { await by("pc_keys").run({ keys: "esc" }); await by("pc_see").run({}); await wait(400); }
      clearInterval(tk); const ms = Date.now() - t0, st = pc.mind().stats(); pc.stop(); return { maxGap, ms, n: d.st.minds.length, st };
    };
    const a = await run(true), b = await run(false);
    assert.ok(a.n >= 2 && b.n === 0);
    // 主线程上它自己花的：每次最多十几毫秒（拷像素、整理要画的东西、送出去）；最慢的分块在另一个线程
    assert.ok(a.st.maxMainMs <= 25 && a.st.jobs >= 1, "小窗每次在主线程上最多花：" + a.st.maxMainMs + " ms");
    assert.ok(a.ms <= b.ms * 1.2 + 300, `一共：开着 ${a.ms} ms，关着 ${b.ms} ms`);
    ok(`小窗不拖慢：每次在主线程上最多花 ${a.st.maxMainMs} ms（算了 ${a.st.jobs} 次，最慢的在另一个线程）；同样几步 开着 ${a.ms} / 关着 ${b.ms} ms；事件循环最长卡住 ${a.maxGap} / ${b.maxGap} ms`);
  }

  // ---------- 6. 看懂操作逻辑 ----------
  {
    const { d, pc, by } = session(dir);
    await by("pc_see").run({});
    for (let i = 0; i < 2; i++) { await by("pc_find").run({ what: "更多", click: true }); await d.waitIdle(); await by("pc_keys").run({ keys: "esc" }); await d.waitIdle(); }
    // 侧栏「通讯录」：换页
    const at = (name) => { const w = d.where((q) => q.kind === "icon" && q.name === name); return { x: Math.round((w.x / d.W) * 1000), y: Math.round((w.y / d.H) * 1000) }; };
    for (let i = 0; i < 2; i++) { await by("pc_click").run(at("通讯录")); await d.waitIdle(); await by("pc_click").run(at("聊天")); await d.waitIdle(); }
    const L = pc.sight().exp.logic("Weixin").map((x) => x.say);
    assert.ok(L.some((x) => /点「(菜单\/)?更多」弹出一小块/.test(x)), "≡ 是弹出一小块：" + JSON.stringify(L));
    assert.ok(L.some((x) => /点「(我的\/联系人|通讯录)」是换一页/.test(x)), "通讯录是换页：" + JSON.stringify(L));
    // 两处都叫「张三」（列表里一行、聊天框标题）：点列表那行
    const r = await by("pc_find").run({ what: "张三", click: false });
    assert.ok(r.found && /列表里那一行/.test(r.how) && r.y > 200, JSON.stringify(r));
    pc.stop();
  }
  ok("看懂操作逻辑：点 ≡ 是弹出一小块、点「通讯录」是换一页（用点之前、点之后那两眼算，不多看）；两处同名点列表里那一行");

  // ---------- 7. 打字、按键的结果带着屏幕变化 ----------
  {
    const { d, pc, by } = session(dir);
    await by("pc_see").run({});
    await by("pc_find").run({ what: "更多" }); await d.waitIdle();
    const r = await by("pc_keys").run({ keys: "esc" });
    assert.ok(/没了 .*设/.test(r.after), "按 Esc：说菜单里的东西没了：" + r.after);
    const t0 = Date.now(); const r2 = await by("pc_keys").run({ keys: "Left Left Left Left" }); const tNav = Date.now() - t0;
    assert.ok(r2.ok && r2.after && tNav < 1500, "只挪光标的键不多等：" + tNav + " ms");   // 不挪光标的键要多等「画面开始变」的 0.6 秒
    pc.stop();
  }
  ok("打字、按键的结果带着「做完以后屏幕上变了什么」（不用再 pc_see）；只挪光标的键不多等");

  // ---------- 8. 打字不乱码 ----------
  {
    const cases = [["中文输入法开着（打字前关掉）", { ime: true }, "hello 你好 world"], ["输入法关不掉（打乱了：全选、粘贴重打）", { ime: true, imeStuck: true }, "hello 你好"], ["一下子太多会丢字（长的直接粘贴）", { burstDrop: true }, "这是一段比较长的话".repeat(8)]];
    for (const [lab, opt, text] of cases) {
      const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wty-")), opt);
      d.st.clipText = "老师原来复制的";
      await by("pc_see").run({});
      const r = await by("pc_type").run({ text, into: "聊天框" }); await d.waitIdle();
      assert.equal(d.st.inputText, text, lab + "：打成了「" + d.st.inputText + "」" + JSON.stringify(r));
      assert.equal(d.st.clipText, "老师原来复制的", lab + "：剪贴板放回去了");
      if (opt.imeStuck) {
        assert.ok(d.st.pastes === 1, "打乱了才粘贴");
        const mem = pc.sight().exp.typeOf("Weixin"); assert.ok(mem.keys.fail === 1 && mem.paste.ok === 1, "记下这个软件一个字一个字打会乱：" + JSON.stringify(mem));
        // 下次直接粘贴（不先打一遍乱的）
        await by("pc_keys").run({ keys: "ctrl+a" }); await by("pc_keys").run({ keys: "backspace" }); await d.waitIdle();
        const p0 = d.st.pastes, raw0 = d.st.typedRaw.length;
        await by("pc_type").run({ text: "ok 好的", into: "聊天框" }); await d.waitIdle();
        assert.ok(d.st.inputText === "ok 好的" && d.st.pastes === p0 + 1 && d.st.typedRaw.length === raw0, "记得这个软件要粘贴：直接粘贴");
      }
      pc.stop();
    }
    // 原来有字的那一格打乱了：不乱删，照实说
    const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wty-")), { ime: true, imeStuck: true });
    await by("pc_see").run({});
    await by("pc_type").run({ text: "你好", into: "聊天框" }); await d.waitIdle();
    const r = await by("pc_type").run({ text: "abc", into: "聊天框" }); await d.waitIdle();
    assert.ok(r.ok === false && /没敢乱删/.test(r.note) && d.st.inputText.startsWith("你好"), JSON.stringify(r) + " " + d.st.inputText);
    pc.stop();
  }
  ok("打字不乱码：打字前关掉中文输入法（打完恢复）；还是乱了、那一格原来是空的：全选改用粘贴重打，并记住这个软件要粘贴；长的直接粘贴；剪贴板用完放回去；原来有字的不乱删");

  // ---------- 9. 点之前最后核对位置 ----------
  {
    // 按下去前那零点几秒里窗口被挪了（光标已经滑到它上面）：跟着挪过去点
    {
      const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "waim-")));
      await by("pc_see").run({});
      let done = false; const i0 = d.drv.intent; d.drv.intent = (ev) => { if (!done && ev.op === "show" && ev.kind === "click") { done = true; d.moveWin(90, 40); } return i0(ev); };
      const r = await by("pc_find").run({ what: "李四" }); await d.waitIdle();
      assert.ok(d.st.chat === "李四" && /跟着挪过去点/.test(r.note), "预览时窗口被挪了：" + JSON.stringify(r));
      pc.stop();
    }
    // 模型看完屏幕以后（过了一会儿才点）：窗口被挪了 → 照它给的坐标点，也跟着挪过去；要点的被筛掉了 → 不点
    for (const [lab, mess, want] of [["看完以后窗口被挪了", (d) => d.moveWin(-120, 60), "李四"], ["看完以后列表被筛掉了", (d) => { d.st.wsearch = "张"; }, null]]) {
      const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "waim-")));
      const see = await by("pc_see").run({});
      const m = /(\d+) \[字\] 李四(?:（[^）]*）)? @(\d+),(\d+)/.exec(see.screen); assert.ok(m, "pc_see 里有李四");
      mess(d); await d.waitIdle();
      const r = await by("pc_click").run({ x: +m[2], y: +m[3] }); await d.waitIdle();
      if (want) assert.ok(d.st.chat === want && /跟着挪过去点/.test(r.note), lab + "：" + JSON.stringify(r));
      else assert.ok(r.ok === false && /找不到它了/.test(r.note) && d.st.chat === "张三", lab + "：" + JSON.stringify(r));
      pc.stop();
    }
  }
  ok("点之前核对位置：模型看完以后窗口挪了、预览那零点几秒里窗口挪了——都跟着挪过去点对了；要点的被筛掉了——不点，照实说；只是鼠标移上去变亮、冒提示不算挪");

  // ---------- 10. 小窗实时、从理解生成 ----------
  {
    const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wrt-")));
    const sends = []; const m0 = d.drv.mind; d.drv.mind = (m) => { sends.push({ t: Date.now(), m }); return m0(m); };
    const t0 = Date.now(); await by("pc_see").run({}); const t1 = Date.now();
    await wait(300);
    const first = sends.find((x) => x.m && x.t >= t0);
    assert.ok(first && first.t - t1 < 250, "看完一眼 0.25 秒内就画出来：" + (first ? first.t - t1 : "没有") + " ms");
    // 学会 ≡ 后面是什么，再点 ≡：先画出「我猜会出现」
    for (let i = 0; i < 2; i++) { await by("pc_find").run({ what: "更多" }); await d.waitIdle(); await by("pc_keys").run({ keys: "esc" }); await d.waitIdle(); }
    sends.length = 0;
    await by("pc_find").run({ what: "更多" }); await d.waitIdle();
    const ex = sends.find((x) => x.m && x.m.doing && x.m.doing.expect);
    assert.ok(ex && ex.m.doing.expect.some((t) => /设|意见反馈|锁定/.test(t)), "点 ≡ 之前先画出它猜会出现什么：" + JSON.stringify(sends.map((x) => x.m && x.m.doing)));
    assert.ok(sends.some((x) => x.m && x.m.cursor), "画出它的光标");
    const st = pc.mind().stats();
    assert.ok(st.maxFastMs <= 15 && st.fast >= 5, "每次按理解重新生成，主线程上最多：" + st.maxFastMs + " ms（" + st.fast + " 次）");
    pc.stop();
  }
  ok("小窗实时、从理解生成：看完一眼 0.25 秒内画出来；点之前先画出按记忆猜会冒出什么；画出光标；每次生成主线程上最多十几毫秒");

  // ---------- 11. 老师来救场：当成帮忙，马上说看懂了什么 ----------
  {
    const notes = [];
    const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wresc-")), { settingsIn: "info" }, { notify: (m) => notes.push({ t: Date.now(), m }) });
    await by("pc_see").run({});
    const r0 = await by("pc_find").run({ what: "设置", learn: false }); await d.waitIdle();
    assert.ok(!r0.found, "先卡住：找不到设置");
    if (d.st.menu) { await by("pc_keys").run({ keys: "esc" }); await d.waitIdle(); }
    const orig = d.drv.intent; let fired = false, tBack = 0, tLast = 0;
    d.drv.intent = (e) => { orig(e); if (!fired && e.op === "show") { fired = true; setTimeout(async () => {
      const m = d.where((w) => w.name === "聊天信息"); d.user({ k: "d", x: m.x / d.W, y: m.y / d.H }); await wait(400);
      const st = d.where((w) => /设/.test(w.text || "") && w.x > 1200); d.user({ k: "d", x: st.x / d.W, y: st.y / d.H }); tLast = Date.now(); await wait(200);
      // 挪鼠标回到捞小智那边（一直在动），再点一下捞小智的窗口
      for (let i = 0; i < 30; i++) { d.user({ k: "m", x: 0.2 + i * 0.01, y: 0.5 + (i % 3) * 0.02 }); await wait(100); }
      tBack = Date.now(); d.user({ k: "d", x: 0.05, y: 0.5, self: true });
    }, 50); } };
    const r = await by("pc_find").run({ what: "设置", learn: false });
    const tDone = Date.now();
    assert.ok(r.interrupted && r.purpose === "help" && /卡住|没找到/.test(r.purposeWhy) && r.next !== "wait" && !/还在忙/.test(r.understood), "救场当成帮忙：" + JSON.stringify({ p: r.purpose, why: r.purposeWhy, u: r.understood, next: r.next }));
    assert.ok(tLast && tDone - tLast < 3500 && (!tBack || tDone <= tBack + 1500), "老师不再点了（光挪鼠标不算忙）2 秒多就算做完：" + (tDone - tLast) + " ms");
    assert.ok(notes.some((x) => /看你做完了/.test(x.m) && x.t <= tDone + 50), "马上在聊天里说看懂了什么：" + JSON.stringify(notes));
    await wait(150); assert.ok(d.st.minds.some((m) => m && /我明白了/.test(m.say || "")), "小窗里也写出来");
    pc.stop();
  }
  // 老师点完一直不松手地挪鼠标，没等 2.2 秒就点回捞小智：点回来那一下就算做完
  {
    const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wresc2-")), { settingsIn: "info" });
    await by("pc_see").run({});
    const orig = d.drv.intent; let fired = false, tBack = 0;
    d.drv.intent = (e) => { orig(e); if (!fired && e.op === "show") { fired = true; setTimeout(async () => { const m = d.where((w) => w.name === "聊天信息"); d.user({ k: "d", x: m.x / d.W, y: m.y / d.H }); await wait(600); tBack = Date.now(); d.user({ k: "d", x: 0.05, y: 0.5, self: true }); }, 50); } };
    const r = await by("pc_find").run({ what: "设置", learn: false });
    assert.ok(r.interrupted && tBack && Date.now() - tBack < 1200, "点回来就算做完：" + (Date.now() - tBack) + " ms");
    pc.stop();
  }
  ok("老师来救场：我刚卡住、老师点了几下——当成帮忙（不当成他要用电脑）；老师不再点（光挪鼠标不算）2 秒多、或者点回捞小智的窗口就算做完，马上在聊天里和小窗里说看懂了什么");

  // ---------- 12. 同一个软件开着几个窗口、关在托盘里：打开 = 叫出它的窗口，不再开一个（微信再开一个要重新登录） ----------
  {
    const mk = (opt) => session(fs.mkdtempSync(path.join(os.tmpdir(), "wtray-")), { mind: false, ...opt });
    // a) 关到托盘里还在跑：叫出主窗口，不启动
    let { d, pc, by } = mk({ tray: true });
    let r = await by("pc_open").run({ target: "微信" });
    assert.ok(r.ok && r.already && !d.st.relogin && !(d.st.opens || []).length && d.st.shown && d.st.shown[0] === 7 && !d.st.tray && /托盘/.test(r.note), "托盘里的微信：叫出来，不再开一个：" + JSON.stringify({ r, opens: d.st.opens, relogin: d.st.relogin }));
    pc.stop();
    // b) 主窗口 + 单独弹出来的聊天窗口（张三，正在前面）：要「微信」= 主窗口；要张三的聊天窗口按标题切
    ({ d, pc, by } = mk({ popouts: ["张三"] }));
    d.st.activeWin = 20;
    r = await by("pc_open").run({ target: "微信" });
    assert.ok(r.ok && r.already && d.st.activeWin === 7 && !d.st.relogin && /另外 1 个窗口/.test(r.note), "几个微信窗口：要微信就切到主窗口，并说还开着别的：" + JSON.stringify(r));
    r = await by("pc_focus").run({ title: "张三" });
    assert.ok(r.ok && d.st.activeWin === 20, "要张三的聊天窗口：按标题切过去");
    pc.stop();
    // c) 没在跑：才启动
    ({ d, pc, by } = mk({ running: false }));
    r = await by("pc_open").run({ target: "微信" });
    assert.ok(r.ok && !r.already && (d.st.opens || []).length === 1 && d.st.launched && !d.st.relogin, "没在跑才启动：" + JSON.stringify(r));
    pc.stop();
  }
  ok("同一个软件开着几个窗口、关在托盘里：打开 = 叫出它的主窗口（不再开一个，免得重新登录）；要某个聊天窗口按标题切；没在跑才启动");

  // ---------- 13. 找搜索框：点框里能打字的地方，不点框里的放大镜（真微信的搜索框没有边线，认不出框） ----------
  {
    const { d, pc, by } = session(fs.mkdtempSync(path.join(os.tmpdir(), "wsb-")), { mind: false });
    await by("pc_see").run({});
    const c0 = d.st.clicks.length;
    const r = await by("pc_type").run({ text: "张三", into: "搜索框" }); await d.waitIdle();
    assert.ok(d.st.clicks.length - c0 === 1 && !d.st.glassClicks && d.st.wsearch === "张三", "一下点进框里就打：" + JSON.stringify({ clicks: d.st.clicks.length - c0, glass: d.st.glassClicks, typed: d.st.wsearch, note: r.note }));
    pc.stop();
  }
  ok("找搜索框：一下点进框里能打字的地方（提示字「搜索」那儿），不先点放大镜再挪过去");

  console.log("窗口和小窗：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
