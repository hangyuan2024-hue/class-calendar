// 捞捞 · 云端做 3D 小人：普通老师的电脑没有大显卡，「画 Q版立绘」「做 3D」交给腾讯混元，绑骨骼在调度中心上做
//   流程（每一步都是「交任务 → 轮询」，老师电脑只上传一张图、最后下载做好的 avatar.glb）：
//     draw：照片 → 混元生图（3.0，带参考图）画一张 Q版全身立绘（参考图要一个网址：调度中心临时给一个 30 分钟的一次性地址）
//     make：立绘 → 混元生3D 专业版（带贴图）→ 调度中心下载结果 → lao3d build 找关节、蒙皮、做脸 → avatar.glb
//   画立绘有两家：阿里云千问（qwen-image，和快模型同一个百炼密钥 LAOLAO_DASHSCOPE_KEY，按张算钱、新开通送几张）优先；没配、没额度、出错就换腾讯混元生图
//     只有在捞小智里勾过「照片会交给阿里云」那条新授权的（b.ali），才会走阿里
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
function create({ db, dir, tc, now = Date.now, fetchFn = fetch, python, lao3d, log = () => {}, limits = {}, ali = null, retryMs = 20000, allow = (dev) => (dev && (dev.cal || dev.role === "admin") ? null : TEACHER_ONLY) }) {
  db.exec("create table if not exists avcloud(id text primary key, device_id integer, kind text, tc_job text, status text, step text, error text, credits integer, raw text, token text, at integer, done_at integer)");
  try { db.exec("alter table avcloud add column taken integer"); } catch (e) {}
  try { db.exec("alter table avcloud add column opt text"); } catch (e) {}     // 交给腾讯云要的参数（排队的时候先存着）
  try { db.exec("alter table avcloud add column tries integer"); } catch (e) {}
  try { db.exec("alter table avcloud add column next_at integer"); } catch (e) {}  // 腾讯云临时出错：过多久再交（越等越久）  // 交了几次（腾讯云忙、临时出错时重交）   // 老师电脑取走结果的时间（没取走的：捞小智重新打开后接着取）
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
  // 腾讯云说「已达到任务上限」：排队，有空位再交
  const busyErr = (e) => /任务上限|JobNumExceed|LimitExceeded|并发/i.test(String((e && e.code) || "") + " " + String((e && e.message) || e));
  const quotaOk = (svc) => !(noQuota[svc] > now());
  const aliOk = () => !!(ali && ali.key && quotaOk("ali")), tcDraw = () => tc.ok() && quotaOk("aiart");
  function info(dev, b = {}) {
    const no = allow(dev);
    if (no) return { on: false, why: no, needLogin: true };
    return { on: tc.ok() || (!!b.ali && aliOk()), who: dev.cal ? { name: dev.member_name, account: dev.account, role: dev.calRole || dev.role } : null, left: { draw: Math.max(0, LIM.draw - used(dev, "draw")), make: Math.max(0, LIM.make - used(dev, "make")) }, limit: LIM,
      // 哪一步现在腾讯云那边有额度（没额度的捞小智自动跳过：比如生图没开通，就直接拿照片做 3D）
      can: { draw: tcDraw() || (!!b.ali && aliOk()), make: tc.ok() && quotaOk("ai3d") }, pending: pending(dev).length };
  }
  // ---- 任务：排队 → 交给腾讯云 → 查进度 → 取结果（→ 绑骨骼）----
  //   腾讯云同时只让跑几个（混元生图 1 个、生3D 3 个，所有老师共用）：交不进去就排队，有空位按先来后到交
  //   腾讯云偶尔出错（后端超时、内部错误、网络抖一下）：交的时候出错就过一会儿再交；做的时候出错，重新交一次（失败的不扣费）
  //   查进度、下载结果时网络抖一下：下一轮再查，不算失败
  //   这些都在服务器上做：老师电脑来问的时候推一步，服务器自己每隔一会儿也推一步（捞小智关了也照样做完）
  const SLOTS = { draw: 1, make: 3 };
  const QUEUE_MAX = 25 * 60e3, RETRY_MAX = 2, NET_MAX = 30 * 60e3;
  const msgOf = (e) => String((e && e.code) || "") + " " + String((e && e.message) || e);
  const transient = (e) => /超时|timeout|timed out|InternalError|InnerError|RpcFail|RequestTimeout|ImageDownloadError|DownloadError|下载错误|下载失败|内部错误|ServiceUnavailable|服务繁忙|系统繁忙|稍后重试|ResourceUnavailable|网络|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket|fetch failed|aborted|（5\d\d）|HTTP 5\d\d|\b50[234]\b/i.test(msgOf(e));
  const optOf = (r) => { try { return JSON.parse(r.opt || "{}"); } catch (e) { return {}; } };
  async function start(dev, b = {}, pub = "") {
    const kind = b.kind === "make" ? "make" : b.kind === "draw" ? "draw" : null;
    if (!kind) throw new Error("kind 只能是 draw 或 make");
    const no = allow(dev); if (no) throw new Error(no);
    const useAli = kind === "draw" && b.ali === true && aliOk();
    if (!tc.ok() && !useAli) throw new Error("服务器上还没开通云端做形象（管理员要先配腾讯云密钥）");
    if (b.consent !== true) throw new Error("要先勾选授权：照片会上传到捞捞的服务器和云端（腾讯云 / 阿里云）处理");
    if (kind === "draw" && !pub && !useAli) throw new Error("服务器不知道自己的网址（设 GRID_PUBLIC_URL）");
    if (used(dev, kind) >= LIM[kind]) throw new Error(`今天${kind === "draw" ? "画立绘" : "做 3D"}的次数用完了（每天 ${LIM[kind]} 次），明天再来`);
    const img = Buffer.from(String(b.image || ""), "base64");
    const png = img.length > 8 && img.readUInt32BE(0) === 0x89504e47, jpg = img.length > 3 && img[0] === 0xff && img[1] === 0xd8;
    if (!png && !jpg) throw new Error("只收 jpg / png 图片");
    if (img.length > 2.9e6) throw new Error("图片太大了（压到 3MB 以内）");
    const id = "c" + now().toString(36) + crypto.randomBytes(4).toString("hex");
    fs.mkdirSync(jd(id), { recursive: true });
    fs.writeFileSync(path.join(jd(id), png ? "in.png" : "in.jpg"), img);
    const token = crypto.randomBytes(18).toString("hex");
    const opt = kind === "draw" ? { style: b.style || {}, pub, ...(useAli ? { ali: true } : {}) } : { pbr: b.pbr !== false };
    db.prepare("insert into avcloud(id,device_id,kind,status,step,token,at,opt,tries) values(?,?,?,?,?,?,?,?,0)").run(id, dev.id, kind, "queue", useAli ? "交给千问画" : "排队交给腾讯云", token, now(), JSON.stringify(opt));
    return advance(row(id)).then((j) => { if (j.status === "fail") throw new Error(j.error); return { id }; });
  }
  // 临时图片（给混元生图当参考图）：一次性地址，任务结束就失效
  function image(token) {
    const r = db.prepare("select * from avcloud where token=? and status in ('queue','run')").get(String(token || ""));
    if (!r || now() - r.at > 60 * 60e3) return null;
    for (const [f, t] of [["in.png", "image/png"], ["in.jpg", "image/jpeg"]]) { const p = path.join(jd(r.id), f); if (fs.existsSync(p)) return { file: p, type: t }; }
    return null;
  }
  const inFile = (id) => ["in.png", "in.jpg"].map((f) => path.join(jd(id), f)).find((p) => fs.existsSync(p));
  const fail = (id, error) => { set(id, { status: "fail", error, done_at: now() }); dropInput(id); };
  // 腾讯云那边正在做的（已经交上去、还没出结果的）：绑骨骼那一步不占腾讯云的位置
  const running = (kind) => db.prepare("select count(*) n from avcloud where kind=? and status='run' and tc_job is not null and tc_job!='ali' and (step is null or step!='绑骨骼')").get(kind).n;
  const submitting = { draw: false, make: false };
  // ---- 阿里千问画立绘：一次请求直接出图（二三十秒到两分钟），放后台等 ----
  const drawing = new Set();
  const toTc = (r, why) => {   // 阿里没画成：换腾讯混元接着画；那边也没额度就说清楚
    const o = optOf(r); delete o.ali;
    if (!tcDraw() || !o.pub) return fail(r.id, why);
    log(`云端做形象 ${r.id} 千问没画成（${why}），换混元生图`); set(r.id, { status: "queue", tc_job: null, opt: JSON.stringify(o), tries: 0, next_at: 0, step: "换腾讯混元画" });
  };
  async function aliDraw(r) {
    const src = inFile(r.id); if (!src) return fail(r.id, "照片不见了（服务器重启过？）：重新做一次");
    const o = optOf(r), mime = src.endsWith(".png") ? "image/png" : "image/jpeg";
    const body = { model: ali.model || "qwen-image-3.0", input: { messages: [{ role: "user", content: [{ image: `data:${mime};base64,${fs.readFileSync(src).toString("base64")}` }, { text: drawPrompt(o.style || {}) }] }] }, parameters: { size: "1536*1536", n: 1, prompt_extend: false, watermark: false } };
    const q = await fetchFn(`${ali.base}/api/v1/services/aigc/multimodal-generation/generation`, { method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + ali.key }, body: JSON.stringify(body), signal: AbortSignal.timeout(240000) });
    let R = {}; try { R = await q.json(); } catch (e) {}
    if (!q.ok || R.code) throw Object.assign(new Error(String(R.message || "HTTP " + q.status).slice(0, 160)), { code: R.code || "HTTP " + q.status, http: q.status });
    const c = ((((R.output || {}).choices || [])[0] || {}).message || {}).content, url = ([].concat(c || []).find((x) => x && x.image) || {}).image;
    if (!url) throw new Error("千问说画好了，但没有图");
    set(r.id, { raw: JSON.stringify({ by: "ali", model: body.model, usage: R.usage || null }).slice(0, 4000) });
    await grab(url, path.join(jd(r.id), "out0.png"));
    set(r.id, { status: "done", step: "画好了", done_at: now() }); dropInput(r.id);
  }
  function aliStart(r) {
    if (drawing.has(r.id)) return; drawing.add(r.id);
    set(r.id, { status: "run", tc_job: "ali", step: "千问在画" });
    aliDraw(r).catch((e) => {
      const m = String(e.message || e), code = String(e.code || "");
      if (/DataInspection|inappropriate/i.test(code + m)) return fail(r.id, "阿里云没收这张图（内容检查没过）：换一张正面、清楚的单人照片再试");
      // 钥匙不对、没开通、额度用完、欠费：6 小时内不再去试
      if (e.http === 401 || e.http === 403 || /Arrearage|AllocationQuota|FreeTier|InvalidApiKey|AccessDenied|NotPurchased|Unpurchased|ModelNotFound/i.test(code)) { noQuota.ali = now() + 6 * 3600e3; return toTc(r, "阿里云千问画图用不了（没开通、额度用完或到了花费上限），腾讯混元生图也没有额度：管理员开通其中一个就行"); }
      const n = (r.tries || 0) + 1;
      if (n < 3) return set(r.id, { status: "queue", tc_job: null, tries: n, next_at: now() + retryMs * n, step: "千问那边有点忙，等一会儿再画" });
      toTc(r, "千问连着 3 次没画出来（" + m.slice(0, 40) + "）：过一会儿再试");
    }).catch(() => {}).finally(() => drawing.delete(r.id));
  }
  async function submitOne(r) {
    const kind = r.kind, svc = kind === "draw" ? "aiart" : "ai3d";
    if (kind === "draw" && optOf(r).ali) { if (!(r.next_at > now())) { if (aliOk()) aliStart(r); else toTc(r, "阿里云千问画图现在用不了，腾讯混元生图也没有额度"); } return; }
    if (now() - r.at > QUEUE_MAX) return fail(r.id, `腾讯云${PROD[svc]}一直很忙，排了 ${Math.round(QUEUE_MAX / 60e3)} 分钟没排上：过一会儿再点一次（这次没扣次数）`);
    const first = db.prepare(`select id from avcloud where kind=? and status='queue' and (opt is null or opt not like '%"ali":true%') order by at limit 1`).get(kind);
    const ahead = db.prepare("select count(*) n from avcloud where kind=? and status='queue' and at<?").get(kind, r.at).n;
    if (submitting[kind] || (first && first.id !== r.id) || running(kind) >= SLOTS[kind]) {
      set(r.id, { step: `排队：腾讯云同时只能${kind === "draw" ? "画 1 张" : "做 3 个"}${ahead ? `，前面还有 ${ahead} 个` : "，等前面的做完"}` }); return;
    }
    if (r.next_at && r.next_at > now()) return;
    const src = inFile(r.id); if (!src) return fail(r.id, "照片不见了（服务器重启过？）：重新做一次");
    const o = optOf(r);
    submitting[kind] = true;
    try {
      let R;
      if (kind === "draw") R = await tc.call("aiart", "SubmitTextToImageJob", "2022-12-29", { Prompt: drawPrompt(o.style || {}), Images: [`${o.pub}/api/avatar/cloud/img/${r.token}`], Resolution: "1024:1024", LogoAdd: 0, Revise: 0 });
      else R = await tc.call("ai3d", "SubmitHunyuanTo3DProJob", "2025-05-13", { ImageBase64: fs.readFileSync(src).toString("base64"), GenerateType: "Normal", Model: "3.1", FaceCount: FACES_3D, ...(o.pbr === false ? {} : { EnablePBR: true }) });
      set(r.id, { tc_job: String(R.JobId), status: "run", step: kind === "draw" ? "腾讯云在画" : "腾讯云在做 3D" });
      delete noQuota[svc];
    } catch (e) {
      if (quotaErr(e)) return fail(r.id, tcErr(svc, e).message);
      if (!busyErr(e) && transient(e) && (r.tries || 0) >= 5) return fail(r.id, `腾讯云${PROD[svc]}连着出错 6 次（${String(e.message || e).replace(/^腾讯云：/, "").slice(0, 40)}）：过一会儿再试（这次没扣次数）`);
      if (busyErr(e) || transient(e)) { set(r.id, { tries: (r.tries || 0) + 1, next_at: busyErr(e) ? 0 : now() + Math.min(retryMs * 2 ** (r.tries || 0), 15 * retryMs), step: busyErr(e) ? "排队：腾讯云正忙（别的老师也在做），等一会儿再交" : `腾讯云那边出了点问题（${String(e.message || e).replace(/^腾讯云：/, "").slice(0, 30)}），过 ${Math.round(Math.min(retryMs * 2 ** (r.tries || 0), 15 * retryMs) / 1000)} 秒再交（第 ${(r.tries || 0) + 1} 次）` }); log(`云端做形象 ${r.id} 交不进去，等会儿再交：${e.message}`); return; }
      return fail(r.id, tcErr(svc, e).message);
    } finally { submitting[kind] = false; }
  }
  // 腾讯云做的时候失败了：像是它那边临时出错的，重新排队交一次；别的（照片不行之类）就算没成
  function tcFailed(r, why) {
    const e = { message: why };
    if (transient(e) && (r.tries || 0) < RETRY_MAX + 3) { set(r.id, { status: "queue", tc_job: null, tries: (r.tries || 0) + 1, step: "腾讯云那边出错了，自动重新交一次" }); log(`云端做形象 ${r.id} 腾讯云失败（${why}），重新交`); return; }
    fail(r.id, why);
  }
  async function grab(url, to) {
    const r = await fetchFn(url, { signal: AbortSignal.timeout(300000) });
    if (!r.ok) throw Object.assign(new Error("下载腾讯云的结果没成（" + r.status + "）"), { net: true });
    const b = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(to, b); return b;
  }
  // 绑骨骼：脸的贴图一点不改（和腾讯云做的、和立绘一模一样），只轻轻磨一下表面；眨眼、说话那一下捞小智再画上去
  function rig(id) {
    return new Promise((ok, bad) => {
      const out = path.join(jd(id), "out"); fs.mkdirSync(out, { recursive: true });
      const p = spawn(python || "python3", ["-u", "-m", "lao3d.run", "build", "--src", path.join(jd(id), "raw.glb"), "--out", out, "--keep-face", "--smooth", "0.4", "--tag", "cloud"], { env: { ...process.env, PYTHONPATH: lao3d, PYTHONIOENCODING: "utf-8" } });
      let err = ""; p.stderr.on("data", (d) => { err = (err + d).slice(-1500); }); p.stdout.on("data", () => {});
      p.on("error", bad);
      p.on("close", (c) => (c === 0 && fs.existsSync(path.join(out, "avatar.glb")) ? ok() : bad(new Error("绑骨骼没成：" + err.trim().split("\n").slice(-2).join(" ")))));
    });
  }
  const busy = new Set(), rigging = new Set();
  async function job(dev, b = {}) {
    const r = row(b.id);
    if (!r || r.device_id !== dev.id) throw new Error("没有这个任务");
    return advance(r);
  }
  async function tick() {
    for (const r of db.prepare("select * from avcloud where status in ('queue','run') and at>? order by at").all(now() - 24 * 3600e3)) { try { await advance(row(r.id)); } catch (e) {} }
    // 太久没动静的（服务器重启时正在绑骨骼的那种）：算没成
    db.prepare("update avcloud set status='fail', error='太久没做完', done_at=? where status in ('queue','run') and at<?").run(now(), now() - 3 * 3600e3);
  }
  // 还没取走的（6 小时内、没失败的）：捞小智重新打开后接着取
  function pending(dev) {
    return db.prepare("select id, kind, status, step, at from avcloud where device_id=? and taken is null and status in ('queue','run','done') and at>? order by at").all(dev.id, now() - 6 * 3600e3);
  }
  function took(dev, b = {}) {
    const r = row(b.id);
    if (!r || r.device_id !== dev.id) throw new Error("没有这个任务");
    set(r.id, { taken: now() }); return { ok: true };
  }
  async function advance(r) {
    if (r && !busy.has(r.id) && (r.status === "queue" || (r.status === "run" && r.step !== "绑骨骼"))) {
      busy.add(r.id);
      try {
        if (r.status === "queue") await submitOne(r);
        else await poll(r);
      } catch (e) {
        // 查进度、下载结果的时候网络抖了：下一轮再来；一直不通才算没成
        if (e.net || transient(e)) { if (now() - r.at > NET_MAX + 3 * 3600e3) fail(r.id, "一直连不上腾讯云：" + e.message); else log(`云端做形象 ${r.id} 查进度没成，等会儿再查：${e.message}`); }
        else fail(r.id, e.message);
      } finally { busy.delete(r.id); }
    }
    const x = row(r.id), files = [];
    if (x.status === "run" && x.step === "绑骨骼" && !busy.has(x.id) && !rigging.has(x.id)) set(x.id, { status: "fail", error: "绑骨骼的时候服务器重启了，重新做一次", done_at: now() });
    const y = row(r.id);
    if (y.status === "done") {
      if (y.kind === "draw") { for (let k = 0; k < 4; k++) if (fs.existsSync(path.join(jd(y.id), `out${k}.png`))) files.push(`out${k}.png`); }
      else { if (fs.existsSync(path.join(jd(y.id), "out", "avatar.glb"))) files.push("avatar.glb"); else if (fs.existsSync(path.join(jd(y.id), "raw.glb"))) files.push("raw.glb"); if (fs.existsSync(path.join(jd(y.id), "preview.png"))) files.push("preview.png"); }
    }
    return { id: y.id, kind: y.kind, status: y.status === "queue" ? "run" : y.status, step: y.step, error: y.error || "", files, rigged: files.includes("avatar.glb") };
  }
  async function poll(r) {
    if (r.kind === "draw" && r.tc_job === "ali") { if (!drawing.has(r.id)) set(r.id, { status: "queue", tc_job: null, step: "服务器重启过，重新画" }); return; }
    if (r.kind === "draw") {
      const R = await tc.call("aiart", "QueryTextToImageJob", "2022-12-29", { JobId: r.tc_job });
      set(r.id, { raw: JSON.stringify(R).slice(0, 4000) });
      const code = String(R.JobStatusCode || "");
      if (code === "4") return tcFailed(r, R.JobErrorMsg || "腾讯云没画出来");
      if (code === "5") {
        const urls = [].concat(R.ResultImage || []).filter(Boolean);
        if (!urls.length) return tcFailed(r, "腾讯云说画好了，但没有图（内部错误）");
        let k = 0; for (const u of urls.slice(0, 4)) await grab(u, path.join(jd(r.id), `out${k++}.png`));
        set(r.id, { status: "done", step: "画好了", done_at: now() }); dropInput(r.id);
      }
      return;
    }
    const R = await tc.call("ai3d", "QueryHunyuanTo3DProJob", "2025-05-13", { JobId: r.tc_job });
    set(r.id, { raw: JSON.stringify(R).slice(0, 4000), credits: R.ResultCreditConsumed || null });
    if (R.Status === "FAIL") return tcFailed(r, R.ErrorMessage || "腾讯云没做出来");
    if (R.Status !== "DONE") return;
    const fl = [].concat(R.ResultFile3Ds || []);
    const pick = fl.find((x) => /glb/i.test(x.Type || "")) || fl.find((x) => /\.glb(\?|$)/i.test(x.Url || "")) || fl.find((x) => /\.zip(\?|$)/i.test(x.Url || "")) || fl[0];
    if (!pick || !pick.Url) return tcFailed(r, "腾讯云说做好了，但没有 3D 文件（内部错误）");
    const b0 = await grab(pick.Url, path.join(jd(r.id), "dl.bin"));
    let glb = b0;
    if (b0.toString("ascii", 0, 4) !== "glTF") { const z = unzipFind(b0, (n) => /\.glb$/i.test(n)); if (!z) throw new Error("腾讯云给的压缩包里没有 .glb"); glb = z.data; }
    fs.writeFileSync(path.join(jd(r.id), "raw.glb"), glb); fs.rmSync(path.join(jd(r.id), "dl.bin"), { force: true });
    dropInput(r.id);   // 3D 做出来了：照片删掉
    if (pick.PreviewImageUrl) { try { await grab(pick.PreviewImageUrl, path.join(jd(r.id), "preview.png")); } catch (e) {} }
    if (!(await rigReady())) { set(r.id, { status: "done", step: "做好了（服务器没法绑骨骼）", done_at: now() }); return; }
    set(r.id, { step: "绑骨骼" }); rigging.add(r.id);
    rig(r.id).then(() => set(r.id, { status: "done", step: "做好了", done_at: now() }), (e) => fail(r.id, e.message)).finally(() => rigging.delete(r.id));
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
