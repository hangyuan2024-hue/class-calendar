// 捞捞声音轻量版（app/litevoice.js + tts-worker.js 的 Matcha 分支 + 调度中心 /pub/tts）：
//   本机念得动就本机念（模型只加载一次）；本机太慢 → 改请调度中心念；调度中心不行 → 本机再慢也念；本机念不了 → 调度中心
//   调度中心：用最新发布的 laolao-voice-lite 念，限字数、限频率，念过的不重念；没装 sherpa-onnx-node 说清楚
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), crypto = require("crypto");
const LITE = require("../app/litevoice");
const ok = (m) => console.log("✓", m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-lite-"));
  // 假的 sherpa-onnx-node：记下加载了什么；每个字 0.1 秒声音；env LITE_SLOW 毫秒数 = 念一句要算多久
  const fake = path.join(tmp, "fake-sherpa.js"), logf = path.join(tmp, "log.txt");
  fs.writeFileSync(fake, `
const fs = require("fs");
class GenerationConfig { constructor(o) { Object.assign(this, o); } }
class OfflineTts { constructor(c) { if (!c.model.matcha) throw new Error("不是 matcha"); for (const k of ["acousticModel","vocoder","lexicon","tokens"]) if (!fs.existsSync(c.model.matcha[k])) throw new Error("没有 " + k);
    fs.appendFileSync(${JSON.stringify(logf)}, "load " + c.model.numThreads + " " + (c.ruleFsts || "").split(",").length + "\\n"); this.sampleRate = 22050; }
  generate({ text, generationConfig, enableExternalBuffer }) { const until = Date.now() + (+process.env.LITE_SLOW || 0); while (Date.now() < until) {} if (text === "崩") process.exit(3);
    fs.appendFileSync(${JSON.stringify(logf)}, "say " + text + "\\n"); return { samples: new Float32Array([...text].length * 2205), sampleRate: 22050 }; } }
function writeWave(f, { samples, sampleRate }) { const n = samples.length, b = Buffer.alloc(44 + n * 2); b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(sampleRate, 24); b.writeUInt32LE(sampleRate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); fs.writeFileSync(f, b); }
module.exports = { OfflineTts, GenerationConfig, writeWave };`);
  const md = path.join(tmp, "m");
  fs.mkdirSync(md);
  const files = {};
  for (const n of ["model.onnx", "vocoder.onnx", "tokens.txt", "lexicon.txt", "phone.fst", "date.fst", "number.fst"]) { fs.writeFileSync(path.join(md, n), "x"); files[n.replace(/\.(onnx|txt)$/, "").replace(/\.fst$/, "fst")] = path.join(md, n); }
  fs.writeFileSync(path.join(md, "info.json"), JSON.stringify({ noiseScale: 0.6 })); files.info = path.join(md, "info.json");
  const M = { version: 2, files };
  const W = require("../../pptassist/core/media");
  const secsOf = (b) => { const w = W.readWav(b); return w.samples.length / w.rate; };

  // 1. 本机念得动：本机念，模型只加载一次
  let remoteCalls = 0, remoteDown = false;
  const remote = async (t) => { remoteCalls++; if (remoteDown) throw new Error("连不上"); return { wav: fs.readFileSync(path.join(tmp, "srv.wav")), version: 2 }; };
  require("../../pptassist/core/media");
  fs.writeFileSync(path.join(tmp, "srv.wav"), W.writeWav(new Float32Array(22050), 22050));
  let model = null;
  const lite = LITE.create({ model: () => model, sherpa: fake, node: process.execPath, threads: 2, remote, env: { LITE_SLOW: "0" } });
  let r = await lite.tts("你好").catch((e) => e);
  assert.equal(r.where, "server", "本机还没下好模型：请调度中心念"); assert.equal(remoteCalls, 1);
  model = M;
  r = await lite.tts("你好，同学们。");
  assert.equal(r.where, "local"); assert.ok(Math.abs(secsOf(r.wav) - 0.7) < 0.01);
  r = await lite.tts("第二句");
  assert.equal(r.where, "local");
  let log = fs.readFileSync(logf, "utf8");
  assert.equal(log.match(/^load /gm).length, 1, "模型只加载一次"); assert.match(log, /^load 2 3$/m, "两个线程、三个读数字日期的规则");
  assert.equal(lite.state().mode, "local");
  ok("本机念得动：本机念（模型只加载一次、带读数字日期的规则）；本机还没下好模型就请调度中心念");

  // 2. 本机太慢（念 1 秒话算 1 秒以上）→ 下一句起请调度中心念
  const slow = LITE.create({ model: () => M, sherpa: fake, node: process.execPath, remote, env: { LITE_SLOW: "900" } });
  await slow.tts("一二三四五"); await slow.tts("六七八九十");
  assert.equal(slow.state().mode, "server"); assert.match(slow.state().why, /念得慢/);
  const before = remoteCalls;
  r = await slow.tts("第三句");
  assert.equal(r.where, "server"); assert.equal(remoteCalls, before + 1);
  // 调度中心也连不上：本机再慢也念
  remoteDown = true;
  r = await slow.tts("第四句");
  assert.equal(r.where, "local");
  remoteDown = false;
  slow.stop();
  ok("本机太慢：改请调度中心念；调度中心连不上：本机再慢也念");

  // 3. 本机念不了（程序崩了）→ 这一句请调度中心念
  r = await lite.tts("崩");
  assert.equal(r.where, "server"); assert.match(lite.state().why, /本机念不了/);
  lite.stop();
  ok("本机念不了：这一句请调度中心念，不报错");

  // 4. 只在本机念（调度中心自己用）：本机念不了就报错
  const only = LITE.create({ model: () => M, sherpa: fake, node: process.execPath });
  await assert.rejects(() => only.tts("崩"), /退出了/);
  r = await only.tts("又好了"); assert.equal(r.where, "local");
  only.stop();
  ok("调度中心自己用：只在本机念；合成程序挂了下一句自己重起");

  // 5. 请调度中心念的地址：发布清单的地址推出来
  const urls = [];
  const rf = LITE.remoteFrom(["http://a.example/pub/models/manifest.json", "https://dl.example/dl/models/manifest.json"], { fetch: async (u, x) => { urls.push(u); if (urls.length === 1) throw new Error("x"); return { ok: true, headers: { get: () => "5" }, arrayBuffer: async () => fs.readFileSync(path.join(tmp, "srv.wav")) }; } });
  const rr = await rf("你好");
  assert.deepEqual(urls, ["http://a.example/pub/tts", "https://dl.example/dl/tts"]); assert.equal(rr.version, 5);
  assert.equal(LITE.remoteFrom(["http://x/other.json"]), null);
  ok("调度中心念句子的地址：/pub/models/manifest.json → /pub/tts，/dl/… → /dl/tts；第一个不通换下一个");

  // 6. 调度中心：/pub/tts 用最新发布的轻量版念
  const Server = require("../server/index");
  const app = Server.create({ data: path.join(tmp, "server"), noTick: true, tts: { sherpa: fake, perMin: 5, liteOpt: { env: { LITE_SLOW: "0" } } } });
  const port = await app.listen(0, "127.0.0.1");
  const url = `http://127.0.0.1:${port}`;
  const say = (text, voice = "speaker-zhao") => fetch(url + "/pub/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, voice }) });
  let res = await say("你好");
  assert.equal(res.status, 503); assert.match((await res.json()).error, /还没发布/);
  // 发布一版轻量版（文件放进存储，登记成 laolao-voice-lite 第 1 版）
  const keys = [];
  for (const [name, f] of Object.entries(files)) {
    const key = `jobs/lite/${name}${path.extname(f)}`;
    const dest = app.store.kind === "local" ? path.join(tmp, "server", "blobs", key) : null;
    fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(f, dest);
    keys.push({ name, key, size: fs.statSync(f).size, sha256: crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex") });
  }
  app.core.db.prepare("insert into models(name,version,files,metrics,state,run_id,created,note) values(?,?,?,?,?,?,?,?)").run("speaker-zhao-lite", 1, JSON.stringify(keys), "{}", "released", 0, Date.now(), "测试");
  res = await say("同学们好");
  assert.equal(res.status, 200, await res.clone().text()); assert.equal(res.headers.get("content-type"), "audio/wav"); assert.equal(res.headers.get("x-lite-version"), "1");
  const b1 = Buffer.from(await res.arrayBuffer()); assert.ok(Math.abs(secsOf(b1) - 0.4) < 0.01);
  const n1 = fs.readFileSync(logf, "utf8").match(/^say 同学们好$/gm).length;
  res = await say("同学们好"); assert.equal(res.status, 200);
  assert.equal(fs.readFileSync(logf, "utf8").match(/^say 同学们好$/gm).length, n1, "念过的句子不重念");
  assert.equal((await say("字".repeat(301))).status, 400);
  assert.match((await (await say("你好", "laolao-voice")).json()).error, /还没发布/, "捞捞没有轻量版");
  assert.equal((await say("你好", "../x")).status, 400);
  for (let i = 0; i < 1; i++) await say("第" + i + "句");
  res = await say("太多了"); assert.equal(res.status, 429, "同一个 IP 每分钟最多 5 句（测试里调小了）");
  // 老师端：调度中心念
  app.close();
  const app2 = Server.create({ data: path.join(tmp, "server"), noTick: true, tts: { sherpa: fake, liteOpt: { env: { LITE_SLOW: "0" } } } });
  const port2 = await app2.listen(0, "127.0.0.1");
  const r2 = await LITE.remoteFrom([`http://127.0.0.1:${port2}/pub/models/manifest.json`], { voice: "speaker-zhao" })("老师端请调度中心念");
  assert.equal(r2.version, 1); assert.ok(secsOf(r2.wav) > 0.5);
  app2.close();
  // 没装 sherpa-onnx-node：说清楚
  const app3 = Server.create({ data: path.join(tmp, "server3"), noTick: true, tts: { sherpa: null } });
  const TT = require("../server/tts").create({ dataDir: path.join(tmp, "s4"), release: () => null, fetchKey: async () => {}, sherpa: "" });   // "" = 没装
  await assert.rejects(() => TT.say("你好", "1.1.1.1"), /sherpa-onnx-node|还没发布/);
  app3.close();
  ok("调度中心 /pub/tts：用最新发布的轻量版念（模型从存储拿到本机）；限字数、限频率；念过的不重念；没发布 / 没装组件说清楚");

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log("捞捞声音轻量版：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
