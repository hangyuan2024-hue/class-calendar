// 成品展示「捞小智」（算力客户端里）：调度中心发布了新版 → 自动下载、换上、记一笔；讲题带着最新的答题 LoRA；
//   一句一句合成声音（带口型）；这台电脑在算任务时不抢显卡；没打开过展示的电脑不去下模型
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), crypto = require("crypto");
const Show = require("../app/show");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (m) => console.log("✓", m);
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-show-"));
  // 假的调度中心：发布清单 + 模型文件
  let models = {};
  const blobs = new Map();
  const srv = http.createServer((q, r) => {
    const u = q.url.split("?")[0];
    if (u === "/pub/models/manifest.json") { r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ models })); }
    if (blobs.has(u)) return r.end(blobs.get(u));
    r.statusCode = 404; r.end();
  });
  await new Promise((d) => srv.listen(0, "127.0.0.1", d));
  const base = `http://127.0.0.1:${srv.address().port}`;
  const publish = (name, version, files, metrics = {}) => { models[name] = { version, metrics, files: Object.entries(files).map(([k, [file, body]]) => { const b = Buffer.from(body); blobs.set(`/pub/${name}/${version}/${file}`, b); return { name: k, url: `${base}/pub/${name}/${version}/${file}`, size: b.length, sha256: sha(b) }; }) }; };
  // 假的大模型
  const reqs = [];
  const llama = http.createServer((q, r) => {
    let b = ""; q.on("data", (c) => (b += c));
    q.on("end", () => { const body = JSON.parse(b || "{}"); reqs.push(body); r.writeHead(200, { "content-type": "text/event-stream" });
      const ms = body.messages || [], last = ms[ms.length - 1] || {}, t = typeof last.content === "string" ? last.content : "";
      const call = (name, args) => { r.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c" + reqs.length, function: { name, arguments: JSON.stringify(args) } }] } }] })}\n\n`); r.end("data: [DONE]\n\n"); };
      if (last.role === "user" && /做一份.*PPT/.test(t)) return call("make_ppt", { title: "数组", subtitle: "C 语言 · 第 5 章", theme: "green", slides: [{ title: "什么是数组", lines: ["一组类型相同的变量", "用下标访问"] }, { layout: "code", title: "定义数组", code: "int a[5];", lang: "C" }, { title: "小结", lines: ["下标从 0 开始"] }] });
      if (last.role === "user" && t === "校运会是哪天") return call("answer_from_sources", { question: "校运会是哪天" });
      if (last.role === "user" && /两栏/.test(t)) return call("edit_slide", { slide: 2, layout: "compare", left: { head: "变量", lines: ["一次存一个数"] }, right: { head: "数组", lines: ["一次存一组数"] } });
      if (last.role === "tool") { r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "好了。" } }] })}\n\n`); return r.end("data: [DONE]\n\n"); }
      for (const w of ["先设未知数。", "解得 x=4。", "答案：4"]) r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`); r.end("data: [DONE]\n\n"); });
  });
  await new Promise((d) => llama.listen(0, "127.0.0.1", d));
  const ensured = []; let badLora = null, task = null, used = false;
  const llm = { ok: () => true, running: () => true, touch() {}, ensure: async (spec) => { ensured.push(spec); if (badLora && spec.lora && spec.lora.includes(badLora)) throw new Error("LoRA 加载失败"); return `http://127.0.0.1:${llama.address().port}`; } };
  const gsv = path.join(tmp, "gsv"); fs.mkdirSync(path.join(gsv, "runtime"), { recursive: true }); fs.writeFileSync(path.join(gsv, "api_v2.py"), ""); fs.writeFileSync(path.join(gsv, "runtime", "python.exe"), "");
  let hasGsv = false, sysOn = false, sysSaid = 0;
  const MEDIA = require("../../pptassist/core/media");
  // 假的「电脑自带朗读」：开关控制这台电脑有没有中文朗读声音
  const sysTtsFactory = () => ({ available: async () => (sysOn ? { ok: true, name: "慧慧" } : { ok: false, why: "这台电脑没有中文朗读声音" }),
    tts: async (t) => { sysSaid++; return MEDIA.writeWav(new Float32Array(22050).map((_, i) => Math.sin(i / 8) * 0.3), 22050); } });
  const ev = [];
  const extracted = [];
  // 假的 ffmpeg：把最后一个参数写成一段 1 秒的静音 wav
  const ffDir = path.join(tmp, "ff"); fs.mkdirSync(ffDir, { recursive: true });
  fs.writeFileSync(path.join(ffDir, "ff.js"), `const MEDIA = require(${JSON.stringify(path.join(__dirname, "..", "..", "pptassist", "core", "media.js"))}); require("fs").writeFileSync(process.argv[process.argv.length - 1], MEDIA.writeWav(new Float32Array(Math.round((+process.env.FAKE_FF_SECS || 1) * 16000)), 16000));`);   // FAKE_FF_SECS：假装录音有多长

  { const sd = path.join(tmp, "work", "show"); fs.mkdirSync(sd, { recursive: true }); fs.writeFileSync(path.join(sd, "cloud.json"), JSON.stringify({ current: "local", offline: true })); }   // 老师选了「纯离线模式」：对话走本机大模型（平时默认走云端）
  const show = Show.create({ dir: () => path.join(tmp, "work", "show"), server: () => base, llm, send: (e) => ev.push(e),
    cloudOpt: { base: `http://127.0.0.1:${llama.address().port}`, env: {} },   // 「云端大脑」也指到上面那个假模型（OpenAI 兼容，一样认）
    ffmpeg: [process.execPath, path.join(ffDir, "ff.js")],   // 用 node 跑假的 ffmpeg（Windows 上不能直接跑 sh 脚本）
    extract: async (file, dir) => { extracted.push(file); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "layer0-qa-lora-v2.gguf"), "GGUF"); }, busy: () => task, used: () => used, gsvDir: () => (hasGsv ? gsv : null), sysTtsFactory,
    voiceOpt: { cmd: process.execPath, args: (p) => [path.join(__dirname, "..", "..", "pptassist", "test", "fake-gsv.js"), String(p)], waitMs: 15000 },
    hearOpt: { python: process.env.PYTHON || "python3", args: (p) => ["-u", require("../app/hear").SCRIPT, "--port", String(p), "--fake"], waitMs: 90000 } });

  // 1. 还什么都没发布
  let st = await show.state();
  assert.equal(st.product.build, 0); assert.ok(st.product.parts.every((p) => !p.ready)); assert.equal(st.who.role, "student"); assert.equal(st.campus.student, 360);
  assert.match(st.voice.label, /还没训练好/);
  assert.ok(st.product.parts.every((p) => p.temp), "每一样都写着临时用什么");
  assert.equal(st.voice.can, false); assert.match((await show.speak("你好")).skip, /还没训练好.*没有中文朗读/);
  ok("还没有发布过模型：成品第 0 版，每样都写着「临时用什么」；这台电脑也没有中文朗读 → 说清楚，回答只出字；模拟教务已经能用");
  sysOn = true;
  st = await show.state();
  assert.equal(st.voice.can, true); assert.equal(st.voice.temp, true); assert.match(st.voice.label, /临时用电脑自带的朗读/);
  let tsp = await show.speak("**你好**，同学们。");
  assert.ok(tsp.temp && Buffer.from(tsp.wav, "base64").slice(0, 4).toString() === "RIFF" && tsp.ms > 900 && tsp.levels.length > 5, JSON.stringify(tsp).slice(0, 200));
  await show.speak("**你好**，同学们。"); assert.equal(sysSaid, 1, "同一句念过就用存下的");
  ok("捞捞的声音还没训练好：先用电脑自带的中文朗读念出来（带口型），念过的句子不重念");

  // 2. 调度中心发布了答题 LoRA 和捞捞的声音 → 自动下载、换上、记两笔
  publish("qa-lora", 1, { lora: ["qa-lora.gguf", "GGUF-v1"] }, { acc: 0.7, base_acc: 0.64 });
  publish("laolao-voice", 1, { gpt: ["g.ckpt", "gpt1"], sovits: ["s.pth", "sov1"], ref: ["ref.wav", "RIFF"], reftext: ["ref.txt", "大家好，我是捞捞。"] });
  let P = await show.fuse("测试");
  assert.equal(P.build, 2);
  const pe = ev.filter((e) => e.type === "product").pop();
  assert.deepEqual(pe.fresh.map((f) => [f.key, f.to]).sort(), [["laolao-voice", 1], ["qa-lora", 1]]);
  assert.equal(pe.fresh.find((f) => f.key === "qa-lora").metric, 0.7);
  ev.length = 0; assert.equal((await show.fuse("再看一次")).build, 2); assert.equal(ev.filter((e) => e.type === "product").length, 0);
  ok("发布了新模型：自动下载、核对、换上，告诉界面（哪一样、第几版、成绩）→ 成品第 2 版；没有新的就不打扰");

  // 3. 讲题：带着刚换上的答题 LoRA 启动大模型
  ev.length = 0; st = await show.send("解方程 2x+3=11");
  assert.match(ev.filter((e) => e.type === "delta").map((e) => e.text).join(""), /答案：4/);
  assert.equal(ensured.length, 1); assert.equal(ensured[0].name, Show.LLM_SPEC.name); assert.ok(/qa-lora[\\/]1[\\/]lora\.gguf$/.test(ensured[0].lora), ensured[0].lora);
  assert.match(reqs[0].messages[0].content, /捞小智/); assert.ok(reqs[0].tools.length >= 16);
  ok("讲题：用和训练时同一个底子，带上最新的答题 LoRA（第 1 版）");

  // 4. 训练出了第 2 版 → 不用人管，下一句就用它；第 3 版带上起不来 → 自动退回第 2 版，照样回答
  publish("qa-lora", 2, { lora: ["qa-lora.gguf", "GGUF-v2"] }, { acc: 0.74, base_acc: 0.64 });
  ev.length = 0; P = await show.fuse("定时");
  assert.equal(P.build, 3); assert.deepEqual([ev.find((e) => e.type === "product").fresh[0].from, ev.find((e) => e.type === "product").fresh[0].to], [1, 2]);
  await show.send("再来一道"); assert.ok(/qa-lora[\\/]2[\\/]/.test(ensured[ensured.length - 1].lora));
  publish("qa-lora", 3, { lora: ["qa-lora.gguf", "GGUF-v3-broken"] }, { acc: 0.75 });
  await show.fuse("定时"); badLora = path.join("qa-lora", "3");
  ev.length = 0; await show.send("还有一道");
  assert.ok(/qa-lora[\\/]2[\\/]/.test(ensured[ensured.length - 1].lora), "退回第 2 版：" + ensured[ensured.length - 1].lora);
  assert.match(ev.filter((e) => e.type === "delta").map((e) => e.text).join(""), /答案/);
  await show.fuse("定时"); await show.send("第四道");
  assert.ok(/qa-lora[\\/]2[\\/]/.test(ensured[ensured.length - 1].lora), "坏的那一版不再换回来");
  assert.equal((await show.state()).product.parts.find((p) => p.key === "qa-lora").version, 2);
  ok("又训练出新版：自动融合，下一句就带着新的 LoRA；新版带上启动不了 → 自动退回上一版，对话不断，坏的那一版不再反复换上");
  // 「先核对再回答」考过了及格线：一起挂上、平时关着；查资料回答、核对的那几次请求才打开它、关掉答题 LoRA
  publish("ground-lora", 1, { lora: ["ground-lora.gguf", "GGUF-g1"] }, { acc: 0.8, abstain: 0.9, catch: 0.9, clean: 0.9, base_catch: 0.5 });
  await show.fuse("定时");
  fs.mkdirSync(path.join(tmp, "work", "show", "kb"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "work", "show", "kb", "通知.txt"), "2026 年秋季校运会定于 11 月 28 日在东区田径场举行。");
  reqs.length = 0; await show.send("校运会是哪天");
  const le = ensured[ensured.length - 1];
  assert.ok(/qa-lora[\\/]2[\\/]/.test(le.lora) && le.extraLoras && /ground-lora[\\/]1[\\/]lora\.gguf$/.test(le.extraLoras[0]), JSON.stringify(le));
  const G = require("../app/ppt/ground.js");
  const gq = reqs.filter((b) => b.messages && b.messages[0] && (b.messages[0].content === G.ANSWER_SYS || b.messages[0].content === G.CHECK_SYS));
  assert.ok(gq.length >= 1 && gq.every((b) => JSON.stringify(b.lora) === JSON.stringify([{ id: 0, scale: 0 }, { id: 1, scale: 1 }])), JSON.stringify(gq.map((b) => b.lora)));
  assert.ok(reqs.filter((b) => !gq.includes(b)).every((b) => !b.lora), "平时说话不带 lora 字段（答题 LoRA 照常起作用）");
  assert.equal((await show.state()).product.parts.find((p) => p.key === "ground-lora").version, 1);
  ok("先核对再回答 LoRA 发布了：和答题 LoRA 一起挂上；查资料回答、核对时才打开它，平时说话不受影响");

  // 5. 说话：没装声音组件时说清楚；装了以后一句话 → 一段声音 + 每一帧的响度（口型）
  assert.ok((await show.speak("你好，同学们。")).temp, "捞捞的声音下好了但没装声音组件：先用电脑自带朗读");
  assert.match((await show.state()).voice.label, /第 1 版已下好/);
  sysOn = false;
  assert.match((await show.speak("你好呀。")).skip, /还没装声音组件/);
  hasGsv = true;
  const sp = await show.speak("**先设**未知数 $x$。");
  assert.ok(sp.wav.length > 1000 && Buffer.from(sp.wav, "base64").slice(0, 4).toString() === "RIFF" && sp.ms > 0 && sp.levels.length > 5 && sp.version === 1);
  assert.equal(sp.text, "先设未知数 （公式）。");
  { const full = await show.speakFor("先设未知数。再列方程。", "laolao-voice"); assert.equal(full.who, "捞捞的声音 · 完整版"); assert.equal(full.kind, "trained"); assert.equal(full.note, ""); assert.ok(require("../../pptassist/core/media").readWav(Buffer.from(full.wav, "base64")).samples.length > 1000); }   // 装了声音组件：讲课视频用完整版
  // 讲课视频：念完自己听一遍，念得含糊（和原文差得多）就重念，听清楚了才用
  { const heard = ["先射喂", "先设未知数再列方程"]; let n = 0;
    const s2 = Show.create({ dir: () => path.join(tmp, "work", "show-qc"), server: () => base, llm, send() {}, busy: () => null, used: () => false, sysTtsFactory, gsvDir: () => gsv,
      voiceOpt: { cmd: process.execPath, args: (p) => [path.join(__dirname, "..", "..", "pptassist", "test", "fake-gsv.js"), String(p)], waitMs: 15000 },
      hearFactory: () => ({ ready: () => true, hear: async () => heard[Math.min(n++, 1)], stop() {}, warm: async () => true, progress: () => null }) });
    await s2.fuse("自检"); for (let i = 0; i < 80 && !s2.voiceInfo().model; i++) await sleep(100);
    // 一打开对话页就把完整版开好（不等第一句话）：第一句马上能念
    assert.notEqual(s2.voiceInfo().engine, "ready"); s2.setActive(true); for (let i = 0; i < 100 && s2.voiceInfo().engine !== "ready"; i++) await sleep(100); assert.equal(s2.voiceInfo().engine, "ready", "完整版提前开好");
    const r = await s2.speakFor("先设未知数，再列方程。", "laolao-voice"); assert.equal(r.kind, "trained"); assert.equal(n, 2, "第一遍没听清，重念了一遍"); s2.shutdown(); }
  assert.equal((await show.state()).voice.gsv, true); assert.match((await show.state()).voice.label, /捞捞的声音（第 1 版）/);
  assert.equal(show.setSpeak(false).on, false); assert.equal(await show.speak("你好"), null); show.setSpeak(true);
  ok("开口说话：用最新发布的捞捞声音，一句一段，带口型响度；去掉公式和 markdown；能关");

  // 5b. 演说人：发布了赵老师的声音 → 列出来；选了才下载，下好之前先用捞捞的；下好了用赵老师的说
  {
    publish("speaker-zhao", 1, { gpt: ["g.ckpt", "gptZ"], sovits: ["s.pth", "sovZ"], ref: ["ref.wav", "RIFF"], reftext: ["ref.txt", "同学们好。"] }, { label: "赵老师" });
    await show.state(); await show.fuse("看演说人");
    let vi = (await show.state()).voice;
    assert.deepEqual(vi.speakers.map((x) => [x.key, x.label, x.ready]), [["laolao-voice", "捞捞", true], ["speaker-zhao", "赵老师", false]], JSON.stringify(vi.speakers));
    vi = show.setSpeaker("speaker-zhao");
    assert.equal(vi.speaker, "speaker-zhao"); assert.match(vi.label, /捞捞的声音（第 1 版）.*赵老师的声音还在下载/);
    let z = null;
    for (let i = 0; i < 100; i++) { z = await show.speak("我们来看第" + i + "题。"); if (z && z.kind === "trained" && /赵老师/.test((await show.state()).voice.label)) break; await sleep(100); }
    assert.match((await show.state()).voice.label, /赵老师的声音（第 1 版）/);
    assert.ok(z && z.wav && z.version === 1);
    assert.throws(() => show.setSpeaker("qa-lora"), /没有这个演说人/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(tmp, "work", "show", "voice-pref.json"), "utf8")).speaker, "speaker-zhao", "记住选的演说人");
    show.setSpeaker("laolao-voice"); assert.match((await show.state()).voice.label, /捞捞的声音（第 1 版）/);
    // 形象卡片的「用谁的声音」：老师录音还没传不让选；选了演说人就把「老师的声音」那个偏好放下
    assert.throws(() => show.useVoice("teacher"), /还没有老师的录音/);
    show.setVoicePref("teacher");
    vi = show.useVoice("speaker-zhao"); assert.ok(vi.pref !== "teacher" && vi.speaker === "speaker-zhao", JSON.stringify({ pref: vi.pref, sp: vi.speaker }));
    assert.equal(show.voiceInfo().speaker, "speaker-zhao");
    show.useVoice("laolao-voice");
    ok("演说人：发布了赵老师的声音就能选；选了才下载，下好前先用捞捞的；记住选择；能换回捞捞");
  }

  // 6. 这台电脑正在算任务：不抢显卡
  task = "训练答题大脑";
  await assert.rejects(() => show.send("你好"), /正在算「训练答题大脑」.*暂停计算/);
  assert.equal((await show.state()).task, "训练答题大脑");
  task = null;
  ok("这台电脑正在算任务：不抢显卡，提示先暂停计算");

  // 6b. 大脑换成云端（DeepSeek）：在算任务也能问（不占显卡）、不启动本机模型；准备组件里不用再下本地大模型；换回本机照旧
  st = await show.state(); assert.equal(st.cloud.on, false); assert.equal(st.prep.items.find((x) => x.key === "llm").name, "本地大模型（纯离线模式用）"); assert.equal(st.cloud.offline, true);
  assert.throws(() => show.cloudSet({ brain: "cloud" }), /先填 DeepSeek 的 API Key/);
  show.cloudSet({ brain: "cloud", key: "sk-test1234567890" });
  st = await show.state(); assert.equal(st.cloud.on, true); assert.equal(st.cloud.keyTail, "7890"); assert.ok(!JSON.stringify(st).includes("sk-test"), "界面拿不到完整的 Key");
  const li = st.prep.items.find((x) => x.key === "llm"); assert.equal(li.state, "ready"); assert.match(li.name, /DeepSeek（云端）/);
  task = "训练答题大脑"; const nq = reqs.length, ne = ensured.length;
  await show.send("鸡兔同笼，头 35 个、脚 94 只");
  const cq = reqs[reqs.length - 1];
  assert.ok(reqs.length > nq); assert.equal(cq.model, "deepseek-flash"); assert.deepEqual(cq.thinking, { type: "enabled" }); assert.equal(cq.temperature, undefined);
  assert.equal(ensured.length, ne, "云端开着：不启动本机模型、不占显卡");
  assert.equal((await show.cloudTest()).ok, true);
  // 对话框下面：选模型（下拉里有本机 + 填了 Key 的那几家）、「多个助手一起做」
  st = await show.state(); assert.ok(st.cloud.choices.some((x) => x.value === "deepseek/deepseek-flash") && st.cloud.choices.at(-1).value === "local" && /纯离线模式/.test(st.cloud.choices.at(-1).name), "下拉里先是云端、最后是纯离线模式");
  assert.ok(!st.cloud.choices.some((x) => x.value === "auto"), "没有混合模式");
  assert.equal(st.team, false); show.setTeam(true); assert.equal((await show.state()).team, true); show.setTeam(false);
  // 操控台（几条线同时做）：没有在做的任务时说清楚；舞台的位置要像样（太小、不是数的都不算）
  assert.deepEqual(show.consoleState(), { runs: [] });
  await assert.rejects(show.consoleAct("pause", {}), /现在没有在同时做的任务/);
  assert.deepEqual(show.consoleStage({ x: 300.4, y: 80, w: 1200, h: 800 }, { x: 0, y: 64, w: 1920, h: 900 }), { stage: { x: 300, y: 80, w: 1200, h: 800 }, big: { x: 0, y: 64, w: 1920, h: 900 } });
  assert.deepEqual(show.consoleStage({ x: 1, y: 1, w: 100, h: 50 }, { x: "a", y: 0, w: 1, h: 1 }), { stage: null, big: null });
  show.cloudSet({ current: "deepseek/deepseek-v4-pro" }); assert.equal((await show.state()).cloud.current, "deepseek/deepseek-v4-pro"); show.cloudSet({ current: "deepseek/deepseek-flash" });
  task = null; show.cloudSet({ brain: "local" }); assert.equal((await show.state()).cloud.on, false); assert.equal((await show.state()).cloud.offline, true);
  ok("大脑换成云端（DeepSeek）：这台电脑在算任务也能问、不启动本机模型；准备组件不用下本地大模型；下拉里先云端、最后纯离线模式（没有混合）；换回纯离线照旧");

  // 6a. 打电话：说的话照语音通话的规矩来（系统提示里加上），大模型换带「口语对话」LoRA（发布了才有，没有就还用答题 LoRA）；
  //     录到的一句话送到本机听写变成文字；挂了电话换回答题 LoRA
  let cs = show.setCall(true); assert.equal(cs.on, true); assert.equal(cs.lora, null); assert.equal(cs.ear, true);
  await show.send("鸡兔同笼怎么算");
  let sys = reqs[reqs.length - 1].messages[0].content;
  assert.match(sys, /现在是语音通话/); assert.match(sys, /不要写 LaTeX/);
  assert.ok(/qa-lora[\\/]2[\\/]/.test(ensured[ensured.length - 1].lora), "口语对话还没训练好：先用答题 LoRA");
  publish("chat-lora", 1, { lora: ["chat-lora.gguf", "GGUF-chat1"] }, { acc: 0.8, base_acc: 0.55, speak: 0.97, base_speak: 0.6 });
  ev.length = 0; P = await show.fuse("定时");
  const cf = ev.find((e) => e.type === "product").fresh.find((f) => f.key === "chat-lora"); assert.ok(cf && cf.to === 1 && cf.name === "口语对话" && cf.metric === 0.8);
  assert.equal((await show.state()).call.lora, 1);
  await show.send("那兔子有几只");
  { const sp = ensured[ensured.length - 1], i = (sp.extraLoras || []).findIndex((x) => /chat-lora[\\/]1[\\/]lora\.gguf$/.test(x));
    assert.ok(i >= 0 && /qa-lora[\\/]2[\\/]/.test(sp.lora), "口语对话 LoRA 一直挂着（比例 0），主 LoRA 不换（不用重启大模型）：" + JSON.stringify(sp));
    const lo = reqs[reqs.length - 1].lora || [], chatId = (sp.baseLoras || []).length + 1 + i;
    assert.ok(lo.some((x) => x.id === chatId && x.scale === 1) && lo.some((x) => x.id === (sp.baseLoras || []).length && x.scale === 0), "打电话时按请求打开口语对话 LoRA：" + JSON.stringify(lo)); }
  const wav = Buffer.alloc(44 + 3200); wav.write("RIFF", 0); wav.write("WAVE", 8);
  const t0 = Date.now(); const heard = await show.hear(wav.toString("base64"));
  assert.match(heard.text, /假的识别：3244 字节/);
  const t1 = Date.now(); await show.hear(wav.toString("base64")); assert.ok(Date.now() - t1 < 2000, "第二句不用重新加载听写");
  await assert.rejects(() => show.hear(Buffer.from("not a wav").toString("base64")), /格式不对/);
  cs = show.setCall(false); assert.equal(cs.on, false);
  await show.send("再讲一道");
  sys = reqs[reqs.length - 1].messages[0].content; assert.ok(!/现在是语音通话/.test(sys));
  assert.ok(/qa-lora[\\/]2[\\/]/.test(ensured[ensured.length - 1].lora), "挂了电话换回答题 LoRA");
  assert.ok(!(reqs[reqs.length - 1].lora || []).some((x) => x.scale === 1 && x.id > (ensured[ensured.length - 1].baseLoras || []).length), "挂了以后不再打开口语对话 LoRA");
  ok(`打电话：按语音通话的规矩说话，带「口语对话」LoRA（没训练好先用答题 LoRA，发布了自动换上）；录到的话本机听写成文字（第一句 ${((t1 - t0) / 1000).toFixed(1)} 秒含启动）；挂了换回来`);

  // 6b. 做 PPT、接着改：界面要的每一页预览（SVG）跟着变；界面上直接点换配色 / 撤销；打开老师自己的 PPT
  assert.equal((await show.slides()).none, true); assert.equal((await show.state()).ppt, null);
  ev.length = 0; st = await show.send("做一份讲数组的 PPT");
  const mk = ev.find((e) => e.type === "tool" && e.stage === "done"); assert.ok(mk.ok && mk.name === "make_ppt" && mk.result.pages === 4, JSON.stringify(mk.result));
  assert.equal(st.ppt.pages, 4); assert.equal(st.ppt.title, "数组"); assert.ok(fs.existsSync(show.lastPpt().file));
  let sl = await show.slides(); assert.equal(sl.svgs.length, 4); assert.equal(sl.theme, "green"); assert.equal(sl.rev, st.ppt.rev); assert.equal(await show.slides(sl.rev), null); assert.match(sl.svgs[2], /int a\[5\];/);
  ev.length = 0; st = await show.send("第 2 页改成两栏");
  const ed = ev.find((e) => e.type === "tool" && e.stage === "done"); assert.ok(ed.ok && ed.changed && ed.name === "edit_slide" && ed.result.no === 2, JSON.stringify(ed.result));
  assert.ok(reqs[reqs.length - 1].tools.some((x) => x.function.name === "set_theme") && !reqs[reqs.length - 1].tools.some((x) => x.function.name === "apply_leave"));
  const sl2 = await show.slides(sl.rev); assert.ok(sl2.rev > sl.rev && /一次存一组数/.test(sl2.svgs[1]) && /VS/.test(sl2.svgs[1]));
  await show.pptTheme("board"); assert.equal((await show.slides()).theme, "board");
  assert.match((await show.pptUndo()).undone, /黑板/); assert.equal((await show.slides()).theme, "green");
  await assert.rejects(() => show.openPpt(path.join(tmp, "x.ppt")), /只能打开 \.pptx/);
  st = await show.openPpt(path.join(__dirname, "..", "..", "pptassist", "test", "fixtures", "sample.pptx")); assert.equal(st.ppt.title, "sample");
  assert.equal((await show.slides()).designed, false);
  ok("做 PPT、接着改：做完说「第 2 页改成两栏」就改，每一页的预览跟着变；界面上直接换配色、撤销；老师自己的 .pptx 也能打开来改");

  // 底座永久层发布了（答题 LoRA 第 2 版 ×0.7 合进底座）：挂上永久层，第 2 版答题 LoRA 不再单独挂（不然算两遍）；训练用的 train 包不下
  publish("base-stack", 1, { stack: ["stack.json", JSON.stringify({ layers: [{ name: "qa-lora", version: 2, scale: 0.7, gguf: "layer0-qa-lora-v2.gguf" }] })], bundle: ["bundle.zip", "PK-bundle"], train: ["train.zip", "PK-train-only"] }, { gsm8k: 0.8, base_gsm8k: 0.7 });
  await show.fuse("定时");
  reqs.length = 0; await show.send("再来一道题");
  const lb = ensured[ensured.length - 1];
  assert.ok(lb.baseLoras && lb.baseLoras.length === 1 && lb.baseLoras[0].scale === 0.7 && /layer0-qa-lora-v2\.gguf$/.test(lb.baseLoras[0].path) && !lb.lora, JSON.stringify(lb));
  assert.ok(/ground-lora/.test((lb.extraLoras || [])[0] || ""), "先核对再回答 LoRA 照样挂着");
  assert.equal(extracted.length, 1);
  assert.ok(!fs.readdirSync(path.join(tmp, "work", "show"), { recursive: true }).some((f) => /train/.test(String(f))), "训练用的包不下");
  reqs.length = 0; await show.send("校运会是哪天");
  const gq2 = reqs.filter((b) => b.messages && b.messages[0] && b.messages[0].content === require("../app/ppt/ground.js").ANSWER_SYS);
  assert.ok(gq2.length && gq2.every((b) => JSON.stringify(b.lora) === JSON.stringify([{ id: 0, scale: 0.7 }, { id: 1, scale: 1 }])), "查资料时底座永久层照原比例写上：" + JSON.stringify(gq2.map((b) => b.lora)));
  ok("底座永久层发布了：挂上（×0.7），已经合进去的答题 LoRA 不再单独挂；查资料时永久层照原比例；训练用的包不下");

  // 声音自动考试、知识库里的视频听写、联网考试
  {
    const was = hasGsv; hasGsv = true;
    const ve = await show.voiceExam();
    assert.equal(ve.total, 8); assert.equal(ve.failed, 0); assert.ok(ve.cer >= 0 && fs.existsSync(path.join(tmp, "work", "show", "voice-exam.json")));
    const kbd = path.join(tmp, "work", "show", "kb");
    fs.writeFileSync(path.join(kbd, "第五讲.mp4"), "fake");
    const k0 = await show.kb();
    assert.deepEqual(k0.status.media, ["第五讲.mp4"], "视频不点整理不听写");
    const ki = await show.kbImport();
    assert.equal(ki.done, 1, JSON.stringify(ki)); assert.deepEqual(ki.status.media, []);
    hasGsv = was;
    ok("声音自动考试（合成 → 听写回来比）；知识库里的视频点「整理」才听写，抽声音用声音组件的 ffmpeg");
  }

  // 6c. 老师的声音：要授权；传一段录音 → 本机听写 → 挑参考（假的听写句子都太长 → 截前 8 秒、文字让老师填）→ 填好文字就默认用老师的声音说话（带口型）；删掉换回来
  {
    const was = hasGsv; hasGsv = true; process.env.FAKE_FF_SECS = "12";
    const rec = path.join(tmp, "老师的录音.m4a"); fs.writeFileSync(rec, "假的录音");
    await assert.rejects(show.teacherVoiceFrom(rec, {}), /要先勾选/);
    await assert.rejects(show.teacherVoiceFrom(path.join(tmp, "x.txt"), { ok: true }), /不是常见的录音格式/);
    let r = await show.teacherVoiceFrom(rec, { ok: true });
    assert.equal(r.has, true); assert.equal(r.ready, false); assert.equal(r.needText, true); assert.equal(r.from, "老师的录音.m4a"); assert.ok(r.preview && Buffer.from(r.preview, "base64").slice(0, 4).toString() === "RIFF");
    assert.notEqual(r.voice.kind, "teacher", "文字还没填：先不用");
    assert.throws(() => show.teacherVoiceText("嗯"), /太短/);
    r = show.teacherVoiceText("同学们好今天我们来讲一元二次方程");
    assert.equal(r.ready, true); assert.equal(r.text, "同学们好今天我们来讲一元二次方程。"); assert.equal(r.voice.kind, "teacher"); assert.match(r.voice.label, /老师的声音/); assert.equal(r.voice.choices.teacher, true);
    const said = await show.speak("这道题我们先看已知条件。");
    assert.equal(said.kind, "teacher"); assert.ok(said.levels.length > 3 && said.ms > 0, "带口型");
    assert.equal((await show.state()).voice.kind, "teacher");
    assert.ok((await show.voiceTest()).results.some((x) => x.kind === "teacher" && x.ok), "试一下声音里也有老师的声音");
    r = show.teacherVoiceWipe(); assert.equal(r.has, false); assert.notEqual(r.voice.kind, "teacher");
    assert.ok(!fs.existsSync(path.join(tmp, "work", "teacher-voice")), "录音全删了");
    delete process.env.FAKE_FF_SECS; hasGsv = was;
    ok("老师的声音：先勾授权；传一段录音 → 本机听写、截一段当参考（听不清就让老师填文字）→ 捞小智默认用老师的声音说话（带口型）；一键删掉换回原来的声音");
  }

  // 6.9 对话历史：每段存在这台电脑上，左边列出来；点开接着聊（记录放回去），能改名、删掉；新对话另起一段
  {
    show.reset();
    await show.send("历史一：解方程 2x+3=11");
    let L = show.chatList(); const first = L.list[0];
    assert.ok(first && /^历史一/.test(first.title) && L.cur === first.id && first.n === 1, JSON.stringify(L));
    await show.send("历史一的第二句");
    L = show.chatList(); assert.equal(L.list.filter((x) => x.id === first.id).length, 1); assert.equal(L.list[0].n, 2);
    show.reset(); assert.equal(show.chatList().cur, null);
    await show.send("历史二：鸡兔同笼");
    L = show.chatList(); assert.ok(/^历史二/.test(L.list[0].title) && L.list[1].id === first.id, "新的在最前");
    const o = await show.chatOpen(first.id);
    assert.equal(o.id, first.id); assert.deepEqual(o.view.filter((v) => v.k === "me").map((v) => v.t), ["历史一：解方程 2x+3=11", "历史一的第二句"]);
    assert.ok(o.view.some((v) => v.k === "bot" && /解得/.test(v.t)));
    const n0 = reqs.length; await show.send("接着问");
    const sent = reqs.slice(n0)[0].messages.filter((m) => m.role === "user").map((m) => m.content);
    assert.ok(sent.includes("历史一的第二句") && sent.includes("接着问") && !sent.some((c) => /历史二/.test(String(c))), "点开以前的接着聊：带的是那一段的记录");
    assert.equal(show.chatList().list[0].id, first.id, "接着聊的那段挪到最前");
    show.chatRename(first.id, "  方程练习  "); assert.equal(show.chatList().list.find((x) => x.id === first.id).title, "方程练习");
    await show.send("再问一句"); assert.equal(show.chatList().list[0].title, "方程练习", "改过的名字不被第一句话盖掉");
    assert.throws(() => show.chatRename(first.id, "   "), /不能是空的/);
    await assert.rejects(() => show.chatOpen("../../etc/passwd"), /没有这段对话/);
    show.chatRemove(first.id);
    L = show.chatList(); assert.ok(!L.list.some((x) => x.id === first.id) && L.cur === null);
    assert.ok(!fs.existsSync(path.join(tmp, "work", "show", "chats", first.id + ".json")));
    assert.ok(ev.some((e) => e.type === "chats"));
    show.reset();
  }
  ok("对话历史：每段存在本机、新的在前；点开以前的接着聊（带的是那段的记录）；改名、删除；新对话另起一段");

  // 6.95 传文件、不再每句截屏、交文件
  {
    show.reset();
    await assert.rejects(() => show.attach("病毒.exe", Buffer.from("MZ")), /读不了/);
    const a1 = await show.attach("作业要求.md", new TextEncoder().encode("# 作业\n写一篇 800 字的读后感"));
    assert.equal(a1.kind, "text"); assert.ok(a1.chars > 5);
    const a2 = await show.attach("截图.png", Buffer.from("89504e470d0a1a0a0000", "hex"));
    assert.equal(a2.kind, "image");
    let n0 = reqs.length; await show.send("帮我看看", [a1.id, a2.id]);
    let last = reqs.slice(n0)[0].messages.filter((m) => m.role === "user").pop();
    const txt = typeof last.content === "string" ? last.content : last.content.filter((c) => c.type === "text").map((c) => c.text).join("");
    assert.ok(/帮我看看/.test(txt) && /【附件：作业要求\.md】/.test(txt) && /800 字的读后感/.test(txt), txt);
    const o = await show.chatOpen(show.chatList().cur);
    const me = o.view.find((v) => v.k === "me");
    assert.equal(me.t, "帮我看看"); assert.deepEqual(me.files, ["作业要求.md", "截图.png"]);
    ok("传文件：读成文字跟着这句话给模型；历史里只显示问的话和文件名");

    n0 = reqs.length;
    await show.send("屏幕上这道题怎么做", [], { screen: true });
    last = reqs.slice(n0)[0].messages.filter((m) => m.role === "user").pop();
    assert.ok(typeof last.content === "string" || !last.content.some((c) => c.type === "image_url"), "不再每句话截一张屏幕（「看屏幕」开关去掉了：要看时捞小智自己调 pc_look / pc_see，走「模拟鼠标键盘操作电脑」的权限）");
    show.reset();
    const F = require("../app/ppt/files.js");
    const T = F.tool({ dir: path.join(tmp, "work", "show") });
    const r = await T.run({ name: "读后感/提纲", format: "docx", content: "# 读后感提纲\n\n## 一、开头\n- 写**为什么**读这本书\n\n| 段落 | 字数 |\n|---|---|\n| 开头 | 100 |" });
    assert.ok(r.ok && /^读后感_提纲\.docx$/.test(r.file), JSON.stringify(r));
    const z = await require("jszip").loadAsync(fs.readFileSync(path.join(tmp, "work", "show", "files", r.file)));
    const doc = await z.file("word/document.xml").async("string");
    assert.ok(doc.includes("读后感提纲") && doc.includes("<w:b/>") && doc.includes("<w:tbl>"));
    const r2 = await T.run({ name: "名单", format: "csv", content: "姓名,学号\n张三,1" });
    assert.equal(fs.readFileSync(path.join(tmp, "work", "show", "files", r2.file), "utf8").charCodeAt(0), 0xfeff, "csv 带 BOM，Excel 打开不乱码");
    assert.equal(show.outFile(r.file), path.join(tmp, "work", "show", "files", r.file));
    assert.throws(() => show.outFile("../../etc/passwd"), /不在了/);
    ok("交文件：Word（Markdown 写的标题、加粗、表格都在）、csv（带 BOM）；只能打开 files 里的文件");
    // 本机文件夹：选了以后每句都带上找、看、读的工具，提示里写着连的是哪个文件夹；不选就不带
    const fdir = path.join(tmp, "我的资料"); fs.mkdirSync(fdir, { recursive: true }); fs.writeFileSync(path.join(fdir, "a.txt"), "冒泡排序");
    let st2 = await show.state(); assert.equal(st2.folder.root, "");
    show.folderSet(fdir); st2 = await show.state(); assert.equal(st2.folder.name, "我的资料");
    n0 = reqs.length; await show.send("在我的资料里找一下冒泡排序");
    const rq = reqs.slice(n0)[0], tn = rq.tools.map((t) => t.function.name);
    assert.ok(tn.includes("folder_find") && tn.includes("folder_read") && /本机文件夹「我的资料」/.test(rq.messages[0].content));
    show.folderSet(null); n0 = reqs.length; await show.send("你好");
    assert.ok(!reqs.slice(n0)[0].tools.map((t) => t.function.name).includes("folder_find"));
    assert.throws(() => show.outFile("folder:../x"), /还没选文件夹/);
    ok("本机文件夹：选了以后每句都带上找、读的工具，提示里写着是哪个文件夹；不用了就不带");

  }

  // 7. 换身份、审批、重开还在
  st = await show.setRole("teacher"); assert.equal(st.who.me.role, "教师");
  show.shutdown();
  const show2 = Show.create({ dir: () => path.join(tmp, "work", "show"), server: () => base, llm, send() {}, busy: () => null, used: () => false });
  assert.equal((await show2.state()).product.build, 8);
  show2.shutdown();
  ok("换身份；重开客户端，成品版本和记录都还在");

  // 8. 捞捞声音轻量版发布了：不用声音组件（GPT-SoVITS）、在本机 CPU 上念（sherpa-onnx，这里是假的）
  {
    const fk = path.join(tmp, "fake-sherpa-lite.js");
    fs.writeFileSync(fk, `const fs = require("fs");
class GenerationConfig { constructor(o) { Object.assign(this, o); } }
class OfflineTts { constructor(c) { if (!c.model.matcha) throw new Error("不是 matcha"); this.sampleRate = 22050; }
  generate({ text }) { return { samples: new Float32Array([...text].length * 2205).map((_, i) => Math.sin(i / 5) * 0.3), sampleRate: 22050 }; } }
function writeWave(f, { samples, sampleRate }) { const n = samples.length, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(samples[i] * 32767), 44 + i * 2); fs.writeFileSync(f, b); }
module.exports = { OfflineTts, GenerationConfig, writeWave };`);
    publish("speaker-zhao-lite", 1, { model: ["model.onnx", "m"], vocoder: ["vocoder.onnx", "v"], tokens: ["tokens.txt", "t"], lexicon: ["lexicon.txt", "l"], phonefst: ["phone.fst", "p"], datefst: ["date.fst", "d"], numberfst: ["number.fst", "n"], info: ["info.json", "{}"] });
    hasGsv = false;
    // 没选过演说人：有轻量版的那位（赵老师）自动当默认
    fs.writeFileSync(path.join(tmp, "work", "show", "voice-pref.json"), JSON.stringify({ pref: "kokoro" }));
    const show3 = Show.create({ dir: () => path.join(tmp, "work", "show"), server: () => base, llm, send() {}, busy: () => null, used: () => false, sysTtsFactory, liteOpt: { sherpa: fk } });
    await show3.fuse("轻量版");
    let v3 = (await show3.state()).voice;
    // 一发布就能用（还没下到本机时请调度中心念）；在后台下到本机以后改成本机念
    assert.equal(v3.kind, "lite", v3.label);
    for (let i = 0; i < 80 && !/第 1 版/.test(v3.label); i++) { await sleep(100); v3 = (await show3.state()).voice; }
    assert.equal(v3.kind, "lite", v3.label); assert.equal(v3.temp, false); assert.match(v3.label, /赵老师的声音（轻量版第 1 版/); assert.equal(v3.speaker, "speaker-zhao"); assert.equal(v3.chosen, null);
    assert.ok(!v3.speakers.some((x) => /-lite$/.test(x.key)), "轻量版不是另一个演说人");
    const ls = await show3.speak("我们来看这道题。");
    assert.equal(ls.kind, "lite"); assert.equal(ls.where, "local"); assert.ok(ls.ms > 700 && ls.levels.length > 5);
    assert.match((await show3.state()).voice.label, /这台电脑念/);
    // 讲课视频配音：指定谁就是谁；长的一句一句念再接起来；念不了就报原因，不悄悄换人
    const lf = await show3.speakFor("我们来看这道题。".repeat(30), "speaker-zhao"); assert.match(lf.who, /赵老师的声音 · 轻量版/); assert.match(lf.note, /声音组件/); assert.ok(lf.ms > 22000, "没有被截断：" + lf.ms);
    await assert.rejects(show3.speakFor("你好。", "laolao-voice"), /念不了.*没有替你换成别的声音/s); await assert.rejects(show3.speakFor("你好。", "teacher"), /还没有老师的录音/);
    show3.shutdown();
    // 赵老师的 3D 形象发布了（照片做的几个 Q版 3D 公仔）：下到本机，「换造型」在里面换；不是另一个演说人
    publish("speaker-zhao-avatar", 1, { glb1: ["a1.glb", "glTF-1"], glb2: ["a2.glb", "glTF-2"], glb3: ["a3.glb", "glTF-2"], glb4: ["a4.glb", "glTF-2"], fig1: ["f1.png", "p"], fig2: ["f2.png", "p"], fig3: ["f3.png", "p"], fig4: ["f4.png", "p"], info: ["info.json", JSON.stringify({ count: 2 })] });
    await show3.fuse("3D 形象");
    let av3 = (await show3.state()).voice;
    for (let i = 0; i < 80 && !av3.avatar; i++) { await sleep(100); av3 = (await show3.state()).voice; }
    assert.deepEqual([av3.avatar.key, av3.avatar.n], ["speaker-zhao", 2], "做成了 2 个（凑数的不算）");
    assert.ok(!av3.speakers.some((x) => /-avatar$/.test(x.key)), "3D 形象不是另一个演说人");
    assert.equal(Buffer.from(show3.personaGlb(1), "base64").toString(), "glTF-2"); assert.equal(Buffer.from(show3.personaGlb(9), "base64").toString(), "glTF-2", "超出范围取最后一个");
    // 选回捞捞：捞捞没有轻量版、这台电脑也没装声音组件 → 用临时声音
    const lv0 = show3.setSpeaker("laolao-voice");
    assert.notEqual(lv0.kind, "lite"); assert.equal(lv0.avatar, null, "捞捞没有照片做的 3D 形象");
    show3.setSpeaker("speaker-zhao");
    ok("赵老师的轻量版、3D 形象发布了：没选过演说人就默认用赵老师；没装声音组件也能说（本机 CPU 念，带口型）；3D 公仔下到本机能换着用；选回捞捞照旧");
  }

  // 7. 默认云端优先（动静分离）：没接云端、也没选纯离线 → 不开本机对话大模型、说清楚怎么接；打开对话页也不预热对话大模型
  {
    const dn = path.join(tmp, "work", "fresh"), ens0 = ensured.length;
    const sh = Show.create({ dir: () => dn, server: () => "", llm, send() {}, busy: () => null, used: () => false, warmDelayMs: 0 });
    const s0 = await sh.state();
    assert.equal(s0.cloud.brain, "none"); assert.equal(s0.cloud.nobrain, true); assert.equal(s0.cloud.current, "");
    const l0 = s0.prep.items.find((x) => x.key === "llm"); assert.match(l0.name, /还没接云端/); assert.equal(l0.required, false, "没接云端不挡着用（那一行写着怎么接）"); assert.match(l0.what, /邀请码加入捞捞/);
    sh.setActive(true); await new Promise((r) => setTimeout(r, 60));
    assert.equal(ensured.length, ens0, "打开对话页：不预热对话大模型");
    await assert.rejects(() => sh.send("你好"), /还没接上云端大脑/);
    assert.equal(ensured.length, ens0, "一句话也没让本机对话大模型开起来");
    sh.setActive(false); try { sh.shutdown(); } catch (e) {}
    ok("默认云端优先：没接云端也没选纯离线，不开本机对话大模型（打开页面不预热、发话也不开），说清楚怎么接");
  }

  // 8. 纯离线 + 显卡上常驻着看图引擎（2B）：对话大模型按剩下的显存放，不把 2B 挤到内存里（6G：2B 占 2.7G → 对话大模型 19/36 层在显卡）
  {
    const dn = path.join(tmp, "work", "fit"); fs.mkdirSync(dn, { recursive: true }); fs.writeFileSync(path.join(dn, "cloud.json"), JSON.stringify({ current: "local", offline: true }));
    let up = false; const specs = [];
    const llm2 = { ok: () => true, running: () => up, touch() {}, loadedGB: () => 3.3, ensure: async (spec) => { specs.push(spec); up = true; return `http://127.0.0.1:${llama.address().port}`; } };
    const eyesLlm = { running: () => true, loadedGB: () => 2.7, ensure: async () => "http://127.0.0.1:1", hasModel: () => true, prefetch: async () => {}, stop() {} };
    const sh = Show.create({ dir: () => dn, server: () => "", llm: llm2, eyesLlm, vram: () => 6, send() {}, busy: () => null, used: () => false, warmDelayMs: 100000 });
    await sh.send("你好");
    const sp = specs[0];
    assert.deepEqual([sp.ngl, sp.layers, !!sp.mmproj, !!sp.cpu], [19, 36, false, false], "6G：对话大模型 19/36 层在显卡、不带视觉组件（0.8G 留给 2B）：" + JSON.stringify({ ngl: sp.ngl, mm: !!sp.mmproj }));
    await sh.send("再说一句"); assert.ok(specs.every((x) => x.ngl === 19), "开着就照上次的放法（不跟着 2B 来回重启）");
    try { sh.shutdown(); } catch (e) {}
    ok("纯离线 + 常驻 2B：对话大模型按剩下的显存放（6G 上 19/36 层在显卡、不带视觉组件），开着就不改放法");
  }

  srv.close(); llama.close();
  console.log("成品展示：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

// 数字怎么念、听写常见的听错（不用起服务，单独核对）
{
  const S = require("../app/show");
  const a = require("assert");
  a.equal(S.speakNums("学号202501010101。"), "学号二零二五零一零一零一零一。");
  a.equal(S.speakNums("下周五是2026-11-27"), "下周五是二零二六年十一月二十七日");
  a.equal(S.speakNums("头35个、脚94只，2个答案"), "头三十五个、脚九十四只，两个答案");
  a.equal(S.speakNums("8:30 在301教室，正确率85.5%"), "八点三十分 在三零一教室，正确率百分之八十五点五");
  a.equal(S.speakNums("第11周"), "第十一周");
  a.equal(S.fixAsr("Pardon语言有什么用？C元呢？硬件城。"), "Python语言有什么用？C语言呢？硬件层。");
  a.equal(S.fixAsr("公元前"), "公元前", "不是 C 开头的不动");
  const TV = require("../app/teachervoice");
  // 挑参考：连在一起的几句凑到 3～10 秒、最接近 7 秒；中间停太久的不连；太短的、字太少的不要
  let pk = TV.pickRef([{ start: 0.5, end: 2, text: "大家好" }, { start: 2.2, end: 6.8, text: "今天我们来讲一元二次方程" }, { start: 7, end: 9.5, text: "先看第一题" }, { start: 14, end: 30, text: "很长很长的一句" }], 31);
  a.equal(pk.needText, false); a.equal(pk.text, "今天我们来讲一元二次方程先看第一题", "两句连起来 7.3 秒，比三句的 9 秒更接近 7 秒"); a.ok(pk.start >= 2 && pk.start < 2.2 && pk.end >= 9.5 && pk.end < 10);
  pk = TV.pickRef([{ start: 0, end: 1, text: "嗯" }, { start: 5, end: 9, text: "我们先把公式写出来" }], 12);
  a.equal(pk.text, "我们先把公式写出来"); a.ok(pk.start >= 4.8);
  pk = TV.pickRef([{ start: 0, end: 0, text: "同学们好今天讲方程" }], 6); a.equal(pk.needText, false); a.equal(pk.end, 6);
  pk = TV.pickRef([{ start: 0, end: 25, text: "一整段很长的话" }], 25); a.equal(pk.needText, true); a.equal(pk.end - pk.start, 8);
  console.log("✓ 老师的声音挑参考：几句连起来凑 3～10 秒、最接近 7 秒；停顿太久不连；整段不到 10 秒就整段用；挑不出来截 8 秒让老师填文字");
  console.log("✓ 数字：长编号、学号、年份、教室一位一位念，个数按数值念，日期时间百分数念对；听写常见的听错（Python、C语言、硬件层）改回来");
}
