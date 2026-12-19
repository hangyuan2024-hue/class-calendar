// Python 线程：Pyodide（CPython 官方代码编成 WebAssembly），在这台设备上运行
import { zst, fetchRaw, SIZE, V } from "./load.js";
import { makeIO } from "./io.js";
import { NeedInput, OutputLimit } from "./wasi.js";
let py, loading, io, outBytes = 0, max = 4e6;
const post = (m) => self.postMessage(m), te = new TextEncoder(), td = new TextDecoder();
async function load() {
  if (py) return py;
  if (!loading) loading = (async () => {
    const total = SIZE["py/python.zst"] + SIZE["py/python_stdlib.zip"] + SIZE["py/pyodide.asm.mjs"]; let n = 0;
    const tick = (k) => { n += k; post({ type: "load", done: Math.min(n, total), total }); };
    self.fetch = async (u, o) => { const s = String(u.url || u), f = s.split("/").pop().split("?")[0];
      if (f === "pyodide.asm.wasm") return new Response(await zst("py/python.zst", tick), { headers: { "content-type": "application/wasm" } });
      const r = await fetchRaw(u, o); if (f === "python_stdlib.zip") tick(SIZE["py/python_stdlib.zip"]); return r; };
    const { loadPyodide } = await import("./py/pyodide.mjs");
    const base = new URL("./py/", import.meta.url).href;
    const p = await loadPyodide({ indexURL: base, env: { HOME: "/home/pyodide", PYTHONHASHSEED: "0" }, stdLibURL: base + "python_stdlib.zip?v=" + V });
    tick(SIZE["py/pyodide.asm.mjs"]); self.fetch = fetchRaw;
    p.runPython(BOOT); return (py = p);
  })().catch((e) => { loading = null; self.fetch = fetchRaw; throw e; });
  return loading;
}
const BOOT = `
import sys, traceback, builtins, os
def _ll_run(src, name, argv):
    g = {"__name__": "__main__", "__file__": name, "__builtins__": builtins}
    sys.argv = [name] + list(argv)
    sys.setrecursionlimit(1000)
    for m in [m for m, v in sys.modules.items() if getattr(v, "__file__", None) and str(v.__file__).startswith("/home/pyodide/")]: del sys.modules[m]
    import linecache; linecache.cache[name] = (len(src), [l + "\\n" for l in src.split("\\n")], None, name)
    try:
        exec(compile(src, name, "exec"), g)
        return 0
    except SystemExit as e:
        if e.code is None: return 0
        if isinstance(e.code, int): return e.code & 255
        print(e.code, file=sys.stderr); return 1
    except BaseException as e:
        if "NeedInput" in str(e) or "OutputLimit" in str(e): raise
        tb = e.__traceback__
        while tb and tb.tb_frame.f_code.co_filename != name: tb = tb.tb_next
        sys.stdout.flush()
        lines = traceback.format_exception(type(e), e, tb)
        sys.stderr.write("".join(lines)); return 1
    finally:
        try: sys.stdout.flush(); sys.stderr.flush()
        except BaseException: pass
`;
self.onmessage = async ({ data: q }) => {
  try { await load(); } catch (e) { post({ type: "fail", id: q.id, error: String((e && e.message) || e) }); return; }
  if (q.type === "warm") { post({ type: "ready", id: q.id }); return; }
  io = makeIO(q); outBytes = 0; max = q.maxOutput || 4e6; let stop = null;
  const w = (fd) => ({ write: (b) => { if (stop) return b.length; outBytes += b.length; io.host.write(fd, b.slice()); if (outBytes > max) { stop = new OutputLimit(); throw new Error("OutputLimit"); } return b.length; }, isatty: !q.eof });
  py.setStdout(w(1)); py.setStderr(w(2));
  py.setStdin({ isatty: !q.eof, read: (b) => { let r; try { r = io.host.read(b.length); } catch (e) { stop = e; throw new Error("NeedInput"); } b.set(r); return r.length; }, });
  if (q.intr) { new Int32Array(q.intr)[0] = 0; py.setInterruptBuffer(new Int32Array(q.intr)); }
  const FS = py.FS, cwd = "/home/pyodide"; for (const n of FS.readdir(cwd)) if (n !== "." && n !== "..") try { FS.unlink(cwd + "/" + n); } catch (e) { /* 目录 */ }
  for (const [k, b] of q.files || []) if (b) FS.writeFile(cwd + "/" + k, b);
  post({ type: "started", id: q.id }); io.begin(); const t = performance.now(); let code = null, limit = false, err = null;
  try { const f = py.globals.get("_ll_run"); code = f(q.code, "main.py", py.toPy(q.args || [])); f.destroy(); } catch (e) { err = e; }
  if (stop instanceof NeedInput && !q.sab) { io.end(); post({ type: "more", id: q.id, kind: "line", rec: io.rec() }); return; }
  if (stop instanceof NeedInput) code = 130;
  if (stop instanceof OutputLimit) limit = true; else if (err && !stop) io.host.write(2, te.encode(String(err.message || err)));
  io.end();
  const files = FS.readdir(cwd).filter((n) => n !== "." && n !== ".." && FS.isFile(FS.stat(cwd + "/" + n).mode) && !(q.files || []).some(([k]) => k === n)).slice(0, 20).map((n) => [n, FS.readFile(cwd + "/" + n).slice(0, 2e6)]);
  post({ type: "done", id: q.id, code: code == null ? 1 : code, trap: null, limit, leaks: 0, files, ms: performance.now() - t - io.waited() });
};
