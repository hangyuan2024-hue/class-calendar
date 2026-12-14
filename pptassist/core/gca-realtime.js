// GCA v3 · 实时流式模型适配（gca-realtime）：把 GLM-Realtime 这类「一直连着、推视频帧」的模型接成和 planVision / watch 一样的接口，
//   好在离线测试台上和「每一步调一次看图模型」并排比（成功率、问几次、多快、多少钱），比出来再决定真机用哪个。
//   协议照智谱官方文档（docs.bigmodel.cn「GLM-Realtime」）：
//     连接 wss://open.bigmodel.cn/api/paas/v4/realtime，头 Authorization: Bearer <key>
//     客户端：session.update（session.model / modalities / instructions / beta_fields.chat_mode = "video_passive"；不给 turn_detection = 客户端自己定什么时候说完）
//            input_audio_buffer.append_video_frame（video_frame：base64 的 jpg）
//            conversation.item.create（item：文字输入）、response.create
//     服务端：response.text.delta（delta）/ response.text.done（text）、response.done（一定会发，带 usage）、error（error.type / code / message）
//   注意：官方文档写着「函数调用目前只在语音通话里能用」，所以这里不用工具调用，回答照样是 GCA 的 JSON 文本协议；
//   密钥不进代码、不进安装包：url / headers 由宿主给（可以指向自家服务器的中转，密钥留在服务器上）。
//   这条路还没在真服务上跑过（没有可用的 Key 在这台机器上）：离线测试台的模拟服务按文档的事件跑通了，真用之前先在测试台上比一轮。
"use strict";

let seq = 0;
const eid = () => `gca-${Date.now().toString(36)}-${(++seq).toString(36)}`;
// data:image/png;base64,… → 交给 toJpeg（宿主给：Electron 的 nativeImage 转 jpg）；没给就原样去掉前缀
const b64 = (u, toJpeg) => { if (toJpeg) { try { const j = toJpeg(u); if (j) return j; } catch (e) {} } return String(u).replace(/^data:[^;]+;base64,/, ""); };

function create(o = {}) {
  const WS = o.WS || (typeof WebSocket !== "undefined" ? WebSocket : null);
  const now = o.now || Date.now, log = o.log || (() => {});
  let ws = null, ready = null, instr = "", pending = null, closed = false;
  const usage = { asks: 0, frames: 0, inTok: 0, outTok: 0, ms: 0 };
  function send(ev) { ws.send(JSON.stringify({ event_id: eid(), client_timestamp: now(), ...ev })); }
  function onMsg(raw) {
    let m; try { m = JSON.parse(typeof raw === "string" ? raw : raw && raw.data != null ? raw.data : String(raw)); } catch (e) { return; }
    const p = pending; if (!p) return;
    if (m.type === "response.text.delta" && m.delta) { p.text += m.delta; if (p.onDelta) try { p.onDelta(m.delta); } catch (e) {} }
    else if (m.type === "response.text.done" && m.text && !p.text) p.text = m.text;
    else if (m.type === "response.done") { const u = (m.response && m.response.usage) || {}; usage.inTok += u.input_tokens || u.prompt_tokens || 0; usage.outTok += u.output_tokens || u.completion_tokens || 0; pending = null; clearTimeout(p.timer); p.resolve(p.text); }
    else if (m.type === "error") { pending = null; clearTimeout(p.timer); const e = m.error || {}; p.reject(Object.assign(new Error(`实时模型出错：${e.message || e.code || e.type || "?"}`), { code: e.code || "REALTIME" })); }
  }
  function connect() {
    if (ready) return ready;
    if (!WS) return Promise.reject(Object.assign(new Error("这里没有 WebSocket"), { code: "NOEYES" }));
    if (!o.url) return Promise.reject(Object.assign(new Error("没配实时模型的地址"), { code: "NOEYES" }));
    ready = new Promise((resolve, reject) => {
      try { ws = new WS(o.url, { headers: o.headers || {} }); } catch (e) { ready = null; return reject(e); }
      const t = setTimeout(() => { ready = null; reject(new Error("实时模型连不上（超时）")); }, o.connectMs || 8000);
      const on = (k, f) => (ws.on ? ws.on(k, f) : ws.addEventListener(k, f));
      on("open", () => { clearTimeout(t); resolve(); });
      on("message", (ev) => onMsg(ev && ev.data != null ? ev.data : ev));
      on("error", (e) => { clearTimeout(t); log("实时模型连接出错：" + (e && e.message ? e.message : "?")); if (pending) { const p = pending; pending = null; p.reject(new Error("实时模型连接断了")); } ready = null; reject(e && e.message ? e : new Error("实时模型连接出错")); });
      on("close", () => { ready = null; instr = ""; if (pending) { const p = pending; pending = null; p.reject(new Error("实时模型连接断了")); } });
    });
    return ready;
  }
  // 一问：msgs 是 GCA 的 [系统, 用户]；imgs 是这一问要看的帧（草图 / 局部，先后顺序就是时间顺序）
  async function ask(msgs, imgs = [], po = {}) {
    if (closed) throw new Error("实时会话已经关了");
    await connect();
    const sys = String((msgs[0] && msgs[0].role === "system" && msgs[0].content) || ""), user = String(msgs[msgs.length - 1].content || "");
    // 规划和监工的系统提示不一样：换了就重新配一次会话（同一个连接接着用，上下文里的画面还在）
    if (sys !== instr) { send({ type: "session.update", session: { model: o.model || "glm-realtime-flash", modalities: ["text"], instructions: sys, temperature: 0.2, max_response_output_tokens: o.maxTokens || 900, beta_fields: { chat_mode: "video_passive" } } }); instr = sys; }
    while (pending) await pending.done;
    const t0 = now();
    let res, rej; const done = new Promise((a, b) => { res = a; rej = b; });
    pending = { text: "", resolve: res, reject: rej, done: done.catch(() => {}), onDelta: po.onDelta, timer: setTimeout(() => { if (pending) { const p = pending; pending = null; p.reject(new Error("实时模型回答超时")); } }, o.timeoutMs || 30000) };
    for (const u of imgs) { send({ type: "input_audio_buffer.append_video_frame", video_frame: b64(u, o.toJpeg) }); usage.frames++; }
    send({ type: "conversation.item.create", item: { type: "message", role: "user", content: [{ type: "input_text", text: user }] } });
    send({ type: "response.create" });
    usage.asks++;
    try { return await done; } finally { usage.ms += now() - t0; }
  }
  function close() { closed = true; try { if (ws) ws.close(); } catch (e) {} ws = null; ready = null; }
  // 和 xiaozhi 给 GCA 的接口一样：planVision(msgs, imgs, po) / watch(msgs, imgs)
  return { ask, planVision: Object.assign((m, i, po) => ask(m, i, po), { ok: () => !closed }), watch: (m, i) => ask(m, i), close, usage: () => ({ ...usage }) };
}

module.exports = { create };
