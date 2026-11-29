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
  const dsModels = () => (key() ? String(env.LAOLAO_LLM_MODELS || "deepseek-flash,deepseek-v4-pro").split(/[,\s]+/).filter(Boolean) : []);
  const models = () => [...dsModels(), ...(zkey() ? VISION() : [])];
  const route = (m) => (VISION().includes(m) && zkey() ? { key: zkey(), url: zbase() + "/chat/completions" } : dsModels().includes(m) ? { key: key(), url: base() + "/chat/completions" } : null);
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
    if (req.method === "GET" && p === "/models") return json(res, 200, { object: "list", data: models().map((id) => ({ id, object: "model", owned_by: "laolao" })) });
    if (req.method !== "POST" || p !== "/chat/completions") return err(res, 404, "没有这个接口");
    if (!key() && !zkey()) return err(res, 503, "捞捞内置的 DeepSeek 还没开通（管理员还没在服务器上填密钥）：先在「设置 → 大脑」里换成本机模型或者填自己的 Key", "not_configured");
    const who = dev.member_name || ("设备" + dev.id);
    const s = slot(who);
    if (s.req >= dailyReq()) return err(res, 429, `今天用捞捞内置 DeepSeek 的次数到上限了（${dailyReq()} 次），明天再用，或者先换本机模型 / 自己的 Key`, "quota");
    if (s.tok >= dailyTok()) return err(res, 429, `今天用捞捞内置 DeepSeek 的量到上限了（${Math.round(dailyTok() / 1e4)} 万 token），明天再用，或者先换本机模型 / 自己的 Key`, "quota");
    if ((running.get(dev.id) || 0) >= maxConc()) return err(res, 429, "这台电脑同时问的太多了，等前面的说完", "busy");
    let j;
    try { j = JSON.parse((await readBody(req, 6e6)).toString("utf8") || "{}"); } catch (e) { return err(res, e.status || 400, e.status ? e.message : "格式不对"); }
    if (!j || !Array.isArray(j.messages) || !j.messages.length) return err(res, 400, "messages 不能是空的");
    const up0 = route(j.model);
    if (!up0) return err(res, VISION().includes(j.model) ? 503 : 400, VISION().includes(j.model) ? "捞捞内置的看图模型还没开通（管理员没在服务器上填智谱的 Key）" : `捞捞内置只能用这几个模型：${models().join("、")}`, VISION().includes(j.model) ? "not_configured" : "laolao_error");
    if (j.max_tokens != null) j.max_tokens = Math.min(Math.max(1, +j.max_tokens || 1), maxOut());
    j.n = 1;
    if (j.stream) j.stream_options = { include_usage: true };
    delete j.user;

    s.req++; save();
    running.set(dev.id, (running.get(dev.id) || 0) + 1);
    const done = () => { const n = (running.get(dev.id) || 1) - 1; if (n > 0) running.set(dev.id, n); else running.delete(dev.id); };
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
        if (m) { s.tok += +m[1]; save(); }
        if (r.statusCode >= 400) log(`捞捞内置 DeepSeek：${who} 的请求 DeepSeek 回了 ${r.statusCode}`);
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
    return { configured: !!key(), vision: !!zkey(), keyTail: key() ? key().slice(-4) : "", models: models(), limits: { dailyReq: dailyReq(), dailyTokens: dailyTok(), concurrency: maxConc() },
      days: ks.map((d) => ({ day: d, members: Object.entries(use[d]).map(([name, v]) => ({ name, ...v })).sort((a, b) => b.tok - a.tok) })) };
  }
  return { handle, stats };
}

module.exports = { create };
