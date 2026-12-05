"use strict";
// 经验共享（shared/exp-pool.js + 调度中心 /api/exp/*）：
//   收的时候再洗一遍（乱交的内容留不下）；一台电脑刷不上去；两台都做成过才发；位置离群的那台不算；老师说不对的压下；
//   整条走：两台电脑交 → 第三台拿到合并好的经验
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const P = require("../shared/exp-pool");

const ok = (m) => console.log("✓ " + m);
const el = (key, o = {}) => ({ key, name: o.name != null ? o.name : key.split("@")[0], kind: o.kind || "button", role: o.role || "", rel: o.rel || { x: 0.4, y: 0.02, w: 0.2, h: 0.05 }, ev: { ok: o.ok == null ? 3 : o.ok, fail: o.fail || 0 }, dbl: { ok: o.dbl || 0, fail: 0 }, ...(o.sig ? { sig: o.sig } : {}) });
const snap = (els, extra = {}) => ({ app: "KuGou", cat: "music", v: 1, els: Object.fromEntries(els.map((e) => [e.key, e])), scr: extra.scr || {}, edges: extra.edges || {}, quirks: { dbl: extra.dbl || {} } });

(async () => {
  // ---------- 洗：屏幕内容、乱填的字段留不下 ----------
  {
    const dirty = snap([
      el("搜索@3,0", { role: "search", kind: "input", name: "搜索音乐歌手歌词" }),
      el("设置@7,0", { kind: "icon" }),
      el("稻香@1,2", { kind: "text", role: "" , name: "我的银行卡号码" }),
      el("周杰伦 - 晴天 04:29@1,1", { kind: "text", name: "周杰伦 - 晴天 04:29" }),
      { ...el("播放@4,7", { role: "play", kind: "icon" }), sig: { shape: [1, 2, 3], evil: "<script>" } },
    ]);
    dirty.els["搜索@3,0"].ev.ok = 99999; dirty.els["搜索@3,0"].extra = "x";
    const c = P.clean(dirty);
    assert.ok(c.els["搜索@3,0"] && c.els["搜索@3,0"].name === "" && c.els["搜索@3,0"].role === "search", "有角色的留下，名字不像界面上的字就清空");
    assert.ok(c.els["设置@7,0"], "像界面上固定的字：留下");
    assert.ok(!c.els["稻香@1,2"] && !c.els["周杰伦 - 晴天 04:29@1,1"], "屏幕内容（长句子、带数字的）不收");
    assert.equal(c.els["搜索@3,0"].ev.ok, 1000, "数值夹紧"); assert.ok(!("extra" in c.els["搜索@3,0"]), "字段白名单");
    assert.ok(c.els["播放@4,7"] && !c.els["播放@4,7"].sig, "签名里夹带别的东西：签名不要");
    assert.equal(P.clean({ app: "../../etc", els: {} }), null, "软件名不对：整份不要");
    ok("调度中心收的时候再洗一遍：只留有角色、像界面上固定的字的东西；长句子、带数字的屏幕内容不收；字段白名单、数值夹紧；签名里夹带东西就丢掉");
  }
  // ---------- 合并 ----------
  {
    const A = P.clean(snap([el("搜索@3,0", { role: "search", kind: "input", ok: 50 }), el("设置@7,0", { kind: "icon", rel: { x: 0.9, y: 0.02, w: 0.05, h: 0.05 } }), el("下载@1,3", { kind: "text", rel: { x: 0.02, y: 0.4, w: 0.1, h: 0.04 } })], { dbl: { "text@1": { ok: 4, fail: 0, single: 1 } } }));
    const B = P.clean(snap([el("搜索@3,0", { role: "search", kind: "input", ok: 2 }), el("设置@7,0", { kind: "icon", rel: { x: 0.9, y: 0.9, w: 0.05, h: 0.05 } }), el("下载@1,3", { kind: "text", rel: { x: 0.021, y: 0.402, w: 0.1, h: 0.04 } })], { dbl: { "text@1": { ok: 3, fail: 0, single: 2 } } }));
    const C = P.clean(snap([el("设置@7,0", { kind: "icon", rel: { x: 0.91, y: 0.02, w: 0.05, h: 0.05 } })]));
    let m = P.merge([{ device: 1, snap: A }]);
    assert.equal(Object.keys(m.els).length, 0, "只有一台电脑：一条也不发");
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }, { device: 3, snap: C }]);
    assert.ok(m.els["搜索@3,0"] && m.els["搜索@3,0"].devices === 2 && m.els["搜索@3,0"].ev.ok === P.CAP + 2, "两台都做成过才发；一台最多算 10 次（刷不上去）：" + JSON.stringify(m.els["搜索@3,0"]));
    assert.ok(m.els["设置@7,0"] && m.els["设置@7,0"].outliers === 1 && m.els["设置@7,0"].rel.y < 0.1, "位置离群的那台不算：" + JSON.stringify(m.els["设置@7,0"]));
    assert.ok(m.quirks.dbl["text@1"] && m.quirks.dbl["text@1"].devices === 2, "脾气（这一列要双击）两台都有：发");
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }], [{ key: "搜索@3,0", ok: false }]);
    assert.ok(!m.els["搜索@3,0"], "老师说不对：压下");
    m = P.merge([{ device: 1, snap: A }], [{ key: "下载@1,3", ok: true }]);
    assert.ok(m.els["下载@1,3"] && m.els["下载@1,3"].verdict === true, "老师说对：一台也算数");
    ok("合并：一台说了不算、两台都做成过才发；一台电脑在一条上最多算 10 次；位置离群的那台不算；老师说不对的压下、说对的一台也算");
  }
  // ---------- 点了会怎样（长得像的一类）：洗、合并 ----------
  {
    const raw = (cls) => ({ app: "KuGou", cat: "music", els: {}, scr: {}, edges: {}, quirks: { dbl: {} }, cls });
    const A = P.clean(raw({ "text|gray|1|m": { res: { overlay: 50 }, ov: 50, detour: 50, say: "歌曲暂无音源" }, "text|-|1|m": { res: { away: 3 }, ov: 0, detour: 0 },
      "晴天|gray|1|m": { res: { overlay: 2 } }, "text|gray|1|m<script>": { res: { overlay: 1 } }, "text|color|2|m": { res: { hack: 9, none: 1 }, say: "第 3 首：晴天 2024" } }));
    assert.deepEqual(Object.keys(A.cls).sort(), ["text|-|1|m", "text|color|2|m", "text|gray|1|m"], "键只认「种类|颜色|第几列|哪一带」：" + JSON.stringify(Object.keys(A.cls)));
    assert.ok(!A.cls["text|color|2|m"].say && !A.cls["text|color|2|m"].res.hack, "带数字、像屏幕内容的字不收；不认识的结果不收");
    const B = P.clean(raw({ "text|gray|1|m": { res: { overlay: 2 }, ov: 2, detour: 1, say: "歌曲暂无音源" } }));
    let m = P.merge([{ device: 1, snap: A }]);
    assert.ok(!m.cls["text|gray|1|m"], "一台说了不算");
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }]);
    const g = m.cls["text|gray|1|m"];
    assert.ok(g && g.devices === 2 && g.res.overlay === P.CAP + 2 && g.detour === P.CAP + 1 && g.say === "歌曲暂无音源", "两台都见过才发；一台最多算 10 次：" + JSON.stringify(g));
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }], [{ key: "text|gray|1|m", ok: false }]);
    assert.ok(!m.cls["text|gray|1|m"], "管理员说不对：这一类不发");
    ok("点了会怎样（一类）：调度中心只收「种类|颜色|第几列|哪一带」和六种结果，弹框的字只留界面上那种短字；两台都见过才发、一台最多算 10 次、说不对的不发");
  }
  // ---------- 界面和路线：各台的地标集合归到一起 ----------
  {
    const mk = (anch, extra = []) => P.clean(snap([...["搜索@3,0", "我的音乐@0,1", "最近播放@0,2", "设置@7,0", ...extra].map((k) => el(k, { kind: k.startsWith("搜索") ? "input" : "text", role: k.startsWith("搜索") ? "search" : "" }))], {
      scr: { s1: { id: "s1", anchors: anch, n: 5 }, s9: { id: "s9", anchors: ["设置@7,0", "我的音乐@0,1"], n: 2 } }, edges: { "s1>设置@7,0": { from: "s1", key: "设置@7,0", to: { s9: 2 }, n: 2, ms: 300 } } }));
    const A = mk(["搜索@3,0", "我的音乐@0,1", "最近播放@0,2", "设置@7,0"]), B = mk(["搜索@3,0", "我的音乐@0,1", "设置@7,0"]);
    const m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }]);
    const sc = Object.values(m.scr);
    assert.ok(sc.length >= 1 && sc.some((s) => s.devices === 2 && s.anchors.includes("搜索@3,0")), "两台看到的主界面归成一个：" + JSON.stringify(m.scr));
    assert.ok(Object.values(m.edges).some((e) => e.key === "设置@7,0" && e.devices === 2 && e.ms === 300), "路线也合并：" + JSON.stringify(m.edges));
    ok("界面：各台的地标集合按相像程度归到一起，留一半以上电脑都看到的地标；路线按归好的界面合并");
  }
  // ---------- 调度中心整条走 ----------
  {
    const Server = require("../server/index");
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exps-"));
    const app = Server.create({ data: path.join(tmp, "server"), noTick: true });
    const port = await app.listen(0, "127.0.0.1"), url = `http://127.0.0.1:${port}`;
    const inv = app.core.invite({ maxUses: 5 });
    const t1 = app.core.join({ code: inv.code, name: "张三", device: { name: "台式机" } }).token, t2 = app.core.join({ code: inv.code, name: "李四", device: { name: "笔记本" } }).token, t3 = app.core.join({ code: inv.code, name: "王五", device: { name: "新电脑" } }).token;
    const call = (tok, method, p, body) => fetch(url + p, { method, headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, j: await r.json() }));
    const S = snap([el("搜索@3,0", { role: "search", kind: "input" }), el("设置@7,0", { kind: "icon" }), el("稻香@1,2", { kind: "text", name: "稻香歌曲很好听啊啊" })]);
    let r = await call(t1, "POST", "/api/exp/push", { apps: [S] }); assert.ok(r.j.ok && r.j.took === 1, JSON.stringify(r));
    r = await call(t3, "GET", "/api/exp/pull?apps=KuGou"); assert.equal(Object.keys(r.j.apps[0].els).length, 0, "只有一台交了：还不发");
    r = await call(t2, "POST", "/api/exp/push", { apps: [S] }); assert.equal(r.j.took, 1);
    r = await call(t1, "POST", "/api/exp/push", { apps: [S] }); assert.equal(r.j.took, 0, "同一台 30 秒内只收一次");
    r = await call(t3, "GET", "/api/exp/pull?apps=KuGou");
    const els = r.j.apps[0].els;
    assert.ok(els["搜索@3,0"] && els["设置@7,0"] && !els["稻香@1,2"] && r.j.apps[0].devices === 2, "第三台拿到两台合并好的经验（屏幕内容早被洗掉了）：" + JSON.stringify(r.j).slice(0, 300));
    r = await call("wrong-token", "GET", "/api/exp/pull?apps=KuGou"); assert.equal(r.status, 401, "没加入的电脑拿不到");
    const admin = app.core.adminToken();
    r = await call(admin, "POST", "/api/admin/exp/verdict", { app: "KuGou", key: "设置@7,0", ok: false }); assert.ok(r.j.ok);
    r = await call(t3, "GET", "/api/exp/pull?apps=KuGou"); assert.ok(!r.j.apps[0].els["设置@7,0"], "管理员说不对：马上不发了");
    r = await call(admin, "GET", "/api/admin/exp"); assert.ok(r.j.some((x) => x.app === "kugou" && x.devices === 2), JSON.stringify(r.j));
    r = await call(admin, "GET", "/api/admin/exp/app?app=KuGou"); assert.ok(r.j.pool && r.j.devices.length === 2 && r.j.verdicts.length === 1, JSON.stringify(r.j).slice(0, 300));
    const dz = r.j.dropped.find((x) => x.key === "设置@7,0");
    assert.ok(dz && dz.why === "老师说不对" && dz.rel && dz.kind === "icon", "没发出去的也给经验地图看：长什么样、为什么：" + JSON.stringify(r.j.dropped));
    r = await call("wrong-token", "GET", "/api/admin/exp/app?app=KuGou"); assert.equal(r.status, 401, "经验地图的数据要管理员口令");
    const page = await fetch(url + "/admin/exp.html"); const html = await page.text();
    assert.ok(page.status === 200 && /经验地图/.test(html) && /\/api\/admin\/exp/.test(html), "调度中心的控制台里能打开经验地图");
    // 真的在浏览器里打开（有 playwright + Chrome 才查）：看得到合并好的经验和没发出去的，点「对」能发出去
    let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
    const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
    if (chromium && CHROME) {
      const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
      const pg = await (await br.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
      await pg.goto(url + "/admin/exp.html#t=" + encodeURIComponent(admin)); await pg.waitForSelector(".el", { timeout: 8000 });
      const keys = await pg.$$eval(".el", (n) => n.map((x) => x.dataset.key + ":" + x.dataset.t));
      assert.ok(keys.includes("搜索@3,0:ok") && keys.includes("设置@7,0:gone"), "页面上：合并好的（可信）、被说不对的（没发出去）：" + keys.join(" "));
      await pg.click('.el[data-key="设置@7,0"]'); await pg.click("#vy"); await pg.waitForTimeout(400);
      r = await call(t3, "GET", "/api/exp/pull?apps=KuGou"); assert.ok(r.j.apps[0].els["设置@7,0"], "在经验地图上改判「对」：又发出去了");
      assert.deepEqual(errs, [], "页面没有报错");
      await br.close();
      ok("经验地图（调度中心）：在浏览器里看到合并好的和没发出去的（还有为什么），点「对」改判马上生效");
    } else console.log("（没有 playwright / Chrome，跳过浏览器里的检查）");
    app.close();
    ok("调度中心：两台电脑交经验 → 第三台拿到合并好的；只有一台交时不发；同一台 30 秒内只收一次；没加入的电脑拿不到；管理员在经验地图上说不对，马上不发");
  }
  // ---------- 捞小智电脑版接上调度中心 ----------
  {
    const show = fs.readFileSync(path.join(__dirname, "..", "app", "show.js"), "utf8");
    assert.ok(show.includes('expShare = o.server && o.token ?') && show.includes('"/api/exp/push"') && show.includes("expShare,"), "show.js 把经验共享接给 pc");
    ok("捞小智电脑版：加入了调度中心就自动共享（只交结构），没加入就只留在本机");
  }
  // ---------- 经验地图接进两个版本：窗口、桥、设置页的按钮、在真窗口上对照 ----------
  {
    const R = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    const show = R("app/show.js");
    assert.ok(/expMap: async \(op, a\) => \{ if \(!\["list", "summary", "audit", "skills", "verdict", "share", "ghost"\]\.includes\(op\)\)/.test(show), "show.js 只放行经验地图要的几种操作");
    for (const f of ["app/service.js", "xz/service.js"]) { const t = R(f); assert.ok(t.includes("showExpMap: async (op, a) => show.expMap(op, a)") && t.includes("showExpMapOpen"), f + " 接了经验地图"); }
    for (const f of ["app/main.js", "xz/main.js"]) { const t = R(f); assert.ok(/require\("(\.\/|\.\.\/app\/)expmap"\)\.create\(/.test(t) && t.includes("openExpMap: (a) => expMap.open(a)"), f + " 建了经验地图窗口"); }
    for (const f of ["app/renderer/index.html", "xz/renderer/index.html"]) { const t = R(f); assert.ok(t.includes('id="stExpMap"') && t.includes('id="stExpShare"'), f + " 设置页有经验地图的按钮和分享开关"); }
    assert.ok(R("app/renderer/xset.js").includes('call("showExpMapOpen")'), "设置页的按钮打开经验地图");
    const pre = R("app/exp-preload.js");
    for (const fn of ["list", "summary", "audit", "verdict", "skills", "share", "ghost"]) assert.ok(new RegExp("\\b" + fn + ": ").test(pre), "桥里有 " + fn);
    assert.ok(!/require\("(fs|child_process|path)"\)/.test(pre) && /contextBridge\.exposeInMainWorld\("lgExp"/.test(pre), "桥只给经验地图用的几样");
    // 窗口模块：别的页面发来的一律不理；「对照」时先把地图收下去，画完回来
    const handlers = {}, calls = [];
    class FakeWin { constructor(o) { this.o = o; this.webContents = { setWindowOpenHandler() {}, on() {} }; this.min = 0; this.back = 0; FakeWin.last = this; }
      loadFile(f, opt) { this.file = f; this.opt = opt; } on() {} isDestroyed() { return false; } isMinimized() { return false; } restore() { this.back++; } show() {} focus() {} minimize() { this.min++; } }
    const M = require("../app/expmap").create({ BrowserWindow: FakeWin, ipcMain: { handle: (ch, fn) => (handlers[ch] = fn) }, call: async (op, a) => { calls.push([op, a]); return op === "ghost" ? { ok: false, note: "前面不是" } : { apps: [] }; } });
    M.open("KuGou");
    const w = FakeWin.last;
    assert.ok(/shared[\\/]exp-map\.html$/.test(w.file) && w.opt.hash === "app=KuGou" && w.o.webPreferences.sandbox && w.o.webPreferences.contextIsolation && /exp-preload\.js$/.test(w.o.webPreferences.preload), "经验地图窗口：沙箱、隔离、只有那座桥");
    await assert.rejects(handlers["exp-map"]({ sender: {} }, "list", {}), /拒绝/, "别的页面发来的不理");
    assert.deepEqual(await handlers["exp-map"]({ sender: w.webContents }, "list", {}), { apps: [] });
    const g = await handlers["exp-map"]({ sender: w.webContents }, "ghost", { app: "KuGou" });
    assert.ok(!g.ok && w.min === 1 && w.back === 1 && calls.some(([op, a]) => op === "ghost" && a.ms === 12000), "对照：先收下去、画不成马上回来");
    // 意图层会画「经验对照」
    const it = R("app/renderer/intent.html");
    assert.ok(it.includes('ev.op === "ghost"') && it.includes('ev.op === "ghost-end"') && /function ghost\(ev\)/.test(it) && !/innerHTML\s*=\s*[^;]*it\.label/.test(it), "意图层画经验对照（名字用 textContent，不拼 HTML）");
    let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
    const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
    if (chromium && CHROME) {
      const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox"] });
      const pg = await (await br.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
      const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
      await pg.goto("file://" + path.join(__dirname, "..", "app", "renderer", "intent.html"));
      await pg.evaluate(() => window.lgIntent({ op: "ghost", title: "经验对照 · KuGou", ms: 3000, items: [{ x: 0.3, y: 0.02, w: 0.28, h: 0.05, label: "搜索", p: 0.92, shared: true }, { x: 0.47, y: 0.9, w: 0.04, h: 0.06, label: "播放", p: 0.6 }, { x: 0.02, y: 0.3, w: 0.1, h: 0.04, label: "<b>下载</b>", p: 0.2 }] }));
      const cls = await pg.$$eval(".ghost", (n) => n.map((x) => x.className + "|" + x.textContent));
      assert.ok(cls.length === 3 && /ghost mid/.test(cls[1]) && /ghost bad/.test(cls[2]) && cls[2].includes("<b>下载</b>") && cls[0].includes("⇄"), "画出三个框，颜色按可信度，名字原样显示不当 HTML：" + cls.join(" ; "));
      await pg.evaluate(() => window.lgIntent({ op: "ghost-end" })); assert.equal((await pg.$$(".ghost, .ghost-h")).length, 0, "收起");
      // 本机那一版：用一份真的经验本喂给页面
      const EXP = require("../app/ppt/exp");
      const X = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "expm-")) }), win = { x: 0, y: 0, w: 1000, h: 640 };
      const E2 = (label, kind, x, y, w2 = 80, h = 24) => ({ label, kind, box: { x, y, w: w2, h } });
      const els = [E2("搜索", "input", 300, 14, 280, 32), E2("我的音乐", "text", 20, 120), E2("播放", "icon", 470, 586, 40, 40), E2("稻香", "text", 220, 200, 160, 24)];
      for (let i = 0; i < 3; i++) { X.observe({ app: "KuGou", win, els }); X.outcome({ app: "KuGou", win, el: els[0], changed: true }); X.outcome({ app: "KuGou", win, el: els[2], changed: true }); }
      for (let i = 0; i < 3; i++) X.llmSaid({ app: "KuGou", win, el: E2("", "icon", 880, 592, 26, 26) });
      // 点了会怎样：两首灰的歌都弹「歌曲暂无音源」、都被关掉；老师示范过一次
      const gs = [E2("晴天", "text", 220, 240, 40, 16), E2("夜曲", "text", 220, 280, 40, 16)].map((e) => ({ ...e, tone: "gray" }));
      const xx = { label: "×", kind: "text", box: { x: 700, y: 300, w: 14, h: 16 }, closeGuess: true };
      for (const g of gs) { X.outcome({ app: "KuGou", win, el: g, act: "double", changed: true, res: "overlay", say: "歌曲暂无音源" }); X.outcome({ app: "KuGou", win, el: xx, changed: true, res: "closed" }); }
      X.demo({ app: "KuGou", win, steps: [{ el: xx, act: "click", res: "closed" }, { el: E2("稻香", "text", 220, 200, 160, 24), act: "double" }], intent: "双击「晴天」" });
      const data = { list: { apps: X.list(), share: false, canShare: false }, sm: { ...X.summary("KuGou"), skills: [] }, au: X.audit("KuGou") };
      await pg.addInitScript((d) => { const later = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 5)); window.lgExp = { label: "这台电脑的经验库", local: true, list: () => later(d.list), summary: () => later(d.sm), audit: () => later(d.au), verdict: (a, k, okk) => { window.__v = [a, k, okk]; return later({ ok: true }); }, share: (on) => later({ share: on, canShare: false }), ghost: () => later({ ok: true, app: "KuGou", shown: 3, ms: 12000 }) }; }, data);
      await pg.goto("file://" + path.join(__dirname, "..", "shared", "exp-map.html")); await pg.waitForSelector(".el", { timeout: 8000 });
      assert.ok((await pg.$$(".el")).length === data.sm.els.length && (await pg.textContent("#audit")).includes("大模型说的"), "本机的经验地图：线框里每个学到的东西都在，自查里有「大模型说的」");
      assert.ok(await pg.isDisabled("#share") && await pg.isVisible("#ghost"), "没接调度中心时分享开关是灰的；能在真窗口上对照");
      const preds = await pg.textContent("#preds"), routes = await pg.textContent("#routes");
      assert.ok(/点灰色的列表里的字（第 \d 列）/.test(preds) && /弹框挡住「歌曲暂无音源」/.test(preds) && /白跑 2 次/.test(preds), "「点了会怎样」：一类东西点了会弹什么、白跑几次：" + preds);
      assert.ok(/点「×」 → 双击「稻香」/.test(routes) && /老师 1 次/.test(routes), "「老师示范过」：一下一下列出来：" + routes);
      assert.ok((await pg.textContent("#audit")).includes("举一反三"), "举一反三学来的也放进「需要你看一眼」");
      await pg.click('.el[data-key^="搜索"]'); await pg.click("#vn"); await pg.waitForTimeout(100);
      assert.deepEqual(await pg.evaluate(() => window.__v), ["KuGou", data.sm.els.find((e) => e.name === "搜索").key, false], "点「不对」交给经验库");
      assert.deepEqual(errs, [], "页面没有报错：" + errs.join("；"));
      await br.close();
      ok("在浏览器里：意图层画出经验对照（颜色按可信度、名字不当 HTML）；本机的经验地图画出学到的、自查、点对错");
    } else console.log("（没有 playwright / Chrome，跳过浏览器里的检查）");
    ok("经验地图接进两个版本：设置页「学到的经验」一个按钮打开（单独的沙箱窗口，只有一座桥）；在真窗口上对照时地图先收下去；调度中心的控制台里也是这一页");
  }
  console.log("经验共享：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
