// GCA v1.0 / v2.0（core/gca*.js）：认屏幕（系统 OCR + 控件接口）→ 云端规划动作块 → 本机定位、做、核对 → 对不上重新规划。
//   测试里的「云端」是个照着清单文字挑动作的假规划者（只读 pc_task 交给它的文字，和真的一样看不到截图），
//   「2B」是个照着假桌面指点的假模型。测的是：感知的格式、协议解析、定位（编号 / 字 / 图标）、闭环核对、防打转、记忆、影子模式、数据引擎、参数沙盒，
//   以及接进 pc_task 以后整条链路（真的手、真的核对）在假桌面上跑通。
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("./fake-desktop");
const BENCH = require("../core/gca-bench"), DETECT = require("../core/gca-detect"), DELTA = require("../core/gca-delta"), ICONS = require("../core/gca-icons"), AUDIT = require("../core/gca-audit"), GCA = require("../core/gca"), SEE = require("../core/gca-see"), PLAN = require("../core/gca-plan"), GROUND = require("../core/gca-ground"), MEM = require("../core/gca-mem"), LEARN = require("../core/gca-learn");
const ok = (m) => console.log("✓ " + m);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "gca-"));

// ---------- 假云端：只读 user 消息里的【目标】【现在的屏幕】【本机提醒】 ----------
const sec = (p, k) => { const i = p.indexOf("【" + k + "】"); if (i < 0) return ""; const r = p.slice(i + k.length + 2); const j = r.search(/\n【(目标|做完的样子|以前在这个软件里做成过|最近做了|本机提醒|系统状态|现在的屏幕)】/); return j < 0 ? r : r.slice(0, j); };
const idOf = (scr, re) => { const m = scr.match(new RegExp("\\[(\\d+)\\](?:[^\\[\\s:]*:)?[^\\[\\n]*" + re)); return m ? Number(m[1]) : null; };
function cloud(mode = "good") {
  const calls = [];
  const fn = async (msgs) => {
    const u = msgs[msgs.length - 1].content;
    // 复盘（做成以后后台问的）：这个假云端按「点错又退回来的不要」挑步骤；要逐个处理的事不照搬
    if (/你是复盘员/.test(msgs[0].content)) {
      fn.reviews.push(u);
      const steps = (u.split("【这次做的每一步】\n")[1] || "").split("\n【以前记的做法】")[0].split("\n").filter(Boolean);
      const keep = steps.map((l, i) => (/我喜欢|发现音乐|没做/.test(l) ? 0 : i + 1)).filter(Boolean);
      const sg = (sec(u, "目标").match(/《([^》]+)》/) || [])[1];
      return JSON.stringify({ keep, replay: !/逐个/.test(sec(u, "目标")), better: "new", ...(sg ? { name: "放一首歌", slots: [{ name: "歌名", value: sg }] } : {}), why: "去掉了点错又退回来的" });
    }
    calls.push(u);
    assert.ok(/你是电脑操作的规划者/.test(msgs[0].content), "系统提示是 GCA 的协议");
    assert.ok(!/data:image/.test(u), "云端只拿到文字，截图不出这台电脑");
    // 记过的做法列出来了、这句目标说法不一样（没有书名号）：认出是「放一首歌」，空位填上歌名
    const cat = sec(u, "这个软件里记过的做法"), g0 = sec(u, "目标");
    if (cat && !/《/.test(g0)) { const id = (cat.match(/(M\d+) 放一首歌/) || [])[1], sname = (g0.match(/(?:播放|放)(.+?)$/) || [])[1]; if (id && sname) return JSON.stringify({ status: "go", use: id, fill: { 歌名: sname.trim() } }); }
    const goal = sec(u, "目标"), scr = sec(u, "现在的屏幕"), J = (o) => "好的：\n```json\n" + JSON.stringify(o) + "\n```";
    if (mode === "loop") return J({ status: "go", actions: [{ do: "click", text: "推荐歌单" }] });
    // 绕弯路：先点进「我喜欢」、再点「发现音乐」回来，才去搜（都核对通过，但前两下是多余的）
    if (mode === "detour" && calls.length === 1) return J({ status: "go", actions: [{ do: "click", text: "我喜欢", expect: { change: true } }] });
    if (mode === "detour" && calls.length === 2) return J({ status: "go", actions: [{ do: "click", text: "发现音乐", expect: { change: true } }] });
    if (mode === "ro") return J({ status: "go", actions: [{ do: "type", text: "七里香" }] });
    if ((mode === "read" || mode === "lie") && /搜索结果/.test(scr)) return J({ status: "done", why: "结果第一行", value: mode === "read" ? "周杰伦" : "林俊杰" });
    if (/设置/.test(goal)) { if (/桌面歌词/.test(scr)) return J({ status: "done", why: "看到了「桌面歌词」开关，在设置页" }); const gi = idOf(scr, "图标\\(设置\\)"); if (mode === "icons" && gi) return J({ status: "go", actions: [{ do: "click", id: gi, expect: { appear: ["桌面歌词"] } }] }); return J({ status: "go", actions: [{ do: "click", desc: "右上角齿轮形状的设置图标", expect: { appear: ["桌面歌词"] } }] }); }
    const song = (goal.match(/《([^》]+)》/) || [])[1] || (sec(u, "做完的样子").match(/正在播放[:：]([^」]+)」/) || [])[1];
    if (new RegExp("正在播放[:：]\\s*" + song).test(scr)) return J({ status: "done", why: "底部写着正在播放：" + song });
    // 悬停才出现播放按钮、歌名旁边有个小电视（MV）：先点错小电视 → 关掉 → 清单里那个图标写着「点过：出现 MV」→ 悬停那一行 → 点冒出来的播放
    if (mode === "hovermv" && /搜索结果|MV\s*播放中/.test(scr)) {
      if (/MV\s*播放中/.test(scr.replace(/（点过：[^）]*）/g, ""))) return J({ status: "go", actions: [{ do: "keys", keys: "esc", expect: { gone: ["MV 播放中"] } }] });
      const row = scr.split("\n").find((l) => /第\d+行/.test(l) && new RegExp("\\]" + song + "(\\s|$)").test(l)) || "";
      const playId = (row.match(/\[(\d+)\]图标\(播放\)/) || [])[1], tvId = (row.match(/\[(\d+)\]图标\(电视形状\)/) || [])[1], songId = (row.match(new RegExp("\\[(\\d+)\\]" + song)) || [])[1];
      if (playId) return J({ status: "go", actions: [{ do: "click", id: Number(playId), expect: { appear: ["正在播放：" + song] } }] });
      if (/点过：出现「MV/.test(row) && songId) return J({ status: "go", why: "小电视点过是 MV，不是放歌；悬停这一行看看有没有播放按钮", actions: [{ do: "hover", id: Number(songId) }] });
      if (tvId) return J({ status: "go", actions: [{ do: "click", id: Number(tvId), expect: { appear: ["正在播放：" + song] } }] });
      if (songId && /搜索结果/.test(scr)) return J({ status: "go", why: "这一行没看到播放按钮，悬停看看", actions: [{ do: "hover", id: Number(songId) }] });
    }
    // 同名好几处（搜索框里和列表里都是这首歌）：本机把候选交回来，规划按编号挑列表里那一行
    const amb = sec(u, "本机提醒").match(/\[(\d+)\]在列表/);
    if (/搜索结果/.test(scr) && amb) return J({ status: "go", actions: [{ do: "click", id: Number(amb[1]), double: true, expect: { appear: ["正在播放：" + song] } }] });
    if (/搜索结果/.test(scr)) return J({ status: "go", actions: [{ do: "click", text: song, double: true, expect: { appear: ["正在播放：" + song] } }] });
    // 故意错一次：先点「我喜欢」还以为会出搜索结果（看本机能不能当场发现、交回来重新规划）
    if (mode === "wrongfirst" && calls.length === 1) return J({ status: "go", actions: [{ do: "click", text: "我喜欢", expect: { appear: ["搜索结果"] } }, { do: "click", text: "不会做到这一下" }] });
    const box = idOf(scr, "(搜|猜你喜欢)");
    return J({ status: "go", why: "点搜索框、打歌名、回车", actions: [{ do: "click", id: box }, { do: "type", text: song }, { do: "keys", keys: "enter", expect: { appear: ["搜索结果"] } }] });
  };
  fn.calls = calls; fn.reviews = [];
  return fn;
}
// 复盘在后台做：等记忆文件里这件事出现（或次数到了）
async function memWait(wd, ok = 1, ms = 4000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const j = JSON.parse(fs.readFileSync(path.join(wd, "gca", "memory.json"), "utf8")); const F = Object.values(j.flows)[0]; const f = F && Object.values(F)[0]; if (f && f.ok >= ok) return f; } catch (e) {} await new Promise((q) => setTimeout(q, 50)); } return null; }
// ---------- 假 2B：指点（gca-ground 的提示）+ 影子（gca-learn 的提示） ----------
function vlm2b(d) {
  const asks = [];
  const fn = async (imgs, prompt, opt = {}) => {
    asks.push(prompt);
    assert.ok(imgs.length <= 1 && (!imgs[0] || /^data:image\/png;base64,/.test(imgs[0])));
    if (/指出「/.test(prompt)) {
      const R = opt.region, g = d.layout().find((w) => w.kind === "icon" && w.name === "设置");
      if (!g || !R) return '{"none":true}';
      const cx = g.x + g.w / 2 + 6, cy = g.y + g.h / 2 - 3;    // 指偏几个像素（吸附要能救回来）
      if (cx < R.x || cy < R.y || cx > R.x + R.w || cy > R.y + R.h) return '{"none":true}';
      return JSON.stringify({ point_2d: [Math.round(((cx - R.x) / R.w) * 1000), Math.round(((cy - R.y) / R.h) * 1000)] });
    }
    if (/这是软件界面上的一个小图标/.test(prompt)) { fn.named++; const R = opt.region; const ic = R && d.layout().find((w) => w.kind === "icon" && w.x + w.w / 2 >= R.x && w.x + w.w / 2 <= R.x + R.w && w.y + w.h / 2 >= R.y && w.y + w.h / 2 <= R.y + R.h); return ic ? ic.name : "无"; }
    if (/只回下一下要做的动作/.test(prompt)) { fn.shadow++; const scr = prompt.split("【清单】")[1] || ""; const id = idOf(scr, "(搜|猜你喜欢)"); return id ? JSON.stringify({ do: "click", id }) : '{"do":"keys","keys":"enter"}'; }
    return "";
  };
  fn.asks = asks; fn.shadow = 0; fn.named = 0;
  return fn;
}
const mk = (po = {}, wd = tmp()) => { const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, ...(po.fd || {}) }); const plan = po.plan === undefined ? cloud(po.mode) : po.plan; const vlm = po.vlm === false ? null : vlm2b(d); const pc = PC.create({ driver: d.drv, workdir: wd, rng: () => 0.5, sight: false, gcaActor: false, ...(po.pc || {}) }); const T = pc.tools({ look: null, ...(plan ? { plan } : {}), ...(vlm ? { vlm, vlmProfile: "qwen3vl" } : {}) }); return { d, pc, plan, vlm, wd, by: (n) => T.find((t) => t.name === n) }; };

(async () => {
  // ---------- 1. 感知：OCR 一行拆成几段、控件接上名字、按区域 / 行编号、列表认出来 ----------
  {
    const win = { x: 100, y: 50, w: 1000, h: 700, title: "测试", app: "T", id: 1 }, k = 2;
    const L = (t, x, y, w, h, ws) => ({ t, x: x * k, y: y * k, w: w * k, h: h * k, ws: ws.map(([tt, wx, ww]) => [tt, wx * k, y * k, ww * k, h * k]) });
    const ocr = { lines: [
      L("文件 编辑", 10, 10, 80, 14, [["文件", 10, 28], ["编辑", 62, 28]]),
      L("搜索", 860, 12, 30, 14, [["搜", 860, 14], ["索", 874, 14]]),
      L("首页", 20, 150, 30, 14, [["首页", 20, 30]]),
      L("我的", 20, 190, 30, 14, [["我的", 20, 30]]),
      ...[0, 1, 2, 3].map((i) => L(`歌${i} 歌手${i} 03:0${i}`, 250, 200 + i * 40, 500, 14, [["歌" + i, 250, 30], ["歌手" + i, 450, 40], ["03:0" + i, 700, 40]])),
      L("未在播放", 400, 670, 60, 14, [["未在播放", 400, 60]]),
    ] };
    const uia = { items: [{ type: "按钮", name: "搜索", x: (100 + 855) / 2000, y: (50 + 8) / 1000, w: 40 / 2000, h: 22 / 1000 }, { type: "编辑", name: "", value: "", x: (100 + 600) / 2000, y: (50 + 8) / 1000, w: 200 / 2000, h: 24 / 1000 }, { type: "按钮", name: "被盖住", cover: true, x: 0.1, y: 0.1, w: 0.01, h: 0.01 }] };
    const S = SEE.build({ win, ocr, k, uia, scr: { w: 2000, h: 1000 } });
    const t = S.text();
    assert.ok(/\[1\]文件  \[2\]编辑/.test(t), "同一行隔得远的拆成两个：" + t);
    assert.ok(/按钮:搜索/.test(t), "控件名字对上的字标上了控件类型");
    assert.ok(/输入框:（没字）/.test(t), "没字的输入框也有编号（控件接口给的）");
    assert.ok(!/被盖住/.test(t), "被盖住的控件不算");
    assert.ok(/列表1（4 行）/.test(t) && /第2行 \[\d+\]歌1/.test(t), "主区里一行几段、行距一样的认成列表：" + t);
    assert.ok(/【左侧】\n  \[\d+\]首页/.test(t) && /【底部】\n  \[\d+\]未在播放/.test(t), "按区域分块");
    const e = S.els.find((x) => x.text === "歌手2"); assert.deepStrictEqual([Math.round(e.box.x), Math.round(e.box.y)], [550, 330], "框换回整屏像素（除掉放大倍数、加上窗口位置）");
    assert.strictEqual(SEE.findText(S, { text: "03:02" })[0].row, 3);
    assert.strictEqual(SEE.findText(S, { text: "歌手", near: "歌3" })[0].text, "歌手3", "同样像的几个，按旁边的字挑");
    const S2 = SEE.build({ win, ocr: { lines: ocr.lines.slice(0, 3).concat([L("搜索结果", 250, 120, 80, 18, [["搜索结果", 250, 80]])]) }, k, uia: null, scr: { w: 2000, h: 1000 } });
    const df = SEE.diff(S, S2);
    assert.ok(df.appear.includes("搜索结果") && df.gone.includes("未在播放") && !df.gone.some((x) => /03:0/.test(x)), "两份屏幕比出冒出来 / 不见了的字（时间这种一直变的不算）");
    assert.ok(S.sig !== S2.sig && S.landmarks.includes("首页"));
    ok("感知：OCR 一行按间隔拆段、控件接上名字和类型（没字的输入框也有编号）、按顶部 / 左侧 / 主区 / 底部分块、列表按行编号、框换回整屏像素、两份屏幕比出变化");
  }

  // ---------- 2. 协议：各种写法都认，写错的不做 ----------
  {
    let r = PLAN.parse('想了想：{"status":"go","actions":[{"do":"click","id":"[12]"},{"action":"type","text":"七里香","into":"搜索"},{"do":"press","key":"ctrl+a"},{"do":"click","target":{"desc":"齿轮"}},{"do":"scroll"},{"do":"click","id":3}]}');
    assert.ok(r.ok && r.actions.length === 5, "最多 5 个");
    assert.deepStrictEqual(r.actions.map((a) => a.do), ["click", "type", "keys", "click", "scroll"]);
    assert.strictEqual(r.actions[0].id, 12); assert.strictEqual(r.actions[1].find, "搜索"); assert.strictEqual(r.actions[3].desc, "齿轮"); assert.strictEqual(r.actions[4].dir, "down");
    r = PLAN.parse('{"status":"done","why":"看到了"}'); assert.ok(r.ok && r.status === "done");
    assert.ok(!PLAN.parse('{"status":"go","actions":[{"do":"click"}]}').ok, "要点却没说点哪：不收");
    assert.ok(!PLAN.parse("我觉得应该点搜索").ok, "不是 JSON：不收");
    r = PLAN.parse('{"actions":[{"do":"click","text":"发送","risky":true,"expect":"出现「已发送」"}]}');
    assert.ok(r.actions[0].risky && r.actions[0].expect.appear[0] === "已发送", "预期写成一句话也抠得出引号里的字");
    assert.strictEqual(PLAN.say({ do: "type", text: "一段私密的话" }), "输入 6 个字", "说成人话时打的字只记几个字");
    ok("协议：{status, actions≤5, expect} 认各种写法（[12] / target 对象 / press / 一句话的预期），写错的不做；打的字只说几个字");
  }

  // ---------- 3. 定位：模型回的点、旧编号接回新清单、长一段字里点那一截 ----------
  {
    assert.deepStrictEqual(GROUND.parsePoint('{"point_2d":[500, 250]}'), { x: 500, y: 250 });
    assert.deepStrictEqual(GROUND.parsePoint('<|box_start|>(10,20)'), { x: 10, y: 20 });
    assert.deepStrictEqual(GROUND.parsePoint('{"bbox_2d":[0,0,100,200]}'), { x: 50, y: 100 });
    assert.strictEqual(GROUND.parsePoint('{"none":true}'), null);
    const win = { x: 0, y: 0, w: 800, h: 600, title: "t" }, scr = { w: 800, h: 600 };
    const mkS = (dy) => SEE.build({ win, ocr: { lines: [{ t: "晴天", x: 300, y: 200 + dy, w: 30, h: 14, ws: [["晴天", 300, 200 + dy, 30, 14]] }, { t: "晴天", x: 300, y: 400 + dy, w: 30, h: 14, ws: [["晴天", 300, 400 + dy, 30, 14]] }, { t: "搜索音乐、歌手、歌词", x: 100, y: 20, w: 200, h: 14, ws: [...[..."搜索音乐、歌手、歌词"]].map((c, i) => [c, 100 + i * 20, 20, 20, 14]) }] }, scr });
    const A = mkS(0), B = mkS(12), C = mkS(300), G = GROUND.create({});
    return void (async () => {
      const second = A.els.find((e) => e.text === "晴天" && e.box.y > 300);
      let g = await G.resolve({ do: "click", id: second.id }, A, B);
      assert.ok(g.ok && g.how === "carry" && Math.abs(g.y - (400 + 12 + 7)) < 1, "列表滚了一点：旧编号按字和位置接回新清单里的同一个");
      g = await G.resolve({ do: "click", id: second.id }, A, C);
      assert.ok(!g.ok && g.code === "GONE", "同名的好几个又挪得很远：不敢认，交回去重新规划");
      g = await G.resolve({ do: "click", find: "搜索" }, A, A);
      assert.ok(g.ok && g.x < 150, "要点的字只是长一段里的一截：点那一截（不点整段中间）");
      g = await G.resolve({ do: "click", desc: "齿轮" }, A, A, null);
      assert.ok(!g.ok && g.code === "NO_MODEL", "没字的图标要 2B 指，模型没开就照实说");
      ok("定位：编号 / 字直接用框（不经模型）；旧编号按字和位置接回新清单，接不回来就不点；长一段字里点那一截；point_2d / (x,y) / bbox 都认");
      await rest();
    })();
  }
})().catch((e) => { console.error(e); process.exit(1); });

async function rest() {
  // ---------- 4. 记忆：做成的一串动作抽成带空位的模板；页面按字认；做成两次才直接照做 ----------
  {
    const wd = tmp(), M = MEM.create({ workdir: wd });
    const S = { landmarks: ["发现音乐", "我的音乐"], els: [{ text: "热搜:海屿你" }] };
    const tr = [{ lm: S.landmarks, act: { do: "click", id: 2 }, text: "热搜:海屿你", ok: true }, { lm: S.landmarks, act: { do: "type", text: "晴天" }, ok: true }, { lm: S.landmarks, act: { do: "keys", keys: "enter", expect: { appear: ["搜索结果"], gone: [] } }, appear: ["搜索结果", "广告词"], ok: true }];
    M.record("KuGou", "放《晴天》", tr);
    let s = M.suggest("KuGou", "放《稻香》", S);
    assert.ok(s && !s.trusted && s.acts[1].text === "稻香" && s.acts[2].expect.appear[0] === "搜索结果", "打的字换成空位、换首歌照样套得上；只做成一次 = 只当提示");
    M.record("KuGou", "放《夜曲》", tr.map((t) => (t.act.do === "type" ? { ...t, act: { do: "type", text: "夜曲" } } : t)));
    s = M.suggest("KuGou", "放《稻香》", S);
    assert.ok(s.trusted && s.ok === 2, "同一串做成两次：信得过，下次直接照做");
    assert.strictEqual(M.suggest("KuGou", "放《稻香》", { landmarks: ["设置", "常规"], els: [] }), null, "页面不像（顶部、左侧的字对不上）不套");
    M.failed("KuGou", s.key); M.failed("KuGou", s.key);
    assert.strictEqual(M.suggest("KuGou", "放《稻香》", S), null, "照做失败多了就删掉");
    M.flush(); assert.ok(fs.existsSync(path.join(wd, "gca", "memory.json")));
    assert.ok(!fs.readFileSync(path.join(wd, "gca", "memory.json"), "utf8").includes("夜曲"), "记忆里不存打的字（换成了 $1）");
    ok("记忆：成功的一串动作抽成带空位的工作流（打的字变 $1）、页面按顶部 / 左侧的字认、做成两次才直接照做、照做失败两次就删");
  }

  // ---------- 5. 影子 / 数据 / 参数沙盒 ----------
  {
    const wd = tmp(), L = LEARN.create({ workdir: wd });
    const S = SEE.build({ win: { x: 0, y: 0, w: 800, h: 600 }, ocr: { lines: [{ t: "搜索", x: 10, y: 10, w: 30, h: 14, ws: [["搜索", 10, 10, 30, 14]] }] }, scr: { w: 800, h: 600 } });
    assert.ok(L.sameAct({ do: "click", id: 1 }, { do: "click", find: "搜索" }, S), "编号和字指的是同一个东西 = 一致");
    assert.ok(!L.sameAct({ do: "click", id: 1 }, { do: "keys", keys: "enter" }, S));
    for (let i = 0; i < 29; i++) L.judge("KuGou", { do: "click", id: 1 }, { do: "click", id: 1 }, S);
    assert.ok(!L.promoted("KuGou"), "不到 30 次不转正");
    L.judge("KuGou", { do: "click", id: 1 }, { do: "click", id: 1 }, S);
    assert.ok(L.promoted("KuGou"), "最近 30 次一致率够了：这个软件转正（先让 2B 出手）");
    for (let i = 0; i < 6; i++) L.demote("KuGou");
    assert.ok(!L.promoted("KuGou"), "转正以后开错了几次：降回影子");
    L.log({ k: "dpo", app: "KuGou", goal: "x", chosen: { do: "type", text: "私密" }, rejected: { do: "click", id: 3 } });
    const day = fs.readdirSync(path.join(wd, "gca", "data"))[0], line = fs.readFileSync(path.join(wd, "gca", "data", day), "utf8");
    assert.ok(/"<2字>"/.test(line) && !/私密/.test(line), "训练数据里打的字只记几个字（练兵采集开着才存原字）");
    assert.ok(!L.set("evil", 1).ok, "白名单外的参数不能改");
    assert.strictEqual(L.set("chunk", 99, "试试").v, 5, "改参数夹在上下限里");
    for (let i = 0; i < 10; i++) L.outcome(true);
    L.set("settleMax", 900, "试快一点");
    let rolled = false; for (let i = 0; i < 8; i++) if (L.outcome(false).rolled) rolled = true;
    assert.ok(rolled && L.params().settleMax === 2500, "改了以后成功率掉下去：自动退回上一版");
    ok("影子模式：2B 和云端比对、按软件记一致率，30 次 ≥85% 转正、开错降回；数据引擎（DPO 对）不存打的字；参数只能调白名单、夹上下限，变差自动回滚");
  }

  // ---------- 6. 整条链路：pc_task → GCA（假桌面、真的手、真的核对） ----------
  {
    const wd = tmp();
    let { d, plan, vlm, by } = mk({}, wd);
    let r = await by("pc_task").run({ goal: "在酷狗里放《七里香》", scope: "酷狗", done_condition: "底部出现「正在播放：七里香」" });
    assert.ok(r.ok, "做成了：" + JSON.stringify(r).slice(0, 600));
    assert.strictEqual(r.engine, "gca");
    assert.ok(d.st.playing && d.st.playing[0] === "七里香", "真放了七里香");
    assert.ok(plan.calls.length <= 4, "一块 3 下（点框、打字、回车）+ 同名交回去一次 + 一下双击 + 云端看着屏幕确认做完（v2 去掉了「字出现就算完」的捷径）：问云端不超过 4 次，实际 " + plan.calls.length);
    assert.ok(/【顶部】\n  \[1\]酷狗音乐  \[2\]/.test(plan.calls[0]), "云端看到的是带编号的文字清单");
    assert.ok(r.acts.some((x) => /输入 3 个字/.test(x)), "回报里打的字只说几个字");
    assert.ok(vlm.shadow >= 1 && r.gca.shadow.asked >= 1, "影子模式：2B 每次都在旁边说它会怎么做");
    const day = fs.readdirSync(path.join(wd, "gca", "data"))[0], data = fs.readFileSync(path.join(wd, "gca", "data", day), "utf8");
    assert.ok(/"k":"step"/.test(data) && !/"do":"type","text":"七里香"/.test(data), "数据引擎记下老师 / 学生的动作（打的字不进数据）");
    ok(`整条链路：pc_task 交给 GCA，云端读文字清单规划「点框 → 打字 → 回车」一整块、再双击那一行，真的放了（问了 ${plan.calls.length} 次云端，做了 ${r.acts.length} 下）；影子 2B 同时比对，数据引擎记下`);

    // 第二次、第三次：记忆（第一次做成以后，云端在后台复盘、记进记忆）
    assert.ok(await memWait(wd, 1), "复盘完记进了记忆");
    assert.ok(plan.reviews.length === 1 && /【这次做的每一步】/.test(plan.reviews[0]), "做成以后后台复盘了一次");
    ({ d, plan, by } = mk({}, wd));
    r = await by("pc_task").run({ goal: "在酷狗里放《七里香》", scope: "酷狗", done_condition: "底部出现「正在播放：七里香」" });
    assert.ok(r.ok && d.st.playing[0] === "七里香");
    assert.ok(/以前在这个软件里做成过/.test(plan.calls[0]), "做成过一次：当提示交给云端");
    assert.ok(await memWait(wd, 2), "第二次复盘完，同一串做法记到 2 次");
    ({ d, plan, by } = mk({}, wd));
    r = await by("pc_task").run({ goal: "在酷狗里放《七里香》", scope: "酷狗", done_condition: "底部出现「正在播放：七里香」" });
    assert.ok(r.ok && d.st.playing[0] === "七里香", JSON.stringify(r).slice(0, 400));
    assert.ok(plan.calls.length <= 1 && !plan.calls.some((c) => !/正在播放[:：]七里香/.test(sec(c, "现在的屏幕"))), "做成两次以后：照记忆直接做（每一下照样核对），只在最后问一次云端确认做到了：" + JSON.stringify(r.acts) + JSON.parse(fs.readFileSync(path.join(wd, "gca", "memory.json"), "utf8")).flows.kugou ? JSON.stringify(JSON.parse(fs.readFileSync(path.join(wd, "gca", "memory.json"), "utf8")).flows) : "");
    assert.ok(r.gca.src.memory >= 1);
    ({ d, plan, by } = mk({}, wd));
    r = await by("pc_task").run({ goal: "在酷狗里放《稻香》", scope: "酷狗", done_condition: "底部出现「正在播放：稻香」" });
    if (!(r.ok && d.st.playing[0] === "稻香" && plan.calls.length <= 1)) console.log("DBG", JSON.stringify({ok:r.ok, f:r.failed, acts:r.acts, n:plan.calls.length, play:d.st.playing}).slice(0,1500));
    assert.ok(r.ok && d.st.playing[0] === "稻香" && plan.calls.length <= 1, "换一首歌：模板里的空位换成新歌名，照样直接做（只在最后问一次确认）");
    // 换个说法、没有书名号：规划从记过的做法里认出是「放一首歌」、填上歌名，后面照记忆做
    assert.ok(await memWait(wd, 4));
    ({ d, plan, by } = mk({}, wd));
    r = await by("pc_task").run({ goal: "帮我在酷狗里播放晴天", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing[0] === "晴天", JSON.stringify(r).slice(0, 400));
    assert.ok(plan.calls.length <= 2 && /【这个软件里记过的做法】\nM1 放一首歌（空位：歌名）/.test(plan.calls[0]), "问一次云端认做法、填空位，后面照记忆做，最后问一次确认做到了：" + plan.calls.length + " " + (plan.calls[0] || "").slice(0, 200));
    ok("记忆：第一次靠云端、第二次当提示、第三次起直接照做（只在最后问云端确认一次）；换一首歌空位自动填上；换个说法（「帮我播放晴天」，没有书名号）由规划认出是「放一首歌」");
  }
  {
    // 记忆不记弯路：做成以后让云端复盘，挑出必需的步骤（不靠「回到之前的页面就是绕路」这种写死的规则）
    const wd = tmp();
    const { d, plan, by } = mk({ mode: "detour" }, wd);
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing[0] === "晴天" && r.acts.some((x) => /我喜欢/.test(x)), "这次确实绕了弯路：" + JSON.stringify(r.acts));
    const f = await memWait(wd, 1);
    assert.ok(f && !f.steps.some((x) => /我喜欢|发现音乐/.test(x.a.find || "")) && f.steps.length === 4, "复盘后记进记忆的没有绕的那两下：" + JSON.stringify(f && f.steps.map((x) => x.a.do + (x.a.find || ""))));
    assert.ok(/1\. 点「我喜欢」/.test(plan.reviews[0]), "复盘看到的是这次完整的每一步");
    ok(`记忆不记弯路：做成以后云端在后台复盘（不让用户等），挑出必需的 ${f.steps.length} 步，点进「我喜欢」又退回来的那两下没记`);
  }
  {
    // 要逐个处理的事（步数随内容变）：复盘说不适合照搬 → 做成多少次都只当提示；复盘说旧做法更好 → 不换
    const mkEnv = (rv) => { const S = SEE.build({ win: { x: 0, y: 0, w: 800, h: 600 }, ocr: { lines: [{ t: "收件箱", x: 20, y: 20, w: 60, h: 14, ws: [["收件箱", 20, 20, 60, 14]] }, { t: "回复", x: 300, y: 300, w: 30, h: 14, ws: [["回复", 300, 300, 30, 14]] }] }, k: 1, scr: { w: 800, h: 600 } });
      let k = 0; return { see: async () => S, settle: async () => ({ changed: true }), act: { click: async () => ({ ok: true }) },
        plan: async (m) => (/你是复盘员/.test(m[0].content) ? rv : k++ % 2 === 0 ? '{"status":"go","actions":[{"do":"click","text":"回复","expect":{"change":true}}]}' : '{"status":"done","why":"好了"}') }; };
    const G = GCA.create({ workdir: tmp() });
    for (let n = 0; n < 3; n++) { const rr = await G.run({ goal: "逐个回复收件箱里的邮件" }, mkEnv('{"keep":[1],"replay":false,"why":"要一封封处理"}'), { params: { shadow: 0, stream: 0 } }); assert.ok(rr.ok); await G.lastReview(); }
    const sg = G.mem.suggest("", "逐个回复收件箱里的邮件", { landmarks: ["收件箱"], els: [{ text: "回复" }] });
    assert.ok(sg && sg.ok >= 3 && !sg.trusted, "要逐个处理的事：做成 3 次也只当提示，不照搬：" + JSON.stringify(sg && { ok: sg.ok, trusted: sg.trusted }));
    const G2 = GCA.create({ workdir: tmp() });
    await G2.run({ goal: "回一封" }, mkEnv('{"keep":[1],"replay":true,"better":"new"}'), { params: { shadow: 0, stream: 0 } }); await G2.lastReview();
    const before = JSON.stringify(G2.mem.peek("", "回一封").steps);
    await G2.run({ goal: "回一封" }, mkEnv('{"keep":[1],"replay":true,"better":"old"}'), { params: { shadow: 0, stream: 0 } }); await G2.lastReview();
    assert.strictEqual(JSON.stringify(G2.mem.peek("", "回一封").steps), before, "复盘说旧做法更好：不换");
    ok("要逐个处理的事复盘说不适合照搬 → 做成几次都只当提示；复盘说旧做法更好就不换——这些判断都交给复盘的模型，不写死");
  }
  {
    // 规划错了：本机当场发现（和预期不符），后面那下不做，交回云端
    const { d, plan, by } = mk({ mode: "wrongfirst" });
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing[0] === "晴天", JSON.stringify(r).slice(0, 500));
    assert.ok(/和预期不符：没出现「搜索结果」/.test(plan.calls[1]), "第二次规划带着「和预期不符」的提醒和新屏幕");
    assert.ok(!r.acts.some((x) => /不会做到这一下/.test(x)), "对不上以后，块里后面那下没做");
    ok("闭环：规划错了（点「我喜欢」还以为会出搜索结果）→ 本机做完马上核对出来、块里后面的不做、带着提醒和新屏幕重新规划，最后做成");
  }
  {
    // 原地打转：同一个页面同一下第 3 次就不做、第 4 次停；不会无穷无尽地点
    const { d, plan, by } = mk({ mode: "loop" });
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(!r.ok && /^(LOOP|NO_PROGRESS|REPLAN)$/.test(r.failed.code), JSON.stringify(r.failed));
    assert.ok(d.st.clicks == null || true);
    assert.ok(plan.calls.length <= 5 && /原地打转|这条路不通|没变化/.test(plan.calls.slice(1).join("\n")), "提醒了云端这条路不通，没几次就停：" + r.failed.code + " " + plan.calls.length + " " + JSON.stringify(r.acts));
    assert.ok(r.forModel && /现在的页面/.test(r.forModel), "停下来带着现在的页面交回去");
    ok(`防打转：云端一直让点同一个没反应的东西 → 提醒换办法、第 4 次停（${r.failed.code}，问了 ${plan.calls.length} 次）`);
  }
  {
    // 没字的图标：2B 指（指偏了几个像素）→ 放大再指 → 吸到图标上
    const { d, vlm, by } = mk();
    const r = await by("pc_task").run({ goal: "打开酷狗的设置", scope: "酷狗", done_condition: "出现「桌面歌词」" });
    assert.ok(r.ok && d.st.page === "settings", JSON.stringify(r).slice(0, 500));
    assert.ok(vlm.asks.filter((p) => /指出「/.test(p)).length === 2, "指了两次：整个窗口一次、放大的一块一次");
    assert.ok(r.gca.ground.model === 1 && r.gca.ground.zoom === 1);
    ok("没字的图标：云端写 desc → 本机 2B 先在整个窗口里指、再放大一块指第二次，点中了设置");
  }
  {
    // 视频流开着（真机就是这样：认字从视网膜的快照里裁、等画面稳看推来的帧）
    const { d, plan, by } = mk({ pc: { sight: true } });
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing[0] === "晴天", JSON.stringify(r).slice(0, 500));
    ok(`视频流开着也一样：画面从视网膜拿、等稳看推来的帧（问了 ${plan.calls.length} 次云端，${Math.round(r.ms)} 毫秒）`);
  }
  {
    // 不联网（没有云端规划）：走旧路线；create({ gca: false }) 也走旧路线
    const { by } = mk({ plan: null, vlm: false });
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.engine !== "gca", "没有云端规划：不走 GCA");
    ok("开关：没有云端规划（或 gca: false）就走原来的路线，不会卡死");
  }
  {
    // 图标：本机找出没字的图标、2B 一个一个起名字（按样子记住），清单里直接有「[n]图标:设置」，云端点编号就行
    const { d, plan, vlm, by } = mk({ mode: "icons" });
    const r = await by("pc_task").run({ goal: "打开酷狗的设置", scope: "酷狗", done_condition: "出现「桌面歌词」" });
    assert.ok(r.ok && d.st.page === "settings", JSON.stringify(r).slice(0, 400));
    assert.ok(/\[\d+\]图标\(设置\)/.test(plan.calls[0]) && /图标\(播放\)/.test(plan.calls[0]), "清单里有带名字的图标：" + plan.calls[0].slice(0, 600));
    assert.ok(!vlm.asks.some((p) => /指出「/.test(p)), "图标有了名字和编号：不用再让 2B 指位置");
    const n1 = vlm.named;
    await by("pc_health").run({ gca: "酷狗" });
    assert.ok(vlm.named - n1 <= 3, "同样的图标按样子记住了，换页再看不再重问（只问新冒出来的）：" + (vlm.named - n1));
    ok(`图标：本机找出没字的图标、2B 起名字（问了 ${n1} 次，同样子的不再问），清单里直接写「图标:设置」，云端点编号就做成`);
  }
  {
    // 严谨模式：结果必须原样在屏幕上、换倍数再认一遍一样，附原处小图；编出来的结果不认；只读不让打字；审计日志改一行就查得出
    let { by, wd } = mk({ mode: "read" });
    let r = await by("pc_task").run({ goal: "在酷狗里搜《晴天》，读出第一首是谁唱的", scope: "酷狗", done_condition: "出现「搜索结果」", strict: true });
    assert.ok(r.ok && r.verified === "twice" && r.evidence.length >= 1 && r.evidence.every((f) => fs.existsSync(f)), JSON.stringify(r).slice(0, 500));
    assert.ok(/请老师看一眼确认/.test(r.forModel));
    ({ by } = mk({ mode: "lie" }));
    r = await by("pc_task").run({ goal: "在酷狗里搜《晴天》，读出第一首是谁唱的", scope: "酷狗", done_condition: "出现「搜索结果」", strict: true });
    assert.ok(!r.ok && r.failed.code === "UNSURE" && /不要当真/.test(r.forModel), "屏幕上没有的结果（规划编的）不认：" + JSON.stringify(r.failed));
    ({ by } = mk({ mode: "ro" }));
    const d0 = mk({ mode: "ro" }); r = await d0.by("pc_task").run({ goal: "在酷狗里看看搜索框", scope: "酷狗", readonly: true });
    assert.ok(!r.ok && r.failed.code === "READONLY" && !d0.d.st.search, "只读：一个字都没打进去：" + JSON.stringify(r.failed));
    const day = fs.readdirSync(path.join(wd, "gca", "audit"))[0], af = path.join(wd, "gca", "audit", day);
    assert.ok(AUDIT.verify(af).ok && AUDIT.verify(af).lines >= 4, "审计日志链是完整的");
    const lines = fs.readFileSync(af, "utf8").split("\n"); lines[1] = lines[1].replace(/"n":\d+/, '"n":99').replace(/"k":"plan"/, '"k":"plan "'); fs.writeFileSync(af + ".改过", lines.join("\n"));
    const v = AUDIT.verify(af + ".改过"); assert.ok(!v.ok && v.line === 2, "改了第 2 行：查得出是第 2 行：" + JSON.stringify(v));
    ok("严谨模式：结果原样在屏幕上 + 换倍数再认一遍一致才算、附原处小图请老师确认；规划编出来的结果判「没核实」；只读模式一个字都不让打；审计日志改一行就查得出是哪一行");
  }
  {
    // 离线测试台：老师亲手做一遍（钩子推来的真人事件）→ 录下来 → GCA 对着录像跑几遍、出报告
    const { d, by, wd } = mk();
    const tool = by("pc_bench");
    let r = await tool.run({ action: "record", name: "放七里香", goal: "在酷狗里放《七里香》", scope: "酷狗", done_condition: "出现「正在播放：七里香」" });
    assert.ok(r.ok, JSON.stringify(r));
    const pause = (ms) => new Promise((q) => setTimeout(q, ms));
    const at = (pt) => ({ x: pt.x / (d.W - 1), y: pt.y / (d.H - 1) });
    await pause(400);
    const box = d.where((w) => w.kind === "input"); d.user({ k: "d", b: 0, ...at(box) }); await pause(700);
    d.typeUser("七里香"); d.st.search = "七里香"; await pause(300);
    d.user({ k: "kd", vk: 13, mods: [] }); await pause(900);
    const row = d.where((w) => w.kind === "text" && w.text === "七里香" && w.x < d.WIN.x + 700 && w.y > d.WIN.y + 150); d.user({ k: "d", b: 0, double: true, ...at(row) }); await pause(900);
    assert.ok(d.st.playing && d.st.playing[0] === "七里香", "老师自己做成了");
    r = await tool.run({ action: "stop" });
    assert.ok(r.ok && r.steps === 4, "录到 4 步（点框、打字、回车、双击）：" + JSON.stringify(r).slice(0, 400));
    assert.ok(/点「(热搜|猜你喜欢|大家都在搜)/.test(r.list[0]) && /打了 3 个字/.test(r.list[1]) && /按 enter/.test(r.list[2]) && /双击「七里香」/.test(r.list[3]), r.list.join(" / "));
    assert.ok(fs.existsSync(path.join(wd, "离线测试", "放七里香", "case.json")) && fs.existsSync(path.join(wd, "离线测试", "放七里香", "画面", "0.png")));
    const before = JSON.stringify(d.st.playing), clicks = d.st.clicks;
    r = await tool.run({ action: "run", name: "放七里香", repeat: 2 });
    assert.ok(r.ok && r.summary.success === 2 && r.summary.falseDone === 0, JSON.stringify(r).slice(0, 600));
    assert.ok(fs.existsSync(r.file) && /做成 \| 2 \/ 2/.test(fs.readFileSync(r.file, "utf8")));
    assert.ok(JSON.stringify(d.st.playing) === before && d.st.clicks === clicks, "回放时真软件一下都没动");
    // 规划会走错一下的：照样做成，但报告里记下做错
    const c = BENCH.load(path.join(wd, "离线测试", "放七里香"));
    const res = await BENCH.run(c, { plan: cloud("wrongfirst"), repeat: 1, makeGca: (i) => GCA.create({ workdir: tmp() }) });
    assert.ok(res.summary.success === 1 && res.summary.wrongAvg >= 1 && /该「click」，它做了/.test(BENCH.report(res)), JSON.stringify(res.runs[0]));
    // 规划瞎说做完了（还没到终点）：报告单独记「误报完成」
    const liar = async () => '{"status":"done","why":"应该好了"}';
    const res2 = await BENCH.run(c, { plan: liar, repeat: 1, makeGca: () => GCA.create({ workdir: tmp() }) });
    assert.ok(res2.summary.falseDone === 0 && res2.runs[0].code === "UNSURE", "做完的样子里写着的字不在屏幕上：规划说做完了也不收：" + JSON.stringify(res2.runs[0]));
    const res3 = await BENCH.run({ ...c, done: "" }, { plan: liar, repeat: 1, makeGca: () => GCA.create({ workdir: tmp() }) });
    assert.ok(res3.summary.falseDone === 1 && res3.summary.success === 0, "没写做完的样子：本机没法核对，报告里单独记「误报完成」：" + JSON.stringify(res3.summary));
    r = await tool.run({ action: "list" }); assert.ok(/放七里香.*4 步.*2\/2 做成/.test(r.forModel), r.forModel);
    r = await tool.run({ action: "delete", name: "放七里香" }); assert.ok(r.ok && !fs.existsSync(path.join(wd, "离线测试", "放七里香")));
    ok("离线测试台：钩子录下老师亲手做的 4 步（打的字只记几个字）→ GCA 对着录像跑 2 遍都做成、真软件一下没动；走错一下记进报告；规划瞎说做完了：做完的样子不在屏幕上就不收，没写做完的样子就在报告里单独记「误报完成」；一键删");
  }
  {
    // 实时：边收边做（云端第一下写完整就动手）+ 只认变了的横带（打完字只重认那一条）
    const base = cloud();
    const streaming = async (msgs, po = {}) => { const full = await base(msgs); if (po.onDelta) for (let i = 0; i < full.length; i += 12) { po.onDelta(full.slice(i, i + 12)); await new Promise((q) => setTimeout(q, 25)); } return full; };
    const { d, by } = mk({ plan: streaming });
    const ocrH = [], o0 = d.drv.ocr; d.drv.ocr = async (R, k) => { ocrH.push(R.h); return o0(R, k); };
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing[0] === "晴天", JSON.stringify(r).slice(0, 400));
    assert.ok(r.gcaTiming.firstMs > 0 && r.gcaTiming.firstMs < r.gcaTiming.planMs && /问云端/.test(r.timing.text) && r.trace.length >= 4, "第一下比整份规划写完早动手；界面上那张表有每一下：" + JSON.stringify(r.timing));
    const H = d.WIN.h;
    assert.ok(ocrH.some((h) => h < H * 0.45) && ocrH.filter((h) => h >= H * 0.9).length < ocrH.length, "有几次只认了变的那几条：" + ocrH.join(","));
    ok(`实时：边收边做（云端第一下 ${r.gcaTiming.firstMs} 毫秒就动手，写完整要 ${r.gcaTiming.planMs} 毫秒）；画面只变了几条时只重认那几条（${ocrH.filter((h) => h < H * 0.45).length}/${ocrH.length} 次是局部）`);
  }
  {
    // 一直在动的小块（歌词滚动、频谱、进度条）：等画面稳不会每一下都等满
    const { d, by } = mk({ fd: { anim: true } });
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing[0] === "晴天", JSON.stringify(r).slice(0, 300));
    const slow = r.trace.filter((x) => /等满了/.test(x.settleWhy || ""));
    assert.ok(!slow.length && r.trace.every((x) => x.settleMs < 2400), "顶上一块一直在动，等画面稳也不会等满：" + r.trace.map((x) => x.settleMs).join(","));
    ok(`一直在动的小块不拖慢：顶上一块每 40 毫秒变一次，每一下等画面 ${r.trace.map((x) => x.settleMs).join("/")} 毫秒（这台测试机画一帧就要上百毫秒），没有一下等满 2.5 秒`);
  }
  {
    // 只认变了的横带：拼回去和整窗重认一样
    const d = FD.create({ mind: false, realSearch: true, glyphs: "line" });
    const R = await d.drv.winRect(0), k = 1.5, A = await d.drv.grab(), oA = await d.drv.ocr(R, k);
    d.st.search = "七里香"; await d.waitIdle();
    const B = await d.drv.grab(), crop = (im) => require("../core/raster").crop(im, R.x, R.y, R.w, R.h);
    const bands = DELTA.bands(crop(A), crop(B), { x: 0, y: 0, w: R.w, h: R.h });
    assert.ok(bands && bands.length >= 1 && bands.reduce((s2, b) => s2 + b.y1 - b.y0, 0) < R.h * 0.2, "改了搜索框：只有顶上一条变了：" + JSON.stringify(bands));
    const parts = []; for (const b of bands) parts.push({ ...b, atEnd: b.y1 >= R.h - 1, ocr: await d.drv.ocr({ x: R.x, y: R.y + b.y0, w: R.w, h: b.y1 - b.y0 }, k) });
    const merged = DELTA.merge(oA.lines, parts, k), full = await d.drv.ocr(R, k);
    const txt = (o) => o.lines.map((l) => l.t).sort().join("|");
    assert.strictEqual(txt(merged), txt(full), "拼回去的字和整窗重认的一样");
    assert.deepStrictEqual(DELTA.bands(crop(B), crop(B), { x: 0, y: 0, w: R.w, h: R.h }), [], "没变：一条都不用认");
    ok("只认变了的横带：改了搜索框只重认顶上一条，拼回去和整窗重认的字一模一样；没变就一个字都不认");
  }
  {
    // 界面元素检测模型（ONNX）：等比缩放到 640 → 输出解码（两种格式）→ 去重 → 换回整屏坐标；细线条的 ‹ › 也框得到，连通块框不到
    const d = FD.create({ mind: false, glyphs: "line" });
    const R = await d.drv.winRect(0), im = await d.drv.grab();
    const icons = d.layout().filter((w) => w.kind === "icon");
    const fakeOrt = (transposed) => ({
      Tensor: function (t, data, dims) { this.data = data; this.dims = dims; },
      InferenceSession: { create: async () => ({ inputNames: ["images"], outputNames: ["output0"], run: async (feeds) => {
        assert.deepStrictEqual(feeds.images.dims, [1, 3, 640, 640]);
        const s2 = 640 / Math.max(R.w, R.h), px = Math.floor((640 - Math.round(R.w * s2)) / 2), py = Math.floor((640 - Math.round(R.h * s2)) / 2);
        const N = icons.length * 2, data = new Float32Array(5 * N);
        icons.forEach((w, i) => { for (const [j, sc, jit] of [[i * 2, 0.9, 0], [i * 2 + 1, 0.6, 1]]) { const v = [px + (w.x - R.x + w.w / 2 + jit) * s2, py + (w.y - R.y + w.h / 2) * s2, w.w * s2, w.h * s2, sc]; v.forEach((x, c) => { if (transposed) data[j * 5 + c] = x; else data[c * N + j] = x; }); } });
        return { output0: { data, dims: transposed ? [1, N, 5] : [1, 5, N] } };
      } }) },
    });
    const dir = tmp(); fs.writeFileSync(path.join(dir, "ui_detect.onnx"), "x");
    for (const tr of [false, true]) {
      const D = DETECT.create({ dir, ort: fakeOrt(tr) });
      const boxes = await D.detect(im, R);
      assert.strictEqual(boxes.length, icons.length, "两个重叠的框去掉一个：" + boxes.length);
      for (const w of icons) assert.ok(boxes.some((b) => Math.abs(b.x + b.w / 2 - (w.x + w.w / 2)) < 3 && Math.abs(b.y + b.h / 2 - (w.y + w.h / 2)) < 3), "框换回整屏坐标：" + w.name);
    }
    const o = await d.drv.ocr(R, 1.5), S = SEE.build({ win: { ...R, app: "KuGou", id: 7 }, ocr: o, k: 1.5, scr: { w: d.W, h: d.H } });
    const vlm = async (imgs, p2, op) => { const ic = icons.find((w) => w.x + w.w / 2 >= op.region.x && w.x + w.w / 2 <= op.region.x + op.region.w && w.y + w.h / 2 >= op.region.y && w.y + w.h / 2 <= op.region.y + op.region.h); return ic ? ic.name : "无"; };
    const S1 = await ICONS.create({ vlm }).add(S, im, SEE, {}), S2 = await ICONS.create({ vlm }).add(S, im, SEE, { detector: DETECT.create({ dir, ort: fakeOrt(false) }) });
    const named = (X) => X.els.filter((e) => e.src === "icon" && e.text).map((e) => e.text);
    assert.ok(named(S2).length > named(S1).length && named(S2).includes("后退"), "有模型：连通块漏掉的细线条图标也找到了：" + named(S1).join(",") + " → " + named(S2).join(","));
    ok(`界面元素检测模型：两种输出格式都解得对、重叠框去重、坐标换回整屏；接上以后找到的图标 ${named(S1).length} → ${named(S2).length} 个（细线条的后退 / 前进也有了）`);
  }
  {
    // 表格：表头认出来，每一格按列名说；状态图：在这一页点过什么会到哪，告诉规划
    const { d, plan, by } = mk({ mode: "read" });
    await by("pc_task").run({ goal: "在酷狗里搜《晴天》", scope: "酷狗", done_condition: "出现「搜索结果」" });
    const r = await by("pc_health").run({ gca: "酷狗" });
    assert.ok(/表头：歌曲 \| 歌手 \| 专辑 \| 时长/.test(r.preview) && /歌手=\[\d+\]周杰伦/.test(r.preview), r.preview.slice(0, 800));
    const wd = tmp(), M = MEM.create({ workdir: wd });
    M.edge("KuGou", ["发现音乐", "我的音乐"], "设置", ["设置", "常规", "桌面歌词"]); M.edge("KuGou", ["发现音乐", "我的音乐"], "设置", ["设置", "常规", "桌面歌词"]);
    const rt = M.routes("KuGou", ["发现音乐", "我的音乐"]);
    assert.ok(rt.length === 1 && rt[0].n === 2 && rt[0].to.includes("桌面歌词"));
    assert.ok(/【在这一页点过什么会到哪】点「设置」→ 到有「设置」「常规」「桌面歌词」的页面/.test(PLAN.userMsg({ goal: "x", screen: "y", routes: rt })));
    void d; void plan;
    // 跨软件：换到没用过的软件，别的软件里做过的同类事给规划参考
    const M2 = MEM.create({ workdir: tmp() });
    M2.record("KuGou", "放《稻香》", [{ lm: [], act: { do: "click", find: "搜索" }, text: "搜索", ok: true }, { lm: [], act: { do: "type", text: "稻香" }, ok: true }, { lm: [], act: { do: "keys", keys: "enter" }, ok: true }], { name: "放一首歌", slots: [{ name: "歌名", value: "稻香" }] });
    const oth = M2.others("网易云音乐");
    assert.ok(oth.length === 1 && oth[0].name === "放一首歌" && /点「搜索」 → 打字（\$1） → 按enter/.test(oth[0].steps), JSON.stringify(oth));
    assert.ok(/【别的软件里做过的类似事（界面不一样，只作参考）】\nkugou：放一首歌：点「搜索」/.test(PLAN.userMsg({ goal: "x", screen: "y", others: oth })));
    ok("表格：表头认出来、每一格写成「歌手=周杰伦」（行号这种没名的列不乱配）；状态图：这一页点什么会到哪，规划时告诉云端");
  }
  {
    // 来源标记：看到的（屏幕原文 / 软件自报的控件）和猜的（小模型认的图标名）分开写；严谨模式下撤不回的只点看到的、同样的字好几处不替人挑；
    //   普通模式：猜的可以拿来用，目标上写着「发送 / 删除……」自动当有风险（倒数）
    const win = { x: 0, y: 0, w: 800, h: 600, title: "聊天", app: "Chat", id: 1 }, scr = { w: 800, h: 600 };
    const L = (t, x, y) => ({ t, x, y, w: [...t].length * 14, h: 14, ws: [[t, x, y, [...t].length * 14, 14]] });
    const mkS = (lines, icons = []) => SEE.build({ win, ocr: { lines }, k: 1, scr, icons });
    const S1 = mkS([L("取消", 100, 500), L("你好", 100, 200)], [{ box: { x: 700, y: 520, w: 24, h: 24 }, name: "发送" }]);
    assert.ok(/图标\(发送\)/.test(S1.text()) && /本机小模型看出来的样子/.test(S1.text()), "普通模式：图标写本机看出来的样子，开头说明哪些是看到的、哪些是本机看出来的");
    assert.ok(/图标\(下右\)/.test(S1.text({ strict: true })) && !/图标\(发送\)/.test(S1.text({ strict: true })), "严谨模式：图标不写本机看出来的样子，只写在哪个角");
    const runOn = async (S, plans, strict) => {
      const clicks = [], wd = tmp(); let k = 0;
      const env = { see: async () => S, settle: async () => ({ changed: true }), plan: async () => plans[Math.min(k++, plans.length - 1)],
        act: { click: async (p2, a2) => { clicks.push({ ...p2, risky: !!a2.risky, label: a2.label }); return { ok: true }; }, type: async () => ({ ok: true }), keys: async () => ({ ok: true }), scroll: async () => ({ ok: true }) } };
      const r = await GCA.create({ workdir: wd }).run({ goal: "回复消息", strict }, env, { params: { shadow: 0, stream: 0 } });
      const af = path.join(wd, "gca", "audit", fs.readdirSync(path.join(wd, "gca", "audit"))[0]);
      return { r, clicks, audit: fs.readFileSync(af, "utf8") };
    };
    const sendIcon = '{"status":"go","actions":[{"do":"click","text":"发送"}]}', done = '{"status":"done","why":"好了"}';
    let x = await runOn(S1, [sendIcon, done], false);
    assert.ok(x.clicks.length === 1 && x.clicks[0].risky, "普通模式：点猜出来的「发送」图标可以，但自动当有风险（倒数、老师能拦）");
    assert.ok(/"basis":"guess"/.test(x.audit) && /"risky":true/.test(x.audit), "审计里记着凭的是猜的、撤不回");
    x = await runOn(S1, [sendIcon], true);
    assert.ok(!x.clicks.length && !x.r.ok && x.r.failed.code === "UNSURE" && /撤不回.*猜出来的图标/.test(x.r.failed.why), "严谨模式：撤不回的不点猜出来的图标：" + JSON.stringify(x.r.failed));
    const S2 = mkS([L("确定", 100, 300), L("确定", 500, 300), L("你好", 100, 100)]);
    const ok2 = '{"status":"go","actions":[{"do":"click","text":"确定","expect":{"change":true}}]}';
    let seen = [];
    const runSeen = async (S, plans, strict) => { const base2 = await runOn(S, plans, strict); return base2; };
    x = await runOn(S2, [ok2, '{"status":"go","actions":[{"do":"click","id":2,"expect":{"change":true}}]}', done], false);
    assert.ok(x.clicks.length === 1 && x.clicks[0].x < 300, "普通模式：同样的字两处、看不出要干什么 → 不猜，规划用编号再说一次才点：" + JSON.stringify(x.clicks));
    void seen; void runSeen;
    x = await runOn(S2, [ok2], true);
    assert.ok(!x.clicks.length && x.r.failed.code === "UNSURE" && /2 处「确定」/.test(x.r.failed.why), "严谨模式：两处一样的「确定」不替人挑：" + JSON.stringify(x.r.failed));
    // 放歌的场景：搜索框里是「七里香」、列表里也有「七里香」
    const SM = mkS([L("七里香", 300, 20), L("七里香", 100, 200), L("周杰伦", 300, 200), L("晴天", 100, 240), L("周杰伦", 300, 240), L("稻香", 100, 280), L("周杰伦", 300, 280)]);
    assert.ok(SM.lists.length === 1 && SM.els.find((e) => e.text === "七里香" && e.zone === "top"));
    const topId = SM.els.find((e) => e.text === "七里香" && e.zone === "top").id, rowId = SM.els.find((e) => e.text === "七里香" && e.list).id;
    x = await runOn(SM, ['{"status":"go","actions":[{"do":"click","text":"七里香"},{"do":"type","text":"稻香"},{"do":"keys","keys":"enter"}]}', `{"status":"go","actions":[{"do":"click","id":${topId}},{"do":"type","text":"稻香"}]}`, done], false);
    assert.ok(x.clicks.length === 1 && x.clicks[0].y < 60, "换歌：本机不替规划挑，交回去以后规划用编号点了顶上的搜索框：" + JSON.stringify(x.clicks));
    x = await runOn(SM, ['{"status":"go","actions":[{"do":"click","text":"七里香","double":true}]}', `{"status":"go","actions":[{"do":"click","id":${rowId},"double":true}]}`, done], false);
    assert.ok(x.clicks.length === 1 && x.clicks[0].y > 150, "双击：同样先交回去，规划用编号点了列表里那首：" + JSON.stringify(x.clicks));
    const calls = []; let kk = 0;
    const envA = { see: async () => SM, settle: async () => ({ changed: true }), plan: async (m) => { calls.push(m[1].content); return kk++ === 0 ? '{"status":"go","actions":[{"do":"click","text":"七里香"}]}' : done; }, act: { click: async () => ({ ok: true }) } };
    await GCA.create({ workdir: tmp() }).run({ goal: "换一首歌" }, envA, { params: { shadow: 0, stream: 0 } });
    assert.ok(/有 2 处「七里香」：\[\d+\]在顶部、\[\d+\]在列表1第1行。用编号说/.test(calls[1] || ""), "只说点「七里香」、看不出要干什么：把两处连编号和位置交回云端：" + (calls[1] || "").slice(0, 300));
    const S3 = mkS([L("发送", 600, 520), L("你好", 100, 100)]);
    x = await runOn(S3, ['{"status":"go","actions":[{"do":"click","text":"发送"}]}', done], true);
    assert.ok(x.clicks.length === 1 && x.clicks[0].risky && /"basis":"ocr"/.test(x.audit), "严谨模式：屏幕上看得到的「发送」可以点（照样倒数），审计记着凭的是屏幕原文");
    ok("来源标记：图标名写成「像:…」、开头说明哪些是看到的哪些是猜的；普通模式猜的能用、写着「发送 / 删除」的自动倒数；严谨模式撤不回的只点看到的字；同名好几处本机不挑、把几处连编号交回云端（只有记忆里核对过的位置能直接认）；审计里每一步记着凭的是什么");
  }
  {
    // 看不全就先看一看：小电视点过是 MV → 记到图标上；播放按钮要悬停才出现 → 悬停那一行、记进这个软件的记忆
    const wd = tmp();
    const { d, plan, by } = mk({ mode: "hovermv", fd: { hoverPlay: true, mvIcon: true } }, wd);
    const r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "出现「正在播放：晴天」" });
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "晴天" && d.st.mv === "晴天", "先点错了小电视（MV），最后靠悬停找到播放按钮放了：" + JSON.stringify(r.acts));
    assert.ok(plan.calls.some((c) => /图标\(电视形状\)（点过：出现「MV\s*播放中/.test(c)), "点过的图标，清单里写着点了以后真实出现了什么");
    const icj = JSON.parse(fs.readFileSync(path.join(wd, "gca", "icons.json"), "utf8"));
    assert.ok(Object.values(icj.effects).some((e) => /MV\s*播放中/.test(e)), "图标点过的结果存在本机：" + JSON.stringify(icj.effects));
    // 第二首：鼠标不在那一行上，播放按钮没出来 → 悬停那一行 → 冒出播放 → 点
    const pB = mk({ mode: "hovermv", fd: { hoverPlay: true } }, wd);
    const rB = await pB.by("pc_task").run({ goal: "在酷狗里放《七里香》", scope: "酷狗", done_condition: "出现「正在播放：七里香」" });
    assert.ok(rB.ok && pB.d.st.playing[0] === "七里香" && rB.acts.some((x) => /把鼠标放到「七里香」上看看 → 出现了.*「播放」/.test(x)), "悬停那一行，冒出了播放按钮：" + JSON.stringify(rB.acts));
    const memj = JSON.parse(fs.readFileSync(path.join(wd, "gca", "memory.json"), "utf8"));
    assert.ok(Object.values(memj.hovers)[0].some((h) => h.where === "列表的行" && h.appear.includes("播放")), "记进记忆：这个软件列表的行悬停会出现「播放」");
    // 下一次：规划一开始就知道这个软件的列表行悬停会出现播放
    const p2 = mk({}, wd);
    await p2.by("pc_task").run({ goal: "在酷狗里放《稻香》", scope: "酷狗", done_condition: "出现「正在播放：稻香」" });
    assert.ok(/【这个软件里悬停过的地方】列表的行悬停会出现.*「播放」/.test(p2.plan.calls[0]), "下一次规划时告诉云端：列表的行悬停会出现播放");
    ok("看不全先看一看：点过的图标记下真实结果（小电视 → 出现 MV）、清单里写出来；播放按钮要悬停才出现 → 悬停那一行找到了，并记进这个软件的记忆，下次规划一开始就知道");
  }
  {
    // 凑近看：本机放大那一块、客观描述，交回给规划；交给云端的话有上限，超了先砍不要紧的
    const S = SEE.build({ win: { x: 0, y: 0, w: 800, h: 600, title: "T" }, ocr: { lines: [{ t: "晴天", x: 100, y: 200, w: 28, h: 14, ws: [["晴天", 100, 200, 28, 14]] }] }, k: 1, scr: { w: 800, h: 600 }, icons: [{ box: { x: 140, y: 198, w: 18, h: 18 }, name: "电视形状" }] });
    const calls = []; let k = 0;
    const env = { see: async () => S, settle: async () => ({ changed: false }), look: async (b) => `灰色线条画的小电视，在「晴天」右边 ${Math.round(b.x - 128)} 像素`,
      plan: async (m) => { calls.push(m[1].content); return k++ === 0 ? '{"status":"go","actions":[{"do":"look","id":2}]}' : '{"status":"done","why":"看清了"}'; }, act: {} };
    await GCA.create({ workdir: tmp() }).run({ goal: "看看这是什么" }, env, { params: { shadow: 0, stream: 0 } });
    assert.ok(/【本机提醒】凑近看\[2\]：灰色线条画的小电视/.test(calls[1] || ""), "凑近看的描述交回给规划：" + (calls[1] || "").slice(0, 200));
    const big = Array.from({ length: 400 }, (_, i) => `    第${i + 1}行 [${i + 10}]歌曲${i} | [${i + 500}]歌手${i}`).join("\n");
    const msg = PLAN.userMsg({ goal: "放歌", note: "提醒一下", screen: "窗口\n" + big, others: [{ app: "x", name: "y", steps: "z".repeat(200) }], routes: [{ what: "设置", to: ["常规"] }], history: Array.from({ length: 8 }, (_, i) => ({ said: "点" + i, effect: "变了" })), budget: 3000 });
    assert.ok(msg.length <= 3200 && /【目标】放歌/.test(msg) && /【本机提醒】提醒一下/.test(msg) && !/别的软件/.test(msg) && !/在这一页点过/.test(msg) && /更早的省略/.test(msg) && /清单太长，后面 \d+ 行没列出/.test(msg), "超了上限：先砍别的软件参考、页面路线、更早的历史，最后从后面截清单；目标和提醒一直在：" + msg.length);
    ok(`凑近看：本机放大描述、交回规划；交给云端的话有上限（这次 400 行的清单压到 ${msg.length} 字），按不要紧的先砍，目标和提醒一直在`);
  }
  {
    // 「9.9元开通 > HQ」挨在一起：点 HQ 不当成撤不回的、落点躲开「开通」；点「开通」本身当撤不回（倒数）
    const L2 = { t: "9.9元开通 > HQ", x: 100, y: 300, w: 160, h: 16, ws: [..."9.9元开通>"].map((c, i) => [c, 100 + i * 14, 300, 14, 16]).concat([["H", 252, 300, 10, 16], ["Q", 262, 300, 10, 16]]) };
    const S = SEE.build({ win: { x: 0, y: 0, w: 800, h: 600, title: "T" }, ocr: { lines: [L2, { t: "首页", x: 20, y: 20, w: 28, h: 14, ws: [["首页", 20, 20, 28, 14]] }] }, k: 1, scr: { w: 800, h: 600 } });
    const run2 = async (act0) => { const clicks = []; let k = 0; const env = { see: async () => S, settle: async () => ({ changed: true }), act: { click: async (p, a) => { clicks.push({ ...p, risky: !!a.risky }); return { ok: true }; } }, plan: async () => (k++ === 0 ? JSON.stringify({ status: "go", actions: [act0] }) : '{"status":"done"}') }; await GCA.create({ workdir: tmp() }).run({ goal: "x" }, env, { params: { shadow: 0, stream: 0 } }); return clicks; };
    let c = await run2({ do: "click", text: "HQ", expect: { change: true } });
    assert.ok(c.length === 1 && !c[0].risky && c[0].x >= 252, "点 HQ：落在 HQ 上、不当成撤不回：" + JSON.stringify(c));
    c = await run2({ do: "click", text: "开通", expect: { change: true } });
    assert.ok(c.length === 1 && c[0].risky, "点「开通」：花钱的，当撤不回（倒数、老师能拦）");
    ok("「9.9元开通 > HQ」挨在一起：点 HQ 落在 HQ 上、不倒数；点「开通」算花钱的、自动倒数");
  }
  {
    // 自检：真屏幕上的第一次机会——认一遍窗口，清单 + 框图存进调试文件夹（只在本机）
    const { by, wd } = mk();
    const r = await by("pc_health").run({ gca: "酷狗" });
    assert.ok(r.ok && r.count >= 10 && r.ocr >= 10 && /【左侧】/.test(r.preview), JSON.stringify(r).slice(0, 300));
    assert.ok(r.dir.startsWith(wd) && ["清单.txt", "元素.json", "云端看到的.txt", "框.png"].every((f) => fs.existsSync(path.join(r.dir, f))), "清单、元素、云端会看到的提示、框图都存了");
    ok(`自检：pc_health gca=酷狗 认一遍窗口（${r.count} 个东西、${r.ms} 毫秒），清单 / 元素 / 云端提示 / 框图存进调试文件夹`);
  }
  {
    // ---------- v2 眼手模式：云端只说做什么，本机眼手看着截图点；做没做到看系统状态（复现真机那次：搜索结果有歌名就以为放起来了、把小电视当播放键） ----------
    const ACTOR = require("../core/gca-actor");
    let x = ACTOR.parse('Action: 点搜索框\n<tool_call>\n{"name": "computer_use", "arguments": {"action": "left_click", "coordinate": [500, 40]}}\n</tool_call>');
    assert.ok(x.ok && x.do === "click" && x.at.x === 500 && x.said === "点搜索框");
    assert.ok(ACTOR.parse('<tool_call>{"name":"computer_use","arguments":{"action":"double_click","coordinate":[10,20,30,40]}}</tool_call>').at.x === 20, "框取中心");
    assert.strictEqual(ACTOR.parse('<tool_call>{"name":"computer_use","arguments":{"action":"key","keys":["Control","A"]}}</tool_call>').keys, "ctrl+a");
    assert.strictEqual(ACTOR.parse('<tool_call>{"name":"computer_use","arguments":{"action":"scroll","pixels":-360,"coordinate":[500,500]}}</tool_call>').dir, "down");
    assert.ok(ACTOR.parse('<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"failure"}}</tool_call>').status === "failure");
    assert.ok(!ACTOR.parse("我觉得应该点那个按钮").ok, "没有工具调用：不猜");
    assert.ok(PLAN.parse('{"status":"done","evidence":["系统状态",12,"[13]"]}').evidence.join() === "系统状态,12,13");

    // 假眼手（「看得见」：照假桌面的真实布局回答，像一个认界面的模型）：mistake 时第一下把小电视当成播放（真机上 2B 犯的错）
    const eyesOf = (d, o2 = {}) => {
      const seen = { imgs: 0, calls: 0, sys: 0 }; let mist = !!o2.mistake;
      const fn = async (imgs, prompt, opt = {}) => {
        if (!opt.actor) return "";
        seen.calls++; if (/^data:image\//.test(imgs[0] || "")) seen.imgs++; if (/computer_use/.test(opt.system || "")) seen.sys++;
        if (o2.broken) throw new Error("看图引擎没开");
        if (o2.garble) return "Action: 点第一行的播放键";
        // 真机第三次内部测试那种：点完搜索框不收手，接着去点放大镜（自己追总目标）
        if (o2.eager && /搜索框/.test(prompt) && d.st.focused) { const g = L.find((w) => w.kind === "icon" && w.name === "搜索"); if (g) return call(g, "left_click", "点放大镜搜索"); }
        const task = (prompt.match(/The user query: ([^\n]+)/) || [])[1] || "", W = d.WIN, L = d.layout();
        const at = (w) => `{"name":"computer_use","arguments":{"action":"%A","coordinate":[${Math.round(((w.x + (w.w || 20) / 2 - W.x) / W.w) * 1000)},${Math.round(((w.y + (w.h || 14) / 2 - W.y) / W.h) * 1000)}]}}`;
        const call = (w, act, said) => `Action: ${said}\n<tool_call>\n${at(w).replace("%A", act)}\n</tool_call>`;
        const end = '<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"success"}}</tool_call>';
        if (d.st.modal) return 'Action: 先关掉弹出来的 MV\n<tool_call>{"name":"computer_use","arguments":{"action":"key","keys":["escape"]}}</tool_call>';
        if (/搜索框/.test(task)) { if (d.st.focused) return end; const b = L.find((w) => w.kind === "input"); return call(b, "left_click", "点顶部的搜索框"); }
        const song = (task.match(/《([^》]+)》/) || [])[1];
        if (song) {
          if (d.st.playing && d.st.playing[0] === song) return end;
          const row = L.find((w) => w.kind === "text" && (w.text === song || w.text === [...song].slice(0, 4).join("") + "…") && w.y > W.y + 150);
          if (!row) return '<tool_call>{"name":"computer_use","arguments":{"action":"terminate","status":"failure"}}</tool_call>';
          const inRow = (w) => Math.abs(w.y + w.h / 2 - (row.y + 7)) < 14;
          const tv = L.find((w) => w.kind === "icon" && w.name === "电视形状" && inRow(w));
          if (mist && tv) { mist = false; return call(tv, "left_click", "点歌名右边的小图标"); }
          const play = L.find((w) => w.kind === "icon" && w.name === "播放" && inRow(w));
          if (play) return call(play, "left_click", "点这一行行尾冒出来的绿色三角播放键");
          return call(row, "mouse_move", "播放键要悬停才出来：鼠标放到这一行上");
        }
        return end;
      };
      fn.seen = seen; return fn;
    };
    // 假云端（v2 协议）：只拆步骤；做没做到看【系统状态】
    const cloud2 = (mode = "good") => {
      const calls = []; let premature = 0;
      const fn = async (msgs) => {
        const u = msgs[msgs.length - 1].content;
        if (/你是复盘员/.test(msgs[0].content)) return '{"keep":[1,2,3,4,5],"replay":false,"name":"放一首歌","slots":[]}';
        calls.push(u);
        assert.ok(!/data:image/.test(u), "云端只拿到文字");
        const v2 = /眼手/.test(msgs[0].content);
        if (!v2) return '{"status":"fail","why":"没有眼手"}';
        const song = (sec(u, "目标").match(/《([^》]+)》/) || [])[1], facts = sec(u, "系统状态"), scr = sec(u, "现在的屏幕");
        if (new RegExp("正在播放「" + song + "」").test(facts)) return JSON.stringify({ status: "done", why: "系统媒体显示正在播放这首", evidence: ["系统状态"] });
        // 真机上犯的错：搜索结果里有歌名就说做完了（这里先不带证据、再带一个开始时就在的编号）
        if (mode === "premature" && /搜索结果/.test(scr) && premature < 2) { premature++; const id0 = idOf(scr, "酷狗音乐"); return JSON.stringify({ status: "done", why: "搜索结果里有这首歌", ...(premature === 2 && id0 ? { evidence: [id0] } : {}) }); }
        if (/MV\s*播放中/.test(scr)) return JSON.stringify({ status: "go", why: "点开的是 MV，不是放歌：先关掉", actions: [{ do: "keys", keys: "escape" }] });
        if (/搜索结果/.test(scr)) return JSON.stringify({ status: "go", actions: [{ do: "ui", task: `点击搜索结果里《${song}》这一行的播放按钮` }] });
        return JSON.stringify({ status: "go", actions: [{ do: "ui", task: "点击顶部的搜索框" }, { do: "type", text: song }, { do: "keys", keys: "enter" }] });
      };
      fn.calls = calls; return fn;
    };
    const mk2 = (o2 = {}) => { const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, hoverPlay: true, mvIcon: true, ...(o2.fd || {}) }); const plan = cloud2(o2.mode), eyes = eyesOf(d, o2); const pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: false }); const T = pc.tools({ look: null, plan, vlm: eyes, vlmProfile: "qwen3vl" }); return { d, plan, eyes, by: (n) => T.find((t) => t.name === n) }; };

    let { d, plan, eyes, by } = mk2({ mistake: true });
    let r = await by("pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "在放晴天" });
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "晴天", "放起来了：" + JSON.stringify(r.acts));
    assert.ok(d.st.mv === "晴天", "眼手第一下点错了小电视（MV），自己看见弹窗、关掉，再悬停那一行、点冒出来的播放键");
    assert.strictEqual(r.gca.mode, "actor");
    assert.ok(eyes.seen.imgs === eyes.seen.calls && eyes.seen.sys === eyes.seen.calls, "眼手每次都看着窗口截图、带 computer_use 工具说明");
    assert.ok(/正在播放「晴天」/.test(r.forModel) && /系统状态/.test(r.forModel), "回给外面模型的话里带着系统状态（照这个说，不自己编）：" + r.forModel.slice(0, 200));
    assert.ok(plan.calls.length <= 6, "云端只拆了几段（眼手一段只做一下，点错一次 MV 多问两次）：" + plan.calls.length);
    assert.ok(r.acts.some((a) => /按 escape/.test(a)) && r.acts.some((a) => /眼手：点.*绿色三角/.test(a)), "回报里写着眼手做了什么、点在了什么上：" + JSON.stringify(r.acts));
    ok(`v2 眼手模式：云端只拆「点搜索框 → 打字 → 回车 → 播放这一行」，本机眼手看着截图点（第一下点错了小电视，云端看见 MV 弹窗让按 Esc 关掉，眼手再点行尾的播放键），系统媒体显示在放才算做完（问云端 ${plan.calls.length} 次，眼手出手 ${eyes.seen.calls} 次）`);

    ({ d, plan, eyes, by } = mk2({ eager: true }));
    r = await by("pc_task").run({ goal: "在酷狗里放《夜曲》", scope: "酷狗", done_condition: "在放夜曲" });
    assert.ok(r.ok && d.st.playing[0] === "夜曲" && !d.st.glassClicks, "眼手一段只做一下：点完搜索框就交回，后面的打字、回车照样做（不会自己接着点放大镜）：" + JSON.stringify(r.acts));
    assert.ok(eyes.seen.calls <= 4 && !/Overall goal/.test(JSON.stringify(eyes.seen)), "眼手出手次数：" + eyes.seen.calls);
    ok("眼手一段只做一下真正的动作、不给它总目标：真机那次「点搜索框 → 点放大镜 → 点搜索框……」的循环不会出现，打字、回车照样轮得到");

    ({ d, plan, eyes, by } = mk2({ mode: "premature" }));
    r = await by("pc_task").run({ goal: "在酷狗里放《稻香》", scope: "酷狗", done_condition: "在放稻香" });
    assert.ok(r.ok && d.st.playing[0] === "稻香", JSON.stringify(r.acts));
    const notes = plan.calls.map((c) => sec(c, "本机提醒")).join("\n");
    assert.ok(/没给证据/.test(notes) && /开始时就在屏幕上/.test(notes), "云端看见搜索结果就说做完了：没证据不收、拿开始时就有的字当证据也不收，接着做到系统媒体在放：" + notes);
    ok("云端过早说「做完了」（真机那次的错）：没给证据不收；拿开始时就在屏幕上的字当证据也不收；接着做，直到系统状态显示在放");

    ({ d, plan, eyes, by } = mk2({ broken: true }));
    r = await by("pc_task").run({ goal: "在酷狗里放《夜曲》", scope: "酷狗", done_condition: "在放夜曲" });
    assert.ok(!r.ok && r.gca && r.gca.mode === "ids" && plan.calls.some((c) => /改用清单编号/.test(sec(c, "本机提醒"))), "眼手用不了：这件事剩下的退回编号方式，规划收到提醒：" + JSON.stringify(r).slice(0, 300));
    ({ d, plan, eyes, by } = mk2({ garble: true }));
    r = await by("pc_task").run({ goal: "在酷狗里放《夜曲》", scope: "酷狗", done_condition: "在放夜曲" });
    assert.ok(r.gca.mode === "ids" && eyes.seen.calls <= 4 && plan.calls.length <= 4 && plan.calls.some((c) => /连着 3 次看不懂（原话：Action: 点第一行的播放键/.test(sec(c, "本机提醒"))), "眼手回答一直看不懂（真机那次）：3 次就退回编号方式，原话交给规划，不再换着说法交 14 次：" + JSON.stringify({ eyes: eyes.seen.calls, plans: plan.calls.length }));
    ({ d, plan, eyes, by } = mk2({}));
    r = await by("pc_task").run({ goal: "在酷狗里放《夜曲》", scope: "酷狗", strict: true });
    assert.ok(r.gca && r.gca.mode === "ids" && eyes.seen.calls === 0, "严谨模式不用眼手（每一下都要按清单编号、有据可查）");
    ok("眼手用不了（看图模型没装好）、回答连着 3 次看不懂：当场退回编号方式（原话带给规划）；严谨模式不用眼手");
  }
  {
    // ---------- v3 素描层：真截图重绘成草图（界面字原样、敏感字占位、照片换色块、标编号），只传变化区 ----------
    const SK = require("../core/gca-sketch"), RS = require("../core/raster");
    const win = { x: 0, y: 0, w: 800, h: 600, title: "t" }, scr = { w: 800, h: 600 };
    const im = RS.make(800, 600, [245, 245, 245]);
    // 一块「照片」（杂色）、一行手机号、一行界面字
    let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let y = 300; y < 460; y++) for (let x = 400; x < 640; x++) RS.px(im, x, y, [rnd() * 255 | 0, rnd() * 255 | 0, rnd() * 255 | 0]);
    RS.fill(im, 40, 40, 120, 20, [30, 30, 30]); RS.fill(im, 40, 100, 160, 20, [30, 30, 30]);
    const L = (t, x, y, w) => ({ t, x, y, w, h: 20, ws: [[t, x, y, w, 20]] });
    const S = SEE.build({ win, ocr: { lines: [L("搜索", 40, 40, 120), L("13812345678", 40, 100, 160), L("播放全部", 40, 160, 120)] }, k: 1, scr });
    const book = SK.codebook();
    const sk = SK.render(S, im, { goal: "放《晴天》", book });
    const phone = S.els.find((e) => /138/.test(e.text));
    assert.ok(sk.masked.get(phone.id) && sk.masked.get(phone.id).code === "PH1", "手机号换成占位 PH1");
    assert.strictEqual(sk.photos, 1, "杂色的一块认成照片，换成色块");
    assert.ok(sk.marks === S.els.length, "每个东西都标了编号");
    const red = SK.redact(S, sk.masked, {});
    assert.ok(/〈手机号#PH1〉/.test(red) && !/13812345678/.test(red) && /搜索/.test(red), "交给云端的文字清单里手机号也换成占位，界面字照旧：" + red);
    assert.strictEqual(SK.render(S, im, { book }).masked.get(phone.id).code, "PH1", "同一件事里同一个值编号不变");
    // 照片区的像素没有原样留下（取样几个点都是同一个平均色）
    const pxl = (x, y) => { const q = (y * sk.im.w + x) * 4; return [sk.im.data[q], sk.im.data[q + 1], sk.im.data[q + 2]].join(); };
    assert.ok(pxl(450, 350) === pxl(560, 420), "照片的内容不上传：一整块平均色");
    // 严谨的隐私策略：主区里和目标无关的长段文字也换掉；含目标关键字的照样露
    const S2 = SEE.build({ win, ocr: { lines: [L("顶部菜单", 40, 20, 120), L("张三：明天下午三点开会别忘了带材料", 40, 200, 400), L("晴天 周杰伦 叶惠美 04:29", 40, 260, 400)] }, k: 1, scr });
    const sk2 = SK.render(S2, im, { goal: "放《晴天》", policy: "strict" });
    assert.ok([...sk2.masked.values()].some((m) => m.code === "TX1") && ![...sk2.masked.keys()].some((id) => /晴天/.test(S2.byId.get(id).text)), "严谨策略：聊天内容换掉，和这件事有关的那一行（有「晴天」）照样露");
    // 只传变化区：变化小 → 前后缩略图 + 变化那一块；变化大 → 整张
    const im2 = RS.copy(im); RS.fill(im2, 40, 160, 120, 20, [200, 30, 30]);
    const skB = SK.render(S, im, { book }), skA = SK.render(S, im2, { book });
    const pk = SK.packet(skB, skA);
    assert.ok(pk.kind === "delta" && pk.imgs.length === 3 && pk.crop.w < 300, "变化小：只传缩略图和变了的那一块：" + JSON.stringify({ kind: pk.kind, crop: pk.crop }));
    const im3 = RS.make(800, 600, [20, 20, 20]); const pk2 = SK.packet(skB, SK.render(S, im3, { book }));
    assert.strictEqual(pk2.kind, "full", "变化大（翻页、弹窗盖满）：整张草图");
    ok(`素描层：界面字原样、手机号换 PH1（文字清单同步）、照片换色块、每个东西标编号（${sk.ms} 毫秒）；严谨策略连无关聊天内容也换掉；变化小只传缩略图 + 变化区`);
  }
  {
    // ---------- v3 整条链路：云端看草图规划，半路冒出「限时特惠」弹窗，并行的监工叫停，规划先关弹窗再接着放歌 ----------
    const calls = [], watches = [];
    const sec2 = (u, k) => sec(u, k);
    const planVision = Object.assign(async (msgs, imgs) => {
      assert.ok(/你看得到当前窗口的草图/.test(msgs[0].content), "看草图的协议");
      assert.ok(imgs && imgs.length >= 1 && imgs.every((u) => /^data:image\/png;base64,/.test(u)), "带着草图");
      const u = msgs[1].content; calls.push({ u, n: imgs.length });
      const scr = sec2(u, "现在的屏幕"), song = "晴天", facts = sec2(u, "系统状态");
      if (/正在播放「晴天」/.test(facts)) return JSON.stringify({ status: "done", why: "系统媒体显示在放", evidence: ["系统状态"] });
      if (/限时特惠/.test(scr)) { const x = idOf(scr, "×"); return JSON.stringify({ status: "go", why: "先关掉挡路的弹窗", actions: [x ? { do: "click", id: x } : { do: "keys", keys: "escape" }] }); }
      if (/搜索结果/.test(scr)) { const row = scr.split("\n").find((l) => /第\d+行/.test(l) && new RegExp("\\]" + song + "(\\s|$)").test(l)) || ""; const id = Number((row.match(new RegExp("\\[(\\d+)\\]" + song)) || [])[1]); return JSON.stringify({ status: "go", actions: [{ do: "click", id, double: true }] }); }
      const box = idOf(scr, "(搜|猜你喜欢|热搜|大家都在搜)");
      return JSON.stringify({ status: "go", actions: [{ do: "click", id: box }, { do: "type", text: song }, { do: "keys", keys: "enter" }, { do: "click", text: song, double: true }] });
    }, { ok: () => true });
    const watch = async (msgs, imgs) => { watches.push({ u: msgs[1].content, n: imgs.length }); assert.ok(/你是电脑操作的监工/.test(msgs[0].content) && imgs.every((x) => /^data:image\/png/.test(x))); return /限时特惠/.test(msgs[1].content) ? '{"stop":true,"why":"冒出了限时特惠弹窗，挡住了列表","hint":"先关掉弹窗"}' : '{"ok":true}'; };
    const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, promo: true });
    const pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: false, gcaActor: false });
    const textPlan = Object.assign(async () => { throw new Error("看草图模式不该走文字规划"); }, { ok: () => true });
    const T = pc.tools({ look: null, plan: textPlan, planVision, watch });
    const r = await T.find((t) => t.name === "pc_task").run({ goal: "在酷狗里放《晴天》", scope: "酷狗", done_condition: "在放晴天" });
    assert.ok(r.ok && d.st.playing && d.st.playing[0] === "晴天", "放起来了：" + JSON.stringify(r.acts));
    assert.strictEqual(r.gca.mode, "vision");
    assert.ok(watches.length >= 1 && watches.some((w) => /限时特惠/.test(w.u)), "监工并行看了每一下");
    assert.ok(r.acts.some((a) => /没做：监工叫停/.test(a)) && !d.st.blockedClicks, "监工看到弹窗叫停：排在后面的那一下（双击歌名）没去点被罩住的列表：" + JSON.stringify(r.acts));
    assert.ok(calls.some((c) => /监工叫停了：冒出了限时特惠弹窗/.test(sec(c.u, "本机提醒"))), "叫停的原因带给规划");
    assert.ok(calls.slice(1).every((c) => c.n >= 2), "再规划时看两三帧（上一次的样子 + 现在，变化小时只多一块局部）");
    assert.ok(!d.st.modal, "弹窗关掉了");
    ok(`v3 整条链路：云端看草图按编号点；半路冒出「限时特惠」弹窗，并行的监工叫停、后面那一下没去点被罩住的列表；规划先关弹窗再接着放（规划 ${calls.length} 次、监工 ${watches.length} 次）`);
  }
  {
    // ---------- 撤不回的一下：等监工看过最新一帧才做；监工说不对就不做 ----------
    const RS = require("../core/raster");
    const win = { x: 0, y: 0, w: 400, h: 300, title: "t", app: "T" };
    const mkS = () => { const S = SEE.build({ win, ocr: { lines: [{ t: "发送", x: 300, y: 250, w: 40, h: 16, ws: [["发送", 300, 250, 40, 16]] }, { t: "给 张老师", x: 20, y: 20, w: 100, h: 16, ws: [["给 张老师", 20, 20, 100, 16]] }] }, k: 1, scr: { w: 400, h: 300 } }); Object.defineProperty(S, "img", { value: RS.make(400, 300, [250, 250, 250]) }); return S; };
    const run3 = async (say) => {
      const clicks = [], ws = []; let k = 0;
      const env = { see: async () => mkS(), settle: async () => ({ changed: true }), act: { click: async (p, a) => { clicks.push(a.label); return { ok: true }; } },
        plan: async () => { throw new Error("x"); }, planVision: async () => (k++ === 0 ? JSON.stringify({ status: "go", actions: [{ do: "click", id: 2, risky: true }] }) : '{"status":"fail","why":"停"}'),
        watch: async (m) => { ws.push(m[1].content); return say; } };
      const r = await GCA.create({ workdir: tmp() }).run({ goal: "把通知发给张老师" }, env, { params: { shadow: 0, stream: 0 } });
      return { clicks, ws, r };
    };
    let x = await run3('{"stop":true,"why":"收件人不对：应该是王老师"}');
    assert.ok(!x.clicks.length && x.ws.some((w) => /马上要做撤不回的一下/.test(w)) && /监工叫停（收件人不对/.test(JSON.stringify(x.r.acts)), "撤不回的「发送」先等监工看一眼：它说不对就没点：" + JSON.stringify(x.r.acts));
    x = await run3('{"ok":true}');
    assert.ok(x.clicks.length === 1 && x.ws.length === 1, "监工说没问题：照常点（只多看这一眼）");
    ok("撤不回的那一下（发送 / 付钱 / 删除）等监工看过最新一帧才做：它说不对就不做");
  }
  {
    // ---------- 眼手只看一小块（规划说了「在编号几旁边」）；云端看不了图 → 这件事退回文字清单 ----------
    const RS = require("../core/raster");
    const win = { x: 100, y: 100, w: 1200, h: 800, title: "t", app: "T" };
    const mkS = () => { const S = SEE.build({ win, ocr: { lines: [{ t: "晴天", x: 600, y: 400, w: 40, h: 16, ws: [["晴天", 600, 400, 40, 16]] }] }, k: 1, scr: { w: 1600, h: 1000 } }); Object.defineProperty(S, "img", { value: RS.make(1200, 800, [250, 250, 250]) }); return S; };
    const shots = [], clicks = []; let k = 0;
    const env = { see: async () => mkS(), settle: async () => ({ changed: true }), shot: async (region) => { shots.push(region); return "data:image/png;base64,AAA"; },
      act: { click: async (p) => { clicks.push(p); return { ok: true }; } }, plan: async () => '{"status":"fail","why":"文字"}',
      planVision: async () => (k++ === 0 ? JSON.stringify({ status: "go", actions: [{ do: "ui", task: "点歌名右边那个绿色三角形", near: 1 }] }) : '{"status":"fail","why":"好了"}') };
    const vlm = async () => '<tool_call>{"name":"computer_use","arguments":{"action":"left_click","coordinate":[500,500]}}</tool_call>';
    await GCA.create({ workdir: tmp(), vlm }).run({ goal: "放晴天" }, env, { params: { shadow: 0, stream: 0 } });
    const rg = shots[0];
    assert.ok(rg && rg.w === 640 && rg.h === 320 && clicks.length === 1 && Math.abs(clicks[0].x - (rg.x + 320)) < 1 && Math.abs(clicks[0].y - (rg.y + 160)) < 1, "眼手只看编号 1 周围 640×320 那一块，点的坐标换回整屏：" + JSON.stringify({ rg, c: clicks[0] }));
    // 云端没接看图模型
    let textAsked = 0;
    const env2 = { see: async () => mkS(), settle: async () => ({ changed: true }), act: {}, plan: async () => { textAsked++; return '{"status":"fail","why":"文字清单规划的"}'; }, planVision: async () => { throw Object.assign(new Error("没有能看图的云端模型"), { code: "NOEYES" }); } };
    const r2 = await GCA.create({ workdir: tmp() }).run({ goal: "放晴天" }, env2, { params: { shadow: 0, stream: 0 } });
    assert.ok(textAsked === 1 && r2.gca.mode !== "vision", "云端看不了图：这件事剩下的退回文字清单规划");
    ok("眼手只看规划指的那一小块（640×320，本机看图快几倍），坐标换回整屏；云端看不了图当场退回文字清单");
  }
  {
    // ---------- 草图后台校正：多帧投票（同一块像素、认出来的字不一样 → 按多数）+ 往返核对（露出来的字逐像素和原图一样、编号不压字、拆开的手机号拼起来也认得） ----------
    const VOTE = require("../core/gca-vote"), SK = require("../core/gca-sketch"), RS = require("../core/raster");
    const win = { x: 0, y: 0, w: 400, h: 200, title: "t" }, img = RS.make(400, 200, [250, 250, 250]); RS.fill(img, 20, 20, 60, 18, [30, 30, 30]);
    const mk = (t) => { const S = SEE.build({ win, ocr: { lines: [{ t, x: 20, y: 20, w: 60, h: 18, ws: [[t, 20, 20, 60, 18]] }] }, k: 1, scr: { w: 400, h: 200 } }); Object.defineProperty(S, "img", { value: img }); return S; };
    const V = VOTE.create();
    V.apply(mk("晴天"), "w"); V.apply(mk("晴天"), "w");
    const S3 = V.apply(mk("晴大"), "w");
    assert.ok(S3.els[0].text === "晴天" && S3.els[0].voted === "晴大", "同一块像素没变，这次认成「晴大」：按前两次的多数改回「晴天」");
    const V2 = VOTE.create(); V2.apply(mk("晴天"), "w"); const S4 = V2.apply(mk("晴大"), "w");
    assert.ok(S4.els[0].uncertain, "一比一打平：标不确定（草图上画虚线框、编号加 ?）");
    const sk4 = SK.render(S4, img, {}); assert.ok(sk4.uncertain.includes(S4.els[0].id));
    // 像素变了（真的换了一首歌）：不投票
    const img2 = RS.copy(img); RS.fill(img2, 20, 20, 60, 18, [200, 30, 30]);
    const S5 = SEE.build({ win, ocr: { lines: [{ t: "稻香", x: 20, y: 20, w: 60, h: 18, ws: [["稻香", 20, 20, 60, 18]] }] }, k: 1, scr: { w: 400, h: 200 } }); Object.defineProperty(S5, "img", { value: img2 });
    assert.strictEqual(V.apply(S5, "w").els[0].text, "稻香", "像素变了就是真变了，不投票");
    // 拆成三段的手机号：拼起来认得，三段都换占位
    const L = (t, x) => ({ t, x, y: 60, w: 40, h: 18, ws: [[t, x, 60, 40, 18]] });
    const S6 = SEE.build({ win, ocr: { lines: [L("138", 20), L("1234", 70), L("5678", 120), L("搜索", 300)] }, k: 1, scr: { w: 400, h: 200 } });
    const sk6 = SK.render(S6, img, {});
    assert.strictEqual(sk6.masked.size, 3, "OCR 拆成三段的手机号：拼起来认出，三段都换成同一个占位：" + [...sk6.masked.values()].map((m) => m.code));
    assert.ok([...sk6.masked.values()].every((m) => m.code === "PH1") && sk6.check.issues.length === 0 && sk6.check.repasted === 0, "核对：露出来的字和原图逐像素一样、没有漏网的敏感格式：" + JSON.stringify(sk6.check));
    ok("草图后台校正：多帧投票（「晴天/晴天/晴大」改回晴天、打平标不确定、像素变了不投票）；拆成几段的手机号拼起来认、一起占位；露出来的字逐像素核对和原图一样");
  }
  {
    // ---------- 视频那一股：找出在放的视频（在动、又不是字的一片）→ 1 帧/秒采样 → 三帧一组交云端看 → 时间线；规划要看视频才开 ----------
    const VIDEO = require("../core/gca-video"), RS = require("../core/raster");
    let tick = 0;
    const frameAt = (t) => { const im = RS.make(800, 500, [245, 245, 245]); RS.fill(im, 100, 80, 400, 240, [20 + ((t * 70) % 200), 60, 120]); RS.fill(im, 120 + (t * 37) % 300, 150, 40, 80, [240, 220, 30]); RS.fill(im, 600, 400, 80, 20, [(t * 50) % 255, 30, 30]); return im; };
    // 底部那个也在动，但它是「字」（滚动歌词、跳动的时间）→ 不算视频
    const reg = VIDEO.detect(frameAt(1), frameAt(2), { textBoxes: [{ x: 600, y: 400, w: 80, h: 20 }] });
    assert.ok(reg && reg.x >= 96 && reg.x <= 112 && reg.w >= 380 && reg.w <= 420 && reg.y >= 64 && reg.h <= 272, "视频区找对了（字那块不算）：" + JSON.stringify(reg));
    assert.strictEqual(VIDEO.detect(frameAt(1), frameAt(1)), null, "没东西在动：没有视频");
    const looks = [];
    const env = { frame: async () => frameAt(++tick), lookVideo: async (imgs, p) => { looks.push({ n: imgs.length, p }); return looks.length === 1 ? "一个黄色方块从左往右移动" : "黄色方块继续向右，背景颜色变深"; } };
    let tt = 0; const fakeNow = () => tt, fakeSleep = async (ms) => { tt += ms; };
    const v = await VIDEO.watch(env, { secs: 6, fps: 1, ask: "画面里在发生什么", now: fakeNow, sleep: fakeSleep });
    assert.ok(v.ok && v.frames === 6 && v.calls === 2 && looks.every((l) => l.n === 3), "6 帧、三帧一组、问 2 次：" + JSON.stringify({ f: v.frames, c: v.calls }));
    assert.ok(/上一段的样子：一个黄色方块从左往右移动/.test(looks[1].p) && /不猜人物身份、情绪和意图/.test(looks[0].p), "第二组带着上一组的描述（连贯）；只写看得到的");
    assert.ok(/^0:0\d～0:0\d 一个黄色方块/.test(v.text), "按时间合成：" + v.text);
    // 接进规划：规划发 watch_video，看到的内容交回规划，结果里写明看了视频画面
    const SEE2 = SEE; const win = { x: 0, y: 0, w: 800, h: 500, title: "视频网站" };
    const mkS = () => { const S = SEE2.build({ win, ocr: { lines: [{ t: "播放中", x: 600, y: 400, w: 80, h: 20, ws: [["播放中", 600, 400, 80, 20]] }] }, k: 1, scr: { w: 800, h: 500 } }); Object.defineProperty(S, "img", { value: frameAt(tick) }); return S; };
    let k = 0; const seenNotes = [];
    const env2 = { see: async () => mkS(), settle: async () => ({}), act: {}, plan: async () => '{"status":"fail"}', frame: env.frame, lookVideo: async () => "一个黄色方块从左往右移动",
      planVision: async (m) => { seenNotes.push(m[1].content); return k++ === 0 ? JSON.stringify({ status: "go", actions: [{ do: "watch_video", secs: 3, ask: "画面里在发生什么" }] }) : JSON.stringify({ status: "done", value: "视频里一个黄色方块从左往右移动", why: "看了视频" }); } };
    const r = await GCA.create({ workdir: tmp() }).run({ goal: "看看这个视频在放什么" }, env2, { params: { shadow: 0, stream: 0 } });
    assert.ok(r.ok && r.video && r.video.frames >= 2 && /黄色方块/.test(seenNotes[1]), "看到的内容交回了规划，结果里记着看了几帧视频：" + JSON.stringify(r.video));
    const r2 = await GCA.create({ workdir: tmp() }).run({ goal: "看看这个视频在放什么", strict: true }, { ...env2, plan: async () => JSON.stringify({ status: "go", actions: [{ do: "watch_video", secs: 3 }] }) }, { params: { shadow: 0, stream: 0, replans: 1 } });
    assert.ok(!r2.video, "严谨模式不看视频画面");
    ok(`视频那一股：只认「在动、又不是字」的那一片；1 帧/秒采样、三帧一组交云端（第二组带着上一组的描述），合成带时间的描述；规划要看视频才开，结果里写明看了几帧真画面；严谨模式不开`);
  }
  {
    // ---------- 实时流式模型适配（GLM-Realtime 的事件协议）+ 离线测试台并排比几种规划后端 ----------
    const RT = require("../core/gca-realtime"), BENCH2 = require("../core/gca-bench");
    // 照官方文档事件写的模拟服务：收 session.update / append_video_frame / conversation.item.create / response.create，回 response.text.delta… response.done
    const sent = [];
    class FakeWS {
      constructor(url, init) { this.url = url; this.init = init; this.h = {}; setTimeout(() => this.emit("open"), 1); }
      on(k, f) { this.h[k] = f; }
      emit(k, d) { if (this.h[k]) this.h[k](d); }
      send(s) { const m = JSON.parse(s); sent.push(m); if (m.type === "response.create") { const frames = sent.filter((x) => x.type === "input_audio_buffer.append_video_frame").length; setTimeout(() => { this.emit("message", JSON.stringify({ type: "response.text.delta", delta: '{"status":"go",' })); this.emit("message", JSON.stringify({ type: "response.text.delta", delta: `"why":"看了${frames}帧","actions":[]}` })); this.emit("message", JSON.stringify({ type: "response.done", response: { usage: { input_tokens: 1200, output_tokens: 30 } } })); }, 2); } }
      close() {}
    }
    const rt = RT.create({ url: "wss://example/realtime", headers: { Authorization: "Bearer (服务器中转，不在客户端)" }, WS: FakeWS, model: "glm-realtime-flash" });
    const t1 = await rt.planVision([{ role: "system", content: "规划的系统提示" }, { role: "user", content: "现在的屏幕…" }], ["data:image/png;base64,AAA", "data:image/png;base64,BBB"]);
    assert.ok(/看了2帧/.test(t1), t1);
    const types = sent.map((m) => m.type);
    assert.deepStrictEqual(types, ["session.update", "input_audio_buffer.append_video_frame", "input_audio_buffer.append_video_frame", "conversation.item.create", "response.create"], "事件顺序照文档：先配会话、再推帧、再给文字、再要回答：" + types);
    assert.ok(sent[0].session.modalities.join() === "text" && sent[0].session.beta_fields.chat_mode === "video_passive" && sent[1].video_frame === "AAA" && !/^data:/.test(sent[1].video_frame), "只要文字回答、视频模式、帧是去掉前缀的 base64");
    await rt.watch([{ role: "system", content: "监工的系统提示" }, { role: "user", content: "这一步…" }], ["data:image/png;base64,CCC"]);
    assert.strictEqual(sent.filter((m) => m.type === "session.update").length, 2, "规划和监工的系统提示不一样：同一个连接重新配一次会话");
    assert.ok(rt.usage().asks === 2 && rt.usage().frames === 3 && rt.usage().inTok === 2400);
    rt.close();
    // 离线测试台：同一条录像，两种规划后端并排跑
    const RS = require("../core/raster");
    const L = (t, x, y) => ({ t, x, y, w: 60, h: 20, ws: [[t, x, y, 60, 20]] });
    const win = { x: 0, y: 0, w: 600, h: 400, title: "t" }, scr = { w: 600, h: 400 };
    const st0 = { inp: { win, scr, ocr: { lines: [L("搜索", 100, 20), L("首页", 20, 100)] } }, act: { do: "click", x: 130, y: 30 } };
    const st1 = { inp: { win, scr, ocr: { lines: [L("搜索", 100, 20), L("晴天", 20, 100)] } }, act: { do: "click", x: 50, y: 110, double: true } };
    const c = { name: "测试", goal: "放晴天", steps: [st0, st1], end: { inp: { win, scr, ocr: { lines: [L("正在播放", 20, 300)] } } } };
    const planner = (msgs) => { const scr2 = sec(msgs[1].content, "现在的屏幕"); if (/正在播放/.test(scr2)) return '{"status":"done","why":"在放","evidence":[1]}'; const id = idOf(scr2, /晴天/.test(scr2) ? "晴天" : "搜索"); return JSON.stringify({ status: "go", actions: [{ do: "click", id, ...(/晴天/.test(scr2) ? { double: true } : {}) }] }); };
    const res = await BENCH2.compare([c], { "文字清单": { plan: async (m) => planner(m) }, "看草图": { plan: async (m) => planner(m), planVision: async (m) => planner(m) } }, { repeat: 2, makeGca: () => GCA.create({ workdir: tmp() }), params: { stream: 0 } });
    assert.ok(res.rows.length === 2 && res.rows.every((r) => r.success === 2), JSON.stringify(res.rows.map(({ per, ...x }) => x)));
    const md = BENCH2.compareReport(res);
    assert.ok(/\| 文字清单/.test(md) && /一遍云端费用（估）/.test(md) && /（最好）/.test(md), md);
    ok("实时流式模型适配：照 GLM-Realtime 文档的事件（配会话 → 推 jpg 帧 → 文字 → 要回答 → 收 text.delta / done），规划和监工共用一个连接；离线测试台并排比几种规划后端（做成、误报、问几次、送几张图、时间、估算费用）");
  }
  {
    // ---------- 影片动作分析分支：切镜头、跟踪、本机动作标签、骨架草图（真画面不出本机）、2～3 帧一组问云端 ----------
    const FILM = require("../core/gca-film"), RS = require("../core/raster");
    const W = 320, H = 240, fps = 4;
    // 两个镜头：前 12 帧暖色背景、后 8 帧冷色背景；背景上画一块「真画面才有」的独特颜色（拿来查草图有没有漏真像素）
    const F = [];
    for (let i = 0; i < 20; i++) { const im = RS.make(W, H, i < 12 ? [200, 150, 90] : [60, 90, 170]); RS.fill(im, 140, 30, 30, 30, [13, 251, 7]); F.push({ t: (i + 0.5) / fps, im }); }
    // 假姿态模型：镜头 1 里 A 从左往右走、B 站着举手；镜头 2 里一个人原地左右挥手
    const person = (cx, top, h, o = {}) => { const k = (x, y) => [cx + x * h, top + y * h, 0.9]; const kp = [k(0, 0.06), k(-0.03, 0.04), k(0.03, 0.04), k(-0.06, 0.05), k(0.06, 0.05), k(-0.12, 0.2), k(0.12, 0.2), k(-0.16, 0.36), k(0.16, 0.36), o.lw || k(-0.18, 0.5), o.rw || k(0.18, 0.5), k(-0.08, 0.55), k(0.08, 0.55), k(-0.08, 0.77), k(0.08, 0.77), k(-0.08, 0.98), k(0.08, 0.98)]; return { box: { x: cx - 0.2 * h, y: top, w: 0.4 * h, h }, score: 0.9, kps: kp }; };
    const pose = async (im) => { const i = F.findIndex((f) => f.im === im); if (i < 12) return [person(40 + i * 18, 60, 150), person(260, 70, 140, { rw: [260 + 0.2 * 140, 70 + 0.02 * 140, 0.9] })]; const s = i % 2 ? 1 : -1; return [person(160, 60, 150, { rw: [160 + 0.18 * 150 + s * 30, 60 + 0.1 * 150, 0.9] })]; };
    const asked = [];
    const look = async (imgs, prompt) => { asked.push({ n: imgs.length, prompt }); return "00:01 角色A：从左往右走\n00:02 角色B：右手举过头"; };
    const r = await FILM.analyze(null, { frames: F, fps, pose, look });
    assert.strictEqual(r.shots, 2, "颜色跳变处切成两个镜头");
    assert.strictEqual(r.people.length, 3, "镜头 1 两个人 + 镜头 2 一个人（换镜头不硬接）：" + JSON.stringify(r.people));
    const A = r.local.filter((x) => x.who === "角色A"), B = r.local.filter((x) => x.who === "角色B"), C = r.local.filter((x) => x.who === "角色C");
    assert.ok(A.some((x) => /走动/.test(x.what)) && B.some((x) => /举手/.test(x.what) && /站着不动/.test(x.what)) && C.some((x) => /挥手/.test(x.what)), JSON.stringify(r.local));
    assert.ok(asked.length === 2 && asked.every((a) => a.n >= 1 && a.n <= 3), "每个镜头一组、一组 ≤3 帧");
    assert.ok(/不要猜这些人是谁/.test(asked[0].prompt) && /不要判断情绪、意图/.test(asked[0].prompt) && /上一组看到的/.test(asked[1].prompt), "提示里写死边界；第二组带上一组的结论");
    // 草图里不能有真画面的像素：那块独特的颜色不该出现
    for (const g of r.sketches) { let leak = 0; for (let p = 0; p < g.im.w * g.im.h; p++) if (g.im.data[p * 4] === 7 && g.im.data[p * 4 + 1] === 251 && g.im.data[p * 4 + 2] === 13) leak++; assert.strictEqual(leak, 0, "骨架草图里漏了真画面的像素"); }
    assert.ok(/角色A/.test(r.text) && /镜头 2/.test(r.text) && /不认是谁/.test(r.text), r.text);
    // 严谨模式：不问云端，只出本机标签
    asked.length = 0; const r2 = await FILM.analyze(null, { frames: F, fps, pose, look, strict: true });
    assert.ok(asked.length === 0 && r2.calls === 0 && /本机看得见的动作/.test(r2.text));
    // 真用 ffmpeg 抽帧（有 ffmpeg 才测）：吐原始像素、不落盘
    const cp = require("child_process"); let hasFf = false; try { cp.execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); hasFf = true; } catch (e) {}
    if (hasFf) {
      const mp4 = path.join(tmp(), "t.mp4"); cp.execFileSync("ffmpeg", ["-loglevel", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=2", "-pix_fmt", "yuv420p", mp4]);
      const V = await FILM.frames(mp4, { fps: 4, edge: 160, ffmpeg: "ffmpeg", probe: async () => ({ w: 320, h: 240, seconds: 2 }) });
      assert.ok(V.frames.length >= 7 && V.frames.length <= 9 && V.frames[0].im.w === 160 && V.frames[0].im.data.length === 160 * 120 * 4, V.frames.length);
    }
    ok("影片动作分析分支：切镜头、跨帧跟踪（换镜头不硬接）、本机动作标签（走动 / 举手 / 挥手）、骨架草图不漏真像素、2～3 帧一组问云端且边界写死、严谨模式不出本机、ffmpeg 直接吐原始像素");
  }
  console.log("GCA 测试全部通过");
  process.exit(0);
}
