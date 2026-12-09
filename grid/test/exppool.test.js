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
// 形状码（sight-shape.js 的 pack 的样子：四段定长 base64 + 三个小数字）
const CODE = (b = 7) => ({ g: Buffer.alloc(256, b).toString("base64"), s: Buffer.alloc(256, b + 1).toString("base64"), o: Buffer.alloc(36, b).toString("base64"), e: Buffer.alloc(128, 1).toString("base64"), k: 1, h: 1, ar: 1 });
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
  // ---------- 结构（哪块能滚、能打字）和声音（听到以后会怎样）：洗、合并 ----------
  {
    const raw = (st, snd) => ({ app: "Weixin", cat: "chat", els: {}, scr: {}, edges: {}, quirks: { dbl: {} }, cls: {}, st, snd });
    const fpW = [88, 88, 88, 88, 88, 88, 93, 93, 93, 93, 93, 93, 93, 93, 93, 93, 93, 93], fpQ = [84, 84, 84, 84, 0, 0, 84, 84, 84, 84, 0, 0, 84, 84, 84, 84];
    const A = P.clean(raw({ "scroll@1,4": { role: "scroll", rel: { x: 0.047, y: 0.075, w: 0.245, h: 0.925 }, how: { wheel: 50, seen: 1, hack: 9 }, ok: 3, step: 80, more: "down", name: "张三的聊天" },
      "type@5,6": { role: "type", rel: { x: 0.3, y: 0.79, w: 0.7, h: 0.15 }, how: { caret: 2 }, ok: 1 }, "type@5,6<x>": { role: "type", rel: { x: 0.3, y: 0.79, w: 0.7, h: 0.15 }, how: { caret: 1 } },
      "scroll@2,2": { role: "type", rel: { x: 0.3, y: 0.3, w: 0.2, h: 0.2 }, how: { wheel: 1 } }, "type@1,1": { role: "type", rel: { x: 0.1, y: 0.1, w: 0.001, h: 0.2 }, how: { caret: 1 } } },
      { snd2: { fp: fpW, kind: "chime", out: { badge: 40, hack: 3 }, say: "张三：在吗" }, bad: { fp: [88, "x", 93], out: { badge: 1 } }, q: { fp: fpQ, kind: "chime", out: { none: 2 } } }));
    assert.deepEqual(Object.keys(A.st).sort(), ["scroll@1,4", "type@5,6"], "结构的键只认「scroll / type @列,行」，角色要和键对得上，太小的不要：" + JSON.stringify(Object.keys(A.st)));
    assert.ok(A.st["scroll@1,4"].how.wheel === 50 && !A.st["scroll@1,4"].how.hack && !A.st["scroll@1,4"].name && A.st["scroll@1,4"].step === 80, "凭什么知道的只认那几种，不带名字");
    assert.ok(Object.keys(A.snd).length === 2 && !JSON.stringify(A.snd).includes("张三") && !A.snd.snd2.out.hack, "声音：只有指纹和次数，不带字：" + JSON.stringify(A.snd));
    const B = P.clean(raw({ "scroll@1,4": { role: "scroll", rel: { x: 0.047, y: 0.075, w: 0.245, h: 0.925 }, how: { teacher: 1 }, step: 80 } }, { s9: { fp: fpW.slice(1), kind: "chime", out: { badge: 2 } } }));
    let m = P.merge([{ device: 1, snap: A }]);
    assert.ok(!Object.keys(m.st).length && !Object.keys(m.snd).length, "一台说了不算");
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }]);
    const sx = m.st["scroll@1,4"], sn = Object.values(m.snd)[0];
    assert.ok(sx && sx.devices === 2 && sx.how.wheel === P.CAP && sx.how.teacher === 1 && sx.step === 80 && sx.key === "st:scroll@1,4" && !m.st["type@5,6"], "结构：两台都摸到过才发，一台最多算 10 次：" + JSON.stringify(m.st));
    assert.ok(Object.keys(m.snd).length === 1 && sn.devices === 2 && sn.out.badge === P.CAP + 2, "声音：指纹对得上的算一个（一台的指纹少了一帧也对得上）：" + JSON.stringify(m.snd));
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }], [{ key: "st:scroll@1,4", ok: false }, { key: sn.key, ok: false }]);
    assert.ok(!m.st["scroll@1,4"] && !Object.keys(m.snd).length, "管理员说不对：不发");
    assert.ok(P.fpSim(fpW, fpW) === 1 && P.fpSim(fpW, fpQ) === 0, "指纹比对");
    ok("结构和声音：调度中心只收位置、能滚还是能打字、凭什么知道的次数（不带名字）；声音只收指纹和「听到以后怎样」的次数（不带字）；两台都有才发、一台最多算 10 次、说不对的不发");
  }
  // ---------- 潜在语言：图标（形状码 + 意思的对错次数）和规矩（验证了几次）：洗、合并 ----------
  {
    const K1 = "003c7e7e7e7e3c0022", K2 = "00ff5a7e7e5aff0030";
    const raw = (ico, lang) => ({ app: "Weixin", cat: "chat", els: {}, scr: {}, edges: {}, quirks: { dbl: {} }, ico, lang });
    const A = P.clean(raw({
      [K1]: { code: { ...CODE(), evil: "<script>" }, path: "M0 0L1 0L1 1Z", tip: "设置和隐私", ev: { settings: { ok: 3, fail: 0, tip: 9 }, "名:张三的头像": { ok: 2 } } },
      [K2]: { code: { ...CODE(), g: "AAAA" }, path: "", ev: { menu: { ok: 1 } } },
      "张三@1,1": { code: CODE(), ev: { user: { ok: 1 } } },
      "003c7e7e7e7e3c0011": { code: CODE(), path: "<script>alert(1)</script>", ev: { emoji: { ok: 50, fail: -3 } } },
    }, { "icon:settings": { ok: 5, fail: 1 }, "cue:tooltip": { ok: 9999 }, "evil": { ok: 1 }, "ad:ad-label": { ok: 0, fail: 0 } }));
    assert.deepEqual(Object.keys(A.ico).sort(), ["003c7e7e7e7e3c0011", K1], "图标：短编号要对得上、形状码长度要对得上：" + JSON.stringify(Object.keys(A.ico)));
    const a1 = A.ico[K1];
    assert.ok(!("evil" in a1.code) && !("tip" in a1) && !JSON.stringify(A.ico).includes("张三") && !JSON.stringify(A.ico).includes("设置和隐私") && a1.path === "M0 0L1 0L1 1Z" && a1.ev.settings.ok === 3 && !("tip" in a1.ev.settings), "只留形状码、轮廓、意思编号的对错次数：提示里的字、软件起的名字一个不留：" + JSON.stringify(a1).slice(0, 200));
    assert.ok(A.ico["003c7e7e7e7e3c0011"].path === "" && A.ico["003c7e7e7e7e3c0011"].ev.emoji.ok === P.CAP && A.ico["003c7e7e7e7e3c0011"].ev.emoji.fail === 0, "轮廓里夹带别的：清空；次数夹紧");
    assert.deepEqual(Object.keys(A.lang).sort(), ["cue:tooltip", "icon:settings"], "规矩：编号要对得上，没用过的不交"); assert.equal(A.lang["cue:tooltip"].ok, 999);
    const B = P.clean(raw({ [K1]: { code: CODE(9), path: "M0 0L1 1Z", ev: { settings: { ok: 1 }, gear: { ok: 0, fail: 2 } } }, [K2]: { code: CODE(), ev: { menu: { ok: 2 } } } }, { "icon:settings": { ok: 2 }, "cue:tooltip": { ok: 1, fail: 1 } }));
    let m = P.merge([{ device: 1, snap: A }]);
    assert.ok(!Object.keys(m.ico).length && m.lang["icon:settings"].ok === 5, "图标：一台说了不算；规矩的次数照样加");
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }]);
    const mi = m.ico[K1];
    assert.ok(mi && mi.devices === 2 && mi.ev.settings.ok === 4 && !mi.ev.gear && !m.ico[K2] && mi.code.g === A.ico[K1].code.g && mi.path === "M0 0L1 0L1 1Z", "两台都验证过「设置」才发；只有一台说的意思不发；形状码用验证得多的那台的：" + JSON.stringify(m.ico).slice(0, 240));
    assert.ok(m.lang["icon:settings"].ok === 7 && m.lang["cue:tooltip"].ok === P.LCAP + 1 && m.lang["cue:tooltip"].devices === 2, "规矩：各台加起来，一台最多算 " + P.LCAP + " 次：" + JSON.stringify(m.lang));
    m = P.merge([{ device: 1, snap: A }, { device: 2, snap: B }], [{ key: K1, ok: false }, { key: K2, ok: true }]);
    assert.ok(!m.ico[K1] && m.ico[K2] && m.ico[K2].ev.menu.ok === 2 && m.ico[K2].verdict === true, "管理员说不对的不发；说对的一台也发：" + JSON.stringify(Object.keys(m.ico)));
    // 捞小智那边真的交得出、收得进：本机 exp.js 的 share → 洗 → 合并 → 别的电脑 adopt
    const EXP = require("../app/ppt/exp"), SH = require("../app/ppt/sight-shape"), LANG = require("../app/ppt/ui-lang");
    const r0 = SH.rasterOps(LANG.ICON.settings.draw, 2.3), code = SH.codeOf(r0.mask, r0.w, r0.h);
    const mk = (who) => { const X = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "expi-")) }); X.iconNote({ app: "Weixin", code, means: "settings", how: "tip", tip: who + "的设置" }); X.iconNote({ app: "Weixin", code, means: "settings", ok: true }); X.langNote({ app: "Weixin", rule: "icon:settings", ok: true }); return P.clean(X.share("Weixin")); };
    const s1 = mk("张三"), s2 = mk("李四");
    assert.ok(s1 && Object.keys(s1.ico).length === 1 && !JSON.stringify(s1).includes("张三"), "真的形状码洗得过、不带提示里的字");
    m = P.merge([{ device: 1, snap: s1 }, { device: 2, snap: s2 }]);
    const Z = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "expz-")) }); Z.adopt(m);
    const got = Z.iconOf({ app: "Weixin", code });
    assert.ok(got && got.means === "settings" && Z.langOf("Weixin")["icon:settings"].sh === 2, "第三台收进来：这个形状是「设置」（打折的参考）、规矩的次数：" + JSON.stringify({ got, lang: Z.langOf("Weixin") }));
    ok("潜在语言：调度中心只收形状码、轮廓和意思编号的对错次数（不带提示里的字、软件起的名字）；两台都验证过才发、一台最多算 10 次、说不对的不发；规矩的次数各台加起来；本机交得出、别的电脑收得进");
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
    const S = { ...snap([el("搜索@3,0", { role: "search", kind: "input" }), el("设置@7,0", { kind: "icon" }), el("稻香@1,2", { kind: "text", name: "稻香歌曲很好听啊啊" })]),
      ico: { "003c7e7e7e7e3c0022": { code: CODE(), path: "M0 0L1 1Z", tip: "设置（张三的电脑）", ev: { settings: { ok: 2 } } } }, lang: { "icon:settings": { ok: 2, fail: 0 } } };
    let r = await call(t1, "POST", "/api/exp/push", { apps: [S] }); assert.ok(r.j.ok && r.j.took === 1, JSON.stringify(r));
    r = await call(t3, "GET", "/api/exp/pull?apps=KuGou"); assert.equal(Object.keys(r.j.apps[0].els).length, 0, "只有一台交了：还不发");
    r = await call(t2, "POST", "/api/exp/push", { apps: [S] }); assert.equal(r.j.took, 1);
    r = await call(t1, "POST", "/api/exp/push", { apps: [S] }); assert.equal(r.j.took, 0, "同一台 30 秒内只收一次");
    r = await call(t3, "GET", "/api/exp/pull?apps=KuGou");
    const els = r.j.apps[0].els;
    assert.ok(els["搜索@3,0"] && els["设置@7,0"] && !els["稻香@1,2"] && r.j.apps[0].devices === 2, "第三台拿到两台合并好的经验（屏幕内容早被洗掉了）：" + JSON.stringify(r.j).slice(0, 300));
    const pi = r.j.apps[0].ico && r.j.apps[0].ico["003c7e7e7e7e3c0022"];
    assert.ok(pi && pi.ev.settings.ok === 4 && pi.devices === 2 && r.j.apps[0].lang["icon:settings"].ok === 4 && !JSON.stringify(r.j).includes("张三"), "图标和规矩也合并发下来，提示里的字没有：" + JSON.stringify(r.j.apps[0].ico));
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
  // ---------- 捞小智接上调度中心 ----------
  {
    const show = fs.readFileSync(path.join(__dirname, "..", "app", "show.js"), "utf8");
    assert.ok(show.includes('expShare = o.server && o.token ?') && show.includes('"/api/exp/push"') && show.includes("expShare,"), "show.js 把经验共享接给 pc");
    ok("捞小智：加入了调度中心就自动共享（只交结构），没加入就只留在本机");
  }
  // ---------- 经验地图接进捞小智：窗口、桥、设置页的按钮、在真窗口上对照 ----------
  {
    const R = (f) => fs.readFileSync(path.join(__dirname, "..", f), "utf8");
    const show = R("app/show.js");
    assert.ok(/expMap: async \(op, a\) => \{ if \(!\["list", "summary", "audit", "skills", "verdict", "share", "ghost", "lang", "icons", "redraw"\]\.includes\(op\)\)/.test(show), "show.js 只放行经验地图要的几种操作");
    for (const f of ["app/service.js"]) { const t = R(f); assert.ok(t.includes("showExpMap: async (op, a) => show.expMap(op, a)") && t.includes("showExpMapOpen"), f + " 接了经验地图"); }
    for (const f of ["app/main.js"]) { const t = R(f); assert.ok(/require\("(\.\/|\.\.\/app\/)expmap"\)\.create\(/.test(t) && t.includes("openExpMap: (a) => expMap.open(a)"), f + " 建了经验地图窗口"); }
    for (const f of ["app/renderer/index.html"]) { const t = R(f); assert.ok(t.includes('id="stExpMap"') && t.includes('id="stExpShare"'), f + " 设置页有经验地图的按钮和分享开关"); }
    assert.ok(R("app/renderer/xset.js").includes('call("showExpMapOpen")'), "设置页的按钮打开经验地图");
    // 练兵采集（设置 → 安全）：只放行 get / set / purge；缓存在捞小智自己的数据文件夹（不放「文档」）；销毁前先问一句
    assert.ok(/drill: async \(op, a\) => \{ if \(!\["get", "set", "purge"\]\.includes\(op\)\)/.test(show) && /drillDir: \(\) => path\.join\(o\.dir\(\), "练兵缓存"\)/.test(show), "show.js 接了练兵采集，缓存在数据文件夹里");
    { const t = R("app/service.js"); assert.ok(t.includes("showDrill: async (op, a) => show.drill(op, a)") && t.includes("showDrillOpen"), "service.js 接了练兵采集"); }
    { const t = R("app/renderer/index.html"); assert.ok(["stDrillCard", "stDrillOn", "stDrillPurge", "stDrillOpen"].every((id) => t.includes(`id="${id}"`)) && /平时截图一张都不存/.test(t), "设置页有练兵采集的开关、销毁、打开文件夹"); }
    { const t = R("app/renderer/xset.js"); assert.ok(t.includes('call("showDrill", "set"') && t.includes('call("showDrill", "purge")') && /confirm\(`把练兵缓存里的/.test(t), "开关、销毁（先问一句）接上了"); }
    const pre = R("app/exp-preload.js");
    for (const fn of ["list", "summary", "audit", "verdict", "skills", "share", "ghost", "lang", "icons", "redraw"]) assert.ok(new RegExp("\\b" + fn + ": ").test(pre), "桥里有 " + fn);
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
    // 它眼里的这一屏：也先收下去（不然截到的是地图自己），看完马上回来
    await handlers["exp-map"]({ sender: w.webContents }, "redraw", { app: "KuGou" });
    assert.ok(w.min === 2 && w.back === 2 && calls.some(([op, a]) => op === "redraw" && a.app === "KuGou"), "它眼里的这一屏：先收下去、看完回来");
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
      // 它眼里的这一屏：SVG 净化以后才放（脚本、外来对象、链接、事件属性都去掉）
      await pg.evaluate(() => { window.__x = 0; window.lgIntent({ op: "redraw", x: 0.1, y: 0.1, w: 0.6, h: 0.6, ms: 3000, title: "它眼里的「KuGou」：画得像 97%",
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60" onload="window.__x=1"><script>window.__x=2</script><rect width="100" height="60" fill="#eee" onclick="window.__x=3"/><a href="javascript:window.__x=4"><text x="5" y="20">播放</text></a><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><image href="data:image/png;base64,AAAA"/><path d="M0 0L1 1Z" fill="url(http://evil/x)"/></svg>' }); });
      const rd = await pg.evaluate(() => ({ x: window.__x, n: document.querySelectorAll(".redraw svg").length, bad: document.querySelectorAll(".redraw script, .redraw foreignObject, .redraw image, .redraw a").length, on: [...document.querySelectorAll(".redraw svg, .redraw svg *")].filter((e) => [...e.attributes].some((a) => /^on|href$/i.test(a.name) || /url\(http/.test(a.value))).length, h: document.querySelector(".ghost-h").textContent }));
      assert.ok(rd.x === 0 && rd.n === 1 && rd.bad === 0 && rd.on === 0 && /画得像 97%/.test(rd.h), "意图层画出它眼里的这一屏，SVG 先净化：" + JSON.stringify(rd));
      await pg.evaluate(() => window.lgIntent({ op: "ghost-end" })); assert.equal((await pg.$$(".redraw")).length, 0, "收起");
      // 本机那一版：用一份真的经验本喂给页面
      const EXP = require("../app/ppt/exp");
      const X = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "expm-")) }), win = { x: 0, y: 0, w: 1000, h: 640 };
      const E2 = (label, kind, x, y, w2 = 80, h = 24) => ({ label, kind, box: { x, y, w: w2, h } });
      const els = [E2("搜索", "input", 300, 14, 280, 32), E2("我的音乐", "text", 20, 120), E2("播放", "icon", 470, 586, 40, 40), E2("稻香", "text", 220, 200, 160, 24)];
      for (let i = 0; i < 3; i++) { X.observe({ app: "KuGou", win, els }); X.outcome({ app: "KuGou", win, el: els[0], changed: true }); X.outcome({ app: "KuGou", win, el: els[2], changed: true }); }
      for (let i = 0; i < 3; i++) X.llmSaid({ app: "KuGou", win, el: E2("", "icon", 880, 592, 26, 26) });
      // 点了会怎样：两首灰的歌都弹「歌曲暂无音源」、都被关掉；老师示范过一次
      const gs = [E2("晴天", "text", 220, 240, 40, 16), E2("夜曲", "text", 220, 280, 40, 16)].map((e) => ({ ...e, tone: "gray", toneNote: true }));   // 和看屏幕时一样：比同一列别的灰
      const xx = { label: "×", kind: "text", box: { x: 700, y: 300, w: 14, h: 16 }, closeGuess: true };
      for (const g of gs) { X.outcome({ app: "KuGou", win, el: g, act: "double", changed: true, res: "overlay", say: "歌曲暂无音源" }); X.outcome({ app: "KuGou", win, el: xx, changed: true, res: "closed" }); }
      X.demo({ app: "KuGou", win, steps: [{ el: xx, act: "click", res: "closed" }, { el: E2("稻香", "text", 220, 200, 160, 24), act: "double" }], intent: "双击「晴天」" });
      // 结构：列表滚过（一格 80 像素）、搜索框点进去光标闪过；声音：叮咚以后出红点
      X.structNote({ app: "KuGou", win, rect: { x: 300, y: 210, w: 300, h: 680 }, role: "scroll", how: "wheel", ok: 1, step: 80, more: "down" });
      X.structNote({ app: "KuGou", win, rect: { x: 720, y: 160, w: 300, h: 34 }, role: "type", how: "caret", ok: 1 });
      X.structNote({ app: "KuGou", win, rect: { x: 1100, y: 300, w: 200, h: 200 }, role: "scroll", how: "seen" });
      for (let i = 0; i < 3; i++) X.soundNote({ app: "KuGou", fp: [88, 88, 88, 88, 88, 88, 93, 93, 93, 93, 93, 93, 93, 93], out: "badge", kind: "chime" });
      // 图标：鼠标移上去提示「播放」、点了也对；规矩：「播放」的原型、「悬停冒提示」各验证对一次
      const SH = require("../app/ppt/sight-shape"), LANG = require("../app/ppt/ui-lang");
      const rp = SH.rasterOps(LANG.ICON.play.draw, 2.3), pcode = SH.codeOf(rp.mask, rp.w, rp.h);
      X.iconNote({ app: "KuGou", code: pcode, path: SH.svgPath(SH.outline(rp.mask, rp.w, rp.h), rp.w, rp.h), means: "play", how: "tip", tip: "播放" }); X.iconNote({ app: "KuGou", code: pcode, means: "play", ok: true });
      X.langNote({ app: "KuGou", rule: "icon:play", ok: true }); X.langNote({ app: "KuGou", rule: "cue:tooltip", ok: true });
      const lst = X.langOf("KuGou"), lang = { rules: Object.entries(LANG.rules()).map(([k, v]) => ({ key: k, cn: v.cn, kind: v.kind, ok: (lst[k] || {}).ok || 0, fail: (lst[k] || {}).fail || 0, sh: 0, ...(k.startsWith("icon:") ? { svg: LANG.toSvg(LANG.ICON[k.slice(5)].draw, { sw: 2 }) } : {}) })), handbook: LANG.handbook() };
      // 它眼里的这一屏（SVG 里故意夹带脚本，页面要净化掉）
      const rdraw = { ok: true, app: "KuGou", score: 0.95, counts: { icons: 3, texts: 5 }, icons: [{ means: "播放", src: "tip" }], misses: [{ x: 10, y: 10, w: 40, h: 30, cells: 8, kind: "picture" }],
        shot: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==",
        svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60" width="100" height="60" onload="window.__x=1"><script>window.__x=2</script><rect width="100" height="60" fill="#eee"/><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><text x="5" y="20">播放</text></svg>' };
      const data = { list: { apps: X.list(), share: false, canShare: false }, sm: { ...X.summary("KuGou"), skills: [] }, au: X.audit("KuGou"), lang, rd: rdraw };
      await pg.addInitScript((d) => { const later = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v))), 5)); window.lgExp = { label: "这台电脑的经验库", local: true, list: () => later(d.list), summary: () => later(d.sm), audit: () => later(d.au), verdict: (a, k, okk) => { window.__v = [a, k, okk]; return later({ ok: true }); }, share: (on) => later({ share: on, canShare: false }), ghost: () => later({ ok: true, app: "KuGou", shown: 3, ms: 12000 }), lang: () => later(d.lang), icons: () => later(d.sm.ico), redraw: () => later(d.rd) }; }, data);
      await pg.goto("file://" + path.join(__dirname, "..", "shared", "exp-map.html")); await pg.waitForSelector(".el", { timeout: 8000 });
      assert.ok((await pg.$$(".el")).length === data.sm.els.length && (await pg.textContent("#audit")).includes("大模型说的"), "本机的经验地图：线框里每个学到的东西都在，自查里有「大模型说的」");
      assert.ok(await pg.isDisabled("#share") && await pg.isVisible("#ghost"), "没接调度中心时分享开关是灰的；能在真窗口上对照");
      const preds = await pg.textContent("#preds"), routes = await pg.textContent("#routes");
      assert.ok(/点比旁边灰的列表里的字（第 \d 列）/.test(preds) && /弹框挡住「歌曲暂无音源」/.test(preds) && /白跑 2 次/.test(preds), "「点了会怎样」：一类东西点了会弹什么、白跑几次：" + preds);
      assert.ok(/点「×」 → 双击「稻香」/.test(routes) && /老师 1 次/.test(routes), "「老师示范过」：一下一下列出来：" + routes);
      assert.ok((await pg.textContent("#audit")).includes("举一反三"), "举一反三学来的也放进「需要你看一眼」");
      // 结构：线框上画出来（摸过的实线、看样子的虚线），左边一条一条写凭什么知道的；点一块，右边写证据；说「不对」交给经验库
      const sts = await pg.$$eval(".st", (n) => n.map((x) => x.dataset.role + ":" + x.dataset.sure));
      assert.ok(sts.length === 3 && sts.includes("scroll:1") && sts.includes("type:1") && sts.includes("scroll:0"), "线框上的结构：" + sts.join(" "));
      const stt = await pg.textContent("#structs");
      assert.ok(/↕ 能滚：\S+一栏滚过 1 次/.test(stt) && /滚过 1 次.*一格约 80 像素/.test(stt) && /⌶ 能打字/.test(stt) && /点进去光标闪过/.test(stt) && /还拿不准/.test(stt), "「结构」：" + stt);
      await pg.click('.st[data-role="type"]'); await pg.waitForTimeout(80);
      assert.ok(/点进去 1 次都看到光标一闪一闪/.test(await pg.textContent("#detail")), "点一块：右边写凭什么知道的");
      await pg.click("#vn"); await pg.waitForTimeout(100);
      const vst = await pg.evaluate(() => window.__v);
      assert.ok(vst[0] === "KuGou" && /^type@/.test(vst[1]) && vst[2] === false, "说「不对」交给经验库：" + JSON.stringify(vst));
      const snt = await pg.textContent("#sounds");
      assert.ok(/E6 → A6/.test(snt) && /听到过 3 次，100% 以后来了新消息（出了红点）/.test(snt) && (await pg.$$('#sounds svg.fp rect[height="6"]')).length === 14, "「声音」：指纹画成卷帘、听到以后会怎样：" + snt);
      await pg.click('.el[data-key^="搜索"]'); await pg.click("#vn"); await pg.waitForTimeout(100);
      assert.deepEqual(await pg.evaluate(() => window.__v), ["KuGou", data.sm.els.find((e) => e.name === "搜索").key, false], "点「不对」交给经验库");
      // 图标、潜在语言、它眼里的这一屏
      const ict = await pg.textContent("#icons");
      assert.ok(/播放/.test(ict) && /提示写着/.test(ict) && /点了对/.test(ict) && (await pg.$$("#icons .ico svg path")).length === 1, "「图标」：自己描下来的轮廓、以为是什么、凭什么：" + ict);
      const lgt = await pg.textContent("#lang");
      assert.ok(/播放/.test(lgt) && /1 对 \/ 0 错/.test(lgt) && /看全部 \d+ 条规矩/.test(lgt) && (await pg.$$("#lang .lr svg")).length >= 1, "「潜在语言」：规矩用了几次、对了几次：" + lgt);
      await pg.click("#icons .card button[data-ok='0']"); await pg.waitForTimeout(120);
      assert.deepEqual(await pg.evaluate(() => window.__v), ["KuGou", data.sm.ico[0].key, false], "图标说「不对」交给经验库（按形状码的编号）");
      assert.ok(await pg.isVisible("#eyeBtn"), "本机能看「它眼里的这一屏」");
      await pg.click("#eyeBtn"); await pg.waitForSelector("#eyeView svg", { timeout: 4000 });
      const ey = await pg.evaluate(() => ({ img: !!document.querySelector("#eyeView img[src^='data:image/png']"), bad: document.querySelectorAll("#eyeView script, #eyeView foreignObject").length, on: [...document.querySelectorAll("#eyeView svg, #eyeView svg *")].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name))).length, x: window.__x || 0, t: document.querySelector("#eyeScore").textContent }));
      assert.ok(ey.img && !ey.bad && !ey.on && !ey.x && /95%/.test(ey.t) && /像是一张图片/.test(ey.t), "「它眼里的这一屏」：截图和它画的并排，SVG 净化过，分数和没看懂的地方：" + JSON.stringify(ey));
      await pg.click("#eye .seg button[data-m='diff']"); assert.ok(await pg.$("#eyeView .stack.diff img") && await pg.$("#eyeView .stack.diff svg"), "差异：叠在一起比");
      assert.deepEqual(errs, [], "页面没有报错：" + errs.join("；"));
      await br.close();
      ok("在浏览器里：意图层画出经验对照（颜色按可信度、名字不当 HTML）；本机的经验地图画出学到的、自查、点对错");
    } else console.log("（没有 playwright / Chrome，跳过浏览器里的检查）");
    ok("经验地图接进捞小智：设置页「学到的经验」一个按钮打开（单独的沙箱窗口，只有一座桥）；在真窗口上对照时地图先收下去；调度中心的控制台里也是这一页");
  }
  console.log("经验共享：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
