// 本机看图引擎（app/eyes.js）：只有一个看图模型 GUI-Owl-1.5-2B（认界面的，下不来退回 Qwen3-VL-2B；6G 显卡整个放得下）、按显卡挑怎么放、单独开（不重启对话大模型、不借它）、缩图、热身、「先看后想」（同一张图只看一次），
//   以及对话里带图时怎么走（core/cloud.js 的 wrap）
const assert = require("assert"), http = require("http"), path = require("path"), fs = require("fs");
const R = path.join(__dirname, "..");
for (const f of ["chat.js", "cloud.js", "gca-actor.js"]) { try { fs.copyFileSync(path.join(R, "..", "pptassist", "core", f), path.join(R, "app", "ppt", f)); } catch (e) {} }
const E = require("../app/eyes");
const CLOUD = require("../app/ppt/cloud");
const ok = (m) => console.log("✓ " + m);

// 假的 llama-server：记下每个请求，按 SSE 流回答
function fakeServer(answer) {
  const reqs = [];
  return new Promise((r) => {
    const s = http.createServer((q, res) => {
      let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => {
        const j = JSON.parse(b); reqs.push(j);
        const text = typeof answer === "function" ? answer(j) : answer;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`); res.end("data: [DONE]\n\n");
      });
    });
    s.listen(0, "127.0.0.1", () => r({ s, url: `http://127.0.0.1:${s.address().port}`, reqs }));
  });
}
const imgs = (m) => m.messages.flatMap((x) => (Array.isArray(x.content) ? x.content.filter((c) => c.type === "image_url").map((c) => c.image_url.url) : []));

(async () => {
  const srv = await fakeServer((j) => (JSON.stringify(j.messages).includes("这是什么颜色") ? "橙" : "屏幕上是记事本，写着：$x^2+1=5$，求 x"));
  const specs = [];
  let running = false;
  const fakeLlm = { ensure: async (spec) => { specs.push(spec); running = true; return srv.url; }, running: () => running, stop: () => { running = false; }, hasModel: () => true, prefetch: async (s) => specs.push({ prefetch: s.name }) };

  // ---------- 1. 按显卡挑怎么放（只有 2B 一个） ----------
  const mk = (x) => E.create({ llm: (x && x.llm) || fakeLlm, ...x });
  assert.deepEqual([mk({ vram: () => 0 }).pick()].map((t) => [t.key, t.cpu]), [["gui2b", true]], "没独显：2B 放 CPU");
  assert.deepEqual([mk({ vram: () => 6, mainGB: () => 0 }).pick()].map((t) => [t.key, t.cpu, t.ngl]), [["gui2b", false, undefined]], "6G（3060）、对话走云端：2B 整个放显卡");
  assert.deepEqual([mk({ vram: () => 6, mainGB: () => 3.3 }).pick()].map((t) => [t.key, t.cpu, t.ngl]), [["gui2b", false, 12]], "6G、本机对话大模型开着（4B 不带视觉，3.3G）：剩 1.9G，2B 放得下几层放几层（12/28）");
  assert.deepEqual([mk({ vram: () => 8, mainGB: () => 3.3 }).pick()].map((t) => [t.key, t.cpu, t.ngl]), [["gui2b", false, undefined]], "8G、本机对话 4B：2B 整个放显卡");
  assert.deepEqual([mk({ vram: () => 6, mainGB: () => 4.2 }).pick()].map((t) => [t.key, t.cpu]), [["gui2b", true]], "显卡只剩 1G：放 CPU");
  assert.ok([0, 4, 6, 8, 16].map((v) => mk({ vram: () => v }).pick()).every((t) => t.main.name === "GUI-Owl-1.5-2B-Instruct.Q4_K_M.gguf" && t.mmproj.name === "GUI-Owl-1.5-2B-Instruct.mmproj-f16.gguf" && /mradermacher\/GUI-Owl-1\.5-2B-Instruct-GGUF/.test(t.main.urls[1])), "只有一个看图模型：认界面的 GUI-Owl-1.5-2B（和 Qwen3-VL-2B 同架构、同大小）");
  {
    // 老用户升级：只下过 Qwen3-VL-2B → 先用它（不耽误），后台把 GUI-Owl 下好
    const pf = []; const oldLlm = { ...fakeLlm, hasModel: (sp) => /Qwen3VL-2B/.test(sp.name), prefetch: async (sp) => { pf.push(sp.name); } };
    const t0 = mk({ vram: () => 6, llm: oldLlm }).pick();
    assert.ok(t0.key === "2b" && t0.main.name === "Qwen3VL-2B-Instruct-Q4_K_M.gguf", "只下过 Qwen3-VL-2B：先用它");
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(pf.includes("GUI-Owl-1.5-2B-Instruct.Q4_K_M.gguf") && pf.includes("GUI-Owl-1.5-2B-Instruct.mmproj-f16.gguf"), "后台下 GUI-Owl：" + JSON.stringify(pf));
    // GUI-Owl 起不来 / 下不来：退回 Qwen3-VL-2B
    const tried = []; const badLlm = { ...fakeLlm, ensure: async (sp) => { tried.push(sp.name); if (/GUI-Owl/.test(sp.name)) throw new Error("镜像上没有"); running = true; return srv.url; } };
    const e3 = mk({ vram: () => 6, llm: badLlm }); await e3.warm();
    assert.deepEqual(tried, ["GUI-Owl-1.5-2B-Instruct.Q4_K_M.gguf", "Qwen3VL-2B-Instruct-Q4_K_M.gguf"], "GUI-Owl 没准备成：换回 Qwen3-VL-2B");
    assert.strictEqual(e3.info().tier.key, "2b"); e3.stop(); running = false;
    // 本机眼手要带系统提示（computer_use 工具说明）
    const n1 = srv.reqs.length; const e4 = mk({ vram: () => 6 }); await e4.look(["data:image/png;base64,SYS"], "The user query: 点搜索框", { system: "# Tools computer_use" });
    const last = srv.reqs[srv.reqs.length - 1];
    assert.ok(srv.reqs.length > n1 && last.messages[0].role === "system" && /computer_use/.test(last.messages[0].content), "look 带上系统提示");
    e4.stop(); running = false;
    ok("老用户只下过 Qwen3-VL-2B：先用它、后台下 GUI-Owl；GUI-Owl 下不来 / 起不来退回 Qwen3-VL-2B；本机眼手的提问带 computer_use 系统提示");
  }

  assert.ok(mk({ vram: () => 16, forceCpu: () => true }).pick().cpu, "在算训练任务：看图让出显卡");
  assert.ok(!mk({ vram: () => 8, shared: () => "http://x", canShare: () => true }).pick().key.includes("share"), "不借对话大模型（4B）看图，也不让它为了看图重启");
  ok("只有一个看图模型（GUI-Owl-1.5-2B，认界面的）：6G 显卡对话走云端时整个放显卡；本机对话大模型开着时放得下几层放几层；只剩 1G 放 CPU；在训练时放 CPU；不借对话大模型");

  // ---------- 2. 单独开、热身、缩图、限 token ----------
  const resized = [];
  const eyes = mk({ vram: () => 6, mainGB: () => 3.3, resize: (u, edge) => { resized.push(edge); return u + "#" + edge; } });
  specs.length = 0;
  await eyes.warm();
  assert.equal(specs.length, 1); const sp = specs[0];
  assert.equal(sp.name, "GUI-Owl-1.5-2B-Instruct.Q4_K_M.gguf"); assert.equal(sp.mmproj.name, "GUI-Owl-1.5-2B-Instruct.mmproj-f16.gguf");
  assert.deepEqual(sp.extra, ["--image-max-tokens", "1024"]); assert.equal(sp.ctx, 6144, "上下文 6144（一问约 3000 个 token，用不满 8192，省 0.23G 显存）"); assert.equal(sp.cpu, false); assert.equal(sp.ngl, 12); assert.ok(!sp.lora, "不挂 4B 的眼力 LoRA");
  assert.match(JSON.stringify(srv.reqs[0].messages), /这是什么颜色/, "开好以后先看一张小图热身");
  const n0 = srv.reqs.length;
  await eyes.warm(); assert.equal(specs.length, 1, "开着就不重开");
  let t = await eyes.look(["data:image/png;base64,AAA"], "看看屏幕上有什么");
  assert.match(t, /记事本/);
  const q = srv.reqs[n0];
  assert.deepEqual(resized, [1280], "先缩到长边 1280"); assert.equal(imgs(q)[0], "data:image/png;base64,AAA#1280");
  assert.deepEqual(q.chat_template_kwargs, { enable_thinking: false }); assert.ok(q.max_tokens <= 900);
  await eyes.look(["data:image/png;base64,BBB"], "抄题", { detail: true }); assert.equal(resized.at(-1), 1600, "细看：1600");
  assert.ok(eyes.info().running && eyes.info().tier.key === "gui2b" && eyes.info().tier.ngl === 12);
  ok("单独开看图引擎（2B + 视觉组件，6G 显卡上对话大模型开着时前 12 层放显卡，一张图最多 1024 个 token），开好先热身；开着不重开；图先缩小；不让它想（直接看）");

  // 第一次用(没下载):自动下,并在对话里明确提示"正在下载"(不静默)
  {
    let have = false; const notes = [];
    const dlLlm = { ensure: async () => { have = true; return srv.url; }, running: () => have, stop: () => { have = false; }, hasModel: () => have, prefetch: async () => {} };
    const e2 = mk({ vram: () => 6, mainGB: () => 0, llm: dlLlm, onNote: (m) => notes.push(m) });
    assert.equal(e2.ready(), false, "还没下载");
    await e2.warm();
    assert.ok(notes.some((m) => /第一次用看图/.test(m) && /下载/.test(m) && /1\.9G/.test(m) && /GUI-Owl-1\.5-2B/.test(m)), "下载前明确告诉老师在下载:" + JSON.stringify(notes));
    assert.ok(e2.ready(), "下完就能用");
    notes.length = 0; await e2.warm(); assert.ok(!notes.some((m) => /正在下载|第一次/.test(m)), "下过了不再提示下载");
    ok("第一次用看图会自动下载,并在对话里明确提示(不静默卡住);下过就不再提示");
  }

  // ---------- 3. 先看后想：图换成文字，同一张图只看一次 ----------
  const before = srv.reqs.length;
  const ms = [{ role: "system", content: "你是捞小智" }, { role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,QQQ" } }, { type: "text", text: "这道题怎么做？" }] }];
  const d1 = await eyes.describe(ms);
  assert.equal(d1[0], ms[0], "没图的不动");
  assert.equal(typeof d1[1].content, "string");
  assert.ok(d1[1].content.startsWith("这道题怎么做？") && d1[1].content.includes("$x^2+1=5$") && d1[1].content.includes("图片本身你看不到"), d1[1].content);
  assert.match(JSON.stringify(srv.reqs.at(-1).messages), /这道题怎么做/, "按对方的问题去看");
  assert.match(JSON.stringify(srv.reqs.at(-1).messages), /原文照抄/);
  assert.equal(resized.at(-1), 1600, "问题里有「题」：细看");
  assert.ok(Array.isArray(ms[1].content), "原来的 messages 没被改");
  const d2 = await eyes.describe([...ms, { role: "assistant", content: "x=±2" }, { role: "user", content: "那 x 是负数呢" }]);
  assert.equal(srv.reqs.length, before + 1, "同一张图只看一次（下一句不再看）");
  assert.match(d2[1].content, /\$x\^2\+1=5\$/);
  ok("先看后想：图换成看到的文字（按问题看、题目原文照抄），交给对话大脑；同一张图只看一次；不改原来的对话");

  // ---------- 3b. 专模专用：对话里的照片先交给云端看（via），2B 不跟操作电脑抢；云端没看成才让 2B 看 ----------
  {
    const n0 = srv.reqs.length, seenBy = [];
    const pic = [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,PPP" } }, { type: "text", text: "这张照片里是什么" }] }];
    const dc = await eyes.describe(pic, null, { via: async (imgs, p) => { seenBy.push([imgs.length, /眼睛/.test(p)]); return "云端看到：一只猫"; } });
    assert.match(dc[0].content, /云端看到：一只猫/); assert.equal(srv.reqs.length, n0, "云端看成了：2B 一下都没看"); assert.equal(eyes.lastVia(), "cloud");
    assert.deepEqual(seenBy, [[1, true]], "交给云端的是同一个「眼睛」提示");
    const dl = await eyes.describe([{ ...pic[0], content: [{ type: "image_url", image_url: { url: "data:image/png;base64,QQ2" } }, { type: "text", text: "看看" }] }], null, { via: async () => { throw new Error("云端限流"); } });
    assert.match(dl[0].content, /记事本/); assert.equal(srv.reqs.length, n0 + 1, "云端没看成：2B 兜底"); assert.equal(eyes.lastVia(), "local");
    assert.equal(eyes.dedicated, true, "告诉调度：本机看图模型是专用动作小模型");
    ok("专模专用：对话里的照片先交给云端看图模型写成文字，2B 不跟操作电脑抢；云端没看成才让 2B 看");
  }

  // ---------- 3c. 常驻、动作 LoRA ----------
  {
    assert.equal(eyes.info().resident, true, "默认常驻（不因为没人用就关）");
    const sp0 = specs.length;
    assert.ok(!mk({ vram: () => 6, mainGB: () => 0, actLora: () => "/data/动作小脑/act-lora.gguf" }).pick().lora, "动作 LoRA 是在 Qwen3-VL-2B 上练的：GUI-Owl 不挂");
    const eL = mk({ vram: () => 6, mainGB: () => 0, model: "qwen", actLora: () => "/data/动作小脑/act-lora.gguf" });
    assert.equal(eL.pick().lora, "/data/动作小脑/act-lora.gguf");
    running = false; await eL.warm(); const spL = specs[sp0];
    assert.equal(spL.lora, "/data/动作小脑/act-lora.gguf", "有动作 LoRA 就挂上"); assert.equal(spL.name, "Qwen3VL-2B-Instruct-Q4_K_M.gguf");
    assert.equal(eL.info().tier.lora, true);
    assert.ok(!mk({ vram: () => 6, actLora: () => null }).pick().lora, "没有就不挂");
    ok("看图引擎常驻；照练兵采集的真实轨迹蒸馏出来的动作 LoRA（只配 Qwen3-VL-2B）：用 Qwen 时有就挂上，GUI-Owl 不挂");
  }

  // ---------- 3d. 本机眼手的回答走真的接收链路（chat.js 会把 <tool_call> 挑出去，llama-server --jinja 也会）：拼回来、解析得了 ----------
  {
    const ACTOR = require("../app/ppt/gca-actor");
    const TC = '<tool_call>\n{"name": "computer_use", "arguments": {"action": "left_click", "coordinate": [512, 300]}}\n</tool_call>';
    const modes = {
      text: (res) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Action: 点搜索框\n" + TC } }] })}\n\n`),
      split: (res) => { res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "Action: 点搜索框\n" } }] })}\n\n`); res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c0", function: { name: "computer_use", arguments: '{"action":"left_click",' } }] } }] })}\n\n`); res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"coordinate":[512,300]}' } }] } }] })}\n\n`); },
      think: (res) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: "搜索框在顶部中间。" + TC } }] })}\n\n`),
    };
    let mode = "text";
    const s3 = await new Promise((r) => { const s = http.createServer((q, res) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { res.writeHead(200, { "Content-Type": "text/event-stream" }); if (JSON.stringify(JSON.parse(b).messages).includes("这是什么颜色")) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "橙" } }] })}\n\n`); else modes[mode](res); res.end("data: [DONE]\n\n"); }); }); s.listen(0, "127.0.0.1", () => r({ s, url: `http://127.0.0.1:${s.address().port}` })); });
    let on = false; const L3 = { ensure: async () => { on = true; return s3.url; }, running: () => on, stop: () => { on = false; }, hasModel: () => true, prefetch: async () => {} };
    const e5 = E.create({ llm: L3, vram: () => 6 });
    for (const m of Object.keys(modes)) {
      mode = m;
      const txt = await e5.look(["data:image/png;base64,AAA"], "The user query: 点击顶部的搜索框", { system: ACTOR.SYSTEM, actor: true, temperature: 0, maxTokens: 400 });
      const pr = ACTOR.parse(txt);
      assert.ok(pr.ok && pr.do === "click" && pr.at.x === 512 && pr.at.y === 300, m + "：" + JSON.stringify({ txt, pr }));
    }
    e5.stop(); s3.s.close();
    ok("本机眼手的回答走真的接收链路：<tool_call> 留在正文、被挑进 tool_calls、写在思考里，三种都能拼回来解析出「点 (512,300)」");
  }

  const srv2 = await fakeServer("不该问到这里");
  // ---------- 5. 对话里带图怎么走（core/cloud.js wrap）----------
  const cloudSeen = [], localSeen = [], eyeCalls = [];
  const cloud = { active: () => true, start: async () => {}, chat: (m) => { cloudSeen.push(m); const p = Promise.resolve({ content: "云端答：x=±2", tool_calls: [] }); p.abort = () => {}; return p; } };
  const local = { start: async () => {}, chat: (m, opt) => { localSeen.push({ m, opt }); const p = Promise.resolve({ content: "本机答", tool_calls: [] }); p.abort = () => {}; return p; } };
  const fakeEyes = { chat: async (m, opt) => { eyeCalls.push(["chat", opt.mode]); return { content: '{"layout":"bullets","title":"x"}', tool_calls: [] }; }, look: async () => { eyeCalls.push(["look"]); return "看到了"; }, warm: async () => eyeCalls.push(["warm"]) };
  let describeMode = "text";
  const w = CLOUD.wrap(local, cloud, { eyes: fakeEyes, describe: async (m) => (describeMode === "text" ? eyes.describe(m) : null) });
  let r = await w.chat(ms, {});
  assert.equal(r.content, "云端答：x=±2");
  assert.ok(!JSON.stringify(cloudSeen.at(-1)).includes("image_url") && JSON.stringify(cloudSeen.at(-1)).includes("x^2+1=5"), "云端拿到的是看到的文字，不是图");
  assert.equal(localSeen.length, 0, "没去重启 / 叫本机对话大模型");
  r = await w.chat([{ role: "user", content: [{ type: "image_url", image_url: { url: "x" } }, { type: "text", text: "还原成一页" }] }], { mode: "eyes" });
  assert.deepEqual(eyeCalls.at(-1), ["chat", "eyes"], "要原样看图的（还原 PPT、认公仔）：直接交给看图引擎");
  assert.equal(await w.look(["x"], "看"), "看到了"); assert.deepEqual(eyeCalls.at(-1), ["look"]);
  await w.start({ eyes: true }); assert.deepEqual(eyeCalls.at(-1), ["warm"], "start({eyes}) 只开看图引擎");
  describeMode = "none";   // 本机对话大模型自己能看图：原样给它
  const cloudOff = { ...cloud, active: () => false };
  const w2 = CLOUD.wrap(local, cloudOff, { eyes: fakeEyes, describe: async () => null });
  await w2.chat(ms, {}); assert.ok(JSON.stringify(localSeen.at(-1).m).includes("image_url"), "本机大模型带着视觉组件：原样给它看");
  ok("对话里带图：先看后想（云端拿到文字），不重启本机大模型；还原 PPT 这种原样交给看图引擎；本机大模型自己能看图就原样给它");

  // 接线
  const read = (f) => fs.readFileSync(path.join(R, f), "utf8");
  for (const f of ["app/service.js"]) { assert.ok(/port: 18300/.test(read(f)) && /llm, eyesLlm,/.test(read(f)) && /showEyesWarm/.test(read(f)), f); }
  assert.ok(/eyes: eyesE,/.test(read("app/show.js")) && /if \(opt && opt\.eyes && !eyesE\) eyes = true/.test(read("app/show.js")));
  assert.ok(JSON.parse(read("package.json")).build.files.includes("app/**") && fs.existsSync(path.join(R, "app", "eyes.js")));
  assert.ok(/eyesWarm\(\)/.test(read("app/renderer/show.js")));
  assert.ok(!/shScreen|captureScreen/.test(read("app/renderer/show.js") + read("app/renderer/index.html") + read("app/show.js") + read("app/main.js")), "「看屏幕」开关去掉了（看屏幕走权限：模拟鼠标键盘操作电脑）");
  assert.ok(!/Qwen3VL-4B/.test(read("app/eyes.js")) && /shared|canShare|doShare/.test(read("app/eyes.js")) === false, "看图引擎里没有 4B、不借对话大模型");
  assert.ok(/>= \(eyesE \? 10 : 6\)/.test(read("app/show.js")), "有单独的 2B 看图引擎时，6G、8G 显卡上对话大模型不带视觉组件（0.8G 留给 2B）");
  { const sj = read("app/show.js");
    assert.ok(/cloudFirst: true/.test(sj), "对话、拆任务默认走云端大脑");
    assert.ok(/setTimeout\(o\.prewarmChat \? prewarm : eyesResident/.test(sj), "打开对话页：常驻 2B，不预热对话大模型");
    assert.ok(/if \(warming \|\| !offlineOn\(\)\) return;/.test(sj), "对话大模型只在纯离线模式开");
    assert.ok(/fitMain\(spec, big\)/.test(sj) && /eyesGB\(\)/.test(sj), "纯离线时对话大模型按 2B 剩下的显存放");
    assert.ok(/actLora:/.test(sj) && /brainName:/.test(sj), "动作 LoRA 挂载点、练习记录记下是哪个模型出的动作"); }
  ok("接线：开第二个 llama-server（18300）给看图；有看图引擎时看图不再重启对话大模型；往对话框里放图片就热身；打包带上");
  srv.s.close(); srv2.s.close();
  console.log("看图引擎：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
