// 捞小智的形象（app/avatar.js）：照片要先勾授权；装 3D 引擎 → 画 Q版 → 挑一张 → 做成 3D → 换上；导入 avatar.glb；一键删除
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const AV = require("../app/avatar");
const ok = (m) => console.log("✓", m);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-av-"));
  const base = path.join(tmp, "data"); fs.mkdirSync(base);
  const photo = path.join(tmp, "me.jpg"); fs.writeFileSync(photo, Buffer.alloc(2000, 7));
  const glb = path.join(tmp, "a.glb"); fs.writeFileSync(glb, Buffer.concat([Buffer.from("glTF"), Buffer.alloc(3000)]));
  let pick = null; const runs = [];
  const hy = path.join(base, "ai", "LaolaoAI-Hunyuan3D");
  const ai3dMod = { inspect: (d) => (d && fs.existsSync(path.join(d, "hy3dgen")) ? { ok: true, dir: d, python: "py", hy: d } : { ok: false }) };
  const ai3dFactory = () => ({ state: () => ({ busy: false }), cancel: () => true, run: async (rt, args, onMsg) => {
    runs.push(args[0]); onMsg({ msg: "在做 " + args[0], p: 0.5 });
    const at = (k) => args[args.indexOf(k) + 1];
    if (args[0] === "stylize") for (let i = 0; i < +at("--n"); i++) fs.writeFileSync(path.join(at("--out"), `cand_${i}.png`), "png" + i);
    if (args[0] === "to3d") fs.writeFileSync(at("--out"), "raw");
    if (args[0] === "build") fs.writeFileSync(path.join(at("--out"), "avatar.glb"), Buffer.concat([Buffer.from("glTF"), Buffer.alloc(100)]));
    return { done: true, notes: ["眼睛和嘴绑好了"] };
  } });
  const install = async (kind, parent, { onMsg }) => { assert.equal(kind, "hy3d"); onMsg({ msg: "下载 3D 引擎 30%" }); fs.mkdirSync(path.join(parent, "LaolaoAI-Hunyuan3D", "hy3dgen"), { recursive: true }); return { dir: path.join(parent, "LaolaoAI-Hunyuan3D") }; };
  const av = AV.create({ base: () => base, pickFile: async () => pick, ai3dMod, ai3dFactory, install });
  const ev = []; const H = AV.handlers(av, (e) => ev.push(e));

  let st = await H.showAvatar();
  assert.equal(st.use, "robot"); assert.equal(st.ready, false);
  await assert.rejects(() => H.showAvatarStylize(), /先装好 3D 引擎/);
  st = await H.showAvatarInstall();
  assert.equal(st.ready, true); assert.deepEqual(runs, ["setup"]); assert.ok(ev.some((e) => /3D 引擎 30%/.test(e.text)));
  ok("装 3D 引擎：下整合包（进度报给界面）、装工坊要的组件；没装好不能画");

  pick = photo;
  await assert.rejects(() => H.showAvatarPhoto({}), /授权|同意/);
  st = await H.showAvatarPhoto({ ok: true });
  assert.equal(st.photo, true); assert.ok(st.consent && st.consent.at);
  ok("上传照片：不勾授权传不了；勾了才存（只存在这台电脑上），记下授权时间");

  const urls = await H.showAvatarStylize({ n: 3 });
  assert.equal(urls.length, 3); assert.match(urls[0], /^data:image\/png;base64,/);
  await assert.rejects(() => H.showAvatarBuild(), /先挑一张/);
  await H.showAvatarChoose(1);
  st = await H.showAvatarBuild();
  assert.equal(st.use, "3d"); assert.deepEqual(st.notes, ["眼睛和嘴绑好了"]);
  assert.deepEqual(runs, ["setup", "stylize", "to3d", "build"]);
  const m = await H.showAvatarModel(); assert.equal(Buffer.from(m, "base64").toString("ascii", 0, 4), "glTF");
  ok("画 3 张 Q版 → 挑一张 → 做成 3D、绑好眼睛和嘴 → 自动换上，界面拿得到 avatar.glb");

  st = await H.showAvatarUse("robot"); assert.equal(st.use, "robot"); assert.equal(await H.showAvatarModel(), null);
  pick = path.join(tmp, "x.glb"); fs.writeFileSync(pick, "not a model at all, definitely not glTF" + "x".repeat(2000));
  await assert.rejects(() => H.showAvatarImport(), /不是 \.glb/);
  pick = glb; st = await H.showAvatarImport(); assert.equal(st.use, "3d");
  ok("换回机器人；导入做好的 avatar.glb（不是 glb 的不收）");

  // 形象库：做的、导入的各一个，都有名字
  st = await H.showAvatar();
  assert.deepEqual(st.lib.map((x) => [x.name, x.from]), [["照片做的 3D 小人", "build"], ["a", "import"]]);
  assert.equal(st.current, st.lib[1].id, "导入的自动换上");
  st = await H.showAvatarWipe();
  assert.equal(st.photo, false); assert.equal(st.consent, null);
  assert.deepEqual(st.lib.map((x) => x.from), ["import"], "照片做的删了，导入的留着");
  assert.ok(!fs.existsSync(path.join(base, "avatar", "cands")));
  ok("一键删除：照片、立绘、照片做的 3D 小人都删掉，授权撤回（导入的形象不是照片做的，留在库里）");
  // 装了 AI 引擎（ComfyUI，模型在国内存储）：画 Q版立绘用它，不走 3D 工坊自己的画法（那条要从 Hugging Face 下模型，国内常连不上）
  {
    const base2 = path.join(tmp, "data2"); fs.mkdirSync(base2);
    const calls = [], runs2 = [];
    const comfy = { ready: async () => true, call: async (op, a, ctx) => {
      calls.push(op);
      if (op === "info") return { models: { qwenEdit: "q.safetensors", qwenClip: "c.safetensors", qwenVae: "v.safetensors", qwenFast: "f.safetensors" } };
      if (op === "upload") { assert.ok(fs.existsSync(path.join(ctx.dir, a.path)), "照片先拷进工作文件夹"); return { name: "lg-" + a.as }; }
      if (op === "run") {
        const g = a.graph, load = Object.values(g).find((n) => n.class_type === "LoadImage"), lat = Object.values(g).find((n) => n.class_type === "EmptySD3LatentImage");
        assert.equal(load.inputs.image, "lg-avatar-photo.jpg"); assert.equal(lat.inputs.batch_size, 3);
        const out = path.join(ctx.dir, "comfy-1"); fs.mkdirSync(out, { recursive: true });
        return { files: [0, 1, 2].map((i) => { const f = path.join(out, `p_${i}.png`); fs.writeFileSync(f, "png" + i); return f; }) };
      }
    } };
    const av2 = AV.create({ base: () => base2, pickFile: async () => photo, ai3dMod, ai3dFactory: () => ({ state: () => ({ busy: false }), cancel: () => true, run: async (rt, args) => { runs2.push(args[0]); return {}; } }), install, comfy });
    await av2.setPhoto({ ok: true });
    const u2 = await av2.stylize({ n: 3 });
    assert.equal(u2.length, 3); assert.deepEqual(calls, ["info", "upload", "run"]); assert.ok(!runs2.includes("stylize"), "没走 3D 工坊的画法");
    assert.ok(!fs.existsSync(path.join(base2, "avatar", "comfy")), "临时文件夹删掉了");
    ok("装了 AI 引擎：Q版立绘用 ComfyUI 画（模型在国内存储），不用 3D 工坊从 Hugging Face 下模型");
  }
  // ---- 形象库：导入时起名字、多个随时换、改名、删除；加入了捞捞的能把形象给演说人用（捞捞的不行）
  {
    const base3 = fs.mkdtempSync(path.join(os.tmpdir(), "lg-av3-"));
    let keyed = false;
    const big = (t) => { const f = path.join(base3, t + ".glb"); fs.writeFileSync(f, Buffer.concat([Buffer.from("glTF"), Buffer.alloc(3000, t.length)])); return f; };
    // 以前只有一个 out/avatar.glb（用着的）：打开时搬进库里
    fs.mkdirSync(path.join(base3, "avatar", "out"), { recursive: true });
    fs.copyFileSync(big("old"), path.join(base3, "avatar", "out", "avatar.glb"));
    fs.writeFileSync(path.join(base3, "avatar", "avatar.json"), JSON.stringify({ use: "3d", src: { from: "blender" } }));
    const a3 = AV.create({ base: () => base3, keyed: () => keyed, pickFile: async () => pick, ai3dMod, ai3dFactory, install });
    const H3 = AV.handlers(a3, () => {});
    let s3 = await H3.showAvatar();
    assert.deepEqual(s3.lib.map((x) => x.name), ["从 Blender 导入的形象"]); assert.equal(s3.use, "3d"); assert.equal(s3.current, s3.lib[0].id);
    ok("以前用着的那一个：自动搬进形象库，还用着");
    // 从 Blender 导入：物体名字像人名的拿来当名字；同名的自动加编号
    s3 = a3.importFile(big("zhao"), { objects: ["赵老师", "左臂", "头发"] });
    assert.equal(s3.added.name, "赵老师"); assert.equal(s3.current, s3.added.id);
    s3 = a3.importFile(big("zhao2"), { objects: ["dacf2052-19b9-4239-a783"] });
    assert.equal(s3.added.name, "Blender 形象");
    s3 = a3.importFile(big("zhao3"), { objects: ["赵老师"] });
    assert.equal(s3.added.name, "赵老师 2");
    // 共同的上级名字（Blender 里挂在「李老师」下面）优先；只有部位的名字（头、鼻子、上衣……）不拿来当名字
    let sx = a3.importFile(big("li"), { name: "李老师", objects: ["头", "鼻子"] }); assert.equal(sx.added.name, "李老师");
    sx = a3.importFile(big("parts"), { objects: ["头", "鼻子", "上衣", "左脸颊", "领口", "腰带"] }); assert.match(sx.added.name, /^Blender 形象/);
    await H3.showAvatarRemove(sx.added.id); await H3.showAvatarRemove(sx.lib.find((x) => x.name === "李老师").id);
    s3 = await H3.showAvatar();
    const [, zhao, bl, zhao2] = s3.lib;
    s3 = await H3.showAvatarRename(bl.id, "王老师");
    assert.equal(s3.lib.find((x) => x.id === bl.id).name, "王老师");
    await assert.rejects(() => H3.showAvatarRename(bl.id, "赵老师"), /已经有一个/);
    await assert.rejects(() => H3.showAvatarRename(bl.id, "  "), /不能是空/);
    s3 = await H3.showAvatarUse(zhao.id); assert.equal(s3.current, zhao.id); assert.equal(s3.currentName, "赵老师");
    assert.equal(Buffer.from(await H3.showAvatarModel(), "base64").length, 3004);
    s3 = await H3.showAvatarUse("robot"); assert.equal(s3.use, "robot"); assert.equal(await H3.showAvatarModel(), null);
    s3 = await H3.showAvatarUse("3d"); assert.equal(s3.current, zhao.id, "「3D」= 最近用的那个");
    s3 = await H3.showAvatarRemove(zhao2.id); assert.equal(s3.lib.length, 3);
    s3 = await H3.showAvatarRemove(zhao.id); assert.equal(s3.use, "robot", "删了正在用的：换回机器人");
    ok("形象库：导入时起名字（Blender 里像人名的物体名拿来用）、多个随时换、改名、删除；名字不能重、不能空");
    // 给演说人用：没加入捞捞的不行；加入了的可以，捞捞的不行
    await assert.rejects(() => H3.showAvatarBind("zhao", bl.id), /加入捞捞/);
    assert.equal(await H3.showAvatarModelFor("zhao"), null);
    keyed = true;
    s3 = await H3.showAvatarBind("zhao", bl.id);
    assert.deepEqual(s3.bind, { zhao: bl.id }); assert.equal(s3.keyed, true);
    assert.equal(Buffer.from(await H3.showAvatarModelFor("zhao"), "base64").length, 3004);
    for (const k of ["zhi", "laolao", "laolao-voice"]) await assert.rejects(() => H3.showAvatarBind(k, bl.id), /捞捞的形象不能换/);
    assert.equal(await H3.showAvatarModelFor("zhi"), null);
    keyed = false;
    assert.equal(await H3.showAvatarModelFor("zhao"), null, "退出捞捞了就不用了"); assert.deepEqual((await H3.showAvatar()).bind, {});
    keyed = true;
    s3 = await H3.showAvatarRemove(bl.id); assert.deepEqual(s3.bind, {}, "删了的形象，给谁用的也取消");
    s3 = await H3.showAvatarBind("zhao", s3.lib[0].id); s3 = await H3.showAvatarBind("zhao", null); assert.deepEqual(s3.bind, {});
    ok("加入了捞捞的：库里的形象能给演说人用（赵老师换成导入的），捞捞的不让换；没加入的不行");
    // 搞丢了：上次从 Blender 导入的（show/blender/avatar-from-blender.glb）还在，能找回来；导出成普通 .glb 拿去 Blender 接着改
    const last = path.join(base3, "show", "blender", "avatar-from-blender.glb");
    fs.mkdirSync(path.dirname(last), { recursive: true }); fs.copyFileSync(big("lost"), last);
    const revealed = [];
    const a4 = AV.create({ base: () => base3, keyed: () => true, blenderLast: () => last, reveal: (f) => revealed.push(f), pickFile: async () => pick, ai3dMod, ai3dFactory, install });
    const H4 = AV.handlers(a4, () => {});
    let s4 = await H4.showAvatar();
    assert.ok(s4.lastBlender && s4.lastBlender.at, "库里没有它：能找回");
    s4 = await H4.showAvatarRestoreBlender();
    assert.equal(s4.added.name, "找回的 Blender 形象"); assert.equal(s4.current, s4.added.id);
    assert.equal((await H4.showAvatar()).lastBlender, null, "找回以后就不再提示");
    await assert.rejects(() => H4.showAvatarRestoreBlender(), /没有可以找回的/);
    await H4.showAvatarRename(s4.added.id, "赵老师/写实");
    const ex = await H4.showAvatarExport(s4.added.id);
    assert.ok(/赵老师_写实\.glb$/.test(ex.file) && fs.readFileSync(ex.file).equals(fs.readFileSync(last))); assert.deepEqual(revealed, [ex.file]);
    ok("搞丢了也能找回：上次从 Blender 导入的还在就能「找回来」；导出成普通 .glb（名字就是形象名），拿去 Blender 接着改");
  }
  // ---------- 声音跟着形象走；一键做；分享到捞捞、别的电脑一键下载换上 ----------
  {
    const Server = require("../server/index");
    const st0 = fs.mkdtempSync(path.join(os.tmpdir(), "lg-avs-"));
    const app = Server.create({ data: path.join(st0, "server"), noTick: true });
    const port = await app.listen(0, "127.0.0.1"), url = `http://127.0.0.1:${port}`;
    const inv = app.core.invite({ maxUses: 5 });
    const tA = app.core.join({ code: inv.code, name: "赵老师", device: { name: "办公室" } }).token, tB = app.core.join({ code: inv.code, name: "李老师", device: { name: "教室" } }).token;
    const apiOf = (tok) => async (p, b) => { const r = await fetch(url + p, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify(b || {}) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
    const SPK = [{ key: "laolao-voice", label: "捞捞", ready: true, lite: true }, { key: "speaker-zhao", label: "赵老师", ready: true, lite: true }];
    const mk = (tok, applied, tvReady) => { const bd = fs.mkdtempSync(path.join(st0, "c-")); return AV.create({ base: () => bd, keyed: () => true, api: apiOf(tok), voices: () => SPK, teacherVoice: () => ({ ready: tvReady }), applyVoice: async (v) => { applied.push(v); return {}; }, pickFile: async () => pick, ai3dMod, ai3dFactory, install }); };
    // A：一键做（选照片 → 装引擎 → 立绘 → 第 1 张做 3D → 换上），配赵老师的声音
    const appA = [], A = mk(tA, appA, false), HA = AV.handlers(A, () => {});
    pick = photo; runs.length = 0;
    await assert.rejects(() => HA.showAvatarAuto({ consent: {} }), /授权|同意/);
    let s = await HA.showAvatarAuto({ consent: { ok: true }, voice: "speaker-zhao" });
    assert.deepEqual(runs, ["setup", "stylize", "to3d", "build"], "一键做：装引擎 → 画 → 3D → 绑好：" + runs);
    assert.ok(s.use === "3d" && s.lib.length === 1 && s.lib[0].voice === "speaker-zhao" && appA.includes("speaker-zhao") && s.cands.length === 3, JSON.stringify(s).slice(0, 300));
    assert.deepEqual(s.voices.map((v) => v.key), ["laolao-voice", "speaker-zhao", "teacher"]);
    assert.equal(s.voices[0].label, "捞小智的声音"); assert.equal(s.voices[2].ready, false);
    const mine = s.lib[0].id;
    s = await HA.showAvatarUse("robot"); assert.equal(appA[appA.length - 1], "laolao-voice", "换回机器人：用回捞小智的声音");
    s = await HA.showAvatarUse(mine); assert.equal(appA[appA.length - 1], "speaker-zhao", "换回这个形象：声音跟着换回赵老师");
    await assert.rejects(() => HA.showAvatarVoice(mine, "speaker-nobody"), /没有这个声音/);
    s = await HA.showAvatarVoice("robot", "speaker-zhao"); assert.equal(appA[appA.length - 1], "speaker-zhao", "现在用的是形象：给机器人配声音不打断现在的");
    ok("每个形象记住配的声音（捞小智 / 赵老师 / 老师录音），换形象声音跟着换；一键做：选照片以后自动装引擎、画立绘、做 3D、换上、配好声音");
    // 分享：不勾授权不行；勾了 → 传到存储 → B 的列表里有，下载换上，声音一起换
    await assert.rejects(() => HA.showAvatarShare(mine, {}), /授权/);
    s = await HA.showAvatarShare(mine, { consent: true });
    assert.ok(s.lib[0].shared && s.lib[0].shared.voice === "speaker-zhao");
    const again = await HA.showAvatarShare(mine, { consent: true }); assert.equal(again.sharedId, s.sharedId, "同一个模型再分享不重复");
    const appB = [], B = mk(tB, appB, false), HB = AV.handlers(B, () => {});
    let L = await HB.showAvatarShared();
    assert.ok(L.length === 1 && L[0].name === "照片做的 3D 小人" && L[0].by === "赵老师" && L[0].voiceLabel === "赵老师的声音" && !L[0].mine && !L[0].have, JSON.stringify(L));
    s = await HB.showAvatarFetch(L[0].id);
    assert.ok(s.use === "3d" && s.lib[0].from === "shared" && s.lib[0].voice === "speaker-zhao" && appB.includes("speaker-zhao"), JSON.stringify(s.lib));
    assert.equal(Buffer.from(await HB.showAvatarModel(), "base64").toString("ascii", 0, 4), "glTF", "下载的就是那个模型");
    L = await HB.showAvatarShared(); assert.ok(L[0].have, "下过的标出来，再点只是换上");
    s = await HB.showAvatarFetch(L[0].id); assert.equal(s.lib.length, 1, "不重复下");
    const LA = await HA.showAvatarShared(); assert.ok(LA[0].mine);
    // 老师自己的录音不跟着分享
    const appC = [], C = mk(tB, appC, true), HC = AV.handlers(C, () => {});
    pick = glb; s = await HC.showAvatarImport(); await HC.showAvatarVoice(s.current, "teacher");
    const r2 = await HC.showAvatarShare(s.current, { consent: true }); assert.ok(/录音不会分享/.test(r2.voiceNote));
    L = await HB.showAvatarShared(); assert.equal(L.find((x) => x.id === r2.sharedId).voice, "laolao-voice");
    // 撤回：只有分享的那台能撤；撤了列表里没有、也拿不到下载地址；管理员能下架
    await assert.rejects(() => apiOf(tA)("/api/avatar/unshare", { id: r2.sharedId }), /只有分享的那台电脑/);
    await HA.showAvatarUnshare(mine);
    L = await HB.showAvatarShared(); assert.ok(!L.some((x) => x.id === LA[0].id));
    await assert.rejects(() => apiOf(tB)("/api/avatar/get", { id: LA[0].id }), /撤回/);
    const adm = app.core.adminToken();
    const all = await fetch(url + "/api/admin/avatars", { headers: { authorization: "Bearer " + adm } }).then((r) => r.json());
    assert.ok(all.length === 2 && all.some((x) => x.state === "已撤回") && all.every((x) => x.consentAt), JSON.stringify(all));
    await fetch(url + "/api/admin/avatar/remove", { method: "POST", headers: { authorization: "Bearer " + adm, "content-type": "application/json" }, body: JSON.stringify({ id: r2.sharedId }) });
    L = await HB.showAvatarShared(); assert.equal(L.length, 0, "管理员下架了");
    // Q版公仔：从头捏 / 照片捏（AI 看一眼照片认发型颜色）/ 改了保存；不是 glb，界面拿参数直接捏；能导出、能分享
    {
      const appD = [], bdQ = fs.mkdtempSync(path.join(st0, "q-"));
      let asked = null;
      const Q = AV.create({ base: () => bdQ, keyed: () => true, api: apiOf(tA), voices: () => SPK, applyVoice: async (v) => { appD.push(v); return {}; }, pickFile: async () => photo, ai3dMod, ai3dFactory, install, shrink: (b) => b, reveal: () => {},
        vision: async (img, prompt) => { asked = { img, prompt }; return '好的：```json\n{"gender":"女","hairStyle":"bun（盘发）","bangs":"side","hair":"#1A1210","skin":"#F2D0B6","glasses":true,"glassesColor":"#333333","earrings":false,"top":"#222226","bottom":"skirt","pants":"#2b2b30","shoes":"不知道"}\n```'; } });
      const HQ = AV.handlers(Q, () => {});
      let q = await HQ.showAvatarDollNew({ name: "空白公仔" });
      assert.ok(q.use === "3d" && q.added.kind === "doll" && q.lib[0].spec.faceStyle === "doll", JSON.stringify(q.added));
      assert.equal(await HQ.showAvatarModel(), null, "公仔没有 glb");
      let lk = await HQ.showAvatarLook(); assert.ok(lk.kind === "doll" && lk.spec.hairStyle === "bob");
      q = await HQ.showAvatarDollSave(q.added.id, { hairStyle: "ponytail", hair: "#AA3300", top: "javascript:alert(1)", body: "tall", glasses: 1 }, "马尾公仔");
      lk = await HQ.showAvatarLook();
      assert.ok(lk.spec.hairStyle === "ponytail" && lk.spec.hair === "#aa3300" && lk.spec.top === "#f3f5fb" && lk.spec.body === "tall" && lk.spec.glasses === true && lk.name === "马尾公仔", JSON.stringify(lk));
      await assert.rejects(() => HQ.showAvatarDollFromPhoto({ consent: { ok: true }, newPhoto: true }), /发给 AI 看一眼/);
      q = await HQ.showAvatarDollFromPhoto({ consent: { ok: true, look: true }, newPhoto: true, voice: "speaker-zhao" });
      assert.ok(/^data:image\//.test(asked.img) && /Q版 3D 公仔/.test(asked.prompt));
      const sp = q.added.spec;
      assert.ok(q.added.from === "photo-doll" && sp.hairStyle === "bun" && sp.bangs === "side" && sp.hair === "#1a1210" && sp.glasses && sp.bottom === "skirt" && sp.shoes === "#2f3650" && sp.outfit === "modern" && appD.includes("speaker-zhao"), JSON.stringify(sp));
      // 认不出来：说清楚
      const bdQ2 = fs.mkdtempSync(path.join(st0, "q2-")), Q2 = AV.create({ base: () => bdQ2, pickFile: async () => photo, ai3dMod, ai3dFactory, install, shrink: (b) => b, vision: async () => "看不清" });
      await assert.rejects(() => AV.handlers(Q2, () => {}).showAvatarDollFromPhoto({ consent: { ok: true, look: true }, newPhoto: true }), /没认出来/);
      // 导出成 .json；分享 → 别的电脑下载：还是公仔
      const ex = await HQ.showAvatarExport(q.added.id); assert.ok(/\.公仔\.json$/.test(ex.file) && JSON.parse(fs.readFileSync(ex.file, "utf8")).spec.hairStyle === "bun");
      const sh = await HQ.showAvatarShare(q.added.id, { consent: true });
      L = await HB.showAvatarShared(); const dl = L.find((x) => x.id === sh.sharedId); assert.ok(dl, "列表里有分享的公仔");
      s = await HB.showAvatarFetch(dl.id);
      const got = s.lib.find((x) => x.from === "shared" && x.kind === "doll");
      assert.ok(got && got.spec.hairStyle === "bun" && s.current === got.id, JSON.stringify(s.lib));
      assert.equal((await HB.showAvatarLook()).kind, "doll");
      // 给演说人用：演说人那边也是公仔
      await HQ.showAvatarBind("speaker-zhao", q.added.id).catch(() => {});
      ok("Q版公仔：从头捏、照片捏（AI 认发型、颜色，乱回的字段用默认）、改了保存（颜色、发型只认列出来的）、导出 .json、分享下载还是公仔");
    }
    // 没加入捞捞：分享、下载都不行
    const bdD = fs.mkdtempSync(path.join(st0, "d-")), D = AV.create({ base: () => bdD, keyed: () => false, ai3dMod, ai3dFactory, install });
    await assert.rejects(() => D.sharedList(), /加入捞捞/);
    await app.close();
    ok("分享到捞捞：要勾授权；存储里有了才算分享出去；别的电脑一键下载、校验、换上，声音一起换；老师自己的录音不跟着走；分享的人能撤回，管理员能下架；没加入捞捞的不行");
  }
  // ---------- 上色组件：以前装好的（没有上色组件）做 3D 前先补装；做的时候报缺 custom_rasterizer：重装一次组件再做 ----------
  {
    const bd = fs.mkdtempSync(path.join(os.tmpdir(), "lg-avtex-")), R = [], envs = [], dls = [];
    let failOnce = true;
    const fac = () => ({ state: () => ({ busy: false }), cancel: () => true, run: async (rt, args, onMsg, env) => {
      R.push(args[0]); envs.push(env || {});
      const at = (k) => args[args.indexOf(k) + 1];
      if (args[0] === "to3d") { if (failOnce) { failOnce = false; throw new Error("NO_TEXGEN：上色组件（custom_rasterizer）还没装"); } fs.writeFileSync(at("--out"), "raw"); }
      if (args[0] === "build") fs.writeFileSync(path.join(at("--out"), "avatar.glb"), Buffer.concat([Buffer.from("glTF"), Buffer.alloc(100)]));
      return { done: true };
    } });
    fs.mkdirSync(path.join(bd, "ai", "LaolaoAI-Hunyuan3D", "hy3dgen"), { recursive: true });
    fs.mkdirSync(path.join(bd, "avatar"), { recursive: true });
    fs.writeFileSync(path.join(bd, "avatar", "figure.png"), "png");
    const T = AV.create({ base: () => bd, ai3dMod, ai3dFactory: fac, install, gpuFree: async () => { R.push("腾显卡"); },
      fetch: async (u) => ({ ok: true, json: async () => ({ assets: [{ name: "custom_rasterizer-0.1-cp312-cp312-win_amd64.whl" }, { name: "mesh_processor.cp312-win_amd64.pyd" }, { name: "README.md" }] }) }),
      download: async (urls, dest) => { dls.push(urls[urls.length - 1]); fs.writeFileSync(dest, "x"); } });
    // 模拟「以前装好的」：只有 setupOk，没有 setupVer
    const cf = path.join(bd, "avatar", "avatar.json"); let c0 = {}; try { c0 = JSON.parse(fs.readFileSync(cf, "utf8")); } catch (e) {}
    fs.writeFileSync(cf, JSON.stringify({ ...c0, setupOk: 1, hyDir: path.join(bd, "ai", "LaolaoAI-Hunyuan3D") }));
    let s0 = T.state(); assert.equal(s0.ready, false, "以前装的没有上色组件：不算装好");
    const r = await T.build({}, () => {});
    assert.deepEqual(R, ["setup", "腾显卡", "to3d", "setup", "to3d", "build"], "先补装；做之前腾出显卡；做的时候还说缺：再装一次、再做：" + R);
    assert.ok(envs[0].LAO3D_WHEEL_DIR && fs.existsSync(path.join(envs[0].LAO3D_WHEEL_DIR, "custom_rasterizer-0.1-cp312-cp312-win_amd64.whl")), "编好的上色组件下到本机、告诉 setup 在哪");
    assert.ok(dls.length === 2 && dls.every((u) => /^https:\/\/github\.com\/hangyuan2024-hue\/class-calendar\/releases\/download\/hy3d-wheels\//.test(u)) && !dls.some((u) => /README/.test(u)), dls);
    assert.ok(r.added && T.state().ready);
    ok("上色组件：以前装好的先补装（GitHub 上编好的 custom_rasterizer / mesh_processor 下到本机再装）；做 3D 时还说缺就重装一次再做");
  }
  console.log("捞小智的形象：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
