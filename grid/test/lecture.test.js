// 插件「讲课视频」（原来的捞捞PPT助手，现在不再嵌一个单独的界面）：
//   · 主进程的 ppthost 只放行讲课视频用得到的操作；声音可以由捞小智念好送进来；能直接打开捞小智刚做的 PPT
//   · 捞小智的页面有 lecture.js、classroom.js 要的元素，没有 WebContentsView 了
//   · 真的在浏览器里走一遍：打开 PPT → 勾一页 → 草稿 → 捞小智的声音配音 → 画视频 → 做出带视频的 PPT（要 playwright + Chrome；没有就跳过这一段）
"use strict";
process.removeAllListeners("warning"); process.on("warning", () => {});
const assert = require("assert"), fs = require("fs"), path = require("path"), os = require("os"), http = require("http");
const R = path.join(__dirname, "..");
const ok = (m) => console.log("✓ " + m);
const SAMPLE = path.join(R, "..", "pptassist", "test", "fixtures", "sample.pptx");

function sineWav(sec = 1.4, rate = 16000) {
  const n = Math.round(sec * rate), b = Buffer.alloc(44 + n * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVE", 8); b.write("fmt ", 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 220) * 9000 * (0.5 + 0.5 * Math.sin(i / rate * 9))), 44 + i * 2);
  return b;
}

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-lec-"));
  // 0. 打包前拷 PPT助手后台时，「AI生成」标识图也要拷（media.js 要用）
  assert.match(fs.readFileSync(path.join(R, "scripts", "prepare.js"), "utf8"), /cpSync\(path\.join\(ppt, "assets"\)/);
  if (!fs.existsSync(path.join(R, "app", "ppt", "assets", "ai-label.png"))) fs.cpSync(path.join(R, "..", "pptassist", "core", "assets"), path.join(R, "app", "ppt", "assets"), { recursive: true });
  // 1. ppthost
  const sent = [];
  const fakeWin = { isDestroyed: () => false, webContents: { send: (ch, d) => sent.push({ ch, d }) } };
  const { createPptHost, ALLOW } = require("../app/ppthost");
  const host = createPptHost({ pptDir: path.join(R, "app", "ppt"), userDir: path.join(tmp, "LaolaoPPT"), documents: tmp, version: "t", win: () => fakeWin,
    pickFile: async () => null, pickDir: async () => null, openPath() {}, reveal() {} });
  for (const bad of ["clearBiometrics", "aiavStart", "voiceInstall", "__proto__", "constructor", "pickVoice", ""]) await assert.rejects(host.call(bad, []), /不支持的操作/, bad);
  assert.ok(!ALLOW.has("clearBiometrics") && ALLOW.has("build") && ALLOW.has("segFromWav"));
  await assert.rejects(host.call("openPptFile", [path.join(tmp, "x.ppt")]), /只能打开 \.pptx/);
  await assert.rejects(host.call("openPptFile", [path.join(tmp, "nope.pptx")]), /只能打开 \.pptx/);
  const d = await host.call("openPptFile", [SAMPLE]);
  assert.ok(d.info.slides.length >= 2, "读出了页");
  await assert.rejects(host.call("segFromWav", ["n1", new Uint8Array(100)]), /要 wav/);
  await assert.rejects(host.call("segFromWav", ["../x", new Uint8Array(sineWav())]), /编号不对/);
  const seg = await host.call("segFromWav", ["n1", new Uint8Array(sineWav(1.4))]);
  assert.ok(Math.abs(seg.ms - 1400) < 30 && seg.levels.length >= 30 && seg.levels.some((x) => x > 0.1), "量出了长度和口型");
  assert.ok(await host.call("previewAudio", ["n1"]), "配好的声音能试听");
  // 数字人打招呼视频：画好的视频存到「文档 / 捞小智」，能打开所在的文件夹
  {
    await host.call("segFromWav", ["intro", new Uint8Array(sineWav(1.0))]);
    const vid = await host.call("videoBegin", ["intro", { jpeg: true }]);
    const jpg = require("child_process").execFileSync(require(path.join(R, "app", "ppt", "media.js")).ffmpegPath(), ["-v", "error", "-f", "lavfi", "-i", "color=c=white:s=72x128", "-frames:v", "1", "-f", "mjpeg", "pipe:1"]);
    for (let k = 0; k < 30; k++) await host.call("videoFrame", [vid, new Uint8Array(jpg)]);
    await host.call("videoEnd", [vid]);
    await assert.rejects(host.call("saveIntro", ["../x", "赵老师"]), /编号不对/);
    const sv = await host.call("saveIntro", ["intro", "赵老师/的:分身"]);
    assert.ok(sv.file.startsWith(path.join(tmp, "捞小智")) && /赵老师的分身-打招呼-/.test(sv.file) && fs.existsSync(sv.file), sv.file);
    assert.ok(await host.call("reveal", [sv.file]));
  }
  ok("ppthost：只放行讲课视频用到的操作；能直接打开捞小智的 PPT；捞小智念好的声音能当这一段的配音");

  // 2. 页面：没有 WebContentsView / pptLayout；要的元素都在
  for (const f of ["app/main.js", "app/service.js"]) {
    const s = fs.readFileSync(path.join(R, f), "utf8");
    assert.ok(!/WebContentsView|pptLayout|pptui/.test(s), f + " 里不该再嵌 PPT助手的界面");
  }
  for (const f of ["app/main.js"]) assert.match(fs.readFileSync(path.join(R, f), "utf8"), /method === "ppt"[^\n]*pptHost\.call/, f + " 要把 ppt 调用交给 ppthost");
  // 旧的 pptpage.js 留在仓库里也没关系：只要页面不再引用它（删不删由老师决定）
  const ids = new Set();
  for (const f of ["lecture.js", "classroom.js"]) { const src = fs.readFileSync(path.join(R, "app", "renderer", f), "utf8"); for (const m of src.matchAll(/\$\("#(\w+)"\)/g)) if (!src.includes(`id="${m[1]}"`)) ids.add(m[1]); }   // 自己画出来的（id="…" 在 js 里）不算
  for (const f of ["app/renderer/index.html"]) {
    const h = fs.readFileSync(path.join(R, f), "utf8");
    for (const id of ids) assert.ok(h.includes(`id="${id}"`), `${f} 少了 #${id}`);
    assert.ok(h.includes('data-p="class"') && !h.includes('data-p="ppt"'), f + "：左边是「上课」");
    assert.match(h, /lecture\.js/); assert.match(h, /classroom\.js/); assert.ok(!/pptpage\.js/.test(h));
  }
  const pre = fs.readFileSync(path.join(R, "app", "preload.js"), "utf8"); assert.match(pre, /"ppt"[,\]]/, "preload 放行 ppt 事件");
  for (const f of ["app/service.js"]) { const s = fs.readFileSync(path.join(R, f), "utf8"); assert.match(s, /showSpeakFor:/); assert.match(s, /showLastPpt:/); }
  ok(`页面：左边是「上课」，讲课视频是捞小智自己的界面（${ids.size} 个元素都在），不再嵌 PPT助手的窗口`);

  // 3. 浏览器里走一遍
  let chromium = null; try { ({ chromium } = require("playwright")); } catch (e) {}
  const CHROME = ["/usr/bin/google-chrome", "/usr/bin/chromium", process.env.CHROME_PATH].find((f) => f && fs.existsSync(f));
  const RR = path.join(R, "app", "renderer");
  if (!chromium || !CHROME || !fs.existsSync(path.join(RR, "vendor", "three", "three.min.js"))) { console.log("（没有 playwright / Chrome / three.js，跳过浏览器里的检查）"); console.log("讲课视频：全部通过"); return; }
  const html = fs.readFileSync(path.join(RR, "index.html"), "utf8");
  const sec = (id) => { const a = html.indexOf(`<section class="page" id="${id}">`); assert.ok(a > 0, id); return html.slice(a, html.indexOf("</section>", a) + 10); };
  const card = html.slice(html.indexOf('<div class="glass sh-card" id="lvCard">'), html.indexOf('<div class="glass sh-card" id="shPptCard">'));
  const page = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/style.css"></head><body class="clean"><main>${sec("p-class")}${sec("p-lecvid")}<div class="pl-grid">${card}</div></main>
<script src="/lgshim.js"></script><script src="/vendor/three/three.min.js"></script><script src="/vendor/three/GLTFLoader.js"></script><script src="/avatar3d.js"></script><script src="/lecture.js"></script><script src="/classroom.js"></script>
<script>window.addEventListener("lg-go",(e)=>{document.querySelectorAll(".page").forEach((x)=>x.classList.toggle("on",x.id==="p-"+e.detail));window.dispatchEvent(new CustomEvent("lg-page",{detail:e.detail}));});</script></body></html>`;
  const calls = []; let who = "a1";
  const srv = http.createServer((q, r) => {
    if (q.method === "POST" && q.url === "/call") {
      let b = ""; q.on("data", (c) => (b += c));
      return q.on("end", async () => {
        try {
          const { method, args } = JSON.parse(b);
          const a = args.map((x) => (x && x.__b64 ? new Uint8Array(Buffer.from(x.__b64, "base64")) : x));
          calls.push(method === "ppt" ? "ppt." + a[0] : method);
          let res = null;
          if (method === "ppt") res = await host.call(a[0], a.slice(1));
          else if (method === "showLastPpt") res = { file: SAMPLE, title: "sample", pages: 3 };
          else if (method === "showSpeakFor") res = { wav: sineWav(0.6).toString("base64"), ms: 600, levels: [] };
          else if (method === "showAvatar") res = { use: "3d", current: who, lib: [{ id: "a1", name: "旧的" }, { id: "a2", name: "新的" }], voices: [] };
          else if (method === "showAvatarLook") res = { kind: "doll", spec: { faceStyle: "doll", name: who, top: who === "a1" ? "#ff0000" : "#00aa00" } };
          else if (method === "showAvatarModel") res = null;
          r.end(JSON.stringify({ ok: true, r: res }));
        } catch (e) { r.end(JSON.stringify({ ok: false, e: e.message })); }
      });
    }
    if (q.url === "/" || q.url === "/index.html") { r.setHeader("content-type", "text/html; charset=utf-8"); return r.end(page); }
    if (q.url === "/lgshim.js") return fs.createReadStream(path.join(__dirname, "lg-shim.js")).pipe(r);
    const f = path.join(RR, decodeURIComponent(q.url.split("?")[0]));
    if (!f.startsWith(RR) || !fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
    r.setHeader("content-type", { ".js": "text/javascript", ".css": "text/css" }[path.extname(f)] || "application/octet-stream"); fs.createReadStream(f).pipe(r);
  }).listen(0, "127.0.0.1");
  await new Promise((r) => srv.once("listening", r));
  const br = await chromium.launch({ executablePath: CHROME, args: ["--no-sandbox", "--use-gl=swiftshader", "--enable-unsafe-swiftshader"] });
  try {
    const pg = await br.newPage({ viewport: { width: 1400, height: 900 } });
    const errs = []; pg.on("pageerror", (e) => errs.push(e.message));
    await pg.goto(`http://127.0.0.1:${srv.address().port}/`);
    await pg.click("#lvCardGo");   // 插件卡片 → 讲课视频
    await pg.waitForSelector("#p-lecvid.on");
    await pg.waitForSelector("#lvLast:not([hidden])");
    await pg.click("#lvLast");
    await pg.waitForSelector(".lv-sl");
    assert.match(await pg.textContent("#lvName"), /sample\.pptx/);
    const first = await pg.$(".lv-sl:not(.off) input[type=checkbox]");
    await first.click();
    await pg.waitForSelector("#lvNarr");
    const narr = await pg.inputValue("#lvNarr"); assert.ok(narr.length > 4, "打好了草稿：" + narr);
    await pg.fill("#lvNarr", "同学们好，这一页我们看一个例子。");
    while (await pg.$("#lvEdit [data-del]")) { await pg.click("#lvEdit [data-del]", { timeout: 2000 }).catch(() => {}); await pg.waitForTimeout(150); }   // 测试只做讲解这一段（软件渲染很慢）
    await pg.evaluate(() => { window.__lvRatio = 0.25; });
    await pg.waitForSelector("#lvGo:not([disabled])");
    await pg.waitForFunction(() => document.querySelector("#lvStage canvas"), null, { timeout: 20000 });   // 右边的形象出来了
    await pg.click("#lvGo");
    try { await pg.waitForSelector("#lvDone:not([hidden]), .lv-st.err", { timeout: 240000 }); if (await pg.$(".lv-st.err")) throw new Error("出错"); }
    catch (e) { throw new Error("没做完：" + (await pg.textContent("#lvJobs")) + " | " + errs.join(";") + " | " + (await pg.evaluate(() => [...document.querySelectorAll(".toast")].map((t) => t.textContent).join(";")))); }
    const out = (await pg.textContent("#lvDone .lv-path")).trim();
    assert.ok(fs.existsSync(out), "做出来了：" + out);
    const zip = fs.readFileSync(out);
    assert.ok(zip.includes(Buffer.from("ppt/media/")) && /\.mp4/.test(zip.toString("latin1")), "PPT 里有讲课视频");
    assert.ok(calls.includes("showSpeakFor") && calls.includes("ppt.segFromWav") && !calls.includes("ppt.synth"), "用的是捞小智的声音：" + calls.join(","));
    // 在别的页面换了形象（新做好一个），回来自动换上；没换就不重新装
    const go = (p) => pg.evaluate((p) => window.dispatchEvent(new CustomEvent("lg-go", { detail: p })), p), looks = () => calls.filter((c) => c === "showAvatarLook").length;
    await pg.waitForFunction(() => document.querySelector("#lvAvatar").value === "a1"); let n0 = looks();
    await go("plugins"); await go("lecvid"); await pg.waitForTimeout(600); assert.equal(looks(), n0, "形象没变：不用重新装");
    await go("plugins"); who = "a2"; await pg.evaluate(() => window.dispatchEvent(new CustomEvent("lg-avatar"))); await go("lecvid");
    await pg.waitForFunction(() => document.querySelector("#lvAvatar").value === "a2" && document.querySelector("#lvStage canvas"), null, { timeout: 15000 }); await pg.waitForTimeout(500); assert.equal(looks(), n0 + 1, "换了形象：一进来就是新的");
    await go("plugins"); who = "a1"; await go("lecvid"); await pg.waitForTimeout(800); assert.equal(looks(), n0 + 2, "对话里换的（没有通知）：也认得出来");
    assert.deepEqual(errs, []);
    await pg.screenshot({ path: path.join(tmp, "lecture.png") });
    ok("浏览器里：插件卡片进来 → 用捞小智刚做的 PPT → 勾一页、打草稿 → 捞小智的声音配音、默认公仔画视频 → 做出带讲课视频的 PPT（" + path.basename(out) + "）");
  } finally { await br.close(); srv.close(); try { host.service().shutdown(); } catch (e) {} }
  console.log("讲课视频：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
