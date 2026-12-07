"use strict";
// 场面（core/sight-scene.js）+ 预测下一屏、看老师做（core/exp.js 的 predict / demo，接进 core/pc.js、core/hand.js）
//   · 弹窗挡着：背后整片按同一个比例变暗 → 认出罩子和弹窗；换页、鼠标移上去的高亮不算；白罩也认；罩子底下内容变了弹窗还在也认得
//   · 字的颜色：灰字 / 蓝字（正在放的）/ 正常；同一列里有灰有不灰才点出来
//   · 假酷狗：点灰色的歌弹「歌曲暂无音源」→ 看屏幕先说弹窗、背后的不给编号；点背后被拦下、告诉关闭是几号；
//     关掉两次以后，第三首灰的点之前就知道会白跑、先不点，给同一列里不灰的；点完说清是什么局面；按 Esc 关掉也算
//   · 老师接手：老师关掉弹窗、自己双击一首能放的 → 每一下记进经验库（老师的分量），整串记成路线，下次在这个界面提醒
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const SC = require("../core/sight-scene");
const R = require("../core/raster");
const EXP = require("../core/exp");
const PC = require("../core/pc");
const FD = require("./fake-desktop");

const ok = (m) => console.log("✓ " + m);
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "scene-"));
const by = (T, n) => T.find((t) => t.name === n);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(20); } return !!(await fn()); };
const near = (a, b, tol) => Math.abs(a - b) <= tol;
const covers = (r, b, pad = 0) => b.x >= r.x - pad && b.y >= r.y - pad && b.x + b.w <= r.x + r.w + pad && b.y + b.h <= r.y + r.h + pad;
// 没跑完进程就自己退了（有东西在等一个永远不会来的事）：算没通过
process.on("exit", (c) => { if (!c) { console.error("✗ 测试没跑完进程就退出了"); process.exitCode = 1; } });

(async () => {
  // ================= 罩子：按同一个比例变暗 =================
  {
    const d = FD.create({ gray: ["告白气球", "晴天"] });
    d.st.page = "results"; d.st.results = FD.SONGS.slice(); d.st.playing = FD.SONGS[2];
    const A = d.render();
    d.st.modal = { title: "歌曲暂无音源", sub: "暂时听不了这首歌", btn: "查看歌曲评论" };
    const B = d.render();
    const gA = SC.grid(A), gB = SC.grid(B), W = d.WIN;
    const s = SC.scrim(gA, gB, W);
    assert.ok(s && s.mode === "dark" && near(s.k, 0.55, 0.06), "认出黑罩、比例约 0.55：" + JSON.stringify(s && { mode: s.mode, k: s.k }));
    const want = { x: W.x + 180, y: W.y + 60, w: W.w - 180, h: W.h - 130 };
    assert.ok(near(s.rect.x, want.x, 40) && near(s.rect.y, want.y, 40) && near(s.rect.x + s.rect.w, want.x + want.w, 40) && near(s.rect.y + s.rect.h, want.y + want.h, 40), "罩子只盖右边内容区（侧边栏、播放条不算）：" + JSON.stringify(s.rect));
    const pw = d.layout().find((w) => w.kind === "panel" && w.w === 440);
    assert.ok(s.panel && covers(s.panel, pw, 34) && s.panel.w < pw.w + 80 && s.panel.h < pw.h + 80, "弹窗本身也框出来了：" + JSON.stringify({ panel: s.panel, real: { x: pw.x, y: pw.y, w: pw.w, h: pw.h } }));
    const rp = SC.refine(B, s.panel, gB.tile);
    assert.ok(near(rp.x, pw.x, 2) && near(rp.y, pw.y, 2) && near(rp.w, pw.w, 3) && near(rp.h, pw.h, 3), "弹窗的边按像素对准了：" + JSON.stringify({ rp, real: { x: pw.x, y: pw.y, w: pw.w, h: pw.h } }));
    // 罩子还在：罩子底下的列表换了（弹窗还是原样）也认得；关掉就不在了
    d.st.results = FD.SONGS.slice().reverse();
    assert.ok(SC.still(s, SC.grid(d.render()), gA), "罩子底下内容变了，弹窗还在：还算挡着");
    d.st.modal = null;
    assert.ok(!SC.still(s, SC.grid(d.render()), gA), "关掉以后：不挡了");
    // 不是罩子：换一页、搜索框亮起来、换一首歌放
    d.st.results = FD.SONGS.slice(); const g0 = SC.grid(d.render());
    d.st.page = "settings"; assert.equal(SC.scrim(g0, SC.grid(d.render()), W), null, "换了一页不是罩子");
    d.st.page = "results"; d.st.focused = true; assert.equal(SC.scrim(g0, SC.grid(d.render()), W), null, "搜索框亮起来（一小块）不是罩子");
    d.st.focused = false; d.st.playing = FD.SONGS[5]; assert.equal(SC.scrim(g0, SC.grid(d.render()), W), null, "换一首歌放（底下播放条、两行字变色）不是罩子");
    // 白罩（深色界面上盖一层半透明的白，中间一个深色的框）
    const mk = (on) => { const im = R.make(1280, 720, [40, 44, 52]); for (let i = 0; i < 30; i++) R.fill(im, 100 + (i % 6) * 180, 80 + Math.floor(i / 6) * 120, 120, 6, [200, 200, 210]); if (on) { R.fill(im, 0, 0, 1280, 720, [255, 255, 255], 0.5); R.fill(im, 440, 260, 400, 200, [30, 30, 36]); } return im; };
    const sw = SC.scrim(SC.grid(mk(false)), SC.grid(mk(true)), null);
    assert.ok(sw && sw.mode === "light" && near(sw.k, 0.5, 0.06) && sw.panel && covers(sw.panel, { x: 440, y: 260, w: 400, h: 200 }, 34), "白罩也认得：" + JSON.stringify(sw && { mode: sw.mode, k: sw.k, panel: sw.panel }));
    // 一整片空白的页面整体变暗、又没有弹窗（换成深色的空页面）：不算罩子
    const blank = (v) => R.make(1280, 720, [v, v, v]);
    assert.equal(SC.scrim(SC.grid(blank(240)), SC.grid(blank(130)), null), null, "空白页面整体变暗、没有弹窗：不算罩子");
    ok("罩子：右边内容区整片按同一个比例变暗 → 认出罩子（只盖那一块）和弹窗；罩子底下换了内容还认得、关掉就不算；换页、一小块亮起来、换歌都不是罩子；白罩也认得");
  }

  // ================= 字的颜色 =================
  {
    const d = FD.create({ gray: ["告白气球", "晴天"] });
    d.st.page = "results"; d.st.results = FD.SONGS.slice(); d.st.playing = FD.SONGS[2];
    const img = d.render();
    const els = d.layout().filter((w) => w.kind === "text").map((w, i) => ({ id: i + 1, kind: "text", label: w.text, box: { x: w.x, y: w.y, w: d.textW(w.text, w.size), h: w.size } }));
    const st = SC.tones(img, els, d.WIN);
    const t = (name) => els.find((e) => e.label === name);
    assert.ok(t("告白气球").tone === "gray" && t("晴天").tone === "gray", "没音源的歌名是灰字：" + JSON.stringify([t("告白气球").ink, st]));
    assert.ok(t("稻香").tone === "color" && t("稻香").hue === "蓝", "正在放的歌名是蓝字：" + JSON.stringify(t("稻香").ink));
    assert.ok(t("七里香").tone === "" && t("周杰伦") && t("周杰伦").tone === "", "能放的歌名、歌手名是正常的字");
    assert.ok(t("告白气球").toneNote && t("稻香").toneNote && !t("周杰伦").toneNote, "歌名那一列有灰有不灰：灰的、蓝的点出来；歌手那一列都一样，不说");
    ok("字的颜色：没音源的歌名是灰字、正在放的是蓝字、别的是正常的字；同一列里有灰有不灰才点出来");
  }

  // ================= 经验库：预测下一屏（举一反三、白跑、分享、认得出的弹窗、老师判） =================
  {
    const X = EXP.create({ dir: tmpDir() }), win = { x: 100, y: 100, w: 1000, h: 800 };
    const el = (label, i, tone) => ({ label, kind: "text", tone, toneNote: !!tone, box: { x: 300, y: 260 + i * 40, w: 30 + label.length * 15, h: 16 } });   // 和看屏幕时一样：灰的歌名比同一列别的灰（toneNote）
    const close = { label: "×", kind: "text", box: { x: 760, y: 420, w: 14, h: 16 }, closeGuess: true };
    for (const [i, name] of ["晴天", "告白气球"].entries()) {
      X.outcome({ app: "KuGou", win, el: el(name, i, "gray"), act: "double", changed: true, res: "overlay", say: "歌曲暂无音源" });
      X.outcome({ app: "KuGou", win, el: close, changed: true, res: "closed" });
    }
    const p = X.predict({ app: "KuGou", win, el: el("以父之名", 5, "gray") });
    assert.ok(p && p.res === "overlay" && p.via === "class" && p.detour >= 0.6 && p.seen >= 2 && p.say === "歌曲暂无音源" && /比旁边灰/.test(p.why), "没点过的灰歌：按一类预测会弹「歌曲暂无音源」、白跑：" + JSON.stringify(p));
    assert.equal(X.predict({ app: "KuGou", win, el: el("七里香", 3, "") }), null, "不灰的那一类没见过：不乱猜");
    X.outcome({ app: "KuGou", win, el: el("七里香", 3, ""), act: "double", changed: true, res: "away" });
    X.outcome({ app: "KuGou", win, el: el("稻香", 4, ""), act: "double", changed: true, res: "away" });
    const q2 = X.predict({ app: "KuGou", win, el: el("青花瓷", 6, "") });
    assert.ok(q2 && q2.res === "away" && q2.detour === 0, "不灰的歌：点了别处会变（播放条）：" + JSON.stringify(q2));
    // 分享：只交种类、颜色、第几列和次数，弹框的字只留界面上那种短字；别的电脑收到打对折、拦不住人
    const sh = X.share("KuGou"), ck = Object.keys(sh.cls).find((k) => k.startsWith("text|dim"));
    assert.ok(ck && sh.cls[ck].say === "歌曲暂无音源" && sh.cls[ck].detour === 2 && !/晴天|告白气球|七里香/.test(JSON.stringify(sh.cls)), "分享的是一类的结构，不带歌名：" + JSON.stringify(sh.cls));
    const Y = EXP.create({ dir: tmpDir() }); Y.adopt(sh);
    const py = Y.predict({ app: "KuGou", win, el: el("搁浅", 7, "gray") });
    assert.ok(py && py.res === "overlay" && py.seen < 2 && py.local === 0, "别的电脑分享来的：能猜，但只算一半，不够拦：" + JSON.stringify(py));
    // 很多台电脑都这么说（分享来的次数很多）：看屏幕时能提醒，但本机一次没见过就不拦（软件版本、设置可能不一样）
    const Z = EXP.create({ dir: tmpDir() }); Z.adopt({ ...sh, cls: { [ck]: { res: { overlay: 20 }, ov: 20, detour: 20, say: "歌曲暂无音源" } } });
    const pz = Z.predict({ app: "KuGou", win, el: el("搁浅", 7, "gray") });
    assert.ok(pz && pz.seen >= 2 && pz.local === 0 && /歌曲暂无音源/.test(Z.hint({ app: "KuGou", win, el: el("搁浅", 7, "gray") })), "分享来的多：能提醒，本机没见过（local=0），pc.js 不拦：" + JSON.stringify(pz));
    // 老师在经验地图上说「不对」：这一类整个忘掉（东西自己点过的还在）
    assert.ok(X.audit("KuGou").some((a) => a.kind === "predict" && a.key === ck), "举一反三学来的放进「需要你看一眼」");
    X.verdict({ app: "KuGou", key: ck, ok: false });
    const p2 = X.predict({ app: "KuGou", win, el: el("以父之名", 5, "gray") });
    assert.ok(!p2 || p2.via === "this" || p2.seen < 2, "老师说不对：没点过的灰歌不再按这一类拦：" + JSON.stringify(p2));
    assert.ok(X.predict({ app: "KuGou", win, el: el("晴天", 0, "gray") }).res === "overlay", "点过的那首自己的经验还在");
    // 认得出的弹窗：这一眼没看到变暗的过程，但弹窗里的字都在原来的位置 → 按记下的位置还原
    const bg = [{ label: "搜索结果", kind: "text", box: { x: 300, y: 180, w: 80, h: 20 } }, { label: "播放全部", kind: "button", box: { x: 900, y: 176, w: 96, h: 30 } }, { label: "歌曲", kind: "text", box: { x: 300, y: 230, w: 30, h: 13 } }];
    const pan = [{ label: "歌曲暂无音源", kind: "text", box: { x: 520, y: 440, w: 108, h: 18 }, inPanel: true }, { label: "查看歌曲评论", kind: "button", box: { x: 520, y: 530, w: 368, h: 40 }, inPanel: true }, { ...close, inPanel: true }];
    X.observe({ app: "QQMusic", win, els: bg });
    X.observe({ app: "QQMusic", win, els: [...bg, ...pan], overlay: { panel: { x: 480, y: 400, w: 440, h: 200 }, rect: { x: 280, y: 160, w: 820, h: 620 }, k: 0.55, mode: "dark", say: "歌曲暂无音源" } });
    const ko = X.knownOverlay({ app: "QQMusic", win, els: [...bg, ...pan].map((e) => ({ ...e, inPanel: undefined })) });
    assert.ok(ko && near(ko.panel.x, 480, 2) && near(ko.panel.w, 440, 2) && ko.say === "歌曲暂无音源", "认得出的弹窗：按记下的位置还原：" + JSON.stringify(ko));
    assert.equal(X.knownOverlay({ app: "QQMusic", win, els: bg }), null, "弹窗里的东西不在：不乱认");
    ok("经验库：没点过的灰歌按一类预测会弹框、白跑；不灰的没见过不乱猜；分享只带结构、别的电脑收到只算一半；老师说不对整类忘掉；见过的弹窗下次直接认得");
  }

  // ================= 假酷狗上整条走：弹窗、拦下、预测、Esc =================
  const work = tmpDir();
  const mkPc = (d) => PC.create({ driver: d.drv, workdir: work, rng: () => 0.5, sight: true, debugFind: false });
  const nOf = (screen, name) => { const m = screen.match(new RegExp("(\\d+) \\[字\\] " + name.replace(/[()]/g, "\\$&") + "(?=（| @)")); return m ? +m[1] : null; };
  const d = FD.create({ gray: ["告白气球", "晴天", "夜曲", "搁浅"], extraSongs: [["告白气球 (变速)", "金生", "告白气球", "02:09"]] });
  const pc = mkPc(d), T = pc.tools({ look: null });
  await by(T, "pc_find").run({ what: "搜索框" }); await by(T, "pc_type").run({ text: "告白气球", enter: true }); await d.waitIdle();
  d.st.focused = false; await d.waitIdle();
  let see = await by(T, "pc_see").run({});
  assert.ok(/告白气球（灰字/.test(see.screen) && /告白气球 \( 变速 \)/.test(see.screen), "看屏幕：灰的歌名标出来了：\n" + see.screen);
  // 1) 第一次点灰的：弹框，说清是什么局面
  let r = await by(T, "pc_click").run({ n: nOf(see.screen, "告白气球"), double: true }); await d.waitIdle();
  assert.ok(d.st.modal && r.result === "overlay" && /弹出一个框：「歌曲暂无音源」/.test(r.note) && /关闭是 \d+ 号/.test(r.note), "点了弹框：说清弹了什么、关闭是几号：" + JSON.stringify(r));
  see = await by(T, "pc_see").run({});
  assert.ok(/⚠ 有个弹窗挡着/.test(see.screen) && /弹窗里：.*歌曲暂无音源/.test(see.screen) && /背后（被挡着，没编号）：/.test(see.screen), "看屏幕先说弹窗，背后的只列字：\n" + see.screen);
  assert.ok(!/\d+ \[字\] 七里香/.test(see.screen), "背后的歌不给编号");
  // 2) 老毛病：去点背后的歌 → 拦下，告诉关闭是几号
  const before0 = d.st.blockedClicks;
  r = await by(T, "pc_click").run({ x: Math.round(((d.where((w) => w.kind === "text" && w.text === "七里香").x) / FD.W) * 1000), y: Math.round(((d.where((w) => w.kind === "text" && w.text === "七里香").y) / FD.H) * 1000), double: true });
  assert.ok(r.refused && /被弹窗挡着/.test(r.note) && /关闭是 \d+ 号/.test(r.note) && d.st.blockedClicks === before0, "点背后被挡着的：没点，说清先关弹窗、关闭是几号：" + JSON.stringify(r));
  const closeN = +/关闭是 (\d+) 号/.exec(r.note)[1];
  r = await by(T, "pc_click").run({ n: closeN }); await d.waitIdle();
  assert.ok(!d.st.modal && r.result === "closed", "点关闭：弹窗关掉，回到原来那一页：" + JSON.stringify(r));
  // 3) 第二首灰的：还是弹框；这回按 Esc 关掉
  see = await by(T, "pc_see").run({});
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "晴天"), double: true }); await d.waitIdle();
  assert.ok(d.st.modal && r.result === "overlay", "第二首灰的也弹框");
  r = await by(T, "pc_keys").run({ keys: "esc" }); await d.waitIdle();
  assert.ok(!d.st.modal && /弹窗关掉了/.test(r.note || ""), "按 Esc 关掉：看出来关了：" + JSON.stringify(r));
  // 4) 第三首灰的：点之前就知道会白跑 → 先不点，给同一列里不灰的
  see = await by(T, "pc_see").run({});
  assert.ok(/夜曲（灰字，[^）]*点了多半弹「歌曲暂无音源」、白跑/.test(see.screen), "看屏幕：没点过的灰歌也标出「点了多半弹框、白跑」：\n" + see.screen);
  assert.ok(see.experience && see.experience.some((x) => /比旁边灰的列表里的字.*会弹「歌曲暂无音源」/.test(x)), "经验里说：这个软件里点灰色的歌名会弹框：" + JSON.stringify(see.experience));
  const m0 = d.st.modals;
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "夜曲"), double: true }); await d.waitIdle();
  assert.ok(r.refused && /先没点/.test(r.note) && /告白气球 \( 变速 \)|七里香|稻香/.test(r.note) && d.st.modals === m0, "第三首灰的：先没点，给了同一列里不灰的：" + JSON.stringify(r));
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "告白气球 ( 变速 )") || nOf(see.screen, "七里香"), double: true }); await d.waitIdle();
  assert.ok(d.st.playing && !d.st.modal && r.result === "away", "换一首不灰的：放起来了（底下播放条变了）：" + JSON.stringify(r));
  // 5) 一定要点灰的：force
  see = await by(T, "pc_see").run({});
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "夜曲"), double: true, force: true }); await d.waitIdle();
  assert.ok(d.st.modal && r.result === "overlay" && /和经验预料的一样/.test(r.note), "force 了就点；点完核对：和预料的一样：" + JSON.stringify(r));
  await by(T, "pc_keys").run({ keys: "esc" }); await d.waitIdle();
  ok("假酷狗：点灰色的歌弹「歌曲暂无音源」→ 说清局面和关闭是几号；看屏幕先说弹窗、背后不给编号；点背后被拦下；关掉（点 × / 按 Esc）两次以后，没点过的第三首灰的点之前就知道白跑、先不点，给不灰的；force 照点，点完核对和预料的一样");

  // ================= 看老师做 =================
  {
    const q = FD.create({ gray: ["告白气球", "晴天"], extraSongs: [["告白气球 (变速)", "金生", "告白气球", "02:09"]] });
    const pq = PC.create({ driver: q.drv, workdir: tmpDir(), rng: () => 0.5, sight: true, debugFind: false, lead: { idle: 600 } });
    const TQ = pq.tools({ look: null });
    await by(TQ, "pc_find").run({ what: "搜索框" }); await by(TQ, "pc_type").run({ text: "告白气球", enter: true }); await q.waitIdle();
    q.st.focused = false; await q.waitIdle();
    let sq = await by(TQ, "pc_see").run({});
    await by(TQ, "pc_click").run({ n: nOf(sq.screen, "告白气球"), double: true }); await q.waitIdle();
    assert.ok(q.st.modal, "捞小智点了灰的，弹框了");
    sq = await by(TQ, "pc_see").run({});
    // 捞小智正要点背后的歌（老毛病，力气大点：force），老师看不下去，接手：点 × 关掉，双击能放的那首
    const tgt = q.where((w) => w.kind === "text" && w.text === "告白气球 (变速)");
    const xBtn = (() => { const ws = q.layout().filter((w) => w.kind === "text" && w.text === "×"), w = ws[ws.length - 1]; return { x: w.x + q.textW(w.text, w.size) / 2, y: w.y + w.size / 2 }; })();   // 弹窗上的 ×（标题栏上还有一个）
    const P = (p) => ({ x: p.x / (FD.W - 1), y: p.y / (FD.H - 1) });
    const job = by(TQ, "pc_click").run({ x: Math.round(P(tgt).x * 1000), y: Math.round(P(tgt).y * 1000), double: true, force: true });
    await until(() => q.st.intents.length > 0 || q.st.inputs > 0, 2000);
    q.user({ k: "d", ...P(xBtn) }); await sleep(30); await q.waitIdle(); await sleep(450);
    q.user({ k: "d", ...P(tgt) }); q.user({ k: "d", ...P(tgt), double: true }); await sleep(30); await q.waitIdle();
    const rr = await job;
    assert.ok(rr.interrupted && rr.watched && /点「×」 → 双击「告白气球 ?\(? ?变速 ?\)?」/.test(rr.watched), "老师接手：看老师做了一遍，记下来了：" + JSON.stringify(rr));
    assert.ok(q.st.playing && q.st.playing[0] === "告白气球 (变速)", "老师双击的那首放起来了");
    // 下次在同一个界面（又弹出这个框）：提醒「上次老师在这里是这么做的」
    await by(TQ, "pc_keys").run({ keys: "esc" }); await q.waitIdle();
    sq = await by(TQ, "pc_see").run({});
    await by(TQ, "pc_click").run({ n: nOf(sq.screen, "晴天"), double: true }); await q.waitIdle();
    sq = await by(TQ, "pc_see").run({});
    assert.ok(sq.experience && sq.experience.some((x) => /上次在这个界面，老师是这么做的：点「×」/.test(x)), "下次又弹这个框：提醒老师上次是怎么做的：" + JSON.stringify(sq.experience));
    assert.ok(/×（像是关闭，老师点过）|×（像是关闭）/.test(sq.screen), "老师点过的 × 标出来了：\n" + sq.screen);
    ok("看老师做：老师接手，关掉弹窗、双击能放的那首 → 每一下连同在哪个界面记进经验库，整串记成路线；下次又到这个弹窗，提醒「上次老师在这里是这么做的」");
    // 操控台上「我来操作」：没在动手也照样看老师做；「还给捞小智」时记下来、说一句学到了什么
    const kit = pq.laneKit({ look: null }), lane = { id: "a", app: "酷狗", todo: "放一首告白气球" };
    await by(TQ, "pc_keys").run({ keys: "esc" }); await q.waitIdle();
    sq = await by(TQ, "pc_see").run({});
    await by(TQ, "pc_click").run({ n: nOf(sq.screen, "晴天"), double: true, force: true }); await q.waitIdle();
    assert.ok(q.st.modal, "又弹框了");
    assert.ok(await kit.teach(lane, true), "我来操作：开始看老师做");
    const x2 = (() => { const ws = q.layout().filter((w) => w.kind === "text" && w.text === "×"), w = ws[ws.length - 1]; return { x: w.x + q.textW(w.text, w.size) / 2, y: w.y + w.size / 2 }; })();
    const qx = q.where((w) => w.kind === "text" && w.text === "七里香");
    q.user({ k: "d", ...P(x2) }); await sleep(30); await q.waitIdle(); await sleep(450);
    q.user({ k: "d", ...P(qx) }); q.user({ k: "d", ...P(qx), double: true }); await sleep(30); await q.waitIdle(); await sleep(450);
    const said = await kit.teach(lane, false);
    assert.ok(/看你做了一遍，记下来了：点「×」 → 双击「七里香」/.test(said || "") && q.st.playing && q.st.playing[0] === "七里香", "还给捞小智：记下来了：" + said);
    const sm = await pq.expMap("summary", { app: "KuGou" });
    assert.ok(sm.routes.length >= 2 && sm.els.some((e) => e.name === "七里香" && e.tch >= 1), "两次示范都记成路线，老师点过的东西有记号");
    ok("操控台「我来操作」：没在动手也照样看老师做；「还给捞小智」时记成路线、说一句学到了什么");
  }

  console.log("场面和预测：全部通过");
  process.removeAllListeners("exit"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
