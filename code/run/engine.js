// 网页这头的调度：一个编译线程、一个运行线程、一个 Python 线程。全在这台设备上，服务器只发文件
const url = (f) => new URL(f, import.meta.url);
const canWait = () => self.crossOriginIsolated === true && typeof SharedArrayBuffer !== "undefined";
let seq = 0;
export class Engine {
  constructor(on) { this.on = on; this.w = {}; this.wait = new Map(); this.cur = null; this.ready = { cc: false, py: false }; }
  #worker(kind) {
    if (this.w[kind]) return this.w[kind];
    const w = new Worker(url(kind === "cc" ? "cc-worker.js" : kind === "py" ? "py-worker.js" : "run-worker.js"), { type: "module", name: "laolao-" + kind });
    w.onmessage = ({ data: m }) => this.#msg(kind, m);
    w.onerror = (e) => { e.preventDefault && e.preventDefault(); this.#dead(kind, e.message || "线程没启动起来"); };
    return (this.w[kind] = w);
  }
  #dead(kind, why) {
    const w = this.w[kind]; if (w) w.terminate(); delete this.w[kind]; if (kind !== "run") this.ready[kind] = false;
    for (const [id, p] of this.wait) if (p.kind === kind) { this.wait.delete(id); p.no(new Error(why)); }
    if (this.cur && this.cur.kind === kind) { const c = this.cur; this.cur = null; c.no(new Error(why)); }
  }
  #ask(kind, m) { const id = ++seq; return new Promise((ok, no) => { this.wait.set(id, { kind, ok, no }); this.#worker(kind).postMessage({ ...m, id }); }); }
  #msg(kind, m) {
    if (m.type === "load") { this.on.load && this.on.load(kind, m.done, m.total); return; }
    if (m.type === "compiling") { this.ready.cc = true; this.on.phase && this.on.phase("compiling"); return; }
    const p = this.wait.get(m.id);
    if (p && ["compiled", "checked", "ready", "fail"].includes(m.type)) { this.wait.delete(m.id); if (m.type !== "fail") this.ready[kind] = true; m.type === "fail" ? p.no(new Error(m.error)) : p.ok(m); return; }
    const c = this.cur; if (!c || c.id !== m.id) return;
    if (m.type === "started") { if (kind === "py") this.ready.py = true; c.started(); return; }
    if (m.type === "out") { for (const [fd, b] of m.parts) c.on.out(fd, b); return; }
    if (m.type === "ub") { c.on.ub && c.on.ub(m); return; }
    if (m.type === "need") { c.asking = m.kind; c.pause(); c.on.need(m.kind); return; }
    if (m.type === "more") { c.rec = m.rec; c.asking = m.kind; c.pause(); c.on.need(m.kind); return; }
    if (m.type === "done") { c.pause(); this.cur = null; c.ok(m); return; }
    if (m.type === "fail") { c.pause(); this.cur = null; c.no(new Error(m.error)); }
  }
  warm(lang) { const k = lang === "python" ? "py" : "cc"; return this.#ask(k, { type: "warm", lang }).then(() => { this.ready[k] = true; }); }
  compile(code, opts) { return this.#ask("cc", { type: "compile", code, opts }); }
  check(code, opts) { return this.#ask("cc", { type: "check", code, opts }); }
  // job: { lang, wasm, key, code, args, files, stdin, eof, limitMs } → { done, send, stop }
  run(job, on) {
    if (this.cur) this.stop();
    const kind = job.lang === "python" ? "py" : "run", id = ++seq, sab = !job.eof && canWait() ? new SharedArrayBuffer(16 + 65536) : null, intr = kind === "py" && canWait() ? new SharedArrayBuffer(4) : null;
    const c = { id, kind, on, sab, intr, typed: job.stdin || "", keys: [], eof: !!job.eof, rec: null, asking: null, timer: 0 };
    c.pause = () => clearTimeout(c.timer);
    c.started = () => { c.pause(); on.started && on.started(); if (job.limitMs) c.timer = setTimeout(() => { if (this.cur === c) { this.cur = null; this.#kill(kind); c.ok({ type: "done", code: 124, timeout: true, files: [], ms: job.limitMs }); } }, job.limitMs); };
    c.go = () => this.#worker(kind).postMessage({ type: "run", id, wasm: job.wasm, key: job.key, code: job.code, args: job.args, files: job.files, stdin: c.sab ? job.stdin : c.typed, keys: c.keys, eof: c.eof, sab: c.sab, intr: c.intr, rec: c.rec, maxOutput: job.maxOutput });
    const done = new Promise((ok, no) => { c.ok = ok; c.no = no; });
    this.cur = c; c.go();
    return done;
  }
  #kill(kind) { const w = this.w[kind]; if (w) { w.terminate(); delete this.w[kind]; } if (kind === "py") this.ready.py = false; }
  send(text) {   // null = 没有更多输入了
    const c = this.cur; if (!c || !c.asking) return; const k = c.asking; c.asking = null;
    if (c.sab) { const ctl = new Int32Array(c.sab, 0, 4); if (text == null) Atomics.store(ctl, 1, -1); else { const b = new TextEncoder().encode(text).subarray(0, 65536); new Uint8Array(c.sab, 16).set(b); Atomics.store(ctl, 1, b.length); } Atomics.store(ctl, 0, 1); Atomics.notify(ctl, 0); return; }
    if (text == null) c.eof = true; else if (k === "key") c.keys.push(text.charCodeAt(0) || 10); else c.typed += text;
    c.go();
  }
  stop() {
    const c = this.cur; if (!c) return; this.cur = null; c.pause();
    if (c.intr) new Int32Array(c.intr)[0] = 2;
    this.#kill(c.kind); c.ok({ type: "done", stopped: true, code: 130, files: [], ms: 0 });
    if (c.kind === "py") setTimeout(() => this.warm("python").catch(() => {}), 50);
  }
  get busy() { return !!this.cur; }
}
