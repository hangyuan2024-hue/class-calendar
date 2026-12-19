// 运行线程：只管跑一个程序。点「停止」就整个关掉，编译器不受影响
import { makeWasi, explainTrap, NeedInput, OutputLimit } from "./wasi.js";
import { makeIO } from "./io.js";
let cache = null, cacheKey = "";
self.onmessage = async ({ data: q }) => {
  const io = makeIO(q), t = performance.now();
  let code = null, trap = null, limit = false, leaks = 0, files = [];
  try {
    if (cacheKey !== q.key || !cache) { cache = await WebAssembly.compile(q.wasm); cacheKey = q.key; }
    const w = makeWasi({ args: ["main", ...(q.args || [])], files: new Map((q.files || []).map(([k, b]) => [k, b && { data: b, len: b.length }])), host: io.host, maxOutput: q.maxOutput || 4e6 });
    try {
      const inst = await WebAssembly.instantiate(cache, w.imports);
      self.postMessage({ type: "started", id: q.id }); io.begin();
      code = w.start(inst);
      if (inst.exports.laolao_heap) leaks = inst.exports.laolao_heap();
    } finally { files = [...w.files].filter(([, f]) => f && f.made).slice(0, 20).map(([k, f]) => [k, f.data.slice(0, Math.min(f.len, 2e6))]); }
  } catch (e) {
    if (e instanceof NeedInput) { io.end(); self.postMessage({ type: "more", id: q.id, kind: io.kind(), rec: io.rec() }); return; }
    if (e instanceof OutputLimit) limit = true; else trap = explainTrap(e);
  }
  io.end();
  self.postMessage({ type: "done", id: q.id, code: trap ? trap.code : code, trap, limit, leaks, files, ms: performance.now() - t - io.waited() });
};
