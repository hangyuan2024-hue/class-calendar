// 捞捞 · 云端做 3D 小人：普通老师的电脑没有大显卡，「画 Q版立绘」「做 3D」交给腾讯混元，绑骨骼在调度中心上做
//   流程（每一步都是「交任务 → 轮询」，老师电脑只上传一张图、最后下载做好的 avatar.glb）：
//     draw：照片 → 混元生图（3.0，带参考图）画一张 Q版全身立绘（参考图要一个网址：调度中心临时给一个 30 分钟的一次性地址）
//     make：立绘 → 混元生3D 专业版（带贴图）→ 调度中心下载结果 → lao3d build 找关节、蒙皮、做脸 → avatar.glb
//   费用和防刷：每台电脑每天最多画 6 次、做 3D 3 次（GRID_AV_DRAW / GRID_AV_MAKE 可改）；每个任务记下扣了多少积分，管理员能看
//   隐私：照片 / 立绘只在任务进行时放在调度中心（data/avcloud/<任务>），任务结束（做好或失败）就删掉输入图；结果下载后 6 小时清理
//   腾讯的接口按文档写的（ai3d 2025-05-13：SubmitHunyuanTo3DProJob / QueryHunyuanTo3DProJob；aiart 2022-12-29：SubmitTextToImageJob / QueryTextToImageJob），
//   第一次上线先在控制中心看一眼任务的原始返回（admin 列表里有），对不上再改这里
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { spawn } = require("child_process");

// 画立绘的描述：老师在捞小智里能定制（风格、衣服、发型、表情、补充说明）；只认这里列的选项，自己写的部分限长、去掉换行
//   为了做 3D 好看：A 字站姿（胳膊离开身体，绑骨骼不粘连）、平光（贴图里不带阴影，脸不会显老显脏）、颜色明亮干净
const STYLES = {
  q: "Q 版 3D 公仔，头大身小（约 2.5 头身），大眼睛，圆润可爱",
  cartoon: "3D 动画电影里的卡通人物风格，约 4 头身，比例协调，亲切自然",
  clay: "黏土质感的 3D 小人，约 3 头身，手工捏制的柔和质感",
  real: "写实风格的 3D 卡通人物，约 5 头身，五官更像本人",
};
// 做 3D 的面数：腾讯云默认 50 万个面，捞小智实时画（上课、讲课视频一秒 25 帧）画不动；4 万个面和本机做的一样，Q版足够细
const FACES_3D = 40000;
const FACES = { smile: "温和的微笑", natural: "自然放松的表情", laugh: "开心地笑，露出牙齿" };
const clean = (t, n) => String(t || "").replace(/[\r\n\t<>{}\[\]]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
function drawPrompt(st = {}) {
  const style = STYLES[st.style] || STYLES.q;
  const cloth = clean(st.clothes, 40), hair = clean(st.hair, 30), extra = clean(st.extra, 60);
  return [
    `把参考照片里的这个人画成${style}。`,
    "全身正面站立，两只胳膊向身体两侧斜下方自然张开（A 字站姿，胳膊和手不贴着身体），双脚微微分开，整个人完整出现在画面中间。",
    `五官、脸型、${hair ? "" : "发型、发色、"}肤色、眼镜等特征和照片保持一致，${FACES[st.face] || FACES.smile}。`,
    hair ? `发型和发色：${hair}。` : "",
    cloth ? `衣服：${cloth}。` : "衣服按照片里的样子简化，颜色明快。",
    extra ? `另外：${extra}。` : "",
    "皮肤光滑细腻、气色好，颜色明亮干净；均匀柔和的正面平光，身上和脸上没有明显阴影；纯白背景，只有这一个人物，没有文字和其他物品，高清。",
  ].filter(Boolean).join("");
}
const DRAW_PROMPT = drawPrompt();

// 最小的 zip 解压（只认存储 / deflate 两种，够用了；不用装 unzip）
function unzipFind(buf, test) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("不是 zip");
  const n = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < n; k++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20), nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.slice(p + 46, p + 46 + nlen).toString("utf8");
    p += 46 + nlen + xlen + clen;
    if (!test(name)) continue;
    const lnl = buf.readUInt16LE(off + 26), lxl = buf.readUInt16LE(off + 28), data = buf.slice(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    return { name, data: method === 0 ? data : zlib.inflateRawSync(data) };
  }
  return null;
}

// allow(dev)：谁能用（默认只给老师：用捞捞课程表的老师账号登录的，或者捞捞的管理员）；不能用时返回原因
const TEACHER_ONLY = "云端做形象现在只给老师用：在捞小智「捞小智的形象」里用捞捞课程表的老师账号登录";
function create({ db, dir, tc, now = Date.now, fetchFn = fetch, python, lao3d, log = () => {}, limits = {}, submitWait = 120000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), allow = (dev) => (dev && (dev.cal || dev.role === "admin") ? null : TEACHER_ONLY) }) {
  db.exec("create table if not exists avcloud(id text primary key, device_id integer, kind text, tc_job text, status text, step text, error text, credits integer, raw text, token text, at integer, done_at integer)");
  try { db.exec("alter table avcloud add column taken integer"); } catch (e) {}   // 老师电脑取走结果的时间（没取走的：捞小智重新打开后接着取）
  const LIM = { draw: +(limits.draw || process.env.GRID_AV_DRAW || 6), make: +(limits.make || process.env.GRID_AV_MAKE || 3) };
  const root = path.join(dir, "avcloud"); fs.mkdirSync(root, { recursive: true });
  const jd = (id) => path.join(root, id);
  const row = (id) => db.prepare("select * from avcloud where id=?").get(String(id || ""));
  const day0 = () => { const d = new Date(now()); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const used = (dev, kind) => db.prepare("select count(*) n from avcloud where device_id=? and kind=? and at>=? and status!='fail'").get(dev.id, kind, day0()).n;
  const set = (id, o) => { const k = Object.keys(o); db.prepare(`update avcloud set ${k.map((x) => x + "=?").join(",")} where id=?`).run(...k.map((x) => o[x]), id); };
  const dropInput = (id) => { for (const f of ["in.jpg", "in.png"]) fs.rmSync(path.join(jd(id), f), { force: true }); };
  let pyOk = null;
  async function rigReady() {
    if (pyOk !== null) return pyOk;
    pyOk = await new Promise((ok) => { try { const p = spawn(python || "python3", ["-c", "import numpy, scipy, cv2, PIL"], { env: { ...process.env, PYTHONPATH: lao3d } }); p.on("error", () => ok(false)); p.on("close", (c) => ok(c === 0)); } catch (e) { ok(false); } });
    if (!pyOk) log("云端做形象：服务器上的 Python 缺 numpy / scipy / opencv / pillow，绑不了骨骼");
    return pyOk;
  }
  // 腾讯云某个产品没额度（混元生图没有免费额度、资源包用完了）：说清楚是哪个产品，6 小时内不再去试，捞小智直接跳过这一步
  const PROD = { aiart: "混元生图（画 Q版立绘）", ai3d: "混元生3D（做 3D）" };
  const noQuota = {};   // aiart / ai3d → 到什么时候之前当作没额度
  const quotaErr = (e) => /ResourceInsufficient|ResourcesSoldOut|资源不足|资源包|欠费|开通后付费|AuthFailure\.UnauthorizedOperation/i.test(String((e && e.code) || "") + " " + String((e && e.message) || e));
  function tcErr(svc, e) {
    if (quotaErr(e)) {
      noQuota[svc] = now() + 6 * 3600e3;
      return Object.assign(new Error(`腾讯云${PROD[svc]}没有额度了：${svc === "aiart" ? "混元生图没有免费额度，要在腾讯云控制台买资源包（或开通后付费）" : "免费积分用完了，要在腾讯云控制台买资源包（或开通后付费）"}。管理员开通以后过几小时自动恢复`), { code: "NOQUOTA", svc });
    }
    return Object.assign(new Error(String(e.message || e).replace(/^腾讯云：/, `腾讯云${PROD[svc]}：`)), { code: e.code });
  }
  // 腾讯云同时只让跑几个任务（混元生图默认 1 个、生3D 3 个，几个老师共用）：撞上上限就排一会儿队再交，最多等 submitWait
  const busyErr = (e) => /任务上限|JobNumExceed|LimitExceeded|并发/i.test(String((e && e.code) || "") + " " + String((e && e.message) || e));
  async function submit(svc, fn) {
    const t0 = now();
    for (let k = 0; ; k++) {
      try { return await fn(); }
      catch (e) {
        if (!busyErr(e)) throw e;
        if (now() - t0 > submitWait) throw Object.assign(new Error(`腾讯云${PROD[svc]}正忙（同时只能做 ${svc === "aiart" ? 1 : 3} 个，别的老师也在做）：等一两分钟再点一次`), { code: e.code });
        await sleep(Math.min(3000 + k * 2000, 10000));
      }
    }
  }
  const quotaOk = (svc) => !(noQuota[svc] > now());
  function info(dev) {
    const no = allow(dev);
    if (no) return { on: false, why: no, needLogin: true };
    return { on: tc.ok(), who: dev.cal ? { name: dev.member_name, account: dev.account, role: dev.calRole || dev.role } : null, left: { draw: Math.max(0, LIM.draw - used(dev, "draw")), make: Math.max(0, LIM.make - used(dev, "make")) }, limit: LIM,
      // 哪一步现在腾讯云那边有额度（没额度的捞小智自动跳过：比如生图没开通，就直接拿照片做 3D）
      can: { draw: quotaOk("aiart"), make: quotaOk("ai3d") }, pending: pending(dev).length };
  }
  // 交一个任务：image 是 base64（jpg / png），只在任务进行时留在调度中心
  async function start(dev, b = {}, pub = "") {
    const kind = b.kind === "make" ? "make" : b.kind === "draw" ? "draw" : null;
    if (!kind) throw new Error("kind 只能是 draw 或 make");
    const no = allow(dev); if (no) throw new Error(no);
    if (!tc.ok()) throw new Error("服务器上还没开通云端做形象（管理员要先配腾讯云密钥）");
    if (b.consent !== true) throw new Error("要先勾选授权：照片会上传到捞捞的服务器和腾讯云处理");
    if (used(dev, kind) >= LIM[kind]) throw new Error(`今天${kind === "draw" ? "画立绘" : "做 3D"}的次数用完了（每天 ${LIM[kind]} 次），明天再来`);
    const img = Buffer.from(String(b.image || ""), "base64");
    const png = img.length > 8 && img.readUInt32BE(0) === 0x89504e47, jpg = img.length > 3 && img[0] === 0xff && img[1] === 0xd8;
    if (!png && !jpg) throw new Error("只收 jpg / png 图片");
    if (img.length > 2.9e6) throw new Error("图片太大了（压到 3MB 以内）");
    const id = "c" + now().toString(36) + crypto.randomBytes(4).toString("hex");
    fs.mkdirSync(jd(id), { recursive: true });
    fs.writeFileSync(path.join(jd(id), png ? "in.png" : "in.jpg"), img);
    const token = crypto.randomBytes(18).toString("hex");
    db.prepare("insert into avcloud(id,device_id,kind,status,step,token,at) values(?,?,?,?,?,?,?)").run(id, dev.id, kind, "wait", "交给腾讯云", token, now());
    try {
      let R;
      if (kind === "draw") {
        if (!pub) throw new Error("服务器不知道自己的网址（设 GRID_PUBLIC_URL）");
        R = await submit("aiart", () => tc.call("aiart", "SubmitTextToImageJob", "2022-12-29", { Prompt: drawPrompt(b.style || {}), Images: [`${pub}/api/avatar/cloud/img/${token}`], Resolution: "1024:1024", LogoAdd: 0, Revise: 0 })).catch((e) => { throw tcErr("aiart", e); });
      } else {
        R = await submit("ai3d", () => tc.call("ai3d", "SubmitHunyuanTo3DProJob", "2025-05-13", { ImageBase64: img.toString("base64"), GenerateType: "Normal", Model: "3.1", FaceCount: FACES_3D, ...(b.pbr === false ? {} : { EnablePBR: true }) })).catch((e) => { throw tcErr("ai3d", e); });
        dropInput(id);   // 做 3D 是直接把图发给腾讯的：发完就删
      }
      set(id, { tc_job: String(R.JobId), status: "run", step: kind === "draw" ? "腾讯云在画" : "腾讯云在做 3D" });
      delete noQuota[kind === "draw" ? "aiart" : "ai3d"];
    } catch (e) {
      set(id, { status: "fail", error: e.message, done_at: now() }); dropInput(id);
      throw e;
    }
    return { id };
  }
  // 临时图片（给混元生图当参考图）：一次性地址，任务结束就失效
  function image(token) {
    const r = db.prepare("select * from avcloud where token=? and status in ('wait','run')").get(String(token || ""));
    if (!r || now() - r.at > 30 * 60e3) return null;
    for (const [f, t] of [["in.png", "image/png"], ["in.jpg", "image/jpeg"]]) { const p = path.join(jd(r.id), f); if (fs.existsSync(p)) return { file: p, type: t }; }
    return null;
  }
  async function grab(url, to) {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(300000) });
    if (!r.ok) throw new Error("下载腾讯云的结果没成（" + r.status + "）");
    const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(to, b); return b;
  }
  function rig(id) {
    return new Promise((ok, bad) => {
      const out = path.join(jd(id), "out"); fs.mkdirSync(out, { recursive: true });
      const p = spawn(python || "python3", ["-u", "-m", "lao3d.run", "build", "--src", path.join(jd(id), "raw.glb"), "--out", out], { env: { ...process.env, PYTHONPATH: lao3d, PYTHONIOENCODING: "utf-8" } });
      let err = ""; p.stderr.on("data", (d) => { err = (err + d).slice(-1500); }); p.stdout.on("data", () => {});
      p.on("error", bad);
      p.on("close", (c) => (c === 0 && fs.existsSync(path.join(out, "avatar.glb")) ? ok() : bad(new Error("绑骨骼没成：" + err.trim().split("\n").slice(-2).join(" ")))));
    });
  }
  const busy = new Set(), rigging = new Set();
  // 查进度、取结果、绑骨骼：老师电脑来问的时候做，服务器自己也每隔一会儿做（捞小智关了也照样做完）
  async function job(dev, b = {}) {
    const r = row(b.id);
    if (!r || r.device_id !== dev.id) throw new Error("没有这个任务");
    return advance(r);
  }
  async function tick() {
    for (const r of db.prepare("select * from avcloud where status='run' and at>?").all(now() - 24 * 3600e3)) { try { await advance(r); } catch (e) {} }
    // 太久没动静的（服务器重启时正在绑骨骼的那种）：算没成
    db.prepare("update avcloud set status='fail', error='太久没做完', done_at=? where status='run' and at<?").run(now(), now() - 3 * 3600e3);
  }
  // 还没取走的（6 小时内、没失败的）：捞小智重新打开后接着取
  function pending(dev) {
    return db.prepare("select id, kind, status, step, at from avcloud where device_id=? and taken is null and status in ('run','done') and at>? order by at").all(dev.id, now() - 6 * 3600e3);
  }
  function took(dev, b = {}) {
    const r = row(b.id);
    if (!r || r.device_id !== dev.id) throw new Error("没有这个任务");
    set(r.id, { taken: now() }); return { ok: true };
  }
  async function advance(r) {
    if (r.status === "run" && !busy.has(r.id)) {
      busy.add(r.id);
      try {
        if (r.kind === "draw") {
          const R = await tc.call("aiart", "QueryTextToImageJob", "2022-12-29", { JobId: r.tc_job });
          set(r.id, { raw: JSON.stringify(R).slice(0, 4000) });
          const code = String(R.JobStatusCode || "");
          if (code === "4") throw new Error(R.JobErrorMsg || "腾讯云没画出来");
          if (code === "5") {
            const urls = [].concat(R.ResultImage || []).filter(Boolean);
            if (!urls.length) throw new Error("腾讯云说画好了，但没有图");
            let k = 0; for (const u of urls.slice(0, 4)) await grab(u, path.join(jd(r.id), `out${k++}.png`));
            set(r.id, { status: "done", step: "画好了", done_at: now() }); dropInput(r.id);
          }
        } else if (r.step !== "绑骨骼") {
          const R = await tc.call("ai3d", "QueryHunyuanTo3DProJob", "2025-05-13", { JobId: r.tc_job });
          set(r.id, { raw: JSON.stringify(R).slice(0, 4000), credits: R.ResultCreditConsumed || null });
          if (R.Status === "FAIL") throw new Error(R.ErrorMessage || "腾讯云没做出来");
          if (R.Status === "DONE") {
            const fl = [].concat(R.ResultFile3Ds || []);
            const pick = fl.find((x) => /glb/i.test(x.Type || "")) || fl.find((x) => /\.glb(\?|$)/i.test(x.Url || "")) || fl.find((x) => /\.zip(\?|$)/i.test(x.Url || "")) || fl[0];
            if (!pick || !pick.Url) throw new Error("腾讯云说做好了，但没有 3D 文件");
            const b0 = await grab(pick.Url, path.join(jd(r.id), "dl.bin"));
            let glb = b0;
            if (b0.toString("ascii", 0, 4) !== "glTF") { const z = unzipFind(b0, (n) => /\.glb$/i.test(n)); if (!z) throw new Error("腾讯云给的压缩包里没有 .glb"); glb = z.data; }
            fs.writeFileSync(path.join(jd(r.id), "raw.glb"), glb); fs.rmSync(path.join(jd(r.id), "dl.bin"), { force: true });
            if (pick.PreviewImageUrl) { try { await grab(pick.PreviewImageUrl, path.join(jd(r.id), "preview.png")); } catch (e) {} }
            if (!(await rigReady())) { set(r.id, { status: "done", step: "做好了（服务器没法绑骨骼）", done_at: now() }); }
            else {
              set(r.id, { step: "绑骨骼" }); rigging.add(r.id);
              rig(r.id).then(() => set(r.id, { status: "done", step: "做好了", done_at: now() }), (e) => set(r.id, { status: "fail", error: e.message, done_at: now() })).finally(() => rigging.delete(r.id));
            }
          }
        }
      } catch (e) { set(r.id, { status: "fail", error: e.message, done_at: now() }); dropInput(r.id); }
      finally { busy.delete(r.id); }
    }
    const x = row(r.id), files = [];
    if (x.status === "run" && x.step === "绑骨骼" && !busy.has(x.id) && !rigging.has(x.id)) set(x.id, { status: "fail", error: "绑骨骼的时候服务器重启了，重新做一次", done_at: now() });
    if (x.status === "done") {
      if (x.kind === "draw") { for (let k = 0; k < 4; k++) if (fs.existsSync(path.join(jd(x.id), `out${k}.png`))) files.push(`out${k}.png`); }
      else { if (fs.existsSync(path.join(jd(x.id), "out", "avatar.glb"))) files.push("avatar.glb"); else if (fs.existsSync(path.join(jd(x.id), "raw.glb"))) files.push("raw.glb"); if (fs.existsSync(path.join(jd(x.id), "preview.png"))) files.push("preview.png"); }
    }
    return { id: x.id, kind: x.kind, status: x.status, step: x.step, error: x.error || "", files, rigged: files.includes("avatar.glb") };
  }
  // 老师电脑来拿结果（要登录）：只能拿自己的
  function file(dev, id, name) {
    const r = row(id);
    if (!r || r.device_id !== dev.id || r.status !== "done") return null;
    const ok = { "avatar.glb": path.join(jd(id), "out", "avatar.glb"), "raw.glb": path.join(jd(id), "raw.glb"), "preview.png": path.join(jd(id), "preview.png") };
    const f = ok[name] || (/^out[0-3]\.png$/.test(name) ? path.join(jd(id), name) : null);
    return f && fs.existsSync(f) ? f : null;
  }
  // 清理：结束 6 小时以后整个任务文件夹删掉
  function sweep() {
    for (const r of db.prepare("select id from avcloud where done_at is not null and done_at<?").all(now() - 6 * 3600e3)) fs.rmSync(jd(r.id), { recursive: true, force: true });
  }
  function usage() {
    const rows = db.prepare("select kind, status, credits, at, device_id, error from avcloud order by at desc limit 300").all();
    const d0 = day0(), sum = (f) => rows.filter(f).length;
    return { on: tc.ok(), today: { draw: sum((x) => x.kind === "draw" && x.at >= d0), make: sum((x) => x.kind === "make" && x.at >= d0) }, credits: rows.reduce((s, x) => s + (x.credits || 0), 0), limit: LIM, recent: rows.slice(0, 50) };
  }
  return { info, start, image, job, pending, took, tick, file, sweep, usage, rigReady, DRAW_PROMPT };
}

module.exports = { create, unzipFind, DRAW_PROMPT, drawPrompt, STYLES, TEACHER_ONLY };
