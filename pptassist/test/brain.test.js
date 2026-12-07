// 大脑（core/brain.js）：和模型说紧凑的机器语言；手：走过去、停一下再按；预览框画的就是要点的
//   1. 一屏：按片、按阅读顺序，列表一行一组、表头一组；不给坐标；比旁边灰的标 ~（行上也标）；比整屏的 pc_see 短得多
//   2. 只说变化；#编号挪了地方照样点得到；一段程序一口气做完；卡住了说停在哪一步
//   3. 看不清的主动凑近看（没字、认不准的图标，鼠标移上去看提示，看过记住）；z #编号 凑近看
//   4. 点过两首灰的歌都没音源：没点过的灰歌标出「点了多半弹…」，不灰的、整列都灰的行号不标（不写死「灰 = 不能放」）
//   5. 手：光标沿路线走过去，到了停一下再按；走到一半目标挪了，剩下的路线改走到新位置，预览框跟着挪
//   6. 点之前核对：要点的真挪了跟过去；鼠标停在行上歌名被挡掉半截还认得；没了不拿别处本来就在的同名东西顶替（搜索框里的字 ≠ 列表里那首，「晴天」≠「晴天 (Live)」）
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("./fake-desktop"), BRAIN = require("../core/brain"), HAND = require("../core/hand");
const ok = (m) => console.log("✓ " + m);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "brain-"));
const mk = (opt = {}, po = {}) => { const d = FD.create({ mind: false, ...opt }); const pc = PC.create({ driver: d.drv, workdir: po.dir || tmp(), rng: () => 0.5, sight: true, debugFind: false, ...po }); const T = pc.tools({ look: null }); return { d, pc, go: (a) => T.find((t) => t.name === "pc_do").run(a), T }; };
const idOf = (text, label) => { const m = new RegExp("#(\\d+)[a-zA-Z]* " + label + "(?=[~%*^!…, \\]→]|$)", "m").exec(text); return m ? +m[1] : null; };

(async () => {
  // ---------- 1. 一屏 ----------
  {
    const { d, pc, go, T } = mk({ gray: ["晴天", "夜曲"] }, { leanIn: false });
    d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = FD.SONGS.slice(); await d.waitIdle();
    const r = await go({}), s = r.forModel;
    assert.ok(/^@酷狗音乐/.test(s) && /hdr\[#\d+ 歌曲~?, #\d+ 歌手, #\d+ 专辑, #\d+ 时长\]/.test(s), "表头一组：\n" + s);
    assert.ok(/r1~\[[^\]]*晴天~/.test(s) && /r2\[[^\]]*七里香[^\]]*\]/.test(s) && !/r2~/.test(s), "列表一行一组；比旁边灰的歌名标 ~，行上也标：\n" + s);
    assert.ok(!/@\d+,\d+/.test(s), "不给坐标（位置本机记着，模型只说编号）");
    const old = String((await T.find((t) => t.name === "pc_see").run({})).screen);
    assert.ok(s.length < old.length * 0.75, `比 pc_see 短：${s.length} 对 ${old.length} 字`);
    ok(`一屏：表头、列表一行一组、比旁边灰的标 ~（行上也标）、不给坐标；${s.length} 字（同一屏 pc_see ${old.length} 字）`);
    pc.stop();
  }
  // 一段 scene 单独看：弹窗先说、背后的不列；广告里的标 AD
  {
    const W = { x: 0, y: 0, w: 1000, h: 800 }, box = (x, y) => ({ x, y, w: 60, h: 20 });
    const sc = BRAIN.scene({ base: W, title: "X", els: [{ id: 1, kind: "button", label: "确定", box: box(400, 400), inPanel: true }, { id: 2, kind: "text", label: "背后的字", box: box(100, 300), blocked: true }, { id: 3, kind: "button", label: "立即领取", box: box(800, 600), inAd: true }], overlay: { say: "要保存吗" } });
    assert.ok(/^! 弹窗 "要保存吗"（背后点不了，挡着 1 个）/m.test(sc.text) && /#1b 确定/.test(sc.text) && !/背后的字/.test(sc.text), sc.text);
    const sc2 = BRAIN.scene({ base: W, title: "X", els: [{ id: 3, kind: "button", label: "立即领取", box: box(800, 600), inAd: true }] });
    assert.ok(/#3b 立即领取 AD/.test(sc2.text), sc2.text);
    ok("弹窗挡着：先说弹窗、背后的不给编号；广告里的标 AD");
  }

  // ---------- 2. 变化、编号、一段程序 ----------
  {
    const { d, pc, go } = mk({ app: "wechat" }, { leanIn: false });
    const s0 = (await go({})).forModel;
    let r = await go({ steps: "w 0.1s" });
    assert.ok(/^ok 1\/1/.test(r.forModel) && /= 没变$/.test(r.forModel), "没变就说没变：\n" + r.forModel);
    // 一段程序：搜李四、打开、发一句话，等它出现
    r = await go({ steps: 't "李四" in T2 enter; w +"李四"; t "下午三点开会" in T1 enter => +"下午三点开会"' });
    assert.ok(r.ok && r.done === 3 && d.st.chat === "李四" && d.st.chats["李四"].slice(-1)[0].text === "下午三点开会", "一段程序做完三步：" + r.forModel);
    // 卡住：说停在哪一步、前面做完几步
    r = await go({ steps: "c #12; c #99999" });
    assert.ok(!r.ok && /^✗ 第 2 步（click）：.*#99999 已经不在屏幕上了.*（前 1 步做完了）/.test(r.forModel), "卡住了说清停在哪：" + r.forModel.split("\n")[0]);
    // #编号挪了地方照样点得到（列表滚了：世界模型一直跟着它）
    const s1 = (await go({ full: true })).forModel, n = idOf(s1, "文件传输助手");
    assert.ok(n, s1);
    d.st.listScroll = 20; await d.waitIdle();
    r = await go({ steps: "c #" + n });
    assert.ok(r.ok && d.st.chat === "文件传输助手", "挪了地方的 #" + n + " 照样点到：" + r.forModel.split("\n")[0]);
    ok("只说变化（没变就「= 没变」）；一段程序三步做完；卡住了说停在第几步；#编号挪了地方照样点得到");
    pc.stop(); void s0;
  }

  // ---------- 3. 凑近看 ----------
  {
    const { d, pc, go } = mk({ glyphs: "line" }, {});   // 线条图标、鼠标移上去有提示的酷狗
    d.st.inputLog.length = 0;
    const s = (await go({})).forModel;
    const hovers = d.st.inputLog.filter((l) => l.kinds.includes("move") && !l.kinds.includes("down"));
    assert.ok(hovers.length >= 1 && !d.st.inputLog.some((l) => l.kinds.includes("down")), "看一眼时，看不清的图标先凑近看了（鼠标移上去，没点任何东西）：" + hovers.length + " 次\n" + s);
    const n = idOf(s, "(后退|前进|刷新|主菜单)") || +(/#(\d+)i/.exec(s) || [])[1];
    const r = await go({ steps: "z #" + n });
    assert.ok(r.ok && new RegExp("#" + n + " 提示「").test(r.forModel), "z #编号：说凑近看到的提示：" + r.forModel.split("\n").slice(0, 2).join(" | "));
    pc.stop();
    ok(`看不清的图标：看一眼时主动凑近看了 ${hovers.length} 个（鼠标移上去看提示，不点）；z #编号 叫它凑近看，回提示的字`);
  }

  // ---------- 4. 灰的歌：学出来的，不是写死的 ----------
  {
    const { d, pc, go } = mk({ gray: ["告白气球", "晴天", "夜曲", "搁浅"] }, { leanIn: false });
    let r = await go({ steps: 't "周杰伦" in 搜索框 enter; w +"晴天"' });
    for (const g of ["告白气球", "晴天"]) { r = await go({ full: true }); await go({ steps: "dc #" + idOf(r.forModel, g) }); await go({ steps: "back" }); }
    const s = (await go({ full: true })).forModel;
    const row = (name) => (s.match(new RegExp("r\\d+~?\\[[^\\]]*" + name + "[^\\]]*\\]")) || [""])[0];
    assert.ok(/夜曲~ →点了多半弹「歌曲暂无音源」/.test(row("夜曲")) && /搁浅~ →点了多半弹/.test(row("搁浅")), "没点过的灰歌标出会弹框：\n" + row("夜曲"));
    assert.ok(!/→/.test(row("七里香")) && !/#\d+ \d+ →/.test(s), "不灰的歌、整列都灰的行号不标（按「比旁边灰」分类）：\n" + row("七里香"));
    pc.stop(); void d;
    ok("点过两首灰的歌都没音源：没点过的灰歌标出「点了多半弹…」；不灰的、整列都灰的行号不标");
  }

  // ---------- 5. 手 ----------
  {
    const { d, pc, T } = mk({ app: "wechat" }, { leanIn: false });
    await T.find((t) => t.name === "pc_see").run({});
    d.st.inputLog.length = 0;
    await T.find((t) => t.name === "pc_find").run({ what: "文件传输助手" }); await d.waitIdle();
    const flat = d.st.inputLog.flatMap((l) => l.ev), path0 = d.st.inputLog.filter((l) => l.kinds.every((k) => k === "move" || k === "sleep") && l.kinds.filter((k) => k === "move").length >= 3);
    let dwell = 0; for (let i = flat.findIndex((e) => e.t === "down") - 1; i >= 0 && flat[i].t === "sleep"; i--) dwell += flat[i].ms;   // 按下前连着停了多久（停的那一下单独先发：眼睛趁这时再看一眼）
    assert.ok(path0.length >= 1 && dwell >= 90, "走过去（不一下跳到），到了停 " + dwell + "ms 再按");
    pc.stop();
    // 点之前目标挪了：圈和框一起挪
    const shows = [], drv = { handCaps: async () => ({ overlay: true, captureSafe: true, hooks: false }), intent: (e) => shows.push(e) };
    const h = HAND.create({ driver: drv, cursor: () => ({ x: 0.1, y: 0.1 }), lead: { click: 40 } });
    await h.start();
    // 走到一半眼睛看见目标挪了（只说一次）：剩下的路线改走到新位置，按下的位置、预览的圈和框一起挪
    const sent = []; let once = true;
    await h.act({ kind: "click", x: 0.5, y: 0.5, box: { x: 0.45, y: 0.48, w: 0.1, h: 0.04 }, track: async () => (once ? ((once = false), { dx: 0.1, dy: 0.05 }) : null), reroute: (x, y) => [{ t: "move", x: (0.3 + x) / 2, y: (0.3 + y) / 2 }, { t: "move", x, y }] },
      [{ t: "move", x: 0.2, y: 0.2 }, { t: "move", x: 0.3, y: 0.3 }, { t: "move", x: 0.35, y: 0.35 }, { t: "move", x: 0.4, y: 0.4 }, { t: "move", x: 0.45, y: 0.45 }, { t: "move", x: 0.5, y: 0.5 }, { t: "sleep", ms: 100 }, { t: "down", b: 0, x: 0.5, y: 0.5 }, { t: "up", b: 0, x: 0.5, y: 0.5 }], async (ev) => { sent.push(...ev); await new Promise((r) => setTimeout(r, 5)); return {}; });   // 真驱动走一段要几毫秒
    const last = shows.filter((e) => e.op === "show").slice(-1)[0], down = sent.find((e) => e.t === "down"), moves = sent.filter((e) => e.t === "move");
    assert.ok(Math.abs(last.x - 0.6) < 1e-9 && Math.abs(last.box.x - 0.55) < 1e-9 && Math.abs(last.box.y - 0.53) < 1e-9, "预览的圈和框一起挪到新位置：" + JSON.stringify(last));
    assert.ok(Math.abs(down.x - 0.6) < 1e-9 && Math.abs(down.y - 0.55) < 1e-9 && Math.abs(moves[moves.length - 1].x - 0.6) < 1e-9 && moves.length < 6 + 2, "剩下的路线改走到新位置再按，不先走到老地方：" + JSON.stringify(moves.map((m) => [m.x, m.y])));
    ok("手：光标沿路线走过去，到了停一下再按；走到一半目标挪了，剩下的路线当场改走到新位置，预览的圈和框一起挪");
  }
  // ---------- 6. 点之前核对：只跟着同一个东西走 ----------
  //   预览那零点几秒里画面变了：要点的真挪了（列表挪了一行）就跟过去；要点的没了，不拿别处本来就在的同名东西顶替
  {
    const LIVE = ["晴天 (Live)", "周杰伦", "地表最强", "04:40"], FILL = ["反方向的钟", "周杰伦", "Jay", "04:18"], SONG = (n) => FD.SONGS.find((s) => s[0] === n);
    const cases = [
      // [说明, 搜的, 列表, 点哪儿, 什么时候变（看完以后 / 预览那一下）, 画面怎么变, 应该放的歌（null = 一首都不放）]
      ["看完以后搜索框里的字变了", "告白气球", [SONG("告白气球"), ...FD.SONGS.filter((s) => s[0] !== "告白气球")], "box", "after", (d) => { d.st.search = ""; }, null],
      ["看完以后第一首灰的被换掉了，底下是同名的 Live", "晴天", [SONG("晴天"), LIVE, ...FD.SONGS.filter((s) => s[0] !== "晴天")], "row", "after", (d) => { d.st.results = [FILL, ...d.st.results.slice(1)]; }, null],
      ["预览时列表往上挪了一行", "七里香", FD.SONGS.slice(), "row", "preview", (d) => { d.st.results = d.st.results.slice(1); }, "七里香"],
      ["看完以后列表往上挪了一行", "七里香", FD.SONGS.slice(), "row", "after", (d) => { d.st.results = d.st.results.slice(1); }, "七里香"],
    ];
    for (const [lab, q, list, pick, when, mess, want] of cases) {
      const { d, pc, T } = mk({ gray: ["晴天", "告白气球"] }, { leanIn: false });
      d.st.search = q; d.st.page = "results"; d.st.results = list; await d.waitIdle();
      await T.find((t) => t.name === "pc_see").run({});
      const all = d.layout().filter((z) => z.kind === "text" && z.text === q).sort((a, b) => a.y - b.y || a.x - b.x), w = pick === "box" ? all[0] : all.filter((z) => z.y > all[0].y + 20 || all.length === 1).sort((a, b) => a.y - b.y || a.x - b.x)[0], c = { x: w.x + d.textW(w.text, w.size) / 2, y: w.y + w.size / 2 };
      const c0 = d.st.clicks.length;
      if (when === "after") { mess(d); await d.waitIdle(); }
      else { let done = false; const i0 = d.drv.intent; d.drv.intent = (ev) => { if (!done && ev.op === "show" && ev.kind === "click") { done = true; mess(d); } return i0(ev); }; }
      const r = await T.find((t) => t.name === "pc_click").run({ x: Math.round((c.x / FD.W) * 1000), y: Math.round((c.y / FD.H) * 1000), double: true }); await d.waitIdle();
      const hit = d.st.clicks.slice(c0).map((k) => d.layout().filter((z) => z.kind === "text" && k.px >= z.x - 2 && k.px <= z.x + d.textW(z.text, z.size) + 2 && k.py >= z.y - 4 && k.py <= z.y + z.size + 4).map((z) => z.text).join("/"));
      if (want) assert.ok(d.st.playing && d.st.playing[0] === want, `${lab}：跟着挪过去，点的还是「${want}」：${JSON.stringify(r)} 点在 ${JSON.stringify(hit)}`);
      else { const cells = new Set(list.concat([FILL]).flat()); assert.ok(!d.st.playing && !hit.some((h) => h.split("/").some((t) => cells.has(t))), `${lab}：要点的没了，不拿别处本来就在的同名东西顶替：${JSON.stringify(r)} 点在 ${JSON.stringify(hit)}`); }
      pc.stop();
    }
    // 真酷狗：鼠标停在哪一行，那一行变深、行尾冒出按钮，长歌名被挡掉半截（「告白气球 (变速)」认成「告白气球…」）——还是它，照点
    //   （上一版要名字几乎一字不差，这种行一下都不点：真机上「酷狗里彻底点不了」）
    for (const song of ["告白气球 (变速)", "反方向的钟 (Live)"]) {
      const ex = [["告白气球 (变速)", "金生", "告白气球", "02:09"], ["反方向的钟 (Live)", "周杰伦", "现场", "05:01"]];
      const { d, pc, go } = mk({ rowHover: true, extraSongs: ex }, { leanIn: false });
      d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = [...FD.SONGS, ...ex]; await d.waitIdle();
      const look = (await go({ full: true })).forModel, pat = [...song.replace(/\s+/g, "")].map((ch) => ch.replace(/[()]/g, "\\$&")).join("\\s*");
      const m = new RegExp("#(\\d+)\\w? " + pat + "(?=[~%*^! ,\\]→])").exec(look); assert.ok(m, "一屏里有「" + song + "」：\n" + look);
      const r = await go({ steps: "dc #" + m[1] }); await d.waitIdle();
      assert.ok(r.ok && d.st.playing && d.st.playing[0] === song, `鼠标停在行上、歌名被挡掉半截：照样点得到「${song}」：` + r.forModel.split("\n")[0]);
      pc.stop();
    }
    ok("点之前核对：列表挪了一行，跟着挪过去点对；鼠标停在行上、长歌名被挡掉半截，还认得是它；要点的没了（搜索框里的字变了、灰歌被换掉），不去点别处本来就在的同名东西（列表里那首、底下的 Live 版），照实说");
  }
  console.log("大脑：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
