"use strict";
// 慧眼（core/sight*.js）：以视觉为主、端口为辅的看屏幕 / 找东西 / 连着做事。
//   前半：每个零件单独测（文字比对、听懂说法、画面差分和沉降、图标词典、注视预算、世界模型、小脑、技能）；
//   后半：在假桌面（test/fake-desktop.js：真画出来的像素 + 学 Windows OCR 读法的假 OCR + 几乎读不出按钮的「酷狗」）上整条走通，
//         包括接进 core/pc.js 以后的 pc_find / pc_type / pc_see / pc_do，以及「看图模型只在拿不准时看一小块」。
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const TXT = require("../core/sight-text");
const RELATE = require("../core/sight-relate");
const FRAME = require("../core/sight-frame");
const WORLD = require("../core/sight-world");
const LEX = require("../core/sight-lexicon");
const GAZE = require("../core/sight-gaze");
const CB = require("../core/sight-cerebellum");
const SKILLS = require("../core/sight-skills");
const SIGHT = require("../core/sight");
const UIDETECT = require("../core/uidetect");
const R = require("../core/raster");
const PC = require("../core/pc");
const FD = require("./fake-desktop");

const ok = (m) => console.log("✓ " + m);
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "sight-"));
const by = (T, n) => T.find((t) => t.name === n);

(async () => {
  // ---------------- 文字比对 ----------------
  {
    assert.equal(TXT.compact("播 放 全 部"), "播放全部");
    assert.equal(TXT.compact("搜 索 音 乐 、 歌 手"), "搜索音乐、歌手", "中文和全角标点之间的空格去掉");
    assert.equal(TXT.compact("Play  All"), "Play All", "英文词之间留一个空格");
    assert.equal(TXT.sim("播放", "播放"), 1);
    assert.ok(TXT.sim("播放", "播放全部") >= 0.85, "要找的在读到的开头");
    assert.ok(TXT.sim("关闭", "×") >= 0.9 && TXT.sim("搜索", "放大镜") >= 0.9 && TXT.sim("设置", "⚙") >= 0.9, "同义词 / 符号");
    assert.ok(TXT.sim("设置", "设罝") >= 0.85 && TXT.sim("下载", "下栽") >= 0.85, "OCR 认混形近字也对得上");
    assert.equal(TXT.sim("设置", "没罝"), 0, "两个字都认混就不算");
    assert.equal(TXT.sim("确定", "取消"), 0);
    assert.ok(TXT.contains("已 经 下 载 完 成", "己经下载"), "一段字里有没有：容忍空格和形近字");
    assert.ok(!TXT.contains("正在下载", "下载完成"));
    ok("文字比对：中文去空格、同义词和符号（× = 关闭，放大镜 = 搜索）、OCR 认混的形近字（罝/置、栽/载）对得上，两个都错就不算");
  }
  // ---------------- 听懂说法 ----------------
  {
    const P = (q) => RELATE.parse(q);
    let p = P("第二首歌的播放按钮"); assert.ok(p.ordinal === 2 && p.group === "歌" && p.target === "播放" && p.kind === "button");
    p = P("搜索框右边的放大镜"); assert.ok(p.anchor && p.anchor.target === "搜索" && p.anchor.kind === "input" && p.rel === "right" && p.target === "放大镜" && p.iconish);
    p = P("右上角的设置"); assert.ok(p.region === "top-right" && p.target === "设置");
    p = P("第一个搜索结果"); assert.ok(p.ordinal === 1 && p.group === "搜索结果" && !p.target);
    p = P("我的音乐"); assert.ok(!p.anchor && p.target === "我的音乐", "「我的」不拆开");
    p = P("点赞"); assert.equal(p.target, "点赞", "「点赞」不当成「点 + 赞」");
    p = P("打开文件"); assert.ok(p.target === "文件" && p.literal === "打开文件", "「打开文件」两种理解都留着");
    p = P("最后一首"); assert.ok(p.ordinal === -1 && p.group === "歌");
    p = P("桌面上的网易云音乐"); assert.ok(p.scope === "desktop" && p.target === "网易云音乐");
    p = P("点击“下一步”按钮"); assert.ok(p.quoted === "下一步" && p.kind === "button");
    ok("听懂说法：第几首歌的什么按钮、A 右边的 B、右上角的、第一个搜索结果、桌面上的、引号里一字不差；「我的音乐」「点赞」不乱拆");
  }
  // ---------------- 画面差分、沉降 ----------------
  {
    const a = R.make(640, 360, [240, 240, 240]), b = R.copy(a);
    R.fill(b, 100, 100, 40, 20, [20, 20, 20]);
    const Fa = FRAME.tileHashes(a), Fb = FRAME.tileHashes(b);
    const d = FRAME.diff(Fa, Fb);
    assert.ok(d.length >= 2 && d.length <= 6, "只变了几块：" + d.length);
    const rs = FRAME.rects(d, Fa, 1);
    assert.equal(rs.length, 1); assert.ok(rs[0].x <= 100 && rs[0].y <= 100 && rs[0].x + rs[0].w >= 140 && rs[0].y + rs[0].h >= 120, "脏区域盖住变了的地方");
    assert.deepEqual(FRAME.diff(Fa, Fb, [{ x: 90, y: 90, w: 60, h: 40 }]), [], "提示条这种区域不算");
    // 和 Windows 小程序传回来的格式一样
    const buf = Buffer.alloc(Fa.hash.length * 4); Fa.hash.forEach((v, i) => buf.writeUInt32LE(v, i * 4));
    const Fw = FRAME.fromWire({ w: 640, h: 360, tile: 32, cols: Fa.cols, rows: Fa.rows, hb: buf.toString("base64") });
    assert.deepEqual(FRAME.diff(Fa, Fw), [], "base64 指纹解回来一样");
    // 沉降：模拟时间。点完 150ms 画面才开始变、变 3 次，然后稳住
    let t = 0; const seq = [Fa, Fa, Fb, FRAME.tileHashes((() => { const c = R.copy(b); R.fill(c, 300, 200, 50, 50, [0, 0, 255]); return c; })())];
    const later = seq[3];
    const get = async () => (t < 150 ? Fa : t < 300 ? Fb : later);
    let st = await FRAME.settle(get, { from: Fa, interval: 70, quiet: 220, now: () => t, sleep: async (ms) => { t += ms; } });
    assert.ok(st.stable && st.changed && st.ms >= 300 + 220 && st.ms < 800, "等它变完、稳住才算好：" + JSON.stringify({ ms: st.ms, changed: st.changed }));
    t = 0; st = await FRAME.settle(async () => Fa, { from: Fa, interval: 70, quiet: 220, grace: 450, now: () => t, sleep: async (ms) => { t += ms; } });
    assert.ok(st.stable && !st.changed && st.ms >= 450 && st.ms < 600, "一直没变：等到 0.45 秒就说没变（不白等 650 毫秒）");
    // 小东西变了（只一块，比如 ▶ 变成 ⏸）：落在点的地方附近也算变了
    const c1 = R.copy(a); R.fill(c1, 200, 200, 10, 10, [0, 0, 0]);
    const F1 = FRAME.tileHashes(c1);
    t = 0; st = await FRAME.settle(async () => F1, { from: Fa, near: { x: 205, y: 205, r: 60 }, tol: 2, now: () => t, sleep: async (ms) => { t += ms; } });
    assert.ok(st.changed, "▶ 变 ⏸ 这种一两块的变化也认");
    t = 0; st = await FRAME.settle(async () => F1, { from: Fa, near: { x: 600, y: 20, r: 60 }, tol: 2, now: () => t, sleep: async (ms) => { t += ms; } });
    assert.ok(!st.changed, "离点的地方很远的一两块（光标闪烁、时钟）不算");
    ok("画面差分：32 像素方块指纹，只找出变了的几块、连成脏区域；提示条区域不算；沉降检测等变完再走、没变 0.45 秒就停，小图标变化也认得出");
  }
  // ---------------- 图标词典 ----------------
  {
    const drawPlay = (img, x, y, bg) => { R.fill(img, x - 4, y - 4, 28, 28, bg); for (let j = 0; j < 20; j++) R.fill(img, x + 2, y + j, Math.max(1, 20 - Math.abs(j - 10) * 2 - 2), 1, [20, 180, 80]); };
    const drawGear = (img, x, y, bg) => { R.fill(img, x - 4, y - 4, 28, 28, bg); R.rect(img, x + 3, y + 3, 14, 14, [120, 120, 120], 4); R.fill(img, x + 8, y, 4, 4, [120, 120, 120]); };
    const img = R.make(400, 200, [250, 250, 250]);
    drawPlay(img, 20, 20, [250, 250, 250]); drawPlay(img, 200, 120, [242, 242, 242]); drawGear(img, 300, 40, [250, 250, 250]);
    const s1 = LEX.signature(img, { x: 20, y: 20, w: 20, h: 20 }), s2 = LEX.signature(img, { x: 200, y: 120, w: 20, h: 20 }), s3 = LEX.signature(img, { x: 300, y: 40, w: 20, h: 20 });
    assert.ok(LEX.distance(s1, s2) < 0.1, "同一个 ▶ 换个位置、底色稍深：认得是同一个：" + LEX.distance(s1, s2));
    assert.ok(LEX.distance(s1, s3) > 0.25, "▶ 和齿轮不一样：" + LEX.distance(s1, s3));
    const dir = tmpDir(), f = path.join(dir, "icons.json");
    const lx = LEX.create({ file: f, saveMs: 0 });
    assert.equal(lx.lookup(s2, "KuGou"), null);
    lx.learn(s1, "播放", "KuGou"); lx.flush();
    const hit = lx.lookup(s2, "KuGou"); assert.ok(hit && hit.label === "播放", "学过一次，下次本机认");
    assert.equal(lx.lookup(s3, "KuGou"), null, "没学过的不乱认");
    const lx2 = LEX.create({ file: f }); assert.equal(lx2.lookup(s2, "KuGou").label, "播放", "存在本机，下次打开还记得");
    const ent = lx2.lookup(s2, "KuGou").entry; for (let i = 0; i < 3; i++) lx2.blame(ent);
    assert.equal(lx2.lookup(s2, "KuGou"), null, "认错多了就不信它");
    ok("图标词典：▶ 换位置、换底色也认得是同一个，和齿轮分得开；学一次以后本机直接认，存在本机；认错多了不再信");
  }
  // ---------------- 注视预算 ----------------
  {
    assert.equal(GAZE.tokens(28, 28), 3); assert.equal(GAZE.tokens(1280, 720), 46 * 26 + 2);
    const k = GAZE.fit(1200, 750, 400, 1.5); assert.ok(GAZE.tokens(1200 * k, 750 * k) <= 400);
    const B = GAZE.budgeter({});
    for (const [tok, ms] of [[100, 900], [400, 1800], [800, 3000], [200, 1200]]) B.record(ms, tok);
    const inf = B.info(); assert.ok(Math.abs(inf.msPerTok - 3) < 0.3 && Math.abs(inf.fixedMs - 600) < 80, "拟合出固定开销约 600ms、每 token 约 3ms：" + JSON.stringify(inf));
    assert.ok(Math.abs(B.budget("fovea") - Math.round((2500 - inf.fixedMs) / inf.msPerTok)) <= 2, "预算 = 目标时间倒推");
    const g = GAZE.create();
    assert.ok(g.sheetTokens(12) < 120 && g.sheetTokens(12) * 8 < GAZE.tokens(1200, 750), `12 个候选拼图约 ${g.sheetTokens(12)} token，整个窗口 ${GAZE.tokens(1200, 750)} token`);
    ok(`注视预算：按「固定开销 + 每 token 耗时」拟合这台电脑看图的成本，按目标时间倒推预算；12 个候选的拼图只要 ${g.sheetTokens(12)} 个视觉 token（整个窗口要 ${GAZE.tokens(1200, 750)}）`);
  }
  // ---------------- 小图标检测（只有笔画的） ----------------
  {
    const img = R.make(600, 200, [45, 45, 45]);
    R.rect(img, 100, 80, 20, 20, [230, 230, 230], 3);                         // 空心方框图标
    for (let j = 0; j < 24; j++) R.fill(img, 200, 80 + j, Math.max(1, 24 - Math.abs(j - 12) * 2), 1, [230, 230, 230]);   // ▶
    R.fill(img, 0, 150, 600, 2, [90, 90, 90]);                                 // 分割线（太长，不算）
    const flat = UIDETECT.detect(img, {}), thin = UIDETECT.glyphs(img, {});
    const has = (L, x, y) => L.some((b) => b.x * 600 <= x && (b.x + b.w) * 600 >= x && b.y * 200 <= y && (b.y + b.h) * 200 >= y);
    assert.ok(has(thin, 110, 90) && has(thin, 206, 92), "笔画图标找得到：" + JSON.stringify(thin.map((b) => [Math.round(b.x * 600), Math.round(b.y * 200)])));
    assert.ok(!thin.some((b) => b.w * 600 > 100), "分割线不算图标");
    void flat;
    ok("小图标检测：只有笔画、没有底色的图标（空心框、▶）也框得出来，分割线不算");
  }
  // ---------------- 小脑 ----------------
  {
    const log = [];
    const screen = new Set(["酷狗音乐"]);
    const env = {
      find: async (t) => (t === "不存在的按钮" ? { found: false, why: "屏幕上没有" } : { found: true, x: 0.5, y: 0.5, el: { label: t, kind: "button" }, rel: { x: 0.3, y: 0.1 } }),
      click: async (x, y, a) => { log.push("click " + a.target + (a.double ? " x2" : "")); if (a.target === "搜索框") screen.add("光标在搜索框"); if (/第一首/.test(a.target)) screen.add("正在播放：七里香"); return { changed: a.target !== "没反应的按钮" }; },
      type: async (t) => { log.push("type " + t); screen.add(t); },
      keys: async (k) => { log.push("keys " + k); if (k === "enter") screen.add("搜索结果"); },
      scroll: async () => {}, open: async () => {}, focus: async (t) => log.push("focus " + t),
      settle: async () => ({ stable: true }), has: async (t) => [...screen].some((s) => s.includes(t)), see: async () => [...screen].join("、"),
      sleep: async () => {}, now: Date.now,
    };
    const plan = "切换到 酷狗\n点击 搜索框\n输入 \"{歌名}\" 回车\n等待 出现 \"搜索结果\"\n双击 第一首歌\n确认 \"正在播放：{歌名}\"";
    let r = await CB.run(plan, env, { vars: { 歌名: "七里香" } });
    assert.ok(r.ok && r.done === 6, JSON.stringify(r));
    assert.deepEqual(log, ["focus 酷狗", "click 搜索框", "type 七里香", "keys enter", "click 第一首歌 x2"]);
    assert.ok(r.trace[1].el.label === "搜索框" && r.trace[4].rel, "每次点了什么记下来（存技能用）");
    r = await CB.run(plan, env, {}); assert.ok(!r.ok && /\{歌名\}/.test(r.error), "空没填：先说清楚，一步都不做");
    r = await CB.run("点击 搜索框\n点击 不存在的按钮\n点击 设置", env, {});
    assert.ok(!r.ok && r.done === 1 && r.failed.step === 2 && /没找到「不存在的按钮」/.test(r.failed.why) && r.screen, "卡在哪一步、为什么、屏幕现在什么样都说清楚");
    r = await CB.run("点击 没反应的按钮", env, {}); assert.ok(!r.ok && /画面一点没变/.test(r.failed.why), "点了没反应：不当成功");
    r = await CB.run([{ act: "click", target: "设置", expect: "出现 设置页面" }], env, {}); assert.ok(!r.ok && /没看到「设置页面」/.test(r.failed.why), "每步可以写做完应该看到什么");
    const env2 = { ...env, stopped: () => true }; r = await CB.run(plan, env2, { vars: { 歌名: "x" } }); assert.ok(!r.ok && /停下/.test(r.error), "老师点了停下：马上停");
    ok("小脑：一行一步的中文计划照着做、每步核对；{歌名} 用 vars 填；卡住时说清楚第几步、为什么、屏幕现在什么样；点了没反应、该出现的没出现都不冒充成功");
  }
  // ---------------- 技能 ----------------
  {
    const dir = tmpDir(), f = path.join(dir, "skills.json");
    const sk = SKILLS.create({ file: f, saveMs: 0 });
    const steps = CB.parse("点击 搜索框\n输入 \"七里香\" 回车\n双击 第一首歌");
    const s = sk.put("放歌", steps, { 歌名: "七里香" }, [{ el: { label: "搜索框", kind: "input" }, rel: { x: 0.4, y: 0.04 } }, null, { el: { label: "七里香", kind: "text" }, rel: { x: 0.2, y: 0.2 } }], { app: "KuGou" });
    assert.equal(s.steps[1].text, "{歌名}", "具体的歌名换成空");
    assert.equal(s.anchors[2].label, "{歌名}", "记住的锚点也换成空");
    sk.flush();
    const sk2 = SKILLS.create({ file: f });
    assert.equal(sk2.get("放歌").steps.length, 3); assert.deepEqual(sk2.list()[0].vars, ["歌名"]);
    sk2.result("放歌", false); sk2.result("放歌", false); sk2.result("放歌", false); sk2.result("放歌", false);
    assert.equal(sk2.list()[0].usable, false, "失败多了不再自动用");
    ok("技能：做成的计划存下来，具体内容换成 {空}，记住每步点的是什么；存在本机；失败多了不再用");
  }

  // ================= 假桌面上整条走通 =================
  // 1) 只看变了的地方：第一次整屏认字，之后只认变了的一小块；编号稳定
  {
    const d = FD.create();
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    assert.equal(await s.ready(), true);
    const st1 = await s.perceive();
    assert.equal(st1.mode, "full");
    const idMine = s.world.list().find((e) => e.label === "我的音乐").id;
    const st2 = await s.perceive();
    assert.equal(st2.mode, "same", "画面没变：什么都不重算");
    // 点进搜索框打字（假桌面上直接改状态）
    d.st.focused = true; d.st.search = "晴天";
    const ocr0 = d.st.ocrPx;
    const st3 = await s.perceive();
    assert.equal(st3.mode, "partial", "只变了搜索框那一块");
    assert.ok(d.st.ocrPx - ocr0 < 1920 * 1080 * 0.05, `只认了变了的一小块（${d.st.ocrPx - ocr0} 像素，整屏 ${1920 * 1080}）`);
    assert.equal(s.world.list().find((e) => e.label === "我的音乐").id, idMine, "没变的东西编号不变");
    assert.ok(s.world.has("晴天").length, "新打的字认出来了");
    const desc = s.world.describe({ diff: true });
    assert.ok(/顶部栏/.test(desc.text) && /左侧栏/.test(desc.text) && /我的音乐/.test(desc.text), desc.text);
    ok(`只看变了的地方：第一次整屏认字（${st1.total}ms），画面没变什么都不算，打了字只重认那一小块（${st3.total}ms）；同一个东西编号不变`);
  }
  // 2) 不用看图模型就能找到的：字、输入框、同义词、形近字
  {
    const d = FD.create();
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    const near = (r, p, tol = 6) => r.found && Math.abs(r.x * 1920 - p.x) <= Math.max(tol, p.w / 2) && Math.abs(r.y * 1080 - p.y) <= Math.max(tol, p.h / 2);
    let r = await s.find(null, "搜索框"); assert.ok(near(r, d.where((w) => w.kind === "input")) && r.sure, "搜索框（占位字落在输入框里）：" + JSON.stringify(r.how));
    r = await s.find(null, "我的音乐"); assert.ok(near(r, d.where((w) => w.text === "我的音乐")));
    r = await s.find(null, "关闭"); assert.ok(near(r, d.where((w) => w.text === "×")), "关闭 = ×");
    r = await s.find(null, "左侧栏的最近播放"); assert.ok(near(r, d.where((w) => w.text === "最近播放")), "区域");
    d.st.page = "settings"; await d.waitIdle();
    r = await s.find(null, "设置"); assert.ok(near(r, d.where((w) => w.text === "设置")) && r.sure, "OCR 把「设置」认成「设罝」也找得到：" + JSON.stringify(r));
    r = await s.find(null, "根本没有的按钮"); assert.ok(!r.found, "没有就说没有");
    ok("不用看图模型就找到：搜索框、导航文字、关闭（×）、左侧栏的、OCR 认混形近字的「设置」；没有的不乱指");
  }
  // 2b) 列表里两首歌换了位置：原来写「稻香」的那一格现在写「告白气球」（它还记得以前写着「稻香」），另一格现在就写着「稻香」——
  //     找「稻香」找现在写着的那一个，不因为「以前写着」就拿不准
  {
    const d = FD.create();
    d.st.page = "results"; d.st.results = FD.SONGS.slice(); await d.waitIdle();
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    await s.perceive();
    const i1 = d.st.results.findIndex((x) => x[0] === "稻香"), i2 = d.st.results.findIndex((x) => x[0] === "告白气球");
    const rs = d.st.results.slice(); [rs[i1], rs[i2]] = [rs[i2], rs[i1]]; d.st.results = rs; await d.waitIdle();
    await s.perceive();
    const old = s.world.list().find((e) => e.label === "告白气球" && (e.was || []).includes("稻香"));
    const r = await s.find(null, "稻香"), p = d.where((w) => w.kind === "text" && w.text === "稻香");
    assert.ok(r.found && r.sure && Math.abs(r.y * 1080 - p.y) <= 10, "找到现在写着「稻香」的那一格：" + JSON.stringify({ r: { found: r.found, sure: r.sure, y: r.y * 1080, how: r.how }, want: p.y, oldRemembers: !!old }));
    ok("列表里换了位置：原来那一格还记得以前写着「稻香」，也不跟现在写着「稻香」的那一格抢");
  }
  // 2c) 「第二个稻香」也只数现在写着的：列表里有两首「稻香」，第一首和「晴天」换了位置——原来那一格现在写「晴天」（还记得以前写着稻香），不算进来
  {
    const d = FD.create();
    d.st.page = "results"; d.st.results = [...FD.SONGS.slice(0, 4), ["稻香", "周杰伦", "演唱会", "03:58"]]; await d.waitIdle();
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    await s.perceive();
    const rs = d.st.results.slice(), i0 = rs.findIndex((x) => x[0] === "晴天"), i1 = rs.findIndex((x) => x[0] === "稻香");
    [rs[i0], rs[i1]] = [rs[i1], rs[i0]]; d.st.results = rs; await d.waitIdle();
    await s.perceive();
    const ys = d.layout().filter((w) => w.kind === "text" && w.text === "稻香").map((w) => w.y + w.size / 2).sort((a, b) => a - b);
    const old = s.world.list().find((e) => e.label === "晴天" && (e.was || []).includes("稻香"));
    const r = await s.find(null, "第二个稻香");
    assert.ok(ys.length === 2 && r.found && Math.abs(r.y * 1080 - ys[1]) <= 10, "第二个「稻香」是最下面那首：" + JSON.stringify({ r: { found: r.found, y: r.y * 1080, how: r.how }, want: ys, oldRemembers: !!old }));
    ok("「第二个稻香」只数现在写着稻香的：换了位置、还记得以前写着稻香的那一格不算");
  }
  // 3) 没写字的图标：拿不准才看图，而且只看「候选拼图」；认过一次记进词典，下次不看
  //    （这里关掉潜在语言 lang:false，专测看图模型这条路；潜在语言自己认图标的见 test/lang.test.js）
  {
    const d = FD.create();
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir(), lang: false });
    const or = FD.oracle((q) => (/「设置」/.test(q) ? d.where((w) => w.name === "设置") : /「下一首」/.test(q) ? d.where((w) => w.name === "下一首") : null));
    let r = await s.find(or.look, "设置");
    const gear = d.where((w) => w.name === "设置");
    assert.ok(r.found && r.sure && Math.abs(r.x * 1920 - gear.x) < 8 && Math.abs(r.y * 1080 - gear.y) < 8, JSON.stringify(r));
    assert.equal(or.calls.length, 1, "看图 1 次"); assert.equal(or.calls[0].tag, "sheet");
    assert.ok(or.calls[0].tok < 150, "只看候选拼图：" + or.calls[0].tok + " 个视觉 token（以前整张截图 1000+）");
    s.confirm(r);
    r = await s.find(or.look, "设置");
    assert.ok(r.found && /本机认出来/.test(r.how) && or.calls.length === 1, "认过一次记进词典，第二次不再看图：" + r.how);
    r = await s.find(or.look, "下一首");
    assert.ok(r.found && Math.abs(r.x * 1920 - d.where((w) => w.name === "下一首").x) < 8, "下一首（▶▶ 和 ◀◀ 分得开）");
    // 原地换了样子的图标（▶ 点完变 ⏸）：不能还叫原来的名字
    const or2 = FD.oracle((q) => (/「播放」/.test(q) ? d.where((w) => w.name === "播放" && w.y > 800) : null));
    r = await s.find(or2.look, "播放"); s.confirm(r);
    const idPlay = r.n;
    assert.equal(s.world.get(idPlay).label, "播放");
    d.st.playing = FD.SONGS[0]; d.st.paused = false;          // 放起来了：底部的 ▶ 变成 ⏸
    await s.perceive();
    const now2 = s.world.list().find((e) => Math.abs(e.box.x - s.world.get(idPlay).box.x) < 6 && Math.abs(e.box.y - s.world.get(idPlay).box.y) < 6 && e.kind !== "text");
    assert.ok(now2 && now2.label !== "播放", "▶ 变成 ⏸ 以后不再叫「播放」：" + (now2 && now2.label));
    ok(`没写字的图标：本机拿不准才看图，只发候选拼图（${or.calls[0].tok} 个视觉 token）；认过的记进词典，第二次本机直接认；原地换了样子（▶ 变 ⏸）就不再用旧名字`);
  }
  // 4) 列表：第几首歌的播放按钮；第一首歌
  {
    const d = FD.create();
    d.st.search = "晴天"; d.st.page = "results"; d.st.results = [...FD.SONGS];
    const s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    const rowIcon = (i) => { const ws = d.layout().filter((w) => w.name === "播放" && w.shape === "tri"); return ws[i - 1] && { x: ws[i - 1].x + 10, y: ws[i - 1].y + 10 }; };
    const or = FD.oracle((q) => { const m = q.match(/「第(.)首歌的播放按钮」/); return m ? rowIcon(RELATE.cnNum(m[1])) : null; });
    let r = await s.find(null, "第一首歌");
    const title1 = d.where((w) => w.text === FD.SONGS[0][0] && w.size === 15);
    assert.ok(r.found && Math.abs(r.y * 1080 - title1.y) < 6 && /晴天/.test(r.name), "第一首歌 = 第一行的歌名：" + JSON.stringify([r.name, r.how]));
    r = await s.find(null, "第3首歌"); assert.ok(r.found && r.name === FD.SONGS[2][0], "第3首：" + r.name);
    r = await s.find(null, "最后一首歌"); assert.ok(r.found && r.name === FD.SONGS[7][0], "最后一首：" + r.name);
    r = await s.find(or.look, "第二首歌的播放按钮");
    const p2 = rowIcon(2);
    assert.ok(r.found && Math.abs(r.x * 1920 - p2.x) < 8 && Math.abs(r.y * 1080 - p2.y) < 8, "第二首歌的播放按钮：" + JSON.stringify(r));
    assert.ok(or.calls.length === 1 && or.calls[0].tok < 80, "只看了第二行里那几个图标：" + JSON.stringify(or.calls));
    s.confirm(r);
    r = await s.find(or.look, "第五首歌的播放按钮");
    const p5 = rowIcon(5);
    assert.ok(r.found && Math.abs(r.y * 1080 - p5.y) < 8 && or.calls.length === 1, "第五首：一样的图标已经认识了，不再看图：" + r.how);
    ok("列表：第一首 / 第3首 / 最后一首直接按行数；「第二首歌的播放按钮」只让看图模型看那一行的图标，之后别的行一样的图标本机就认");
  }
  // 5) 接进 core/pc.js：pc_find / pc_type / pc_see / pc_click n / pc_do / 技能
  {
    const d = FD.create();
    const asked = [];
    const or = FD.oracle(() => null);
    const look = async (imgs, q, meta) => { asked.push(q.slice(0, 20)); return or.look(imgs, q, meta); };
    const work = tmpDir();
    const pc = PC.create({ driver: d.drv, workdir: work, rng: () => 0.5, sight: true, debugFind: false });
    const T = pc.tools({ look });
    let t0 = Date.now();
    let r = await by(T, "pc_find").run({ what: "搜索框" });
    const tFind = Date.now() - t0;
    assert.ok(r.found && r.clicked && r.changed === true && d.st.focused, JSON.stringify(r));
    assert.ok(/慧眼/.test(r.how) && asked.length === 0, "找搜索框没用看图模型：" + r.how);
    r = await by(T, "pc_type").run({ text: "七里香", enter: true });
    await d.waitIdle();
    assert.ok(r.ok && d.st.search === "七里香" && d.st.page === "results", JSON.stringify(d.st.page));
    r = await by(T, "pc_see").run({});
    assert.ok(/搜索结果/.test(r.screen) && /七里香/.test(r.screen) && r.count > 10, r.screen);
    const m = r.screen.match(/(\d+) \[字\] 稻香/); assert.ok(m, "pc_see 列出了歌：" + r.screen);
    r = await by(T, "pc_click").run({ n: +m[1], double: true });
    await d.waitIdle();
    assert.ok(r.changed !== false && d.st.playing && d.st.playing[0] === "稻香", "pc_click 编号双击放歌：" + JSON.stringify(d.st.playing));
    // pc_do：一口气做完，存成技能
    t0 = Date.now();
    r = await by(T, "pc_do").run({ steps: "点击 搜索框\n按键 ctrl+a\n输入 \"{歌名}\" 回车\n等待 出现 \"搜索结果\"\n双击 第一首歌\n确认 \"正在播放：{歌名}\"", vars: { 歌名: "晴天" }, save: "放歌" });
    const tDo = Date.now() - t0;
    assert.ok(r.ok && r.saved === "放歌", JSON.stringify(r, null, 1));
    assert.ok(d.st.playing[0] === "晴天" || d.st.playing[0].includes("晴天"), "放的是晴天：" + d.st.playing);
    d.st.search = "";
    r = await by(T, "pc_do").run({ skill: "放歌", vars: { 歌名: "夜曲" } });
    assert.ok(r.ok && d.st.playing[0] === "夜曲", "技能换个歌名照做：" + JSON.stringify(r));
    const list = await by(T, "pc_do").run({ list: true });
    assert.ok(list.skills.some((x) => x.name === "放歌" && x.ok >= 2));
    // 卡住时说清楚
    r = await by(T, "pc_do").run({ steps: "点击 我的音乐\n点击 根本没有的东西" });
    assert.ok(!r.ok && r.failed.step === 2 && r.screen, "卡在第 2 步，附上屏幕：" + JSON.stringify(r.failed));
    assert.ok(asked.length <= 2, "整个过程看图 " + asked.length + " 次：" + asked.join(" / "));
    assert.ok(fs.existsSync(path.join(work, "慧眼记忆", "技能.json")), "技能存在本机");
    assert.ok(/pc_task/.test(pc.RULES) && /字典语/.test(pc.RULES) && !/pc_do/.test(pc.RULES), "规则里教了大模型用 pc_task 交字典语（不再读屏幕、挑编号）");
    ok(`接进 pc.js：找搜索框不用看图（${tFind}ms 找到并点中、画面变了）；打字回车出结果；pc_see 列出歌、pc_click 编号双击放歌；pc_do 一口气 6 步做完（${tDo}ms）并存成技能，换个歌名照做；卡住时说清楚`);
  }
  // 6) 检测不到新本事（老驱动 / OCR 没装）：一律走原来的路
  {
    const d = FD.create({ noCaps: true });
    const pc = PC.create({ driver: { ...d.drv, caps: undefined }, workdir: tmpDir() });
    assert.equal(await pc.sightOn(), false, "驱动没有 caps：不开慧眼");
    const d2 = FD.create({ noOcr: true });
    const s2 = SIGHT.create({ driver: { ...d2.drv, uiFast: undefined } });
    assert.equal(await s2.ready(), false, "没有 OCR 也没有快速读控件：不开慧眼");
    const pc3 = PC.create({ driver: d.drv, workdir: tmpDir(), sight: false });
    assert.equal(await pc3.sightOn(), false, "o.sight=false：关掉");
    const r = await by(PC.create({ driver: { ...d.drv, caps: undefined }, workdir: tmpDir() }).tools({}), "pc_see").run({});
    assert.ok(Array.isArray(r.items) && /用不了快速看屏幕/.test(r.note), "pc_see 退回窗口自己报的按钮");
    ok("检测不到新本事（老驱动、OCR 没装、手动关掉）：一律走原来的路；pc_see 退回读窗口按钮");
  }
  // 读控件按软件管着：读不出两次就不读（记在本机）、超时一次就不读、窗口没响应时不读；读得出的照常读
  {
    const mkS = (opt, dir) => { const d = FD.create(opt); return { d, s: SIGHT.create({ driver: d.drv, dir, uiaOffApps: null }) }; };
    const dir = tmpDir();
    let { d, s } = mkS({ appName: "SomeApp" }, dir);
    for (let i = 0; i < 5; i++) { d.st.page = i % 2 ? "settings" : "home"; await s.perceive(); }
    assert.equal(d.st.uia, 2, "读不出：读两次就不再读（读了 " + d.st.uia + " 次）");
    const mem = JSON.parse(fs.readFileSync(path.join(dir, "读控件.json"), "utf8"));
    assert.ok(mem.someapp && mem.someapp.off && /读不出/.test(mem.someapp.why), JSON.stringify(mem));
    ({ d, s } = mkS({ appName: "SomeApp" }, dir));
    for (let i = 0; i < 3; i++) { d.st.page = i % 2 ? "home" : "settings"; await s.perceive(); }
    assert.equal(d.st.uia, 0, "下次启动直接不读（记着呢）");
    // 读得出的软件：照常读
    ({ d, s } = mkS({ appName: "notepad", uiaItems: [{ type: "按钮", name: "保存", x: 0.4, y: 0.2, w: 0.04, h: 0.02 }] }, tmpDir()));
    for (let i = 0; i < 4; i++) { d.st.page = i % 2 ? "home" : "settings"; await s.perceive(); }
    assert.ok(d.st.uia >= 3, "读得出：每次画面变了照常读（" + d.st.uia + " 次）");
    // 超时一次：不再读
    ({ d, s } = mkS({ appName: "SlowApp" }, tmpDir()));
    const slow = { ...d.drv, uiFast: async () => { d.st.uia++; return { window: "慢", app: "SlowApp", timeout: true, items: [] }; } };
    s = SIGHT.create({ driver: slow, dir: tmpDir(), uiaOffApps: null });
    for (let i = 0; i < 4; i++) { d.st.page = i % 2 ? "home" : "settings"; await s.perceive(); }
    assert.equal(d.st.uia, 1, "超时一次就不再读");
    // 窗口没响应：不读
    ({ d, s } = mkS({ appName: "notepad", uiaItems: [{ type: "按钮", name: "保存", x: 0.4, y: 0.2, w: 0.04, h: 0.02 }] }, tmpDir()));
    d.st.hung = true;
    for (let i = 0; i < 3; i++) { d.st.page = i % 2 ? "home" : "settings"; await s.perceive(); }
    assert.ok(d.st.uia === 0 && s.health().hungSkips >= 1, "没响应的时候一次都不读");
    d.st.hung = false; d.st.page = d.st.page === "home" ? "settings" : "home"; await s.perceive();
    assert.equal(d.st.uia, 1, "缓过来以后照常读");
    // 预先知道的软件（酷狗等）：一次都不读
    ({ d } = mkS({}, tmpDir())); s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    for (let i = 0; i < 3; i++) { d.st.page = i % 2 ? "home" : "settings"; await s.perceive(); }
    assert.equal(d.st.uia, 0, "酷狗：不读控件");
    // 只是隔一会儿看一眼（盯微信）：画面没变就只比手里的指纹——不画、不同步一行像素
    const p0 = d.st.paints, r0 = d.st.pixelRows, sy0 = s.health().stream.syncs;
    await s.perceive({ quick: true }); await s.perceive({ quick: true });
    assert.ok(d.st.paints === p0 && d.st.pixelRows === r0 && s.health().quickSame >= 2, `画面没变：只比指纹（画了 ${d.st.paints - p0} 次、同步了 ${d.st.pixelRows - r0} 行）`);
    d.st.page = d.st.page === "home" ? "settings" : "home"; await new Promise((r) => setTimeout(r, 50));
    await s.perceive({ quick: true });
    assert.ok(s.health().stream.syncs === sy0 + 1 && d.st.pixelRows > r0, "变了才同步像素（一次）");
    ok("读控件按软件管着：读不出两次就不读（记在本机，下次也不读）、超时一次就不读、窗口没响应时不读、读得出的照常读；酷狗这类预先不读；隔一会儿看一眼时画面没变只比手里的指纹（视频流现成的）");
  }
  console.log("慧眼：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
