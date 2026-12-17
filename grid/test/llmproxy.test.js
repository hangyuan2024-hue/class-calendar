// 捞捞内置 DeepSeek：调度中心替加入了的电脑转发（密钥只在服务器的环境变量里）
//   没加入 / 被移出的不能用；只能用允许的模型；流式照样一段一段转；记用量、到上限就停；没配密钥说清楚；
//   捞小智那边（core/cloud.js）：加入了默认就用它，不用填 Key，经调度中心走通
"use strict";
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path"), http = require("http");
const Server = require("../server");
const CLOUD = require("../../pptassist/core/cloud");
const ok = (m) => console.log("✓ " + m);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-llm-"));

(async () => {
  // 假的 DeepSeek：记下收到的密钥和请求，流式回两段 + usage
  const got = [];
  let flashBusy = false;   // true:免费看图模型(glm-4.6v-flash)挤爆,回 1305
  const ds = http.createServer((q, r) => {
    let s = ""; q.on("data", (c) => (s += c)); q.on("end", () => {
      if (/^\/tok/.test(q.url)) { got.push({ auth: q.headers.authorization, path: q.url }); r.writeHead(200, { "content-type": "application/json" }); return r.end(JSON.stringify({ token: "st-temp", expires_at: 1999999999 })); }
      const j = JSON.parse(s); got.push({ auth: q.headers.authorization, j, path: q.url });
      if (/\/zp\//.test(q.url) && j.model === "glm-4.6v-flash" && flashBusy) {   // 免费的挤爆了
        r.writeHead(200, { "content-type": "application/json" }); return r.end(JSON.stringify({ error: { code: "1305", message: "该模型当前访问量过大，请您稍后再试" } }));
      }
      if (/\/zp\//.test(q.url)) { r.writeHead(200, { "content-type": "application/json" }); return r.end(JSON.stringify({ choices: [{ message: { content: "屏幕上是记事本，model=" + j.model } }], usage: { total_tokens: 20 } })); }
      if (j.stream) {
        r.writeHead(200, { "content-type": "text/event-stream" });
        r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "你" } }] })}\n\n`);
        setTimeout(() => { r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: "好" }, finish_reason: "stop" }] })}\n\n`); r.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } })}\n\n`); r.end("data: [DONE]\n\n"); }, 30);
      } else { r.writeHead(200, { "content-type": "application/json" }); r.end(JSON.stringify({ choices: [{ message: { content: "好的" } }], usage: { total_tokens: 7 } })); }
    });
  });
  await new Promise((r) => ds.listen(0, "127.0.0.1", r));
  const env = { LAOLAO_DEEPSEEK_KEY: "sk-server-secret-1234", LAOLAO_DEEPSEEK_BASE: `http://127.0.0.1:${ds.address().port}`, LAOLAO_LLM_DAILY_REQ: "7", LAOLAO_ZHIPU_KEY: "zp.vision-secret", LAOLAO_ZHIPU_BASE: `http://127.0.0.1:${ds.address().port}/zp` };
  const app = Server.create({ data: path.join(tmp, "server"), env, noTick: true });
  const port = await app.listen(0, "127.0.0.1");
  const url = `http://127.0.0.1:${port}`;
  const inv = app.core.invite({ maxUses: 3 });
  const me = app.core.join({ code: inv.code, name: "小红", device: { host: "笔记本" } });

  const post = (p, body, token) => fetch(url + p, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: JSON.stringify(body) });
  const msg = { model: "deepseek-flash", messages: [{ role: "user", content: "你好" }] };

  // ---------- 没加入：不能用 ----------
  let r = await post("/api/llm/v1/chat/completions", msg);
  assert.equal(r.status, 401); assert.match((await r.json()).error.message, /邀请码加入/);
  r = await post("/api/llm/v1/chat/completions", msg, "not-a-real-token");
  assert.equal(r.status, 401);
  assert.equal(got.length, 0, "没加入的请求根本不发给 DeepSeek");
  ok("没用邀请码加入的电脑（或者口令不对）用不了，请求根本不发给 DeepSeek");

  // ---------- 加入了：用服务器上的密钥转发；模型有白名单；回答长度有上限 ----------
  r = await post("/api/llm/v1/chat/completions", { ...msg, max_tokens: 999999 }, me.token);
  assert.equal(r.status, 200); assert.equal((await r.json()).choices[0].message.content, "好的");
  assert.equal(got[0].auth, "Bearer sk-server-secret-1234", "用的是服务器上的密钥");
  assert.ok(got[0].j.max_tokens <= 32768, "回答长度有上限");
  r = await post("/api/llm/v1/chat/completions", { ...msg, model: "gpt-5" }, me.token);
  assert.equal(r.status, 400); assert.match((await r.json()).error.message, /只能用/);
  r = await fetch(url + "/api/llm/v1/models", { headers: { authorization: "Bearer " + me.token } });
  assert.deepEqual((await r.json()).data.map((m) => m.id), ["deepseek-flash", "deepseek-v4-pro", "glm-4.6v-flash"]);
  const vme = app.core.join({ code: app.core.invite({ maxUses: 3 }).code, name: "看图测试", device: { host: "测试机" } });
  const vreq = (tok) => post("/api/llm/v1/chat/completions", { model: "glm-4.6v-flash", messages: [{ role: "user", content: [{ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } }, { type: "text", text: "看图" }] }] }, tok || me.token);
  r = await vreq();
  assert.equal(r.status, 200); assert.equal((await r.json()).choices[0].message.content, "屏幕上是记事本，model=glm-4.6v-flash", "没限流时用免费的 flash");
  assert.equal(got[got.length - 1].auth, "Bearer zp.vision-secret", "看图模型走智谱的 Key");
  assert.equal(got[got.length - 1].path, "/zp/chat/completions");
  ok("加入了的电脑：调度中心用服务器上的密钥转发；只能用允许的模型；回答长度有上限");

  // ---------- 看图：免费的挤爆了(1305)自动降到付费的 glm-4.6v ----------
  flashBusy = true;
  const before = got.length;
  r = await vreq(vme.token);
  assert.equal(r.status, 200, "降级后照样成功");
  assert.equal((await r.json()).choices[0].message.content, "屏幕上是记事本，model=glm-4.6v", "自动换成了付费的 glm-4.6v");
  const tried = got.slice(before).map((x) => x.j.model);
  assert.deepEqual(tried, ["glm-4.6v-flash", "glm-4.6v"], "先试免费 flash(被限流)→ 再试付费 glm-4.6v");
  assert.ok(got.slice(before).every((x) => x.j.stream === false), "看图整段收(不流式)");
  // 对外只报免费的那个,付费兜底不摆出来
  r = await fetch(url + "/api/llm/v1/models", { headers: { authorization: "Bearer " + me.token } });
  assert.ok(!(await r.json()).data.some((m) => m.id === "glm-4.6v"), "付费兜底模型不对外列出");
  // 关掉兜底:免费挤爆就直接把错误回去(不花付费的钱)
  flashBusy = true;
  const appF = Server.create({ data: path.join(tmp, "sF"), env: { ...env, LAOLAO_VISION_FALLBACK: "" }, noTick: true });
  const portF = await appF.listen(0, "127.0.0.1");
  const meF = appF.core.join({ code: appF.core.invite({ maxUses: 2 }).code, name: "小明", device: { host: "台式" } });
  r = await fetch(`http://127.0.0.1:${portF}/api/llm/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + meF.token }, body: JSON.stringify({ model: "glm-4.6v-flash", messages: [{ role: "user", content: "看图" }] }) });
  assert.match(JSON.stringify(await r.json()), /访问量过大|1305/, "关掉兜底:免费挤爆就如实回错,不偷偷花钱");
  flashBusy = false;
  ok("看图：免费的 GLM-4.6V-Flash 被限流(1305/1302/429)就自动降到付费的 glm-4.6v；付费兜底不对外摆出；可关掉兜底");

  // ---------- 捞小智那边：加入了默认就用捞捞内置，不用填 Key；流式经调度中心走通；密钥不到老师电脑上 ----------
  const cloud = CLOUD.create({ file: path.join(tmp, "me", "cloud.json"), laolao: () => ({ server: url, token: me.token }) });
  const info = cloud.info();
  assert.equal(info.current, "laolao/deepseek-flash", "加入了、没自己选过：默认用捞捞内置 DeepSeek");
  assert.ok(info.choices[0].name.startsWith("捞小智v1"), "本机模型叫捞小智v1");
  assert.ok(!JSON.stringify(info).includes(me.token) && !JSON.stringify(info).includes("sk-server"), "界面上看不到口令，更没有服务器的密钥");
  assert.throws(() => cloud.setConfig({ provider: { id: "laolao", key: "sk-xxxxxxxxxxxx" } }), /不用填 Key/);
  let text = "";
  const a = await cloud.chat([{ role: "user", content: "你好" }], { onDelta: (t) => (text += t), think: false });
  assert.equal(a.content, "你好"); assert.equal(text, "你好"); assert.equal(a.model, "laolao/deepseek-flash");
  assert.ok(got[got.length - 1].j.stream_options && got[got.length - 1].j.stream_options.include_usage);
  // HTTPS 域名连不上（或者那边还没配转发、回 404）：自动换调度中心的地址，以后先用通了的那个
  {
    const dead = CLOUD.create({ file: path.join(tmp, "me2", "cloud.json"), laolao: () => ({ https: "http://127.0.0.1:1", server: url, token: me.token }) });
    const r1 = await dead.chat([{ role: "user", content: "你好" }], { think: false });
    assert.equal(r1.content, "你好", "第一个地址连不上，换第二个");
    const n404 = http.createServer((q, r) => { q.resume(); r.writeHead(404, { "content-type": "text/plain" }); r.end("捞捞下载"); });
    await new Promise((r) => n404.listen(0, "127.0.0.1", r));
    const half = CLOUD.create({ file: path.join(tmp, "me3", "cloud.json"), laolao: () => ({ https: `http://127.0.0.1:${n404.address().port}`, server: url, token: me.token }) });
    assert.equal((await half.chat([{ role: "user", content: "你好" }], { think: false })).content, "你好", "HTTPS 那边还没配转发（404）也换");
    n404.close();
  }
  ok("捞捞内置有两个地址：HTTPS 域名不通 / 还没配转发，自动换调度中心的 IP 地址");

  // 看图：捞捞内置的看图模型（图片原样发过去，不像 DeepSeek 那样换成一句话）
  assert.deepEqual(cloud.eyesList(), ["laolao/glm-4.6v-flash"]);
  const seenTxt = await cloud.look(["data:image/png;base64,AAAA"], "屋顶盖住墙了吗");
  assert.equal(seenTxt, "屏幕上是记事本，model=glm-4.6v-flash"); const lastReq = got[got.length - 1];
  assert.equal(lastReq.j.model, "glm-4.6v-flash"); assert.ok(JSON.stringify(lastReq.j.messages).includes("image_url"), "图片原样发给看图模型");
  ok("捞小智：加入了默认就用捞捞内置 DeepSeek（不用填 Key），流式经调度中心一段一段回来；界面上没有密钥");

  // ---------- 用量：记到人头上；到上限就停 ----------
  r = await post("/api/llm/v1/chat/completions", msg, me.token);   // 用满
  assert.equal(r.status, 200); await r.text();
  r = await post("/api/llm/v1/chat/completions", msg, me.token);   // 第 4 次：超了
  assert.equal(r.status, 429); assert.match((await r.json()).error.message, /上限/);
  await assert.rejects(cloud.chat([{ role: "user", content: "再来" }], { think: false }), /上限/);
  ok("每人每天有上限：到了就停，捞小智里提示明天再用或者换本机 / 自己的 Key");

  // ---------- 被管理员移出：立刻不能用 ----------
  app.core.db.prepare("update members set disabled=1 where name=?").run("小红");
  r = await post("/api/llm/v1/chat/completions", msg, me.token);
  assert.equal(r.status, 401);
  ok("被管理员移出的电脑立刻不能用");
  app.close();

  // ---------- 服务器没配密钥：说清楚 ----------
  const app2 = Server.create({ data: path.join(tmp, "server2"), env: {}, noTick: true });
  const port2 = await app2.listen(0, "127.0.0.1");
  const inv2 = app2.core.invite({}); const me2 = app2.core.join({ code: inv2.code, name: "小明" });
  r = await fetch(`http://127.0.0.1:${port2}/api/llm/v1/chat/completions`, { method: "POST", headers: { authorization: "Bearer " + me2.token, "content-type": "application/json" }, body: JSON.stringify(msg) });
  assert.equal(r.status, 503); assert.match((await r.json()).error.message, /还没开通/);
  // 直驱的专门模型：配了阿里百炼的 Key，/gui 按顺序报出来（GUI-Plus 在前、没配 Key 的豆包不报、智谱兜底）；gui-plus 转给阿里，不偷偷换别的
  {
    const env3 = { ...env, LAOLAO_DASHSCOPE_KEY: "sk-ali-secret-9999", LAOLAO_DASHSCOPE_BASE: `http://127.0.0.1:${ds.address().port}/ali` };
    const app3 = Server.create({ data: path.join(tmp, "server3"), env: env3, noTick: true });
    const port3 = await app3.listen(0, "127.0.0.1");
    const inv3 = app3.core.invite({ maxUses: 1 }), me3 = app3.core.join({ code: inv3.code, name: "小绿", device: { host: "台式机" } });
    const g = await (await fetch(`http://127.0.0.1:${port3}/api/llm/v1/gui`, { headers: { authorization: "Bearer " + me3.token } })).json();
    assert.deepEqual(g.models, [{ model: "qwen3.7-plus", protocol: "qwen" }, { model: "gui-plus", protocol: "qwen" }, { model: "glm-4.6v", protocol: "json" }], JSON.stringify(g));
    assert.deepEqual(g.fast, { model: "qwen3.8-flash", protocol: "qwen" }, "快模型单独报");
    const n0 = got.length;
    const r3 = await fetch(`http://127.0.0.1:${port3}/api/llm/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + me3.token }, body: JSON.stringify({ model: "gui-plus", messages: [{ role: "user", content: "看屏幕" }] }) });
    assert.equal(r3.status, 200);
    const hit = got.slice(n0);
    assert.ok(hit.length === 1 && /^\/ali\//.test(hit[0].path) && hit[0].auth === "Bearer sk-ali-secret-9999" && hit[0].j.model === "gui-plus", JSON.stringify(hit.map((h) => h.path)));
    // 看图要了流式：一段段转过去（第一段不等第二段）、记用量
    {
      const rs = await fetch(`http://127.0.0.1:${port3}/api/llm/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + me3.token }, body: JSON.stringify({ model: "qwen3.7-plus", stream: true, messages: [{ role: "user", content: "看屏幕" }] }) });
      assert.ok(rs.status === 200 && /event-stream/.test(rs.headers.get("content-type"))); let k = 0, all = ""; const d = new TextDecoder(); for await (const c of rs.body) { k++; all += d.decode(c); }
      assert.ok(k >= 2 && /你/.test(all) && /好/.test(all), "一段段来：" + k); assert.ok(got[got.length - 1].j.stream === true);
      ok("直驱的看图模型：边想边发给捞小智（不攒齐了才给）");
    }
    const r4 = await fetch(`http://127.0.0.1:${port3}/api/llm/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + me3.token }, body: JSON.stringify({ model: "doubao-1-5-ui-tars-250428", messages: [{ role: "user", content: "看屏幕" }] }) });
    assert.ok(r4.status >= 400, "没配火山的 Key：豆包用不了");
    // 视频直连：发临时钥匙（长期 Key 不出服务器）
    const env4 = { ...env3, LAOLAO_RT_TOKEN_URL: `http://127.0.0.1:${ds.address().port}/tok`, LAOLAO_DASHSCOPE_BASE: "https://ws-abc.cn-beijing.maas.aliyuncs.com/compatible-mode/v1" };
    const app4 = Server.create({ data: path.join(tmp, "server4"), env: env4, noTick: true });
    const port4 = await app4.listen(0, "127.0.0.1");
    const inv4 = app4.core.invite({ maxUses: 1 }), me4 = app4.core.join({ code: inv4.code, name: "小紫", device: { host: "台式机" } });
    const t4 = await (await fetch(`http://127.0.0.1:${port4}/api/llm/v1/rt-token`, { method: "POST", headers: { authorization: "Bearer " + me4.token } })).json();
    assert.ok(t4.token === "st-temp" && t4.url === "wss://ws-abc.cn-beijing.maas.aliyuncs.com/api-ws/v1/realtime" && /omni/.test(t4.model), JSON.stringify(t4));
    const tk = got.find((g) => /^\/tok/.test(g.path)); assert.ok(tk && tk.auth === "Bearer sk-ali-secret-9999" && /expire_in_seconds=300/.test(tk.path), "用服务器上的 Key 换临时钥匙");
    assert.ok(!JSON.stringify(t4).includes("sk-ali"), "长期 Key 不发出去");
    const r5 = await fetch(`http://127.0.0.1:${port4}/api/llm/v1/rt-token`, { method: "POST" }); assert.equal(r5.status, 401, "没登录不给");
    app4.close();
    app3.close();
    ok("视频直连：用服务器上的阿里 Key 换一把几分钟过期的临时钥匙发给捞小智（长期 Key 不出服务器）、连业务空间的实时地址；没登录不给");
    ok("直驱的专门模型：/gui 按顺序报配好了的（Qwen3.7-Plus → GUI-Plus → 智谱兜底）；GUI-Plus 转给阿里百炼、用服务器上的 Key；没配 Key 的用不了");
  }
  app2.close(); ds.close();
  ok("服务器上还没填密钥：说清楚「还没开通」，提示先换本机模型或者自己的 Key");
  console.log("捞捞内置 DeepSeek：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
