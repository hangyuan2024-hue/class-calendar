// 云端做形象：调度中心接腾讯混元（假的腾讯云）——签名、交任务、轮询、下载结果、解 zip、服务器上绑骨骼、限额、授权、一次性参考图、只能拿自己的
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), cp = require("child_process");
const Server = require("../server/index"), TC = require("../server/tencent"), AC = require("../server/avatarcloud");
const ok = (m) => console.log("✓ " + m);

(async () => {
  // 签名：按腾讯云文档的写法，同样的输入同样的签名；头里该有的都有
  const h = TC.sign({ id: "AKIDtest", key: "secret", service: "ai3d", host: "ai3d.tencentcloudapi.com", action: "SubmitHunyuanTo3DProJob", version: "2025-05-13", region: "ap-guangzhou", body: "{}", ts: 1700000000 });
  assert.match(h.Authorization, /^TC3-HMAC-SHA256 Credential=AKIDtest\/2023-11-14\/ai3d\/tc3_request, SignedHeaders=content-type;host, Signature=[0-9a-f]{64}$/);
  assert.equal(h["X-TC-Action"], "SubmitHunyuanTo3DProJob"); assert.equal(h["X-TC-Region"], "ap-guangzhou");
  assert.equal(TC.sign({ id: "AKIDtest", key: "secret", service: "ai3d", host: "ai3d.tencentcloudapi.com", action: "A", version: "v", body: "{}", ts: 1700000000 }).Authorization.split("Signature=")[1], h.Authorization.split("Signature=")[1], "签名只和规范请求有关");

  // 假腾讯云：记下收到的请求，按调用次数推进状态
  // 服务器（Linux）上用 python3 绑骨骼；测试机没有带 numpy / scipy / opencv 的 Python 就只测到「做好了、没绑骨骼」
  const PY = process.platform === "win32" ? "python" : "python3";
  const pyOk = !process.env.LG_NO_PY && cp.spawnSync(PY, ["-c", "import numpy, scipy, cv2, PIL"]).status === 0;
  const doll = path.join(os.tmpdir(), pyOk ? "lg-avc-doll.glb" : "lg-avc-fake.glb");
  if (!pyOk) fs.writeFileSync(doll, Buffer.concat([Buffer.from("glTF"), Buffer.alloc(2000)]));
  else if (!fs.existsSync(doll)) cp.execFileSync(PY, ["-c", `import sys; sys.path.insert(0, ${JSON.stringify(path.resolve(__dirname, "../../pptassist/ai3d/tests"))}); import fake_doll; fake_doll.make(${JSON.stringify(doll)})`]);
  const glb = fs.readFileSync(doll);
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201ad8a4b8c0000000049454e44ae426082", "hex");
  const seen = []; let q3 = 0, qi = 0, refImg = null, zipMode = false;
  // zip：把 glb 包进一个 stored zip（模仿腾讯给的压缩包）
  const zipOf = (name, data) => { const nb = Buffer.from(name), crc = require("zlib").crc32 ? require("zlib").crc32(data) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(0, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(0, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nb.length, 28); cd.writeUInt32LE(0, 42);
    const off = 30 + nb.length + data.length, e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + nb.length, 12); e.writeUInt32LE(off, 16);
    return Buffer.concat([lh, nb, data, cd, nb, e]); };
  const fake = http.createServer((q, r) => {
    let s = ""; q.on("data", (c) => (s += c)); q.on("end", async () => {
      if (q.method === "GET") { if (q.url === "/r/fig.png") return r.end(png); if (q.url === "/r/doll.glb") return r.end(glb); if (q.url === "/r/doll.zip") return r.end(zipOf("model/doll.glb", glb)); r.writeHead(404); return r.end(); }
      const act = q.headers["x-tc-action"], b = JSON.parse(s || "{}"); seen.push({ act, b, auth: q.headers.authorization });
      const out = (R) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ Response: { RequestId: "x", ...R } })); };
      if (act === "SubmitTextToImageJob") { refImg = b.Images[0]; return out({ JobId: "img1" }); }
      if (act === "QueryTextToImageJob") { qi++; return out(qi < 2 ? { JobStatusCode: "2" } : { JobStatusCode: "5", ResultImage: [`http://127.0.0.1:${fake.address().port}/r/fig.png`] }); }
      if (act === "SubmitHunyuanTo3DProJob") return out({ JobId: "m1" });
      if (act === "QueryHunyuanTo3DProJob") { q3++; return out(q3 < 2 ? { Status: "RUN" } : { Status: "DONE", ResultCreditConsumed: 20, ResultFile3Ds: zipMode ? [{ Type: "OBJ", Url: `http://127.0.0.1:${fake.address().port}/r/doll.zip` }] : [{ Type: "GLB", Url: `http://127.0.0.1:${fake.address().port}/r/doll.glb` }] }); }
      out({ Error: { Code: "InvalidAction", Message: "没有这个接口" } });
    });
  });
  await new Promise((k) => fake.listen(0, "127.0.0.1", k)); const FB = `http://127.0.0.1:${fake.address().port}`;
  const tc = TC.create({ id: "AKIDtest", key: "secret", base: FB });
  const st = fs.mkdtempSync(path.join(os.tmpdir(), "lg-avc-"));
  const app = Server.create({ data: path.join(st, "server"), noTick: true, tencent: tc, env: { ...process.env, GRID_PUBLIC_URL: "https://grid.example", GRID_PYTHON: pyOk ? PY : "lg-no-python" } });
  const port = await app.listen(0, "127.0.0.1"), url = `http://127.0.0.1:${port}`;
  const inv = app.core.invite({ maxUses: 5 });
  const tA = app.core.join({ code: inv.code, name: "赵老师", device: { name: "A" } }).token, tB = app.core.join({ code: inv.code, name: "李老师", device: { name: "B" } }).token;
  const api = (tok) => async (p, b) => { const r = await fetch(url + p, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify(b || {}) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  const A = api(tA), B = api(tB);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 1)]);

  let inf = await A("/api/avatar/cloud/info"); assert.ok(inf.on && inf.left.draw === 6 && inf.left.make === 3);
  await assert.rejects(A("/api/avatar/cloud/start", { kind: "draw", image: jpg.toString("base64") }), /授权/);
  await assert.rejects(A("/api/avatar/cloud/start", { kind: "draw", consent: true, image: Buffer.from("hello").toString("base64") }), /jpg \/ png/);
  // 画立绘：参考图给的是调度中心的一次性地址；腾讯云能拿到那张图；画好以后地址失效、输入图删掉
  const d = await A("/api/avatar/cloud/start", { kind: "draw", consent: true, image: jpg.toString("base64") });
  assert.ok(refImg && refImg.startsWith("https://grid.example/api/avatar/cloud/img/"), refImg);
  const tok = refImg.split("/").pop();
  const got = await fetch(`${url}/api/avatar/cloud/img/${tok}`); assert.equal(got.status, 200); assert.ok(Buffer.from(await got.arrayBuffer()).equals(jpg), "腾讯云拿到的就是老师传的那张");
  const sub = seen.find((x) => x.act === "SubmitTextToImageJob");
  assert.ok(/Q 版 3D 公仔/.test(sub.b.Prompt) && sub.b.LogoAdd === 0 && /^TC3-HMAC-SHA256 Credential=AKIDtest\//.test(sub.auth));
  let j = await A("/api/avatar/cloud/job", { id: d.id }); assert.equal(j.status, "run");
  j = await A("/api/avatar/cloud/job", { id: d.id }); assert.deepEqual([j.status, j.files], ["done", ["out0.png"]]);
  assert.equal((await fetch(`${url}/api/avatar/cloud/img/${tok}`)).status, 404, "画好了：参考图地址失效");
  await assert.rejects(B("/api/avatar/cloud/job", { id: d.id }), /没有这个任务/, "别人的任务看不到");
  const f0 = await fetch(`${url}/api/avatar/cloud/file/${d.id}/out0.png`, { headers: { authorization: "Bearer " + tA } }); assert.ok(Buffer.from(await f0.arrayBuffer()).equals(png));
  assert.equal((await fetch(`${url}/api/avatar/cloud/file/${d.id}/out0.png`, { headers: { authorization: "Bearer " + tB } })).status, 404);
  assert.ok(!fs.readdirSync(path.join(st, "server", "avcloud", d.id)).some((n) => /^in\./.test(n)), "照片已经删了");
  ok("画立绘：要授权；参考图走一次性地址（画好就失效）；照片画好就删；结果只给自己");

  // 做 3D：图直接发给腾讯云（发完就删）→ 下载结果 → 服务器上绑骨骼 → avatar.glb（带关节信息）
  const m = await A("/api/avatar/cloud/start", { kind: "make", consent: true, image: png.toString("base64") });
  const s3 = seen.find((x) => x.act === "SubmitHunyuanTo3DProJob"); assert.ok(s3.b.ImageBase64 === png.toString("base64") && s3.b.GenerateType === "Normal");
  for (let k = 0; k < 120; k++) { j = await A("/api/avatar/cloud/job", { id: m.id }); if (j.status !== "run") break; await new Promise((r) => setTimeout(r, 500)); }
  assert.equal(j.status, "done", JSON.stringify(j));
  if (!pyOk) { assert.ok(!j.rigged && j.files.includes("raw.glb")); console.log("（这台测试机没有 numpy / scipy / opencv：跳过绑骨骼）"); } else {
  assert.ok(j.rigged && j.files.includes("avatar.glb"), JSON.stringify(j));
  const g = Buffer.from(await (await fetch(`${url}/api/avatar/cloud/file/${m.id}/avatar.glb`, { headers: { authorization: "Bearer " + tA } })).arrayBuffer());
  assert.equal(g.toString("ascii", 0, 4), "glTF"); assert.ok(/"lao"/.test(g.toString("utf8", 20, 20 + g.readUInt32LE(12))) && /"joints"/.test(g.toString("utf8", 20, 20 + g.readUInt32LE(12))), "绑好骨骼（有关节信息）");
  }
  ok("做 3D：图发给腾讯云就删；下载结果、服务器上找关节蒙皮做脸，出带关节信息的 avatar.glb");

  // 腾讯给的是 zip：解出里面的 .glb
  zipMode = true; q3 = 0;
  const m2 = await A("/api/avatar/cloud/start", { kind: "make", consent: true, image: png.toString("base64") });
  for (let k = 0; k < 120; k++) { j = await A("/api/avatar/cloud/job", { id: m2.id }); if (j.status !== "run") break; await new Promise((r) => setTimeout(r, 500)); }
  assert.equal(j.status, "done", JSON.stringify(j));
  ok("腾讯给的是压缩包：解出 .glb 接着做");
  // 限额：今天做 3D 3 次
  q3 = 0; zipMode = false;
  await A("/api/avatar/cloud/start", { kind: "make", consent: true, image: png.toString("base64") });
  await assert.rejects(A("/api/avatar/cloud/start", { kind: "make", consent: true, image: png.toString("base64") }), /次数用完了/);
  inf = await B("/api/avatar/cloud/info"); assert.equal(inf.left.make, 3, "限额按电脑算");
  const adm = app.core.adminToken();
  const us = await fetch(url + "/api/admin/avatar/cloud", { headers: { authorization: "Bearer " + adm } }).then((r) => r.json());
  assert.ok(us.today.make === 3 && us.today.draw === 1 && us.credits >= 40, JSON.stringify(us));
  ok("限额：每台电脑每天做 3D 3 次、画 6 次；管理员看得到今天用了多少、扣了多少积分");
  // 捞小智这边：一键做走云端（选照片 → 云端画立绘 → 云端做 3D → 下载 → 换上，配好声音）
  {
    const AV = require("../app/avatar");
    const bd = fs.mkdtempSync(path.join(st, "cl-")), photoF = path.join(bd, "me.jpg"); fs.writeFileSync(photoF, jpg);
    const applied = [];
    const apiGet = async (p) => { const r = await fetch(url + p, { headers: { authorization: "Bearer " + tB } }); if (!r.ok) throw new Error("下载没成 " + r.status); return Buffer.from(await r.arrayBuffer()); };
    const C = AV.create({ base: () => bd, keyed: () => true, api: B, apiGet, pickFile: async () => photoF, pollMs: 200, shrink: (b) => b,
      voices: () => [{ key: "laolao-voice", ready: true }, { key: "speaker-zhao", label: "赵老师", ready: true }], applyVoice: async (v) => { applied.push(v); return {}; },
      // 服务器能绑骨骼：本机什么都不跑；绑不了（测试机没有 numpy 那些）：本机的 3D 工坊绑（这里用假的）
      ai3dMod: { inspect: () => (pyOk ? { ok: false } : { ok: true, hy: bd, python: "py" }) },
      ai3dFactory: () => ({ state: () => ({ busy: false }), cancel: () => true, run: async (rt, args) => {
        if (pyOk || args[0] !== "build") throw new Error("不该在本机跑");
        const out = args[args.indexOf("--out") + 1]; fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, "avatar.glb"), Buffer.concat([Buffer.from("glTF"), Buffer.alloc(100)])); return { done: true };
      } }) });
    const HC = AV.handlers(C, () => {});
    let ci = await HC.showAvatarCloud(); assert.ok(ci.on && ci.left.make === 3, JSON.stringify(ci));
    await assert.rejects(HC.showAvatarAuto({ cloud: true, consent: { ok: true } }), /授权/, "要勾云端那一条");
    q3 = 0; qi = 0; zipMode = false;
    const r = await HC.showAvatarAuto({ cloud: true, consent: { ok: true, cloud: true }, newPhoto: true, voice: "speaker-zhao" });
    assert.ok(r.use === "3d" && r.added && r.lib.length === 1 && r.cands.length === 1 && r.lib[0].voice === "speaker-zhao" && applied.includes("speaker-zhao"), JSON.stringify(r).slice(0, 300));
    if (pyOk) assert.ok(/"joints"/.test(Buffer.from(await HC.showAvatarModel(), "base64").toString("utf8", 0, 4000)), "换上的是绑好骨骼的");
    // 不满意：再画一张、用它再做
    qi = 0; const u2 = await HC.showAvatarCloudDraw(); assert.equal(u2.length, 2);
    ci = await HC.showAvatarCloud(); assert.equal(ci.left.draw, 4);
    // 没加入捞捞：说清楚，不去跑
    const D = AV.create({ base: () => fs.mkdtempSync(path.join(st, "d-")), keyed: () => false, ai3dMod: { inspect: () => ({ ok: false }) }, ai3dFactory: () => ({ state: () => ({ busy: false }) }) });
    assert.match((await D.cloudInfo()).why, /加入捞捞/);
    ok("捞小智一键做（云端）：要勾云端授权；选照片 → 云端画立绘 → 云端做 3D、绑骨骼 → 下载换上、配好声音；能再画一张；没加入捞捞说清楚");
  }
  // 没配密钥：说清楚
  const ac2 = AC.create({ db: new (require("node:sqlite").DatabaseSync)(":memory:"), dir: st, tc: TC.create({ id: "", key: "" }) });
  await assert.rejects(ac2.start({ id: 1 }, { kind: "make", consent: true, image: png.toString("base64") }), /还没开通云端做形象/);
  await app.close(); fake.close();
  ok("服务器没配腾讯云密钥：老师那边看到「还没开通」");
  console.log("云端做形象：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
