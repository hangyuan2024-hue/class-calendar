// 程序的输入输出（C / C++ / Python 共用）
//   q.sab 有：要输入时原地等网页把这一行送进来；没有：抛 NeedInput，从头重放（q.rec 记着上次的时间、随机数、已经显示过多少字）
import { NeedInput } from "./wasi.js";
export function makeIO(q) {
  const id = q.id, ctl = q.sab && new Int32Array(q.sab, 0, 4), box = q.sab && new Uint8Array(q.sab, 16), te = new TextEncoder();
  const rec = q.rec || { seed: (Math.random() * 2 ** 31) | 0, times: [], out: 0 }; let ti = 0, shown = 0, skip = rec.out, rs = rec.seed, waited = 0, kind = "line";
  let buf = q.stdin ? te.encode(q.stdin) : new Uint8Array(0), eof = !!q.eof, keys = [...(q.keys || [])];
  let q1 = [], size = 0, last = 0;
  const flush = () => { if (!q1.length) return; const m = q1; q1 = []; size = 0; last = performance.now(); self.postMessage({ type: "out", id, parts: m }); };
  const put = (fd, b) => {
    if (skip > 0) { const k = Math.min(skip, b.length); skip -= k; shown += k; b = b.subarray(k); if (!b.length) return; }
    shown += b.length; q1.push([fd, b]); size += b.length;
    if (size > 16384 || performance.now() - last > 33) flush();
  };
  function ask(k) {   // 0 已送来，-1 没有更多输入，-2 停止
    kind = k; flush();
    if (!ctl) { throw new NeedInput(); }
    const t = performance.now(); Atomics.store(ctl, 0, 0); self.postMessage({ type: "need", id, kind: k });
    Atomics.wait(ctl, 0, 0); waited += performance.now() - t;
    const n = Atomics.load(ctl, 1); return n < 0 ? n : box.slice(0, n);
  }
  const host = {
    write: put,
    read(max) {
      while (!buf.length) { if (eof) return buf; const b = ask("line"); if (typeof b === "number") { if (b === -2) throw new NeedInput(); return new Uint8Array(0); } buf = b; }
      const nl = buf.indexOf(10), n = Math.min(max, nl < 0 ? buf.length : nl + 1), r = buf.slice(0, n); buf = buf.slice(n); return r;   // 终端一次给一行
    },
    key(wait) { if (keys.length) return keys.shift(); if (!wait) return 0; if (buf.length) { const c = buf[0]; buf = buf.slice(1); return c; } if (eof) return -1; const b = ask("key"); return typeof b === "number" ? -1 : b[0]; },
    ub(line, col, msg, fatal) { flush(); self.postMessage({ type: "ub", id, line, col, msg, fatal }); },
    sleep(ms) { flush(); if (skip > 0) return; const t = performance.now(); if (ctl) { const s = new Int32Array(new SharedArrayBuffer(4)); Atomics.wait(s, 0, 0, Math.min(ms, 3.6e6)); } else while (performance.now() - t < ms); },
    now() { if (ti < rec.times.length) return rec.times[ti++]; const v = performance.timeOrigin + performance.now(); if (!ctl && rec.times.length < 20000) { rec.times.push(v); ti++; } return v; },
    random(b) { for (let i = 0; i < b.length; i++) { rs = (Math.imul(rs, 1103515245) + 12345) | 0; b[i] = rs >>> 16; } },
  };
  return { host, flush, begin() { last = performance.now(); }, end() { flush(); }, waited: () => waited, kind: () => kind, rec: () => ({ seed: rec.seed, times: rec.times, out: shown }) };
}
