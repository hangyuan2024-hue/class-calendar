// 操作电脑时找准位置（core/pc.js 的 pc_find、core/raster.js）：按名字找 → 标号挑 → 画格子放大找 → 核对；
//   被挡住的不算；不让模型自己估坐标
const assert = require("assert"), zlib = require("zlib");
const PC = require("../core/pc");
const R = require("../core/raster");
const UIDETECT = require("../core/uidetect");
const ok = (m) => console.log("✓ " + m);
const by = (T, n) => T.find((t) => t.name === n);
const rgbAt = (im, x, y) => { const i = (y * im.w + x) * 4; return [im.data[i + 2], im.data[i + 1], im.data[i]]; };

(async () => {
  // ---------- 1. 画图 ----------
  const im = R.make(200, 100, [255, 255, 255]);
  R.rect(im, 10, 10, 50, 30, [230, 25, 75], 2);
  assert.deepEqual(rgbAt(im, 10, 20), [230, 25, 75]); assert.deepEqual(rgbAt(im, 30, 25), [255, 255, 255], "框里面不涂");
  const t = R.text(im, 100, 50, "B2", 3); assert.equal(t.h, 27);
  assert.deepEqual(R.cellOf("在 c2 这一格", 6, 4), { c: 2, r: 1 }); assert.equal(R.cellOf("G1", 6, 4), null); assert.equal(R.cellOf("无", 6, 4), null); assert.deepEqual(R.cellOf("B-3", 4, 3), { c: 1, r: 2 });
  const c = R.crop(im, 150, 80, 100, 100); assert.deepEqual([c.w, c.h], [50, 20], "裁到边上自动收窄");
  const s = R.scale(R.make(10, 10, [0, 0, 255]), 40, 30); assert.deepEqual([s.w, s.h], [40, 30]); assert.deepEqual(rgbAt(s, 20, 15), [0, 0, 255]);
  const g = R.make(600, 400, [255, 255, 255]); R.grid(g, 6, 4); { const p = rgbAt(g, 100, 200); assert.ok(p[0] > 220 && p[1] < 40, "格子线：" + p); }
  const gf = R.gridFrame(R.make(600, 400, [0, 200, 0]), 6, 4); assert.ok(gf.w > 600 && gf.h > 400, "表头在图外面");
  { const M = gf.w - 600; assert.deepEqual(rgbAt(gf, M + 50, M + 50), [0, 200, 0], "格子里不写字，不盖住东西"); }
  R.cross(g, 300, 200, 10); assert.deepEqual(rgbAt(g, 300, 200), [255, 0, 0]);
  const png = R.png(R.make(3, 2, [1, 2, 3]));
  assert.equal(png.slice(1, 4).toString(), "PNG");
  const idat = png.indexOf("IDAT"), len = png.readUInt32BE(idat - 4), raw = zlib.inflateSync(png.slice(idat + 4, idat + 4 + len));
  assert.equal(raw.length, (3 * 3 + 1) * 2); assert.deepEqual([...raw.slice(1, 4)], [1, 2, 3], "BGRA → RGB");
  ok("画图：框、编号字、格子、十字；格子名（C2、B-3）；裁到边上收窄；双线性缩放；PNG 编码（BGRA → RGB）");

  // ---------- 2. 找位置 ----------
  const ev = [], asked = [];
  let items = [], answers = [];
  const shot = R.make(1200, 800, [240, 240, 240]);
  const drv = {
    available: () => true,
    windows: async () => [], focus: async () => true, ui: async () => ({ window: "x", items: [] }),
    uiAll: async () => ({ window: "网易云音乐", items }),
    input: async (e) => { ev.push(...e); return e.length; },
    grab: async () => shot, encode: null, shot: async () => ({ url: "data:," }), open: async () => ({}), apps: async () => [],
    busy: () => {}, idle: () => {},
  };
  const look = async (imgs, q) => { asked.push({ q, img: imgs[0] }); const a = answers.shift(); if (a == null) throw new Error("没准备回答：" + q.slice(0, 40)); return a; };
  const pc = PC.create({ driver: drv, workdir: require("os").tmpdir(), rng: () => 0.5 });
  const T = pc.tools({ look });
  const find = by(T, "pc_find");

  // 按名字：准到像素，不用看图；被挡住的不算
  items = [
    { scope: "window", type: "按钮", name: "播放", x: 0.5, y: 0.9, w: 0.02, h: 0.03 },
    { scope: "desktop", type: "列表项", name: "网易云音乐", x: 0.01, y: 0.1, w: 0.04, h: 0.08, cover: true },
    { scope: "taskbar", type: "按钮", name: "开始", x: 0, y: 0.96, w: 0.03, h: 0.04 },
  ];
  let r = await find.run({ what: "播放按钮" });
  assert.ok(r.found && r.n === 1 && r.x === 510 && r.y === 915 && r.sure && /按名字/.test(r.how), JSON.stringify(r));
  assert.equal(asked.length, 0, "按名字找到：不用看图");
  answers = ['{"found":false}', "0", "无"];   // 先问"框出来"（找不到），再标号挑、画格子
  r = await find.run({ what: "网易云音乐" });
  assert.ok(!r.found && /win\+d/.test(r.note), "被挡住的桌面图标不能点：" + JSON.stringify(r));
  r = await by(PC.create({ driver: { ...drv, grab: null } }).tools({ look }), "pc_find").run({ what: "网易云音乐" });
  assert.ok(!r.found && /win\+d/.test(r.note), "被挡住：叫它先显示桌面：" + JSON.stringify(r));
  // 点：用 Windows 报的位置的正中间
  await by(T, "pc_click").run({ n: (await find.run({ what: "播放" })).n });
  const dn = ev.find((e) => e.t === "down"); assert.ok(Math.abs(dn.x - 0.51) < 1e-9 && Math.abs(dn.y - 0.915) < 1e-9);
  ok("按名字找：前面的窗口、任务栏、桌面图标一起找，位置是 Windows 报的（准）；被挡住的不算，叫它先 win+d");

  // 名字对不上（图标没字）：标号挑 + 核对
  items = [
    { scope: "window", type: "按钮", name: "", x: 0.1, y: 0.1, w: 0.03, h: 0.04 },
    { scope: "window", type: "按钮", name: "ic_play", x: 0.6, y: 0.5, w: 0.03, h: 0.04 },
    { scope: "window", type: "按钮", name: "ic_next", x: 0.7, y: 0.5, w: 0.03, h: 0.04 },
  ].filter((x) => x.name);
  asked.length = 0; answers = ['{"found":false}', "2", "是"];
  r = await find.run({ what: "下一首" });
  assert.ok(r.found && r.name === "ic_next" && /标号/.test(r.how) && r.sure, JSON.stringify(r));
  assert.match(asked[0].q, /bbox_2d/); assert.match(asked[1].q, /编号/); assert.match(asked[2].q, /红色圆圈/);
  assert.ok(/^data:image\/png;base64,/.test(asked[1].img), "截图上画了框和编号送去");
  // 挑了但核对说不对 → 不信它，画格子放大找
  asked.length = 0; answers = ['{"found":false}', "1", "不是", "C2", "B2", "B2", "B2", "是"];
  r = await find.run({ what: "下一首" });
  assert.ok(r.found && /格子/.test(r.how) && r.sure, JSON.stringify(r));
  assert.equal(r.x, 374); assert.equal(r.y, 311, "四轮越放越细：C2 → B2 → B2 → B2");
  assert.match(asked[3].q, /6 列 × 4 行/); assert.match(asked[4].q, /4 列 × 4 行/); assert.match(asked[6].q, /3 列 × 3 行/);
  ok("名字对不上：框出来标号让看图模型挑，再画红圈核对；核对说不对就画格子放大找");

  // 读不出按钮的软件：直接画格子；核对不像 → sure=false，不自动点
  items = []; asked.length = 0; answers = ['{"found":false}', "A1", "D3", "C3", "B2", "不是"];
  r = await find.run({ what: "发送按钮", click: true });
  assert.ok(r.found && r.sure === false && !r.clicked, "核对不像：不自动点，告诉它不确定");
  answers = ['{"found":false}', "无"]; r = await find.run({ what: "不存在的东西" });
  assert.ok(!r.found && /没找到/.test(r.note));
  // 找到、核对过：click=true 直接点
  answers = ['{"found":false}', "F4", "D3", "C3", "B2", "是"]; ev.length = 0;
  r = await find.run({ what: "右下角的按钮", click: true, double: true });
  assert.ok(r.clicked && ev.filter((e) => e.t === "down").length === 2, "双击");
  ok("读不出按钮的软件：画格子四轮放大找；核对不像就不自动点；没有就说没有；click=true 核对过直接点");

  // 真的找得准吗：一个「会看图」的假模型（解开送来的图，找绿色小图标在哪一格 / 红十字是不是压在它上面）
  //   屏幕 1920×1080，24×24 的小图标放在各种位置（包括贴边、压在格子线上），找到的点必须落在图标里
  const decode = (u) => {
    const b = Buffer.from(u.split(",")[1], "base64"); let o = 8, w = 0, h = 0; const parts = [];
    while (o < b.length) { const L = b.readUInt32BE(o), ty = b.toString("ascii", o + 4, o + 8), d = b.slice(o + 8, o + 8 + L); if (ty === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); } if (ty === "IDAT") parts.push(d); o += 12 + L; }
    const raw = zlib.inflateSync(Buffer.concat(parts)); return { w, h, at: (x, y) => { const i = y * (w * 3 + 1) + 1 + x * 3; return [raw[i], raw[i + 1], raw[i + 2]]; } };
  };
  const centroid = (img, test) => { let sx = 0, sy = 0, n = 0; for (let y = 0; y < img.h; y++) for (let x = 0; x < img.w; x++) if (test(img.at(x, y))) { sx += x; sy += y; n++; } return n ? { x: sx / n, y: sy / n } : null; };
  const smartLook = async (imgs, q) => {
    const img = decode(imgs[0]), g = centroid(img, ([r, gg, b]) => gg > 150 && r < 90 && b < 90);
    const m = q.match(/(\d+) 列 × (\d+) 行/);
    if (m) {   // 表头那一圈（白底）去掉再算在哪一格
      if (!g) return "无"; const cols = +m[1], rows = +m[2];
      let M = 0; while (M < 80 && img.at(M + 2, Math.floor(img.h / 2))[1] === 255 && img.at(Math.floor(img.w / 2), M + 2)[1] === 255) M++;
      const mx = (() => { let x = 0; while (x < 80 && !(img.at(x, img.h - 3)[1] !== 255)) x++; return x; })(), my = (() => { let y = 0; while (y < 80 && !(img.at(img.w - 3, y)[1] !== 255)) y++; return y; })();
      const W = img.w - mx, H = img.h - my;
      return String.fromCharCode(65 + Math.min(cols - 1, Math.max(0, Math.floor(((g.x - mx) / W) * cols)))) + (Math.min(rows - 1, Math.max(0, Math.floor(((g.y - my) / H) * rows))) + 1);
    }
    if (/红色圆圈/.test(q)) { const rc = centroid(img, ([r, gg, b]) => r > 240 && gg < 20 && b < 20); return g && rc && Math.hypot(g.x - rc.x, g.y - rc.y) < 14 ? "是" : "不是"; }
    return "0";
  };
  let hits = 0;
  const spots = [[30, 30], [1890, 1050], [1590, 535], [960, 540], [319, 269], [1281, 811], [5, 700], [700, 1070], [1440, 270], [1100, 433]];
  for (const [cx, cy] of spots) {
    const scr = R.make(1920, 1080, [235, 238, 242]);
    for (let k = 0; k < 40; k++) R.fill(scr, (k * 137) % 1900, (k * 89) % 1060, 30, 18, [120 + (k % 5) * 20, 120, 160]);   // 一些别的东西
    R.fill(scr, cx - 12, cy - 12, 24, 24, [20, 200, 60]);
    const p2 = PC.create({ driver: { ...drv, uiAll: async () => ({ items: [] }), grab: async () => scr }, workdir: require("os").tmpdir() });
    const rr = await by(p2.tools({ look: smartLook }), "pc_find").run({ what: "绿色的图标" });
    const px = (rr.x / 1000) * 1920, py = (rr.y / 1000) * 1080;
    if (rr.found && Math.abs(px - cx) <= 12 && Math.abs(py - cy) <= 12) hits++;
    else console.log("  没落在图标上：", [cx, cy], "→", [Math.round(px), Math.round(py)], rr.sure);
  }
  assert.equal(hits, spots.length, `24×24 的图标，${spots.length} 个位置命中 ${hits} 个`);
  ok(`画格子放大找真的准：1920×1080 屏幕上 24×24 的小图标（贴边、压格子线），${spots.length} 个位置全部点在图标上`);

  // ---------- 看不见屏幕(看图模型坏/没开通)+ 软件读不出按钮:立刻讲清楚,反复空看就强停 ----------
  {
    let dead = true;
    const blindLook = async () => { if (dead) throw new Error("看图模型没开通（管理员没填 Key）"); return "无"; };
    // 读不出按钮(uiAll 空) + 看图抛错
    const pcB = PC.create({ driver: { ...drv, uiAll: async () => ({ window: "酷狗音乐", items: [] }), grab: async () => shot }, workdir: require("os").tmpdir(), rng: () => 0.5 });
    const TB = pcB.tools({ look: blindLook });
    const fb = by(TB, "pc_find");
    let r = await fb.run({ what: "搜索框" });
    assert.ok(!r.found && r.blind && /看不见屏幕/.test(r.note) && /酷狗音乐/.test(r.note) && /开通看图/.test(r.note), "看不见又读不出:直说,给出路:" + JSON.stringify(r));
    // 反复找同一个东西:连着没找到 3 次,第 4 次强停(halt)
    await fb.run({ what: "搜索框" });   // failFinds 2
    await fb.run({ what: "搜索框输入区域" });   // failFinds 3
    let halted = null;
    try { await fb.run({ what: "顶部的搜索" }); } catch (e) { halted = e; }
    assert.ok(halted && halted.halt && /先停下来/.test(halted.message) && /自己点|开通看图/.test(halted.message), "空转到头:强停,并告诉老师怎么办:" + (halted && halted.message));
    // 看图好了(有个能用的模型):同样的软件读不出,但画格子能找到→不再 blind
    dead = false;
    const pcOk = PC.create({ driver: { ...drv, uiAll: async () => ({ items: [] }), grab: async () => { const g = R.make(1200, 800, [240, 240, 240]); R.fill(g, 580, 40, 40, 30, [20, 200, 60]); return g; } }, workdir: require("os").tmpdir(), rng: () => 0.5 });
    r = await by(pcOk.tools({ look: smartLook }), "pc_find").run({ what: "绿色的图标" });
    assert.ok(r.found && !r.blind, "看图能用:照常画格子找到");
    // 只是没动手看了几次(没失败),到第 6 次也停(别无意义地盯着)
    const pcP = PC.create({ driver: { ...drv, uiAll: async () => ({ items: [{ scope: "window", type: "按钮", name: "别的", x: 0.1, y: 0.1, w: 0.02, h: 0.02 }] }), grab: async () => shot }, workdir: require("os").tmpdir(), rng: () => 0.5 });
    const TP = pcP.tools({ look: async () => "无" });
    let stop2 = null;
    for (let i = 0; i < 8 && !stop2; i++) try { await by(TP, "pc_windows").run({}); } catch (e) { stop2 = e; }
    assert.ok(stop2 && stop2.halt, "光看不动手:看几次也强停");
    // 真点了一下就清零,不会误停
    const pcR = PC.create({ driver: { ...drv, uiAll: async () => ({ items: [] }), grab: async () => shot }, workdir: require("os").tmpdir(), rng: () => 0.5 });
    const TR = pcR.tools({ look: async () => "无" });
    for (let i = 0; i < 4; i++) await by(TR, "pc_windows").run({});
    await by(TR, "pc_keys").run({ keys: "esc" });   // 动手了,清零
    for (let i = 0; i < 4; i++) await by(TR, "pc_windows").run({});   // 不该停
    ok("看不见+读不出:立刻讲清楚给出路;反复空看(找不到 3 次 / 只看不动手 6 次)就强停;看图能用照常找;动手了就清零不误停");
  }

  // 本地 CV 兜底：窗口一个按钮都读不出（酷狗这类自绘界面），只靠截图里画的方块，本地框出来标号挑
  {
    const W = 1280, H = 800;
    const scr = R.make(W, H, [245, 245, 245]);
    const draw = (x, y, w, h, bg) => { R.rect(scr, x, y, w, h, [120, 120, 120]); R.fill(scr, x + 2, y + 2, w - 4, h - 4, bg); };
    draw(520, 360, 140, 52, [70, 140, 240]);   // 一个蓝按钮（中心约 590,386 → 0.461,0.4825）
    draw(900, 120, 40, 40, [60, 60, 60]);        // 一个小图标
    const cvBoxes = UIDETECT.detect({ w: W, h: H, data: scr.data });
    assert.ok(cvBoxes.length >= 2, "本地 CV 能从截图里框出按钮和图标：" + cvBoxes.length);
    // 窗口读不出任何按钮，但截图能看；标号挑中 1 号、核对通过
    const drvCv = { ...drv, uiAll: async () => ({ window: "酷狗音乐", items: [] }), ui: async () => ({ window: "酷狗音乐", items: [] }), grab: async () => ({ w: W, h: H, data: scr.data }) };
    let picks = ['{"found":false}', "1", "是"]; const lookCv = async (imgs, q) => { askedCv.push(q); return picks.shift(); };
    const askedCv = [];
    const pcCv = PC.create({ driver: drvCv, workdir: require("os").tmpdir(), rng: () => 0.5 });
    const rc = await by(pcCv.tools({ look: lookCv }), "pc_find").run({ what: "播放按钮" });
    assert.ok(rc.found && /本地框出来/.test(rc.how), "窗口读不出时，本地 CV 框出来标号挑也能找到：" + JSON.stringify(rc));
    assert.match(askedCv[0], /bbox_2d/); assert.match(askedCv[1], /编号/);
    ok("读不出按钮的软件：本地 CV 从原图里框出能点的东西，标号让看图模型挑一个（省掉来回画格子）");
  }

  // 规矩：不让模型自己估坐标
  // 模型只说编号或描述，位置由本机定（屏幕不给坐标）；看不见屏幕别重试
  assert.match(pc.RULES, /字典语/); assert.match(pc.RULES, /不写坐标、不写编号/); assert.match(pc.RULES, /BLIND/); assert.match(pc.RULES, /别重试/);
  assert.match(by(T, "pc_click").desc, /不要自己估/);
  console.log("找准位置：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
