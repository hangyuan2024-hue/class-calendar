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
// 测试用的「假模型」：真的是本机视觉语言模型（UI-TARS-2B / Qwen-VL）看截图想。这里照着假桌面的样子按目标里的几个词挑下一下，
//   按 UI-TARS 的格式回答（Action: click(start_box='(x,y)')，坐标 0～1000，按送进来的那一块算），只为测执行器和对接——不代表真模型想得对不对
function fakeVlm(d) {
  const asked = [];
  const fn = async (imgs, prompt, opt = {}) => {
    asked.push(prompt); fn.regions.push(opt.region || null);
    const ins = (prompt.split("## User Instruction")[1] || prompt).split("## Action History")[0], hist = prompt.split("## Action History")[1] || "";
    const R = opt.region || { x: 0, y: 0, w: d.W, h: d.H };
    const L = d.layout(), tw = (w) => (w.kind === "text" ? d.textW(w.text, w.size) : w.w), th = (w) => (w.kind === "text" ? w.size : w.h);
    const box = (name, w, fx = 0.5) => `Thought: 找到了。\nAction: ${name}(start_box='(${Math.round(((w.x + tw(w) * fx - R.x) / R.w) * 1000)},${Math.round(((w.y + th(w) / 2 - R.y) / R.h) * 1000)})')`;
    const text = (t) => L.find((w) => w.kind === "text" && w.text === t);
    // 条件里的 [描述]（执行器问「是哪一个」）
    if (/在屏幕上找到这个：/.test(ins)) { if (/搜索结果/.test(ins)) { const x = d.st.page === "results" ? text("搜索结果") : null; return x ? box("click", x) : "Action: call_user()"; } return "Action: call_user()"; }
    // 看视频（跟着教程做的那一层）：按第几次看回示范了什么；记过的就回「没有新的」
    if (/教程视频按时间排的/.test(prompt)) {
      fn.watches = (fn.watches || 0) + 1; const u = String(imgs[0] || ""); if (u.startsWith("data:image/png;base64,")) { const b = Buffer.from(u.slice(22, 22 + 64), "base64"); fn.watchImgs.push([b.readUInt32BE(16), b.readUInt32BE(20)]); }
      const said = fn.watches <= 1 ? "老师点了顶部的搜索框" : fn.watches === 2 ? "在搜索框里打了「稻香」" : "按回车搜出来了";
      return prompt.split("已经记下的：")[1] && prompt.split("已经记下的：")[1].includes(said) ? "没有新的" : said;
    }
    // 单步：目标 + 这一帧 + 最近 3 下 → 下一下
    if (d.st.modal) { const x = L.filter((w) => w.kind === "text" && w.text === "×").pop(); return x ? box("click", x) : "Action: hotkey(key='esc')"; }
    if (d.st.modals >= 2 && /《/.test(ins) && !d.st.playing) return "Thought: 这首弹了两次「暂无音源」，放不了。\nAction: call_user()";
    if (/关掉.*弹窗/.test(ins)) return "Action: finished()";
    if (/列表上面的标题/.test(ins)) { const x = text("搜索结果"); return x ? `Action: finished(content='${x.text}')` : "Action: wait()"; }
    // 跟着视频做：照「视频里刚示范的」做
    if (/跟着视频/.test(ins)) {
      const demo = (ins.match(/视频里示范过的：([^）]*)）/) || [])[1] || "", inp0 = L.find((w) => w.kind === "input"), q2 = (demo.match(/「([^」]+)」/) || [])[1], enter = /回车|搜出来/.test(demo);
      if (!demo) return "Action: wait()";
      if (d.st.page === "results" && enter) return "Action: finished()";
      if (!d.st.focused && d.st.page !== "results") return inp0 ? box("click", inp0, 0.35) : "Action: wait()";
      if (q2 && d.st.search !== q2) return `Action: type(content='${q2}')`;
      if (enter && q2 && d.st.search === q2) return "Action: hotkey(key='enter')";
      return "Action: wait()";
    }
    const song = (ins.match(/《([^》]+)》/) || [])[1], who = (ins.match(/放(\S+?)(?:唱)?的《/) || [])[1], q = (ins.match(/搜「([^」]+)」/) || [])[1];
    if (!song && !q) return "Action: wait()";
    if (song && d.st.playing) return "Action: finished()";
    if (d.st.page === "results" && song) {
      const rows = L.filter((w) => w.kind === "text" && w.text === song && L.some((x) => x.kind === "text" && x.text === (who || x.text) && Math.abs(x.y - w.y) < 6) && !(/不要 ?Live/i.test(ins) && L.some((x) => x.kind === "text" && /Live/.test(x.text) && Math.abs(x.y - w.y) < 6))).sort((p, r) => p.y - r.y);
      return rows.length ? box("left_double", rows[0]) : "Action: call_user()";
    }
    const want = song ? `${song} ${who || ""}`.trim() : q;
    if (q && d.st.page === "results" && d.st.search === want) return "Action: finished()";
    const inp = L.find((w) => w.kind === "input");
    if (!d.st.focused) return inp ? box("click", inp, 0.35) : "Action: wait()";
    if (d.st.search !== want) return d.st.search && !/hotkey ctrl\+a|按 ctrl\+a/.test(hist.split("\n").filter(Boolean).pop() || "") ? "Action: hotkey(key='ctrl a')" : `Action: type(content='${want}')`;
    return "Action: hotkey(key='enter')";
  };
  fn.asked = asked; fn.regions = []; fn.watchImgs = [];
  return fn;
}
const mk = (opt = {}, po = {}) => { const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, extraSongs: DUPS, ...opt }); const vlm = po.vlm === false ? null : typeof po.vlm === "function" ? po.vlm(d) : fakeVlm(d); const wd = tmp(); const pc = PC.create({ driver: d.drv, workdir: wd, rng: () => 0.5, sight: true, debugFind: false, ...(po.pc || {}) }); const T = pc.tools({ look: null, ...(vlm ? { vlm, vlmProfile: po.profile || "uitars" } : {}) }); return { d, pc, vlm, wd, by: (n) => T.find((t) => t.name === n) }; };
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
    const decides = vlm.asked.filter((p) => /## User Instruction\s*\n?在酷狗里放/.test(p));
    assert.ok(decides.length >= 4 && decides.every((p) => /You are a GUI agent/.test(p) && ((p.split("## Action History")[1] || "").match(/^\d+\. /gm) || []).length <= 3), "每次问小模型：目标 + 这一帧 + 最近 3 下（UI-TARS 的格式）：" + decides.length);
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
    assert.ok(!r.ok && r.failed.code === "NO_MODEL" && /视觉语言模型/.test(r.failed.why), "模型没装：照实说，不乱点：" + JSON.stringify(r.failed));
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
    const P = { uitars: VLMB.PROFILES.uitars, q3: VLMB.PROFILES.qwen3vl, q25: VLMB.PROFILES.qwen25vl };
    let a = VLMB.parse("Thought: 点搜索框。\nAction: click(start_box='<|box_start|>(500,250)<|box_end|>')", P.uitars, 1920, 1080, 1280, 720);
    assert.deepEqual([a.prim, a.x, a.y], ["click", 960, 270]);
    a = VLMB.parse("Action: left_double(start_box='(100,200,300,400)')", P.uitars, 1000, 1000, 1000, 1000);
    assert.deepEqual([a.prim, a.x, a.y], ["double", 200, 300], "框取中心");
    a = VLMB.parse("Action: hotkey(key='ctrl c')", P.uitars, 1, 1, 1, 1); assert.deepEqual([a.prim, a.keys], ["keys", "ctrl+c"]);
    a = VLMB.parse("Action: type(content='晴天')", P.uitars, 1, 1, 1, 1); assert.deepEqual([a.prim, a.text], ["type", "晴天"]);
    a = VLMB.parse("Action: scroll(start_box='(500,500)', direction='up')", P.uitars, 1000, 1000, 1000, 1000); assert.deepEqual([a.prim, a.dir], ["scroll", "up"]);
    assert.ok(VLMB.parse("Action: finished(content='晴天')", P.uitars, 1, 1, 1, 1).text === "晴天" && VLMB.parse("Action: call_user()", P.uitars, 1, 1, 1, 1).none);
    a = VLMB.parse('{"point_2d":[250,500]}', P.q3, 1920, 1080, 1280, 720); assert.deepEqual([a.x, a.y], [480, 540], "Qwen3-VL：0～1000");
    assert.ok(VLMB.parse('{"action":"dismiss_modal"}', P.q3, 1, 1, 1, 1).dismiss && VLMB.parse('{"action":"finished","text":"晴天"}', P.q3, 1, 1, 1, 1).text === "晴天", "Qwen 也能回 DISMISS_MODAL、带字的 GOAL_DONE");
    a = VLMB.parse('```json\n{"bbox_2d":[100,100,300,300]}\n```', P.q25, 1920, 1080, 1280, 720); assert.deepEqual([a.x, a.y], [300, 300], "Qwen2.5-VL：送进去那张图的像素");
    assert.ok(VLMB.parse('{"none":true}', P.q3, 1, 1, 1, 1).none);
    const sz = VLMB.sizeFor({ w: 1920, h: 1080 }, P.q25, 1280);
    assert.ok(sz.w % 28 === 0 && sz.h % 28 === 0 && (sz.w / 28) * (sz.h / 28) <= 1024, "Qwen2.5-VL：送进去的图是 28 的整数倍、不超过 1024 块（模型不再自己缩）：" + JSON.stringify(sz));
    // 用像素说话的模型（Qwen2.5-VL 的格式），从头到尾做一次：按送进去那张图的像素指，换回屏幕上对得上
    const { d, by } = mk({}, { profile: "qwen25vl", vlm: (d) => async (imgs, prompt, opt = {}) => {
      const R = opt.region || { x: 0, y: 0, w: d.W, h: d.H };
      const m = prompt.match(/图宽 (\d+)、高 (\d+)/), L = d.layout(), at = (x, y) => `"point_2d":[${Math.round(((x - R.x) * +m[1]) / R.w)},${Math.round(((y - R.y) * +m[2]) / R.h)}]`;
      if (!m) return '{"none":true}';
      if (/找到：/.test(prompt)) { const t = /搜索结果/.test(prompt) && d.st.page === "results" ? L.find((w) => w.kind === "text" && w.text === "搜索结果") : null; return t ? `{${at(t.x + 10, t.y + t.size / 2)}}` : '{"none":true}'; }
      const b = L.find((w) => w.kind === "input");
      if (d.st.page === "results") return '{"action":"finished"}';
      if (!d.st.focused) return `{"action":"click",${at(b.x + b.w * 0.35, b.y + b.h / 2)}}`;
      return d.st.search !== "七里香" ? '{"action":"type","text":"七里香"}' : '{"action":"hotkey","key":"enter"}';
    } });
    const r = await by("pc_task").run({ goal: "在酷狗里搜「七里香」", scope: "酷狗音乐", done_condition: "出现 [搜索结果列表]" }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "七里香", "Qwen2.5-VL 的像素坐标换回屏幕：点进了框、搜了：" + JSON.stringify(r).slice(0, 300));
    ok("模型的回答：UI-TARS（click / left_double / hotkey / type / scroll / finished / call_user）、Qwen3-VL（0～1000，也能回 dismiss_modal）、Qwen2.5-VL（像素）都认；Qwen2.5-VL 从头到尾点进框搜了「七里香」（和框里的热搜字一样长：世界引擎的细指纹认出换了字）");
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
