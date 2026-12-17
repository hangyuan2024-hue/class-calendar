// 画立绘走阿里千问：要新授权才走；请求写得对；额度用完换腾讯混元；服务器重启接着画；两家都没额度说清楚
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const AC = require("../server/avatarcloud");
const ok = (m) => console.log("✓ " + m);
const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)]);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lg-avali-")), db = new DatabaseSync(":memory:");
  let mode = "ok", tcNo = false, T = 1.8e12; const reqs = [], tcs = [];
  const J = (code, o) => ({ ok: code < 400, status: code, json: async () => o });
  const fetchFn = async (u, o = {}) => {
    if (u === "https://oss.example/a.png") return { ok: true, status: 200, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.length) };
    if (u === "https://tc.example/b.png") return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(png).buffer };
    reqs.push({ u, o, b: JSON.parse(o.body) });
    if (mode === "quota") return J(403, { code: "AllocationQuota.FreeTierOnly", message: "The free tier of the model has been exhausted." });
    if (mode === "busy") return J(429, { code: "Throttling.RateQuota", message: "Requests rate limit exceeded" });
    if (mode === "bad") return J(400, { code: "DataInspectionFailed", message: "Input data may contain inappropriate content." });
    if (mode === "hang") return new Promise(() => {});
    return J(200, { output: { choices: [{ message: { content: [{ image: "https://oss.example/a.png" }] } }] }, usage: { image_count: 1 } });
  };
  const tc = { ok: () => true, call: async (svc, act) => { tcs.push(act); if (tcNo) throw Object.assign(new Error("腾讯云：资源不足"), { code: "ResourceInsufficient" }); return act.startsWith("Submit") ? { JobId: "t1" } : { JobStatusCode: "5", ResultImage: ["https://tc.example/b.png"] }; } };
  const mk = (x = {}) => AC.create({ db, dir, tc, fetchFn, now: () => T, retryMs: 1000, limits: { draw: 99 }, ali: { key: "sk-test", base: "https://dashscope.aliyuncs.com" }, ...x });
  let C = mk(); const dev = { id: 1, cal: true }, b = { kind: "draw", consent: true, image: jpg.toString("base64"), style: { clothes: "蓝西装" } };
  const wait = async (c, id, end = true) => { let j; for (let i = 0; i < 40; i++) { j = await c.job(dev, { id }); if (!end || j.status !== "run") break; T += 2000; await new Promise((r) => setTimeout(r, 5)); } return j; };

  let d = await C.start(dev, b, "https://grid.example"); let j = await wait(C, d.id);
  assert.equal(reqs.length, 0, "没勾阿里那条授权：照片不会给阿里"); assert.equal(j.status, "done"); assert.ok(tcs.includes("SubmitTextToImageJob"));
  ok("没有新授权：照片只走腾讯云");

  tcs.length = 0; d = await C.start(dev, { ...b, ali: true }, ""); j = await wait(C, d.id);
  assert.deepEqual([j.status, j.files], ["done", ["out0.png"]]); assert.equal(tcs.length, 0);
  const q = reqs[0]; assert.equal(q.u, "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"); assert.equal(q.o.headers.authorization, "Bearer sk-test");
  const ct = q.b.input.messages[0].content; assert.equal(ct[0].image, "data:image/jpeg;base64," + jpg.toString("base64")); assert.match(ct[1].text, /Q 版 3D 公仔.*蓝西装/); assert.equal(q.b.parameters.watermark, false);
  assert.ok(!fs.readdirSync(path.join(dir, "avcloud", d.id)).some((n) => /^in\./.test(n)), "画好就删照片");
  ok("千问画立绘：请求对、画好取回、照片删掉");

  mode = "bad"; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "fail"); assert.match(j.error, /内容检查/); assert.equal(tcs.length, 0, "内容不过关的不再发给另一家");
  mode = "busy"; reqs.length = 0; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "done"); assert.equal(reqs.length, 3); assert.ok(tcs.length, "忙：试 3 次后换腾讯");
  ok("照片不过关说清楚；那边忙就重试，再不行换腾讯");

  mode = "hang"; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id, false); assert.equal(j.step, "千问在画");
  mode = "ok"; C = mk(); j = await wait(C, d.id); assert.equal(j.status, "done", j.error); ok("画到一半服务器重启：自动接着画");

  mode = "quota"; tcs.length = 0; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "done"); assert.ok(tcs.length); assert.ok(C.info(dev, { ali: true }).can.draw);
  C = mk(); tcNo = true; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "fail"); assert.match(j.error, /没有额度/);
  assert.equal(C.info(dev, { ali: true }).can.draw, false, "两家都没额度：捞小智知道跳过"); T += 7 * 3600e3; assert.equal(C.info(dev, { ali: true }).can.draw, true, "过 6 小时再试");
  ok("额度用完：换腾讯；两家都没有就说清楚，过几小时自动再试");

  C = mk({ tc: { ok: () => false } }); assert.ok(!C.info(dev, {}).on && C.info(dev, { ali: true }).on); mode = "ok"; d = await C.start(dev, { ...b, ali: true }, ""); assert.equal((await wait(C, d.id)).status, "done");
  ok("只配了阿里、没配腾讯：也能画立绘"); fs.rmSync(dir, { recursive: true, force: true }); console.log("千问画立绘：全部通过"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
