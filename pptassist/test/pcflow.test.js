"use strict";
// 操作电脑整条链路（core/pc.js）：模拟一个读不出按钮的"酷狗"窗口（没全屏），从找搜索框、点下去、打字、回车走一遍；
// 屏幕是真画出来的像素（本地 CV 真的在上面框），鼠标键盘动作真的改变"屏幕"；看图模型用"知道答案"的假模型。
// 重点核对：点的位置对、画面真的变了才算成功、系统拦下时如实报错并停下、窗口截图的坐标换回整屏、看图调用次数少。
const assert = require("assert");
const R = require("../core/raster");
const PC = require("../core/pc");

const W = 1920, H = 1080;
const WIN = { x: 300, y: 150, w: 1200, h: 750 };                 // 酷狗窗口，没全屏
const BOX = { x: WIN.x + 420, y: WIN.y + 28, w: 300, h: 36 };   // 顶上的搜索框
const inBox = (px, py) => px >= BOX.x && px <= BOX.x + BOX.w && py >= BOX.y && py <= BOX.y + BOX.h;

function makeWorld(opt = {}) {
  const st = { focused: false, text: "", entered: false, cur: { x: 0.5, y: 0.5 }, downs: [], inputs: 0, fg: 7, focusCalls: 0, events: [] };
  function render() {
    const s = R.make(W, H, [40, 90, 140]);                                   // 桌面
    R.fill(s, 0, H - 48, W, 48, [30, 30, 30]);                                // 任务栏
    for (let i = 0; i < 8; i++) R.fill(s, 12 + i * 56, H - 40, 36, 32, [200, 200, 200]);
    R.fill(s, WIN.x, WIN.y, WIN.w, WIN.h, [245, 245, 245]);                   // 窗口
    R.fill(s, WIN.x, WIN.y, WIN.w, 92, [30, 120, 220]);                       // 酷狗蓝色顶栏
    R.fill(s, BOX.x, BOX.y, BOX.w, BOX.h, [255, 255, 255]);                   // 搜索框
    R.rect(s, BOX.x, BOX.y, BOX.w, BOX.h, st.focused ? [255, 140, 0] : [190, 190, 190], 2);
    for (let i = 0; i < [...st.text].length; i++) R.fill(s, BOX.x + 12 + i * 16, BOX.y + 10, 11, 16, [20, 20, 20]);
    for (let i = 0; i < 4; i++) R.fill(s, WIN.x + 900 + i * 52, WIN.y + 32, 28, 28, [255, 255, 255]);   // 顶栏右边几个图标
    for (let i = 0; i < 8; i++) R.fill(s, WIN.x + 20, WIN.y + 120 + i * 46, 160, 32, [222, 222, 222]); // 左边导航
    return s;
  }
  const drv = {
    available: () => true,
    windows: async () => [{ id: 7, title: "酷狗音乐", app: "KuGou", active: true }],
    focus: async (id) => { st.focusCalls++; st.fg = Number(id); return true; },
    ui: async () => ({ window: "酷狗音乐", items: [] }),
    uiAll: async () => ({ window: "酷狗音乐", items: [] }),   // 酷狗：一个按钮都读不出
    // dpi：模拟"取窗口位置的程序没开高清感知"（屏幕缩放 150%）：报的像素只有实际的 2/3，但比例是对的
    winRect: async () => {
      if (st.fg === "self") return { x: 200, y: 100, w: 900, h: 600, fx: 200 / W, fy: 100 / H, fw: 900 / W, fh: 600 / H, id: 99, title: "捞小智", self: true };
      const k = opt.dpi ? 1 / 1.5 : 1;
      return { x: Math.round(WIN.x * k), y: Math.round(WIN.y * k), w: Math.round(WIN.w * k), h: Math.round(WIN.h * k), fx: WIN.x / W, fy: WIN.y / H, fw: WIN.w / W, fh: WIN.h / H, id: 7, title: "酷狗音乐", self: false };
    },
    grab: async () => render(),
    aspect: () => W / H,
    input: async (ev) => {
      st.inputs++; st.events.push(...ev);
      if (st.fg !== 7) return { sent: ev.length, failed: 0, err: 0, moveMiss: 0, cursor: st.cur, fgElev: 0, selfElev: 0 };   // 前台不是酷狗：酷狗什么都收不到
      if (opt.blocked) return { sent: ev.length, failed: 3, err: 5, moveMiss: 0, cursor: st.cur, fgElev: 1, selfElev: 0 };
      if (opt.stuck) return { sent: ev.length, failed: 0, err: 0, moveMiss: 2, cursor: st.cur, fgElev: 0, selfElev: 0 };
      for (const e of ev) {
        if (e.t === "move") st.cur = { x: e.x, y: e.y };
        else if (e.t === "down") { st.cur = { x: e.x, y: e.y }; const px = e.x * (W - 1), py = e.y * (H - 1); st.downs.push({ px, py }); if (!opt.deaf) st.focused = inBox(px, py); }
        else if (e.t === "text" && st.focused) st.text += e.s;
        else if (e.t === "key" && e.vk === 13 && e.down && st.focused) st.entered = true;
      }
      return { sent: ev.length, failed: 0, err: 0, moveMiss: 0, cursor: { ...st.cur }, fgElev: 0, selfElev: 0 };
    },
    busy: () => {}, idle: () => {},
  };
  return { st, drv, render };
}

// "知道答案"的看图模型：挑编号时挑中心落在搜索框里的那个；核对时看那个点在不在搜索框里
//   ground：怎么回答"框出来"——"sloppy" 框得粗（偏了、大了一圈，像小模型那样）/ "none" 说找不到 / "wrong" 框到别处去了
function oracle(world, log, ground = "sloppy") {
  let cands = [], lastVerify = null, reg = null, snapped = null;
  const trace = (e) => { if (e.t === "cands") { cands = e.items; reg = e.reg; } if (e.t === "verify") lastVerify = e; if (e.t === "ground") snapped = e; };
  const look = async (imgs, q) => {
    log.push(q.slice(0, 12));
    if (/bbox_2d/.test(q)) {
      if (ground === "none") return '{"found":false}';
      const R0 = reg || { x: 0, y: 0, w: W, h: H };
      const b = ground === "wrong" ? { x: WIN.x + 40, y: WIN.y + 400, w: 120, h: 40 }
        : { x: BOX.x + 18, y: BOX.y - 6, w: BOX.w + 30, h: BOX.h + 14 };   // 偏了、大了一圈
      const f = (v, o, L) => Math.round(((v - o) / L) * 1000);
      return `好的，框在这里：{"bbox_2d": [${f(b.x, R0.x, R0.w)}, ${f(b.y, R0.y, R0.h)}, ${f(b.x + b.w, R0.x, R0.w)}, ${f(b.y + b.h, R0.y, R0.h)}]}`;
    }
    if (/编号/.test(q)) {
      const hit = cands.find((it) => inBox((it.x + it.w / 2) * (W - 1), (it.y + it.h / 2) * (H - 1)));
      return hit ? String(hit.n) : "0";
    }
    if (/红色圆圈/.test(q)) return lastVerify && inBox(lastVerify.x * (W - 1), lastVerify.y * (H - 1)) ? "是" : "不是";
    return "无";
  };
  return { look, trace, cands: () => cands, snapped: () => snapped, reg: () => reg };
}
const by = (T, n) => T.find((t) => t.name === n);

(async () => {
  // 1) 整条走通：找搜索框（只在窗口里找）→ 点中 → 画面变了 → 打字 → 回车
  {
    const world = makeWorld(), asked = [], or = oracle(world, asked);
    const pc = PC.create({ driver: world.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or.trace });
    const T = pc.tools({ look: or.look });
    const r = await by(T, "pc_find").run({ what: "酷狗音乐顶部带放大镜图标的搜索输入框", click: true });
    assert.ok(r.found && r.clicked, "找到并点了：" + JSON.stringify(r));
    assert.equal(r.changed, true, "点完画面真的变了（搜索框亮了）");
    assert.ok(world.st.focused, "真的点进了搜索框");
    const d = world.st.downs[world.st.downs.length - 1]; assert.ok(inBox(d.px, d.py), `按下的位置在搜索框里：${Math.round(d.px)},${Math.round(d.py)}`);
    assert.ok(or.cands().length > 0 && or.cands().length <= 30, "候选框最多 30 个（编号不挤）：" + or.cands().length);
    assert.ok(or.cands().every((it) => { const cx = (it.x + it.w / 2) * W, cy = (it.y + it.h / 2) * H; return cx >= WIN.x && cx <= WIN.x + WIN.w && cy >= WIN.y && cy <= WIN.y + WIN.h; }), "只在酷狗窗口里找，任务栏、桌面没框进来");
    assert.equal(asked.length, 1, "模型框得粗也没关系：吸到本地框上，看图只用了 1 次：" + asked.join(" / "));
    assert.match(r.how, /吸到本地框上/);
    // 点的是本地框的正中间（像素级准），不是模型那个偏了的框的中间
    assert.ok(Math.abs(d.px - (BOX.x + BOX.w / 2)) <= 3 && Math.abs(d.py - (BOX.y + BOX.h / 2)) <= 3, `点在搜索框正中间：${Math.round(d.px)},${Math.round(d.py)}（框中心 ${BOX.x + BOX.w / 2},${BOX.y + BOX.h / 2}）`);
    const t = await by(T, "pc_type").run({ text: "晴天", enter: true });
    assert.ok(t.ok && world.st.text === "晴天" && world.st.entered, "字打进了搜索框、按了回车：" + JSON.stringify(world.st.text));
    console.log(`✓ 读不出按钮的酷狗（窗口没全屏）：模型框得粗，吸到本地框上，看图 ${asked.length} 次就点在搜索框正中间；画面真的变了，打字、回车都进去了`);

    // 模型框不出来 → 自动退回「标号挑 + 核对」，照样点中
    {
      const w2 = makeWorld(), a2 = [], or2 = oracle(w2, a2, "none");
      const pc2 = PC.create({ driver: w2.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or2.trace, debugFind: false });
      const r2 = await by(pc2.tools({ look: or2.look }), "pc_find").run({ what: "搜索框", click: true });
      assert.ok(r2.found && r2.clicked && r2.changed && w2.st.focused, JSON.stringify(r2));
      assert.ok(a2.length <= 3, "看图 " + a2.length + " 次：" + a2.join(" / "));
    }
    // 模型认错了、框到别的东西上：点下去画面没变 → 照实说 changed=false，不冒充成功
    {
      const w3 = makeWorld(), a3 = [], or3 = oracle(w3, a3, "wrong");
      const pc3 = PC.create({ driver: w3.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or3.trace, debugFind: false });
      const r3 = await by(pc3.tools({ look: or3.look }), "pc_find").run({ what: "搜索框", click: true });
      assert.ok(r3.clicked && r3.changed === false && !w3.st.focused && /别当成已经成功/.test(r3.note), JSON.stringify(r3));
    }
    console.log("✓ 模型框不出来：退回标号挑，照样点中；模型认错了：点了画面没变就照实说，不冒充成功");

    // 正常流程（看窗口、切过去、找、看一眼、读按钮、再找）不会被"空转保护"误停；真找不到才停，且不再错说"去开通看图引擎"
    {
      const w4 = makeWorld(), a4 = [], or4 = oracle(w4, a4);
      const pc4 = PC.create({ driver: w4.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or4.trace, debugFind: false });
      const T4 = pc4.tools({ look: or4.look });
      await by(T4, "pc_windows").run({}); await by(T4, "pc_focus").run({ id: 7 });
      await by(T4, "pc_find").run({ what: "搜索框" }); await by(T4, "pc_ui").run({});
      await by(T4, "pc_windows").run({}); await by(T4, "pc_focus").run({ id: 7 });
      const r4 = await by(T4, "pc_find").run({ what: "搜索框", click: true });
      assert.ok(r4.clicked, "第二次找照常执行：" + JSON.stringify(r4));
      // 真找不到（模型一直说没有、标号也挑不出）：连着 3 次才停，提示里不说"开通看图引擎"
      const w5 = makeWorld(); const pc5 = PC.create({ driver: w5.drv, workdir: require("os").tmpdir(), rng: () => 0.5, debugFind: false });
      const T5 = pc5.tools({ look: async (i, q) => (/bbox_2d/.test(q) ? '{"found":false}' : /编号/.test(q) ? "0" : "无") });
      let halted = null;
      for (let i = 0; i < 5 && !halted; i++) { try { await by(T5, "pc_find").run({ what: "收藏按钮" }); } catch (e) { halted = e; } }
      assert.ok(halted && halted.halt && /「收藏按钮」/.test(halted.message) && !/开通/.test(halted.message), "真找不到才停，说清楚：" + (halted && halted.message));
    }
    console.log("✓ 空转保护：看窗口、切窗口不算空转，正常流程不误停；真找不到才停，也不再错说「去开通看图引擎」");

    // 调试记录：每次发给看图模型的图和问答存到「捞小智工作区/调试/找位置」；找不到时告诉在哪
    {
      const wd = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "pcdbg-"));
      const w6 = makeWorld(); const pc6 = PC.create({ driver: w6.drv, workdir: wd, rng: () => 0.5 });
      const r6 = await by(pc6.tools({ look: async () => "无" }), "pc_find").run({ what: "收藏按钮" });
      const dir = require("path").join(wd, "调试", "找位置"), files = require("fs").readdirSync(dir);
      assert.ok(!r6.found && r6.debug === dir, JSON.stringify(r6));
      assert.ok(files.some((f) => /ground\.png$/.test(f)) && files.some((f) => /ground\.txt$/.test(f)), files.join(","));
      assert.match(require("fs").readFileSync(require("path").join(dir, files.find((f) => /ground\.txt$/.test(f))), "utf8"), /问：.*收藏按钮[\s\S]*答：无/);
    }
    console.log("✓ 找位置的每一步（发给模型的图、问了什么、怎么答的）都存下来，找不到时告诉老师在哪个文件夹");
  }

  // 2) 点了但软件没反应（画面一点没变）：不能当成功
  {
    const world = makeWorld({ deaf: true }), asked = [], or = oracle(world, asked);
    const pc = PC.create({ driver: world.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or.trace });
    const T = pc.tools({ look: or.look });
    const r = await by(T, "pc_find").run({ what: "搜索框", click: true });
    assert.ok(r.found && r.clicked && r.changed === false && /没变/.test(r.note), "画面没变就照实说：" + JSON.stringify(r));
    const c = await by(T, "pc_click").run({ n: r.n });
    assert.ok(c.changed === false && /别当成已经成功/.test(c.note), "pc_click 也一样");
    assert.match(pc.RULES, /failed\.code/);   // 没做成：看停在哪一步、为什么，把目标写具体再交
    console.log("✓ 点了但画面一点没变：返回 changed=false，提醒先看一眼、别跟老师说已经成功");
  }

  // 3) Windows 拦下（目标软件是管理员身份）：如实报错、强停，不再重试
  {
    const world = makeWorld({ blocked: true }), asked = [], or = oracle(world, asked);
    const pc = PC.create({ driver: world.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or.trace });
    const T = pc.tools({ look: or.look });
    let err = null; try { await by(T, "pc_click").run({ x: 500, y: 500 }); } catch (e) { err = e; }
    assert.ok(err && err.code === "INPUT_BLOCKED" && err.halt && /管理员身份/.test(err.message), "说清楚是被管理员身份的软件挡住了：" + (err && err.message));
    err = null; try { await by(T, "pc_type").run({ text: "你好" }); } catch (e) { err = e; }
    assert.ok(err && err.code === "INPUT_BLOCKED", "打字被拦也照实报");
    // 光标挪不过去（锁屏、确认框、被限制住）
    const w2 = makeWorld({ stuck: true }); const pc2 = PC.create({ driver: w2.drv, workdir: require("os").tmpdir(), rng: () => 0.5 });
    err = null; try { await by(pc2.tools({ look: or.look }), "pc_click").run({ x: 500, y: 500 }); } catch (e) { err = e; }
    assert.ok(err && err.code === "INPUT_BLOCKED" && /鼠标没能移到/.test(err.message), "光标没到位：" + (err && err.message));
    console.log("✓ 系统拦下 / 光标没到位：不再假装成功，报出原因（管理员身份、锁屏、确认框）并强停");
  }

  // 4) 老版本注入器只回数字：照旧能用，不误报
  {
    const world = makeWorld(); const old = { ...world.drv, input: async (ev) => { await world.drv.input(ev); return ev.length; } };
    const pc = PC.create({ driver: old, workdir: require("os").tmpdir(), rng: () => 0.5 });
    const c = await by(pc.tools({}), "pc_click").run({ x: Math.round(((BOX.x + 150) / W) * 1000), y: Math.round(((BOX.y + 18) / H) * 1000) });
    assert.ok(c.ok && c.changed === true && world.st.focused, "老注入器也照常点：" + JSON.stringify(c));
    console.log("✓ 老版本注入器（只回数字）照常能用");
  }

  // 5) pc_look 截的是窗口：模型按窗口截图报的坐标要换回整屏，再给 pc_click
  {
    const world = makeWorld();
    // 没有原图截屏能力（grab）时，pc_look find 走"看窗口截图报坐标"这条路
    const drv = { ...world.drv, grab: null, shotWindow: async () => ({ url: "data:,", w: 1200, h: 750, win: { ...WIN }, screen: { w: W, h: H }, title: "酷狗音乐" }), shot: async () => ({ url: "data:," }) };
    const pc = PC.create({ driver: drv, workdir: require("os").tmpdir(), rng: () => 0.5 });
    // 搜索框中心在窗口里的位置（按窗口截图 0～1000）
    const fx = Math.round(((BOX.x + BOX.w / 2 - WIN.x) / WIN.w) * 1000), fy = Math.round(((BOX.y + BOX.h / 2 - WIN.y) / WIN.h) * 1000);
    const T = pc.tools({ look: async () => `顶上有搜索框\n{"found":true,"x":${fx},"y":${fy}}` });
    const r = await by(T, "pc_look").run({ find: "搜索框" });
    assert.ok(r.found && r.found.x && r.found.y, JSON.stringify(r));
    const ex = Math.round(((BOX.x + BOX.w / 2) / W) * 1000), ey = Math.round(((BOX.y + BOX.h / 2) / H) * 1000);
    assert.ok(Math.abs(r.found.x - ex) <= 2 && Math.abs(r.found.y - ey) <= 2, `换回整屏坐标：${r.found.x},${r.found.y}（应为 ${ex},${ey}；原来直接用窗口坐标会是 ${fx},${fy}）`);
    const c = await by(T, "pc_click").run({ x: r.found.x, y: r.found.y });
    assert.ok(c.ok && world.st.focused, "按换算后的坐标点，真的点中了搜索框");
    console.log(`✓ pc_look 截窗口时坐标换回整屏（${fx},${fy} → ${r.found.x},${r.found.y}），按它点能点中`);
  }

  // 7) 捞小智自己弹回前台（以前 8 秒没动作就自动恢复）：动手前发现前台是捞小智，切回酷狗再点、再打字
  {
    const world = makeWorld(), asked = [], or = oracle(world, asked);
    const pc = PC.create({ driver: world.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or.trace, debugFind: false });
    const T = pc.tools({ look: or.look });
    await by(T, "pc_focus").run({ id: 7 });
    world.st.fg = "self";   // 模型想下一步的时候，捞小智弹回来了
    const r = await by(T, "pc_type").run({ text: "强军战歌", into: "搜索框", enter: true });
    assert.ok(r.ok && r.clickedInto, JSON.stringify(r));
    assert.equal(world.st.fg, 7, "切回了酷狗"); assert.ok(world.st.focusCalls >= 2, "动手前自己切回去了");
    assert.ok(world.st.focused && world.st.text === "强军战歌" && world.st.entered, "字打进了酷狗的搜索框，回车也按了：" + JSON.stringify(world.st.text));
    console.log("✓ 捞小智自己弹回前台：动手前发现了，先切回酷狗，再点进搜索框打字、回车——不再打进捞小智自己");
  }

  // 8) 不要求像人：鼠标直接移过去、停一下、按下松开（没有曲线轨迹）；pc_find 找到就点（默认），click=false 才只找不点
  {
    const world = makeWorld(), asked = [], or = oracle(world, asked);
    const pc = PC.create({ driver: world.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or.trace, debugFind: false });
    const T = pc.tools({ look: or.look });
    const r0 = await by(T, "pc_find").run({ what: "搜索框", click: false });
    assert.ok(r0.found && !r0.clicked && !world.st.focused, "click=false：只找不点");
    world.st.events.length = 0;
    const r = await by(T, "pc_find").run({ what: "搜索框" });
    assert.ok(r.clicked && world.st.focused, "不写 click 也直接点：" + JSON.stringify(r));
    const kinds = world.st.events.map((e) => e.t + (e.t === "sleep" ? e.ms : ""));
    assert.ok(kinds.filter((k) => k === "move").length >= 2 && kinds.slice(0, kinds.indexOf("sleep120")).every((k) => k === "move" || /^sleep\d+$/.test(k)), "光标走过去（几步，不一下跳到）：" + kinds.join(","));
    assert.deepEqual(kinds.slice(-4), ["sleep120", "down", "sleep40", "up"], "到了停 0.12 秒、按下、按住一下再松开：" + kinds.join(","));
    // into 找不到：不打字（以前会打到不知道哪去）
    const w2 = makeWorld(); const pc2 = PC.create({ driver: w2.drv, workdir: require("os").tmpdir(), rng: () => 0.5, debugFind: false });
    const r2 = await by(pc2.tools({ look: async (i, q) => (/bbox_2d/.test(q) ? '{"found":false}' : /编号/.test(q) ? "0" : "无") }), "pc_type").run({ text: "你好", into: "评论框" });
    assert.ok(!r2.ok && r2.typed === false && !w2.st.events.some((e) => e.t === "text"), "找不到输入框：一个字都不打：" + JSON.stringify(r2));
    assert.match(pc.RULES, /goal[\s\S]*scope[\s\S]*done_condition/); assert.match(pc.RULES, /别猜软件自己的快捷键/);
    console.log("✓ 不要求像人：直接移过去点；pc_find 默认找到就点；pc_type 的 into 找不到输入框就不打字");
  }

  // 9) 屏幕缩放 150%：Windows 报的窗口像素和截图对不上，按比例换算，照样只在酷狗窗口里找、点得准
  {
    const world = makeWorld({ dpi: true }), asked = [], or = oracle(world, asked);
    const pc = PC.create({ driver: world.drv, workdir: require("os").tmpdir(), rng: () => 0.5, trace: or.trace, debugFind: false });
    const r = await by(pc.tools({ look: or.look }), "pc_find").run({ what: "搜索框" });
    assert.ok(r.clicked && world.st.focused, JSON.stringify(r));
    const rg = or.reg();
    assert.ok(rg && Math.abs(rg.x - WIN.x) <= 2 && Math.abs(rg.y - WIN.y) <= 2 && Math.abs(rg.w - WIN.w) <= 2 && Math.abs(rg.h - WIN.h) <= 2, "裁出来的正好是酷狗窗口：" + JSON.stringify(rg) + " 应为 " + JSON.stringify(WIN));
    console.log("✓ 屏幕缩放 150%：窗口位置按比例换算，照样只在酷狗窗口里找、点得准");
  }

  // 10) 只读系统目录的命令放行；删、挪、覆盖系统文件照样拦
  assert.ok(!PC.fatal('dir /b /ad C:\\WINDOWS\\System32\\DriverStore\\FileRepository') && !PC.fatal('powershell -NoProfile -Command "Get-ChildItem C:\\WINDOWS\\System32\\drivers"'));
  assert.ok(PC.fatal("del /f C:\\Windows\\System32\\x.dll") && PC.fatal("echo x > C:\\Windows\\System32\\a.txt") && PC.fatal("format c:"));
  console.log("✓ 命令：只读系统目录（dir、Get-ChildItem）放行；删、挪、覆盖系统文件照样拦");

  console.log("操作电脑整条链路：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
