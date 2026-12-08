// pc_task：大模型只写字典语（lg.dict/1），本机用世界引擎（视频流）实时看，本地视觉语言模型认「是哪一个」，照着做、按世界核对
//   （core/world-eye.js、core/vlm-brain.js、core/lgd-*.js、core/pc.js）。测试里的模型是假的（照着假桌面认），只测执行器和对接：
//   1. 真酷狗那样的搜索框 + 多首同名的「晴天」：给大模型那一页里的例子原样跑——点的是框不是放大镜、放对那一首、在放音乐才算
//   2. 同一屏同一句话只问一次模型（鼠标不在同名的几首之间来回跑）
//   3. 不认模拟点击的软件：点了没反应，投进窗口再点一次，成了记进这个软件的经验
//   4. 「暂无音源」弹窗：软件有反应（弹出一块）就不再点第二下，「做 [关掉这个弹窗]」交给模型
//   5. 模型没装照实说（NO_MODEL）；字典语写错不动手；模型那一面只剩 pc_task
//   6. 模型的回答格式（UI-TARS / Qwen3-VL / Qwen2.5-VL）；Qwen2.5-VL 的像素坐标从头到尾点一次
//   7. 本机认字小模型（PP-OCRv5）的前后处理
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const PC = require("../core/pc"), FD = require("./fake-desktop");
const ok = (m) => console.log("✓ " + m);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "task-"));
const DUPS = [["晴天", "刘瑞琦", "晴天", "04:20"], ["晴天", "魏如萱", "晴天", "03:58"], ["晴天 (Live)", "周杰伦", "地表最强", "04:40"]];
const VLMB = require("../core/vlm-brain");
// 测试用的「假模型」：真的是本地视觉语言模型（UI-TARS-2B / Qwen-VL）看截图认。这里照着假桌面画的东西按描述里的几个词认，
//   按 UI-TARS 的格式回答（Action: click(start_box='(x,y)')，坐标 0～1000），只为测执行器和对接——不代表真模型认得准不准
function fakeVlm(d) {
  const asked = [];
  const fn = async (imgs, prompt) => {
    asked.push(prompt);
    const ins = (prompt.split("## User Instruction")[1] || prompt).split("## Action History")[0];
    const L = d.layout(), W = d.W, H = d.H, tw = (w) => (w.kind === "text" ? d.textW(w.text, w.size) : w.w), th = (w) => (w.kind === "text" ? w.size : w.h);
    const box = (name, w, fx = 0.5) => `Thought: 找到了。\nAction: ${name}(start_box='(${Math.round(((w.x + tw(w) * fx) / W) * 1000)},${Math.round(((w.y + th(w) / 2) / H) * 1000)})')`;
    const verb = /^\s*双击/.test(ins) ? "left_double" : /^\s*右键/.test(ins) ? "right_single" : "click";
    if (/关掉.*弹窗/.test(ins)) { const x = d.st.modal ? L.find((w) => w.kind === "text" && w.text === "×") : null; return x ? box("click", x) : "Thought: 已经没有弹窗了。\nAction: finished()"; }
    if (/搜索框/.test(ins)) { const x = L.find((w) => w.kind === "input"); return x ? box(verb, x, 0.35) : "Action: call_user()"; }
    if (/搜索结果/.test(ins)) { const x = d.st.page === "results" ? L.find((w) => w.kind === "text" && w.text === "搜索结果") : null; return x ? box("click", x) : "Thought: 没看到。\nAction: call_user()"; }
    const song = (ins.match(/《([^》]+)》/) || [])[1], who = (ins.match(/歌手是(\S+?)的/) || [])[1];
    if (song) {
      const rows = L.filter((w) => w.kind === "text" && w.text === song && L.some((q) => q.kind === "text" && q.text === (who || q.text) && Math.abs(q.y - w.y) < 6) && !(/不要 ?Live/i.test(ins) && L.some((q) => q.kind === "text" && /Live/.test(q.text) && Math.abs(q.y - w.y) < 6)));
      rows.sort((p, q) => p.y - q.y);
      return rows.length ? box(verb, rows[0]) : "Action: call_user()";
    }
    const t = L.filter((w) => w.kind === "text" && w.text && ins.includes(w.text)).sort((p, q) => q.text.length - p.text.length)[0];
    return t ? box(verb, t) : "Action: call_user()";
  };
  fn.asked = asked;
  return fn;
}
const mk = (opt = {}, po = {}) => { const d = FD.create({ mind: false, realSearch: true, glyphs: "line", rowHover: true, extraSongs: DUPS, ...opt }); const vlm = po.vlm === false ? null : typeof po.vlm === "function" ? po.vlm(d) : fakeVlm(d); const pc = PC.create({ driver: d.drv, workdir: tmp(), rng: () => 0.5, sight: true, debugFind: false }); const T = pc.tools({ look: null, ...(vlm ? { vlm, vlmProfile: po.profile || "uitars" } : {}) }); return { d, pc, vlm, by: (n) => T.find((t) => t.name === n) }; };
// 和给大模型的那一页（prompt()）里的例子一字不差：搜完先看有没有弹窗（搜索结果整页出来不能当成弹窗）
const PLAY = require("../core/lgd-index").prompt().split("例子：\n")[1].split("\n\n")[0];

(async () => {
  {
    const { d, vlm, by } = mk();
    const t0 = Date.now();
    const r = await by("pc_task").run({ program: PLAY }); await d.waitIdle();
    assert.ok(r.ok, JSON.stringify(r).slice(0, 700));
    assert.deepEqual(d.st.playing, ["晴天", "周杰伦", "叶惠美", "04:29"], "放的是周杰伦那首（好几首同名，由模型按描述认）");
    assert.ok(!d.st.glassClicks && d.st.search === "晴天 周杰伦", "点的是模型指出的框，不是放大镜");
    assert.ok(vlm.asked.length >= 2 && vlm.asked.every((p) => /You are a GUI agent/.test(p)), "定位全问本地模型（UI-TARS 的格式）：" + vlm.asked.length);
    ok(`放歌（世界引擎视频流 + 本地视觉语言模型认「是哪一个」+ 字典）：一次也没点放大镜、同名的放对那首、听到声音——${Date.now() - t0} 毫秒，问模型 ${vlm.asked.length} 次`);
    const n0 = vlm.asked.length;
    const r2 = await by("pc_task").run({ program: '双击 [歌手是周杰伦的《晴天》那一行，不要 Live 版] => 在放音乐 来自 酷狗音乐' }); await d.waitIdle();
    assert.ok(r2.ok && d.st.playing[1] === "周杰伦" && vlm.asked.length - n0 <= 2, "同一屏同一句话：模型只问一次、挑同一首（鼠标不会来回跑）：" + (vlm.asked.length - n0));
    ok("同一屏、同一个描述只问模型一次，答案一样：鼠标不会在同名的几首之间来回跑");
  }
  {
    const { d, pc, by } = mk({ noSendClick: true });
    const r = await by("pc_task").run({ program: '输入 "稻香" 到 [顶部的搜索框] 回车 => 出现 [搜索结果列表] 超时 8' }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "稻香" && d.st.page === "results", "点了没反应，投进窗口再点一次，成了：" + JSON.stringify(r).slice(0, 500));
    assert.ok(r.steps.some((s) => /投进窗口/.test(s)), "回报里说了换了点法：" + JSON.stringify(r.steps));
    assert.equal(pc.sight().exp.pressOf("KuGou"), "post", "记进这个软件（KuGou）的经验：以后直接投");
    ok("不认模拟点击的软件：没反应就投进窗口再点一次，成了记下来");
  }
  {
    const { d, by } = mk({ gray: ["晴天"] });
    d.st.search = "晴天"; d.st.page = "results"; d.st.results = [FD.SONGS[0], ...DUPS]; await d.waitIdle();
    const r = await by("pc_task").run({ program: '双击 [歌手是周杰伦的《晴天》那一行] => 在放音乐 超时 3 否则 做 [关掉这个弹窗] => 不 有弹窗' }); await d.waitIdle();
    assert.ok(r.ok && !d.st.modal && d.st.modals >= 1, "「暂无音源」弹窗：「做 [关掉这个弹窗]」让模型自己关：" + JSON.stringify(r).slice(0, 400));
    ok("暂无音源的弹窗：「做 [关掉这个弹窗]」交给模型自己一下一下做，做到没弹窗为止");
  }
  {
    const { d, by } = mk({}, { vlm: false });
    const r = await by("pc_task").run({ program: "点 [顶部的搜索框]" }); await d.waitIdle();
    assert.ok(!r.ok && r.failed.code === "NO_MODEL" && /视觉语言模型/.test(r.failed.why), "模型没装：照实说，不乱点：" + JSON.stringify(r.failed));
    const r2 = await by("pc_task").run({ program: "挑 [第一首歌]\n乱写一行" });
    assert.ok(r2.ok === false && r2.code === "INVALID" && /字典/.test(r2.forModel), "写错了不动手、给一句能改的话");
    const src = fs.readFileSync(path.join(__dirname, "..", "core", "xiaozhi.js"), "utf8"), face = src.match(/const PC_FACE = new Set\(\[([^\]]*)\]\)/)[1];
    assert.ok(/pc_task/.test(face) && !/pc_do|pc_look|pc_listen/.test(face), "模型那一面只剩 pc_task：" + face);
    const rules = PC.create({ driver: FD.create({ mind: false }).drv, workdir: tmp() }).RULES;
    assert.ok(/pc_task/.test(rules) && /8 个原语/.test(rules) && !/pc_do/.test(rules) && !/放歌\(|软件档案/.test(rules), "规矩讲的是通用字典（8 个原语、[描述]），没有软件档案、套路");
    ok("模型没装照实说（NO_MODEL）；字典语写错不动手；模型那一面只有 pc_task，规矩里没有软件档案和套路");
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
    assert.ok(VLMB.parse("Action: finished()", P.uitars, 1, 1, 1, 1).done && VLMB.parse("Action: call_user()", P.uitars, 1, 1, 1, 1).none);
    a = VLMB.parse('{"point_2d":[250,500]}', P.q3, 1920, 1080, 1280, 720); assert.deepEqual([a.x, a.y], [480, 540], "Qwen3-VL：0～1000");
    a = VLMB.parse('```json\n{"bbox_2d":[100,100,300,300]}\n```', P.q25, 1920, 1080, 1280, 720); assert.deepEqual([a.x, a.y], [300, 300], "Qwen2.5-VL：送进去那张图的像素");
    assert.ok(VLMB.parse('{"none":true}', P.q3, 1, 1, 1, 1).none);
    const sz = VLMB.sizeFor({ w: 1920, h: 1080 }, P.q25, 1280);
    assert.ok(sz.w % 28 === 0 && sz.h % 28 === 0 && (sz.w / 28) * (sz.h / 28) <= 1024, "Qwen2.5-VL：送进去的图是 28 的整数倍、不超过 1024 块（模型不再自己缩）：" + JSON.stringify(sz));
    // 用像素说话的模型（Qwen2.5-VL 的格式），从头到尾点一次：模型按送进去那张图的像素指，换回屏幕上对得上
    const { d, by } = mk({}, { profile: "qwen25vl", vlm: (d) => async (imgs, prompt) => {
      const m = prompt.match(/图宽 (\d+)、高 (\d+)/), L = d.layout(), at = (x, y) => `{"point_2d":[${Math.round((x * +m[1]) / d.W)},${Math.round((y * +m[2]) / d.H)}]}`;
      const b = /搜索框/.test(prompt) ? L.find((w) => w.kind === "input") : null, t = /搜索结果/.test(prompt) && d.st.page === "results" ? L.find((w) => w.kind === "text" && w.text === "搜索结果") : null;
      return !m ? '{"none":true}' : b ? at(b.x + b.w * 0.35, b.y + b.h / 2) : t ? at(t.x + 10, t.y + t.size / 2) : '{"none":true}';
    } });
    const r = await by("pc_task").run({ program: '输入 "七里香" 到 [顶部的搜索框] 回车 => 出现 [搜索结果列表] 超时 8' }); await d.waitIdle();
    assert.ok(r.ok && d.st.search === "七里香", "Qwen2.5-VL 的像素坐标换回屏幕：点进了框、搜了：" + JSON.stringify(r).slice(0, 300));
    ok("模型的回答：UI-TARS（click / left_double / hotkey / type / scroll / finished / call_user）、Qwen3-VL（0～1000）、Qwen2.5-VL（像素）都认；Qwen2.5-VL 送进去的图对齐 28，从头到尾点进框搜了「七里香」（和框里的热搜字一样长：世界引擎的细指纹认出换了字）");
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
