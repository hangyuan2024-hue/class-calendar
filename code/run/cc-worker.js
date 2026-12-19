// 编译线程：浏览器里的 Clang 22。代码不离开这台设备
import { zst, bytes, fetchRaw, SIZE } from "./load.js";
import { ccArgs, fixMain, pchOk } from "./flags.js";
let cc, pch, loading, pchLoading; const td = new TextDecoder();
const post = (m, t) => self.postMessage(m, t || []);
function meter(total) { let n = 0, last = 0; return (k) => { n += k; const t = performance.now(); if (t - last > 60 || n >= total) { last = t; post({ type: "load", done: Math.min(n, total), total }); } }; }
async function load() {
  if (cc) return cc;
  if (!loading) loading = (async () => {
    const m = meter(SIZE["engine/clang.zst"] + SIZE["engine/sysroot.zst"]);
    // cc.js 会自己去取这几个文件：换成压缩版
    self.fetch = async (u, o) => { const n = String(u.url || u).split("/").pop();
      if (n === "llvm.core.wasm") return new Response(await zst("engine/clang.zst", m), { headers: { "content-type": "application/wasm" } });
      if (n === "llvm-resources.tar") return new Response(await zst("engine/sysroot.zst", m));
      return fetchRaw(u, o); };
    const mod = await import("./engine/cc.js");
    try { await mod.runClang(["clang", "--version"], {}, { stdout() {}, stderr() {}, fetchProgress() {} }); } finally { self.fetch = fetchRaw; }
    return (cc = mod);
  })().catch((e) => { loading = null; throw e; });
  return loading;
}
async function loadPch() {
  if (pch) return pch;
  if (!pchLoading) pchLoading = zst("engine/std-pch.zst", meter(SIZE["engine/std-pch.zst"])).then(bytes).then((b) => (pch = b)).catch(() => { pchLoading = null; return null; });   // 下不下来也能编，只是慢一点
  return pchLoading;
}
async function clang(args, files) {
  let diag = ""; const w = (b) => { if (b) diag += td.decode(b, { stream: true }); };
  try { const out = await cc.runClang(args, files, { stdout: w, stderr: w, fetchProgress() {} }); return { out, diag }; }
  catch (e) { if (e instanceof cc.Exit) return { out: null, diag }; throw e; }
}
let chain = Promise.resolve();
self.onmessage = ({ data: q }) => {
  chain = chain.then(async () => {
    try {
      if (q.type === "warm") { await load(); if (q.lang === "cpp") await loadPch(); post({ type: "ready", id: q.id }); return; }
      await load();
      const { code, voidMain } = fixMain(q.code, q.opts.lang), t = performance.now();
      const usePch = pchOk(q.opts) && /#\s*include\s*<(iostream|bits\/stdc\+\+\.h|vector|string|algorithm|map|set|queue|stack|iomanip|sstream|cmath|cstdio|cstring|memory|unordered_map)>/.test(code) ? await loadPch() : null;
      const { args, src } = ccArgs({ ...q.opts, voidMain }, !!usePch), files = { [src]: code }; if (usePch) files["std.pch"] = usePch;
      if (q.type === "check") {   // 只看有没有写错（边写边标红）
        const a = []; for (let i = 0; i < args.length; i++) { const x = args[i]; if (x === "-o") { i++; continue; } if (/^(-l|-Wl|\/usr)/.test(x) && !(args[i - 1] === "-include")) continue; a.push(x); }
        a.splice(1, 0, "-fsyntax-only"); const r = await clang(a, files); post({ type: "checked", id: q.id, diag: r.diag, voidMain }); return;
      }
      post({ type: "compiling", id: q.id });
      let r = await clang(args, files);
      const t1 = performance.now();
      const wasm = r.out && r.out["main.wasm"];
      if (wasm) { const b = wasm.slice(); post({ type: "compiled", id: q.id, wasm: b, diag: r.diag, voidMain, ms: t1 - t }, [b.buffer]); } else post({ type: "compiled", id: q.id, wasm: null, diag: r.diag, voidMain, ms: t1 - t });
    } catch (e) { post({ type: "fail", id: q.id, error: String((e && e.message) || e) }); }
  });
};
