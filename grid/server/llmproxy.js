// 捞捞内置 DeepSeek：调度中心替加入了的电脑转发给 DeepSeek
//   · 密钥只在服务器上（/etc/laolao-grid.env 里的 LAOLAO_DEEPSEEK_KEY，用 sudo bash llm-key.sh 填），不进代码、不进 GitHub、不发到老师电脑上
//   · 只有用邀请码加入了的电脑（带着自己的设备口令）才能用；被管理员移出的电脑立刻不能用
//   · 接口和 OpenAI 一样：POST /api/llm/v1/chat/completions（流式照样一段一段转回去），GET /api/llm/v1/models
//   · 刹车：只能用允许的模型；每个人每天最多多少次、多少 token；一台电脑同时最多几句；回答长度有上限
"use strict";
const fs = require("fs");
const path = require("path");
const https = require("https");
const http = require("http");

const num = (v, d) => (v != null && v !== "" && isFinite(+v) ? +v : d);

function create(o = {}) {
  const env = o.env || process.env;
  const log = o.log || (() => {});
  const now = o.now || (() => Date.now());
  const key = () => String(env.LAOLAO_DEEPSEEK_KEY || "").trim();
  const base = () => String(env.LAOLAO_DEEPSEEK_BASE || "https://api.deepseek.com").replace(/\/+$/, "");
  // 看图模型（可选）：服务器上配了智谱的 Key（LAOLAO_ZHIPU_KEY）就多一个免费的 GLM-4.6V-Flash，大家看 Blender 快照、照片都用它
  const zkey = () => String(env.LAOLAO_ZHIPU_KEY || "").trim();
  const zbase = () => String(env.LAOLAO_ZHIPU_BASE || "https://open.bigmodel.cn/api/paas/v4").replace(/\/+$/, "");
  const VISION = () => String(env.LAOLAO_VISION_MODELS || "glm-4.6v-flash").split(/[,\s]+/).filter(Boolean);
  // 免费看图模型挤爆（限流）时自动降到的付费模型（便宜：约 1 元 / 3 元每百万 token）；设 LAOLAO_VISION_FALLBACK= 关掉
  const VISFALL = () => (env.LAOLAO_VISION_FALLBACK != null ? String(env.LAOLAO_VISION_FALLBACK) : "glm-4.6v").split(/[,\s]+/).filter(Boolean);
  const zModels = () => [...VISION(), ...VISFALL()];   // 这些都转智谱
  const isVision = (m) => zModels().includes(m);
  const dsModels = () => (key() ? String(env.LAOLAO_LLM_MODELS || "deepseek-flash,deepseek-v4-pro").split(/[,\s]+/).filter(Boolean) : []);
  const models = () => [...dsModels(), ...(zkey() ? VISION() : [])];   // 对外只报免费的那个，付费兜底不摆出来（客户端不会主动点它）
  // 直驱（实时模式看着屏幕操作电脑）用的专门模型（可选，付费）：
  //   阿里百炼 GUI-Plus（LAOLAO_DASHSCOPE_KEY）、火山方舟 豆包 UI-TARS（LAOLAO_ARK_KEY）；没配就用智谱 GLM-4.6V
  //   顺序：LAOLAO_GUI_MODELS（默认 qwen3.7-plus,gui-plus,doubao-1-5-ui-tars-250428,glm-4.6v），配了 Key 的才排进去；捞小智按顺序试
  const akey = () => String(env.LAOLAO_DASHSCOPE_KEY || "").trim();
  const abase = () => String(env.LAOLAO_DASHSCOPE_BASE || "https://dashscope.aliyuncs.com/compatible-mode/v1").replace(/\/+$/, "");
  const vkey = () => String(env.LAOLAO_ARK_KEY || "").trim();
  const vbase = () => String(env.LAOLAO_ARK_BASE || "https://ark.cn-beijing.volces.com/api/v3").replace(/\/+$/, "");
  const GUI = () => String(env.LAOLAO_GUI_MODELS || "qwen3.7-plus,gui-plus,doubao-1-5-ui-tars-250428,glm-4.6v").split(/[,\s]+/).filter(Boolean);
  const isAli = (m) => /^(gui-plus|qwen)/i.test(m), isArk = (m) => /^(doubao|ui-tars)/i.test(m);
  const protoOf = (m) => (isAli(m) ? "qwen" : /ui-tars/i.test(m) ? "tars" : "json");
  // 快的那个：直驱普通的步骤用它（看一眼、点一下），卡住 / 出错才换上面排第一的强模型。LAOLAO_GUI_FAST= 留空就不用
  const FAST = () => { const m = (env.LAOLAO_GUI_FAST != null ? String(env.LAOLAO_GUI_FAST) : "qwen3.8-flash").trim(); return m && isAli(m) && akey() && isAli(GUI()[0] || "") ? m : ""; };
  const isGuiX = (m) => (GUI().includes(m) || m === FAST()) && ((isAli(m) && !!akey()) || (isArk(m) && !!vkey()));   // 走阿里 / 火山的那几个
  const route = (m) => (isGuiX(m) ? (isAli(m) ? { key: akey(), url: abase() + "/chat/completions" } : { key: vkey(), url: vbase() + "/chat/completions" })
    : isVision(m) && zkey() ? { key: zkey(), url: zbase() + "/chat/completions" } : dsModels().includes(m) ? { key: key(), url: base() + "/chat/completions" } : null);
  const guiList = () => GUI().filter((m) => isGuiX(m) || (isVision(m) && zkey())).map((m) => ({ model: m, protocol: protoOf(m) }));
  // 智谱限流 / 太忙：1302(频率/并发超限)、1305(访问量过大)、HTTP 429/503/5xx → 换下一个模型再试
  const overloaded = (status, body) => {
    if (status === 429 || status === 503 || (status >= 500 && status < 600)) return true;
    const m = String(body || "").match(/"code"\s*:\s*"?(\d+)"?/);
    if (m && ["1302", "1305", "1113"].includes(m[1])) return true;
    return /访问量过大|并发[^"]{0,6}超限|频率[^"]{0,6}超限|请稍后|稍后再试|rate.?limit|overload|too\s*many|try again/i.test(String(body || ""));
  };
  const dailyReq = () => num(env.LAOLAO_LLM_DAILY_REQ, 3000);
  const dailyTok = () => num(env.LAOLAO_LLM_DAILY_TOKENS, 4000000);
  const maxConc = () => num(env.LAOLAO_LLM_CONCURRENCY, 4);
  const maxOut = () => num(env.LAOLAO_LLM_MAX_TOKENS, 32768);
  const file = o.dataDir ? path.join(o.dataDir, "llm-usage.json") : null;
  const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

  let use = {};   // { day: { 成员名: { req, tok } } }
  try { if (file) use = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch (e) { use = {}; }
  let saveT = null;
  const save = () => { if (!file || saveT) return; saveT = setTimeout(() => { saveT = null; try { const ks = Object.keys(use).sort(); for (const k of ks.slice(0, -40)) delete use[k]; fs.writeFileSync(file + ".tmp", JSON.stringify(use)); fs.renameSync(file + ".tmp", file); } catch (e) {} }, 2000); if (saveT.unref) saveT.unref(); };
  const slot = (who) => { const d = dayOf(now()); use[d] = use[d] || {}; return (use[d][who] = use[d][who] || { req: 0, tok: 0 }); };
  const running = new Map();   // 设备 id → 正在问的句数

  const json = (res, code, obj) => { const b = Buffer.from(JSON.stringify(obj)); res.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": b.length, "cache-control": "no-store" }); res.end(b); };
  const err = (res, code, msg, type) => json(res, code, { error: { message: msg, type: type || "laolao_error" } });
  const readBody = (req, limit) => new Promise((ok, bad) => {
    let n = 0; const cs = [];
    req.on("data", (c) => { n += c.length; if (n > limit) { bad(Object.assign(new Error("这一句太长了（超过 " + Math.round(limit / 1e6) + "MB）"), { status: 413 })); req.destroy(); } else cs.push(c); });
    req.on("end", () => ok(Buffer.concat(cs)));
    req.on("error", bad);
  });

  // dev：core.auth 认出来的设备（带 member_name）
  async function handle(req, res, dev, u) {
    const p = u.pathname.replace(/^\/api\/llm/, "").replace(/^\/v1/, "");
    if (req.method === "GET" && p === "/gui") return json(res, 200, { models: guiList(), ...(FAST() ? { fast: { model: FAST(), protocol: protoOf(FAST()) } } : {}) });
    // 视频直连（Qwen-Omni-Realtime）：发一把几分钟过期的临时钥匙，捞小智自己连阿里的实时接口（长期 Key 不出服务器）
    if (req.method === "POST" && p === "/rt-token") {
      req.resume();
      if (!akey()) return err(res, 503, "视频直连还没开通（管理员还没在服务器上填阿里百炼的 Key）", "not_configured");
      const who = dev.member_name || ("设备" + dev.id), s = slot(who);
      s.rt = (s.rt || 0) + 1;
      if (s.rt > num(env.LAOLAO_RT_DAILY, 300)) return err(res, 429, "今天用视频直连的次数到上限了，明天再用", "quota");
      save();
      const ab = abase(), host = /maas\.aliyuncs\.com/.test(ab) ? new URL(ab).host : "dashscope.aliyuncs.com";
      const ttl = Math.max(60, Math.min(1800, num(env.LAOLAO_RT_TTL, 300)));
      const r = await new Promise((resolve) => {
        const uu = new URL(`${env.LAOLAO_RT_TOKEN_URL || `https://${host}/api/v1/tokens`}?expire_in_seconds=${ttl}`), L = uu.protocol === "http:" ? http : https;
        const rq = L.request(uu, { method: "POST", timeout: 15000, ...(o.agent ? { agent: o.agent } : {}), headers: { authorization: "Bearer " + akey(), "content-length": 0 } }, (rr) => { const cs = []; rr.on("data", (c) => cs.push(c)); rr.on("end", () => resolve({ status: rr.statusCode, buf: Buffer.concat(cs).toString("utf8") })); });
        rq.on("timeout", () => rq.destroy(new Error("timeout"))); rq.on("error", () => resolve({ status: 502, buf: "" })); rq.end();
      });
      let j = {}; try { j = JSON.parse(r.buf); } catch (e) {}
      if (r.status >= 400 || !j.token) { log(`视频直连：拿临时钥匙没成（${r.status}）`); return err(res, 502, "阿里那边没给临时钥匙（" + r.status + "）"); }
      log(`视频直连：给 ${who} 发了一把临时钥匙（${ttl} 秒）`);
      return json(res, 200, { token: j.token, expires_at: j.expires_at, url: `wss://${host}/api-ws/v1/realtime`, model: String(env.LAOLAO_OMNI_MODEL || "qwen3-omni-flash-realtime") });
    }
    if (req.method === "GET" && p === "/models") return json(res, 200, { object: "list", data: models().map((id) => ({ id, object: "model", owned_by: "laolao" })) });
    if (req.method !== "POST" || p !== "/chat/completions") return err(res, 404, "没有这个接口");
    if (!key() && !zkey() && !akey() && !vkey()) return err(res, 503, "捞捞内置的 DeepSeek 还没开通（管理员还没在服务器上填密钥）：先在「设置 → 大脑」里换成本机模型或者填自己的 Key", "not_configured");
    const who = dev.member_name || ("设备" + dev.id);
    const s = slot(who);
    if (s.req >= dailyReq()) return err(res, 429, `今天用捞捞内置 DeepSeek 的次数到上限了（${dailyReq()} 次），明天再用，或者先换本机模型 / 自己的 Key`, "quota");
    if (s.tok >= dailyTok()) return err(res, 429, `今天用捞捞内置 DeepSeek 的量到上限了（${Math.round(dailyTok() / 1e4)} 万 token），明天再用，或者先换本机模型 / 自己的 Key`, "quota");
    if ((running.get(dev.id) || 0) >= maxConc()) return err(res, 429, "这台电脑同时问的太多了，等前面的说完", "busy");
    let j;
    try { j = JSON.parse((await readBody(req, 6e6)).toString("utf8") || "{}"); } catch (e) { return err(res, e.status || 400, e.status ? e.message : "格式不对"); }
    if (!j || !Array.isArray(j.messages) || !j.messages.length) return err(res, 400, "messages 不能是空的");
    const wantGui = isGuiX(j.model), wantVision = isVision(j.model) || wantGui;
    const up0 = route(j.model);
    if (!up0) return err(res, wantVision ? 503 : 400, wantVision ? "捞捞内置的看图模型还没开通（管理员没在服务器上填智谱的 Key）" : `捞捞内置只能用这几个模型：${models().join("、")}`, wantVision ? "not_configured" : "laolao_error");
    if (j.max_tokens != null) j.max_tokens = Math.min(Math.max(1, +j.max_tokens || 1), maxOut());
    j.n = 1;
    if (j.stream) j.stream_options = { include_usage: true };
    delete j.user;

    s.req++; save();
    running.set(dev.id, (running.get(dev.id) || 0) + 1);
    const done = () => { const n = (running.get(dev.id) || 1) - 1; if (n > 0) running.set(dev.id, n); else running.delete(dev.id); };

    // 看图：免费的挤不进去（限流）就自动降到付费的。回答很短，整段收完再判断，收完才回给老师
    //   直驱的专门模型要了流式：一个字一个字转过去（捞小智看到第一个动作写完就先做，不等全写完）；老师喊停，这边也断开
    if (wantVision && !(wantGui && j.stream)) { handleVision().catch(() => { done(); if (!res.headersSent) err(res, 502, "看图没成功，稍后再试"); }); return; }
    async function handleVision() {
      const wantStream = !!j.stream;
      // 直驱的专门模型不换别的（每个模型的说法不一样，捞小智自己按顺序换）
      const chain = wantGui ? [j.model] : [j.model, ...VISFALL().filter((m) => m !== j.model && route(m))];
      let good = null, last = null;
      for (const m of chain) {
        if (res.writableEnded) { done(); return; }   // 老师按了停
        const rr = await callUp(m, j);
        last = rr;
        if (rr.status < 400 && !overloaded(rr.status, rr.buf)) { good = { ...rr, model: m }; break; }
        log(`看图 ${m} 没成（${rr.status}${overloaded(rr.status, rr.buf) ? " 限流" : ""}）：${chain.indexOf(m) < chain.length - 1 ? "换下一个" : "没有下一个了"}`);
      }
      done();
      const out = good || last || { status: 502, buf: '{"error":{"message":"看图没成功"}}' };
      const mt = String(out.buf).match(/"total_tokens"\s*:\s*(\d+)/); if (mt) { s.tok += +mt[1]; save(); }
      if (res.writableEnded) return;
      if (wantStream) {
        res.writeHead(good ? 200 : out.status || 502, { "content-type": "text/event-stream", "cache-control": "no-store", "x-accel-buffering": "no" });
        if (good) { let content = ""; try { content = JSON.parse(out.buf).choices[0].message.content || ""; } catch (e) {} res.write("data: " + JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: "stop" }] }) + "\n\n"); res.write("data: " + JSON.stringify({ choices: [], usage: (() => { try { return JSON.parse(out.buf).usage || {}; } catch (e) { return {}; } })() }) + "\n\n"); }
        else res.write("data: " + JSON.stringify({ error: { message: "看图模型都挺忙的，稍后再试" } }) + "\n\n");
        res.end("data: [DONE]\n\n");
      } else { res.writeHead(good ? 200 : out.status || 502, { "content-type": "application/json", "cache-control": "no-store" }); res.end(out.buf); }
    }
    // 向上游要一整段（不流式，看图回答短）：返回 { status, buf }
    function callUp(model, body) {
      return new Promise((resolve) => {
        const r = route(model); if (!r) return resolve({ status: 400, buf: '{"error":{"message":"没有这个看图模型"}}' });
        const b = Buffer.from(JSON.stringify({ ...body, model, stream: false, stream_options: undefined, n: 1 }));
        const uu = new URL(r.url), L = uu.protocol === "http:" ? http : https;
        const rq = L.request(uu, { method: "POST", timeout: 120000, ...(o.agent ? { agent: o.agent } : {}), headers: { "content-type": "application/json", "content-length": b.length, authorization: "Bearer " + r.key, accept: "application/json" } }, (rr) => {
          const cs = []; rr.on("data", (c) => cs.push(c)); rr.on("end", () => resolve({ status: rr.statusCode, buf: Buffer.concat(cs).toString("utf8") })); rr.on("error", () => resolve({ status: 502, buf: '{"error":{"message":"上游出错"}}' }));
        });
        rq.on("timeout", () => rq.destroy(new Error("timeout")));
        rq.on("error", () => resolve({ status: 502, buf: '{"error":{"message":"连不上看图服务"}}' }));
        rq.end(b);
      });
    }

    const bodyOut = Buffer.from(JSON.stringify(j));
    const url = new URL(up0.url);
    const lib = url.protocol === "http:" ? http : https;
    let finished = false;
    const fin = () => { if (!finished) { finished = true; done(); } };
    const up = lib.request(url, { method: "POST", timeout: 300000, ...(o.agent ? { agent: o.agent } : {}),
      headers: { "content-type": "application/json", "content-length": bodyOut.length, authorization: "Bearer " + up0.key, accept: j.stream ? "text/event-stream" : "application/json" } }, (r) => {
      res.writeHead(r.statusCode, { "content-type": r.headers["content-type"] || "application/json", "cache-control": "no-store", ...(j.stream ? { "x-accel-buffering": "no" } : {}) });
      // 记用量：流式的最后一段带 usage；不流式的整个回答里带 usage
      let tail = "";
      r.on("data", (c) => { res.write(c); tail = (tail + c.toString("utf8")).slice(-4000); });
      r.on("end", () => {
        res.end(); fin();
        const m = tail.match(/"usage"\s*:\s*\{[^{}]*"total_tokens"\s*:\s*(\d+)/);
        const m2 = m || (wantGui ? [...tail.matchAll(/"total_tokens"\s*:\s*(\d+)/g)].pop() : null);
        if (m2) { s.tok += +m2[1]; save(); }
        if (r.statusCode >= 400) log(`${wantGui ? "看图 " + j.model : "捞捞内置 DeepSeek"}：${who} 的请求回了 ${r.statusCode}`);
      });
      r.on("error", () => { fin(); try { res.destroy(); } catch (e) {} });
    });
    up.on("timeout", () => up.destroy(new Error("DeepSeek 太久没回")));
    up.on("error", (e) => { fin(); if (!res.headersSent) err(res, 502, "调度中心连不上 DeepSeek：" + e.message); else try { res.destroy(); } catch (x) {} });
    res.on("close", () => { if (!res.writableEnded) { try { up.destroy(); } catch (e) {} fin(); } });   // 老师那边按了停：这边也断开，不白花钱
    up.end(bodyOut);
  }

  function stats(days = 7) {
    const ks = Object.keys(use).sort().slice(-days);
    return { configured: !!key(), vision: !!zkey(), gui: guiList().map((x) => x.model), visionFallback: zkey() ? VISFALL() : [], keyTail: key() ? key().slice(-4) : "", models: models(), limits: { dailyReq: dailyReq(), dailyTokens: dailyTok(), concurrency: maxConc() },
      days: ks.map((d) => ({ day: d, members: Object.entries(use[d]).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.tok - a.tok) })) };
  }
  return { handle, stats };
}

module.exports = { create };
