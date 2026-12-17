// 形象放进 PPT：背后那一块的颜色 / 渐变 / 图片照原样还原；站挡字少的一边；只放图片；视频时长、颜色标签；换 PPT 不串上一份的录音
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os"), JSZip = require("jszip");
const { createService } = require("../core/service"), BD = require("../core/backdrop"), M = require("../core/media");
const ok = (m) => console.log("✓ " + m);
(async () => {
  const user = fs.mkdtempSync(path.join(os.tmpdir(), "bd-")), f1 = path.join(user, "a.pptx"), f2 = path.join(user, "b.pptx"), fx = path.join(__dirname, "fixtures", "backdrop.pptx");
  fs.copyFileSync(fx, f1);
  // 第二份：第 1 页改成主题色背景；左边空、右边是字；再加一个圆角色块
  const z = await JSZip.loadAsync(fs.readFileSync(fx)); let x = await z.file("ppt/slides/slide1.xml").async("string");
  x = x.replace(/<p:bg>[\s\S]*?<\/p:bg>/, '<p:bg><p:bgPr><a:solidFill><a:schemeClr val="accent1"><a:lumMod val="20000"/><a:lumOff val="80000"/></a:schemeClr></a:solidFill><a:effectLst/></p:bgPr></p:bg>')
    .replace('<a:off x="731520" y="1645920"/>', '<a:off x="7900000" y="3600000"/>').replace("</p:spTree>", '<p:sp><p:nvSpPr><p:cNvPr id="77" name="块"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="0" y="5486400"/><a:ext cx="12191695" cy="1371600"/></a:xfrm><a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FFCC00"><a:alpha val="50000"/></a:srgbClr></a:solidFill></p:spPr></p:sp></p:spTree>');
  z.file("ppt/slides/slide1.xml", x); fs.writeFileSync(f2, await z.generateAsync({ type: "nodebuffer" }));

  let next = null; const { H } = createService({ user, documents: user, version: "t", send() {}, pickFile: async () => next, pickDir: async () => null, openPath() {}, reveal() {}, openExternal() {} });
  await H.openPptFile(f1);
  const a = await H.backdrop(1, "n"), b = await H.backdrop(2, "n"), c = await H.backdrop(3, "n");
  assert.equal(a.ops[0].t, "solid"); assert.equal(a.ops[0].color, "#eaf6ff"); assert.equal(a.side, "right");
  assert.equal(b.ops[0].t, "linear"); assert.equal(b.ops[0].stops.length, 2); assert.match(b.ops[0].stops.map((s) => s[1]).join(), /fff3d6/); assert.equal(c.ops[0].t, "img"); assert.ok(c.ops[0].url.startsWith("data:image/png;base64,"));
  assert.ok(Math.abs((a.rect.w * a.aspect) / a.rect.h - BD.AR) < 1e-6, "那一块是 9:16");
  ok("背景：纯色、渐变、图片都认得");

  H.saveLayout({ side: "auto", scale: 0.6 });
  next = path.join(user, "rec.wav"); fs.writeFileSync(next, M.writeWav(new Float32Array(16000 * 2).map((_, i) => 0.3 * Math.sin(i / 6)), 16000)); await H.pickRecording("n1");
  assert.ok(await H.hasRecording("n1")); await H.openPptFile(f1); assert.ok(await H.hasRecording("n1"), "重新打开同一份：录音还在");
  await H.openPptFile(f2); assert.ok(!(await H.hasRecording("n1")), "换了一份：上一份的录音不跟过来");
  ok("换 PPT：录音不串");

  const d = await H.backdrop(1, "n"); assert.equal(d.side, "left", JSON.stringify([d.side, d.cover])); assert.notEqual(d.ops[0].color, "#ffffff");
  const blk = d.ops.find((o) => o.geom === "roundRect"); assert.ok(blk && /^rgba\(255,204,0,0\.5\)$/.test(blk.color)); ok("主题色、半透明色块认得；字在右边就站左边");

  const pf = path.join(user, "p.png"); await M.run(["-f", "lavfi", "-i", "color=c=0x22d3ee:s=100x200", "-frames:v", "1", pf]);
  await H.putStill("n1", new Uint8Array(fs.readFileSync(pf)), 100, 200); await assert.rejects(async () => H.putStill("../x", new Uint8Array(10), 1, 1));
  const out = await H.build([{ no: 1, side: "left", still: "n1", narration: null, qa: [] }]), o = await JSZip.loadAsync(fs.readFileSync(out.out || out.file || out));
  const s1 = await o.file("ppt/slides/slide1.xml").async("string"); assert.match(s1, /捞捞形象/); assert.ok(!/videoFile/.test(s1));
  const m = /name="捞捞形象[^"]*"[\s\S]*?<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"/.exec(s1); assert.ok(m, "有位置"); assert.ok(+m[1] < 1e6 && Math.abs(+m[4] / +m[3] - 2) < 0.02, "站左边、不变形"); ok("只放图片：透明图插进去，不是视频");

  // 视频：时长跟画面一样长（声音后面的空白切掉）、写清楚颜色标准
  const wav = path.join(user, "long.wav"); fs.writeFileSync(wav, M.writeWav(new Float32Array(16000 * 4), 16000));
  const mp4 = path.join(user, "v.mp4"), enc = M.frameEncoder(mp4, { fps: 25, wav }), fr = fs.readFileSync(pf); for (let i = 0; i < 25; i++) await enc.write(fr); await enc.end();
  const info = require("child_process").spawnSync(M.ffmpegPath(), ["-hide_banner", "-i", mp4], { encoding: "utf8" }).stderr, t = /Duration: 00:00:([\d.]+)/.exec(info);
  assert.ok(+t[1] < 1.15, "多停了：" + t[1]); assert.match(info, /bt709/); ok("视频：" + t[1] + " 秒，颜色标准 bt709");
  // 嘴：一个字一开一合；连着念的两个字中间要收一下；安静时闭上
  { const sr = 16000, sm = new Float32Array(sr * 2); for (let i = 0; i < sm.length; i++) { const t = i / sr, e = t < 1.2 ? 0.45 + 0.55 * Math.abs(Math.sin(Math.PI * 4 * t)) : 0; sm[i] = e * 0.5 * Math.sin(2 * Math.PI * 220 * t); }
    const a = M.lipTrack(sm, sr, 25), b = M.lipLevels(sm, sr, 25), sp = (v) => v.slice(5, 28), rg = (v) => Math.max(...v) - Math.min(...v); assert.ok(rg(sp(a)) > 0.45 && Math.min(...sp(a)) < Math.min(...sp(b)), JSON.stringify(sp(a))); assert.ok(a.slice(34).every((v) => v === 0)); assert.ok(Math.max(...a) <= 0.92); ok("口型：一字一开合，停下来就闭上"); }
  { const D = require("../core/draft"), s = { no: 1, title: "注意事项", texts: ["上岗之前", "本课件由 AI（捞小智）生成，请老师核对后使用", "3 / 12"] }, x = D.narration(s) + JSON.stringify(D.questions(s)); assert.ok(/上岗之前/.test(x) && !/本课件|核对|12/.test(x), x); ok("打草稿：页脚和页码不当成内容"); }
  // 装好的程序里标识图在 app.asar 压缩包里，ffmpeg 读不到：先拷出来（这里用一个名字像 asar 的文件夹代替）
  const inA = path.join(user, "app.asar", "assets", "x.png"); fs.mkdirSync(path.dirname(inA), { recursive: true }); fs.copyFileSync(pf, inA); const r1 = M.realFile(inA); assert.ok(!/asar/.test(r1) && fs.readFileSync(r1).equals(fs.readFileSync(inA))); assert.equal(M.realFile(pf), pf); assert.equal(M.realFile(r1), r1);
  await assert.rejects(M.run(["-i", path.join(user, "没有.png"), path.join(user, "z.png")]), /没有\.png/); ok("压缩包里的标识图先拷出来；打不开哪个文件说清楚");
  fs.rmSync(user, { recursive: true, force: true }); console.log("形象放进 PPT：全部通过"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
