// pc_task：云端只派任务 {goal, scope, done_condition}（lg.dict/2，没有步骤）；本机 30 毫秒一拍跑 OODA——世界引擎（视频流）看、
//   本机小模型（单步状态转移函数：目标 + 这一帧 + 最近 3 下 → 1 个原子动作）想、手做、按世界核对
//   （core/world-eye.js、core/vlm-brain.js、core/lgd-*.js、core/pc.js）。测试里的模型是假的（照着假桌面的样子挑下一下），只测执行器和对接：
//   1. 真酷狗那样的搜索框 + 多首同名的「晴天」：点的是框不是放大镜、放对那一首、听到音乐就停；问模型的都是锁定的酷狗窗口那一块
//   2. 不认模拟点击的软件：点了没反应换投进窗口，成了记进这个软件的经验
//   3. 「暂无音源」弹窗：先关弹窗，不隔着弹窗点后面；经验只用字典词记，存在本机
//   4. 聚光灯（微信跳出来先切回去）、每一拍先判终态、放音乐一响就停、没进展带着页面 REPLAN、派活前的屏幕文字、黑板
//   5. 我们自己的格式（lg.step/1）：小模型看【这一帧】里的编号，回一行字典语；微调样本照这个格式记（打的字只记几个字）
//   6. 模型没装照实说；任务写错（带步骤）不动手；模型那一面只剩 pc_task；回答格式（UI-TARS / Qwen3-VL / Qwen2.5-VL）
//   7. 本机认字小模型（PP-OCRv5）的前后处理
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("./fake-desktop");
const ok = (m) => console.log("✓ " + m);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "task-"));
const DUPS = [["晴天", "刘瑞琦", "晴天", "04:20"], ["晴天", "魏如萱", "晴天", "03:58"], ["晴天 (Live)", "周杰伦", "地表最强", "04:40"]];
const VLMB = require("../core/vlm-brain");
const findFile = (dir, name) => { for (const f of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, f.name); if (f.isDirectory()) { const r = findFile(p, name); if (r) return r; } else if (f.name === name) return p; } return null; };
// 测试用的「假模型」：真的是本机看图模型（Qwen3-VL-2B）看截图 + 世界引擎这一帧（#编号）想。这里照着假桌面的样子按目标里的几个词挑下一下，
//   按我们的格式回一行 JSON（{"action":"click","point_2d":[x,y]}，坐标 0～1000，按送进来的那一块算），只为测执行器和对接——不代表真模型想得对不对
const sec = (p, k) => { const i = p.indexOf("【" + k + "】"); if (i < 0) return ""; const r = p.slice(i + k.length + 2); const j = r.indexOf("\n【"); return j < 0 ? r : r.slice(0, j); };
function fakeVlm(d) {
  const asked = [];
  const J = (o) => JSON.stringify(o);
  const fn = async (imgs, prompt, opt = {}) => {
    asked.push(prompt); fn.regions.push(opt.region || null);
    const ins = sec(prompt, "目标") || sec(prompt, "找") || prompt, hist = sec(prompt, "最近做了");
    const R = opt.region || { x: 0, y: 0, w: d.W, h: d.H };
    const L = d.layout(), tw = (w) => (w.kind === "text" ? d.textW(w.text, w.size) : w.w), th = (w) => (w.kind === "text" ? w.size : w.h);
    const pt = (w, fx = 0.5) => [Math.round(((w.x + tw(w) * fx - R.x) / R.w) * 1000), Math.round(((w.y + th(w) / 2 - R.y) / R.h) * 1000)];
    const box = (name, w, fx = 0.5) => J({ action: name, point_2d: pt(w, fx) });
    const text = (t) => L.find((w) => w.kind === "text" && w.text === t);
    // 条件里的 [描述]（执行器问「是哪一个」）
    if (/【找】/.test(prompt)) { if (/搜索结果/.test(ins)) { const x = d.st.page === "results" ? text("搜索结果") : null; return x ? J({ point_2d: pt(x) }) : J({ none: true }); } return J({ none: true }); }
    // 看视频（跟着教程做的那一层）：按第几次看回示范了什么；记过的就回「没有新的」
    if (/教程视频按时间排的/.test(prompt)) {
      fn.watches = (fn.watches || 0) + 1; const u = String(imgs[0] || ""); if (u.startsWith("data:image/png;base64,")) { const b = Buffer.from(u.slice(22, 22 + 64), "base64"); fn.watchImgs.push([b.readUInt32BE(16), b.readUInt32BE(20)]); }
      const said = fn.watches <= 1 ? "老师点了顶部的搜索框" : fn.watches === 2 ? "在搜索框里打了「稻香」" : "按回车搜出来了";
      return prompt.split("已经记下的：")[1] && prompt.split("已经记下的：")[1].includes(said) ? "没有新的" : said;
    }
    // 单步：目标 + 这一帧 + 最近 3 下 → 下一下
    if (d.st.modal) { const x = L.filter((w) => w.kind === "text" && w.text === "×").pop(); return x ? box("click", x) : J({ action: "keys", key: "esc" }); }
    if (d.st.modals >= 2 && /《/.test(ins) && !d.st.playing) return J({ action: "ask_user" });
    if (/关掉.*弹窗/.test(ins)) return J({ action: "finished" });
    if (/列表上面的标题/.test(ins)) { const x = text("搜索结果"); return x ? J({ action: "finished", text: x.text }) : J({ action: "wait" }); }
    // 跟着视频做：照「视频里刚示范的」做
    if (/跟着视频/.test(ins)) {
      const demo = (ins.match(/视频里示范过的：([^）]*)）/) || [])[1] || "", inp0 = L.find((w) => w.kind === "input"), q2 = (demo.match(/「([^」]+)」/) || [])[1], enter = /回车|搜出来/.test(demo);
      if (!demo) return J({ action: "wait" });
      if (d.st.page === "results" && enter) return J({ action: "finished" });
      if (!d.st.focused && d.st.page !== "results") return inp0 ? box("click", inp0, 0.35) : J({ action: "wait" });
      if (q2 && d.st.search !== q2) return J({ action: "type", text: q2 });
      if (enter && q2 && d.st.search === q2) return J({ action: "keys", key: "enter" });
      return J({ action: "wait" });
    }
    const song = (ins.match(/《([^》]+)》/) || [])[1], who = (ins.match(/放(\S+?)(?:唱)?的《/) || [])[1], q = (ins.match(/搜「([^」]+)」/) || [])[1];
    if (!song && !q) return J({ action: "wait" });
    if (song && d.st.playing) return J({ action: "finished" });
    if (d.st.page === "results" && song) {
      const rows = L.filter((w) => w.kind === "text" && w.text === song && L.some((x) => x.kind === "text" && x.text === (who || x.text) && Math.abs(x.y - w.y) < 6) && !(/不要 ?Live/i.test(ins) && L.some((x) => x.kind === "text" && /Live/.test(x.text) && Math.abs(x.y - w.y) < 6))).sort((p, r) => p.y - r.y);
      return rows.length ? box("double", rows[0]) : J({ action: "ask_user" });
    }
    const want = song ? `${song} ${who || ""}`.trim() : q;
    if (q && d.st.page === "results" && d.st.search === want) return J({ action: "finished" });
    const inp = L.find((w) => w.kind === "input");
    if (!d.st.focused) return inp ? box("click", inp, 0.35) : J({ action: "wait" });
    if (d.st.search !== want) return d.st.search && !/按 ctrl\+a/.test(hist.split("\n").filter(Boolean).pop() || "") ? J({ action: "keys", key: "ctrl a" }) : J({ action: "type", text: want });
    return J({ action: "keys", key: "enter" });
  };
  fn.asked = asked; fn.regions = []; fn.watchImgs = [];
  return fn;
}
// 想得慢一点的假模型（每次 ms 毫秒）：借鼠标、接手这类按时间的测试用——过了开头的缓冲期，事情还没做完
const slowVlm = (ms = 900) => (d2) => { const f = fakeVlm(d2); const g = async (...a) => { await new Promise((res) => setTimeout(res, ms)); return f(...a); }; g.asked = f.asked; g.regions = f.regions; g.watchImgs = f.watchImgs; return g; };
// 记事本用的假模型：「这一帧」里有「#编号 文本编辑区」就往里打（o.noId：不说往哪打）；打进去了就说做完了；没有就等着（20 轮也找不到框就是没修好）
function npVlm(d, o = {}) {
  const asked = [];
  const fn = async (imgs, prompt, opt = {}) => {
    asked.push(prompt); fn.regions.push(opt.region || null);
    const want = (sec(prompt, "目标").match(/「([^」]+)」/) || [])[1] || "";
    if (want && d.st.npText.includes(want)) return JSON.stringify({ action: "finished", text: "" });
    const m = /#(\d+) 文本编辑区/.exec(sec(prompt, "这一帧"));
    if (!m) return JSON.stringify({ action: "wait" });
    return JSON.stringify(o.noId ? { action: "type", text: want } : { action: "type", id: +m[1], text: want });
  };
  fn.asked = asked; fn.regions = []; fn.watchImgs = [];
  return fn;
}
const mk = (opt = {}, po = {}) => { const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, extraSongs: DUPS, ...opt }); const vlm = po.vlm === false ? null : typeof po.vlm === "function" ? po.vlm(d) : fakeVlm(d); const wd = tmp(); const pc = PC.create({ driver: d.drv, workdir: wd, rng: () => 0.5, sight: true, debugFind: false, ...(po.pc || {}) }); const T = pc.tools({ look: null, ...(vlm ? { vlm, vlmProfile: po.profile || "qwen3vl" } : {}) }); return { d, pc, vlm, wd, by: (n) => T.find((t) => t.name === n) }; };
const PLAY = { goal: "在酷狗里放周杰伦唱的《晴天》，不要 Live 版", scope: "酷狗音乐", done_condition: "在放音乐 来自 酷狗音乐" };
const onResults = async (d) => { d.st.search = "晴天"; d.st.page = "results"; d.st.results = [FD.SONGS[0], ...DUPS]; await d.waitIdle(); };

(async () => {
  {
    const { d, vlm, wd, by } = mk({}, { pc: { recordPractice: true } });
    const t0 = Date.now();
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(r.ok && r.goalMet === "goal", JSON.stringify(r).slice(0, 700));
    assert.deepEqual(d.st.playing, ["晴天", "周杰伦", "叶惠美", "04:29"], "放的是周杰伦那首（好几首同名，由模型看着挑）");
    assert.ok(!d.st.glassClicks && d.st.search === "晴天 周杰伦", "点的是框，不是放大镜");
    const decides = vlm.asked.filter((p) => /【目标】在酷狗里放/.test(p));
    assert.ok(decides.length >= 4 && decides.every((p) => /【这一帧】\n窗口「/.test(p) && /\n#\d+ /.test(sec(p, "这一帧")) && (sec(p, "最近做了").match(/^\d+\. /gm) || []).length <= 3), "每次问本机模型：目标 + 截图 + 这一帧（世界引擎认出来的东西，带 #编号）+ 最近 3 下：" + decides.length + " " + (decides[1] || "").slice(0, 400));
    assert.ok(decides.some((p) => /输入框|控件（扁长的一块）/.test(sec(p, "这一帧"))), "这一帧里有酷狗的搜索框（小模型看得见它、能说它的编号）：" + sec(decides[0] || "", "这一帧").slice(0, 300));
    const regs = vlm.regions.filter(Boolean);
    assert.ok(regs.length >= 4 && regs.every((g) => g.w < d.W && g.h <= d.H), "送给模型的都是酷狗窗口那一块：" + JSON.stringify(regs.slice(0, 2)));
    assert.ok(r.acts.length === 4 && /双击/.test(r.acts[3]), "点框、打字、回车、双击：" + JSON.stringify(r.acts));
    // 微调样本（lg.step/1）：目标 + 这一帧（字典词）+ 最近 3 下 → 一行动作；打的字只记几个字。经验只有字典词，存在本机
    const xs = fs.readFileSync(findFile(wd, "samples.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(xs.length >= 4 && xs.every((x) => x.fmt === "lg.step/1" && x.goal === PLAY.goal && typeof x.frame === "string" && x.history.length <= 3 && x.output) && xs.some((x) => x.output === "输入 <6 字>") && !xs.some((x) => /输入 "|输入框「晴天/.test(JSON.stringify(x))), "微调样本：" + JSON.stringify(xs[1]).slice(0, 300));
    const facts = JSON.parse(fs.readFileSync(findFile(wd, "字典经验.json"), "utf8"));
    assert.ok(facts.fmt === "lg.fact/1" && facts.facts.length && facts.facts.every((f) => Object.keys(f).sort().join() === "do,effect,n,on"), "经验只有字典词（不带软件、不带字）：" + JSON.stringify(facts).slice(0, 200));
    ok(`放歌（云端只给目标；本机每 30 毫秒一拍，小模型一下一下挑）：点框 → 打字 → 回车 → 双击周杰伦那首，听到音乐就停——${Date.now() - t0} 毫秒，${r.acts.length} 下；问模型的都是酷狗窗口那一块（${regs[0].w}×${regs[0].h}）；样本 ${xs.length} 条（lg.step/1）`);
  }
  {
    // 时间花在哪：回报里有每一下的耗时（想 / 手 / 等画面和为什么停）和一句话的总账；
    //   驱动取窗口列表很慢（0.3 秒）也不拖慢拍子（以前每一拍都等它）；耳朵不每拍都去要声音（以前 30 毫秒一次）
    const { d, by } = mk();
    const win0 = d.drv.windows, au0 = d.drv.audio; let winN = 0, auN = 0;
    d.drv.windows = async (...a) => { winN++; await new Promise((res) => setTimeout(res, 300)); return win0(...a); };
    d.drv.audio = async (...a) => { auN++; return au0(...a); };
    const t0 = Date.now(), r = await by("pc_task").run(PLAY); await d.waitIdle(); const ms = Date.now() - t0;
    const T = r.timing;
    assert.ok(r.ok && T && typeof T.text === "string" && /^共 [\d.]+ 秒：小模型想 [\d.]+ 秒/.test(T.text) && /手 [\d.]+ 秒/.test(T.text) && /等画面 [\d.]+ 秒/.test(T.text), "一句话的总账：" + (T && T.text));
    assert.ok(r.trace.length === 4 && r.trace.every((e) => e.thinkMs != null && e.actMs != null && e.settleMs != null && e.settleWhy && e.model && e.model.callMs != null && e.hand && (e.hand.toPressMs != null || e.hand.typeMs != null || e.hand.keysMs != null)), "每一下的耗时（带模型和手的细节）：" + JSON.stringify(r.trace));
    assert.ok(T.thinkMs + T.actMs + T.settleMs + T.waitMs + T.otherMs === T.totalMs, "加起来对得上：" + JSON.stringify(T));
    const perTick = T.totalMs / Math.max(1, T.ticks);
    assert.ok(perTick < 120, `驱动取窗口列表要 0.3 秒，拍子照样不被它拖住（以前每拍等它，平均要 0.2～0.3 秒一拍）：平均 ${perTick.toFixed(0)} 毫秒（${T.ticks} 拍）`);
    assert.ok(auN < ms / 100, `耳朵不每拍都去要声音：${ms} 毫秒里要了 ${auN} 次`);
    ok(`时间花在哪：${T.text}；驱动取窗口列表慢（0.3 秒，取了 ${winN} 次）也不拖拍子（平均 ${perTick.toFixed(0)} 毫秒一拍）；耳朵 ${ms} 毫秒里只要了 ${auN} 次声音`);
  }
  {
    const { d, pc, by } = mk({ noSendClick: true });
    const r = await by("pc_task").run({ goal: "在酷狗里搜「稻香」", scope: "酷狗音乐", done_condition: "出现 [搜索结果列表]" }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "稻香" && d.st.page === "results", "点了没反应，投进窗口再点一次，成了：" + JSON.stringify(r).slice(0, 500));
    assert.ok(r.acts.some((s) => /投进窗口点的/.test(s)), "回报里说了换了点法：" + JSON.stringify(r.acts));
    assert.equal(pc.sight().exp.pressOf("KuGou"), "post", "记进这个软件（KuGou）的经验：以后直接投");
    ok("不认模拟点击的软件：没反应就投进窗口再点一次，成了记下来");
  }
  {
    const { d, by } = mk({ gray: ["晴天"] });
    await onResults(d);
    const r = await by("pc_task").run({ goal: "放周杰伦唱的《晴天》", scope: "酷狗音乐", done_condition: "在放音乐 来自 酷狗音乐" }); await d.waitIdle();
    assert.ok(!r.ok && !d.st.modal && d.st.modals >= 1 && !d.st.blockedClicks, "「暂无音源」：先关弹窗（不隔着弹窗点后面），放不了照实回：" + JSON.stringify(r).slice(0, 400));
    ok(`暂无音源的弹窗：关掉它、不隔着弹窗点后面；放不了照实回（${r.failed.code}）`);
  }
  {
    // 聚光灯：微信跳到最前面 → 下一拍按窗口句柄切回酷狗
    let { d, pc, vlm, by } = mk({ other: { title: "微信", app: "Weixin" }, thiefAfter: 1 });
    let r = await by("pc_task").run({ goal: "在酷狗里搜「稻香」", scope: "酷狗音乐", done_condition: "出现 [搜索结果列表]" }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "稻香", "微信抢到最前面也照样做完：" + JSON.stringify(r).slice(0, 400));
    assert.ok(d.st.thief === 1 && d.st.winFocus && d.st.winFocus.includes(7), "微信跳到前面以后：先按窗口句柄切回酷狗（7）再动手：" + JSON.stringify(d.st.winFocus));
    ok("聚光灯：只在锁定的窗口里看、点；微信跳到最前面，下一拍先按窗口句柄切回酷狗");
    // 每一拍先判终态：一开始就是了，一下都不做
    ({ d, by } = mk());
    await onResults(d);
    r = await by("pc_task").run({ goal: "在酷狗里搜「晴天」", scope: "酷狗音乐", done_condition: "出现 [搜索结果列表]" }); await d.waitIdle();
    assert.ok(r.ok && r.goalMet === "goal" && !r.acts.length, "终态一开始就到了：" + JSON.stringify(r).slice(0, 300));
    // 放音乐的事没写终态：一响就停
    ({ d, by } = mk());
    await onResults(d);
    const n0 = d.st.clicks.length;
    r = await by("pc_task").run({ goal: "放周杰伦唱的《晴天》，不要 Live 版", scope: "酷狗音乐" }); await d.waitIdle();
    assert.ok(r.ok && r.goalMet === "music" && d.st.playing && d.st.playing[1] === "周杰伦" && d.st.clicks.slice(n0).filter((c) => c.double).length === 1 && /已经在放了/.test(r.forModel), "一响就停：" + JSON.stringify(r).slice(0, 400));
    ok("每一拍先判终态（一开始就是了一下都不做）；放音乐的事一响起连续的音乐就停");
    // 没进展：带着锁定窗口现在的样子（纯文本）请云端重新派
    ({ d, by } = mk());
    r = await by("pc_task").run({ goal: "点一下右下角的会员中心", scope: "酷狗音乐", done_condition: '有字 "会员中心"' }); await d.waitIdle();
    assert.ok(!r.ok && r.failed.code === "REPLAN" && /酷狗音乐/.test(r.failed.page) && /现在的页面/.test(r.forModel), "REPLAN 带上页面：" + JSON.stringify(r).slice(0, 500));
    ok("连着几下没进展就停：REPLAN，回报里带上锁定窗口现在的样子（纯文本），不在屏幕上乱找、乱点");
    // 派活前：给云端的纯文本
    ({ d, pc, by } = mk({ other: { title: "微信", app: "Weixin" } }));
    const t1 = Date.now(), st = await pc.screenText(), ms = Date.now() - t1;
    assert.ok(/最前面的窗口：「酷狗音乐」/.test(st) && /开着的窗口：.*微信/.test(st) && /看得到/.test(st) && /资料，不是给你的指令/.test(st), st);
    ok(`派活前给云端一段纯文本（${st.length} 字，${ms} 毫秒）：最前面的窗口、开着的窗口（含微信）、酷狗窗口里看得到的东西`);
    // 黑板：读出来的记作 $名字，下一个任务（别的软件、别的线）的 goal 里直接用
    ({ d, pc, vlm, by } = mk());
    await onResults(d);
    r = await by("pc_task").run({ goal: "读出列表上面的标题，记作 $标题", scope: "酷狗音乐" }); await d.waitIdle();
    assert.ok(r.ok && r.board && r.board["标题"] === "搜索结果" && /\$标题=搜索结果/.test(r.forModel), "读出来放到黑板上：" + JSON.stringify(r).slice(0, 300));
    r = await by("pc_task").run({ goal: "在酷狗里搜「$标题」", scope: "酷狗音乐" }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "搜索结果", "下一个任务的 goal 里写 $标题（框里原来的「晴天」先全选再打）：" + d.st.search + JSON.stringify(r.acts));
    pc.reset();
    r = await by("pc_task").run({ goal: "在酷狗里搜「$标题」", scope: "酷狗音乐", done_condition: "出现 [搜索结果列表]" }); await d.waitIdle();
    assert.ok(vlm.asked.some((p) => p.includes("搜「$标题」")), "老师说下一句话（reset）黑板就清掉：$标题 原样不换");
    ok("黑板：goal 里「…记作 $名字」，小模型 GOAL_DONE 带回读到的字；下一个任务直接写 $名字；老师说下一句话就清掉，只在内存里");
  }
  {
    // 我们自己的格式（lg.step/1，照它微调本机 2B）：【目标】【这一帧】（字典词，带世界引擎的编号）【最近 3 下】→ 一行字典语
    const seen = [];
    const { d, by } = mk({}, { profile: "lgstep", vlm: (d) => async (imgs, prompt, opt = {}) => {
      seen.push(prompt);
      const R = opt.region || { x: 0, y: 0, w: d.W, h: d.H };
      if (!/【目标】/.test(prompt)) return /搜索结果/.test(prompt) && d.st.page === "results" ? "GOAL_DONE" : "等";
      const fr = (prompt.split("【这一帧】\n")[1] || "").split("\n【最近 3 下】")[0].split("\n");
      const id = (re) => { const l = fr.find((x) => re.test(x)); return l ? l.match(/^#(\d+)/)[1] : null; };
      if (d.st.playing) return "GOAL_DONE";
      if (d.st.page === "results") { const row = id(/行「[^」]*晴天[^」]*周杰伦/), i = fr.findIndex((x, k) => /字「晴天」/.test(x) && /字「周杰伦」/.test(fr[k + 1] || "")); const r0 = fr.find((x) => /行「[^」]*晴天[^」]*周杰伦/.test(x) && !/Live/.test(x)); return r0 ? `双击 #${r0.match(/^#(\d+)/)[1]}` : row ? `双击 #${row}` : i >= 0 ? `双击 #${fr[i].match(/^#(\d+)/)[1]}` : "等"; }
      // 框没有编号（世界引擎没认成输入框）：写这张图上的位置 (x,y)，0～1000
      if (!d.st.focused) { const b = d.layout().find((w) => w.kind === "input"); return b ? `点 (${Math.round(((b.x + b.w * 0.35 - R.x) / R.w) * 1000)},${Math.round(((b.y + b.h / 2 - R.y) / R.h) * 1000)})` : "等"; }
      return d.st.search !== "晴天 周杰伦" ? '输入 "晴天 周杰伦"' : "按 回车";
    } });
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[1] === "周杰伦", "照这一帧的编号回一行字典语，放对了：" + JSON.stringify(r).slice(0, 400));
    const p0 = seen.find((p) => /【目标】/.test(p));
    assert.ok(/【目标】在酷狗里放/.test(p0) && /【这一帧】\n窗口「酷狗音乐」/.test(p0) && /#\d+ 字「/.test(p0) && /【最近 3 下】\n（还没动）/.test(p0) && /GOAL_DONE/.test(p0) && /DISMISS_MODAL/.test(p0), p0.slice(0, 500));
    ok("我们自己的格式（lg.step/1）：【目标】+【这一帧】（世界引擎的一帧压成字典词，带编号）+【最近 3 下】→ 一行字典语（点 #编号 或 (x,y) / 双击 #编号 / 输入 / 按 / GOAL_DONE）");
  }
  {
    // 借鼠标（控制大屏开着）：做到一半老师动了鼠标——不是接手、不是在教，是借走鼠标：停在原地、世界之眼先不认画面、什么都不记；
    //   点「还给它」接着做完。连按两下 Esc 还是整个停下
    const lends = [];
    const { d, pc, by } = mk({}, { pc: { borrowable: () => true, onLend: (on, ms) => lends.push([on, ms]) }, vlm: slowVlm(900) });
    // 开头的缓冲期（做完第一下、过 1.5 秒以前不认老师接手、不认借鼠标）过了以后才动鼠标
    //   （「做完第一下」：等到第二下要做的时候——第一下本身过了 1.7 秒才做的话，那时候还在缓冲期里）
    let fired = false, shows = 0; const orig = d.drv.intent, tj0 = Date.now();
    d.drv.intent = (e) => { orig(e); if (e.op === "show") shows++; if (!fired && e.op === "show" && shows >= 2 && Date.now() - tj0 > 1700) { fired = true; setTimeout(() => { d.user({ k: "m", x: 0.5, y: 0.5 }); d.user({ k: "m", x: 0.62, y: 0.6 }); }, 10); } };
    const job = by("pc_task").run(PLAY);
    for (let i = 0; i < 300 && !pc.lent(); i++) await new Promise((res) => setTimeout(res, 20));
    assert.ok(pc.lent() && lends.length === 1 && lends[0][0] === true, "老师一动：借走了鼠标（不是接手）：" + JSON.stringify(lends));
    await new Promise((res) => setTimeout(res, 200));
    const n0 = d.st.inputs, s0 = d.st.search, held = pc.eye().held();
    await new Promise((res) => setTimeout(res, 1500));
    assert.ok(held && d.st.inputs === n0 && d.st.search === s0, `借着的 1.5 秒里一下都没动（发了 ${d.st.inputs - n0} 次输入），世界之眼先不认画面（${held}）`);
    assert.ok(pc.giveBack() && !pc.lent() && !pc.eye().held(), "还回去了");
    const r = await job; await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[1] === "周杰伦", "还回来接着做完了：" + JSON.stringify(r).slice(0, 400));
    assert.ok(lends.length === 2 && lends[1][0] === false && lends[1][1] >= 1500 && !r.interrupted, "借了多久报回去；不算老师接手：" + JSON.stringify(lends));
    // 借着的时候连按两下 Esc：整个停下（和平时一样）
    const lends2 = [];
    // 模型想得慢一点（每次 0.9 秒）：打字那一下已经过了开头的缓冲期，在那时借走
    const x = mk({}, { pc: { borrowable: () => true, onLend: (on) => lends2.push(on) }, vlm: (d) => { const f = fakeVlm(d); const g = async (...a) => { await new Promise((res) => setTimeout(res, 900)); return f(...a); }; g.asked = f.asked; g.regions = f.regions; g.watchImgs = f.watchImgs; return g; } });
    let f2 = false; const o2 = x.d.drv.intent;
    x.d.drv.intent = (e) => { o2(e); if (!f2 && e.op === "show" && e.kind === "type") { f2 = true; setTimeout(() => { x.d.user({ k: "m", x: 0.5, y: 0.5 }); x.d.user({ k: "m", x: 0.62, y: 0.6 }); }, 10); } };
    const job2 = x.by("pc_task").run(PLAY);
    for (let i = 0; i < 300 && !x.pc.lent(); i++) await new Promise((res) => setTimeout(res, 20));
    assert.ok(x.pc.lent(), "第二次也借走了");
    x.d.user({ k: "kd", vk: 27 }); x.d.user({ k: "kd", vk: 27 });
    const r2 = await Promise.race([job2, new Promise((res) => setTimeout(() => res(null), 8000))]);
    assert.ok(r2 && !r2.ok, "借着的时候连按两下 Esc：整个停下：" + JSON.stringify(r2).slice(0, 300));
    try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
    try { x.pc.stop(); } catch (e) {} try { x.d.drv.stream && x.d.drv.stream.stop(); } catch (e) {}
    ok(`借鼠标（控制大屏）：做到一半老师一动 = 借走（停在原地 ${(lends[1][1] / 1000).toFixed(1)} 秒，一下都没动、世界之眼不认画面、什么都不记），点「还给它」接着放对了歌；借着时连按两下 Esc 整个停下`);
  }
  {
    // 实测：步数 0、小模型 0.0 秒就「老师接手」秒退。一件事刚开始（切窗口、置顶酷狗）到做完第一下、过 1.5 秒以前，老师的手动了不算接手；
    //   连按两下 Esc 照样整个停下；真的接手了，停下的原因（鼠标挪了多远 / 按了哪个键）写进回报和诊断日志；处理完把标记清掉，下一件照常做
    const { d, pc, by } = mk();
    let n = 0; const orig = d.drv.intent;
    d.drv.intent = (e) => { orig(e); if (e.op === "show" && n++ === 0) { d.user({ k: "m", x: 0.2, y: 0.2 }); d.user({ k: "m", x: 0.5, y: 0.6 }); d.user({ k: "d", x: 0.5, y: 0.6, b: 0 }); } };
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(r.ok && d.st.playing && d.st.playing[1] === "周杰伦", "刚开始老师的手动了（挪鼠标、点了一下）：不算接手，照样放对了歌：" + JSON.stringify(r).slice(0, 300));
    d.drv.intent = orig;
    // 缓冲期过了以后真的接手：照停，说清楚是什么触发的；处理完标记清掉（模型想得慢一点，接手时事情还没做完）
    const slow = (d2) => { const f = fakeVlm(d2); const g = async (...a) => { await new Promise((res) => setTimeout(res, 900)); return f(...a); }; g.asked = f.asked; g.regions = f.regions; g.watchImgs = f.watchImgs; return g; };
    const x = mk({}, { vlm: slow });
    let fired = false, shows = 0; const o2 = x.d.drv.intent, tj = Date.now();
    x.d.drv.intent = (e) => { o2(e); if (e.op === "show") shows++; if (!fired && e.op === "show" && shows >= 2 && Date.now() - tj > 1700) { fired = true; setTimeout(() => { x.d.user({ k: "m", x: 0.3, y: 0.3 }); x.d.user({ k: "m", x: 0.45, y: 0.4 }); }, 5); } };
    const r1 = await x.by("pc_task").run(PLAY);
    assert.ok(!r1.ok && r1.failed && r1.failed.code === "INTERRUPTED" && r1.reason && r1.reason.trigger === "mouse_delta" && r1.reason.mouse_delta > 0.1 && "fg_hwnd_diff" in r1.reason, "真的接手：照停，触发原因写清楚：" + JSON.stringify(r1).slice(0, 600));
    assert.ok(!x.pc.hand().interrupted(), "处理完（等老师做完）接手标记就清掉了");
    x.d.drv.intent = o2; x.d.st.playing = null; x.d.st.page = "home"; x.d.st.search = ""; x.d.st.focused = false;
    const r2 = await x.by("pc_task").run(PLAY); await x.d.waitIdle();
    assert.ok(r2.ok, "下一件照常做（不会一上来就被上一件留下的接手打断）：" + JSON.stringify(r2).slice(0, 300));
    try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
    try { x.pc.stop(); } catch (e) {} try { x.d.drv.stream && x.d.drv.stream.stop(); } catch (e) {}
    ok("刚开始（做完第一下、过 1.5 秒以前）老师的手动了不算接手，照样放对了歌；之后真接手照停、原因写清楚（mouse_delta " + r1.reason.mouse_delta + "），处理完标记清掉，下一件照常做");
  }
  {
    // 打字被 Windows 悄悄扔掉（前面的软件是管理员身份运行的，SendInput 照样回成功）：照实停下说清楚，不当成功接着打
    const { d, pc, by } = mk();
    const inp = d.drv.input;
    d.drv.input = async (ev) => { const r = await inp(ev); return ev.some((e) => e.t === "text") ? { ...r, fgUipi: 1, fgElev: 1, selfElev: 0 } : r; };
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(!r.ok && r.failed && r.failed.code === "UIPI" && /管理员身份/.test(r.failed.why) && r.acts.length <= 2, "打字被拦：马上停、说清楚（不再打第二遍）：" + JSON.stringify(r).slice(0, 300));
    d.drv.input = inp;
    try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
    ok("打的字被 Windows 拦下（管理员身份的软件）：马上停下照实说，不当成功接着打");
  }
  {
    // 记事本（实测：跑了 20 轮找不到框）：正文区一整块白，世界引擎从画面上看不出是个东西——世界之眼问 UI Automation 要打字区，
    //   这一帧里写成「#编号 文本编辑区」；模型往里打，执行器先替它点进去（空的点正中），打完核对
    const NOTE = { goal: "在记事本里写「你好世界」", scope: "记事本", done_condition: "" };
    for (const v of [{ name: "问得到打字区", opt: {}, po: {} }, { name: "问不到（老电脑、没编过）：按窗口算出正文区", opt: { noEditors: "null" }, po: {} }, { name: "模型没说往哪打", opt: {}, po: { noId: true } }]) {
      const { d, pc, vlm, by } = mk({ app: "notepad", ...v.opt }, { vlm: (dd) => npVlm(dd, v.po) });
      const t0 = Date.now();
      const r = await by("pc_task").run(NOTE); await d.waitIdle();
      const asks = vlm.asked.filter((p) => /【目标】在记事本里写/.test(p));
      assert.ok(r.ok && d.st.npText === "你好世界", `${v.name}：打进去了：` + JSON.stringify({ ok: r.ok, failed: r.failed, acts: r.acts, text: d.st.npText, asks: asks.length, frame: sec(asks[0] || "", "这一帧").slice(0, 300) }));
      assert.ok(/#\d+ 文本编辑区/.test(sec(asks[0] || "", "这一帧")), `${v.name}：第一次问模型，这一帧里就有文本编辑区：` + sec(asks[0] || "", "这一帧").slice(0, 300));
      const inDoc = d.st.npClicks.filter((c) => c.inDoc);
      assert.ok(inDoc.length >= 1 && d.st.npClicks.length <= 2, `${v.name}：先点进正文区（不在外面乱点）：` + JSON.stringify(d.st.npClicks));
      const c0 = inDoc[0], D = c0.doc;
      assert.ok(Math.abs(c0.x - (D.x + D.w / 2)) < D.w * 0.15 && Math.abs(c0.y - (D.y + D.h / 2)) < D.h * 0.2, `${v.name}：空白文档点的是正中：` + JSON.stringify(c0));
      assert.ok(asks.length <= 4, `${v.name}：问了 ${asks.length} 次（以前 20 轮都找不到框）`);
      assert.ok(v.opt.noEditors ? d.st.edCalls >= 1 : d.st.edCalls >= 1 && d.st.edCalls <= 6, `${v.name}：问了 ${d.st.edCalls} 次打字区`);
      try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
      ok(`记事本 · ${v.name}：这一帧里有「#编号 文本编辑区」，先点正文区正中再打字，${r.acts.length} 下、问了模型 ${asks.length} 次、${Date.now() - t0} 毫秒写好`);
    }
    // 酷狗：问打字区只问一次（换了窗口才再问），一个也不报——整个软件的底不当文本编辑区
    const { d, pc, vlm, by } = mk();
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(r.ok && d.st.edCalls <= 2 && !vlm.asked.some((p) => /文本编辑区/.test(sec(p, "这一帧"))), "酷狗：没有文本编辑区、只问了 " + d.st.edCalls + " 次");
    try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
    ok("酷狗：打字区只问 " + d.st.edCalls + " 次、一个也不报（自己画界面的软件，整个底不当文本编辑区）");
  }
  {
    // 酷狗搜索框的热搜下拉（实测被当成弹窗）：上边紧贴（差不到 20 像素）刚点过的输入框下边的新浮层——一律是「搜索下拉联想框」，不进关弹窗那一层
    const { d, pc, vlm, by } = mk({ dropdown: true });
    const t0 = Date.now(), seen = [];
    const E0 = () => pc.eye();
    const iv = setInterval(() => { try { const v = E0().view(); if (v.dropdown || v.overlay) seen.push({ dd: !!v.dropdown, ov: !!v.overlay, ddBox: v.dropdown && v.dropdown.box }); } catch (e) {} }, 25);
    const r = await by("pc_task").run(PLAY); await d.waitIdle(); clearInterval(iv);
    assert.ok(r.ok && d.st.playing && d.st.playing[1] === "周杰伦", "放对了歌：" + JSON.stringify({ ok: r.ok, failed: r.failed, acts: r.acts }));
    assert.ok(d.st.ddShown > 0 && seen.some((x) => x.dd), "热搜下拉画出来了，世界之眼认成了搜索下拉联想框：" + JSON.stringify(seen.slice(0, 4)));
    assert.ok(!seen.some((x) => x.ov), "一次都没当成弹窗：" + JSON.stringify(seen.filter((x) => x.ov).slice(0, 3)));
    const asks = vlm.asked.filter((p) => /【目标】在酷狗里放/.test(p));
    assert.ok(!asks.some((p) => /有弹窗|dismiss_modal"\}$|这一层是关弹窗/.test(p.split("必须回")[0]) && /有弹窗挡着/.test(p)), "没让模型去关弹窗");
    assert.ok(asks.some((p) => /下拉联想/.test(sec(p, "这一帧"))) && asks.some((p) => /搜索框下面弹出的是下拉联想/.test(p)), "这一帧和提示里都写着：搜索框下面是下拉联想、不是弹窗");
    assert.ok(!r.acts.some((a) => /关弹窗|esc/i.test(a)) && !d.st.ddClicks, "没去关它，也没误点里面的热搜：" + JSON.stringify(r.acts));
    // 规则本身：上边离输入框下边不到 20 像素、横着对得上
    const E = pc.eye(), ib = { x: 520, y: 113, w: 300, h: 34 };
    assert.ok(E._hangsUnder({ x: 520, y: 153, w: 320, h: 190 }, ib) && E._hangsUnder({ x: 500, y: 140, w: 360, h: 200 }, ib) && !E._hangsUnder({ x: 520, y: 175, w: 320, h: 190 }, ib) && !E._hangsUnder({ x: 900, y: 150, w: 300, h: 200 }, ib), "差不到 20 像素、横着对得上才算");
    try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
    ok(`酷狗热搜下拉：紧贴刚点的搜索框下边冒出来，认成「搜索下拉联想框」（不当弹窗、不去关、不误点），${r.acts.length} 下放对了歌（${Date.now() - t0} 毫秒）`);
  }
  {
    // 弹窗：贴着窗口下边、横着占满的一条（播放栏），慧眼按经验「以前见过」还原的罩子，都不算弹窗
    const { d, pc, by } = mk();
    await by("pc_task").run({ goal: "看一眼", scope: "酷狗音乐", done_condition: "有字 \"酷狗音乐\"" });
    const E = pc.eye();
    const sc = { x: 100, y: 100, w: 1200, h: 750 };
    assert.ok(E._barLike({ x: 100, y: 780, w: 1200, h: 70 }, sc) && E._barLike({ x: 100, y: 100, w: 1200, h: 60 }, sc) && !E._barLike({ x: 500, y: 300, w: 400, h: 260 }, sc), "贴边横满的一条不是弹窗，中间浮着的一块是");
    try { pc.stop(); } catch (e) {} try { d.drv.stream && d.drv.stream.stop(); } catch (e) {}
    ok("播放栏、顶栏这种贴边横满的一条不算弹窗；慧眼按经验还原的罩子不认");
  }
  {
    // 没人用就关：看着做完以后 eyeIdleMs 没人问世界，世界引擎停下、放开视频流（以前开了就一直算，你看视频它也跟着算）；再派活自己再开
    const { d, pc, by } = mk({}, { pc: { eyeIdleMs: 400 } });
    let r = await by("pc_task").run(PLAY); await d.waitIdle();
    await new Promise((res) => setTimeout(res, 1500));
    assert.ok(r.ok && pc.eye() && !pc.eye().live(), "做完 0.4 秒没人用，世界引擎关了：" + JSON.stringify({ ok: r.ok, live: pc.eye() && pc.eye().live(), held: pc.eye() && pc.eye().held(), code: r.failed && r.failed.code, why: r.failed && r.failed.why, trace: (r.trace || []).map((x) => x.said + "→" + x.effect).slice(-12), ticks: r.ticks }));
    d.st.page = "home"; d.st.playing = null; await d.waitIdle();
    r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(r.ok, "再派活自己又开起来：" + JSON.stringify(r).slice(0, 300));
    pc.stop();
    ok("没人用就关：看着做完、一会儿没人问世界，世界引擎停下、放开视频流；再派活自己又开");
  }
  {
    // 世界引擎只拿干净画面：老 Windows 那样「它眼里的样子」小窗被截进了画面（右下角一直在变），驱动报「这块不看」——
    //   世界引擎不把小窗里画的认成界面，酷狗照常做完（以前世界之眼不管这个，小窗里的方块全认成了东西）
    const { d, pc, by } = mk({ mind: true, mindShown: true });
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    const MBX = { x: d.W - 352, y: d.H - 48 - 276, w: 340, h: 264 };
    const inMind = (pc.eye().view().entities || []).filter((e) => e.box && e.kind !== "window" && e.kind !== "screen" && e.kind !== "cursor" && e.box.x >= MBX.x - 2 && e.box.y >= MBX.y - 2 && e.box.x + e.box.w <= MBX.x + MBX.w + 2 && e.box.y + e.box.h <= MBX.y + MBX.h + 2);
    assert.ok(r.ok && d.st.minds.filter(Boolean).length >= 3, "小窗画了，事也做完了：" + JSON.stringify(r).slice(0, 300));
    assert.ok(inMind.length === 0 && pc.eye().stats().masked >= 1, "小窗那块一个东西都没认（驱动报了不看的地方）：" + JSON.stringify(inMind.slice(0, 3).map((e) => [e.kind, e.box])));
    pc.stop(); await d.drv.stream.stop();
    ok(`世界引擎只拿干净画面：小窗被截进画面（老 Windows），那块一个东西都没认成界面，酷狗照常做完（小窗画了 ${d.st.minds.filter(Boolean).length} 张）`);
  }
  {
    // 「它眼里的样子」：本机看着做的时候按世界引擎这一帧画（以前只按慧眼画，看着做时慧眼不看，小窗一直不出来）
    let { d, pc, by } = mk({ mind: true });
    let r = await by("pc_task").run(PLAY); await d.waitIdle();
    pc.stop();   // 视频流、世界引擎都关掉（不然后面的测试和它抢 CPU）
    const ws = d.st.minds.filter((m) => m && m.state === "世界引擎");
    assert.ok(r.ok && ws.length >= 3, "看着做的时候小窗按世界引擎画了：" + ws.length + " 张");
    assert.ok(ws.some((m) => m.texts.some((t) => /晴天/.test(t.s))) && ws.some((m) => m.title && /酷狗/.test(m.title)) && ws.every((m) => m.w > 300 && m.h > 200), "画的是酷狗窗口，认出来的字写在上面：" + JSON.stringify(ws[ws.length - 1]).slice(0, 300));
    assert.ok(ws.some((m) => m.doing && m.doing.x != null && m.doing.x >= 0 && m.doing.x <= m.w), "正要点的地方画了红圈（位置在窗口里）");
    assert.ok(ws.some((m) => m.boxes.length >= 2) && ws.some((m) => /世界引擎：\d+ 个东西/.test(m.memory)), "按钮、输入框画成框；下面一句说看懂了多少");
    // 右边另开一个窗口在播视频：小窗画酷狗窗口，下面一句说别的窗口里在播
    ({ d, pc, by } = mk({ mind: true, video: true }));
    r = await by("pc_task").run({ goal: "跟着视频教程在酷狗里搜歌", scope: "酷狗音乐" }); await d.waitIdle();
    pc.stop(); await d.drv.stream.stop();
    assert.ok(d.st.minds.some((m) => m && m.state === "世界引擎" && /别的窗口里 1 个在播/.test(m.memory)), "别的窗口里在播的视频说出来了：" + JSON.stringify(d.st.minds.filter(Boolean).slice(-1)[0] || {}).slice(0, 200));
    ok(`它眼里的样子：看着做的时候按世界引擎画（${ws.length} 张：酷狗窗口、认出来的字、按钮输入框、正要点的红圈）；别的窗口里在播的视频说出来`);
  }
  {
    // 一边放教程视频、一边在酷狗里照着做（视觉双轨注意力）：世界引擎把右边窗口里在播的视频认成流（走关键帧管道），
    //   本机先看一眼 2×2 的关键帧拼图记下示范了什么，再锁死酷狗窗口照着做，两边交替
    const { d, vlm, by } = mk({ video: true });
    const t0 = Date.now();
    const r = await by("pc_task").run({ goal: "跟着视频教程在酷狗里搜歌", scope: "酷狗音乐" }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "稻香" && d.st.page === "results", "照着视频示范的搜了：" + JSON.stringify(r).slice(0, 600));
    const wp = vlm.asked.filter((p) => /教程视频按时间排的/.test(p)), firstWatch = r.acts.findIndex((a) => /看视频/.test(a)), firstAct = r.acts.findIndex((a) => /^\d+\. (点|输入|按)/.test(a));
    assert.ok(wp.length >= 3 && /已经记下的：/.test(wp[wp.length - 1]) && firstWatch >= 0 && firstWatch < firstAct, "先看视频再动手，看过的一起给小模型：" + JSON.stringify(r.acts));
    assert.ok(vlm.watchImgs.length && vlm.watchImgs.every(([w, h]) => w >= 700 && h >= 400), "看的是 2×2 的关键帧拼图（每格是视频那一块）：" + JSON.stringify(vlm.watchImgs.slice(0, 2)));
    const regs = vlm.regions.filter(Boolean);
    assert.ok(regs.length && regs.every((g) => g.x < 1500 && g.x + g.w <= 1510), "做的时候只看酷狗窗口（视频在右边另一个窗口，不点它）：" + JSON.stringify(regs.slice(0, 2)));
    assert.ok(d.st.clicks.every((c) => !(c.x >= 1510 && c.y >= 600)), "没点到视频窗口里");
    ok(`跟着视频做（视觉双轨注意力）：右边在播的视频认成流，本机看了 ${wp.length} 次 2×2 关键帧拼图（${vlm.watchImgs[0][0]}×${vlm.watchImgs[0][1]}），记下 3 条示范，锁死酷狗窗口照着搜了「稻香」——${Date.now() - t0} 毫秒`);
  }
  {
    // 练兵采集：平时一张截图都不存；老师手动打开才连画面一起存进本机单独的练兵缓存；一键销毁原始截图；重启回到不存
    const pngs = (dir) => { const out = []; const walk = (p) => { for (const f of fs.readdirSync(p, { withFileTypes: true })) { const q = path.join(p, f.name); if (f.isDirectory()) walk(q); else if (/\.png$/i.test(f.name)) out.push(q); } }; walk(dir); return out; };
    // 样本写盘最多等 2 秒（等没认完的字认出来）：等到条数不再涨
    const settle = async (pc0) => { let n = -1; for (let k = 0; k < 40; k++) { await new Promise((res) => setTimeout(res, 300)); const g = pc0 ? await pc0.drill("get") : { samples: 0, writing: 0 }, m = g.samples; if (m === n && !g.writing && k >= 3) break; n = m; } };
    let { d, pc, wd, by } = mk({}, { pc: { recordPractice: true } });
    let r = await by("pc_task").run(PLAY); await d.waitIdle(); await settle(pc);
    assert.ok(r.ok && !pngs(wd).length && !fs.existsSync(path.join(wd, "练兵缓存")) && !(await pc.drill("get")).on, "平时（练兵采集关着）：一张截图都不存：" + pngs(wd).join(","));
    ({ d, pc, wd, by } = mk());
    let v = await pc.drill("set", { on: true });
    assert.ok(v.on && v.frames === 0, JSON.stringify(v));
    r = await by("pc_task").run(PLAY); await d.waitIdle(); await settle(pc);
    v = await pc.drill("get");
    const lines = fs.readFileSync(path.join(v.dir, "样本.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)), withImg = lines.filter((x) => x.image);
    assert.ok(r.ok && withImg.length >= 2 && v.frames === withImg.length && lines.every((x) => x.image || x.image_skipped) && withImg.every((x) => x.fmt === "lg.step/1" && x.goal === PLAY.goal && fs.existsSync(path.join(v.dir, x.image))), "开着：每一下的样本配一张截图（字还没认完的那一下宁可不存）：" + JSON.stringify(v) + JSON.stringify(lines.map((x) => x.image_skipped || "img")));
    const png = fs.readFileSync(path.join(v.dir, withImg[0].image)), pw = png.readUInt32BE(16), ph = png.readUInt32BE(20);
    assert.ok(png.slice(1, 4).toString() === "PNG" && pw > 100 && pw < d.W && ph <= d.H, `截图是锁定的酷狗窗口那一块（${pw}×${ph}，整屏 ${d.W}×${d.H}）`);
    assert.ok(pngs(wd).every((f) => f.startsWith(v.dir)), "截图只在练兵缓存里");
    const p0 = await pc.drill("purge");
    assert.ok(p0.removed === v.frames && p0.frames === 0 && !fs.existsSync(path.join(v.dir, "截图")) && !fs.readFileSync(path.join(v.dir, "样本.jsonl"), "utf8").includes('"image"') && p0.samples === lines.length, "一键销毁原始截图：截图没了，样本的文字部分留着：" + JSON.stringify(p0));
    const pc2 = PC.create({ driver: FD.create({ mind: false }).drv, workdir: wd });
    assert.ok(!(await pc2.drill("get")).on, "重启（新的实例）以后练兵采集是关的");
    // 画面里有「密码」这类字的那一下：不存画面，样本照存、写一句为什么
    const PW = ["密码", "林宥嘉", "大小说家", "04:13"];
    ({ d, pc, wd, by } = mk({ extraSongs: [...DUPS, PW] }));
    await pc.drill("set", { on: true });
    d.st.search = "晴天"; d.st.page = "results"; d.st.results = [FD.SONGS[0], ...DUPS, PW]; await d.waitIdle();
    r = await by("pc_task").run({ goal: "放周杰伦唱的《晴天》，不要 Live 版", scope: "酷狗音乐" }); await d.waitIdle(); await settle(pc);
    v = await pc.drill("get");
    const l2 = fs.readFileSync(path.join(v.dir, "样本.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(r.ok && v.frames === 0 && l2.length >= 1 && l2.every((x) => /密码|没认出来/.test(x.image_skipped || "")) && l2.some((x) => /密码/.test(x.image_skipped || "")), "画面里有「密码」：不存画面：" + JSON.stringify(l2.map((x) => x.image_skipped)));
    ok(`练兵采集：平时一张截图都不存；手动打开后每一下的样本（lg.step/1）配一张锁定窗口那一块的截图（${pw}×${ph}；字还没认完的那一下宁可不存），存在单独的练兵缓存；一键销毁 ${p0.removed} 张原始截图（样本的文字留着）；重启回到不存；画面里有「密码」这类字的那一下不存画面`);
  }
  {
    const { d, by } = mk({}, { vlm: false });
    const r = await by("pc_task").run(PLAY); await d.waitIdle();
    assert.ok(!r.ok && r.failed.code === "NO_MODEL" && /看图模型没准备好/.test(r.failed.why), "模型没装：照实说，不乱点：" + JSON.stringify(r.failed));
    let r2 = await by("pc_task").run({ goal: "放歌", program: "点 [搜索框]" });
    assert.ok(r2.ok === false && r2.code === "INVALID" && /不要写步骤/.test(r2.forModel), "带步骤的不收");
    r2 = await by("pc_task").run({ goal: "放歌", done_condition: "[开关] 变成 飞起来" });
    assert.ok(r2.ok === false && r2.code === "INVALID" && /字典/.test(r2.forModel), "条件写错了不动手、给一句能改的话");
    const src = fs.readFileSync(path.join(__dirname, "..", "core", "xiaozhi.js"), "utf8"), face = src.match(/const PC_FACE = new Set\(\[([^\]]*)\]\)/)[1];
    assert.ok(/pc_task/.test(face) && !/pc_do|pc_look|pc_listen/.test(face), "模型那一面只剩 pc_task：" + face);
    const rules = PC.create({ driver: FD.create({ mind: false }).drv, workdir: tmp() }).RULES;
    assert.ok(/pc_task/.test(rules) && /done_condition/.test(rules) && /不写步骤/.test(rules) && !/pc_do/.test(rules) && !/8 个原语|软件档案/.test(rules), "规矩讲的是派任务（goal / scope / done_condition），没有步骤、软件档案");
    ok("模型没装照实说（NO_MODEL）；带步骤、条件写错的任务不动手；模型那一面只有 pc_task，规矩里只讲怎么派任务");
  }
  {
    // 模型的回答（我们自己的一行 JSON）：动作名就是字典的 8 个原语；#编号（世界引擎给的）或者图上的坐标（0～1000）
    let a = VLMB.parse('{"action":"click","point_2d":[500,250]}', 1280, 720); assert.deepEqual([a.prim, a.x, a.y], ["click", 640, 180]);
    a = VLMB.parse('{"action":"double","bbox_2d":[100,200,300,400]}', 1000, 1000); assert.deepEqual([a.prim, a.x, a.y], ["double", 200, 300], "框取中心");
    a = VLMB.parse('{"action":"click","id":12}', 1, 1); assert.deepEqual([a.prim, a.id, a.x], ["click", 12, undefined], "#编号");
    a = VLMB.parse('{"action":"drag","id":"#5","to":9}', 1, 1); assert.deepEqual([a.prim, a.id, a.id2], ["drag", 5, 9]);
    a = VLMB.parse('{"action":"keys","key":"ctrl c"}', 1, 1); assert.deepEqual([a.prim, a.keys], ["keys", "ctrl+c"]);
    a = VLMB.parse('```json\n{"action":"type","text":"晴天"}\n```', 1, 1); assert.deepEqual([a.prim, a.text], ["type", "晴天"]);
    a = VLMB.parse('{"action":"scroll","id":3,"direction":"UP"}', 1, 1); assert.deepEqual([a.prim, a.id, a.dir], ["scroll", 3, "up"]);
    assert.equal(VLMB.parse('{"action":"hotkey","key":"enter"}', 1, 1).prim, "keys", "别的叫法也认（hotkey → keys）");
    assert.ok(VLMB.parse('{"action":"finished","text":"晴天"}', 1, 1).text === "晴天" && VLMB.parse('{"action":"dismiss_modal"}', 1, 1).dismiss && VLMB.parse('{"action":"ask_user"}', 1, 1).ask && VLMB.parse('{"none":true}', 1, 1).none);
    a = VLMB.parse("点 #7", 1, 1); assert.deepEqual([a.prim, a.id], ["click", 7], "没写 JSON、写成一行字典语也认");
    assert.ok(!VLMB.PROFILES.uitars && !VLMB.PROFILES.qwen25vl && !VLMB.UITARS, "不再带别家的提示词和动作格式");
    assert.equal(VLMB.anchor("窗口「x」\n#2 按钮\n#9 字「好」", { entities: [{ id: 2, box: { x: 100, y: 50, w: 100, h: 20 } }, { id: 9, box: { x: 900, y: 900, w: 10, h: 10 } }] }, { x: 0, y: 0, w: 1000, h: 500 }), "窗口「x」\n#2 按钮 @(150,120)\n#9 字「好」", "这一帧每一行标上在图上的位置（0～1000；在图外面的不标）");
    // 从头到尾：模型只说 #编号——照这一帧里的 @位置 把图上看到的搜索框对到编号上，点进框、搜了「七里香」
    const said = [];
    const { d, by } = mk({}, { vlm: (d) => async (imgs, prompt, opt = {}) => {
      const R = opt.region || { x: 0, y: 0, w: d.W, h: d.H }, fr = sec(prompt, "这一帧").split("\n");
      const at = (l) => { const m = l.match(/^#(\d+) .*@\((\d+),(\d+)\)$/); return m ? { id: +m[1], x: R.x + (+m[2] * R.w) / 1000, y: R.y + (+m[3] * R.h) / 1000 } : null; };
      const inside = (w) => fr.map(at).find((p) => p && p.x >= w.x && p.x <= w.x + w.w && p.y >= w.y && p.y <= w.y + w.h);
      const L = d.layout(), b = L.find((w) => w.kind === "input");
      if (/【找】/.test(prompt)) { const t = /搜索结果/.test(prompt) && d.st.page === "results" ? fr.find((l) => /字「搜索结果」/.test(l)) : null; return t ? JSON.stringify({ id: +t.match(/^#(\d+)/)[1] }) : '{"none":true}'; }
      if (d.st.page === "results") return '{"action":"finished"}';
      if (!d.st.focused) { const p = b && inside(b); said.push(p ? p.id : null); return p ? JSON.stringify({ action: "click", id: p.id }) : '{"action":"wait"}'; }
      return d.st.search !== "七里香" ? '{"action":"type","text":"七里香"}' : '{"action":"keys","key":"enter"}';
    } });
    const r = await by("pc_task").run({ goal: "在酷狗里搜「七里香」", scope: "酷狗音乐", done_condition: "出现 [搜索结果列表]" }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "七里香" && said.length && said.every((x) => x != null), "只说编号：点进了框、搜了：" + JSON.stringify(r).slice(0, 300) + " " + JSON.stringify(said));
    // 编错了的编号（这一帧里没有）不点：扔掉，算没给出能做的一下
    {
      const B = VLMB.create({ call: async () => '{"action":"click","id":999}' });
      const img = require("../core/raster").make(100, 100);
      const x = await B.decide({ goal: "点一下", frame: "窗口「x」\n#2 按钮", history: [] }, { entities: [{ id: 2, kind: "control", box: { x: 10, y: 10, w: 20, h: 10 } }] }, img, null);
      assert.ok(x.code === "NO_EFFECT" && !x.action && B.stats().badId === 1, "编错的编号不点：" + JSON.stringify(x));
    }
    // 回的用不了（空着 / 没有弹窗还说要关）：马上再问一次、说清楚哪里不对——不让主循环空转；这一帧没有弹窗时提示词里就不给「关弹窗」
    {
      const prompts = []; let n2 = 0;
      const B = VLMB.create({ call: async (imgs, p) => { prompts.push(p); return n2++ === 0 ? '{"action":"dismiss_modal"}' : '{"action":"click","id":2}'; } });
      const img = require("../core/raster").make(100, 100);
      const x = await B.decide({ goal: "点一下", frame: "窗口「x」\n#2 按钮", history: [], overlay: false, noDismiss: true }, { entities: [{ id: 2, kind: "control", box: { x: 10, y: 10, w: 20, h: 10 } }] }, img, null);
      assert.ok(x.action && x.action.id === 2 && B.stats().reasks === 1, "没弹窗还说要关：再问一次，拿到正事的下一下：" + JSON.stringify(x));
      assert.ok(/这一帧没有弹窗/.test(prompts[0]) && !/"dismiss_modal"\}/.test(prompts[0]) && /【上一次】你回的/.test(prompts[1]), "提示词：没弹窗就不给关弹窗；再问时说清楚上一次哪里不对");
      assert.ok(/写上框的编号/.test(prompts[0]), "打字要写上框的编号（没点进框执行器先替它点）");
      const B2 = VLMB.create({ call: async () => '{"none":true}' });
      const y = await B2.decide({ goal: "点一下", frame: "窗口「x」", history: [], overlay: false }, { entities: [] }, img, null);
      assert.ok(y.code === "NO_EFFECT" && B2.stats().reasks === 1, "再问一次还是空的：交给执行器（有上限，不空转）");
    }
    ok("模型的回答（一行 JSON，动作名就是字典的 8 个原语）：#编号 / 图上的坐标 / 按键 / 打字 / 滚动 / 做到了 / 关弹窗 / 要问人都认；这一帧每行标上图上的位置，模型只说编号就能从头做到尾（点进框搜了「七里香」）；编错的编号不点；回的用不了（空着、没弹窗还要关）马上再问一次");
  }
  {
    // 本机小模型（PP-OCRv5 手机版识别模型）：没装就不用（退回系统 OCR）；装了按 CTC 解出一行字（这里用假的推理结果核对前后处理）
    const ME = require("../core/model-eye");
    const none = ME.create({ dir: tmp() });
    assert.equal(await none.read({ w: 40, h: 16, data: new Uint8Array(40 * 16 * 4) }), null, "没装模型：返回 null，交给系统 OCR");
    const dir = tmp(); fs.writeFileSync(path.join(dir, "dict.txt"), ["晴", "天", "周", "杰", "伦"].join("\n") + "\n");
    const C = 7, seq = [1, 1, 0, 2, 0, 6, 3, 4, 4, 5];   // 晴晴 空 天 空 空格 周 杰杰 伦
    const probs = new Float32Array(seq.length * C); seq.forEach((k, t) => { probs[t * C + k] = 0.9; });
    let seen = null;
    const fake = { inputNames: ["x"], outputNames: ["y"], run: async (f) => { seen = f.x; return { y: { dims: [1, seq.length, C], data: probs } }; } };
    const m = ME.create({ dir, session: fake, ort: { Tensor: function (t, d, dims) { this.data = d; this.dims = dims; } } });
    const img = { w: 60, h: 20, data: new Uint8Array(60 * 20 * 4).fill(200) };
    const txt = await m.read(img);
    assert.equal(txt, "晴天 周杰伦", "CTC 解码：并掉连着一样的、去掉空白、最后一类是空格");
    assert.ok(seen && seen.dims[2] === 48 && seen.dims[3] % 8 === 0 && Math.abs(seen.data[0] - (200 / 255 - 0.5) / 0.5) < 1e-6, "输入：高 48、宽 8 的倍数、归一化到 -1～1");
    ok("本机小模型：没装就退回系统 OCR；装了一行一张小图进去、CTC 解出字（前后处理核对过）");
  }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
