// 捞小智 · 本机看图引擎（「快眼」）：看屏幕、看照片、操作电脑时截屏找按钮，都走它
//   以前：看图和对话共用一个大模型。要看图时如果对话大模型没带视觉组件（8B、或者显存小没带），就得整个重启换成带视觉的 4B，
//         一次二三十秒；图片原样（1600 宽）送进去，一张图一千多个 token，在小显卡上编码、读图都慢；还得用 4B 把整段回答写完。
//   现在：
//   · 单独一个看图引擎（第二个 llama-server，端口 18300），和对话大模型互不影响：换 LoRA、换 8B、打电话都不用重启它
//   · 只有一个看图模型：Qwen3-VL-4B（和对话大模型同一个文件，不用另外下；带「眼力」LoRA）。
//     以前还有一个 2B（另下 1.9G）：小显卡上它看不清界面、乱点；有了世界引擎，屏幕上的字和按钮由世界引擎认，
//     看图模型只管认图标、看照片，一个 4B 够了。按显卡剩多少放：
//     对话大模型自己就带着视觉组件（4B + mmproj）→ 直接借用它，不另外开；
//     剩 4.5G 以上 → 整个放显卡；被 8B 占满但有 6G 以上 → 让对话大模型换成带视觉组件的 4B（借它）；
//     剩 1.6G 以上 → 放得下几层放几层（视觉组件放显卡，剩下的层放 CPU）；都不够 → 整个放 CPU
//   · 图片先缩小（长边 1280，细看 1600）、一张图最多 1024 个 token；看图的回答只写要的（几百字以内）
//   · 「先看后想」：对话里发的图片、看屏幕的截图，先让它把图里的内容（题目原文、公式、表格、界面上的字）写成文字，
//     再交给对话大脑（云端或本机 8B）去想、去回答；同一张图只看一次（记着）
//   · 提前热身：往对话框里放图片、要操作电脑时就在后台开好、先看一张小图（第一次看图显卡要编译，不让它落在老师等的那一下）
//   · 15 分钟没人看图就关掉，让出显存
"use strict";
const crypto = require("crypto");
const path = require("path");
const PPT = (f) => require(path.join(__dirname, "ppt", f));

const MS = "https://www.modelscope.cn/models", HFM = "https://hf-mirror.com", HF = "https://huggingface.co";
const urls = (repo, f) => [`${MS}/${repo}/resolve/master/${f}`, `${HFM}/${repo}/resolve/main/${f}`, `${HF}/${repo}/resolve/main/${f}`];
// 4B：和对话大模型同一个文件（show.js 的 LLM_SPEC / MMPROJ_SPEC 传进来）；没传就用这里写的（测试、单独用）
const B4 = {
  main: { name: "Qwen3VL-4B-Instruct-Q4_K_M.gguf", label: "看图模型", urls: urls("Qwen/Qwen3-VL-4B-Instruct-GGUF", "Qwen3VL-4B-Instruct-Q4_K_M.gguf") },
  mmproj: { name: "mmproj-Qwen3VL-4B-Instruct-F16.gguf", label: "看图模型的视觉组件", urls: urls("Qwen/Qwen3-VL-4B-Instruct-GGUF", "mmproj-Qwen3VL-4B-Instruct-F16.gguf") },
};
const BIG_NEED = 4.5;     // 整个放显卡要剩这么多（模型 2.5G + 视觉组件 0.8G + 上下文 1.2G）
const PART_NEED = 1.6;    // 放得下几层放几层：至少要放下视觉组件和计算缓冲
const LAYERS = 36, MM_GB = 0.85, BUF_GB = 0.4, PER_LAYER_GB = 0.105;   // Qwen3-VL-4B：36 层，每层（权重 + 这一层的上下文）约 0.1G
const SIZE = "约 3.3G";
const WARM_IMG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAIAAAD8GO2jAAAAKElEQVR42u3NsQkAAAgDsP6PP9srHIRA9mQnpyIQCAQCgUAgEAi+BAX5sCxbfL8lnwAAAABJRU5ErkJggg==";   // 32×32 的橙色小图

const hasImg = (m) => m && Array.isArray(m.content) && m.content.some((c) => c && c.type === "image_url");
const textOf = (c) => (typeof c === "string" ? c : Array.isArray(c) ? c.filter((x) => x && x.type === "text").map((x) => x.text).join("\n") : "");

// 「先看后想」的看图提示：按对方的问题，把图里要用的东西一字不差写下来
const DESCRIBE = (q) => `你是「眼睛」：别人看不到这张图，要靠你写下来的文字回答问题。${q ? `对方的问题是：「${String(q).slice(0, 300)}」。` : ""}
按问题把图里要用到的内容写清楚：
· 有文字（题目、选项、通知、界面上的字、表格）：原文照抄，不改不漏；数学公式写成 LaTeX（$...$）；表格写成「列名：值」一行一行
· 有图（照片、示意图、函数图像、电路图、界面）：说清楚画的是什么、关键的数、位置和关系
· 是电脑屏幕：哪个软件、在哪个界面、主要内容、能点的按钮
只写看得到的，看不清就说看不清；不要解题、不要回答问题，只负责看。400 字以内。`;

function create(o = {}) {
  const log = o.log || (() => {});
  const note = (m) => { try { (o.onNote || (() => {}))(m); } catch (e) {} log(m); };
  const eyesLlm = o.llm;                         // 第二个 llama-server（app/llmw.js，端口 18300）
  const CHAT = o.chat || PPT("chat.js");
  const now = o.now || (() => Date.now());
  const vram = () => +(o.vram ? o.vram() : 0) || 0;
  const mainGB = () => +(o.mainGB ? o.mainGB() : 0) || 0;
  let url = null, tier = null, warming = null, idleT = null, lastMs = 0, uses = 0, lastT = null;
  const cache = new Map();                       // 图片的 sha1 → 看到的文字（「先看后想」同一张图只看一次）

  // 挑哪种：显卡剩多少（总显存 - 对话大模型占的 - 留给系统 0.8G）
  const M4 = () => (o.big && o.big.main ? o.big : B4);
  const t4 = (x) => ({ key: "4b", label: "Qwen3-VL-4B", main: M4().main, mmproj: M4().mmproj, cpu: false, lora: !x.cpu && o.visionLora ? o.visionLora() : null, ...x });
  function pick() {
    // 这台电脑在算训练任务：显卡让给它，看图放在 CPU 上
    if (o.forceCpu && o.forceCpu()) return t4({ cpu: true });
    const free = vram() - mainGB() - 0.8;
    if (free >= BIG_NEED) return t4({});
    // 显卡被对话大模型（8B）占满了、但有 6G 以上：让对话大模型换成带视觉组件的 4B（重启一次，二三十秒），以后看图都借它——比放在 CPU 上快得多
    if (o.canShare && o.canShare()) return { key: "share", label: "对话大模型（4B，带视觉组件）", main: M4().main, mmproj: M4().mmproj, cpu: false };
    // 放得下几层放几层：视觉组件和计算缓冲放显卡，剩下的按每层约 0.1G 算
    if (free >= PART_NEED) { const n = Math.max(1, Math.min(LAYERS - 1, Math.floor((free - MM_GB - BUF_GB) / PER_LAYER_GB))); return t4({ ngl: n, layers: LAYERS, label: `Qwen3-VL-4B（${n}/${LAYERS} 层在显卡）` }); }
    return t4({ cpu: true });
  }
  const specOf = (t) => ({ ...t.main, mmproj: t.mmproj, ctx: 8192, slots: 1, cpu: t.cpu, noKvQuant: true, ...(t.ngl ? { ngl: t.ngl, layers: t.layers } : {}), startSay: `启动看图引擎（${t.label}${t.cpu ? "，放在 CPU 上" : ""}）`,
    extra: ["--image-max-tokens", String(o.maxImageTokens || 1024)], ...(t.lora ? { lora: t.lora } : {}) });
  const bump = () => { clearTimeout(idleT); idleT = setTimeout(stop, o.idleMs || 15 * 60e3); if (idleT.unref) idleT.unref(); };

  // 对话大模型自己带着视觉组件（4B + mmproj）：直接借用，不另外开
  const borrow = () => { try { return o.shared ? o.shared() : null; } catch (e) { return null; } };

  // 开好（第一次要下载），看一张小图热身
  function warm(say = () => {}) {
    if (borrow()) return Promise.resolve(borrow());
    if (url && eyesLlm.running && eyesLlm.running()) { bump(); return Promise.resolve(url); }
    if (warming) return warming;
    warming = (async () => {
      if (!tier || !(eyesLlm.running && eyesLlm.running())) tier = pick();
      const t0 = now();
      if (tier.key === "share") {
        if (!o.doShare) throw new Error("借不了对话大模型");
        say("把对话大模型换成能看图的 4B（只换这一次，二三十秒）…");
        await o.doShare(say);
        const b = borrow(); if (!b) { tier = t4({ cpu: true }); } else { log(`看图借用对话大模型（${((now() - t0) / 1000).toFixed(1)} 秒）`); return b; }
      }
      const prog = (m) => { say && say(m); note(m); };
      if (!ready()) prog(`第一次用看图：正在下载本机看图模型（Qwen3-VL-4B，${SIZE}，和本地大模型是同一个文件，只下这一次）…`);
      url = await eyesLlm.ensure(specOf(tier), prog);
      try { await CHAT.chatAt(url, [{ role: "user", content: [{ type: "image_url", image_url: { url: WARM_IMG } }, { type: "text", text: "一个字回答：这是什么颜色？" }] }], { maxTokens: 4, temperature: 0 }); } catch (e) { log("看图引擎热身没成：" + e.message); }
      log(`看图引擎开好了（${tier.label}${tier.cpu ? "，CPU" : ""}，${((now() - t0) / 1000).toFixed(1)} 秒）`);
      bump();
      return url;
    })().finally(() => { warming = null; });
    return warming;
  }
  function stop() { clearTimeout(idleT); url = null; try { eyesLlm.stop(); } catch (e) {} }

  // 图片缩小：长边 maxEdge（Electron 的 nativeImage；测试里换掉）
  const shrink = o.resize || ((u, maxEdge) => {
    try {
      const { nativeImage } = require("electron");
      const im = nativeImage.createFromDataURL(u), sz = im.getSize(), k = maxEdge / Math.max(sz.width, sz.height);
      if (!sz.width || k >= 1) return u;
      return "data:image/jpeg;base64," + im.resize({ width: Math.round(sz.width * k), height: Math.round(sz.height * k), quality: "good" }).toJPEG(85).toString("base64");
    } catch (e) { return u; }
  });
  const fit = (m, edge) => m.map((x) => (!Array.isArray(x.content) ? x : { ...x, content: x.content.map((c) => (c && c.type === "image_url" && c.image_url && /^data:image\//.test(c.image_url.url) ? { ...c, image_url: { ...c.image_url, url: shrink(c.image_url.url, edge) } } : c)) }));

  // 直接看（要原样输出的：还原 PPT 一页、认公仔特征、操作电脑找按钮）：messages 原样（带图），opt 和 llm.chat 一样
  async function chat(messages, opt = {}) {
    const b = borrow(), tw = now();
    const u = b || (await warm(opt.say));
    const warmMs = now() - tw;   // 没开着：这一次先把模型装进显卡（不算在「读、写」里）
    const t0 = now();
    const ms = fit(messages, opt.detail ? 1600 : 1280);
    // 眼力 LoRA（4B 才挂得上）：看图引擎专用，一直开着
    const r = await CHAT.chatAt(u, ms, { temperature: opt.temperature != null ? opt.temperature : 0.1, maxTokens: Math.min(opt.maxTokens || 900, 1500), ...(opt.onDelta ? { onDelta: opt.onDelta } : {}),
      extra: { chat_template_kwargs: { enable_thinking: false } } });
    lastMs = now() - t0; uses++; if (!b) bump();
    // 这一次花在哪（llama-server 自己报的）：读了多少 token（图 + 字）、读用了多久；写了多少 token、写用了多久。
    //   读得慢（显卡上每秒不到 300 个 token）多半是显存不够、模型被挤到了内存里跑（Windows 显卡驱动会悄悄这样做，慢 5～20 倍）
    const tm = r && r.timings ? r.timings : null, cpu = b ? false : !!(tier && tier.cpu);
    const T = { ms: lastMs, ...(r && r.ttftMs != null ? { ttftMs: r.ttftMs } : {}), ...(tm ? { promptN: tm.prompt_n | 0, promptMs: Math.round(tm.prompt_ms || 0), genN: tm.predicted_n | 0, genMs: Math.round(tm.predicted_ms || 0) } : {}),
      model: b ? "对话大模型（4B，带视觉组件）" : tier ? tier.label : "", where: cpu ? "CPU" : "显卡", ...(b ? { borrowed: true } : {}), ...(warmMs > 50 ? { warmMs } : {}) };
    if (T.promptN >= 200 && T.promptMs > 0) { T.readTps = Math.round(T.promptN / (T.promptMs / 1000)); if (!cpu && T.readTps < 300) T.slow = "读图太慢：像是显存不够、模型被挤到内存里跑了"; }
    if (T.genN >= 4 && T.genMs > 0) T.genTps = Math.round(T.genN / (T.genMs / 1000));
    lastT = T;
    if (opt.onTiming) { try { opt.onTiming(T); } catch (e) {} }
    return r;
  }
  async function look(imgs, prompt, opt = {}) {
    // 操作电脑的决策大脑问的（opt.gui）：温度 0，同一屏同一个问题答得一样
    const r = await chat([{ role: "user", content: [...imgs.map((u) => ({ type: "image_url", image_url: { url: u } })), { type: "text", text: prompt }] }], { maxTokens: opt.maxTokens || 700, detail: opt.detail, ...(opt.temperature != null ? { temperature: opt.temperature } : {}), ...(opt.onTiming ? { onTiming: opt.onTiming } : {}) });
    return String(r.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim();
  }
  // 「先看后想」：把对话里的图片换成看到的文字，交给对话大脑
  //   只换还没换过的；每张图按 sha1 记着看到的内容；返回新的 messages（不改原来的）
  async function describe(messages, say) {
    const lastQ = (() => { for (let i = messages.length - 1; i >= 0; i--) if (messages[i].role === "user") return textOf(messages[i].content); return ""; })();
    const out = [];
    for (const m of messages) {
      if (!hasImg(m)) { out.push(m); continue; }
      const q = textOf(m.content) || lastQ, parts = [];
      let n = 0;
      for (const c of m.content) {
        if (!c || c.type !== "image_url") continue;
        n++;
        const u = c.image_url && c.image_url.url || "", k = crypto.createHash("sha1").update(u).digest("hex") + "|" + q.slice(0, 80);
        let seen = cache.get(k);
        if (seen == null) {
          if (say) say(n > 1 ? `看第 ${n} 张图…` : "看图…");
          seen = await look([u], DESCRIBE(q), { maxTokens: 700, detail: /题|字|公式|表|抄|认|读|写的/.test(q) });
          cache.set(k, seen); if (cache.size > 200) cache.delete(cache.keys().next().value);
        }
        parts.push(`【第 ${n} 张图里】\n${seen || "（没看清）"}`);
      }
      const text = textOf(m.content);
      out.push({ ...m, content: `${text || "（发来了图片）"}\n\n（下面是看图引擎从图片里看到的内容，图片本身你看不到；按这些内容回答，看不清的地方照实说）\n${parts.join("\n\n")}` });
    }
    return out;
  }
  // 下载（准备组件页用）：按现在显卡的情况挑的那种
  async function ensureFiles(say = () => {}) {
    const t = pick();
    await eyesLlm.prefetch(t.main, say); await eyesLlm.prefetch(t.mmproj, say);
    return t;
  }
  const ready = () => { const t = pick(); try { return !!(eyesLlm.hasModel(t.main) && eyesLlm.hasModel(t.mmproj)); } catch (e) { return false; } };
  const info = () => ({ running: !!(url && eyesLlm.running && eyesLlm.running()), borrowed: !!borrow(), tier: tier ? { key: tier.key, label: tier.label, cpu: tier.cpu } : null, plan: (() => { const t = pick(); return { key: t.key, label: t.label, cpu: t.cpu }; })(), lastMs, uses, last: lastT, vramGB: vram(), mainGB: mainGB() });
  return { warm, stop, chat, look, describe, ensureFiles, ready, info, pick, hasImg, DESCRIBE, lastMs: () => lastMs };
}

module.exports = { create, B4, BIG_NEED, PART_NEED, DESCRIBE, hasImg, WARM_IMG };
