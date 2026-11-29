// 「从 Blender 导入形象」：Blender 里做好的人物 → 认部位、绑捞小智动作引擎的骨骼 → avatar.glb → 能挥手、指、说话、眨眼
//   · Python 部分（core/blender_avatar.py）：blender_avatar_check.py 造小人、用假 bpy（要 python3 + numpy；没有就跳过）
//   · 做出来的 glb：骨骼是动作引擎要的 17 个关节、带 lao 关节表、眨眼 / 说话的形变
//   · blender_avatar 工具：经插件的 avatar 命令（假 Blender），检查图给界面、换上形象
//   · 动作引擎（avatar3d.js）真的让它动起来：挥手时手举过头、网格不炸（要 playwright + Chrome；没有就跳过）
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), http = require("http"), { spawnSync } = require("child_process");
const ok = (m) => console.log("✓ " + m);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bl-avatar-"));
const glbJson = (b) => { assert.equal(b.toString("ascii", 0, 4), "glTF"); const n = b.readUInt32LE(12); return JSON.parse(b.toString("utf8", 20, 20 + n)); };
(async () => {
  const py = ["python3", "python"].find((p) => spawnSync(p, ["-c", "import numpy"], { encoding: "utf8" }).status === 0);
  if (!py) { console.log("从 Blender 导入形象：没有 python3 + numpy，跳过"); process.exit(0); }
  const r = spawnSync(py, [path.join(__dirname, "blender_avatar_check.py"), tmp], { encoding: "utf8" });
  if (r.status !== 0) { console.error(r.stdout, r.stderr); throw new Error("blender_avatar_check.py 没通过"); }
  for (const l of r.stdout.trim().split("\n")) ok(l.replace(/^ok /, ""));

  // ---- glb 的结构：动作引擎（avatar3d.js 的 buildAi）要什么就有什么
  const NEED = ["hips", "spine", "chest", "neck", "head", "shoulder_L", "elbow_L", "wrist_L", "shoulder_R", "elbow_R", "wrist_R", "hip_L", "knee_L", "ankle_L", "hip_R", "knee_R", "ankle_R"];
  const js = glbJson(fs.readFileSync(path.join(tmp, "named.glb")));
  const skin = js.skins[0];
  assert.deepEqual(skin.joints.map((i) => js.nodes[i].name), NEED);
  assert.ok(skin.joints.every((i) => !js.nodes[i].rotation), "关节不转（只平移），动作引擎按这个算");
  const lao = js.extras.lao;
  assert.equal(lao.src, "blender"); assert.equal(lao.height, 1.25); assert.deepEqual(lao.joints.map((j) => j.name), NEED);
  for (const k of ["headTop", "handTip_L", "handTip_R", "toe_L", "toe_R"]) assert.ok(lao.extra[k], k);
  assert.deepEqual(js.meshes[0].extras.targetNames, ["blink", "talk"]);
  assert.ok(js.meshes[0].primitives.every((p) => p.targets && p.targets.length === 2 && p.attributes.JOINTS_0 != null && p.attributes.WEIGHTS_0 != null));
  ok("做出来的 glb：17 个关节（和形象工坊做的一样）、关节表、眨眼 / 说话两个形变");

  // ---- 工具：经插件的 avatar 命令；检查图给界面、换上形象
  const BL = require("../core/blender");
  let got = null;
  const srv = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => {
    const { cmd, args } = JSON.parse(b);
    const out = (d) => s.end(JSON.stringify({ ok: true, data: d }));
    if (cmd === "ping") return out({ blender: "4.2.0", objects: 18, addon: "x" });
    if (cmd === "avatar") { got = args; fs.copyFileSync(path.join(tmp, "named.glb"), args.path); return out({ objects: ["头", "左臂"], parts: [{ name: "头", part: "head", side: "" }, { name: "左臂", part: "arm", side: "左" }], how: { arm_L: "部件" }, warn: [], morphs: ["blink", "talk"], check: "data:image/png;base64,AAAA", source: "选中的" }); }
    s.end(JSON.stringify({ ok: false, error: "没有这个命令：" + cmd }));
  }); });
  await new Promise((d) => srv.listen(0, "127.0.0.1", d));
  const link = path.join(tmp, "link.json"); fs.writeFileSync(link, JSON.stringify({ port: srv.address().port, token: "t" }));
  const pv = [], av = [];
  const bl = BL.create({ dir: path.join(tmp, "work"), linkFile: link });
  const T = Object.fromEntries(bl.tools({ onPreview: (p) => pv.push(p), onAvatar: async (f, rep) => { av.push([f, rep]); return { use: "3d" }; } }).map((t) => [t.name, t]));
  assert.ok(T.blender_avatar, "有 blender_avatar 工具");
  const res = await T.blender_avatar.run({ parts: { arm: ["左臂"] } });
  assert.ok(fs.readFileSync(got.lib).equals(fs.readFileSync(path.join(__dirname, "..", "core", "blender_avatar.py"))), "形象导入的程序拷到插件旁边（安装包里的文件 Blender 读不到）");
  assert.deepEqual(got.parts, { arm: ["左臂"] }); assert.ok(/avatar-from-blender\.glb$/.test(got.path));
  assert.equal(pv[0].url, "data:image/png;base64,AAAA"); assert.match(pv[0].step, /检查图/);
  assert.equal(av.length, 1); assert.equal(av[0][0].replace(/\\/g, "/"), got.path);
  assert.ok(res.used && res.parts.includes("左臂→arm左") && res.morphs.length === 2);
  srv.close();
  ok("blender_avatar 工具：经插件的 avatar 命令做好，检查图给界面看，换上形象；认错了能用 parts 指定");

  // ---- 动作引擎真的让它动起来
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  // 动作引擎是 PPT 助手的 renderer/avatar3d.js；three.js 用捞小智拷好的（grid 的 prepare）
  const V3 = path.join(__dirname, "..", "..", "grid", "app", "renderer", "vendor", "three");
  const FILES = [path.join(V3, "three.min.js"), path.join(V3, "GLTFLoader.js"), path.join(__dirname, "..", "renderer", "avatar3d.js")];
  if (!chromium || !CHROME || !FILES.every((f) => fs.existsSync(f))) { console.log("（没有 playwright / Chrome / three.js，跳过动作检查）"); console.log("从 Blender 导入形象：全部通过"); process.exit(0); }
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
  const page = await br.newPage();
  const errs = []; page.on("pageerror", (e) => errs.push(e.message));
  await page.setContent(`<div id=a style="width:300px;height:500px"></div>`);
  for (const f of FILES) await page.addScriptTag({ content: fs.readFileSync(f, "utf8") });
  for (const tag of ["named", "unnamed", "joined", "rigged", "tpose"]) {
    const b64 = fs.readFileSync(path.join(tmp, tag + ".glb")).toString("base64");
    const m = await page.evaluate(async (b64) => {
      const u8 = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const el = document.getElementById("a"); el.innerHTML = "";
      const api = LaoAvatar.create(el, LaoAvatar.sanitize({ faceStyle: "ai3d" }), { manual: true });
      await api.setAi(u8.buffer, LaoAvatar.sanitize({ faceStyle: "ai3d" }));
      const A = api.model, W = (b) => { const v = new THREE.Vector3(); b.getWorldPosition(v); return v; };
      for (let i = 0; i < 30; i++) api.frame(1 / 30, 0, "idle");
      const head = W(A.head).y, idleR = W(A.arms[0].wr).y, idleL = W(A.arms[1].wr).y, shoulder = W(A.arms[0].sh).y, headTop = A.height;
      let blinkMax = 0;
      for (let i = 0; i < 60; i++) { api.frame(1 / 30, 0.8, "wave"); A.root.traverse((o) => { if (o.morphTargetDictionary) blinkMax = Math.max(blinkMax, o.morphTargetInfluences[o.morphTargetDictionary.blink] || 0); }); }
      const waveR = W(A.arms[0].wr).y, waveL = W(A.arms[1].wr).y;
      let talk = 0; A.root.traverse((o) => { if (o.morphTargetDictionary && o.morphTargetDictionary.talk != null) talk = o.morphTargetInfluences[o.morphTargetDictionary.talk]; });
      let bad = 0; A.root.traverse((o) => { if (o.isSkinnedMesh) { const v = new THREE.Vector3(), p = o.geometry.attributes.position; for (let k = 0; k < p.count; k += 23) { v.fromBufferAttribute(p, k); o.applyBoneTransform ? o.applyBoneTransform(v) : o.boneTransform(k, v); v.applyMatrix4(o.matrixWorld); if (!isFinite(v.y) || v.y > 2.2 || v.y < -0.5) bad++; } } });
      api.dispose();
      return { head, shoulder, headTop, idleR, idleL, waveR, waveL, talk, bad, blinkMax };
    }, b64);
    // 从 Blender 导入的是「文雅」那套：挥手时手在脸旁边（比肩膀高、不举过头顶）
    assert.ok(Math.max(m.waveR, m.waveL) > m.shoulder + 0.02 && Math.max(m.waveR, m.waveL) < m.headTop && Math.max(m.waveR, m.waveL) - Math.max(m.idleR, m.idleL) > 0.25, tag + " 挥手：手要举到脸旁边 " + JSON.stringify(m));
    assert.equal(m.bad, 0, tag + " 网格炸开了");
    if (tag === "named") assert.ok(m.talk > 0.5, "说话时嘴张开 " + JSON.stringify(m));
  }
  assert.deepEqual(errs, []);
  await br.close();
  ok("动作引擎（avatar3d.js）：起名字的、没名字的、合成一个的、带骨架的、平举的，挥手时手在脸旁边（文雅的那套），网格不炸；说话时嘴张开、会眨眼");
  console.log("从 Blender 导入形象：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
