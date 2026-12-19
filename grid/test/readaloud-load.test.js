// 很多学生一起用：同一句只念一次、轮流、太忙就说忙、没人等了不念、存下来的重启还能用、硬盘有上限
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const T = require("../server/tts"), RA = require("../server/readaloud"), W = require("../../pptassist/core/media");
const ok = (m) => console.log("✓ " + m), nap = (ms) => new Promise((r) => setTimeout(r, ms)), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ra-"));
const wav = W.writeWav(new Float32Array(22050).map((_, i) => Math.sin(i / 10) * 0.3), 22050);
(async () => {
  const said = []; let ms = 20, at = 0, peak = 0, free = 900; const mf = path.join(tmp, "m"); fs.writeFileSync(mf, "x");
  const mk = (x = {}) => T.create({ dataDir: tmp, sherpa: "/x", release: (n) => (n === "speaker-zhao-lite" ? { version: 1, files: [{ name: "model", key: "m" }] } : null), list: () => [{ key: "speaker-zhao", label: "赵老师", version: 1 }], fetchKey: async (k, d) => fs.copyFileSync(mf, d), freeMB: () => free, secPerChar: 0.02,
    liteFactory: () => ({ tts: async (t) => { at++; peak = Math.max(peak, at); said.push(t); await nap(ms); at--; return { wav }; }, stop() {}, state: () => ({}), warm() {} }), ...x });
  let tts = mk();
  // 同一句 50 个人一起要
  let r = await Promise.all(Array.from({ length: 50 }, (_, i) => tts.make("同一句话。", "speaker-zhao", { who: "d" + i }).promise)); assert.equal(said.length, 1); assert.equal(r.length, 50); ok("50 个人要同一句：只念一次");
  // 一个人贴一大篇，别人照样轮得到
  said.length = 0; ms = 250; const a = ["A1。", "A2。", "A3。", "A4。"].map((t) => tts.make(t, "speaker-zhao", { who: "A" }).promise); await nap(5); const b = tts.make("B1。", "speaker-zhao", { who: "B" }).promise; tts.make("提前。", "speaker-zhao", { who: "C", live: false }).promise.catch(() => {});
  assert.throws(() => { for (let i = 0; i < 9; i++) tts.make("A多" + i, "speaker-zhao", { who: "A" }); }, (e) => e.status === 503 && e.retry > 0); await Promise.all([...a, b]); await nap(600);
  assert.ok(said.indexOf("B1。") <= 1, said.join("|")); assert.ok(!said.includes("提前。"), "有人排着队就不提前准备"); assert.equal(peak, 1);
  said.length = 0; const k1 = tts.make("正在念。", "speaker-zhao", { who: "A" }).promise; await nap(5); const k2 = tts.make("提前二。", "speaker-zhao", { who: "C", live: false }).promise, k3 = tts.make("等着听。", "speaker-zhao", { who: "B" }).promise; await Promise.all([k1, k2, k3]); assert.deepEqual(said, ["正在念。", "等着听。", "提前二。"]); ok("轮流念，一次只念一句，提前准备的排最后，一台设备占不满队");
  // 人少用好声码器，别人排着队就换快的；快的不长期存
  { const how = []; tts = mk({ liteFactory: () => ({ tts: async (t, x) => { how.push([t, !!(x && x.fast)]); await nap(60); return { wav, fast: !!(x && x.fast) }; }, stop() {}, state: () => ({}), warm() {} }) }); await tts.make("一个人。", "speaker-zhao", { who: "A" }).promise;
    const rs = await Promise.all(["甲", "乙", "丙", "丁", "戊"].map((w) => tts.make(w + "同学。", "speaker-zhao", { who: w }).promise)); assert.deepEqual(how[0], ["一个人。", false]); assert.ok(rs.filter((r) => r.fast).length >= 3 && !how[how.length - 1][1], JSON.stringify(how)); assert.equal(tts.state().fast, rs.filter((r) => r.fast).length); ok("人少用好声码器，排队时自动换快的"); tts = mk(); }
  // 走了就不念
  said.length = 0; const x = tts.make("第一句。", "speaker-zhao", { who: "A" }), y = tts.make("走掉的。", "speaker-zhao", { who: "B" }); y.promise.catch(() => {}); await nap(5); y.leave(); await x.promise; await nap(400); assert.deepEqual(said, ["第一句。"]); ok("等的人走了就不念");
  // 太忙、内存紧
  tts = mk({ maxWaitSec: 10 }); ms = 60; let no = 0; const ps = []; for (let i = 0; i < 400; i++) { try { ps.push(tts.make("这是第" + i + "个学生自己写的一句话，大家写的都不一样。", "speaker-zhao", { who: "s" + i })); } catch (e) { assert.equal(e.status, 503); assert.ok(e.retry >= 1); no++; } }
  assert.ok(no > 250 && ps.length > 10, "收下 " + ps.length); ps.forEach((p) => { p.promise.catch(() => {}); p.leave(); }); ok(`400 个人各念各的：收下 ${ps.length} 个，其余请等一会儿`); await nap(100);
  free = 50; await assert.rejects(tts.make("内存紧。", "speaker-zhao", { who: "z" }).promise, (e) => e.status === 503 && e.retry > 0); free = 900; ok("内存不够：不硬念");
  // 网页这边：存下来、重启还在、断开不白念、每台设备分开算
  ms = 5; said.length = 0; const dir = path.join(tmp, "said"), env = { GRID_VOICE_CODE: "abc" };
  const up = async (x = {}) => { tts = mk(); const ra = RA.create({ env, tts, dir, ffmpeg: null, perHour: 3, minDiskGB: 0, ...x }); const s = http.createServer(async (q, r) => { const json = (w, c, o) => { w.writeHead(c, { "content-type": "application/json" }); w.end(JSON.stringify(o)); }, body = (q) => new Promise((r) => { let s = ""; q.on("data", (d) => (s += d)).on("end", () => r(JSON.parse(s))); }); await ra.handle(q, r, new URL(q.url, "http://x"), { ip: "1", json, body }); }); await new Promise((r) => s.listen(0, "127.0.0.1", r)); return { s, b: "http://127.0.0.1:" + s.address().port }; };
  const read = (b, text, dev) => fetch(b + "/dl/voice/read", { method: "POST", headers: { authorization: "Bearer abc", "x-lao-device": dev }, body: JSON.stringify({ text }) });
  let u = await up(); for (let i = 0; i < 30; i++) { const q = await read(u.b, "全班念同一段课文。", "device-" + i); assert.equal(q.status, 200, "同一个学校一个 IP 也不该挡"); const j = await q.json(); assert.equal((await fetch(u.b + j.parts[0].url)).status, 200); } assert.equal(said.length, 1);
  for (let i = 0; i < 3; i++) await read(u.b, "你好。", "device-xx"); assert.equal((await read(u.b, "你好。", "device-xx")).status, 429); ok("一个班同一个 IP 不误伤，每台设备分开限量");
  let st = await (await fetch(u.b + "/dl/voice/status", { headers: { authorization: "Bearer abc" } })).json(); assert.ok(st.ready.memory >= 29 && st.waitSec === 0); assert.equal((await fetch(u.b + "/dl/voice/status")).status, 401); u.s.close();
  said.length = 0; u = await up(); let j = await (await read(u.b, "全班念同一段课文。", "device-aa")).json(); const g = await fetch(u.b + j.parts[0].url); assert.equal((await g.arrayBuffer()).byteLength, wav.length); assert.equal((await (await fetch(u.b + j.parts[0].info)).json()).levels.length, 25); assert.equal(said.length, 0); u.s.close(); ok("重启以后直接拿存下来的，不重念");
  u = await up({ diskMB: 0.3, memMB: 0.1, perHour: 999 }); for (let i = 0; i < 25; i++) { j = await (await read(u.b, "不一样的话" + i + "。", "device-bb")).json(); assert.equal((await fetch(u.b + j.parts[0].url)).status, 200); } let n = 0; for (const d of fs.readdirSync(dir)) for (const f of fs.readdirSync(path.join(dir, d))) n += fs.statSync(path.join(dir, d, f)).size; assert.ok(n < 420e3, "硬盘用了 " + n); u.s.close(); ok("存下来的声音有上限，旧的自动清掉");
  u = await up({ perDay: 10, perHour: 999 }); j = await (await read(u.b, "这一句已经超过十个字了对不对。", "device-cc")).json(); assert.equal((await fetch(u.b + j.parts[0].url)).status, 200); j = await (await read(u.b, "今天又来一句新的话。", "device-cc")).json(); assert.equal((await fetch(u.b + j.parts[0].url)).status, 429); j = await (await read(u.b, "这一句已经超过十个字了对不对。", "device-cc")).json(); assert.equal((await fetch(u.b + j.parts[0].url)).status, 200, "现成的不限"); u.s.close(); ok("每台设备一天新念的字有上限，现成的随便听");
  fs.rmSync(tmp, { recursive: true, force: true }); console.log("很多人一起朗读：全部通过"); setTimeout(() => process.exit(0), 10);
})().catch((e) => { console.error(e); process.exit(1); });
