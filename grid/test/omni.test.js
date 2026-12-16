// 视频直连（Qwen-Omni-Realtime）的离线测试：本机起一个假的实时服务（WebSocket），不连阿里
"use strict";
const assert = require("assert");
const http = require("http"), crypto = require("crypto");
const OMNI = require("../app/omni");
const ok = (m) => console.log("✓ " + m);

// 假的实时服务：握手、收客户端的（带掩码的）帧、发不带掩码的帧
function fakeServer(onConn) {
  const srv = http.createServer();
  srv.on("upgrade", (req, sock) => {
    const acc = crypto.createHash("sha1").update(req.headers["sec-websocket-key"] + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acc}\r\n\r\n`);
    let buf = Buffer.alloc(0); const got = [];
    const sendJ = (o) => { const p = Buffer.from(JSON.stringify(o)); const h = p.length < 126 ? Buffer.from([0x81, p.length]) : Buffer.from([0x81, 126, p.length >> 8, p.length & 255]); sock.write(Buffer.concat([h, p])); };
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (buf.length < 2) return;
        let n = buf[1] & 127, off = 2; if (n === 126) { n = buf.readUInt16BE(2); off = 4; } else if (n === 127) { n = buf.readUInt32BE(6); off = 10; }
        if (buf.length < off + 4 + n) return;
        const mk = buf.slice(off, off + 4), p = Buffer.from(buf.slice(off + 4, off + 4 + n).map((b, i) => b ^ mk[i & 3])); const op = buf[0] & 15; buf = buf.slice(off + 4 + n);
        if (op === 1) { const j = JSON.parse(p.toString("utf8")); got.push(j); conn.onEvent && conn.onEvent(j); }
      }
    });
    const conn = { req, got, sendJ, sock }; onConn(conn);
  });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv)));
}

(async () => {
  let conn = null;
  const srv = await fakeServer((c) => { conn = c; });
  const url = `ws://127.0.0.1:${srv.address().port}/api-ws/v1/realtime`;
  const audio = [], tools = [], texts = []; let stops = 0, done = "";
  const O = OMNI.create({ token: async () => ({ token: "st-temp", url, model: "qwen3-omni-flash-realtime" }),
    tools: { do_task: async (a) => { tools.push(a); return "做好了：在放晴天"; } },
    onAudio: (b) => audio.push(b), onAudioStop: () => stops++, onText: (t) => texts.push(t), onDone: (t) => { done = t; } });
  await O.open();
  assert.equal(conn.req.headers.authorization, "Bearer st-temp", "临时钥匙放在请求头里");
  assert.ok(/model=qwen3-omni-flash-realtime/.test(conn.req.url));
  await new Promise((r) => setTimeout(r, 30));
  const su = conn.got.find((e) => e.type === "session.update");
  assert.ok(su && su.session.turn_detection === null && su.session.tools.some((t) => t.name === "do_task" && t.type === "function") && /捞小智/.test(su.session.instructions), "会话设置：手动分句、带工具、带说明");
  ok("连上假的实时服务：临时钥匙在请求头里，先发会话设置（手动分句、工具、说明）");

  // 一句话：原声分段 + 两张画面 + 提交 + 要回答
  const pcm = new Int16Array(16000).fill(100);
  await O.turn({ pcm, images: ["AAAA", "BBBB"] });
  await new Promise((r) => setTimeout(r, 300));
  const ty = conn.got.map((e) => e.type);
  assert.deepEqual(ty.slice(ty.indexOf("input_audio_buffer.append")), ["input_audio_buffer.append", "input_audio_buffer.append", "input_audio_buffer.append", "input_audio_buffer.append", "input_audio_buffer.append", "input_image_buffer.append", "input_image_buffer.append", "input_audio_buffer.commit", "response.create"], JSON.stringify(ty));
  ok("一句话：原声分段送过去、跟着两张屏幕画面、提交、要它回答");

  // 它开口说、调工具（做事）、做完再说
  conn.sendJ({ type: "response.created", response: { id: "r1" } });
  conn.sendJ({ type: "response.audio.delta", delta: "UklGRg==" });
  conn.sendJ({ type: "response.audio_transcript.delta", delta: "好的，" });
  conn.sendJ({ type: "response.function_call_arguments.done", call_id: "c1", name: "do_task", arguments: JSON.stringify({ goal: "在网易云里放晴天" }) });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(tools, [{ goal: "在网易云里放晴天" }]); assert.deepEqual(audio, ["UklGRg=="]);
  const out = conn.got.find((e) => e.type === "conversation.item.create" && e.item.type === "function_call_output");
  assert.ok(out && out.item.call_id === "c1" && /在放晴天/.test(out.item.output)); assert.equal(conn.got[conn.got.length - 1].type, "response.create", "交了结果再让它接着说");
  conn.sendJ({ type: "response.audio_transcript.delta", delta: "放上了" }); conn.sendJ({ type: "response.done" });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(done, "好的，放上了");
  ok("它开口说（声音一段段交给界面放）、调工具做事、把结果交回去再接着说");

  // 老师插话：它别说了
  conn.sendJ({ type: "response.created", response: { id: "r2" } }); conn.sendJ({ type: "response.audio.delta", delta: "AAAA" });
  await new Promise((r) => setTimeout(r, 30));
  O.interrupt(); await new Promise((r) => setTimeout(r, 30));
  assert.ok(conn.got.some((e) => e.type === "response.cancel") && stops >= 1, "打断：告诉它别说了、界面停止放");
  ok("老师插话：它马上闭嘴");
  O.close(); srv.close();
  console.log("视频直连：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
