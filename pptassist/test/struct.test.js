// 结构（core/sight-struct.js 看 + core/pc.js 摸 + core/exp.js 记）：哪块能滚、哪块能打字
//   · 看：微信的会话列表能滚（排到了底边、往下还有）、挨着「发送」的一片空白能打字、搜索框；绿气泡不是输入框
//   · 摸（算）：滚一格前后算出挪了多少、是哪一块；到底了不动；别的块不动；点进去光标在闪；鼠标形状
//   · 记：摸过的记进经验本，下次带上「滚过、一格多少」；分享只带位置和次数、没有字；老师说不对就忘掉
//   · 用：「到微信找到文件传输助手发消息」——不在屏幕上就翻着找，往「聊天框」打字、核对字进去了、回车发出去
//   · pc_explore：摸一摸这一页（滚一格再滚回去、点进空白看光标）；看老师做：老师滚了哪块、在哪块打了字
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const ST = require("../core/sight-struct");
const SIGHT = require("../core/sight");
const PC = require("../core/pc");
const EXP = require("../core/exp");
const FD = require("./fake-desktop");

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "struct-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const by = (T, n) => T.find((t) => t.name === n);
async function until(f, ms = 3000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await f()) return true; await sleep(30); } return false; }
const ok = (m) => console.log("✓ " + m);
let finished = false;
process.on("exit", (c) => { if (!finished && !c) { console.error("结构：测试没跑完就退出了"); process.exitCode = 1; } });
const NAMES = ["张三", "李四", "王五", "赵六", "孙七", "周八", "吴九", "郑十", "冯一", "陈二", "褚三", "卫四", "蒋五", "沈六", "韩七", "杨八", "朱九", "秦十", "许一", "何二", "文件传输助手", "吕三", "施四"];
const at = (r) => ({ x: (r.rect.x + r.rect.w / 2) / (FD.W - 1), y: (r.rect.y + r.rect.h / 2) / (FD.H - 1) });

(async () => {
  // ================= 1. 看 =================
  {
    const d = FD.create({ app: "wechat", chats: NAMES });
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    await s.perceive();
    const win = s.world.win(), R = s.struct();
    const S = R.filter((r) => r.role === "scroll" && r.id), T = R.filter((r) => r.role === "type" && r.id);
    assert.ok(S.length === 1 && Math.abs(S[0].rect.x - (d.WIN.x + 56)) <= 4 && Math.abs(S[0].rect.w - 294) <= 6 && S[0].list === "list" && S[0].more === "down", "会话列表能滚：" + JSON.stringify(S));
    const comp = T.find((t) => !t.field), sea = T.find((t) => t.field);
    assert.ok(comp && /发送/.test(comp.submit) && comp.rect.y > d.WIN.y + 560 && comp.rect.y + comp.rect.h < d.WIN.y + 720 && comp.rect.x >= d.WIN.x + 350, "输入区：" + JSON.stringify(comp));
    assert.ok(sea && /搜索/.test(sea.name), "搜索框：" + JSON.stringify(T));
    const txt = ST.describe(R, win);
    assert.ok(/S1 可能能滚：左边一栏（列表），往下还有/.test(txt) && /T\d 可能能打字：一片空白（挨着「发送/.test(txt) && /T\d 能打字：输入框「搜索」/.test(txt), txt);
    const see = await s.see();
    assert.ok(see.text.includes("结构（编号可以给") && see.struct && see.struct.length >= 3, "看屏幕的结果里带着结构");
    // 发了一条消息（绿气泡，里面有字、长得像个框）：不是输入框
    d.st.chats[d.st.chat].push({ me: true, text: "下午三点开会" }); await d.waitIdle(); await s.perceive();
    assert.ok(!s.struct().some((r) => r.role === "type" && r.field && /三点/.test(r.name || "")), "绿气泡不当输入框：" + ST.describe(s.struct(), win));
    // 会话少（排不满）：列表不算能滚
    const d2 = FD.create({ app: "wechat" }); const s2 = SIGHT.create({ driver: d2.drv, dir: tmpDir() }); await s2.perceive();
    assert.ok(!s2.struct().some((r) => r.role === "scroll" && r.id), "四个会话排不满，不报能滚：" + ST.describe(s2.struct(), s2.world.win()));
    ok("看：会话列表能滚（排到底边、往下还有）、挨着「发送」的一片空白能打字、搜索框；绿气泡不当输入框；会话少排不满不报能滚");
  }

  // ================= 2. 摸（算） =================
  {
    const d = FD.create({ app: "wechat", chats: NAMES });
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    await s.perceive();
    const L = s.struct().find((r) => r.role === "scroll" && r.id), T1 = s.struct().find((r) => r.role === "type" && !r.field);
    await d.drv.input([{ t: "move", ...at(L) }]); await d.waitIdle(); const A = d.render();
    await d.drv.input([{ t: "wheel", d: -120 }]); await d.waitIdle(); await sleep(40); const B = d.render();
    const m = ST.motion(A, B, L.rect, "down");
    assert.ok(m.moved && m.px === 80 && m.dir === "down" && Math.abs(m.view.y - (d.WIN.y + 56)) <= 4, "滚一格：挪了 80 像素，能滚的是搜索栏下面那一块：" + JSON.stringify(m));
    assert.ok(!ST.motion(A, B, { x: d.WIN.x + 360, y: d.WIN.y + 60, w: 800, h: 480 }).moved, "消息区没跟着动");
    await d.drv.input([{ t: "wheel", d: 120 }]); await d.waitIdle(); await sleep(40); const C = d.render();
    const mu = ST.motion(B, C, L.rect, "up");
    assert.ok(mu.moved && mu.px === 80 && mu.dir === "up", "往上滚一格：" + JSON.stringify(mu));
    await d.drv.input([{ t: "wheel", d: -120 * 30 }]); await d.waitIdle(); await sleep(40); const E1 = d.render();
    await d.drv.input([{ t: "wheel", d: -120 }]); await d.waitIdle(); await sleep(40); const E2 = d.render();
    assert.ok(!ST.motion(E1, E2, L.rect, "down").moved, "到底了：再滚不动");
    const fr = []; for (let i = 0; i < 4; i++) { fr.push(d.render()); await sleep(350); }
    assert.ok(!ST.caret(fr, T1.rect).found, "没点进去：没有光标");
    const p = at(T1); await d.drv.input([{ t: "move", ...p }, { t: "down", ...p }, { t: "up", ...p }]); await d.waitIdle();
    assert.equal((await d.drv.probe()).shape, "ibeam", "鼠标在输入区上是「I」形");
    const fr2 = []; for (let i = 0; i < 4; i++) { fr2.push(d.render()); await sleep(350); }
    const c = ST.caret(fr2, T1.rect);
    assert.ok(c.found && c.box.h >= 15 && c.on >= 1 && c.on < 4, "点进去光标在闪：" + JSON.stringify(c));
    // 打了字（「l」「1」这种竖笔画一直在，不闪）：光标还是认得出来，字的竖笔画不算
    d.st.inputText = "l1|l1"; await d.waitIdle();
    const fr3 = []; for (let i = 0; i < 4; i++) { fr3.push(d.render()); await sleep(350); }
    const c3 = ST.caret(fr3, T1.rect);
    assert.ok(c3.found && c3.box.x > T1.rect.x + 20 + d.textW("l1|l", 15), "竖笔画不算光标，光标在字后面：" + JSON.stringify(c3));
    assert.equal(ST.cursorRole("ibeam"), "type"); assert.equal(ST.cursorRole("hand"), "click"); assert.equal(ST.cursorRole("arrow"), null);
    ok("摸（算）：滚一格挪了 80 像素、能滚的是搜索栏下面那块；消息区没跟着动；往上也认；到底了不动；没点进去没有光标，点进去光标在闪（字的竖笔画不算）；鼠标形状");
  }

  // ================= 3. 记 =================
  {
    const X = EXP.create({ dir: tmpDir() }), win = { x: 300, y: 150, w: 1200, h: 750 };
    const rect = { x: 356, y: 206, w: 294, h: 694 };
    X.structNote({ app: "Weixin", win, rect, role: "scroll", how: "wheel", ok: 1, step: 80, more: "down" });
    X.structNote({ app: "Weixin", win, rect: { ...rect, y: 210 }, role: "scroll", how: "wheel", ok: 1, step: 80 });
    const tr = { x: 654, y: 740, w: 842, h: 110 };
    X.structNote({ app: "Weixin", win, rect: tr, role: "type", how: "caret", ok: 1, why: "挨着「发送」的一片空白" });
    let L = X.structOf({ app: "Weixin", win });
    assert.ok(L.length === 2 && L.find((r) => r.role === "scroll").how.wheel === 2 && L.find((r) => r.role === "scroll").step === 80, "同一块记成一条：" + JSON.stringify(L));
    // 看出来的（可能能）+ 记下来的（滚过）→ 合起来就「能」
    const M = ST.merge({ scroll: [{ role: "scroll", rect: { x: 356, y: 150, w: 294, h: 750 }, conf: 0.6, list: "list", how: { seen: 1 } }], type: [{ role: "type", rect: tr, conf: 0.6, submit: "发送", how: { seen: 1 } }] }, L);
    const txt = ST.describe(M, win);
    assert.ok(/S1 能滚：.*滚过.*一格约 80 像素/.test(txt) && /T1 能打字：.*点进去光标闪过/.test(txt), txt);
    // 窗口挪了、变大了：位置是相对窗口记的，照样对得上
    const win2 = { x: 100, y: 80, w: 1400, h: 900 }, L2 = X.structOf({ app: "Weixin", win: win2 }), s2 = L2.find((r) => r.role === "scroll");
    assert.ok(Math.abs(s2.rect.x - (100 + (356 - 300) / 1200 * 1400)) < 2, "窗口挪了也换算得对");
    // 分享：只有位置、能滚还是能打字、次数；没有字
    const sh = X.share("Weixin");
    const sj = JSON.stringify(sh.st);
    assert.ok(Object.keys(sh.st).length === 2 && !/发送/.test(sj) && /"wheel":2/.test(sj), "分享的结构：" + sj);
    const Y = EXP.create({ dir: tmpDir() }); Y.adopt(sh);
    const LY = Y.structOf({ app: "Weixin", win });
    assert.ok(LY.length === 2 && LY.every((r) => r.how.shared > 0 && !r.how.wheel), "别的电脑收到：只算「别的电脑学的」");
    const MY = ST.merge({ scroll: [], type: [] }, LY.map((r) => ({ ...r, here: true })));
    assert.ok(MY.every((r) => r.conf <= 0.5), "别的电脑学的：只当「可能」，自己摸了才算数：" + JSON.stringify(MY.map((r) => r.conf)));
    // 老师在经验地图上说「不对」→ 这一块忘掉；说「对」→ 记一笔
    const sum = X.summary("Weixin");
    assert.ok(sum.st.length === 2 && sum.st.every((r) => r.key && r.rel), "经验地图拿得到结构");
    const kt = sum.st.find((r) => r.role === "type").key, ks = sum.st.find((r) => r.role === "scroll").key;
    X.verdict({ app: "Weixin", key: kt, ok: false }); X.verdict({ app: "Weixin", key: ks, ok: true });
    const L3 = X.structOf({ app: "Weixin", win });
    assert.ok(L3.length === 1 && L3[0].role === "scroll" && L3[0].how.teacher >= 1, "老师判过：不对的忘了，对的记一笔");
    ok("记：同一块记成一条（滚过两次、一格 80 像素）；和看出来的合起来就「能」；窗口挪了照样换算；分享只带位置和次数没有字，别的电脑收到只当「可能」；老师说不对就忘掉");
  }

  // ================= 4. 用：到微信找到文件传输助手，发消息 =================
  {
    const d = FD.create({ app: "wechat", chats: NAMES });
    const pc = PC.create({ driver: d.drv, workdir: tmpDir(), rng: () => 0.5, sight: true, debugFind: false });
    const T = pc.tools({ look: null });
    const see = await by(T, "pc_see").run({});
    assert.ok(/S1 可能能滚：左边一栏/.test(see.screen) && /能打字：一片空白（挨着「发送/.test(see.screen), "大脑看得到结构：\n" + see.screen.split("\n").slice(-4).join("\n"));
    const f = await by(T, "pc_find").run({ what: "文件传输助手" }); await d.waitIdle();
    assert.ok(f.found && f.clicked && /翻着找到/.test(f.note || "") && d.st.chat === "文件传输助手", "不在屏幕上：翻着找到、点开了：" + JSON.stringify({ f: { found: f.found, note: f.note }, chat: d.st.chat }));
    const ty = await by(T, "pc_type").run({ text: "下午三点开会", into: "聊天框", enter: true }); await d.waitIdle();
    const msgs = d.st.chats["文件传输助手"];
    assert.ok(ty.ok && ty.sent && msgs[msgs.length - 1].me && msgs[msgs.length - 1].text === "下午三点开会", "往聊天框打字、回车发出去了：" + JSON.stringify(ty));
    const see2 = await by(T, "pc_see").run({});
    assert.ok(/S1 能滚：左边一栏（列表）.*滚过.*一格约 80 像素/.test(see2.screen) && /T\d 能打字：一片空白（挨着「发送.*用过 1 次/.test(see2.screen), "用过以后记住了：\n" + see2.screen.split("\n").slice(-4).join("\n"));
    const bad = await by(T, "pc_type").run({ text: "x", into: "T9" });
    assert.ok(!bad.ok && /没有 T9/.test(bad.note), "没有的编号不乱打");
    // 一边滚一边找：回到上面找「张三」
    const sc = await by(T, "pc_scroll").run({ where: "S1", dir: "up", until: "张三" }); await d.waitIdle();
    assert.ok(sc.ok && sc.found && sc.n && /滚着找到了「张三」/.test(sc.note), "滚着找张三：" + JSON.stringify(sc).slice(0, 300));
    // 一直往下滚：到底了说到头了
    const sc2 = await by(T, "pc_scroll").run({ where: "左边的列表", dir: "down", amount: 30 });
    assert.ok(sc2.ok && sc2.end === "bottom" && sc2.moved > 0, "滚到头：" + JSON.stringify(sc2));
    // 输入区：点进去了但字没进去（输入区坏了）→ 不按回车
    const d3 = FD.create({ app: "wechat", chats: NAMES }); const pc3 = PC.create({ driver: d3.drv, workdir: tmpDir(), rng: () => 0.5, sight: true, debugFind: false }); const T3 = pc3.tools({ look: null });
    await by(T3, "pc_see").run({});
    const orig = d3.drv.input; d3.drv.input = async (ev) => orig(ev.filter((e) => e.t !== "text"));   // 字打不进去
    const ty3 = await by(T3, "pc_type").run({ text: "你好", into: "聊天框", enter: true }); await d3.waitIdle();
    assert.ok(!ty3.ok && /没看到字/.test(ty3.note) && d3.st.chats[d3.st.chat].length === 1, "字没进去：不按回车、不发：" + JSON.stringify(ty3));
    ok("用：「到微信找到文件传输助手发消息」——不在屏幕上就翻着找到点开，往「聊天框」打字核对进去了再回车发出去；结构记住了（滚过、一格 80 像素、用过）；滚着找、滚到头；字没进去就不回车");
  }

  // ================= 5. pc_explore：摸一摸 =================
  {
    const d = FD.create({ app: "wechat", chats: NAMES });
    const pc = PC.create({ driver: d.drv, workdir: tmpDir(), rng: () => 0.5, sight: true, debugFind: false });
    const T = pc.tools({ look: null });
    await by(T, "pc_see").run({});
    const before = d.st.listScroll;
    const r = await by(T, "pc_explore").run({}); await d.waitIdle();
    assert.ok(r.ok && d.st.listScroll === before && d.st.wheels >= 2, "滚了一格又滚回来（位置没变）：" + JSON.stringify({ before, now: d.st.listScroll, wheels: d.st.wheels }));
    assert.ok(/S1 能滚：.*滚过/.test(r.struct) && /T\d 能打字：一片空白.*点进去光标闪过/.test(r.struct), "摸过的记住了：\n" + r.struct);
    assert.ok(r.probed.some((p) => p.role === "type" && p.ok && p.shape === "ibeam"), "鼠标移上去是 I 形、点进去光标闪");
    assert.ok(!d.st.chats[d.st.chat].some((m) => m.me), "摸的时候没发东西");
    ok("pc_explore：滚一格又滚回来（位置没变）、点进空白处看光标在闪、鼠标是 I 形；记成「滚过」「点进去光标闪过」，没发任何东西");
  }

  // ================= 6. 看老师做：老师滚了哪块、在哪块打了字 =================
  {
    const d = FD.create({ app: "wechat", chats: NAMES });
    // 预览放长一点（0.8 秒）：老师要在它按下去之前接手（机器忙的时候，手走得快就先按下去了）
    const pc = PC.create({ driver: d.drv, workdir: tmpDir(), rng: () => 0.5, sight: true, debugFind: false, lead: { idle: 600, click: 800 } });
    const T = pc.tools({ look: null });
    await by(T, "pc_see").run({});
    const P = (x, y) => ({ x: x / (FD.W - 1), y: y / (FD.H - 1) });
    const job = by(T, "pc_find").run({ what: "李四" });
    await until(() => d.st.intents.length > 0 || d.st.inputs > 0, 3000);
    const lp = P(d.WIN.x + 200, d.WIN.y + 400), cp = P(d.WIN.x + 700, d.WIN.y + 640);
    d.user({ k: "w", d: -120, ...lp }); await sleep(40); d.user({ k: "w", d: -240, ...lp }); await sleep(40); await d.waitIdle();
    d.user({ k: "d", ...cp }); await sleep(40); await d.waitIdle(); d.typeUser("收到了谢谢"); await d.waitIdle();
    const rr = await job; await sleep(50);
    assert.ok(rr.interrupted, "老师接手了：" + JSON.stringify(rr).slice(0, 200));
    const X = pc.sight ? pc.sight().exp : null;
    const st = X ? X.summary("Weixin").st : [];
    assert.ok(st.some((r) => r.role === "scroll" && r.how.teacher && r.rel.x < 0.3) && st.some((r) => r.role === "type" && r.how.teacher && r.rel.y > 0.55), "记成老师做过：这块能滚、这块能打字：" + JSON.stringify(st));
    assert.ok(!/收到了谢谢/.test(JSON.stringify(st)) && !/收到了谢谢/.test(JSON.stringify(X.share("Weixin"))), "老师打了什么：结构里不记、分享里也没有");
    ok("看老师做：老师在会话列表上滚了几下、点进输入区打了几个字 → 记成「老师做过」（只记位置和按了几下，不记打了什么）");
  }

  finished = true;
  console.log("结构：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
