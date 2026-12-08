// 上课 · 扫码弹幕：
//   · 教室（shared/class-room.js，服务器和老师电脑共用）：学生发什么能进、发多快、老师关了 / 下课了怎么样、只有老师能取
//   · 老师电脑（app/danmaku.js）：经服务器和局域网两条路一起开、自动选；挡词、网址先扣下、先审后发、拉黑；暂停两条路都关
//   · 二维码（renderer/qr.js）真的扫得出来（有 OpenCV 就扫）
//   · 学生网页、投影上飘弹幕在浏览器里走一遍（有 playwright + Chrome 才做）
"use strict";
process.removeAllListeners("warning"); process.on("warning", () => {});
const assert = require("assert"), fs = require("fs"), path = require("path"), http = require("http"), os = require("os"), { spawnSync } = require("child_process");
const R = path.join(__dirname, "..");
const ok = (m) => console.log("✓ " + m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const Room = require("../shared/class-room");
const { createDanmaku, lanIp } = require("../app/danmaku");
const QR = require("../app/renderer/qr.js");
const post = (u, b) => fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b || {}) }).then(async (r) => ({ status: r.status, d: await r.json().catch(() => ({})) }));

function serve(rooms) {
  const srv = http.createServer((req, res) => {
    rooms.handle(req, res, new URL(req.url, "http://x"), req.headers["x-ip"] || req.socket.remoteAddress).then((d) => { if (!d) { res.writeHead(404); res.end("no"); } });
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, base: `http://127.0.0.1:${srv.address().port}` })));
}

(async () => {
  // ---------- 1. 教室 ----------
  let t = 1e6;
  const rooms = Room.create({ now: () => t, waitMs: 300, page: () => "<p>student</p>", sidGapMs: 2000, roomsPerIp: 3 });
  const { room, key } = rooms.newRoom("1.1.1.1");
  assert.ok(Room.ROOM_RE.test(room) && /^[0-9a-f]{32}$/.test(key));
  const m1 = rooms.send(room, { text: "  老师\n好\u202e\u0007  ", nick: "小明同学是我啊", sid: "abcdef12" }, "2.2.2.2");
  assert.equal(m1.text, "老师 好"); assert.equal(m1.nick, "小明同学是我啊".slice(0, 7));
  assert.equal(rooms.send(room, { text: "一".repeat(80), sid: "zzzzzz99" }, "2.2.2.3").text.length, 40, "最多 40 个字");
  assert.throws(() => rooms.send(room, { text: "再来", sid: "abcdef12" }, "2.2.2.2"), /太快/);
  t += 2100; assert.ok(rooms.send(room, { text: "再来", sid: "abcdef12" }, "2.2.2.2"));
  assert.throws(() => rooms.send(room, { text: "   ", sid: "qqqqqq11" }), /写点什么/);
  assert.throws(() => rooms.send("zzzzzz", { text: "x" }), /结束了/);
  for (let i = 0; i < 12; i++) rooms.send(room, { text: "刷" + i, sid: "flood" + i + "xx" }, "9.9.9.9");
  assert.throws(() => rooms.send(room, { text: "刷", sid: "floodyyyy" }, "9.9.9.9"), /这个网络发得太快/);
  assert.ok(m1.who && m1.net && m1.who !== m1.net && !JSON.stringify(m1).includes("2.2.2.2"), "老师那边看不到学生的 IP");
  await assert.rejects(rooms.poll(room, "0".repeat(32), 0), /不是这节课的老师/);
  await assert.rejects(rooms.poll(room, "short", 0), /不是这节课的老师/);
  let p = await rooms.poll(room, key, 0); assert.equal(p.msgs.length, 15);
  const waiting = rooms.poll(room, key, p.n); await sleep(30); t += 3000;
  rooms.send(room, { text: "等着的那一条", sid: "late0001" }, "3.3.3.3");
  p = await waiting; assert.deepEqual(p.msgs.map((m) => m.text), ["等着的那一条"], "老师电脑在等的时候，新弹幕马上给它");
  p = await rooms.poll(room, key, p.n); assert.equal(p.msgs.length, 0, "没有新的，等一会儿空着回去");
  rooms.set(room, key, { open: false, title: "初二(3)班 数学" });
  assert.throws(() => rooms.send(room, { text: "x", sid: "late0002" }), /关了弹幕/);
  rooms.set(room, key, { open: true });
  assert.throws(() => rooms.newRoom("1.1.1.1") && rooms.newRoom("1.1.1.1") && rooms.newRoom("1.1.1.1"), /太频繁/);
  t += 21 * 60e3; rooms.sweep(); assert.ok(!rooms.rooms.has(room), "20 分钟老师没来取：教室丢掉");
  ok("教室：去掉控制字符、最多 40 字、同一个人 2 秒一条、同一个网络有上限；只有老师能取（等着的马上拿到）；关了发不了；没人管就丢掉；老师看不到学生 IP");

  const srvRooms = Room.create({ page: () => fs.readFileSync(path.join(R, "shared", "class-student.html"), "utf8") });
  const S1 = await serve(srvRooms);
  let r = await post(S1.base + "/dl/class/new"); assert.equal(r.status, 200);
  const live = r.d;
  let res = await fetch(`${S1.base}/dl/class/${live.room}`);
  assert.equal(res.status, 200); assert.match(res.headers.get("content-security-policy"), /connect-src 'self'/); assert.match(await res.text(), /<h1 id="title">课堂</);
  res = await fetch(`${S1.base}/dl/class/zzzzzz`); assert.equal(res.status, 404); assert.match(await res.text(), /结束了/);
  assert.equal((await fetch(`${S1.base}/dl/class/new`)).status, 404, "开教室要 POST");
  assert.equal((await post(`${S1.base}/dl/class/${live.room}/send`, { text: "hi", sid: "web00001" })).status, 200);
  assert.equal((await post(`${S1.base}/dl/class/${live.room}/close?k=bad`)).status, 403);
  assert.equal((await fetch(`${S1.base}/dl/class/../../etc/passwd`)).status, 404);
  const big = await fetch(`${S1.base}/dl/class/${live.room}/send`, { method: "POST", body: "x".repeat(9000) }).catch(() => ({ status: 413 }));
  assert.ok(big.status === 413 || big.status === 400);
  ok("教室的网址：学生网页（带安全策略）、过期的教室说清楚、开教室要 POST、老师口令不对不让关、太大的不收");
  const idx = fs.readFileSync(path.join(R, "server", "index.js"), "utf8");
  assert.match(idx, /startsWith\("\/dl\/class\/"\) && await classRooms\.handle/); assert.ok(idx.indexOf('if (u.pathname.startsWith("/dl/")) { let key') > 0 && idx.indexOf("classRooms.handle") < idx.indexOf('if (u.pathname.startsWith("/dl/")) { let key'), "要在 /dl/ 下载那一段前面");
  const packed = (f) => JSON.parse(fs.readFileSync(path.join(R, "package.json"), "utf8")).build.files.includes(f.split("/")[0] + "/**");
  for (const f of ["app/danmaku.js", "shared/class-room.js", "shared/class-student.html", "app/renderer/qr.js"]) assert.ok(fs.existsSync(path.join(R, f)) && packed(f), "捞小智的安装包少了 " + f);
  for (const f of ["app/renderer/index.html", "app/renderer/overlay.html"]) assert.match(fs.readFileSync(path.join(R, f), "utf8"), /qr\.js/, f + " 要带 qr.js");
  ok("服务器接上了：走 dl 域名的 /dl/class/…（HTTPS 已经通，不用改 Caddy）");

  // ---------- 2. 老师电脑 ----------
  assert.equal(lanIp({ "vEthernet (WSL)": [{ family: "IPv4", address: "172.20.1.1" }], "WLAN": [{ family: "IPv4", address: "192.168.3.7" }], lo: [{ family: "IPv4", address: "127.0.0.1", internal: true }] }), "192.168.3.7");
  assert.equal(lanIp({ "以太网": [{ family: "IPv4", address: "10.8.0.2" }], "VMware Network Adapter": [{ family: "IPv4", address: "192.168.56.1" }] }), "10.8.0.2");
  assert.equal(lanIp({ eth0: [{ family: "IPv4", address: "8.8.8.8" }] }), null, "公网地址不算局域网");
  const shown = [], states = [];
  const D = createDanmaku({ relay: S1.base, lanIp: () => "127.0.0.1", lanPort: 0, deliver: (m) => shown.push(m), onChange: (s) => states.push(s) });
  let st = await D.start({ title: "初二(3)班" });
  assert.ok(st.on && st.mode === "relay" && st.can.lan && st.can.relay && st.url === st.relayUrl, "两条都通：二维码放经服务器的");
  assert.match(st.relayUrl, new RegExp(`^${S1.base}/dl/class/[a-z0-9]{6}$`)); assert.match(st.lanUrl, /^http:\/\/127\.0\.0\.1:\d+\/dl\/class\//);
  assert.equal(st.room, st.relayUrl.split("/").pop()); assert.equal(st.room, st.lanUrl.split("/").pop(), "两条路是同一个教室号");
  assert.equal((await (await fetch(st.relayUrl + "/info")).json()).title, "初二(3)班");
  await post(st.relayUrl + "/send", { text: "经服务器来的", sid: "stu00001", nick: "小红" });
  await post(st.lanUrl + "/send", { text: "直连来的", sid: "stu00002" });
  for (let i = 0; i < 40 && shown.length < 2; i++) await sleep(25);
  assert.deepEqual(shown.map((m) => m.text).sort(), ["直连来的", "经服务器来的"].sort(), "两条路来的都上屏");
  assert.equal(shown.find((m) => m.text === "经服务器来的").nick, "小红");
  const via = D.state().list.map((m) => m.via).sort(); assert.deepEqual(via, ["lan", "relay"]);
  // 挡词、网址、先审后发、拉黑
  const sendLan = (text, sid, kind) => post(st.lanUrl + "/send", { text, sid, kind });
  await sendLan("你是 S B 吗", "bad00001");
  await sendLan("加我 qq 12345678", "bad00002");
  await sendLan("www.xx.com 看这个", "bad00003");
  await D.set({ words: "期末 作弊" }); await sendLan("期末答案在哪", "bad00004");
  let L = D.state().list; const by = (tx) => L.find((m) => m.text.startsWith(tx));
  assert.equal(by("你是").state, "filtered"); assert.equal(by("加我").state, "held"); assert.equal(by("www").state, "held"); assert.equal(by("期末").state, "filtered");
  assert.equal(shown.length, 2, "这些都没上屏");
  await D.set({ review: true });
  await sendLan("这道题好难", "stu00003"); await sendLan("👍 懂了", "stu00004", "react");
  L = D.state().list; assert.equal(by("这道题").state, "held"); assert.equal(by("👍").state, "shown", "一键的不用审");
  D.act(by("这道题").id, "pass"); assert.equal(shown.at(-1).text, "这道题好难", "老师点上屏才飘");
  await D.set({ review: false });
  await sendLan("捣乱一下", "troll001"); L = D.state().list; D.act(by("捣乱").id, "block");
  await sleep(2100); await sendLan("我又来了", "troll001");
  L = D.state().list; assert.equal(by("我又来了").state, "blocked", "拉黑的人以后都不上屏"); assert.ok(!shown.some((m) => m.text === "我又来了"));
  assert.equal(D.state().held, 2);
  ok("老师电脑：两条路一起开、同一个教室号，二维码优先放经服务器的；挡词（加的词也算）、网址号码先扣下、先审后发（一键的不用审）、拉黑都管用");
  await D.set({ open: false });
  assert.match((await post(st.relayUrl + "/send", { text: "x", sid: "stu00009" })).d.error, /关了/);
  assert.match((await post(st.lanUrl + "/send", { text: "x", sid: "stu00009" })).d.error, /关了/);
  await D.set({ open: true });
  st = await D.set({ mode: "lan" }); assert.equal(st.url, st.lanUrl);
  st = await D.set({ mode: "relay" }); assert.equal(st.url, st.relayUrl);
  const lanUrl = st.lanUrl, relayUrl = st.relayUrl;
  await D.stop(); await sleep(50);
  assert.ok(!D.state().on);
  await assert.rejects(fetch(lanUrl + "/info"), "局域网小服务关了");
  assert.equal((await fetch(relayUrl + "/info")).status, 404, "服务器上的教室也关了");
  // 连不上服务器 → 局域网；都不行 → 说清楚
  const D2 = createDanmaku({ relay: "http://127.0.0.1:1", lanIp: () => "127.0.0.1", lanPort: 0 });
  st = await D2.start(); assert.ok(st.mode === "lan" && !st.can.relay, "连不上服务器就用局域网"); await D2.stop();
  const D3 = createDanmaku({ relay: "http://127.0.0.1:1", lanIp: () => null });
  await assert.rejects(D3.start(), /既连不上捞捞服务器，也没连/);
  ok("暂停两条路都发不了；能换路；结束了两边都关；连不上服务器自动局域网直连，都不行说清楚");

  // ---------- 3. 二维码真的扫得出来 ----------
  const urls = [relayUrl.replace(/^http:\/\/127\.0\.0\.1:\d+/, "https://dl.laolaokechengbiao.cn"), "http://192.168.31.120:18620/dl/class/ab3k9x"];
  const py = spawnSync("python3", ["-c", "import cv2,numpy"], { encoding: "utf8" });
  if (py.status === 0) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-qr-")); fs.writeFileSync(path.join(tmp, "m.json"), JSON.stringify(urls.map((u) => QR.matrix(u).map((row) => row.map((c) => (c ? 1 : 0))))));
    const out = spawnSync("python3", ["-I", "-c", `import json,sys,numpy as np,cv2
d=json.load(open(sys.argv[1]));det=cv2.QRCodeDetector()
for m in d:
  a=np.array(m,dtype=np.uint8);img=np.pad((1-a)*255,4,constant_values=255).astype(np.uint8);img=cv2.resize(img,None,fx=8,fy=8,interpolation=cv2.INTER_NEAREST)
  print(det.detectAndDecode(img)[0])`, path.join(tmp, "m.json")], { encoding: "utf8" });
    assert.deepEqual(out.stdout.trim().split("\n"), urls, "扫出来的就是网址：" + out.stderr);
    ok("二维码：经服务器的、局域网的网址都扫得出来（OpenCV）");
  } else console.log("（没有 OpenCV，跳过扫二维码）");
  assert.match(QR.svg("abc"), /^<svg[^>]*viewBox="0 0 29 29"/);

  // ---------- 4. 浏览器里 ----------
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  if (!chromium || !CHROME) { S1.srv.close(); console.log("（没有 playwright / Chrome，跳过浏览器里的检查）"); console.log("扫码弹幕：全部通过"); return; }
  const got = [];
  const D4 = createDanmaku({ relay: S1.base, lanIp: () => "127.0.0.1", lanPort: 0, deliver: (m) => got.push(m) });
  st = await D4.start({});
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
  try {
    const ph = await br.newPage({ viewport: { width: 390, height: 760 }, isMobile: true, hasTouch: true });
    const errs = []; ph.on("pageerror", (e) => errs.push(e.message));
    await ph.goto(st.relayUrl);
    assert.equal(await ph.textContent("#code"), st.room.toUpperCase());
    await ph.fill("#t", "这一步为什么要移项？"); await ph.click("#go");
    await ph.waitForFunction(() => document.querySelector("#st").textContent === "发出去了", null, { timeout: 8000 }).catch(async (e) => { throw new Error("没发出去：" + (await ph.textContent("#st")) + errs.join(";")); });
    assert.equal(await ph.inputValue("#t"), "", "发完清空");
    await sleep(2100); await ph.click('.quick button[data-q="🐢 慢一点"]');
    await ph.waitForFunction(() => document.querySelectorAll("#mine li").length === 2);
    await ph.click('.quick button[data-q="👍 懂了"]');   // 太快
    await ph.waitForFunction(() => /太快/.test(document.querySelector("#st").textContent) || document.querySelector("#go").disabled);
    for (let i = 0; i < 40 && got.length < 2; i++) await sleep(25);
    assert.deepEqual(got.slice(0, 2).map((m) => m.text), ["这一步为什么要移项？", "🐢 慢一点"]);
    await D4.set({ open: false }); await ph.reload();
    await ph.waitForFunction(() => document.body.classList.contains("closed") && /关了/.test(document.querySelector("#st").textContent));
    assert.deepEqual(errs, []);
    await ph.screenshot({ path: path.join(os.tmpdir(), "lg-dm-phone.png") });
    ok("学生手机网页：显示教室号、发出去清空、一键「慢一点」、发太快提醒、老师暂停后显示关了");

    // 投影那层：弹幕从右往左飘，二维码投上去
    const RR = path.join(R, "app", "renderer");
    const fsrv = http.createServer((q, s) => { const f = path.join(RR, q.url.split("?")[0]); if (!f.startsWith(RR) || !fs.existsSync(f)) { s.statusCode = 404; return s.end(); } s.setHeader("content-type", f.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8"); fs.createReadStream(f).pipe(s); }).listen(0, "127.0.0.1");
    await new Promise((x) => fsrv.once("listening", x));
    const pg = await br.newPage({ viewport: { width: 1280, height: 720 } });
    await pg.addInitScript(`window.cls = { send() {}, on: (f) => { window.__fn = f; } };`);
    await pg.goto(`http://127.0.0.1:${fsrv.address().port}/overlay.html`);
    for (let i = 0; i < 8; i++) await pg.evaluate((i) => window.__fn({ t: "dm", text: "弹幕" + i, nick: i === 0 ? "小明" : "" }), i);
    await sleep(400);
    const pos = await pg.evaluate(() => [...document.querySelectorAll(".dm")].map((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, t: e.textContent }; }));
    assert.equal(pos.length, 8); assert.equal(pos[0].t, "小明弹幕0");
    assert.ok(pos.every((p) => p.y < 720 * 0.65), "都在上面大半屏");
    assert.ok(new Set(pos.map((p) => p.y)).size >= 6, "分开几条道，不叠在一起");
    const x0 = pos[0].x; await sleep(500); const x1 = await pg.evaluate(() => document.querySelector(".dm").getBoundingClientRect().x);
    assert.ok(x1 < x0 - 40, `从右往左飘：${x0} → ${x1}`);
    await pg.evaluate(() => window.__fn({ t: "dmclear" })); assert.equal(await pg.evaluate(() => document.querySelectorAll(".dm").length), 0, "清屏");
    await pg.evaluate((u) => window.__fn({ t: "qr", show: true, url: u }), st.relayUrl);
    assert.ok(await pg.evaluate(() => document.querySelector("#qr").classList.contains("on") && !!document.querySelector("#qr svg")));
    await pg.evaluate(() => window.__fn({ t: "qr", show: false, url: "" })); assert.ok(!(await pg.evaluate(() => document.querySelector("#qr").classList.contains("on"))));
    fsrv.close();
    ok("投影那层：弹幕分道从右往左飘、署名在前面、清屏；二维码投上去 / 收起");
  } finally { await br.close(); await D4.stop(); S1.srv.close(); }
  console.log("扫码弹幕：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
