// 最小的 WebSocket 客户端（不装第三方库）：连上 wss / ws、带自定义请求头、收发文字帧、自动回 pong、分片帧拼起来
//   ws = connect(url, { headers, timeoutMs }) → Promise<{ send(text), close(), on(ev, fn) }>
//   事件：message(text)、close(code, reason)、error(err)
"use strict";
const net = require("net"), tls = require("tls"), crypto = require("crypto");

function connect(url, o = {}) {
  const u = new URL(url), secure = u.protocol === "wss:", port = +u.port || (secure ? 443 : 80);
  const key = crypto.randomBytes(16).toString("base64");
  return new Promise((resolve, reject) => {
    const sock = secure ? tls.connect({ host: u.hostname, port, servername: u.hostname }) : net.connect({ host: u.hostname, port });
    const ev = { message: [], close: [], error: [] }, fire = (k, ...a) => { for (const f of ev[k]) { try { f(...a); } catch (e) {} } };
    let buf = Buffer.alloc(0), open = false, closed = false, frag = null;
    const timer = setTimeout(() => { if (!open) { sock.destroy(); reject(new Error("连实时服务太久了")); } }, o.timeoutMs || 15000);
    const head = [`GET ${u.pathname}${u.search} HTTP/1.1`, `Host: ${u.host}`, "Upgrade: websocket", "Connection: Upgrade", `Sec-WebSocket-Key: ${key}`, "Sec-WebSocket-Version: 13",
      ...Object.entries(o.headers || {}).map(([k, v]) => `${k}: ${v}`), "", ""].join("\r\n");
    sock.on(secure ? "secureConnect" : "connect", () => sock.write(head));
    const frame = (op, data) => {
      const p = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8"), mask = crypto.randomBytes(4);
      const n = p.length, h = n < 126 ? Buffer.from([0x80 | op, 0x80 | n]) : n < 65536 ? Buffer.from([0x80 | op, 0x80 | 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | op, 0x80 | 127, 0, 0, 0, 0]), (() => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; })()]);
      const m = Buffer.alloc(n); for (let i = 0; i < n; i++) m[i] = p[i] ^ mask[i & 3];
      return Buffer.concat([h, mask, m]);
    };
    const api = {
      send: (text) => { if (!open || closed) return false; sock.write(frame(1, text)); return true; },
      close: (code = 1000) => { if (closed) return; closed = true; try { const b = Buffer.alloc(2); b.writeUInt16BE(code); sock.write(frame(8, b)); } catch (e) {} setTimeout(() => sock.destroy(), 300); },
      on: (k, f) => { if (ev[k]) ev[k].push(f); return api; },
      get open() { return open && !closed; },
    };
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!open) {
        const i = buf.indexOf("\r\n\r\n"); if (i < 0) return;
        const res = buf.slice(0, i).toString("utf8"); buf = buf.slice(i + 4);
        const st = +(res.match(/^HTTP\/1\.1 (\d+)/) || [])[1];
        const acc = crypto.createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
        if (st !== 101 || !new RegExp("sec-websocket-accept:\\s*" + acc.replace(/[+/=]/g, "\\$&"), "i").test(res)) { clearTimeout(timer); sock.destroy(); reject(Object.assign(new Error("实时服务不让连（" + (st || "?") + "）"), { status: st, body: res.slice(0, 300) })); return; }
        open = true; clearTimeout(timer); resolve(api);
      }
      for (;;) {
        if (buf.length < 2) return;
        const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80; let n = buf[1] & 127, off = 2;
        if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); off = 4; } else if (n === 127) { if (buf.length < 10) return; n = buf.readUInt32BE(6); off = 10; }
        if (masked) off += 4;
        if (buf.length < off + n) return;
        let p = buf.slice(off, off + n); if (masked) { const mk = buf.slice(off - 4, off); p = Buffer.from(p.map((b, i) => b ^ mk[i & 3])); }
        buf = buf.slice(off + n);
        if (op === 9) { if (!closed) sock.write(frame(10, p)); continue; }
        if (op === 10) continue;
        if (op === 8) { closed = true; sock.destroy(); fire("close", p.length >= 2 ? p.readUInt16BE(0) : 1005, p.slice(2).toString("utf8")); return; }
        if (op === 0) { if (frag) frag.push(p); if (fin && frag) { const all = Buffer.concat(frag); frag = null; fire("message", all.toString("utf8")); } continue; }
        if (op === 1 || op === 2) { if (fin) fire("message", p.toString("utf8")); else frag = [p]; }
      }
    });
    sock.on("error", (e) => { if (!open) { clearTimeout(timer); reject(e); } else fire("error", e); });
    sock.on("close", () => { if (open && !closed) { closed = true; fire("close", 1006, "断开了"); } });
  });
}

module.exports = { connect };
