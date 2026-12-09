// 本机看图引擎（app/eyes.js）：按显卡挑模型、单独开（不重启对话大模型）、借用、缩图、热身、「先看后想」（同一张图只看一次），
//   以及对话里带图时怎么走（core/cloud.js 的 wrap）
const assert = require("assert"), http = require("http"), path = require("path"), fs = require("fs");
const R = path.join(__dirname, "..");
for (const f of ["chat.js", "cloud.js"]) { try { fs.copyFileSync(path.join(R, "..", "pptassist", "core", f), path.join(R, "app", "ppt", f)); } catch (e) {} }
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
  const big = { main: { name: "Qwen3VL-4B-Instruct-Q4_K_M.gguf" }, mmproj: { name: "mmproj-Qwen3VL-4B-Instruct-F16.gguf" } };

  // ---------- 1. 按显卡挑 ----------
  const mk = (x) => E.create({ llm: (x && x.llm) || fakeLlm, big, ...x });
  assert.deepEqual([mk({ vram: () => 0 }).pick()].map((t) => [t.key, t.cpu]), [["4b", true]], "没独显：4B 放 CPU");
  assert.deepEqual([mk({ vram: () => 8, mainGB: () => 0 }).pick()].map((t) => [t.key, t.cpu]), [["4b", false]], "8G、对话走云端（本机没开大模型）：4B 放显卡");
  { const t = mk({ vram: () => 8, mainGB: () => 3.9 }).pick(); assert.deepEqual([t.key, t.cpu, t.ngl, t.layers], ["4b", false, 19, 36], "8G、对话 4B 没带视觉（剩 3.3G）：4B 放得下几层放几层：" + JSON.stringify(t)); }
  assert.equal(mk({ vram: () => 8, mainGB: () => 6.2, canShare: () => true }).pick().key, "share", "8G 被 8B 占满：借对话大模型（换成带视觉的 4B）");
  assert.deepEqual([mk({ vram: () => 8, mainGB: () => 6.2, canShare: () => false }).pick()].map((t) => [t.key, t.cpu]), [["4b", true]], "借不了、显卡只剩 1G：4B 放 CPU");
  assert.ok([mk({}), mk({ vram: () => 16 })].every((e) => [e.pick()].concat([0, 4, 8, 16].map((v) => mk({ vram: () => v }).pick())).every((t) => /4B/.test(t.main.name))), "只有一个看图模型：都是 4B");
  assert.equal(mk({ vram: () => 16, mainGB: () => 6.2 }).pick().key, "4b", "16G：8B 对话 + 4B 看图都放显卡");
  assert.ok(mk({ vram: () => 16, forceCpu: () => true }).pick().cpu, "在算训练任务：看图让出显卡");
  ok("只有一个看图模型（4B，和对话大模型同一个文件）：没独显放 CPU；对话走云端整个放显卡；剩 3.3G 放 19/36 层；被 8B 占满就借对话大模型；在训练时放 CPU");

  // ---------- 2. 单独开、热身、缩图、限 token ----------
  const resized = [];
  const eyes = mk({ vram: () => 8, mainGB: () => 3.9, resize: (u, edge) => { resized.push(edge); return u + "#" + edge; } });
  await eyes.warm();
  assert.equal(specs.length, 1); const sp = specs[0];
  assert.equal(sp.name, "Qwen3VL-4B-Instruct-Q4_K_M.gguf"); assert.equal(sp.mmproj.name, "mmproj-Qwen3VL-4B-Instruct-F16.gguf");
  assert.deepEqual(sp.extra, ["--image-max-tokens", "1024"]); assert.equal(sp.ctx, 8192); assert.equal(sp.cpu, false); assert.equal(sp.ngl, 19);
  assert.match(JSON.stringify(srv.reqs[0].messages), /这是什么颜色/, "开好以后先看一张小图热身");
  const n0 = srv.reqs.length;
  await eyes.warm(); assert.equal(specs.length, 1, "开着就不重开");
  let t = await eyes.look(["data:image/png;base64,AAA"], "看看屏幕上有什么");
  assert.match(t, /记事本/);
  const q = srv.reqs[n0];
  assert.deepEqual(resized, [1280], "先缩到长边 1280"); assert.equal(imgs(q)[0], "data:image/png;base64,AAA#1280");
  assert.deepEqual(q.chat_template_kwargs, { enable_thinking: false }); assert.ok(q.max_tokens <= 900);
  await eyes.look(["data:image/png;base64,BBB"], "抄题", { detail: true }); assert.equal(resized.at(-1), 1600, "细看：1600");
  assert.ok(eyes.info().running && eyes.info().tier.key === "4b");
  ok("单独开看图引擎（4B + 视觉组件，前 19 层放显卡，一张图最多 1024 个 token），开好先热身；开着不重开；图先缩小；不让它想（直接看）");

  // 第一次用(没下载):自动下,并在对话里明确提示"正在下载"(不静默)
  {
    let have = false; const notes = [];
    const dlLlm = { ensure: async () => { have = true; return srv.url; }, running: () => have, stop: () => { have = false; }, hasModel: () => have, prefetch: async () => {} };
    const e2 = mk({ vram: () => 8, mainGB: () => 3.9, llm: dlLlm, onNote: (m) => notes.push(m) });
    assert.equal(e2.ready(), false, "还没下载");
    await e2.warm();
    assert.ok(notes.some((m) => /第一次用看图/.test(m) && /下载/.test(m) && /3\.3G/.test(m)), "下载前明确告诉老师在下载:" + JSON.stringify(notes));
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

  // ---------- 4. 借用对话大模型（它自己带着视觉组件）----------
  const srv2 = await fakeServer("借来的眼睛看到了");
  const specs2 = specs.length;
  const eyesB = mk({ vram: () => 8, shared: () => srv2.url });
  assert.equal(await eyesB.look(["data:image/png;base64,C"], "看"), "借来的眼睛看到了");
  assert.equal(specs.length, specs2, "借用：不另外开"); assert.equal(srv2.reqs.length, 1);
  // 被 8B 占满：换成带视觉的 4B 一次，以后都借它
  let shared = null, shares = 0;
  const eyesS = mk({ vram: () => 8, mainGB: () => 6.2, canShare: () => true, shared: () => shared, doShare: async () => { shares++; shared = srv2.url; } });
  assert.equal(await eyesS.look(["data:image/png;base64,D"], "看"), "借来的眼睛看到了");
  await eyesS.look(["data:image/png;base64,E"], "看");
  assert.equal(shares, 1, "只换一次"); assert.equal(specs.length, specs2, "不另外开");
  ok("对话大模型自己带视觉组件：直接借用，不另外开；被 8B 占满：换成带视觉的 4B 一次，以后都借它");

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
  assert.ok(!/Qwen3VL-2B/.test(read("app/eyes.js") + read("app/show.js")), "不再有第二个看图模型（2B）");
  ok("接线：开第二个 llama-server（18300）给看图；有看图引擎时看图不再重启对话大模型；往对话框里放图片就热身；打包带上");
  srv.s.close(); srv2.s.close();
  console.log("看图引擎：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
