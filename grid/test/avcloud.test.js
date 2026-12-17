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
  const seen = []; let q3 = 0, qi = 0, refImg = null, zipMode = false, artNo = false, artBusy = 0, artTimeout = 0, artFail = 0, qNet = 0;
  // zip：把 glb 包进一个 stored zip（模仿腾讯给的压缩包）
  const zipOf = (name, data) => { const nb = Buffer.from(name), crc = require("zlib").crc32 ? require("zlib").crc32(data) : 0;
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(0, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(0, 10); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(nb.length, 28); cd.writeUInt32LE(0, 42);
    const off = 30 + nb.length + data.length, e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(1, 8); e.writeUInt16LE(1, 10); e.writeUInt32LE(46 + nb.length, 12); e.writeUInt32LE(off, 16);
    return Buffer.concat([lh, nb, data, cd, nb, e]); };
  const fake = http.createServer((q, r) => {
    let s = ""; q.on("data", (c) => (s += c)); q.on("end", async () => {
      // 假的捞捞课程表数据库：凭证 t-<账号> 认成这个账号；zhao 是老师、li 是学生
      if (q.method === "GET" && q.url.startsWith("/auth/v1/user")) { const t = String(q.headers.authorization || "").replace("Bearer ", ""); const acct = (/^h\.t-(zhao|li|wang|qa|dev)\.s$/.exec(t) || [])[1]; if (!acct || q.headers.apikey !== "anon-key") { r.writeHead(401); return r.end("{}"); } r.setHeader("content-type", "application/json"); return r.end(JSON.stringify({ id: "uid-" + acct })); }
      if (q.method === "GET" && q.url.startsWith("/rest/v1/profiles")) { const id = decodeURIComponent((/id=eq\.([^&]+)/.exec(q.url) || [])[1] || ""); const acct = id.replace("uid-", ""); r.setHeader("content-type", "application/json"); return r.end(JSON.stringify([{ id, account: acct, display_name: { zhao: "赵老师", li: "李同学", wang: "王老师", qa: "测试员小钱", dev: "开发者" }[acct], role: { zhao: "teacher", li: "student", wang: "teacher", qa: "tester", dev: "developer" }[acct] }])); }
      if (q.method === "GET") { if (q.url === "/r/fig.png") return r.end(png); if (q.url === "/r/doll.glb") return r.end(glb); if (q.url === "/r/doll.zip") return r.end(zipOf("model/doll.glb", glb)); r.writeHead(404); return r.end(); }
      if (q.url.startsWith("/auth/v1/token")) { const b0 = JSON.parse(s || "{}"); r.setHeader("content-type", "application/json"); if (q.headers.apikey === "anon-key" && b0.email === "zhao@calendar.test" && b0.password === "pw-zhao-123") return r.end(JSON.stringify({ access_token: "h.t-zhao.s" })); r.writeHead(400); return r.end(JSON.stringify({ error_description: "Invalid login credentials" })); }
      const act = q.headers["x-tc-action"], b = JSON.parse(s || "{}"); seen.push({ act, b, auth: q.headers.authorization });
      const out = (R) => { r.setHeader("content-type", "application/json"); r.end(JSON.stringify({ Response: { RequestId: "x", ...R } })); };
      if (act === "SubmitTextToImageJob" && artBusy > 0) { artBusy--; return out({ Error: { Code: "RequestLimitExceeded.JobNumExceed", Message: "当前已达到1个任务上限，请稍后重试" } }); }
      if (act === "SubmitTextToImageJob" && artTimeout > 0) { artTimeout--; return out({ Error: { Code: "InternalError.BackendTimeout", Message: "后端服务超时。" } }); }
      if (act === "QueryTextToImageJob" && qNet > 0) { qNet--; r.writeHead(502); return r.end("bad gateway"); }
      if (act === "QueryTextToImageJob" && artFail > 0) { artFail--; return out({ JobStatusCode: "4", JobErrorMsg: "后端服务超时" }); }
      if (act === "SubmitTextToImageJob" && artNo) return out({ Error: { Code: "ResourceInsufficient.ChargeResourceSoldOut", Message: "资源不足，请登录控制台检查是否有资源包或者设置开通后付费。" } });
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
  const app = Server.create({ data: path.join(st, "server"), noTick: true, tencent: tc, env: { ...process.env, GRID_PUBLIC_URL: "https://grid.example", GRID_PYTHON: pyOk ? PY : "lg-no-python", CAL_SB_URL: FB, CAL_SB_ANON: "anon-key", GRID_AV_RETRY_MS: "300" } });
  const port = await app.listen(0, "127.0.0.1"), url = `http://127.0.0.1:${port}`;
  const inv = app.core.invite({ maxUses: 5 });
  const dev0 = app.core.join({ code: inv.code, name: "张同学", device: { name: "A" } }).token;   // 只是加入了捞捞算力（不是老师）
  const calLogin = async (acct) => { const r = await fetch(url + "/api/cal/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ access_token: `h.t-${acct}.s` }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  const api = (tok) => async (p, b) => { const r = await fetch(url + p, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify(b || {}) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  // 课程表账号：老师能登录、学生不行；只加入了捞捞算力的电脑用不了云端做形象
  await assert.rejects(calLogin("li"), /只给老师用/);
  await assert.rejects(calLogin("dev"), /只给老师用/);
  { const q = await calLogin("qa"); assert.ok(q.token, "测试员默认能用"); }
  await assert.rejects(calLogin("nobody"), /失效|没认出/);
  const z = await calLogin("zhao"), w = await calLogin("wang");
  assert.ok(z.token.startsWith("cal_") && z.name === "赵老师" && z.role === "teacher");
  const tA = z.token, tB = w.token;
  let i0 = await api(dev0)("/api/avatar/cloud/info"); assert.ok(!i0.on && i0.needLogin && /只给老师用/.test(i0.why));
  await assert.rejects(api(dev0)("/api/avatar/cloud/start", { kind: "make", consent: true, image: "AAAA" }), /只给老师用/);
  await assert.rejects(api("cal_nope")("/api/avatar/cloud/info"), /过期/);
  ok("捞捞课程表账号：老师用课程表账号登录换调度中心口令；学生、认不出的不行；只加入捞捞算力的电脑用不了云端做形象");
  const A = api(tA), B = api(tB);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 1)]);

  let inf = await A("/api/avatar/cloud/info"); assert.ok(inf.on && inf.left.draw === 6 && inf.left.make === 3 && inf.who.name === "赵老师", JSON.stringify(inf));
  await assert.rejects(A("/api/avatar/cloud/start", { kind: "draw", image: jpg.toString("base64") }), /授权/);
  await assert.rejects(A("/api/avatar/cloud/start", { kind: "draw", consent: true, image: Buffer.from("hello").toString("base64") }), /jpg \/ png/);
  // 画立绘：参考图给的是调度中心的一次性地址；腾讯云能拿到那张图；画好以后地址失效、输入图删掉
  const d = await A("/api/avatar/cloud/start", { kind: "draw", consent: true, image: jpg.toString("base64") });
  assert.ok(refImg && refImg.startsWith("https://grid.example/api/avatar/cloud/img/"), refImg);
  const tok = refImg.split("/").pop();
  const hd = await fetch(`${url}/api/avatar/cloud/img/${tok}.jpg`, { method: "HEAD" }); assert.equal(hd.status, 200); assert.equal(+hd.headers.get("content-length"), jpg.length);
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
    const C = AV.create({ base: () => bd, cloudReady: () => true, cloudApi: B, cloudGet: apiGet, pickFile: async () => photoF, pollMs: 200, shrink: (b) => b,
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
    const r = await HC.showAvatarAuto({ cloud: true, pick: false, consent: { ok: true, cloud: true }, newPhoto: true, voice: "speaker-zhao" });
    assert.ok(r.use === "3d" && r.added && r.lib.length === 1 && r.cands.length === 1 && r.lib[0].voice === "speaker-zhao" && applied.includes("speaker-zhao"), JSON.stringify(r).slice(0, 300));
    if (pyOk) assert.ok(/"joints"/.test(Buffer.from(await HC.showAvatarModel(), "base64").toString("utf8", 0, 4000)), "换上的是绑好骨骼的");
    // 不满意：再画一张、用它再做
    qi = 0; const u2 = await HC.showAvatarCloudDraw({ n: 1 }); assert.equal(u2.length, 2);
    ci = await HC.showAvatarCloud(); assert.equal(ci.left.draw, 4); assert.ok(ci.can && ci.can.draw && ci.can.make);
    // 混元生图没额度（它没有免费额度）：说清楚是哪个产品；一键做跳过画立绘，直接拿照片做 3D
    artNo = true; q3 = 0;
    await assert.rejects(HC.showAvatarCloudDraw(), (e) => /混元生图/.test(e.message) && /资源包/.test(e.message));
    const r3 = await HC.showAvatarAuto({ cloud: true, consent: { ok: true, cloud: true }, newPhoto: true });
    assert.ok(r3.added && r3.notes && /直接用照片做 3D/.test(r3.notes[0]) && !r3.cands.length, JSON.stringify(r3).slice(0, 300));
    ci = await HC.showAvatarCloud(); assert.ok(ci.can.draw === false && ci.can.make === true, "没额度的那一步记下来：" + JSON.stringify(ci.can));
    artNo = false;
    // 没加入捞捞：说清楚，不去跑
    const D = AV.create({ base: () => fs.mkdtempSync(path.join(st, "d-")), cloudReady: () => false, ai3dMod: { inspect: () => ({ ok: false }) }, ai3dFactory: () => ({ state: () => ({ busy: false }) }) });
    const di = await D.cloudInfo(); assert.ok(di.needLogin && /老师账号登录/.test(di.why));
    // 捞小智里的课程表登录：账号密码 → 课程表凭证（账号@calendar.test）；密码不对说清楚
    const CAL = require("../app/calendar-auth");
    const s0 = await CAL.signIn("Zhao", "pw-zhao-123", { urls: [FB], anon: "anon-key" }); assert.equal(s0.access_token, "h.t-zhao.s");
    await assert.rejects(CAL.signIn("zhao", "wrong", { urls: [FB], anon: "anon-key" }), /账号或密码不对/);
    await assert.rejects(CAL.signIn("赵", "x", { urls: [FB] }), /小写字母/);
    // 捞小智中途关了：服务器自己接着做完（查腾讯云、取结果、绑骨骼）；下次打开自动取回来换上，不重做、不再扣次数
    {
      q3 = 0; qi = 0;
      const img = png.toString("base64");
      const mk = await B("/api/avatar/cloud/start", { kind: "make", consent: true, image: img });
      const dr = await B("/api/avatar/cloud/start", { kind: "draw", consent: true, image: jpg.toString("base64") });
      let pend = await B("/api/avatar/cloud/pending"); assert.equal(pend.length, 2);
      for (let k = 0; k < 240; k++) { await app.avcloud.tick(); const st = pend.map((p) => app.core.db.prepare("select status from avcloud where id=?").get(p.id).status); if (st.every((x) => x === "done")) break; await new Promise((r) => setTimeout(r, 300)); }
      assert.ok(pend.every((p) => app.core.db.prepare("select status from avcloud where id=?").get(p.id).status === "done"), "捞小智关着，服务器自己做完了：" + JSON.stringify(pend.map((p) => app.core.db.prepare("select status, step, error from avcloud where id=?").get(p.id))));
      const startsBefore = seen.filter((x) => /^Submit/.test(x.act)).length;
      const lib0 = (await HC.showAvatar()).lib.length, c0n = (await HC.showAvatarCands() || []).length;
      // 重新打开：新的 AV 实例（同一个文件夹）
      const C2 = AV.create({ base: () => bd, cloudReady: () => true, cloudApi: B, cloudGet: apiGet, pollMs: 200, shrink: (b) => b, voices: () => [], applyVoice: async () => ({}),
        ai3dMod: { inspect: () => (pyOk ? { ok: false } : { ok: true, hy: bd, python: "py" }) },
        ai3dFactory: () => ({ state: () => ({ busy: false }), cancel: () => true, run: async (rt, args) => { const out = args[args.indexOf("--out") + 1]; fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, "avatar.glb"), Buffer.concat([Buffer.from("glTF"), Buffer.alloc(100)])); return { done: true }; } }) });
      const H2 = AV.handlers(C2, () => {});
      ci = await H2.showAvatarCloud(); assert.equal(ci.pending, 2, "打开时知道有 2 个没取回来");
      const rr = await H2.showAvatarCloudResume();
      assert.ok(rr && rr.resumed === 2 && rr.added && rr.lib.length === lib0 + 1 && rr.cands.length === c0n + 1, JSON.stringify(rr).slice(0, 300));
      assert.equal(seen.filter((x) => /^Submit/.test(x.act)).length, startsBefore, "没有重新交给腾讯云");
      pend = await B("/api/avatar/cloud/pending"); assert.equal(pend.length, 0, "取走了就不再列出来");
      assert.equal(await H2.showAvatarCloudResume(), null, "没有要取的");
    }
    // 定制：风格、衣服、补充说明进画立绘的描述（自己写的去掉换行、限长）；默认先画 2 张让老师挑，不直接做 3D；做 3D 默认开 PBR 材质
    {
      const st = await HC.showAvatarStyle({ style: "cartoon", face: "laugh", clothes: "白衬衫\n藏青色西装外套", extra: "x".repeat(200), n: 2 });
      assert.ok(st.style === "cartoon" && st.pick === true && st.pbr === true && !/\n/.test(st.clothes) && st.extra.length === 60, JSON.stringify(st));
      assert.equal((await HC.showAvatarStyle()).face, "laugh", "存下来了");
      const lib0 = (await HC.showAvatar()).lib.length, n0 = seen.filter((x) => x.act === "SubmitTextToImageJob").length, m0 = seen.filter((x) => x.act === "SubmitHunyuanTo3DProJob").length;
      qi = 0; artBusy = 2;   // 腾讯云说「已达到 1 个任务上限」：服务器排一会儿队再交，老师这边不报错
      const rp = await HC.showAvatarAuto({ cloud: true, consent: { ok: true, cloud: true }, newPhoto: true });
      assert.equal(artBusy, 0, "排队重交了");
      assert.ok(rp.needPick && rp.lib.length === lib0, "先让老师挑，不直接做 3D：" + JSON.stringify(rp).slice(0, 200));
      const subs = seen.filter((x) => x.act === "SubmitTextToImageJob").slice(n0);
      assert.equal(subs.length, 4, "画了 2 张（另外 2 次撞上限、排队重交）：" + subs.length); assert.equal(seen.filter((x) => x.act === "SubmitHunyuanTo3DProJob").length, m0);
      assert.ok(/3D 动画电影/.test(subs[0].b.Prompt) && /开心地笑/.test(subs[0].b.Prompt) && /白衬衫 藏青色西装外套/.test(subs[0].b.Prompt) && /A 字站姿/.test(subs[0].b.Prompt), subs[0].b.Prompt);
      assert.ok(seen.filter((x) => x.act === "SubmitHunyuanTo3DProJob").every((x) => x.b.EnablePBR === true && x.b.Model === "3.1" && x.b.FaceCount === 40000), "做 3D 开 PBR 材质");
      await HC.showAvatarStyle({ ...st, extra: "" });
      // 腾讯云临时出错：交的时候「后端服务超时」→ 过一会儿再交；画的时候失败（后端服务超时）→ 自动重新交；查进度时网络抖了 → 下一轮再查。老师那边都不报错
      qi = 0; artTimeout = 1; artFail = 1; qNet = 1;
      const u3 = await HC.showAvatarCloudDraw({ n: 1 });
      assert.ok(u3.length > 0 && artTimeout === 0 && artFail === 0 && qNet === 0, "临时出错都自己扛过去了");
      app.core.db.prepare("update avcloud set at=at-86400000 where id=(select id from avcloud where kind='draw' and status='done' order by at desc limit 1)").run();   // 这张算昨天的，后面的测试还要画
      // 一直出错：交 5 次还不行就说清楚，不扣次数
      artTimeout = 99;
      await assert.rejects(HC.showAvatarCloudDraw({ n: 1 }), /连着出错 6 次/);
      artTimeout = 0;
      // 老师这边网断了一下（问进度、下载结果没成）：接着等、重新下载，不报错
      {
        let flaky = 2, flakyGet = 1; qi = 0;
        const C3 = AV.create({ base: () => bd, cloudReady: () => true, pollMs: 200, shrink: (b) => b, voices: () => [], applyVoice: async () => ({}),
          cloudApi: (p, b) => (p.endsWith("/job") && flaky > 0 ? (flaky--, Promise.reject(new Error("fetch failed"))) : B(p, b)),
          cloudGet: (p) => (flakyGet > 0 ? (flakyGet--, Promise.reject(new Error("socket hang up"))) : apiGet(p)) });
        const H3 = AV.handlers(C3, () => {});
        const u4 = await H3.showAvatarCloudDraw({ n: 1 });
        assert.ok(u4.length > 0 && flaky === 0 && flakyGet === 0, "网断了一下也画完了");
        app.core.db.prepare("update avcloud set at=at-86400000 where id=(select id from avcloud where kind='draw' and status='done' order by at desc limit 1)").run();
      }
    }
    ok("捞小智一键做（云端）：中途关了服务器自己做完、下次打开自动取回来；要勾云端授权；选照片 → 云端画立绘 → 云端做 3D、绑骨骼 → 下载换上、配好声音；能再画一张；没加入捞捞说清楚");
  }
  // 没配密钥：说清楚
  const ac2 = AC.create({ db: new (require("node:sqlite").DatabaseSync)(":memory:"), dir: st, tc: TC.create({ id: "", key: "" }) });
  await assert.rejects(ac2.start({ id: 1, cal: true }, { kind: "make", consent: true, image: png.toString("base64") }), /还没开通云端做形象/);
  const cu = await fetch(url + "/api/admin/cal-users", { headers: { authorization: "Bearer " + adm } }).then((r) => r.json());
  assert.ok(cu.length === 3 && cu.some((x) => x.name === "赵老师") && cu.some((x) => x.role === "tester"));
  // 管理员停用：口令马上失效、也不能再登录
  await fetch(url + "/api/admin/cal-user", { method: "POST", headers: { authorization: "Bearer " + adm, "content-type": "application/json" }, body: JSON.stringify({ id: cu.find((x) => x.name === "王老师").id, disabled: true }) });
  await assert.rejects(B("/api/avatar/cloud/info"), /过期/); await assert.rejects(calLogin("wang"), /停用/);
  // 捞捞内置 DeepSeek：课程表账号也能用（没登录说清楚怎么登录）
  {
    const L0 = await fetch(url + "/api/llm/v1/chat/completions", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
    const j0 = await L0.json(); assert.ok(L0.status === 401 && /课程表的老师账号登录/.test(j0.error.message), JSON.stringify(j0));
    const L1 = await fetch(url + "/api/llm/v1/chat/completions", { method: "POST", headers: { authorization: "Bearer " + z.token, "content-type": "application/json" }, body: JSON.stringify({ model: "deepseek-flash", messages: [{ role: "user", content: "hi" }] }) });
    assert.notEqual(L1.status, 401, "课程表老师账号能用捞捞内置 DeepSeek");
  }
  // 两种账号搭配：只有课程表账号 / 只有捞捞算力 / 两个都有；退出一个不影响另一个
  {
    const { createService } = require("../app/service");
    const Tools = require("../tools/grid");
    const admT = await Tools.login(url, app.core.adminToken());
    const inv2 = await Tools.api(admT, "/api/admin/invite", { maxUses: 2, server: url });
    const svc = createService({ user: fs.mkdtempSync(path.join(st, "svc-")), version: "t", python: "python3", send: () => {}, calServer: url, calUrls: [FB], calAnon: "anon-key" });
    let a = await svc.H.account(); assert.ok(!a.cal && !a.grid && a.use.llm === null && a.use.avatar === null, JSON.stringify(a));
    await assert.rejects(svc.H.accountCalLogin("zhao", "wrong"), /账号或密码不对/);
    a = await svc.H.accountCalLogin("zhao", "pw-zhao-123");
    assert.ok(a.cal && a.cal.name === "赵老师" && a.cal.roleName === "老师" && !a.grid && a.use.llm === "cal" && a.use.avatar === "cal", JSON.stringify(a));
    assert.ok(!JSON.stringify(a).includes("cal_"), "口令不给界面");
    await svc.H.join(inv2.link, "杭远", "笔记本");
    a = await svc.H.account();
    assert.ok(a.cal && a.grid && a.grid.member === "杭远" && a.use.llm === "grid" && a.use.avatar === "cal" && a.use.grid === "grid", JSON.stringify(a));
    let ci = await svc.H.showAvatarCloud(); assert.ok(ci.on && ci.who && ci.who.name === "赵老师", "两个都有：云端做形象用课程表账号：" + JSON.stringify(ci));
    a = await svc.H.accountCalLogout(); assert.ok(!a.cal && a.grid && a.use.llm === "grid" && a.use.avatar === null, "退出课程表账号：捞捞算力还在");
    ci = await svc.H.showAvatarCloud(); assert.ok(!ci.on && ci.needLogin, "只有捞捞算力（不是管理员）：云端做形象要课程表老师账号：" + JSON.stringify(ci));
    a = await svc.H.accountCalLogin("zhao", "pw-zhao-123"); await svc.H.leave();
    a = await svc.H.account(); assert.ok(a.cal && !a.grid && a.use.llm === "cal", "退出捞捞算力：课程表账号还在");
    await svc.H.accountCalLogout();
    if (svc.close) await svc.close(); else if (svc.H.quit) await svc.H.quit().catch(() => {});
    ok("两种账号：只有课程表账号、只有捞捞算力、两个都有都对；退出一个不影响另一个；课程表账号也能用捞捞内置 DeepSeek");
  }
  // 退出：口令作废
  await A("/api/cal/logout"); await assert.rejects(A("/api/avatar/cloud/info"), /过期/);
  ok("管理员看得到谁用课程表账号登录过、能停用；退出以后口令作废");
  await app.close(); fake.close();
  ok("服务器没配腾讯云密钥：老师那边看到「还没开通」");
  console.log("云端做形象：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
