"use strict";
// 经验库（core/exp.js）：用软件的时候边做边学
//   前半：零件——证据合成（大模型说的不算数、亲眼看到的算、老师说的最算）、认界面（地标，不看会变的内容）、路线、分享时去掉个人内容
//   后半：在假桌面上整条走：学会「这个软件的列表要双击」→ 下次直接双击（少一轮大模型）；老出错的东西拦下；
//         换一个同类软件（QQ 音乐，窗口位置也不一样）第一次就会双击、技能照样能用；分享到别的电脑也用得上
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const EXP = require("../core/exp");
const PC = require("../core/pc");
const FD = require("./fake-desktop");

const ok = (m) => console.log("✓ " + m);
const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "exp-"));
const by = (T, n) => T.find((t) => t.name === n);

(async () => {
  // ---------------- 证据合成：不完全听大模型的 ----------------
  {
    const B = (ev, at, now) => EXP.belief(ev, at, now);
    const t = Date.now();
    const llm3 = B({ llm: 3 }, t, t);
    assert.ok(llm3.n < 1.5, "大模型说三遍也不够数（有效证据 " + llm3.n.toFixed(2) + "）");
    const ok2 = B({ ok: 2 }, t, t);
    assert.ok(ok2.p >= 0.7 && ok2.n >= 1.5, "亲眼看到成功两次就可信：" + JSON.stringify(ok2));
    const mixed = B({ ok: 2, fail: 3 }, t, t);
    assert.ok(mixed.p < 0.4, "成了两次、又失败三次：不可信了");
    const teacher = B({ ok: 6, no: 1 }, t, t);
    assert.ok(teacher.p < B({ ok: 6 }, t, t).p - 0.15, "老师说一次「不对」分量很重");
    const old = B({ ok: 4 }, t - 180 * 86400e3, t);
    assert.ok(old.n < B({ ok: 4 }, t, t).n / 10, "半年前的经验淡了（软件会改版）");
    const shared = B({ shOk: 4 }, t, t);
    assert.ok(shared.p > 0.7 && shared.n < B({ ok: 4 }, t, t).n, "别的电脑的经验打折算");
    assert.equal(EXP.roleOf("搜索框", "input"), "search"); assert.equal(EXP.roleOf("播放", "icon"), "play"); assert.equal(EXP.roleOf("发送", "button"), "send");
    assert.equal(EXP.catOf("KuGou"), "music"); assert.equal(EXP.catOf("QQMusic"), "music"); assert.equal(EXP.catOf("Weixin"), "chat");
    ok("证据合成：大模型说三遍也不够数、亲眼成功两次就可信、失败多了不可信、老师一句「不对」分量很重、旧经验变淡、别的电脑的打折；角色、大类");
  }
  // ---------------- 认界面：靠地标，不看会变的内容；路线 ----------------
  {
    const X = EXP.create({ dir: tmpDir() });
    const win = { x: 0, y: 0, w: 1000, h: 600 };
    const el = (label, kind, x, y) => ({ label, kind, box: { x, y, w: 60, h: 24 } });
    const chrome = [el("搜索框", "input", 400, 10), el("我的音乐", "text", 20, 100), el("最近播放", "text", 20, 140), el("设置", "icon", 900, 10)];
    const s1 = X.observe({ app: "KuGou", win, els: [...chrome, el("晴天", "text", 300, 200)] });
    const s1b = X.observe({ app: "KuGou", win, els: [...chrome, el("夜曲", "text", 300, 200), el("12:30", "text", 900, 560)] });
    assert.equal(s1, s1b, "换了首歌、时间变了：还是同一个界面");
    const st = [el("设置", "text", 20, 60), el("通用", "tab", 20, 100), el("下载", "tab", 20, 140), el("关于", "tab", 20, 180)];
    X.outcome({ app: "KuGou", win, el: chrome[3], changed: true, ms: 300 });
    const s2 = X.observe({ app: "KuGou", win, els: st });
    assert.ok(s2 && s2 !== s1, "设置页是另一个界面");
    const e = X.expect({ app: "KuGou", el: chrome[3], win }) || {};
    X.observe({ app: "KuGou", win, els: [...chrome] });
    const e2 = X.expect({ app: "KuGou", el: chrome[3], win });
    assert.ok(e2 && e2.to === s2 && e2.ms === 300, "记住了：在主界面点「设置」会到设置页，约 300 毫秒：" + JSON.stringify(e2) + JSON.stringify(e));
    ok("认界面：靠地标（固定的字和按钮），换歌、跳时间不算换界面；记住「在哪个界面点什么到哪」和要等多久");
  }

  // ---------------- 认界面像人一样看：九种情形（同一页别拆开、不同页别混在一起） ----------------
  {
    const W0 = 1000, H0 = 640, win = { x: 0, y: 0, w: W0, h: H0 };
    const A = (label, kind, x, y, w = 0.08, h = 0.04) => ({ label, kind, box: { x: x * W0, y: y * H0, w: w * W0, h: h * H0 } });
    const shell4 = [A("搜索框", "input", 0.4, 0.02), A("我的音乐", "text", 0.02, 0.16), A("最近播放", "text", 0.02, 0.23), A("设置", "icon", 0.9, 0.02)];
    const shell10 = [A("酷狗音乐", "text", 0.02, 0.025), A("搜索", "input", 0.3, 0.02, 0.28), A("登录", "button", 0.82, 0.025), A("设置", "icon", 0.9, 0.025, 0.03), A("发现音乐", "text", 0.02, 0.125), A("我的音乐", "text", 0.02, 0.19), A("我喜欢", "text", 0.02, 0.25), A("最近播放", "text", 0.02, 0.31), A("上一首", "icon", 0.43, 0.92, 0.03), A("下一首", "icon", 0.52, 0.92, 0.03)];
    const home = [A("每日推荐", "text", 0.22, 0.14), A("新歌首发", "text", 0.38, 0.14), A("排行榜", "text", 0.54, 0.14)];
    const SONGS = "晴天 稻香 七里香 夜曲 告白气球 简单爱 青花瓷 搁浅 等你下课 说好不哭 枫 兰亭序 发如雪 东风破 菊花台 彩虹 听妈妈的话 不能说的秘密 双截棍 龙卷风 安静 半岛铁盒".split(" ");
    const res = (i) => [A("播放全部", "button", 0.22, 0.17), ...[0, 1, 2, 3, 4, 5].map((j) => A(SONGS[(i * 5 + j) % SONGS.length], "text", 0.22, 0.25 + j * 0.056, 0.16))];
    const liked = (i) => [A("我喜欢的音乐", "text", 0.22, 0.14, 0.16), ...[0, 1, 2, 3].map((j) => A(SONGS[(i * 2 + j + 7) % SONGS.length], "text", 0.22, 0.25 + j * 0.056, 0.16))];
    const settings = [A("设置", "text", 0.02, 0.09), A("通用", "tab", 0.02, 0.16), A("下载", "tab", 0.02, 0.22), A("关于", "tab", 0.02, 0.28)];
    const dialog = [A("确定", "button", 0.45, 0.55), A("取消", "button", 0.56, 0.55), A("提示", "text", 0.45, 0.42)];
    const NAMES = "张三 李四 王五 赵六 钱七 孙八 周九 吴十 郑一 冯二".split(" ");
    const wx = [A("微信", "text", 0.0, 0.02), A("搜索", "input", 0.06, 0.03, 0.2), A("聊天", "icon", 0.0, 0.12, 0.04), A("通讯录", "icon", 0.0, 0.2, 0.04)];
    const chat = (i) => [...wx, ...[0, 1, 2, 3, 4].map((j) => A(NAMES[(i + j) % NAMES.length], "text", 0.1, 0.12 + j * 0.08)), A("发送", "button", 0.9, 0.9)];
    const cases = [
      ["一页里只有歌名在变", Array.from({ length: 14 }, (_, i) => ["主页", [...shell4, A(SONGS[i], "text", 0.3, 0.33, 0.16)]])],
      ["外壳很多的两页", Array.from({ length: 12 }, (_, i) => i % 2 ? ["结果", [...shell10, ...res(0)]] : ["主页", [...shell10, ...home]])],
      ["结果页每次的歌都不一样", Array.from({ length: 16 }, (_, i) => i % 2 ? ["结果", [...shell10, ...res(i)]] : ["主页", [...shell10, ...home]])],
      ["主页 / 结果 / 设置", Array.from({ length: 18 }, (_, i) => [["主页", [...shell10, ...home]], ["结果", [...shell10, ...res(i)]], ["设置", settings]][i % 3])],
      ["刚开始：第一眼主页、第二眼结果页", Array.from({ length: 6 }, (_, i) => i % 2 ? ["结果", [...shell10, ...res(i)]] : ["主页", [...shell10, ...home]])],
      ["弹出对话框", Array.from({ length: 12 }, (_, i) => (i % 3 === 2 ? ["弹框", [...shell10, ...home, ...dialog]] : ["主页", [...shell10, ...home]]))],
      ["两页都是歌单（结果 / 我喜欢）", Array.from({ length: 16 }, (_, i) => (i % 2 ? ["结果", [...shell10, ...res(i)]] : ["我喜欢", [...shell10, ...liked(i)]]))],
      ["微信换了聊天对象", Array.from({ length: 12 }, (_, i) => ["聊天", chat(i)])],
      ["四页轮着", Array.from({ length: 24 }, (_, i) => [["主页", [...shell10, ...home]], ["结果", [...shell10, ...res(i)]], ["我喜欢", [...shell10, ...liked(i)]], ["设置", settings]][i % 4])],
    ];
    for (const [name, seq] of cases) {
      const X = EXP.create({ dir: tmpDir() });
      const ids = seq.map(([tag, els]) => [tag, X.observe({ app: "KuGou", win, els })]);
      const by2 = {}; for (const [t, id] of ids.slice(Math.floor(ids.length / 2))) (by2[t] = by2[t] || new Set()).add(id);
      const same = Object.values(by2).every((x) => x.size === 1), firsts = Object.values(by2).map((x) => [...x][0]);
      assert.ok(same && new Set(firsts).size === firsts.length, `「${name}」认错了：` + JSON.stringify(Object.fromEntries(Object.entries(by2).map(([t, x]) => [t, [...x]]))));
    }
    // 老办法（按个数比）在「外壳很多的两页」上会混：两页重合 10 个、一共 17 个
    const X = EXP.create({ dir: tmpDir() });
    const keyset = (els) => new Set(els.filter((e) => e.label.length <= 6).map((e) => X.keyOf(e, X.relOf(e, win))));
    const K1 = keyset([...shell10, ...home]), K2 = keyset([...shell10, ...res(0)]); let both = 0; for (const k of K1) if (K2.has(k)) both++;
    assert.ok(both / (K1.size + K2.size - both) >= 0.5, "按个数比两页确实像");
    for (let i = 0; i < 8; i++) { X.observe({ app: "KuGou", win, els: [...shell10, ...home] }); X.observe({ app: "KuGou", win, els: [...shell10, ...res(i)] }); }
    const sm = X.summary("KuGou"), shellSeen = sm.seen.filter((x) => x.shell).map((x) => x.name);
    assert.ok(shellSeen.includes("酷狗音乐") && shellSeen.includes("我的音乐") && !shellSeen.includes("每日推荐"), "认出了哪些是外壳：" + shellSeen.join(","));
    const lab = sm.scr.find((x) => x.anchors.some((k) => k.startsWith("播放全部"))).label.map((k) => k.split("@")[0]);
    assert.ok(lab[0] === "播放全部" && !lab.some((n) => ["酷狗音乐", "搜索", "登录"].includes(n)), "界面的名字用它特有的地标，不用外壳：" + lab.join("·"));
    ok("认界面像人一样看（九种情形都对）：外壳（每页都有的标题栏、侧边栏、播放条）分量小；歌名、联系人这种原位换内容的不算换页；新冒出按钮（弹框）算换了状态；界面的名字用它特有的地标");
  }
  // ---------------- 点法不对，不算东西的错 ----------------
  {
    let t = 1e12; const X = EXP.create({ dir: tmpDir(), now: () => t });
    const win = { x: 0, y: 0, w: 1000, h: 600 }, song = { label: "稻香", kind: "text", box: { x: 220, y: 200, w: 160, h: 24 } };
    X.outcome({ app: "KuGou", win, el: song, act: "click", changed: false }); t += 800;
    X.outcome({ app: "KuGou", win, el: song, act: "double", changed: true });
    const E = X.summary("KuGou").els.find((e) => e.name === "稻香");
    assert.ok(E.ev.fail === 0 && E.ev.ok === 1 && E.single === 1 && E.dbl.ok === 1 && E.p > 0.6, "单击没反应、马上双击就好了：东西是好的，记在脾气里：" + JSON.stringify(E));
    const lone = { label: "下载", kind: "text", box: { x: 20, y: 240, w: 100, h: 24 } };
    X.outcome({ app: "KuGou", win, el: lone, act: "click", changed: false }); t += 60000;
    X.outcome({ app: "KuGou", win, el: song, act: "double", changed: true });
    assert.equal(X.summary("KuGou").els.find((e) => e.name === "下载").ev.fail, 1, "真没反应的照样记失败");
    ok("点法不对不算东西的错：单击没反应、紧接着双击成了，那次失败不记在它头上（不然要双击的歌名会被当成「老出错」拦下）");
  }
  // ---------------- 自查：挑出最该让人看一眼的 ----------------
  {
    let t = 1e12; const X = EXP.create({ dir: tmpDir(), now: () => t });
    const win = { x: 0, y: 0, w: 1000, h: 640 }, el = (label, kind, x, y, w = 40, h = 30) => ({ label, kind, box: { x, y, w, h } });
    for (const ap of ["QQMusic", "cloudmusic"]) for (let i = 0; i < 3; i++) X.outcome({ app: ap, win, el: el("设置", "icon", 900, 16), changed: true });
    const icon = el("", "icon", 880, 592), flaky = el("换肤", "icon", 860, 16), odd = el("设置", "icon", 40, 590), bad = el("本地与下载", "text", 20, 200, 110, 26), song = el("晴天", "text", 220, 160, 160, 24);
    for (let i = 0; i < 3; i++) X.llmSaid({ app: "KuGou", win, el: icon });
    for (const c of [true, false, true, false]) X.outcome({ app: "KuGou", win, el: flaky, changed: c });
    for (let i = 0; i < 3; i++) X.outcome({ app: "KuGou", win, el: odd, changed: true });
    for (let i = 0; i < 3; i++) X.outcome({ app: "KuGou", win, el: bad, changed: false });
    X.outcome({ app: "KuGou", win, el: song, act: "click", changed: false }); t += 100; X.outcome({ app: "KuGou", win, el: song, act: "double", changed: true });
    const au = X.audit("KuGou"), kinds = au.map((a) => a.kind);
    for (const k of ["llm", "flaky", "odd", "bad", "quirk"]) assert.ok(kinds.includes(k), `自查里有「${k}」：` + JSON.stringify(au.map((a) => a.kind + ":" + a.name)));
    assert.ok(au.find((a) => a.kind === "llm").name === "没写字的图标（右下角）", "没写字的东西说清在哪：" + au.find((a) => a.kind === "llm").name);
    assert.ok(/同类软件里一般在/.test(au.find((a) => a.kind === "odd").why), "位置和同类软件差很多的说出来");
    assert.ok(au[0].score >= au[au.length - 1].score && au.length <= 12, "按要紧的排、最多 12 条");
    ok("自查：大模型说的没验证过、时灵时不灵、位置和同类软件差很多、老出错、脾气只见过一次，挑出来按要紧排；没写字的东西说清在哪");
  }

  // ================= 假桌面上整条走 =================
  const work = tmpDir();
  const mkPc = (d) => PC.create({ driver: d.drv, workdir: work, rng: () => 0.5, sight: true, debugFind: false });
  const nOf = (screen, name) => { const m = screen.match(new RegExp("(\\d+) \\[字\\] " + name)); return m ? +m[1] : null; };
  const d = FD.create({});
  const pc = mkPc(d), T = pc.tools({ look: null });
  await by(T, "pc_find").run({ what: "搜索框" }); await by(T, "pc_type").run({ text: "周杰伦", enter: true }); await d.waitIdle();
  d.st.focused = false; await d.waitIdle();   // 搜索框不再亮着（不然点哪都算「画面变了」）
  // 1) 第一次：单击歌名没反应（还没经验，不乱试）
  let see = await by(T, "pc_see").run({});
  let r = await by(T, "pc_click").run({ n: nOf(see.screen, "稻香") }); await d.waitIdle();
  assert.ok(r.changed === false && !d.st.playing && !/双击/.test(r.note), "第一次：单击没反应，也不乱试：" + JSON.stringify(r));
  // 2) 大模型改成双击 → 放了；再遇到一次也是双击
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "稻香"), double: true }); await d.waitIdle();
  assert.ok(d.st.playing && d.st.playing[0] === "稻香", "双击就放了");
  see = await by(T, "pc_see").run({});
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "夜曲"), double: true }); await d.waitIdle();
  assert.equal(d.st.playing[0], "夜曲");
  // 3) 第三次大模型又只写了单击：按经验直接双击（少一轮大模型）
  see = await by(T, "pc_see").run({});
  assert.ok((see.experience || []).some((x) => /要双击/.test(x)), "看屏幕时附上经验：" + JSON.stringify(see.experience));
  const nDbl0 = d.st.inputLog.filter((l) => l.kinds.filter((k) => k === "down").length === 2).length;
  r = await by(T, "pc_click").run({ n: nOf(see.screen, "晴天") }); await d.waitIdle();
  assert.ok(r.changed && d.st.playing[0] === "晴天" && /按经验直接双击/.test(r.note), "按经验直接双击：" + JSON.stringify(r));
  assert.equal(d.st.inputLog.filter((l) => l.kinds.filter((k) => k === "down").length === 2).length, nDbl0 + 1, "真的是一次双击（不是先单击再补）");
  // 4) 老出错的东西：点三次都没反应 → 再找它时提醒大模型
  see = await by(T, "pc_see").run({});
  const nTitle = nOf(see.screen, "酷狗音乐");
  for (let i = 0; i < 3; i++) { r = await by(T, "pc_click").run({ n: nTitle }); assert.equal(r.changed, false); }
  const X = await pc.experience();
  const adv = X.advise({ app: "KuGou" });
  assert.ok(adv.some((x) => /酷狗音乐.*没反应/.test(x)), "经验里记着它老没反应：" + JSON.stringify(adv));
  const f = await by(T, "pc_find").run({ what: "酷狗音乐", click: false });
  assert.ok(!f.found && /没反应/.test(f.why || f.note || ""), "再找它：告诉大模型它在这个软件里老没反应：" + JSON.stringify(f).slice(0, 300));
  // 5) 经验本：界面、路线、可信度和证据；老师可以改
  const L = await by(T, "pc_learned").run({ app: "KuGou" });
  assert.ok(L.ok && L.screens >= 2 && L.things.some((t) => /搜索/.test(t.name) && t.role === "search"), "搜索框（名字是框里的提示字）认成「搜索」角色：" + JSON.stringify(L).slice(0, 400));
  const bad = L.things.find((t) => t.name === "酷狗音乐");
  assert.ok(bad && parseInt(bad.trust, 10) <= 30 && /亲眼成 0 败 3/.test(bad.evidence), JSON.stringify(bad));
  const v = await by(T, "pc_learned").run({ app: "KuGou", key: bad.key, ok: true });
  assert.ok(v.ok && v.p > 0.3, "老师说它其实是对的：可信度马上上来：" + JSON.stringify(v));
  // 6) 存一个技能（在酷狗学的）
  d.st.search = ""; await d.waitIdle();
  r = await by(T, "pc_do").run({ steps: "点击 搜索框\n输入 \"{歌名}\" 回车\n等待 出现 \"搜索结果\"\n双击 第一首歌\n确认 \"正在播放：{歌名}\"", vars: { 歌名: "七里香" }, save: "放歌" });
  assert.ok(r.ok && r.saved === "放歌", JSON.stringify(r).slice(0, 300));
  pc.idle(); X.flush();
  ok("在酷狗里边做边学：第一次单击没反应不乱试；双击成了两次以后，大模型再写单击就按经验直接双击（少一轮大模型）；点三次都没反应的东西，再找它时提醒大模型；经验本里看得到界面、路线、每条的可信度和证据，老师一句话就能改");

  // ================= 换一个同类软件：QQ 音乐（窗口位置、大小都不一样），第一次用 =================
  {
    const q = FD.create({ appName: "QQMusic", win: { x: 120, y: 90, w: 1320, h: 820 } });
    const pq = mkPc(q), TQ = pq.tools({ look: null });
    await by(TQ, "pc_find").run({ what: "搜索框" }); await by(TQ, "pc_type").run({ text: "周杰伦", enter: true }); await q.waitIdle();
    q.st.focused = false; await q.waitIdle();
    const sq = await by(TQ, "pc_see").run({});
    const rq = await by(TQ, "pc_click").run({ n: nOf(sq.screen, "稻香") }); await q.waitIdle();
    assert.ok(rq.changed && q.st.playing && q.st.playing[0] === "稻香" && /同类软件「KuGou」/.test(rq.note), "第一次用 QQ 音乐：单击没反应，按同类软件的经验双击了一下就好了：" + JSON.stringify(rq));
    // 技能换软件照样用：位置提示不用（位置不一样），按名字找；做成了记下 QQ 音乐的位置
    q.st.search = ""; await q.waitIdle();
    const rs = await by(TQ, "pc_do").run({ skill: "放歌", vars: { 歌名: "晴天" } }); await q.waitIdle();
    assert.ok(rs.ok && q.st.playing[0] === "晴天" && /在「KuGou」学的/.test(rs.transfer || ""), "技能在 QQ 音乐照样能用：" + JSON.stringify(rs).slice(0, 400));
    const sk = (await by(TQ, "pc_learned").run({})).skills.find((s) => s.name === "放歌");
    assert.ok(sk && sk.apps.includes("KuGou") && sk.apps.includes("QQMusic"), "技能多了一份 QQ 音乐的位置：" + JSON.stringify(sk));
    // QQ 音乐自己的经验本也有了
    const Lq = await by(TQ, "pc_learned").run({ app: "QQMusic" });
    assert.ok(Lq.ok && Lq.cat === "music" && Lq.quirks.dbl && Object.values(Lq.quirks.dbl).some((x) => x.ok >= 1), JSON.stringify(Lq).slice(0, 300));
    pq.idle();
    ok("换一个同类软件（QQ 音乐，窗口位置、大小都不一样）第一次用：单击没反应，按酷狗学到的「这类软件列表要双击」试了一下就好了；在酷狗学的技能照样能用，做成后多记一份 QQ 音乐的位置");
  }

  // ================= 分享：只交出软件的结构；别的电脑拿来就能用 =================
  {
    const sh = X.share("KuGou");
    const names = Object.values(sh.els).map((e) => e.name);
    assert.ok(Object.values(sh.els).some((e) => e.role === "search"), "搜索框这种有角色的东西分享");
    for (const song of ["稻香", "夜曲", "晴天", "七里香", "周杰伦"]) assert.ok(!names.includes(song), "屏幕上的内容（" + song + "）不分享");
    assert.ok(!JSON.stringify(sh).includes('"llm"'), "大模型说过几次不分享（那不是证据）");
    const other = EXP.create({ dir: tmpDir() });
    const n = other.adopt({ ...sh, els: Object.fromEntries(Object.entries(sh.els).map(([k, e]) => [k, { ...e, ev: { ok: 4, fail: 0 }, devices: 3 }])) });
    assert.ok(n >= 1);
    const s2 = other.summary("KuGou"), se = s2.els.find((e) => e.role === "search");
    assert.ok(se && se.p >= 0.7 && se.n >= 1.5 && se.devices === 3, "新电脑拿到分享的经验就能用（打过折）：" + JSON.stringify(se));
    ok("分享：只交出有角色、像界面上固定的字的东西（歌名、歌手这些屏幕内容不交）、不交大模型说过几次；别的电脑拿到合并过的经验马上能用，分量打折、自己的经验永远优先");
  }
  // ================= 接上调度中心：做完事在后台交经验；用到一个软件时拿回别的电脑学到的 =================
  {
    const pushed = [], asked = [];
    const shared = { app: "QQMusic", cat: "music", v: 1, els: { "搜索@3,0": { key: "搜索@3,0", name: "", kind: "input", role: "search", rel: { x: 0.35, y: 0.02, w: 0.25, h: 0.05 }, ev: { ok: 12, fail: 0 }, dbl: { ok: 0, fail: 0 }, devices: 3 } }, scr: {}, edges: {}, quirks: { dbl: {} } };
    const q = FD.create({ appName: "QQMusic" });
    const ps = PC.create({ driver: q.drv, workdir: tmpDir(), rng: () => 0.5, sight: true, debugFind: false, expPushMs: 0, expShare: { push: async (l) => { pushed.push(...l); }, pull: async (apps) => { asked.push(...apps); return [shared]; } } });
    const TS = ps.tools({ look: null });
    await by(TS, "pc_see").run({});
    await new Promise((r2) => setTimeout(r2, 50));
    assert.deepEqual(asked, ["QQMusic"], "用到 QQ 音乐：问调度中心要别的电脑的经验（只问一次）");
    const XS = await ps.experience();
    const se = XS.summary("QQMusic").els.find((e) => e.role === "search");
    assert.ok(se && se.shared && se.devices === 3 && se.p >= 0.7, "拿到了、分量打折：" + JSON.stringify(se));
    await by(TS, "pc_find").run({ what: "搜索框" }); ps.idle();
    await new Promise((r2) => setTimeout(r2, 50));
    assert.ok(pushed.some((x) => x.app === "QQMusic") && !JSON.stringify(pushed).includes("周杰伦"), "做完事在后台交了经验（只有结构）：" + JSON.stringify(pushed).slice(0, 200));
    const off = await by(TS, "pc_learned").run({ share: false }); assert.ok(off.ok && off.share === false);
    pushed.length = 0; await by(TS, "pc_find").run({ what: "搜索框" }); ps.idle(); await new Promise((r2) => setTimeout(r2, 50));
    assert.equal(pushed.length, 0, "关掉共享以后不再交");
    ok("接上调度中心：用到一个软件时问一次别的电脑学到的经验（分量打折）；做完事在后台交（只有结构）；老师说关掉就不再交");
  }
  // ---------------- 经验地图要的数据（pc.expMap），在真窗口上对照 ----------------
  {
    const L2 = await pc.expMap("list");
    assert.ok(L2.apps.some((a) => a.app === "KuGou") && L2.share === false && L2.canShare === false, "列出软件；没接调度中心不能分享：" + JSON.stringify(L2).slice(0, 200));
    const sm = await pc.expMap("summary", { app: "KuGou" });
    assert.ok(sm.els.length && Array.isArray(sm.skills) && Array.isArray(sm.seen) && sm.scr.every((x) => Array.isArray(x.label)), "一个软件：东西、界面、技能、看到过的地标");
    assert.ok(!JSON.stringify(sm.els).includes("周杰伦"), "经验本里没有打过的字");
    assert.ok(Array.isArray(await pc.expMap("audit", { app: "KuGou" })), "自查");
    const key = sm.els[0].key, v2 = await pc.expMap("verdict", { app: "KuGou", key, ok: false });
    assert.ok(v2.ok && (await pc.expMap("summary", { app: "KuGou" })).els.find((e) => e.key === key).ev.no >= 1, "经验地图上点「不对」记下了");
    const n0 = d.st.intents.length, g = await pc.expMap("ghost", { app: "KuGou", ms: 5000 });
    const gi = d.st.intents.slice(n0).find((x) => x.op === "ghost");
    assert.ok(g.ok && gi && gi.items.length === g.shown && gi.items.every((it) => it.x >= 0 && it.x <= 1 && it.y >= 0 && it.y <= 1 && it.w > 0) && /经验对照/.test(gi.title), "在真窗口上画出学到的框（比例坐标）：" + JSON.stringify(g));
    const inputs = d.st.inputLog.length; await pc.expMap("ghost", { app: "KuGou" });
    assert.equal(d.st.inputLog.length, inputs, "对照只看不动手：没有一下鼠标键盘");
    const g2 = await pc.expMap("ghost", { app: "QQMusic" });
    assert.ok(!g2.ok && /前面是「KuGou」/.test(g2.note), "前面不是那个软件就说清楚：" + JSON.stringify(g2));
    await assert.rejects(pc.expMap("rm", {}), /不认识/);
    ok("经验地图的数据：列软件、一个软件学到的（含看到过的地标、技能）、自查、点对错；在真窗口上对照：把学到的框画在真软件上，只看不动手");
  }
  console.log("经验库：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
