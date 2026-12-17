// 画立绘走阿里千问：要新授权才走；请求写得对；额度用完换腾讯混元；服务器重启接着画；两家都没额度说清楚
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { DatabaseSync } = require("node:sqlite");
const AC = require("../server/avatarcloud");
const ok = (m) => console.log("✓ " + m);
const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(3000, 1)]);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lg-avali-")), db = new DatabaseSync(":memory:");
  let mode = "ok", tcNo = false, T = 1.8e12; let photoG = false, outG = [false], feet = [true], seeBad = false; const reqs = [], tcs = [], sees = [];
  const J = (code, o) => ({ ok: code < 400, status: code, json: async () => o });
  const fetchFn = async (u, o = {}) => {
    if (u === "https://oss.example/a.png") return { ok: true, status: 200, arrayBuffer: async () => png.buffer.slice(png.byteOffset, png.byteOffset + png.length) };
    if (u === "https://tc.example/b.png") return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(png).buffer };
    if (/chat\/completions$/.test(u)) { const B = JSON.parse(o.body); sees.push(B); if (seeBad) return J(500, { error: { message: "x" } }); return J(200, { choices: [{ message: { content: /照着画/.test(B.messages[0].content.at(-1).text) ? '```json\n{"glasses":' + photoG + ',"glassesLook":"黑色细圆框","hair":"高丸子头，没有刘海，耳边有碎发","faceShape":"鹅蛋脸，下巴略尖","marks":"无","clothes":"黑色 V 领上衣"}\n```' : '{"glasses":' + (outG.length > 1 ? outG.shift() : outG[0]) + ',"feet":' + (feet.length > 1 ? feet.shift() : feet[0]) + ',"photoface":false}' } }] }); }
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
  assert.equal(reqs.length + sees.length, 0, "没勾阿里那条授权：照片不会给阿里"); assert.equal(j.status, "done"); assert.ok(tcs.includes("SubmitTextToImageJob"));
  ok("没有新授权：照片只走腾讯云");

  tcs.length = 0; d = await C.start(dev, { ...b, ali: true }, ""); j = await wait(C, d.id);
  assert.deepEqual([j.status, j.files], ["done", ["out0.png"]]); assert.equal(tcs.length, 0);
  const q = reqs[0]; assert.equal(q.u, "https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"); assert.equal(q.o.headers.authorization, "Bearer sk-test");
  const ct = q.b.input.messages[0].content; assert.equal(ct[0].image, "data:image/jpeg;base64," + jpg.toString("base64")); assert.match(ct[1].text, /Q 版 3D 公仔.*蓝西装/); assert.equal(q.b.parameters.watermark, false);
  assert.ok(!fs.readdirSync(path.join(dir, "avcloud", d.id)).some((n) => /^in\./.test(n)), "画好就删照片");
  ok("千问画立绘：请求对、画好取回、照片删掉");

  // 像不像：先看照片认长相；没戴眼镜的，描述里一个字都不提眼镜
  const P = ct[1].text, N = q.b.parameters.negative_prompt; assert.ok(!/镜/.test(P), P); assert.match(N, /眼镜/); assert.match(P, /高丸子头.*鹅蛋脸/); assert.ok(!/黑色 V 领/.test(P), "老师写了衣服就按老师的"); assert.equal(sees.length, 2);
  assert.ok(!/丸子头/.test(db.prepare("select opt from avcloud where id=?").get(d.id).opt), "长相描述跟照片一起删");
  reqs.length = 0; outG = [true, false]; d = await C.start(dev, { ...b, ali: true }, ""); j = await wait(C, d.id); assert.equal(j.status, "done"); assert.equal(reqs.length, 2, "多画了眼镜：自动重画一次");
  reqs.length = 0; outG = [true]; d = await C.start(dev, { ...b, ali: true }, ""); await wait(C, d.id); assert.equal(reqs.length, 2, "最多重画一次");
  reqs.length = 0; outG = [false]; feet = [false, true]; d = await C.start(dev, { ...b, ali: true }, ""); j = await wait(C, d.id); assert.equal(j.status, "done"); assert.equal(reqs.length, 2, "脚没画全：自动重画"); assert.ok(!/特别注意/.test(reqs[0].b.input.messages[0].content[1].text)); assert.match(reqs[1].b.input.messages[0].content[1].text, /特别注意：人要画小一点/);
  outG = [true]; reqs.length = 0; photoG = true; d = await C.start(dev, { ...b, ali: true }, ""); await wait(C, d.id); assert.equal(reqs.length, 1); assert.match(reqs[0].b.input.messages[0].content[1].text, /戴着眼镜：黑色细圆框/); assert.ok(!/眼镜/.test(reqs[0].b.parameters.negative_prompt));
  reqs.length = 0; outG = [false]; d = await C.start(dev, { ...b, style: { glasses: "no" }, ali: true }, ""); await wait(C, d.id); assert.ok(!/镜/.test(reqs[0].b.input.messages[0].content[1].text), "老师选了不戴"); photoG = false;
  reqs.length = 0; seeBad = true; d = await C.start(dev, { ...b, ali: true }, ""); j = await wait(C, d.id); assert.equal(j.status, "done", "看不成照样画"); assert.ok(!/镜/.test(reqs[0].b.input.messages[0].content[1].text)); seeBad = false;
  for (const [x, w] of [["去掉眼镜", false], ["不要戴眼镜", false], ["眼镜不要", false], ["戴黑框眼镜", true]]) assert.equal(/戴着眼镜/.test(AC.drawPrompt({ extra: x })), w, x);
  assert.ok(!/镜/.test(AC.drawPrompt({})), "默认描述不提眼镜"); tcs.length = 0; reqs.length = 0;
  ok("像本人：先认长相再画；没戴眼镜不提眼镜，画错自动重画一次；老师能自己定");

  mode = "bad"; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "fail"); assert.match(j.error, /内容检查/); assert.equal(tcs.length, 0, "内容不过关的不再发给另一家");
  mode = "busy"; reqs.length = 0; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "done"); assert.equal(reqs.length, 3); assert.ok(tcs.length, "忙：试 3 次后换腾讯");
  ok("照片不过关说清楚；那边忙就重试，再不行换腾讯");

  mode = "hang"; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id, false); assert.equal(j.step, "千问在画");
  mode = "ok"; C = mk(); j = await wait(C, d.id); assert.equal(j.status, "done", j.error); ok("画到一半服务器重启：自动接着画");

  mode = "quota"; tcs.length = 0; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "done"); assert.ok(tcs.length); assert.ok(C.info(dev, { ali: true }).can.draw);
  C = mk(); tcNo = true; d = await C.start(dev, { ...b, ali: true }, "https://g"); j = await wait(C, d.id); assert.equal(j.status, "fail"); assert.match(j.error, /没有额度/);
  assert.equal(C.info(dev, { ali: true }).can.draw, false, "两家都没额度：捞小智知道跳过"); T += 7 * 3600e3; assert.equal(C.info(dev, { ali: true }).can.draw, true, "过 6 小时再试");
  ok("额度用完：换腾讯；两家都没有就说清楚，过几小时自动再试");

  // 做 3D 走 Tripo：要新授权；交图片网址；查进度不重交；没开通换腾讯；都没有说清楚
  {
    const glb = Buffer.concat([Buffer.from("glTF"), Buffer.alloc(40)]), log = []; let look3 = { drawing: true, feet: true }, polOk = false, badVia = []; const up = []; let m3 = "ok", polls = 0, tcMakeNo = false, netBad = 0;
    const f3 = async (u, o = {}) => {
      if (u === "https://oss.example/p.glb") return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(glb).buffer };
      if (u === "https://oss.example/p.png" || u === "https://tc.example/m.glb") return { ok: true, status: 200, arrayBuffer: async () => new Uint8Array(u.endsWith("glb") ? glb : png).buffer };
      if (/chat\/completions$/.test(u)) return J(200, { choices: [{ message: { content: JSON.stringify(look3) } }] });
      if (/getPolicy/.test(u)) return polOk ? J(200, { data: { policy: "P", signature: "S", upload_dir: "dashscope-instant/x", upload_host: "https://oss-up.example", oss_access_key_id: "K", x_oss_object_acl: "private", x_oss_forbid_overwrite: "true" } }) : J(400, { code: "InvalidParameter" });
      if (u === "https://oss-up.example") { up.push(["oss", o.body.get("key"), [...o.body.keys()].pop()]); return { ok: true, status: 200 }; }
      if (/^https:\/\/cos\.example/.test(u)) { up.push([o.method, u]); return { ok: true, status: 200 }; }
      log.push({ u, o });
      if (/3d-generation$/.test(u)) { if (m3 === "off") return J(403, { code: "AccessDenied.Unpurchased", message: "Access to model denied." }); if (m3 === "rate") return J(429, { code: "Throttling.RateQuota", message: "rate" }); return J(200, { output: { task_id: "T-1", task_status: "PENDING" } }); }
      if (netBad-- > 0) throw new Error("fetch failed");
      { const g = log.filter((x) => /generation$/.test(x.u)).pop(), im = g && JSON.parse(g.o.body).input.image; if (badVia.some((p) => im.startsWith(p))) return J(200, { output: { task_status: "FAILED", code: "InvalidParameter", message: "input image URL is not accessible; please verify the URL is publicly reachable" } }); }
      polls++; return J(200, { output: polls < 3 ? { task_id: "T-1", task_status: "RUNNING" } : m3 === "fail" ? { task_status: "FAILED", code: "InternalError", message: "boom" } : { task_status: "SUCCEEDED", results: [{ model_url: "https://oss.example/x.glb", pbr_model_url: "https://oss.example/p.glb", rendered_image_url: "https://oss.example/p.png" }] } });
    };
    const t3 = []; const tc3 = { ok: () => true, call: async (svc, act) => { t3.push(act); if (tcMakeNo) throw Object.assign(new Error("腾讯云：资源不足"), { code: "ResourceInsufficient" }); return act.startsWith("Submit") ? { JobId: "m1" } : { Status: "DONE", ResultFile3Ds: [{ Type: "GLB", Url: "https://tc.example/m.glb" }] }; } };
    const mk3 = () => AC.create({ db, dir, tc: tc3, fetchFn: f3, now: () => T, retryMs: 1000, python: "/bin/false", limits: { make: 99 }, ali: { key: "sk-test", base: "https://dashscope.aliyuncs.com" } });
    const w3 = async (c, id) => { let j; for (let i = 0; i < 60; i++) { j = await c.job(dev, { id }); if (j.status === "done" || j.status === "fail") break; T += 5000; await new Promise((r) => setTimeout(r, 2)); } return j; };
    const B = { kind: "make", consent: true, image: png.toString("base64"), ali: true }; let K = mk3(), d3, j3;
    d3 = await K.start(dev, B, "https://g.example"); j3 = await w3(K, d3.id); assert.equal(j3.status, "done"); assert.equal(log.length, 0, "没有 Tripo 那条授权：不交给它");
    t3.length = 0; netBad = 2; d3 = await K.start(dev, { ...B, tripo: true }, "https://g.example");
    const s = log.find((x) => /generation$/.test(x.u)), body = JSON.parse(s.o.body); assert.equal(s.u, "https://dashscope.aliyuncs.com/api/v1/services/aigc/video-generation/3d-generation"); assert.equal(s.o.headers["x-dashscope-async"], "enable"); assert.equal(body.model, "Tripo/Tripo-H3.1"); assert.equal(body.parameters.face_limit, 40000);
    const im = /^https:\/\/g\.example\/api\/avatar\/cloud\/img\/(\w+\.png)$/.exec(body.input.image); assert.ok(im && K.image(im[1]), "图片网址打得开");
    K = mk3(); j3 = await w3(K, d3.id);   // 服务器重启过
    assert.deepEqual([j3.status, j3.files], ["done", ["raw.glb", "preview.png"]], j3.error); assert.equal(log.filter((x) => /generation$/.test(x.u)).length, 1, "断网、重启都不重交（不多花钱）"); assert.equal(t3.length, 0); assert.equal(K.image(im[1]), null, "做完网址失效");
    m3 = "off"; d3 = await K.start(dev, { ...B, tripo: true }, "https://g.example"); j3 = await w3(K, d3.id); assert.equal(j3.status, "done"); assert.ok(t3.length, "没开通：换腾讯");
    T += 11 * 60e3; tcMakeNo = true; d3 = await K.start(dev, { ...B, tripo: true }, "https://g.example").catch((e) => ({ e })); j3 = d3.e ? { error: d3.e.message } : await w3(K, d3.id); assert.match(j3.error, /Tripo 没用上|Tripo 用不了/); assert.match(j3.error, /Unpurchased/, "说得出 Tripo 为什么没用上：" + j3.error); assert.equal(K.info(dev, { tripo: true }).by.make, "Tripo");
    const go = async (x) => { const d = await K.start(dev, x, "https://g.example").catch((e) => ({ e })); return d.e ? { error: d.e.message } : w3(K, d.id); };
    K = mk3(); assert.match((await go(B)).error, /还没勾带 Tripo 的新授权/); K = mk3(); assert.match((await go({ ...B, tripo: true })).error, /Unpurchased/); assert.match((await go({ ...B, tripo: true })).error, /Unpurchased/, "马上再点一次也说得清");
    assert.equal(K.info(dev, { tripo: true }).can.make, false);
    T += 11 * 60e3; assert.equal(K.info(dev, { tripo: true }).can.make, true, "开通 Tripo 后十分钟内自动能用"); m3 = "fail"; polls = 0; K = mk3(); tcMakeNo = false; t3.length = 0; log.length = 0; d3 = await K.start(dev, { ...B, tripo: true }, "https://g.example"); j3 = await w3(K, d3.id); assert.equal(j3.status, "done"); assert.equal(log.filter((x) => /generation$/.test(x.u)).length, 3); assert.ok(t3.length);
    // 图片网址打不开：阿里临时存储 → 腾讯云存储 → 自己的网址，一条条换；走通的下次先走；临时图删掉
    const cos = { url: (m, k) => `https://cos.example/${k}?m=${m}` }, k4 = () => AC.create({ db, dir, tc: tc3, fetchFn: f3, now: () => T, retryMs: 1000, python: "/bin/false", limits: { make: 99 }, cos, ali: { key: "sk-test", base: "https://dashscope.aliyuncs.com" } });
    const imgs = () => log.filter((x) => /generation$/.test(x.u)).map((x) => JSON.parse(x.o.body).input.image.split("/")[0] + "//" + JSON.parse(x.o.body).input.image.split("/")[2]);
    m3 = "ok"; polls = 0; polOk = true; badVia = []; log.length = t3.length = up.length = 0; K = k4(); j3 = await go({ ...B, tripo: true }); assert.equal(j3.status, "done"); assert.equal(imgs().length, 1); assert.match(JSON.parse(log[0].o.body).input.image, /^oss:\/\/dashscope-instant\/x\/\w+\.png$/); assert.equal(log[0].o.headers["x-dashscope-ossresourceresolve"], "enable"); assert.equal(up[0][2], "file", "file 要放最后");
    polls = 0; badVia = ["oss://"]; log.length = up.length = 0; j3 = await go({ ...B, tripo: true }); assert.equal(j3.status, "done", j3.error); assert.deepEqual(imgs(), ["oss://dashscope-instant", "https://cos.example"]); assert.equal(t3.length, 0); assert.ok(up.some((x) => x[0] === "DELETE"), "临时图删掉");
    polls = 0; log.length = 0; j3 = await go({ ...B, tripo: true }); assert.deepEqual(imgs(), ["https://cos.example"], "走通的下次先走");
    polls = 0; badVia = ["oss://", "https://cos"]; log.length = 0; K = k4(); j3 = await go({ ...B, tripo: true }); assert.equal(j3.status, "done"); assert.equal(imgs()[2], "https://g.example");
    badVia = ["oss://", "https://"]; tcMakeNo = true; log.length = 0; K = k4(); j3 = await go({ ...B, tripo: true }); assert.match(j3.error, /Tripo.*not accessible; please verify the URL is publicly reachable/); assert.equal(imgs().length, 3); tcMakeNo = false;
    look3 = { drawing: true, feet: false }; badVia = []; polls = 0; log.length = 0; K = k4(); j3 = await go({ ...B, tripo: true }); assert.match(j3.error, /脚没画全/); assert.equal(imgs().length, 0, "没画脚：先不花钱"); j3 = await go({ ...B, tripo: true }); assert.equal(j3.status, "done", "再点一次就照做"); assert.equal(imgs().length, 1);
    ok("Tripo 打不开图片：自动换三条路，走通的记住，临时图做完就删");
    ok("做 3D 走 Tripo：请求对、不重复花钱、没开通 / 做不出来换腾讯、都没额度说清楚");
  }
  C = mk({ tc: { ok: () => false } }); assert.ok(!C.info(dev, {}).on && C.info(dev, { ali: true }).on); mode = "ok"; d = await C.start(dev, { ...b, ali: true }, ""); assert.equal((await wait(C, d.id)).status, "done");
  ok("只配了阿里、没配腾讯：也能画立绘"); fs.rmSync(dir, { recursive: true, force: true }); console.log("千问画立绘：全部通过"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
