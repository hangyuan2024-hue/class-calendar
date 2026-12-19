// 我的课 · 调大模型：用服务器上已经填好的 DeepSeek 密钥（LAOLAO_DEEPSEEK_KEY），每天总量有上限；没有密钥、用完了、出错了就返回 null，别处自动改用规则
"use strict";
const http = require("http"), https = require("https");
function create({ env = process.env, log = () => {}, store, today }) {
  const key = () => String(env.LAOLAO_COURSE_KEY || env.LAOLAO_DEEPSEEK_KEY || "").trim(), base = () => String(env.LAOLAO_COURSE_BASE || env.LAOLAO_DEEPSEEK_BASE || "https://api.deepseek.com").replace(/\/+$/, "");
  const model = () => String(env.LAOLAO_COURSE_MODEL || String(env.LAOLAO_LLM_MODELS || "deepseek-flash").split(/[,\s]+/)[0]), cap = () => +env.LAOLAO_COURSE_DAILY_TOKENS || 3e6;
  const used = () => store.use(0, "tok", today()), on = () => !!key() && used() < cap();
  let live = 0; const line = [];
  const slot = () => (live < 4 ? (live++, Promise.resolve()) : new Promise((r) => line.push(r))), free = () => { const n = line.shift(); if (n) n(); else live--; };
  function post(body, onText, signal, to) {
    return new Promise((ok, bad) => {
      const u = new URL(((to && to.base) || base()) + "/chat/completions"), b = Buffer.from(JSON.stringify(body)), L = u.protocol === "http:" ? http : https;
      const rq = L.request(u, { method: "POST", timeout: 180e3, headers: { "content-type": "application/json", "content-length": b.length, authorization: "Bearer " + ((to && to.key) || key()) } }, (r) => {
        let s = "", all = "", tok = 0; r.setEncoding("utf8");
        if (r.statusCode >= 400) { r.on("data", (d) => (s += d)).on("end", () => bad(new Error("大模型回了 " + r.statusCode))); return; }
        if (!body.stream) { r.on("data", (d) => (s += d)).on("end", () => { try { const j = JSON.parse(s); ok({ text: j.choices[0].message.content || "", message: j.choices[0].message, tok: (j.usage && j.usage.total_tokens) || 0 }); } catch (e) { bad(new Error("大模型的回答读不出来")); } }); return; }
        r.on("data", (d) => { s += d; let i; while ((i = s.indexOf("\n")) >= 0) { const l = s.slice(0, i).trim(); s = s.slice(i + 1); if (!l.startsWith("data:")) continue; const x = l.slice(5).trim(); if (x === "[DONE]") continue; try { const j = JSON.parse(x); if (j.usage) tok = j.usage.total_tokens || tok; const c = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content; if (c) { all += c; onText && onText(c); } } catch (e) {} } });
        r.on("end", () => ok({ text: all, tok })); r.on("error", bad);
      });
      rq.on("timeout", () => rq.destroy(new Error("大模型太久没回"))); rq.on("error", bad); if (signal) signal.addEventListener("abort", () => rq.destroy(new Error("停了")), { once: true }); rq.end(b);
    });
  }
  async function chat(sys, user, { json = false, max = 4000, onText = null, temp = 0.2, signal } = {}) {
    if (!on()) return null;
    await slot();
    try {
      for (let k = 0; k < 2; k++) {
        try { const r = await post({ model: model(), messages: [{ role: "system", content: sys }, { role: "user", content: String(user).replace(/〔图[^〕]*〕/g, "〔图〕") }], max_tokens: max, temperature: temp, stream: !!onText, ...(onText ? { stream_options: { include_usage: true } } : {}), ...(json ? { response_format: { type: "json_object" } } : {}) }, onText, signal); store.add(0, "tok", today(), r.tok || Math.ceil((sys.length + user.length + r.text.length) / 1.6)); return r.text; }
        catch (e) { if (signal && signal.aborted) return null; log("我的课：" + e.message); if (onText || k) return null; await new Promise((r) => setTimeout(r, 1500)); }
      }
      return null;
    } finally { free(); }
  }
  async function ask(sys, user, opt = {}) { const t = await chat(sys, user, { ...opt, json: true }); if (!t) return null; const m = /[{[][\s\S]*[}\]]/.exec(t); try { return JSON.parse(m ? m[0] : t); } catch (e) { log("我的课：大模型给的格式不对"); return null; } }
  // 捞小智操作网站用的：带能力表的一轮。可以单独指到更强的模型（LAOLAO_AGENT_*）
  const ag = () => ({ key: String(env.LAOLAO_AGENT_KEY || "").trim() || key(), base: String(env.LAOLAO_AGENT_BASE || "").trim().replace(/\/+$/, "") || base(), model: String(env.LAOLAO_AGENT_MODEL || "").trim() || model() });
  async function turn({ messages, tools, signal }) {
    const to = ag(); if (!to.key) return null; await slot();
    try { for (let k = 0; k < 2; k++) { try { const r = await post({ model: to.model, messages, ...(tools.length ? { tools, tool_choice: "auto" } : {}), max_tokens: 3000, temperature: 0.1, stream: false }, null, signal, to), m = r.message || {}; return { message: { role: "assistant", content: m.content || "", ...(Array.isArray(m.tool_calls) && m.tool_calls.length ? { tool_calls: m.tool_calls } : {}), ...(m.reasoning_content != null ? { reasoning_content: m.reasoning_content } : {}) }, tok: r.tok || Math.ceil(JSON.stringify(messages).length / 2) }; } catch (e) { if (signal && signal.aborted) return null; log("捞小智：" + e.message); if (k) return null; await new Promise((r) => setTimeout(r, 1200)); } } return null; } finally { free(); }
  }
  return { on, chat, ask, used, cap, model, turn, agentOn: () => !!ag().key };
}
module.exports = { create };
