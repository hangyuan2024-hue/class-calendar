// 手的闭环（core/hand.js、core/pc.js、core/sight-cerebellum.js、core/humanize.js）：手在哪自己知道，眼睛一直盯着落点，碰到了马上有反馈
//   1. 老师什么时候算接手：只在程序真正在做的那几秒；做的时候鼠标键盘交给捞小智，连按两下 Esc 马上拿回
//   2. 边走边看：手一小段一小段走，眼睛同时盯着目标；目标挪了剩下的路线当场改；什么都没挪时不多花时间
//   3. 整套鼠标动作：拖（按住、越过门槛、挪过去、松开）、点 / 拖到一长条里的某一处、按住 Ctrl / Shift 点；挑剔的软件慢着拖，学出来
//   4. 碰到了没反应才查为什么（被挡、管理员窗口、禁用、在忙）；能读回状态的控件直接让它做，学出来下次直接走这条路
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("./fake-desktop");
const ok = (m) => console.log("✓ " + m);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "touch-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mk = (opt = {}, po = {}) => { const d = FD.create({ mind: false, ...opt }); const pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false, leanIn: false, ...po }); const T = pc.tools({ look: null }); return { d, pc, go: (a) => T.find((t) => t.name === "pc_do").run(a), T }; };
const idOf = (text, label) => { const m = new RegExp("#(\\d+)[a-zA-Z]* " + label + "(?=[~%*^!…, \\]→]|$)", "m").exec(text); return m ? +m[1] : null; };
// 预览一亮（手开始走）就做点什么：模拟老师在程序做到一半时动手
const onPreview = (d, fn) => { let done = false; const i0 = d.drv.intent; d.drv.intent = (ev) => { if (!done && ev.op === "show" && ev.kind === "click") { done = true; fn(); } return i0(ev); }; };
const results = (d) => { d.st.search = "周杰伦"; d.st.page = "results"; d.st.results = FD.SONGS.slice(); };

(async () => {
  // ---------- 1. 老师什么时候算接手 ----------
  // 1a 一件事做完、模型在想下一步时，老师动鼠标、点别处：是在用自己的电脑，不算接手；下一件事照常做
  {
    const { d, pc, go } = mk();
    results(d); await d.waitIdle();
    let s = (await go({ full: true })).forModel;
    let r = await go({ steps: "dc #" + idOf(s, "七里香") }); await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "七里香", "先放一首：" + r.forModel.split("\n")[0]);
    d.user({ k: "m", x: 0.2, y: 0.2 }); d.user({ k: "m", x: 0.6, y: 0.7 }); d.user({ k: "d", x: 0.6, y: 0.7 }); d.user({ k: "u", x: 0.6, y: 0.7 });
    await sleep(50);
    s = (await go({ full: true })).forModel;
    r = await go({ steps: "dc #" + idOf(s, "稻香") }); await d.waitIdle();
    assert.ok(r.ok && !r.interrupted && !/忙自己的事|接手/.test(r.forModel) && d.st.playing[0] === "稻香", "空档里老师动了鼠标：下一件事照常做，不说「你在忙自己的事」：" + r.forModel.split("\n")[0]);
    pc.stop();
  }
  // 1b 程序在做时：老师的鼠标键盘不往下传（独占），程序做完；底下亮着「连按两下 Esc 拿回」，做完就收
  {
    const { d, pc, go } = mk();
    results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel;
    onPreview(d, () => { d.user({ k: "m", x: 0.1, y: 0.1 }); d.user({ k: "m", x: 0.9, y: 0.9 }); d.user({ k: "d", x: 0.9, y: 0.9 }); d.user({ k: "kd", vk: 65, p: 1 }); });
    const r = await go({ steps: "dc #" + idOf(s, "七里香") }); await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "七里香" && d.st.swallowed >= 3 && !d.st.userClicks.length, "做的时候老师的手先不往下传，程序做完：" + JSON.stringify({ ok: r.ok, sw: d.st.swallowed, uc: d.st.userClicks.length }));
    assert.ok(d.st.grabLog[0] === true && d.st.grabLog[d.st.grabLog.length - 1] === false && !d.st.grab, "做之前独占、做完松开：" + JSON.stringify(d.st.grabLog));
    const g = d.st.intents.filter((e) => e.op === "grab").map((e) => e.on);
    assert.ok(g[0] === true && g[g.length - 1] === false, "意图层：独占时亮着提示，做完收掉：" + JSON.stringify(g));
    pc.stop();
  }
  // 1c 连按两下 Esc：马上交还、手停下；这是老师主动接手（不是「在忙自己的事」），接着看老师做
  {
    const { d, pc, go } = mk();
    results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel;
    onPreview(d, () => { d.user({ k: "kd", vk: 27 }); d.user({ k: "kd", vk: 27 }); });
    const job = go({ steps: "dc #" + idOf(s, "七里香") + "\ndc #" + idOf(s, "稻香") });
    await sleep(500);
    const tgt = d.where((w) => w.kind === "text" && w.text === "晴天");
    d.user({ k: "d", x: tgt.x / (FD.W - 1), y: tgt.y / (FD.H - 1), double: true }); d.user({ k: "u", x: tgt.x / (FD.W - 1), y: tgt.y / (FD.H - 1) });
    const r = await job;
    assert.ok(r.interrupted && !d.st.grab && d.st.userClicks.length === 1, "两下 Esc：交还，手停下，老师接着点得动：" + JSON.stringify({ i: r.interrupted, grab: d.st.grab, uc: d.st.userClicks.length }));
    assert.ok(r.purpose !== "side" && !/忙自己的事/.test(r.understood || ""), "按 Esc 拿回是主动接手，不当成「在忙自己的事」：" + JSON.stringify({ p: r.purpose, u: r.understood }));
    assert.ok(d.st.intents.some((e) => e.op === "toast" && /还给你/.test(e.text || "")), "说一声：鼠标键盘还给你了");
    pc.stop();
  }
  // 1d 这台电脑开不了独占（没有钩子的老驱动、老师关掉了）：照旧，程序在做时老师一动手马上停下
  {
    const { d, pc, go } = mk({ grab: false });
    results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel;
    onPreview(d, () => { d.user({ k: "d", x: 0.9, y: 0.9 }); });
    const r = await go({ steps: "dc #" + idOf(s, "七里香") });
    assert.ok(r.interrupted && !d.st.grabLog.length, "没有独占：老师一动就停下：" + JSON.stringify({ i: r.interrupted, g: d.st.grabLog }));
    pc.stop();
  }
  ok("老师什么时候算接手：空档里动鼠标是用自己的电脑，不算、不留到下一件事；程序在做时鼠标键盘交给捞小智（提示一直亮着，做完松开）；连按两下 Esc 马上拿回，算主动接手；开不了独占的电脑照旧一碰就停");

  // ---------- 2. 边走边看 ----------
  // 手走到一半，列表往上挪了一行（别的线在滚、软件自己刷新）：眼睛看见了，剩下的路线改走到它现在的位置，放的还是那一首
  {
    const { d, pc, go } = mk();
    results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel;
    let n = 0, done = false; const in0 = d.drv.input;
    d.drv.input = async (ev) => { if (!done && ev.some((e) => e.t === "move") && ++n === 2) { done = true; d.st.results = d.st.results.slice(1); } return in0(ev); };
    const r = await go({ steps: "dc #" + idOf(s, "夜曲") }); await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "夜曲", "走到一半列表挪了一行：跟过去，放的还是夜曲：" + r.forModel.split("\n")[0] + " 放的是 " + (d.st.playing && d.st.playing[0]));
    pc.stop();
  }
  // 鼠标停上去整块亮起来（像真酷狗：一行整行变色、图标铺一层实心亮底、还换颜色）：东西没动，只是框变大了——
  //   不能当成「挪了」、把点的地方拽到新框的中间去；按下去的那一点就在要点的图标上，歌真的放了
  {
    const { d, pc, go } = mk({ glyphs: "line", hoverFill: true, rowHover: true });
    results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel, row = /r3\[[^\]]*\]/.exec(s), m = row && /#(\d+)i 播放/.exec(row[0]);
    assert.ok(m, "第三行的播放图标：" + (row && row[0]));
    const ic = pc.sight().world.get(+m[1]), cx = ic.box.x + ic.box.w / 2, cy = ic.box.y + ic.box.h / 2;
    const r = await go({ steps: "c #" + m[1] }); await d.waitIdle();
    const dn = d.st.inputLog.flatMap((x) => x.ev || []).filter((e) => e.t === "down").pop();
    const px = dn && { x: dn.x * (d.W - 1), y: dn.y * (d.H - 1) };
    assert.ok(r.ok && px && Math.abs(px.x - cx) <= 3 && Math.abs(px.y - cy) <= 3, `亮起来不算挪：按在图标上（${px && Math.round(px.x)},${px && Math.round(px.y)}，图标中心 ${Math.round(cx)},${Math.round(cy)}）：` + r.forModel.split("\n")[0]);
    assert.ok(d.st.playing && d.st.playing[0] === FD.SONGS[2][0], "放的是第三首：" + (d.st.playing && d.st.playing[0]));
    pc.stop();
  }
  // 什么都没挪：边走边看不多花时间（眼睛和手一起动，不是走之前、按之前各停一下）
  {
    const t = [];
    for (const fa of [false, true]) {
      const { d, pc, go } = mk({}, { freshAim: fa });
      results(d); await d.waitIdle();
      const s = (await go({ full: true })).forModel;
      const t0 = Date.now(); const r = await go({ steps: "dc #" + idOf(s, "七里香") }); t.push(Date.now() - t0); assert.ok(r.ok, r.forModel.split("\n")[0]);
      pc.stop();
    }
    assert.ok(t[1] - t[0] < 150, `边走边看多花的时间：${t[1] - t[0]} 毫秒（不看 ${t[0]}，看 ${t[1]}）`);
    ok(`边走边看：走到一半列表挪了一行，剩下的路线改走过去、点的还是那一首；鼠标停上去整块亮起来（框变大）不算挪，按下去的还是那一点；什么都没挪时不多花时间（点一下 ${t[1]} 毫秒，不看 ${t[0]} 毫秒）`);
  }

  // ---------- 3. 整套鼠标动作：拖、点条上某一处、按住修饰键点 ----------
  const sliderOf = (text) => { const m = /#(\d+)s=(\d+)%/.exec(text); return m ? { id: +m[1], v: +m[2] } : null; };
  {
    const { d, pc, go } = mk();
    d.st.playing = FD.SONGS[1]; await d.waitIdle();
    let s = (await go({ full: true })).forModel;
    const bar = sliderOf(s), knob = idOf(s, "拖动点");
    assert.ok(bar && bar.v === 10 && knob, "一眼看出进度条（滑块，现在在 10%）和上面的拖动点：\n" + s);
    // 拖动点拖到条上 70% 的地方
    let r = await go({ steps: `dr #${knob} > #${bar.id}@0.7` }); await d.waitIdle();
    assert.ok(r.ok && d.st.seekDrags === 1 && Math.abs(d.st.seek - 0.7) < 0.05, `拖到 70%：${d.st.seek.toFixed(2)}（拖了 ${d.st.seekDrags} 次）` + r.forModel.split("\n")[0]);
    assert.ok(d.st.inputLog.some((l) => l.kinds.includes("down") && l.kinds.includes("up") && l.kinds.indexOf("up") - l.kinds.indexOf("down") > 4), "按住、挪、再松开（不是一点就松）");
    // 点条上 30% 的地方
    s = (await go({ full: true })).forModel;
    r = await go({ steps: `c #${sliderOf(s).id}@0.3` }); await d.waitIdle();
    assert.ok(r.ok && d.st.seekClicks === 1 && Math.abs(d.st.seek - 0.3) < 0.05, `点条上 30% 的地方：${d.st.seek.toFixed(2)}`);
    // 按像素挪：往右拖 56 像素（条长 280，多 20%）
    s = (await go({ full: true })).forModel;
    r = await go({ steps: `dr #${idOf(s, "拖动点")} > +56,0` }); await d.waitIdle();
    assert.ok(r.ok && Math.abs(d.st.seek - 0.5) < 0.05, `往右拖 56 像素：${d.st.seek.toFixed(2)}`);
    s = (await go({ full: true })).forModel;
    assert.ok(sliderOf(s) && Math.abs(sliderOf(s).v - 50) <= 5, "一屏里进度条的值跟着变了：" + JSON.stringify(sliderOf(s)));
    pc.stop();
  }
  // 挑剔的软件：按住要挪够好几下才认是拖——第一次画面没变，就按久一点、走慢一倍再拖一次；成了记进这个软件的经验，下次直接慢着拖
  {
    const { d, pc, go } = mk({ dragMoves: 9 });
    d.st.playing = FD.SONGS[1]; await d.waitIdle();
    let s = (await go({ full: true })).forModel;
    let r = await go({ steps: `dr #${idOf(s, "拖动点")} > #${sliderOf(s).id}@0.6` }); await d.waitIdle();
    assert.ok(r.ok && Math.abs(d.st.seek - 0.6) < 0.05 && /拖要慢/.test(r.forModel), "第一次没拖动，慢一点又拖了一次，成了，记下了：" + r.forModel.split("\n").slice(0, 2).join(" | "));
    assert.ok(pc.sight().exp.dragOf(pc.sight().app()).slow, "经验里记下：这个软件拖要慢（" + pc.sight().app() + "）");
    const n0 = d.st.inputLog.filter((l) => l.kinds.includes("down")).length;
    s = (await go({ full: true })).forModel;
    r = await go({ steps: `dr #${idOf(s, "拖动点")} > #${sliderOf(s).id}@0.2` }); await d.waitIdle();
    assert.ok(r.ok && Math.abs(d.st.seek - 0.2) < 0.05 && d.st.inputLog.filter((l) => l.kinds.includes("down")).length - n0 === 1 && !/拖要慢/.test(r.forModel), "下次直接慢着拖，一次就成");
    pc.stop();
  }
  // 按住 Ctrl 点再加一首、按住 Shift 点选一段；意图层上写着「按住 Ctrl」
  {
    const { d, pc, go } = mk({ select: true });
    results(d); await d.waitIdle();
    const s = (await go({ full: true })).forModel;
    let r = await go({ steps: `c #${idOf(s, "晴天")}\nctrl c #${idOf(s, "稻香")}` }); await d.waitIdle();
    assert.ok(r.ok && [...d.st.picked].sort().join(",") === "0,2", "单击选一首、按住 Ctrl 再加一首：" + [...d.st.picked]);
    r = await go({ steps: `shift c #${idOf(s, "青花瓷")}` }); await d.waitIdle();
    assert.ok(r.ok && [...d.st.picked].sort().join(",") === "2,3,4" && !d.st.ctrl && !d.st.shift, "按住 Shift 点：从上次点的那首选到这首，点完修饰键都松开了：" + [...d.st.picked]);
    assert.ok(d.st.intents.some((e) => e.op === "show" && /按住 Ctrl 点击/.test(e.text || "")) && d.st.intents.some((e) => e.op === "show" && /按住 Shift 点击/.test(e.text || "")), "意图层上写着按住哪个键");
    pc.stop();
  }
  ok("整套鼠标动作：一眼看出进度条（滑块和它现在的值）和拖动点；按住拖到条上某一处、按像素拖、点条上某一处；挑剔的软件第一次没拖动就慢着再拖一次，记下来下次直接慢着拖；按住 Ctrl / Shift 点多选、连选，点完修饰键松开");

  // ---------- 4. 碰到了没反应：查出为什么；能读回状态的控件直接让它做（学出来，下次直接走这条路） ----------
  const downs = (d) => d.st.inputLog.filter((l) => l.kinds.includes("down")).length;
  {
    const { d, pc, go } = mk({ uiaOnly: ["桌面歌词"], disabled: ["清除缓存"] });
    d.st.page = "settings"; await d.waitIdle();
    let s = (await go({ full: true })).forModel;
    // 鼠标点不动的开关（像 Windows 设置里有的开关）：点了画面没变 → 问落点下面是谁 → 是开关 → 直接拨，读回核对
    let r = await go({ steps: "c #" + idOf(s, "桌面歌词") }); await d.waitIdle();
    assert.ok(r.ok && d.st.sw.lyrics === true && d.st.uiaDos === 1 && /直接拨了开关（控件自己的接口，没动鼠标）：off → on/.test(r.forModel), "点不动的开关：直接拨过去了，告诉模型走的哪条路：" + r.forModel.split("\n").slice(0, 2).join(" | "));
    // 再拨一次：经验里记着「点了不管用、直接拨管用」——不先白点一次，直接拨（光标不动，意图层上照样圈出来）
    const n0 = downs(d), i0 = d.st.intents.length;
    s = (await go({ full: true })).forModel;
    r = await go({ steps: "c #" + idOf(s, "桌面歌词") }); await d.waitIdle();
    assert.ok(r.ok && d.st.sw.lyrics === false && downs(d) === n0 && /按经验直接拨了开关/.test(r.forModel), "第二次按经验直接拨，没先白点：" + r.forModel.split("\n").slice(0, 2).join(" | "));
    assert.ok(d.st.intents.slice(i0).some((e) => e.op === "show" && e.kind === "click"), "直接拨的时候意图层上也圈出来（老师看得见做了什么）");
    // 鼠标点得动的开关：照常点，不问、不直接拨
    const u0 = d.st.uiaDos;
    s = (await go({ full: true })).forModel;
    r = await go({ steps: "c #" + idOf(s, "开机启动") }); await d.waitIdle();
    assert.ok(r.ok && d.st.sw.boot === true && d.st.uiaDos === u0, "点得动的照常点，不多问");
    // 软件自己说禁用的：照实说
    s = (await go({ full: true })).forModel;
    r = await go({ steps: "c #" + idOf(s, "清除缓存") }); await d.waitIdle();
    assert.ok(!r.ok && /禁用/.test(r.forModel.split("\n")[0]) && !d.st.sw.clear, "禁用的：说清是软件自己禁用的：" + r.forModel.split("\n")[0]);
    pc.stop();
  }
  // 管理员身份运行的窗口：Windows 悄悄扔掉普通程序的点击——说清楚为什么点不动、怎么办（不去直接拨：控件接口也一样被挡）。
  //   像真 Windows 一样，普通程序读不出管理员程序的令牌（只得到「不知道」），靠投消息被拦认出来；手还在路上就知道了，不按下去白点
  {
    const { d, pc, go } = mk({ elevated: true });
    d.st.page = "settings"; await d.waitIdle();
    const s = (await go({ full: true })).forModel;
    const r = await go({ steps: "c #" + idOf(s, "开机启动") }); await d.waitIdle();
    assert.ok(!r.ok && /管理员身份/.test(r.forModel.split("\n")[0]) && /正常打开/.test(r.forModel) && d.st.dropped === 0 && d.st.uiaDos === 0 && !d.st.sw.boot, "管理员窗口：手在路上就认出来、不白点，照实说为什么、怎么办：" + r.forModel.split("\n")[0] + " 扔掉了 " + d.st.dropped + " 次");
    pc.stop();
  }
  // 不认模拟点击的软件（自己画界面的酷狗、微信有时这样）：点了画面没变 → 自己换成投给窗口再点，成了；记进这个软件的经验，
  //   下一次直接投（不先白点一次、白等两秒半）；诊断里记一条 route；正常软件照常点、一次投递都没有
  {
    const { d, pc, go } = mk({ noSendClick: true });
    results(d); await d.waitIdle();
    let s = (await go({ full: true })).forModel;
    const r = await go({ steps: "dc #" + idOf(s, "七里香") }); await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "七里香" && d.st.dropped >= 1 && d.st.posted >= 2 && /投给它的窗口/.test(r.forModel), "点了没反应，换成投给窗口：" + r.forModel.split("\n")[0] + " 扔掉 " + d.st.dropped + " 投了 " + d.st.posted);
    const n0 = d.st.dropped;
    s = (await go({ full: true })).forModel;
    const r2 = await go({ steps: "dc #" + idOf(s, "晴天") }); await d.waitIdle();
    assert.ok(r2.ok && d.st.playing && d.st.playing[0] === "晴天" && d.st.dropped === n0, "记住了：第二首直接投，不先白点：" + r2.forModel.split("\n")[0] + " 扔掉 " + (d.st.dropped - n0));
    assert.ok(pc.sight().exp.pressOf(pc.sight().app()) === "post", "经验里记的是投给窗口");
    pc.stop();
    const { d: d2, pc: pc2, go: go2 } = mk({ noSendClick: true, post: false });
    results(d2); await d2.waitIdle();
    const s2 = (await go2({ full: true })).forModel;
    const r3 = await go2({ steps: "dc #" + idOf(s2, "七里香") }); await d2.waitIdle();
    assert.ok(d2.st.posted === 0 && !(d2.st.playing && d2.st.playing[0] === "七里香") && /不认模拟点击/.test(r3.forModel), "驱动投不了：不乱投，照实说：" + r3.forModel.split("\n").slice(0, 2).join(" / "));
    pc2.stop();
    const { d: d3, pc: pc3, go: go3 } = mk();
    results(d3); await d3.waitIdle();
    const s3 = (await go3({ full: true })).forModel;
    assert.ok((await go3({ steps: "dc #" + idOf(s3, "七里香") })).ok && d3.st.posted === 0, "正常的软件照常点，一次也不投");
    pc3.stop();
  }
  ok("碰到了没反应才查：鼠标点不动的开关直接拨（控件自己的接口）、读回核对，记下来下次直接拨（不先白点）；不认模拟点击的软件换成投给窗口、记下来下次直接投；点得动的照常点、不多问；软件说禁用的、管理员身份的窗口，照实说为什么、怎么办");

  console.log("手的闭环：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
