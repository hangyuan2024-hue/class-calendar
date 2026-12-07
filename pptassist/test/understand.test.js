// 理解按钮、点错了改得过来、同一眼看懂更多（假桌面，没有看图模型）
//   1. 模型每一步都做对时，点击这一层不拦、不替它关（东西常藏在两层以下）；走通了记下来，下次按记忆直接走
//   2. 点错了模型自己 pc_back：按记得最快的办法关；pc_see 后面带「我记得：」；找到了的记下来（经过没名字的图标、认错字也走得到）
//   5. 同一眼看懂更多：侧栏标签（选中的是哪个）、列表第几行和行里的小字、标题、输入框和提示字、窗口按钮、工具栏、卡片和卡片的名字、表头
//   6. 少等：点过好几次都管用的按钮，预览短一点；点完照样等画面稳下来
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const PC = require("../core/pc");
const FD = require("../test/fake-desktop");

const ok = (m) => console.log("✓ " + m);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "und-"));
function session(dir, opt = {}, extra = {}) {
  const d = FD.create({ app: "wechat", glyphs: "line", mind: false, ...opt });
  const pc = PC.create({ driver: d.drv, workdir: dir, rng: () => 0.5, sight: true, debugFind: false, ...extra });
  const T = pc.tools({ look: null });
  const at = (name) => { const w = d.where((q) => q.kind === "icon" && q.name === name); return { x: Math.round((w.x / d.W) * 1000), y: Math.round((w.y / d.H) * 1000) }; };
  return { d, pc, by: (n) => T.find((x) => x.name === n), at };
}

(async () => {
  // ---------- 1. 模型每一步都做对：点击这一层不拦、不替它关；走通了记下来，下次按记忆直接走 ----------
  //   「消息通知」藏在两层以下（≡ → 设置 → 消息通知）：第一层菜单里没有它，不等于点 ≡ 没用
  {
    const dir = tmp();
    const { d, pc, by, at } = session(dir);
    await by("pc_see").run({});
    let r = await by("pc_find").run({ what: "消息通知" }); assert.ok(!r.found, "第一次：屏幕上没有");
    r = await by("pc_click").run(at("更多")); await d.waitIdle();
    assert.ok(r.ok !== false && d.st.menu, "点 ≡：不拦下、不替模型关掉：" + JSON.stringify(r).slice(0, 200));
    const s = String((await by("pc_see").run({})).screen), m = /(\d+) \[字\] 设[置罝]/.exec(s);
    r = await by("pc_click").run({ n: +m[1] }); await d.waitIdle();
    assert.ok(d.st.wsettings, "点 设置：设置窗口开了");
    r = await by("pc_find").run({ what: "消息通知", click: false }); assert.ok(r.found, "找到了：" + JSON.stringify(r).slice(0, 160));
    pc.stop();
    // 下一次：按记忆 ≡ → 设置 → 消息通知，直接走过去
    const B = session(dir);
    await B.by("pc_see").run({});
    const r2 = await B.by("pc_find").run({ what: "消息通知", learn: false });
    assert.ok(r2.found && B.d.st.wsettings && r2.planned, "下次按记忆走两层：" + JSON.stringify(r2).slice(0, 240));
    B.pc.stop();
  }
  ok("模型每一步都做对：东西藏在两层以下，点 ≡ 不被拦、菜单不被替它关；走通了，下次按记忆直接走两层");

  // ---------- 2. 点错了：模型自己 pc_back 关掉（按记得最快的办法）；点对的、屏幕上认错了字的，也记下来 ----------
  {
    const dir = tmp();
    const { d, pc, by, at } = session(dir, { settingsIn: "info" });
    await by("pc_see").run({});
    let r = await by("pc_find").run({ what: "设置", learn: false, click: false, scroll: false }); assert.ok(!r.found);
    r = await by("pc_click").run(at("更多")); await d.waitIdle();
    assert.ok(d.st.menu, "菜单开着（关不关模型说了算）");
    r = await by("pc_back").run({}); await d.waitIdle();
    assert.ok(r.ok && !d.st.menu && r.how === "esc", "pc_back：Esc 关上：" + JSON.stringify(r));
    r = await by("pc_click").run(at("聊天信息")); await d.waitIdle(); assert.ok(d.st.winfo);
    r = await by("pc_find").run({ what: "设置", click: false }); assert.ok(r.found, "设置在聊天信息里（屏幕上认成了「设罝」）");
    // 这个面板 Esc 关不上：pc_back 再点一下关；第二次直接用记得的办法，更快
    let t1 = Date.now(); r = await by("pc_back").run({}); await d.waitIdle(); const back1 = Date.now() - t1;
    assert.ok(r.ok && !d.st.winfo && r.how === "reclick", "Esc 关不上就再点一下：" + JSON.stringify(r));
    await by("pc_click").run(at("聊天信息")); await d.waitIdle();
    t1 = Date.now(); r = await by("pc_back").run({}); await d.waitIdle(); const back2 = Date.now() - t1;
    assert.ok(r.ok && r.how === "reclick" && back2 < back1, `第二次直接再点一下，更快：${back1} → ${back2} ms`);
    // 我记得：屏幕上这些按钮点开是什么
    const mem = String((await by("pc_see").run({})).screen).split("\n").find((l) => l.startsWith("我记得："));
    assert.ok(mem && /菜单\/更多」(点开有|弹出一小块)：意见反馈、锁定/.test(mem), "pc_see 说出记得的按钮：" + mem);
    pc.stop();
    const B = session(dir, { settingsIn: "info" });
    await B.by("pc_see").run({});
    const r2 = await B.by("pc_find").run({ what: "设置", learn: false });
    assert.ok(r2.found && r2.planned, "下次按记忆走（经过没名字的 ⋯，认错字也走得到）：" + JSON.stringify(r2).slice(0, 240));
    B.pc.stop();
  }
  ok("点错了模型 pc_back 一下关（Esc 关不上就再点一下，记住办法，第二次更快）；pc_see 说「我记得」；找到了就记下来，下次经过没名字的 ⋯、认错了字也走得到");

  // ---------- 5. 同一眼看懂更多 ----------
  {
    const { pc, by } = session(tmp());
    const s = String((await by("pc_see").run({})).screen);
    for (const re of [/聊天\/评论（[^）]*侧栏标签1\/5·选中/, /我的\/联系人（[^）]*侧栏标签2\/5[，）]/, /张三（列表第1行）/, /在吗（[^）]*列表第1行的小字/, /张三（标题）/, /搜索（输入框）/, /关闭（窗口按钮/, /列表第2行的图标/])
      assert.match(s, re);
    const S = pc.sight(); const tool = S.world.list().filter((e) => e.role === "tool");
    assert.ok(tool.length >= 3, "聊天框上面那一排是工具栏：" + tool.length);
    pc.stop();
    const K = session(tmp(), { app: "kugou" });
    let k = String((await K.by("pc_see").run({})).screen);
    for (const re of [/发现音乐（菜单项1\/5）/, /推荐歌单（标题）/, /卡片1\/4·「华语经典」/, /上一个（[^）]*工具栏按钮1\/3/]) assert.match(k, re);
    K.d.st.search = "周杰伦"; K.d.st.page = "results"; K.d.st.results = FD.SONGS.slice(); await K.d.waitIdle();
    k = String((await K.by("pc_see").run({})).screen);
    for (const re of [/歌手（表头2\/4）/, /晴天（列表第1行·歌曲列）/, /周杰伦（列表第1行·歌手列）/, /04:29（列表第1行·时长列）/, /播放（[^）]*列表第1行的图标/]) assert.match(k, re);
    const S2 = K.pc.sight(), btn = S2.world.list().find((e) => e.kind === "button" && e.caption);
    assert.ok(btn && btn.caption === "播放全部" && btn.role === "primary", "没名字的按钮：上面的字就是它的名字，彩色实心的是主按钮");
    const ms = S2.health().rolesMs; assert.ok(ms != null && ms < 30, "看懂这些只花几毫秒：" + ms);
    K.pc.stop();
  }
  ok("同一眼看懂更多：侧栏标签和选中的那个、列表第几行和行里的小字、标题、输入框、窗口按钮、工具栏、菜单项、卡片和名字、表头、表格的哪一列、按钮上的字当名字——只用已经看出来的，几毫秒");

  // ---------- 6. 少等 ----------
  {
    const { d, pc, by, at } = session(tmp());
    await by("pc_see").run({});
    const ts = [], leads = [];
    const orig = d.drv.intent; d.drv.intent = (e) => { if (e.op === "show" && e.kind === "click") leads.push({ t: Date.now() }); if (e.op === "fire" && leads.length) leads[leads.length - 1].fire = Date.now(); return orig(e); };
    for (let i = 0; i < 6; i++) { const t0 = Date.now(); await by("pc_click").run(at("更多")); ts.push(Date.now() - t0); await d.waitIdle(); await by("pc_keys").run({ keys: "esc" }); await d.waitIdle(); }
    const first = (ts[0] + ts[1] + ts[2]) / 3, lastAvg = (ts[3] + ts[4] + ts[5]) / 3;
    assert.ok(lastAvg < first, `点过几次以后更快：前三次平均 ${Math.round(first)} ms，后三次 ${Math.round(lastAvg)} ms`);
    const lead = leads.filter((l) => l.fire).map((l) => l.fire - l.t);
    assert.ok(lead[lead.length - 1] < lead[0], "预览变短：" + lead.join(","));
    const S = pc.sight(), el = S.world.list().find((e) => /菜单|更多/.test(e.label || "") && e.kind === "icon"), rt = S.exp.reactOf({ app: S.app(), win: S.world.win(), el });
    assert.ok(rt && rt.n >= 3 && rt.ms > 0, "记下它多久稳下来：" + JSON.stringify(rt));
    ok(`少等：点过几次都管用的按钮，预览从 ${lead[0]} 降到 ${lead[lead.length - 1]} ms（点完照样等画面稳下来）——每次从 ${Math.round(first)} 降到 ${Math.round(lastAvg)} ms`);
    pc.stop();
  }

  console.log("理解按钮、改错、看懂更多：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
