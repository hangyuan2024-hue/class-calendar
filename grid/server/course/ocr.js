// 我的课 · 认照片上的字：管着识字的小进程（ocr-worker.js）。一次认一张，闲 90 秒就关掉，不占内存；图片认完马上删
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto"), { spawn } = require("child_process");
function create({ dataDir, dir, env = process.env, log = () => {}, freeMB = () => 9999, idleMs = 90e3, waitMs = 90e3, worker = path.join(__dirname, "ocr-worker.js") }) {
  const M = env.GRID_OCR_MODEL || path.join(dataDir, "ocr"), ort = () => [env.GRID_ORT, path.join(dataDir, "ort", "node_modules", "onnxruntime-node")].filter(Boolean).find((d) => fs.existsSync(path.join(d, "package.json"))) || null;
  const on = () => ["det.onnx", "rec.onnx"].every((f) => fs.existsSync(path.join(M, f))) && !!ort(), tmp = path.join(dir, "ocr-tmp"); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
  let p = null, buf = "", now = null, idle = null; const q = [], err = (s, m) => Object.assign(new Error(m), { status: s });
  const end = (e, r) => { const j = now; now = null; if (!j) return; clearTimeout(j.t); fs.rm(j.file, { force: true }, () => {}); e ? j.bad(e) : j.ok(r); clearTimeout(idle); if (q.length) next(); else { idle = setTimeout(stop, idleMs); idle.unref(); } };
  function stop() { clearTimeout(idle); if (p) { const x = p; p = null; try { x.kill(); } catch (e) {} } }
  function start() {
    const c = (p = spawn(process.execPath, ["--no-warnings", worker, M, ort(), env.GRID_FFMPEG || "ffmpeg"], { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH, HOME: process.env.HOME || "/" } })); buf = "";
    c.stdout.setEncoding("utf8"); c.stdout.on("data", (d) => { if (p !== c) return; buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch (e) { continue; } if (now && m.id === now.id) m.error ? end(err(422, m.error)) : end(null, m); } });
    c.stdin.on("error", () => {}); c.on("error", () => { if (p === c) { p = null; end(err(503, "识字的程序没起来")); } }); c.on("close", () => { if (p === c) { p = null; log("我的课：识字的程序退出了"); end(err(503, "识字的程序中途退出了，再试一次")); } });
  }
  function next() {
    if (now || !q.length) return; const j = (now = q.shift()); if (!p && freeMB() < (+env.GRID_OCR_FREE_MB || 380)) return end(err(503, "服务器内存有点紧，过一会儿再传"));
    try { if (!p) start(); p.stdin.write(JSON.stringify({ id: j.id, file: j.file }) + "\n"); } catch (e) { return end(err(503, "识字的程序没起来")); }
    j.t = setTimeout(() => { stop(); end(err(504, "这张认了太久，换一张清楚点、小一点的")); }, waitMs);
  }
  function read(img) {
    if (!on()) return Promise.reject(err(503, "服务器还没装识字的组件（跑一次 course-setup.sh）")); if (q.length >= 40) return Promise.reject(err(503, "现在传图的人多，等一会儿再来"));
    return new Promise((ok, bad) => { fs.mkdirSync(tmp, { recursive: true }); const id = crypto.randomBytes(8).toString("hex"), file = path.join(tmp, id); fs.writeFileSync(file, img, { mode: 0o600 }); q.push({ id, file, ok, bad }); next(); });
  }
  return { on, read, stop, waiting: () => q.length + (now ? 1 : 0) };
}
module.exports = { create };
