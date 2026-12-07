// 电脑的潜在语言（core/ui-lang.js）+ 看得更细（core/sight-shape.js）+ 图标是什么意思（core/sight-icons.js）+ 广告（core/sight-ads.js）+ 画回去对照（core/sight-redraw.js）
//   · 手册：规矩一条条写着、文字对得上意思、「设置」常藏在 ≡ / ⋯ 里
//   · 认图标：别的画法画的图标（test/fake-icons.js，和原型分开画）认得出；认出来的时候很少认错；不是图标的不乱认；形状码存起来再取出来一样
//   · 真的用：微信左下角 ≡ 认出是菜单 →「设置」藏在里面，点开找到；鼠标移上去看提示学会图标叫什么；点了表情冒出面板 = 意思对上了（实践验证）；
//     点了「前进」没反应 = 没对上，记下来；截图（会截屏）这类图标点之前倒数；广告里的不点、要关就点它的小 ×、开屏广告点「跳过」
//   · 画回去对照：照它理解的画出来和截图比，看懂的画得像；一张它认不出的图被圈出来；经验地图拿得到 SVG、截图、规矩、学到的图标
//   · 分享只交形状码和次数（不交提示里的字）；可以整个关掉
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const LANG = require("../core/ui-lang");
const SH = require("../core/sight-shape");
const ICONS = require("../core/sight-icons");
const SIGHT = require("../core/sight");
const PC = require("../core/pc");
const EXP = require("../core/exp");
const RASTER = require("../core/raster");
const FD = require("./fake-desktop");
const FI = require("./fake-icons");

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "lang-"));
const by = (T, n) => T.find((t) => t.name === n);
const ok = (m) => console.log("✓ " + m);
let finished = false;
process.on("exit", (c) => { if (!finished && !c) { console.error("潜在语言：测试没跑完就退出了"); process.exitCode = 1; } });
const mkPc = (d, dir) => PC.create({ driver: d.drv, workdir: dir || tmpDir(), rng: () => 0.5, sight: true, debugFind: false });

(async () => {
  // ================= 1. 手册 =================
  {
    const R = LANG.rules();
    assert.ok(LANG.ICONS.length >= 50 && Object.keys(R).length >= 90, "规矩够多：" + Object.keys(R).length);
    const hb = LANG.handbook();
    assert.ok(/## 图标：样子 → 意思/.test(hb) && /齿轮 \| 设置/.test(hb) && /## 广告/.test(hb) && /## 能不能点/.test(hb) && /鼠标移上去/.test(hb), "手册给人看得懂");
    for (const [w, id] of [["设置", "settings"], ["发送(S)", "send"], ["聊天文件", "folder"], ["关闭广告", "close"], ["下一首", "next"], ["通讯录", "user"]]) assert.equal(LANG.meaningOfWords(w), id, w);
    assert.deepEqual(LANG.meaningsIn("打开微信的设置").slice(0, 1), ["settings"]);
    assert.ok(LANG.meaningsIn("点右上角的叉").includes("close") && LANG.meaningsIn("那三个点").includes("more"));
    assert.ok(LANG.hidesBehind("settings").includes("menu") && LANG.hidesBehind("settings").includes("more"));
    const A = Object.fromEntries(LANG.ADS.filter((a) => a.re).map((a) => [a.id, a.re]));
    assert.ok(A["ad-label"].test("广告") && A["ad-label"].test("推广") && !A["ad-label"].test("广告位招租") && A["ad-skip"].test("跳过3") && A["ad-skip"].test("5 秒后关闭") && A["ad-cta"].test("立即领取"));
    assert.ok(LANG.RISKY.has(LANG.ICON.send.risk) && LANG.RISKY.has(LANG.ICON.delete.risk) && LANG.TRY_OK.has(LANG.ICON.menu.risk) && !LANG.TRY_OK.has(LANG.ICON.like.risk), "风险分得清");
    // 给人看的那一份（潜在语言手册.md）和代码里的一样（改了 ui-lang.js 忘了重新生成会报出来）
    // （Windows 上 git 检出时可能把换行换成 \r\n：比内容，不比换行符）
    const lf = (t) => String(t).replace(/\r\n/g, "\n");
    assert.equal(lf(fs.readFileSync(path.join(__dirname, "..", "潜在语言手册.md"), "utf8")), lf(require("../scripts/handbook").text()), "潜在语言手册.md 和 ui-lang.js 对不上：跑一下 node scripts/handbook.js");
    ok(`手册：${LANG.ICONS.length} 种图标、${LANG.CUES.length} 条「能不能点」、${LANG.ADS.length} 条广告、${LANG.LAYOUT.length} 条「东西在哪」；文字对得上意思（「聊天文件」是文件夹不是聊天）；设置常藏在 ≡ / ⋯ 里`);
  }

  // ================= 2. 认图标（别的画法）=================
  {
    let n = 0, top1 = 0, conf = 0, confOk = 0;
    for (const name of FI.NAMES) {
      if (!LANG.ICON[name]) continue;
      for (const [style, size] of [["line", 24], ["thin", 20], ["solid", 24]]) {
        const img = RASTER.make(80, 80, [250, 250, 250]); FI.draw(img, name, 28, 28, size, [40, 40, 40], style);
        const g = SH.glyphOf(img, { x: 28, y: 28, w: size, h: size }), gs = SH.guess(g && SH.codeOf(g.mask, g.w, g.h));
        n++; if (gs[0] && gs[0].id === name) top1++;
        if (gs[0] && gs[0].sim >= ICONS.CONF.sim && gs[0].sim - (gs[1] ? gs[1].sim : 0) >= ICONS.CONF.margin) { conf++; if (gs[0].id === name) confOk++; }
      }
    }
    assert.ok(top1 / n >= 0.85, `别的画法认得出：${top1}/${n}`);
    assert.ok(confOk / conf >= 0.97 && conf / n >= 0.6, `认出来的时候很少错：${confOk}/${conf}（${Math.round((conf / n) * 100)}% 敢认）`);
    // 不是图标的（头像色块、乱画的线）不乱认
    let wrong = 0;
    for (let i = 0; i < 30; i++) {
      const img = RASTER.make(80, 80, [250, 250, 250]);
      if (i % 2) RASTER.fill(img, 28, 28, 24, 24, [200, 90 + i * 3, 60]);
      else for (let k = 0; k < 5; k++) { const x0 = 28 + ((i * 7 + k * 13) % 24), y0 = 28 + ((i * 11 + k * 5) % 24), x1 = 28 + ((i * 3 + k * 17) % 24), y1 = 28 + ((i * 13 + k * 7) % 24); for (let t = 0; t <= 1; t += 0.03) RASTER.fill(img, Math.round(x0 + (x1 - x0) * t), Math.round(y0 + (y1 - y0) * t), 2, 2, [40, 40, 40]); }
      const g = SH.glyphOf(img, { x: 28, y: 28, w: 24, h: 24 }), gs = SH.guess(g && SH.codeOf(g.mask, g.w, g.h));
      if (gs[0] && gs[0].sim >= ICONS.CONF.sim && gs[0].sim - (gs[1] ? gs[1].sim : 0) >= ICONS.CONF.margin) wrong++;
    }
    assert.ok(wrong <= 1, "头像色块、乱画的线不当成认得的图标：" + wrong);
    // 形状码存起来再取出来一样；轮廓画得出来
    const r = SH.rasterOps(LANG.ICON.settings.draw, 2.3), c = SH.codeOf(r.mask, r.w, r.h);
    assert.ok(SH.sim(c, SH.unpack(SH.pack(c))) > 0.99 && /^M[\d. L]+Z/.test(SH.svgPath(SH.outline(r.mask, r.w, r.h), r.w, r.h)));
    ok(`认图标：别的画法画的 ${Math.round((top1 / n) * 100)}% 认对；敢认的 ${Math.round((confOk / conf) * 100)}% 对（占 ${Math.round((conf / n) * 100)}%）；色块、乱线不乱认；形状码存取一样，轮廓画得出来`);
  }

  // ================= 3. 微信：认得 ≡、「设置」藏在里面 =================
  {
    const d = FD.create({ app: "wechat", glyphs: "line" }), dir = tmpDir(), pc = mkPc(d, dir), T = pc.tools({ look: null });
    const see = await by(T, "pc_see").run({});
    assert.ok(/菜单\/更多/.test(see.screen) && /截图\/剪切/.test(see.screen) && /关闭（[^）]*叉/.test(see.screen), "pc_see 里图标带着意思：\n" + see.screen.split("\n").slice(0, 6).join("\n"));
    assert.ok(/会录音 \/ 录像 \/ 截图/.test(see.screen), "有风险的图标说清楚");
    const f = await by(T, "pc_find").run({ what: "设置" }); await d.waitIdle();
    assert.ok(f.found && f.clicked && f.opened && /菜单/.test(f.opened.cn) && d.st.wsettings, "「设置」藏在 ≡ 里：点开找到、点了：" + JSON.stringify({ f: { found: f.found, note: f.note, opened: f.opened }, open: d.st.wsettings }));
    // 点 ≡ 冒出了菜单：「菜单」这个意思对上了（实践验证），记在经验本里
    const X = EXP.create({ dir: path.join(dir, "慧眼记忆", "经验") });
    pc.stop(); await new Promise((r) => setTimeout(r, 1700));
    const books = X.list().map((b) => b.app);
    const sm = X.summary(books.find((a) => /weixin/i.test(a)) || "Weixin");
    const menu = sm && sm.ico.find((i) => i.means === "menu");
    assert.ok(menu && menu.ev.menu && menu.ev.menu.ok >= 1 && sm.lang["icon:menu"] && sm.lang["icon:menu"].ok >= 1, "点 ≡ 冒出菜单：意思验证对了，记进经验本：" + JSON.stringify(sm && { ico: sm.ico.map((i) => [i.means, i.ev]), lang: sm.lang }));
    ok("微信：≡ 认出是菜单、剪刀是截图（说清楚会截屏）、右上角叉是关闭；找「设置」→ 屏幕上没有、常藏在 ≡ 里 → 点开找到、点开了设置窗口；点 ≡ 冒出菜单 = 意思对上，记进经验本");
  }

  // ================= 4. 鼠标移上去看看：提示就是它的名字；pc_explore 一次摸好几个 =================
  {
    const d = FD.create({ app: "wechat", glyphs: "line" }), pc = mkPc(d), T = pc.tools({ look: null });
    await by(T, "pc_see").run({});
    const S = pc.sight ? null : null; void S;
    // 侧栏的文件夹：形状不够把握（像邮件、像调节）——鼠标移上去看提示
    const folder = d.where((w) => w.name === "聊天文件");
    const see = await by(T, "pc_see").run({ find: "" });
    const idLine = see.screen.split("\n").find((l) => /左侧栏/.test(l)) || "";
    const ids = [...idLine.matchAll(/(\d+) \[图标\][^；]*@(\d+),(\d+)/g)].map((m) => ({ n: +m[1], x: (+m[2] / 1000) * 1920, y: (+m[3] / 1000) * 1080 }));
    const fid = ids.sort((p, q) => Math.hypot(p.x - folder.x, p.y - folder.y) - Math.hypot(q.x - folder.x, q.y - folder.y))[0];
    assert.ok(fid && Math.hypot(fid.x - folder.x, fid.y - folder.y) < 20, "找到侧栏文件夹图标的编号：" + JSON.stringify({ fid, folder }));
    const h = await by(T, "pc_hover").run({ n: fid.n });
    assert.ok(h.ok && h.tip === "聊天文件" && h.changed && /变亮/.test(h.how), "鼠标移上去：变亮（能点）、提示「聊天文件」：" + JSON.stringify(h));
    const see2 = await by(T, "pc_see").run({});
    assert.ok(/聊天文件/.test(see2.screen.split("\n").find((l) => /左侧栏/.test(l)) || ""), "看过提示以后它就叫「聊天文件」：\n" + see2.screen.split("\n").slice(0, 4).join("\n"));
    // pc_explore：一次摸几个认不准的图标
    const ex = await by(T, "pc_explore").run({ icons: 6 });
    const tips = ex.icons.filter((i) => i.tip).map((i) => i.tip);
    assert.ok(ex.ok && ex.icons.length >= 3 && tips.length >= 3 && /摸了 \d+ 个图标/.test(ex.struct), "pc_explore 摸了图标、读到提示：" + JSON.stringify(ex.icons));
    // 鼠标移上去那一块重看以后，侧栏里的图标还在（以前被整条侧栏「罩住」当成重复丢掉了），还带着学到的名字
    const side = pc.sight().world.list({ x: 300, y: 200, w: 60, h: 500 }).filter((e) => e.kind === "icon" && e.box.w >= 14);
    assert.ok(side.length >= 5 && side.filter((e) => e.label).length >= 4, "摸过以后侧栏图标都还在：" + side.map((e) => e.label || "?").join("、"));
    ok(`鼠标移上去看看：侧栏文件夹变亮（能点）、提示「聊天文件」，以后就叫这个名字；pc_explore 一次摸了 ${ex.icons.length} 个，读到 ${tips.length} 个提示（${tips.join("、")}）`);
  }

  // ================= 5. 实践验证：表情 → 冒出面板（对）；「前进」点了没反应（不对，记下来）=================
  {
    const d = FD.create({ app: "wechat", glyphs: "line" }), pc = mkPc(d), T = pc.tools({ look: null });
    await by(T, "pc_see").run({});
    // 表情：先移上去看提示（学会它叫「表情」），再点
    const emo = d.where((w) => w.name === "表情");
    const see = await by(T, "pc_see").run({});
    const m = [...see.screen.matchAll(/(\d+) \[图标\][^；]*@(\d+),(\d+)/g)].map((q) => ({ n: +q[1], x: (+q[2] / 1000) * 1920, y: (+q[3] / 1000) * 1080 })).sort((p, q) => Math.hypot(p.x - emo.x, p.y - emo.y) - Math.hypot(q.x - emo.x, q.y - emo.y))[0];
    await by(T, "pc_hover").run({ n: m.n });
    const c = await by(T, "pc_find").run({ what: "表情" }); await d.waitIdle();
    // 提示还挂在屏幕上：它是图标的名字条，不和图标抢「表情」这个名字
    assert.ok(pc.sight().world.list().some((e) => e.kind === "text" && e.tipOf === m.n), "提示标成了图标的名字条");
    assert.ok(c.clicked && d.st.emoji && c.icon && c.icon.ok && c.icon.means === "emoji", "点表情冒出面板：意思对上了：" + JSON.stringify({ icon: c.icon, note: c.note, emoji: d.st.emoji }));
    pc.stop();
    const k = FD.create({ glyphs: "line" }), pk = mkPc(k), TK = pk.tools({ look: null });
    await by(TK, "pc_see").run({});
    const fw = await by(TK, "pc_find").run({ what: "前进" }); await k.waitIdle();
    assert.ok(fw.clicked && fw.icon && fw.icon.ok === false && /结果不像/.test(fw.note), "点「前进」没反应：没对上，记下来：" + JSON.stringify({ icon: fw.icon, note: fw.note }));
    pk.stop();
    ok("实践验证：点「表情」冒出面板 → 意思对上；点「前进」画面没变 → 说「以为是前进，结果不像，记下了」");
  }

  // ================= 6. 有风险的图标点之前倒数 =================
  {
    const d = FD.create({ app: "wechat", glyphs: "line" }), pc = mkPc(d), T = pc.tools({ look: null });
    await by(T, "pc_see").run({});
    const r = await by(T, "pc_find").run({ what: "截图" }); await d.waitIdle();
    assert.ok(r.clicked && d.st.intents.some((e) => e.op === "show" && e.risky), "截图会截屏：点之前倒数（老师能拦）：" + JSON.stringify(d.st.intents.filter((e) => e.op === "show").map((e) => [e.label, e.risky])));
    pc.stop();
    ok("有风险的图标（截图会截屏）：说法里没写，也认出来、点之前倒数");
  }

  // ================= 6b. 粗笔画 / 实心的图标：形状拿不准时，先摸认不出的（移上去看提示），再找 =================
  {
    for (const [g, what, done] of [["bold", "设置", (d) => d.st.wsettings], ["solid", "截图", (d) => d.st.intents.some((e) => e.op === "show" && e.risky)]]) {
      const d = FD.create({ app: "wechat", glyphs: g }), pc = mkPc(d), T = pc.tools({ look: null });
      await by(T, "pc_see").run({});
      let f = await by(T, "pc_find").run({ what }); await d.waitIdle();
      if (!f.clicked) { const ex = await by(T, "pc_explore").run({ icons: 10 }); assert.ok(ex.icons.some((i) => i.tip === "更多") && ex.icons.some((i) => i.tip === "截图"), g + "：先摸认不出的（≡、剪刀）：" + JSON.stringify(ex.icons.map((i) => i.tip))); f = await by(T, "pc_find").run({ what }); await d.waitIdle(); }
      assert.ok(f.clicked && done(d), `${g} 画法的微信里找「${what}」：` + JSON.stringify({ note: f.note }));
      pc.stop();
    }
    // 实心的 ≡ 塞满了一个贴得很紧的框：照样抠得出笔画（不会把它自己当成有底色的按钮）
    const k = FD.create({ glyphs: "solid" }), img = await k.drv.frame(), m = k.where((w) => w.name === "主菜单" || w.tip === "主菜单");
    const g2 = m && SH.glyphOf(img, { x: Math.round(m.box.x), y: Math.round(m.box.y), w: Math.round(m.box.w), h: Math.round(m.box.h) });
    assert.ok(g2 && g2.n >= 20, "实心 ≡、框贴得紧：抠得出笔画");
    ok("粗笔画、实心的图标：先摸认不出的（≡、剪刀），提示一看就会；实心图标塞满框也抠得出笔画");
  }

  // ================= 7. 广告 =================
  {
    const d = FD.create({ glyphs: "line", ads: true }), pc = mkPc(d), T = pc.tools({ look: null });
    const see = await by(T, "pc_see").run({});
    assert.ok(/广告：广告（左上角写着「广告」），要关点 \d+ 号小 ×；里面的「立即领取」是广告的按钮，别点/.test(see.screen), "pc_see 说出广告、怎么关、哪个别点：\n" + see.screen.split("\n").filter((l) => /广告/.test(l)).join("\n"));
    const no = await by(T, "pc_find").run({ what: "立即领取" }); await d.waitIdle();
    assert.ok(no.refused && /在广告里/.test(no.note) && d.st.page === "home" && !d.st.adClicks, "广告里的不点：" + JSON.stringify({ note: no.note, page: d.st.page }));
    const cl = await by(T, "pc_find").run({ what: "关闭广告" }); await d.waitIdle();
    assert.ok(cl.clicked && d.st.adClosed, "要关就点它的小 ×：" + JSON.stringify({ note: cl.note, closed: d.st.adClosed }));
    pc.stop();
    // 实心画法的小 ×（墨迹只有 8 像素见方）也认得出；认不出广告自己的 × 时，不会退回去点窗口的 ×
    { const ds = FD.create({ glyphs: "solid", ads: true }), ps = mkPc(ds), TS = ps.tools({ look: null });
      await by(TS, "pc_see").run({}); const r = await by(TS, "pc_find").run({ what: "关闭广告" }); await ds.waitIdle();
      assert.ok(r.clicked && ds.st.adClosed && !ds.st.adClicks, "实心画法：点了广告自己的 ×：" + r.note); ps.stop(); }
    { const ADS = require("../core/sight-ads"), orig = ADS.find; ADS.find = (...q) => orig(...q).map((a) => ({ ...a, close: null, skip: null }));
      try { const dn = FD.create({ glyphs: "line", ads: true }), pn = mkPc(dn), TN = pn.tools({ look: null }); await by(TN, "pc_see").run({}); const n0 = dn.st.clicks.length;
        const r = await by(TN, "pc_find").run({ what: "关闭广告" }); await dn.waitIdle();
        assert.ok(!r.clicked && dn.st.clicks.length === n0 && /没认出它自己的关闭按钮/.test(r.note), "认不出广告的 ×：不点、说清楚：" + r.note); pn.stop(); }
      finally { ADS.find = orig; } }
    const d2 = FD.create({ glyphs: "line", adPopup: true }), pc2 = mkPc(d2), T2 = pc2.tools({ look: null });
    const see2 = await by(T2, "pc_see").run({});
    assert.ok(/弹窗 \/ 开屏广告（写着「跳过/.test(see2.screen), "开屏广告认得出：\n" + see2.screen.split("\n").filter((l) => /广告/.test(l)).join("\n"));
    const sk = await by(T2, "pc_find").run({ what: "跳过" }); await d2.waitIdle();
    assert.ok(sk.clicked && !d2.st.adPop && !d2.st.adClicks, "开屏广告点「跳过」关掉，没点进广告：" + JSON.stringify({ note: sk.note, pop: d2.st.adPop }));
    pc2.stop();
    ok("广告：认出横幅（角上写着「广告」）、说清楚怎么关、「立即领取」是广告按钮；点广告里的被拦住；「关闭广告」点了它的小 ×；开屏广告点「跳过」关掉");
  }

  // ================= 8. 画回去对照 =================
  {
    const d = FD.create({ app: "wechat", glyphs: "line" }), s = SIGHT.create({ driver: d.drv, dir: tmpDir() });
    await s.perceive();
    const rd = s.redraw({ fresh: true });
    assert.ok(rd.check.score >= 0.95 && rd.scene.counts.icons >= 10 && rd.scene.counts.texts >= 8, "看懂的画得像：" + JSON.stringify({ score: rd.check.score, counts: rd.scene.counts, misses: rd.check.misses }));
    const svg = require("../core/sight-redraw").svg(rd.scene, { miss: rd.check });
    assert.ok(/<svg[^>]+viewBox="300 150 1200 750"/.test(svg) && (svg.match(/<path /g) || []).length >= 10 && /能打字/.test(svg) && /菜单\/更多|菜单/.test(svg), "SVG 里有图标轮廓、结构、意思");
    const k = FD.create({ glyphs: "line", photo: true }), sk = SIGHT.create({ driver: k.drv, dir: tmpDir() });
    await sk.perceive();
    const rk = sk.redraw({ fresh: true }), pic = rk.check.misses.find((m) => m.kind === "picture");
    assert.ok(pic && pic.x <= 515 && pic.x + pic.w >= 805 && pic.y <= 635 && pic.y + pic.h >= 755 && rk.check.misses.filter((m) => m.cells >= 6).length === 1, "认不出的图被圈出来（只圈它）：" + JSON.stringify(rk.check.misses));
    const see = await sk.see();
    assert.ok(/画回去对照：像 \d+%；没看懂：.*像是一张图片/.test(see.text), "pc_see 里也说：" + see.text.split("\n").slice(-1)[0]);
    // 经验地图：它眼里的这一屏、规矩、学到的图标
    const pc = mkPc(d);
    const red = await pc.expMap("redraw", {});
    assert.ok(red && red.ok && /<svg/.test(red.svg) && /^data:image\/png;base64,/.test(red.shot) && red.score >= 0.9 && red.icons.length >= 10, "经验地图拿得到 SVG、截图和分数：" + JSON.stringify(red && { ok: red.ok, score: red.score, icons: red.icons && red.icons.length, note: red.note }));
    const lg = await pc.expMap("lang", {});
    assert.ok(lg.rules.length >= 90 && lg.rules.find((r) => r.key === "icon:settings").svg.includes("<polygon") && /电脑的潜在语言/.test(lg.handbook));
    pc.stop();
    ok(`画回去对照：微信画得像 ${Math.round(rd.check.score * 100)}%（${rd.scene.counts.icons} 个图标照轮廓画、${rd.scene.counts.texts} 段字）；认不出的图被圈出来、说「像是一张图片」；经验地图拿得到 SVG + 截图 + 规矩`);
  }

  // ================= 9. 分享只交形状码和次数；可以整个关掉 =================
  {
    const X = EXP.create({ dir: tmpDir() }), r = SH.rasterOps(LANG.ICON.emoji.draw, 2.3), c = SH.codeOf(r.mask, r.w, r.h);
    X.iconNote({ app: "Weixin", code: c, means: "emoji", how: "tip", tip: "表情包和收藏" }); X.iconNote({ app: "Weixin", code: c, means: "emoji", ok: true });
    X.iconNote({ app: "Weixin", code: c, means: "名:张三的头像", how: "tip", tip: "张三的头像" });
    X.langNote({ app: "Weixin", rule: "icon:emoji", ok: true });
    const sh = JSON.stringify(X.share("Weixin"));
    assert.ok(/"ico"/.test(sh) && !/张三|表情包/.test(sh) && /"icon:emoji"/.test(sh), "分享里有形状码和次数，没有提示里的字：" + sh.slice(0, 200));
    const Y = EXP.create({ dir: tmpDir() }); Y.adopt(JSON.parse(sh));
    assert.ok(Y.iconOf({ app: "Weixin", code: c }).means === "emoji" && Y.iconAny({ app: "QQ", code: c }) === null, "别的电脑拿到当参考（打折），没亲眼验证过的不往别的软件迁移");
    const d = FD.create({ app: "wechat", glyphs: "line" }), s = SIGHT.create({ driver: d.drv, dir: tmpDir(), lang: false });
    await s.perceive();
    assert.ok(!s.world.list().some((e) => e.how && String(e.how).startsWith("icon:")), "关掉潜在语言：不起名字");
    ok("分享只交形状码、轮廓和次数（提示里的字、软件自己起的名字不交）；别的电脑拿到打折用；可以整个关掉");
  }

  finished = true;
  console.log("潜在语言：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
