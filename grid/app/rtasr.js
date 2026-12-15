// 捞小智 · 实时模式的耳朵：本机流式听写（sherpa-onnx 的 OnlineRecognizer，npm 包 sherpa-onnx-node 跟着安装包走，不用显卡、不联网）
//   · 模型：sherpa-onnx-streaming-zipformer-ctc-zh-int8-2025-06-30（k2-fsa 发布，Apache-2.0，中文，int8，CPU 上比实时快很多）
//     第一次用时下载：先捞捞的国内存储（AI 组件镜像里的 asrStreamZh，有的话），再 GitHub 加速镜像、GitHub 原地址；解压到 数据文件夹/asr/<模型名>/
//   · 说话时一直出字（partial，大约 0.1～0.3 秒一更新），停顿 0.6 秒算一句说完（final）
//   · 声音只在内存里过：不录、不存、不上传
//   · 听写在单独的小进程里（rtasr-worker.js，Electron 当 Node 跑），卡了、崩了不拖累界面；崩了下次说话自动重起
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const PPT = (f) => require(path.join(__dirname, "ppt", f));

const NAME = "sherpa-onnx-streaming-zipformer-ctc-zh-int8-2025-06-30";
const GH = `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${NAME}.tar.bz2`;
const URLS = ["https://ghfast.top/" + GH, "https://gh-proxy.com/" + GH, GH];
const NEED = ["model.int8.onnx", "tokens.txt"];

function create(o) {
  const log = o.log || (() => {});
  const top = () => path.join(o.base(), "asr");
  const dir = () => o.modelDir || path.join(top(), NAME);
  const modelOk = () => NEED.every((f) => fs.existsSync(path.join(dir(), f)));
  let mirror = o.mirror || null, fetching = null;
  const mir = () => { if (!mirror) { try { mirror = PPT("mirror.js").create(o.mirrorOpt || {}); } catch (e) { mirror = { model: async () => [], sources: () => [] }; } } return mirror; };

  function ensure(say = () => {}) {
    if (modelOk()) return Promise.resolve(true);
    if (fetching) return fetching;
    fetching = (async () => {
      fs.mkdirSync(top(), { recursive: true });
      let hit = null; try { hit = (await mir().model("asrStreamZh"))[0] || null; } catch (e) {}
      const plans = [];
      if (hit) plans.push({ urls: mir().sources(hit), file: path.join(top(), "rt.tar"), size: hit.size, sha256: hit.sha256 });
      plans.push({ urls: URLS, file: path.join(top(), "rt.tar.bz2"), size: 0 });
      let lastErr = null;
      for (const p of plans) {
        try {
          let last = 0;
          say("下载实时听写模型（本机识别，只下这一次）…", { pct: 0 });
          await (o.dl || PPT("dl.js")).download(p.urls, p.file, { want: { size: p.size || 0, sha256: p.sha256 || "" }, log,
            onProg: (x) => { if (Date.now() - last < 1000) return; last = Date.now(); const pct = x.total ? Math.min(99, Math.floor((x.got / x.total) * 100)) : null; say(`下载实时听写模型：${pct == null ? Math.round(x.got / 1048576) + " M" : pct + "%"}${x.speed ? `，${(x.speed / 1e6).toFixed(1)}M/秒` : ""}`, { pct }); } });
          say("解压实时听写模型…", { pct: 99 });
          const ex = o.extract || PPT("installer.js").extract;
          if (/\.bz2$/.test(p.file)) { await ex(p.file, top(), {}); const t = p.file.replace(/\.bz2$/, ""); await ex(t, top(), {}); fs.rmSync(t, { force: true }); }
          else await ex(p.file, top(), {});
          fs.rmSync(p.file, { force: true });
          try { fs.rmSync(path.join(dir(), "test_wavs"), { recursive: true, force: true }); } catch (e) {}
          if (!modelOk()) throw new Error("压缩包里少了文件");
          say("实时听写准备好了", { pct: 100, done: true });
          return true;
        } catch (e) { lastErr = e; log("实时听写模型下载没成（" + e.message + "）"); try { fs.rmSync(p.file, { force: true }); } catch (x) {} }
      }
      throw new Error("实时听写模型下载不下来：" + (lastErr ? lastErr.message : "") + "（检查网络后再试）");
    })().finally(() => { fetching = null; });
    return fetching;
  }

  // 听写小进程：一行一个 JSON。进：{ init } / { pcm: base64 的 16k 单声道 float32 } / { flush } / { reset }；出：{ ready } / { text, final } / { error }
  let wk = null, onText = null;
  function worker() {
    if (wk) return wk;
    const un = (f) => f.replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
    const script = o.workerScript || un(path.join(__dirname, "rtasr-worker.js"));
    const lib = un(path.join(__dirname, "..", "node_modules", "sherpa-onnx-node"));
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: "1", ...(fs.existsSync(lib) ? { LG_SHERPA: lib } : {}), ...(o.env || {}) };
    const p = (o.spawn || spawn)(o.node || process.execPath, [script], { windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env });
    let buf = "", err = "", readyOk, readyBad;
    const ready = new Promise((a, b) => { readyOk = a; readyBad = b; });
    ready.catch(() => {});
    p.stdout.setEncoding("utf8");
    p.stdout.on("data", (d) => {
      buf += d; let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const l = buf.slice(0, i); buf = buf.slice(i + 1); let m; try { m = JSON.parse(l); } catch (e) { continue; }
        if (m.ready) readyOk(true);
        else if (m.error) { if (!m.soft) readyBad(new Error(m.error)); log("实时听写：" + m.error); }
        else if (m.text != null && onText) { try { onText(m); } catch (e) {} }
      }
    });
    p.stderr.on("data", (d) => { err = (err + d).slice(-1500); });
    const dead = (why) => { if (wk && wk.p === p) wk = null; readyBad(new Error(why + (err ? "：" + err.trim().split(/\r?\n/).slice(-2).join(" ") : ""))); };
    p.on("error", (e) => dead("实时听写程序打不开：" + e.message));
    p.on("exit", (c) => dead("实时听写程序退出了（" + c + "）"));
    const put = (m) => { try { p.stdin.write(JSON.stringify(m) + "\n"); } catch (e) {} };
    put({ init: { dir: dir(), threads: Math.max(1, Math.min(2, (os.cpus() || []).length - 1)), endSil: o.endSil || 0.6 } });
    wk = { p, put, ready };
    return wk;
  }
  return {
    modelOk, ensure, dir,
    // 开始听：模型没下就先下；cb({ text, final })
    async start(cb, say) {
      await ensure(say);
      onText = cb;
      const w = worker();
      let t = null;
      try { await Promise.race([w.ready, new Promise((_, b) => { t = setTimeout(() => b(new Error("实时听写加载太久了")), o.loadMs || 60000); })]); }
      finally { clearTimeout(t); }   // 加载好了就别留着这个 60 秒的钟
      return true;
    },
    // 一小段声音（16k 单声道 Float32Array，0.1 秒左右一段）
    feed(f32) { if (!wk) return; const b = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength); wk.put({ pcm: b.toString("base64") }); },
    // 话说到一半就停了（关掉实时模式）：把听到的这句收尾
    flush() { if (wk) wk.put({ flush: 1 }); },
    stop() { onText = null; if (wk) { try { wk.p.kill(); } catch (e) {} wk = null; } },
    get on() { return !!wk; },
    NAME,
  };
}

module.exports = { create, NAME, GH };
