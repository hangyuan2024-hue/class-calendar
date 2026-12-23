// 捞小智 · 本机大模型接口（OpenAI 兼容：/v1/models、/v1/chat/completions）
//   给捞捞思维导图（learn/mindmap/）用：它本身就能接「自定义兼容接口」，只是原来只能填外面平台的地址和 Key。
//   这里在本机开一个同样格式的接口，背后是捞小智（训练、考试通过的 LoRA 自动换上），导图里提问、生成、复核都由本机模型回答，
//   回答照样按导图自己的方式变成节点。不改导图模块的代码：一键接入走的是它自己的 /api/ai/config 接口，填「自定义接口」那一栏。
//   · 只听 127.0.0.1；要带 Key（本机随机生成，存在 dir/localapi.json）
//   · 这台电脑在算训练任务时回 503，说清楚原因；请求里要的输出太长就截到本机放得下的长度
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");
const crypto = require("crypto");

const MODEL = "laolao-xiaozhi";
const PORT = 18321;

function create(o) {
  const F = path.join(o.dir(), "localapi.json");
  let st = {};
  try { st = JSON.parse(fs.readFileSync(F, "utf8")); } catch (e) {}
  if (!st.key) { st.key = "lx-" + crypto.randomBytes(18).toString("hex"); saveSt(); }
  function saveSt() { try { fs.mkdirSync(path.dirname(F), { recursive: true }); fs.writeFileSync(F, JSON.stringify(st, null, 1)); } catch (e) {} }
  let server = null, port = null, served = 0;
  const log = (m) => { try { o.log && o.log("本机接口：" + m); } catch (e) {} };
  const json = (res, code, v) => { res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }); res.end(JSON.stringify(v)); };
  const err = (res, code, msg, type = "server_error") => json(res, code, { error: { message: msg, type } });

  // 网页版的思维导图（在浏览器里跑）也能接：只放行捞捞自己的网站和本机页面；公网页面访问本机要回 Private-Network 那一项
  const okOrigin = (x) => /^https:\/\/([a-z0-9-]+\.)*laolaokechengbiao\.cn$/i.test(x) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(x);
  async function handle(req, res) {
    const origin = req.headers.origin;
    if (origin) {
      if (!okOrigin(origin)) { req.resume(); return err(res, 403, "只给捞捞的网站和本机页面用", "invalid_request_error"); }
      res.setHeader("Access-Control-Allow-Origin", origin); res.setHeader("Vary", "Origin");
      if (req.method === "OPTIONS") {
        res.writeHead(204, { "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Private-Network": "true", "Access-Control-Max-Age": "600" });
        return res.end();
      }
    }
    const u = (req.url || "").split("?")[0].replace(/\/+$/, "");
    if (u === "/mcp") return mcp(req, res);
    if (u === "/v1/models" || u === "/models") return json(res, 200, { object: "list", data: [{ id: MODEL, object: "model", owned_by: "laolao" }] });
    if (u !== "/v1/chat/completions" && u !== "/chat/completions") return err(res, 404, "没有这个接口（只有 /v1/models、/v1/chat/completions、/mcp）", "invalid_request_error");
    if (req.method !== "POST") return err(res, 405, "要用 POST", "invalid_request_error");
    if ((req.headers.authorization || "") !== "Bearer " + st.key) { req.resume(); return err(res, 401, "Key 不对：在捞小智「接入思维导图」里看本机的 Key", "invalid_api_key"); }
    let size = 0; const parts = [];
    for await (const c of req) { size += c.length; if (size > 24e6) return err(res, 413, "请求太大", "invalid_request_error"); parts.push(c); }
    let body; try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch (e) { return err(res, 400, "不是 JSON", "invalid_request_error"); }
    if (!Array.isArray(body.messages)) return err(res, 400, "缺 messages", "invalid_request_error");
    const busy = o.busy && o.busy();
    if (busy) return err(res, 503, `这台电脑正在算「${busy}」，显卡腾不出来：先在捞小智里暂停计算再试`);
    const eyes = body.messages.some((m) => Array.isArray(m.content) && m.content.some((c) => c && c.type === "image_url"));
    let be;
    try { be = await o.backend({ eyes }); } catch (e) { return err(res, 503, "本机大模型没启动起来：" + e.message); }
    // 输出长度：导图那边默认要几千到几万 token；本机上下文放不下那么多，截到 maxOut
    const maxOut = o.maxOut || 4096;
    const out = { ...body, model: "local", max_tokens: Math.min(+body.max_tokens || +body.max_completion_tokens || maxOut, maxOut) };
    delete out.max_completion_tokens;
    if (be.extra) Object.assign(out, be.extra);
    const data = Buffer.from(JSON.stringify(out));
    served++;
    // 捞小智用的是云端大脑：不起本机模型，直接问它（导图要流式就一段一段写回去，格式和 OpenAI 一样）
    if (typeof be.chat === "function") return viaChat(be.chat, body, out.max_tokens, res);
    const up = http.request(be.url.replace(/\/+$/, "") + "/v1/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": data.length } }, (r) => {
      res.writeHead(r.statusCode, { "Content-Type": r.headers["content-type"] || "application/json", "Cache-Control": "no-store" });
      r.pipe(res);
      r.on("error", () => res.end());
    });
    up.on("error", (e) => { if (!res.headersSent) err(res, 502, "本机大模型没回应：" + e.message); else res.end(); });
    res.on("close", () => { if (!res.writableEnded) up.destroy(); });
    up.end(data);
    try { o.touch && o.touch(); } catch (e) {}
  }

  async function viaChat(chat, body, maxTokens, res) {
    const id = "chatcmpl-" + crypto.randomBytes(8).toString("hex"), created = Math.floor(Date.now() / 1000), stream = !!body.stream;
    let closed = false; res.on("close", () => { closed = true; });
    const chunk = (delta, finish) => "data: " + JSON.stringify({ id, object: "chat.completion.chunk", created, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish || null }] }) + "\n\n";
    if (stream) { res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store" }); res.write(chunk({ role: "assistant" })); }
    let sent = "";
    try {
      const r = await chat(body.messages, { maxTokens, temperature: body.temperature, think: false, ...(stream ? { onDelta: (d) => { if (closed || !d) return; sent += d; res.write(chunk({ content: d })); } } : {}) });
      const text = String((r && typeof r === "object" ? (r.content || r.text || "") : r) || "");
      if (stream) { if (!closed) { if (text.startsWith(sent) && text.length > sent.length) res.write(chunk({ content: text.slice(sent.length) })); else if (!sent && text) res.write(chunk({ content: text })); res.write(chunk({}, "stop")); res.end("data: [DONE]\n\n"); } }
      else json(res, 200, { id, object: "chat.completion", created, model: MODEL, choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] });
    } catch (e) {
      if (stream) { if (!closed) res.end("data: " + JSON.stringify({ error: { message: "捞小智的大脑出错了：" + e.message } }) + "\n\n"); }
      else err(res, 502, "捞小智的大脑出错了：" + e.message);
    }
    try { o.touch && o.touch(); } catch (e) {}
  }

  // ---------- MCP（外面的 AI 通过捞小智操作 Blender 等）：Streamable HTTP，只回 JSON，不开推送流 ----------
  //   Cursor / Claude Code 直接填 http://127.0.0.1:端口/mcp + Authorization: Bearer Key；Claude 桌面版用 mcp-stdio.js 转一下
  const MCP_VERS = ["2025-06-18", "2025-03-26", "2024-11-05"];
  async function mcp(req, res) {
    if (req.headers.origin) { req.resume(); return json(res, 403, { error: "MCP 接口不给网页用" }); }
    if ((req.headers.authorization || "") !== "Bearer " + st.key) { req.resume(); return json(res, 401, { error: "Key 不对：在捞小智「接入 Blender」里看本机的 Key" }); }
    if (req.method !== "POST") { req.resume(); res.writeHead(405, { Allow: "POST" }); return res.end(); }
    if (!o.mcp) { req.resume(); return json(res, 503, { error: "这个版本没有带 MCP 工具" }); }
    let size = 0; const parts = [];
    for await (const c of req) { size += c.length; if (size > 8e6) return json(res, 413, { error: "请求太大" }); parts.push(c); }
    let body; try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch (e) { return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "不是 JSON" } }); }
    const one = async (m) => {
      if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return m && m.id != null ? { jsonrpc: "2.0", id: m.id, error: { code: -32600, message: "请求格式不对" } } : null;
      if (m.id == null) return null;   // 通知（notifications/initialized 等）：不用回
      const ok = (result) => ({ jsonrpc: "2.0", id: m.id, result }), bad = (code, message) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
      try {
        switch (m.method) {
          case "initialize": {
            const want = m.params && m.params.protocolVersion;
            mcpSeen = Date.now(); mcpWho = (m.params && m.params.clientInfo && (m.params.clientInfo.title || m.params.clientInfo.name)) || null; log("外面的 AI 接进来了：" + (mcpWho || "未知"));
            return ok({ protocolVersion: MCP_VERS.includes(want) ? want : MCP_VERS[0], capabilities: { tools: { listChanged: false } }, serverInfo: { name: "laolao-xiaozhi", title: "捞小智", version: o.version || "1" },
              instructions: o.mcp.instructions || "捞小智把你的请求转给老师电脑上的 Blender。先 blender_scene 看场景，再一步一步 blender_run；出错看 hints 改。" });
          }
          case "ping": return ok({});
          case "tools/list": return ok({ tools: await o.mcp.tools() });
          case "tools/call": {
            const p = m.params || {};
            mcpCalls++; try { o.touch && o.touch(); } catch (e) {}
            try { return ok(await o.mcp.call(p.name, p.arguments || {}, mcpWho)); }
            catch (e) { return ok({ content: [{ type: "text", text: "出错了：" + e.message }], isError: true }); }
          }
          default: return bad(-32601, "没有这个方法：" + m.method);
        }
      } catch (e) { return bad(-32603, e.message); }
    };
    const out = Array.isArray(body) ? (await Promise.all(body.map(one))).filter(Boolean) : await one(body);
    if (!out || (Array.isArray(out) && !out.length)) { res.writeHead(202); return res.end(); }
    return json(res, 200, out);
  }
  let mcpSeen = null, mcpCalls = 0, mcpWho = null;

  function start() {
    if (server) return Promise.resolve(port);
    const base = o.port || PORT;
    return new Promise((resolve, reject) => {
      let p = base;
      const s = http.createServer((q, r) => handle(q, r).catch((e) => { if (!r.headersSent) err(r, 500, e.message); else r.end(); }));
      s.on("error", (e) => { if (e.code === "EADDRINUSE" && p < base + 5) { p++; s.listen(p, "127.0.0.1"); } else reject(e); });
      s.listen(p, "127.0.0.1", () => { server = s; port = p; st.on = true; st.port = p; saveSt(); log("开在 127.0.0.1:" + p); resolve(p); });
    });
  }
  function stop(remember = true) { if (server) { try { server.close(); } catch (e) {} } server = null; port = null; if (remember) { st.on = false; saveSt(); } }
  const info = () => ({ on: !!server, url: port ? `http://127.0.0.1:${port}/v1` : null, mcp: port ? `http://127.0.0.1:${port}/mcp` : null, mcpSeen, mcpCalls, model: MODEL, key: st.key, served, connected: st.connected || null });

  // ---------- 一键接入捞捞思维导图：用它自己的 /api/ai/config，把「自定义接口」填成本机接口并设为正在用的；记下原来用的哪一家，断开时换回去 ----------
  function mmReq(mport, method, p, body) {
    return new Promise((resolve, reject) => {
      const d = body ? Buffer.from(JSON.stringify(body)) : null;
      const r = http.request({ host: "127.0.0.1", port: mport, method, path: p, timeout: 8000, headers: d ? { "Content-Type": "application/json", "Content-Length": d.length } : {} }, (res) => {
        let s = ""; res.setEncoding("utf8"); res.on("data", (c) => (s += c));
        res.on("end", () => { let j = null; try { j = JSON.parse(s); } catch (e) {} res.statusCode >= 400 ? reject(new Error((j && j.error) || "思维导图回了 " + res.statusCode)) : resolve(j); });
      });
      r.on("timeout", () => r.destroy(new Error("思维导图没响应"))); r.on("error", reject); r.end(d);
    });
  }
  const keep = (cfg) => Object.fromEntries(Object.entries(cfg.profiles).map(([k, p]) => [k, { baseURL: p.baseURL, model: p.model, maxOutputTokens: p.maxOutputTokens }]));
  async function connect(mindmap) {
    const p = await start();   // 先把接口开起来：自动填不了时，用户照着手动填也能用
    const mport = await mindmap.find();
    if (!mport) throw new Error("没找到正在运行的捞捞思维导图：先在捞捞课程表电脑版里打开「思维导图」（或者启动独立版），再点接入；也可以在导图的大模型设置里手动填下面这些");
    const cfg = await mmReq(mport, "GET", "/api/ai/config");
    if (cfg && cfg.shared) throw Object.assign(new Error("这份思维导图用的是「课内学习」的统一 AI 设置，没法从这边自动填：在课程顶栏的 AI 设置里选「自定义接口」，把下面的地址、模型、Key 填进去保存就行"), { manual: info() });
    if (!cfg || !cfg.profiles || !cfg.profiles.custom) throw Object.assign(new Error("这个版本的思维导图没有「自定义接口」一栏，没法自动填：在它的大模型设置里手动填下面的地址、模型、Key"), { manual: info() });
    const was = cfg.activeProvider === "custom" && /^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(cfg.profiles.custom.baseURL) ? (st.connected && st.connected.was) || "deepseek" : cfg.activeProvider;
    const wasCustom = cfg.activeProvider === "custom" && !/^http:\/\/127\.0\.0\.1:\d+\/v1$/.test(cfg.profiles.custom.baseURL) ? cfg.profiles.custom : (st.connected && st.connected.wasCustom) || null;
    const profiles = keep(cfg);
    profiles.custom = { baseURL: `http://127.0.0.1:${p}/v1`, model: MODEL, apiKey: st.key, maxOutputTokens: Math.max(1024, o.maxOut || 4096) };
    await mmReq(mport, "PUT", "/api/ai/config", { revision: cfg.revision, activeProvider: "custom", profiles });
    st.connected = { at: Date.now(), port: mport, was, wasCustom: wasCustom ? { baseURL: wasCustom.baseURL, model: wasCustom.model } : null }; saveSt();
    log("接入了思维导图（127.0.0.1:" + mport + "），原来用的是 " + was);
    return info();
  }
  async function disconnect(mindmap) {
    const mport = await mindmap.find();
    if (mport && st.connected) {
      const cfg = await mmReq(mport, "GET", "/api/ai/config");
      const profiles = keep(cfg);
      // 自定义那一栏：原来填的是别的平台就填回去（Key 要用户自己再填一次：我们没存别人的 Key），原来空着就清空
      profiles.custom = st.connected.wasCustom ? { ...st.connected.wasCustom, clearKey: true } : { baseURL: "", model: "", clearKey: true };
      await mmReq(mport, "PUT", "/api/ai/config", { revision: cfg.revision, activeProvider: st.connected.was || "deepseek", profiles });
    }
    st.connected = null; saveSt(); stop();
    return info();
  }
  if (st.on) start().catch((e) => log("没开起来：" + e.message));
  return { start, stop, info, connect, disconnect, key: () => st.key };
}

module.exports = { create, MODEL, PORT };
