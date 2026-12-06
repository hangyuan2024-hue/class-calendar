// AI 助手：流式回复、工具调用（标准的和写在正文里的）、一步步汇报、照片认公式、停下、没开 PPT 时的说法
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os");
const LLM = require("../core/llm");
const AG = require("../core/agent");
const ED = require("../core/pptedit");
const FAKE = require("./fake-llama");
const ok = (m) => console.log("✓ " + m);

(async () => {
  const port = 18000 + Math.floor(Math.random() * 900);
  const fake = await FAKE.start(port);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-"));
  const llm = LLM.create({ dir, exe: process.execPath, port, minBytes: 4 });
  await assert.rejects(llm.start(), /下载 AI 助手的模型/);
  fs.writeFileSync(path.join(dir, "Qwen3VL-4B-Instruct-Q4_K_M.gguf"), "GGUF....");
  fs.writeFileSync(path.join(dir, "mmproj-Qwen3VL-4B-Instruct-F16.gguf"), "GGUF....");
  assert.equal(llm.ready(), true);
  await llm.start(); assert.equal(llm.state().status, "ready");
  ok("模型：没下载时说清楚；下好了就能启动（已经在跑的直接用）");

  let deck = null;
  const ev = [];
  const ag = AG.create({ llm, deck: () => deck, onEvent: (e) => ev.push(e), fileName: () => "sample.pptx" });
  await ag.send("你好");
  assert.equal(ev.filter((e) => e.type === "delta").map((e) => e.text).join(""), "你好，我是捞捞。");
  assert.ok(ev.length > 3 && ev[ev.length - 1].type === "done");
  assert.match(fake.st.reqs[0].messages[0].content, /还没有打开 PPT/); assert.equal(fake.st.reqs[0].tools.length, AG.TOOLS.length);
  ok("对话：回复一小段一小段地流出来；系统提示里告诉模型有没有打开 PPT、带上全部工具");

  ev.length = 0;
  await ag.send("帮我加一页");
  const t1 = ev.filter((e) => e.type === "tool");
  assert.equal(t1[0].stage, "start"); assert.equal(t1[1].ok, false); assert.match(t1[1].result.error, /还没打开 PPT/);
  ok("没打开 PPT 时：工具报错，模型照实告诉老师");

  deck = await ED.load(fs.readFileSync(path.join(__dirname, "fixtures", "sample.pptx")));
  const n0 = (await deck.outline()).length;
  ev.length = 0;
  await ag.send("在第二页后面加一页小结");
  const tools = ev.filter((e) => e.type === "tool");
  assert.equal(tools[0].say, "在第 2 页后面加一页「小结」"); assert.equal(tools[1].ok, true); assert.equal(tools[1].changed, true);
  assert.equal((await deck.outline()).length, n0 + 1); assert.equal((await deck.outline())[2].title, "小结");
  const text = ev.filter((e) => e.type === "delta").map((e) => e.text).join("");
  assert.ok(text.includes("好的，我来加一页") && text.includes("加好了一页"));
  assert.equal(ev[ev.length - 1].changed, 1);
  ok("改 PPT：模型调用工具 → 真的加了一页 → 一步步汇报（开始、做完）→ 最后一句话总结");

  ev.length = 0;
  await ag.send("把这个公式插到第二页");
  const f = ev.filter((e) => e.type === "tool" && e.stage === "done")[0];
  assert.equal(f.name, "insert_formula"); assert.equal(f.ok, true); assert.equal((await deck.outline())[1].formulas, 1);
  ok("模型把工具调用写在正文里（<tool_call>…）也能认出来并执行");

  ev.length = 0;
  await ag.send("把第二页标题改一下");
  const names = ev.filter((e) => e.type === "tool" && e.stage === "done").map((e) => e.name);
  assert.deepStrictEqual(names, ["get_outline", "set_text"]);
  assert.equal((await deck.slide(2)).shapes[0].text[0], "冒泡排序（新）");
  ok("连着做好几步：先看大纲，再改标题");

  const o = await ag.ocr("data:image/jpeg;base64,AAAA");
  assert.equal(o.latex, "\\frac{a+b}{2}\\ge\\sqrt{ab}"); assert.equal(o.text, "(a+b)/2≥√(ab)");
  const lastReq = fake.st.reqs[fake.st.reqs.length - 1];
  assert.equal(lastReq.messages[1].content[0].type, "image_url");
  ok("照片认公式：图片发给模型，去掉 $$ 只要 LaTeX，带一行文字版给老师核对");

  ev.length = 0;
  const p = ag.send("说慢一点");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(ag.busy(), true);
  await assert.rejects(ag.send("再说"), /还没说完/);
  ag.stop();
  await p;
  assert.equal(ev[ev.length - 1].stopped, true); assert.equal(ag.busy(), false);
  ok("说到一半能停；一次只说一句");

  // 带图片的对话：只留最近一张图
  await ag.send("看看这张", ["data:image/png;base64,AAA"]);
  await ag.send("再看这张", ["data:image/png;base64,BBB"]);
  const req = fake.st.reqs[fake.st.reqs.length - 1];
  const imgs = req.messages.flatMap((m) => (Array.isArray(m.content) ? m.content.filter((c) => c.type === "image_url") : []));
  assert.equal(imgs.length, 1); assert.ok(imgs[0].image_url.url.endsWith("BBB"));
  ok("对话里有好几张图时只把最近一张发给模型（省内存、快）");

  // 接着以前的一段对话：记录放回去；工具调用和结果成对的留着，只剩半截的去掉；图片换成一句话
  {
    const ag = AG.create({ llm: { chat: async () => ({ content: "", tool_calls: [] }) }, deck: () => null, tools: [], system: "x" });
    const n = ag.load([
      { role: "user", content: [{ type: "image_url", image_url: { url: "data:x" } }, { type: "text", text: "看这张" }] },
      { role: "assistant", content: "", tool_calls: [{ id: "a", function: { name: "f", arguments: "{}" } }], reasoning_content: "想" },
      { role: "tool", tool_call_id: "a", content: "{}" },
      { role: "assistant", content: "答案", reasoning_content: "r" },
      { role: "user", content: "再来" },
      { role: "assistant", content: "做到一半", tool_calls: [{ id: "b", function: { name: "f", arguments: "{}" } }] },
      { role: "system", content: "不要" },
    ]);
    const h = ag.history();
    assert.equal(n, 6); assert.equal(h[0].content, "看这张");
    assert.equal(h[1].tool_calls[0].id, "a"); assert.equal(h[2].role, "tool"); assert.equal(h[3].reasoning_content, "r");
    assert.deepEqual(h[5], { role: "assistant", content: "做到一半" });
    assert.ok(!h.some((m) => m.role === "system"));
  }
  ok("接着以前的对话聊：记录放回去，半截的工具调用去掉，图片换成一句话");

  // 电脑这边编了工具名（pc_keyboard、pc_screenshot、pc_input…）：按意思和参数换成真的，告诉它真名；对不上的照样说有哪些
  {
    const got = [], mk = (name) => ({ name, desc: name, params: {}, run: async (a) => { got.push([name, a]); return { ok: true }; } });
    const tools = ["pc_keys", "pc_type", "pc_click", "pc_see", "pc_look", "pc_find", "pc_scroll"].map(mk);
    const calls = [["pc_keyboard", { keys: "ctrl+a" }], ["pc_keyboard", { text: "你好" }], ["pc_press_key", { key: "enter" }], ["pc_screenshot", {}], ["pc_input_text", { content: "abc", into: "搜索" }], ["pc_teleport", {}]];
    let k = 0; const ev = [];
    const ag = AG.create({ llm: { start: async () => {}, chat: async () => (k++ === 0 ? { content: "", tool_calls: calls.map(([n2, a], i) => ({ id: "c" + i, function: { name: n2, arguments: JSON.stringify(a) } })) } : { content: "好了", tool_calls: [] }) }, deck: () => null, tools, system: "s", onEvent: (e) => ev.push(e), pick: () => new Set(tools.map((t) => t.name)) });
    await ag.send("全选");
    assert.deepEqual(got.map((g) => g[0]), ["pc_keys", "pc_type", "pc_keys", "pc_look", "pc_type"]);
    assert.deepEqual(got[0][1], { keys: "ctrl+a" }); assert.deepEqual(got[1][1], { text: "你好" }); assert.deepEqual(got[2][1], { keys: "enter" }); assert.deepEqual(got[4][1], { text: "abc", into: "搜索" });
    const done = ev.filter((e) => e.type === "tool" && e.stage === "done");
    assert.ok(done[0].ok && /当成「pc_keys」/.test(done[0].result.note), "告诉它真名：" + JSON.stringify(done[0].result));
    assert.equal(done[5].ok, false); assert.match(done[5].result.error, /没有「pc_teleport」/); assert.match(done[5].result.error, /pc_keys/);
  }
  ok("编了电脑工具名（pc_keyboard → pc_keys / pc_type，pc_screenshot → pc_look）：按意思和参数换成真的并告诉它真名，对不上的列出能用的");

  // 不再「一口气做了 10 步，先停一下」：还在往前走就接着做；原地打转 / 连着出错才停下说清楚
  {
    const mkAg = (plan, tools) => { let k = 0; const ev = []; const ag = AG.create({ llm: { start: async () => {}, chat: async () => { const c = plan(k++); return c ? { content: "", tool_calls: [{ id: "t" + k, function: { name: c[0], arguments: JSON.stringify(c[1]) } }] } : { content: "做完了", tool_calls: [] }; } }, deck: () => null, tools, system: "s", onEvent: (e) => ev.push(e), maxRounds: 10, pick: () => new Set(tools.map((t) => t.name)) }); return { ag, ev, n: () => k }; };
    let pos = 0;
    const tools = [{ name: "pc_keys", desc: "k", params: {}, run: async (a) => ({ ok: true, keys: a.keys, after: "做完以后屏幕上的字和按钮没变" }) }, { name: "pc_click", desc: "c", params: {}, run: async () => ({ ok: true, changed: false, note: "点了，屏幕没变" }) }, { name: "pc_type", desc: "t", params: {}, run: async () => { throw new Error("找不到输入框"); } }];
    // 一直按 ↓（结果每次都一样「没变」，但这是在往下走）：做到 7 次都不停；同样成功的结果连着 8 次才算打转
    const A = mkAg((k) => (k < 7 ? ["pc_keys", { keys: "down" }] : k < 25 ? ["pc_keys", { keys: "down", n: k }] : null), tools); await A.ag.send("往下翻 25 行");
    const d1 = A.ev.filter((e) => e.type === "done"); assert.equal(d1.length, 1); assert.ok(!d1[0].note && !d1[0].stuck, "一直有进展：不停下问，做完为止：" + JSON.stringify(d1[0])); assert.equal(A.n(), 26);
    const B = mkAg((k) => (k < 30 ? ["pc_click", { x: 0.5, y: 0.5 }] : null), tools); await B.ag.send("点那里");
    const d2 = B.ev.filter((e) => e.type === "done").pop(); assert.ok(d2.stuck && /没有进展/.test(d2.note), JSON.stringify(d2)); assert.equal(B.n(), 3, "同一个动作同一个结果第 3 次就停");
    const C = mkAg((k) => (k < 30 ? ["pc_type", { text: "第" + k + "次" }] : null), tools); await C.ag.send("打字");
    const d3 = C.ev.filter((e) => e.type === "done").pop(); assert.ok(d3.stuck && /没做成/.test(d3.note), JSON.stringify(d3)); assert.equal(C.n(), 4);
    const D = mkAg((k) => (k < 30 ? ["pc_keys", { keys: "down" }] : null), tools); await D.ag.send("一直按");
    const d4 = D.ev.filter((e) => e.type === "done").pop(); assert.ok(d4.stuck && D.n() === 8, "同样成功的结果连着 8 次：停下 " + D.n());
  }
  ok("不再做 10 步就停下问：有进展做到完（25 步）；同一个动作没成（没变、出错）3 次、连着 4 次出错、同样成功的结果连着 8 次才停下说明");

  fake.close(); llm.stop();
  console.log("AI 助手：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
