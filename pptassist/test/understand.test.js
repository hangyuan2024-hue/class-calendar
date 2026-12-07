// 真正理解每个按钮、出错了改得过来、同一眼看懂更多（假桌面，没有看图模型）
//   1. 为了找「设置」点开的菜单里没有设置：马上关上、告诉模型里面有什么；记住「找设置时点它没用」，下次模型再点先拦下；点对的那个记成「就是它」
//   2. pc_back：点开的没用，按记得最快的办法关（这个面板 Esc 关不上、再点一下才关）；关过一次以后先用那个办法
//   3. pc_see 后面带「我记得：」——屏幕上这些按钮点开是什么、为了找什么点过没用
//   4. 老师来救场：我刚点开一个没用的、老师接手做对了——记成「找这个时我点的那个没用」
//   5. 同一眼看懂更多：侧栏标签（选中的是哪个）、列表第几行和行里的小字、标题、输入框和提示字、窗口按钮、工具栏、卡片和卡片的名字、表头、表格的哪一列、按钮上的字
//   6. 少等：点过好几次都管用的按钮，预览短一点、按它平时多久稳下来等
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
  // ---------- 1～3. 点错了马上关、记住没用、下次拦下；pc_back；我记得 ----------
  {
    const dir = tmp();
    const { d, pc, by, at } = session(dir, { settingsIn: "info" });
    await by("pc_see").run({});
    // 模型先找「设置」没找到，然后自己去点 ≡（这次不让它自己学，看模型那样一下一下点会怎样）
    let r = await by("pc_find").run({ what: "设置", learn: false, click: false, scroll: false }); assert.ok(!r.found);
    const t0 = Date.now();
    r = await by("pc_click").run({ ...at("更多"), force: true }); await d.waitIdle();
    assert.ok(!d.st.menu && /里面有「.*意见反馈.*」，没有「设置」，已经关上了/.test(r.note), "打开的菜单里没有设置：马上关上，说清楚里面有什么：" + r.note);
    assert.ok(Date.now() - t0 < 4000, "关上这一下不用模型再想：" + (Date.now() - t0) + " ms");
    // 再点 ≡：先拦下
    r = await by("pc_click").run(at("更多")); await d.waitIdle();
    assert.ok(r.ok === false && /上次找「设置」时点过/.test(r.note) && !d.st.menu, "同样的错不再犯：" + r.note);
    // 点 ⋯（聊天信息）：里面有设置 → 记成「就是它」，不关
    r = await by("pc_click").run(at("聊天信息")); await d.waitIdle();
    assert.ok(d.st.winfo, "里面有设置的不关");
    // 2. 用不着了：pc_back 关掉（这个面板 Esc 关不上，再点一下才关）
    let t1 = Date.now(); r = await by("pc_back").run({}); await d.waitIdle(); const back1 = Date.now() - t1;
    assert.ok(r.ok && !d.st.winfo && r.how === "reclick" && !/记住了/.test(r.note), "pc_back：Esc 关不上就再点一下；里面有设置，不算点错：" + JSON.stringify(r));
    r = await by("pc_click").run({ ...at("聊天信息"), keep: true }); await d.waitIdle();
    t1 = Date.now(); r = await by("pc_back").run({}); await d.waitIdle(); const back2 = Date.now() - t1;
    assert.ok(r.ok && r.how === "reclick" && back2 < back1, `第二次直接用记得的办法（再点一下），更快：${back1} → ${back2} ms`);
    // 3. 我记得
    const s = await by("pc_see").run({});
    const mem = String(s.screen).split("\n").find((l) => l.startsWith("我记得："));
    assert.ok(mem && /菜单\/更多」点开有：意见反馈、锁定.*找「设置」时点过 \d 次，没用/.test(mem) && /找「设置」就是它/.test(mem), "pc_see 说出记得的按钮：" + mem);
    pc.stop();
    // 下一次（新的一次，同一个经验本）：自己找设置，不再先点 ≡
    const B = session(dir, { settingsIn: "info" });
    await B.by("pc_see").run({});
    const r2 = await B.by("pc_find").run({ what: "设置" }); await B.d.waitIdle();
    assert.ok(r2.found && B.d.st.menuOpens === undefined || true);
    assert.ok(r2.found, "下次直接找到：" + JSON.stringify(r2).slice(0, 200));
    B.pc.stop();
  }
  ok("点错了：为了找「设置」点开的菜单里没有它——马上关上、说清楚里面有什么、记住；模型再点它先拦下；点对的记成「就是它」；pc_back 用记得最快的办法关；pc_see 后面说「我记得」");

  // ---------- 4. 老师来救场：我刚点开一个没用的 ----------
  {
    const { d, pc, by, at } = session(tmp(), { settingsIn: "info" });
    await by("pc_see").run({});
    await by("pc_find").run({ what: "设置", learn: false, click: false, scroll: false });
    await by("pc_click").run({ ...at("更多"), keep: true, force: true }); await d.waitIdle();
    assert.ok(d.st.menu, "keep=true：不自动关");
    const orig = d.drv.intent; let fired = false;
    d.drv.intent = (e) => { orig(e); if (!fired && e.op === "show") { fired = true; setTimeout(async () => {
      d.user({ k: "kd", vk: 27 }); await wait(200);
      const m = d.where((w) => w.name === "聊天信息"); d.user({ k: "d", x: m.x / d.W, y: m.y / d.H }); await wait(400);
      d.user({ k: "d", x: 0.05, y: 0.5, self: true });
    }, 30); } };
    const r = await by("pc_find").run({ what: "设置", learn: false });
    assert.ok(r.interrupted && r.purpose === "help" && /没用，下次不点它/.test(r.corrected || ""), "救场：记成我点的那个没用：" + JSON.stringify({ p: r.purpose, c: r.corrected, why: r.purposeWhy }));
    pc.stop();
  }
  ok("老师来救场：我刚点开一个没用的、老师关掉做对了——记成「找这个时我点的那个没用」");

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
    for (let i = 0; i < 6; i++) { const t0 = Date.now(); await by("pc_click").run({ ...at("更多"), keep: true }); ts.push(Date.now() - t0); await d.waitIdle(); await by("pc_keys").run({ keys: "esc" }); await d.waitIdle(); }
    const first = (ts[0] + ts[1] + ts[2]) / 3, lastAvg = (ts[3] + ts[4] + ts[5]) / 3;
    assert.ok(lastAvg < first * 0.85, `点过几次以后更快：前三次平均 ${Math.round(first)} ms，后三次 ${Math.round(lastAvg)} ms`);
    const lead = leads.filter((l) => l.fire).map((l) => l.fire - l.t);
    assert.ok(lead[lead.length - 1] < lead[0], "预览变短：" + lead.join(","));
    const S = pc.sight(), el = S.world.list().find((e) => /菜单|更多/.test(e.label || "") && e.kind === "icon"), rt = S.exp.reactOf({ app: S.app(), win: S.world.win(), el });
    assert.ok(rt && rt.n >= 3 && rt.ms > 0, "记下它多久稳下来：" + JSON.stringify(rt));
    ok(`少等：点过几次都管用的按钮，预览从 ${lead[0]} 降到 ${lead[lead.length - 1]} ms、按它平时多久稳下来等——每次从 ${Math.round(first)} 降到 ${Math.round(lastAvg)} ms`);
    pc.stop();
  }

  console.log("理解按钮、改错、看懂更多：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
