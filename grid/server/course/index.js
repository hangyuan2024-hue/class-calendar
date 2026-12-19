// 我的课：把一门课的资料丢进来（课件、录音、复习题、通知），AI 整理成知识点、每天的安排、练习和带出处的答疑；老师能看到全班卡在哪
//   网页在 course/（www.laolaokechengbiao.cn/course/），接口都在 /dl/course/api/ 下面（走下载门口的 HTTPS，不用改 Caddy）
//   · 账号就是捞捞调度的账号：拿登录凭证向课程表的数据库问「这是谁」，然后发一张自己的口令（crs_，只存哈希），密码不经过这里
//   · 每门课只有成员能看；老师页面只看得到全班合计，不显示是谁；人数不到 3 个不显示
//   · 没跑过 course-setup.sh（GRID_COURSE=1）就不开放
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const Store = require("./store"), Llm = require("./llm"), Brain = require("./brain"), Plan = require("./plan"), T = require("./text"), Agent = require("./agent"), Ocr = require("./ocr");
const { SB_URL, SB_ANON } = require("../calacct");
const ORIGINS = /^https:\/\/(www\.)?laolaokechengbiao\.cn$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const KIND = { slides: "课件", audio: "录音", questions: "复习题", notes: "资料" };
const Tasks = require("./tasks"), Live = require("./live");
const hash = (t) => crypto.createHash("sha256").update(String(t)).digest("hex"), clip = (s, n) => T.clipM(String(s == null ? "" : s).trim(), n);
const err = (status, message) => Object.assign(new Error(message), { status });

function create(o) {
  const env = o.env || process.env, log = o.log || console.log, fetchFn = o.fetchFn || fetch, dir = path.join(o.dataDir, "course");
  const on = () => env.GRID_COURSE === "1"; let X = null;
  const now = o.now || Date.now, today = () => Plan.key(new Date(now() + (8 * 60 + new Date().getTimezoneOffset()) * 60e3));   // 一律按北京时间
  const lim = { course: (+env.GRID_COURSE_GB || 4) * 1e9, audio: 600e6, ask: +env.GRID_COURSE_ASK || 60, solve: 200, ocr: +env.GRID_COURSE_OCR || 200, lec: 60, free: (o.minDiskGB == null ? 4 : o.minDiskGB) * 1e9 };
  function boot() {
    if (X) return X; const S = Store.open(dir), llm = Llm.create({ env, log, store: S, today }), brain = Brain.create({ store: S, llm, log, env, dataDir: o.dataDir, ...(o.brain || {}) });
    const sf = path.join(dir, "secret"); let secret; try { secret = fs.readFileSync(sf, "utf8"); } catch (e) { secret = crypto.randomBytes(32).toString("hex"); fs.writeFileSync(sf, secret, { mode: 0o600 }); }
    return (X = { S, llm, brain, tasks: Tasks.create({ S, now, qview: (u, q) => qview(u, q), answerOf: (q) => answerOf(q), heat: (c) => classView(c).rows }), secret, live: Live.create({ S, now, media: (f, w) => media(f, w) }), ocr: Ocr.create({ dataDir: o.dataDir, dir, env, log, freeMB: brain.freeMB, ...(o.ocr || {}) }), agent: Agent.create({ S, llm, env, log, today, now }) });
  }
  if (on()) try { boot(); } catch (e) { log("我的课没起来：" + e.message); }

  // ---------- 账号 ----------
  const hits = new Map(); function rate(k, n, ms) { const t = Date.now(), a = (hits.get(k) || []).filter((x) => t - x < ms); a.push(t); hits.set(k, a); if (hits.size > 5000) for (const [x, v] of hits) if (t - v[v.length - 1] > 3600e3) hits.delete(x); if (a.length > n) throw err(429, "操作太频繁了，等一会儿再试"); }
  const sb = String(env.CAL_SB_URL || SB_URL).replace(/\/+$/, ""), anon = env.CAL_SB_ANON || SB_ANON;
  async function who(p, tok, post) { let r; try { r = await fetchFn(sb + p, { ...(post ? { method: "POST", body: JSON.stringify(post) } : {}), headers: { apikey: anon, authorization: "Bearer " + tok, ...(post ? { "content-type": "application/json" } : {}) }, signal: AbortSignal.timeout(15000) }); } catch (e) { throw err(502, "连不上捞捞的账号服务器，等一会儿再试"); } if (r.status === 401 || r.status === 403) throw err(401, "登录失效了，重新登录一次"); if (!r.ok) throw err(502, "账号服务器出错了（" + r.status + "）"); return r.json(); }
  async function login(b) {
    const { S } = X, tok = String(b.access_token || ""); if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok)) throw err(401, "先登录捞捞账号");
    const u = await who("/auth/v1/user", tok); if (!u || !u.id) throw err(401, "没认出这个账号");
    const rows = await who(`/rest/v1/profiles?id=eq.${encodeURIComponent(u.id)}&select=id,account,display_name,role`, tok), p = (Array.isArray(rows) && rows[0]) || {};
    S.run("insert into users(uid,account,name,role,seen) values(?,?,?,?,?) on conflict(uid) do update set account=excluded.account, name=excluded.name, role=excluded.role, seen=excluded.seen", u.id, clip(p.account, 40), clip(p.display_name || p.account || "同学", 30), clip(p.role || "student", 20), now());
    const id = S.one("select id from users where uid=?", u.id).id, token = "crs_" + crypto.randomBytes(24).toString("base64url");
    S.run("insert into tokens(hash,user,at) values(?,?,?)", hash(token), id, now()); S.run("delete from tokens where user=? and hash not in (select hash from tokens where user=? order by at desc limit 8)", id, id); S.run("delete from tokens where at<?", now() - 14 * 864e5);
    return { token };
  }
  // 在哪几个班：拿本人的登录问账号服务器，不信网页自己报的；一周没核对过的不算
  async function classes(u, b) {
    const { S } = X, tok = String(b.access_token || ""); if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok)) throw err(401, "先登录捞捞账号"); const a = await who("/auth/v1/user", tok); if (!a || a.id !== u.uid) throw err(403, "登录的不是同一个账号");
    const l = await who("/rest/v1/rpc/my_classes", tok, {}), L = (Array.isArray(l) ? l : []).filter((x) => x && x.id && (!x.status || x.status === "approved")).slice(0, 30);
    S.tx(() => { S.run("delete from classes where user=?", u.id); for (const x of L) S.run("insert or replace into classes(user,cls,name,at) values(?,?,?,?)", u.id, clip(x.id, 60), clip(x.name, 40), now()); });
  }
  const inCls = (u) => X.S.all("select cls as id, name from classes where user=? and at>? order by name", u.id, now() - 7 * 864e5);
  // 同班同学开放给全班、我还没加入的课
  const near = (u) => X.S.all("select c.id, c.name, c.teacher, c.cls_name, o.name as by, (select count(*) from members m where m.course=c.id) as members, (select count(*) from files f where f.course=c.id and f.state!='part') as files from courses c join classes k on k.cls=c.cls and k.user=? and k.at>? left join users o on o.id=c.owner where c.cls!='' and not exists(select 1 from members m where m.course=c.id and m.user=?) order by members desc limit 30", u.id, now() - 7 * 864e5, u.id);
  const setCls = (u, v) => { if (!v) return { cls: "", cls_name: "" }; const k = inCls(u).find((x) => x.id === String(v)); if (!k) throw err(403, "你不在这个班里，刷新一下再试"); return { cls: k.id, cls_name: k.name }; };
  function user(req) { const t = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "").trim(); const r = t.startsWith("crs_") && X.S.one("select u.*, t.at as tat from tokens t join users u on u.id=t.user where t.hash=?", hash(t)); if (!r || now() - r.tat > 14 * 864e5) throw err(401, "先登录捞捞账号"); return r; }

  // ---------- 权限 ----------
  function member(u, course) { const c = X.S.one("select c.*, m.role as mine from courses c join members m on m.course=c.id and m.user=? where c.id=?", u.id, String(course)); if (!c) throw err(404, "没有这门课，或者你还没加入"); c.boss = c.mine !== "student"; return c; }
  const boss = (c) => { if (!c.boss) throw err(403, "只有建课的人和老师能改"); return c; };
  const ofFile = (u, id) => { const f = X.S.one("select * from files where id=?", String(id)); if (!f) throw err(404, "没有这份资料"); return { f, c: member(u, f.course) }; };
  const ofPoint = (u, id) => { const p = X.S.one("select * from points where id=?", +id || 0); if (!p) throw err(404, "这个知识点不在了（资料可能重新整理过）"); const c = member(u, p.course); if (!c.boss && (p.hidden || (c.need_ok && !p.ok))) throw err(404, "老师还没发布这个知识点"); return { p, c }; };
  const ofQ = (u, id) => { const q = X.S.one("select * from questions where id=?", +id || 0); if (!q) throw err(404, "这道题不在了"); const c = member(u, q.course); if (!c.boss && (q.hidden || (c.need_ok && !q.ok)) && !X.S.all("select questions from pushes where course=?", q.course).some((x) => JSON.parse(x.questions).includes(q.id)) && !X.tasks.has(q.course, q.id)) throw err(404, "老师还没发布这道题"); return { q, c }; };

  // ---------- 声音、课件图片：地址带签名，两小时后失效 ----------
  const sign = (f, e) => crypto.createHmac("sha256", X.secret).update(f + "|" + e).digest("base64url").slice(0, 24);
  const media = (f, what) => { const e = Math.ceil(now() / 36e5) * 3600 + 7200; return `/dl/course/m/${f}/${what}?e=${e}&s=${sign(f, e)}`; };
  // 文字里的图（公式、插图）存成「〔图:资料/第几张:宽x高〕」，发出去时换成带签名的地址，收回来时再换回去
  const PIC = /〔图:([a-z0-9]{12})\/(\d{1,4}):(\d+x\d+)〕/g, unpic = (t) => String(t).replace(/〔图:\/dl\/course\/m\/([a-z0-9]{12})\/i(\d{1,4})\.jpg\?[^:〕]*:(\d+x\d+)〕/g, "〔图:$1/$2:$3〕");
  const pics = (x) => (typeof x === "string" ? (x.includes("〔图:") ? x.replace(PIC, (m, f, k, z) => `〔图:${media(f, "i" + k + ".jpg")}:${z}〕`) : x) : Array.isArray(x) ? x.map(pics) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, pics(v)])) : x);
  function sendMedia(req, res, u) {
    const m = /^\/dl\/course\/m\/([a-z0-9]{12})\/(a\.mp3|[pi]\d{1,4}\.jpg)$/.exec(u.pathname), e = +u.searchParams.get("e"), s = u.searchParams.get("s") || "", want = m && sign(m[1], e); if (!m || !(e * 1000 > now()) || s.length !== want.length || !crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want))) throw err(403, "这个地址过期了，刷新一下");
    const file = X.S.file(m[1], m[2]); let st; try { st = fs.statSync(file); } catch (x) { throw err(404, "文件不在了"); }
    const h = { "content-type": m[2].endsWith("mp3") ? "audio/mpeg" : "image/jpeg", "accept-ranges": "bytes", "cache-control": "private, max-age=7200", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "cross-origin" }, n = st.size;
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || ""); let a = 0, b = n - 1, code = 200;
    if (r && (r[1] || r[2])) { a = r[1] ? +r[1] : Math.max(0, n - +r[2]); b = r[1] && r[2] ? Math.min(n - 1, +r[2]) : n - 1; if (a > b || a >= n) { res.writeHead(416, { "content-range": `bytes */${n}` }); res.end(); return; } if (m[2] === "a.mp3") b = Math.min(b, a + 1.5e6); code = 206; h["content-range"] = `bytes ${a}-${b}/${n}`; }   // 一次最多给几分钟的声音：只听一小段，不用把整节课下完
    res.writeHead(code, { ...h, "content-length": b - a + 1 }); if (req.method === "HEAD") { res.end(); return; }
    const str = fs.createReadStream(file, { start: a, end: b }); str.on("error", () => res.destroy()); res.on("close", () => str.destroy()); str.pipe(res);
  }

  // ---------- 谁的声音讲课 ----------
  // 真人的声音要建课的人或老师选了才用；捞捞自己的声音、和这门课老师同名的声音可以直接用
  const voices = () => { try { return o.voice && env.GRID_COURSE_VOICE !== "0" ? o.voice().voices() : []; } catch (e) { return []; } };
  function voiceOf(c) { if (c.voice === "off") return null; const l = voices(); return (c.voice ? l.find((v) => v.key === c.voice) : l.find((v) => c.teacher && v.label === c.teacher) || l.find((v) => v.key === "laolao-voice")) || null; }
  const canEdit = (u, v) => !v || v.key === "laolao-voice" || ["teacher", "admin"].includes(u.role);   // 别拿真人的声音随便说话
  const hasSrc = (p) => !!X.S.one("select 1 as x from chunks where point=?", p.id);
  function listenOf(p, c) { const v = voiceOf(c), l = X.S.one("select ok, edited from lectures where point=?", p.id); if (!v) return c.boss && voices().length && c.voice !== "off" && (l || X.llm.on()) && hasSrc(p) ? { pick: true } : null; if ((!l && !X.llm.on()) || !hasSrc(p)) return null; if (c.need_ok && !c.boss && !(l && l.ok)) return null; return { label: v.label, ready: !!l, ok: l ? l.ok : 0 }; }

  // ---------- 一门课的全部（网页一次拿齐） ----------
  // 全班都一样的部分算一次大家用：课程有改动（stamp 变了）马上重算，后台慢慢写进去的最多晚 8 秒
  const CM = new Map();
  function common(c) {
    const { S } = X, h = CM.get(c.id), t = Date.now(); if (h && h.stamp === c.stamp && t - h.t < 8000) return h; const M = (q, f) => new Map(S.all(q, c.id).map((r) => [r.point, f(r)]));
    const v = { stamp: c.stamp, t, points: S.all("select * from points where course=? order by ord", c.id), emph: M("select point, sum(max(0,emph)) as e from chunks where course=? and t0 is not null and point is not null group by point", (r) => r.e), src: M("select point, sum(page is not null) as pg, sum(t0 is not null) as au from chunks where course=? and point is not null group by point", (r) => r),
      qn: M("select point, count(*) as n from questions where course=? and hidden=0 and point is not null group by point", (r) => r.n), qok: M("select point, count(*) as n from questions where course=? and hidden=0 and point is not null and ok=1 group by point", (r) => r.n), loose: S.one("select count(*) as n from questions where course=? and point is null and hidden=0", c.id).n, questions: S.one("select count(*) as n from questions where course=? and hidden=0", c.id).n };
    CM.delete(c.id); CM.set(c.id, v); if (CM.size > 300) CM.delete(CM.keys().next().value); return v;
  }
  // lite：「今天」页用，不带资料、练习、录音的清单
  function view(u, c, lite) {
    const { S } = X, seeAll = c.boss, pub = (x) => seeAll || (!x.hidden && (!c.need_ok || x.ok)), G = common(c), emph = G.emph, src = G.src, qn = c.need_ok && !seeAll ? G.qok : G.qn;
    const pushes = S.all("select * from pushes where course=? order by id desc limit 5", c.id).map((p) => ({ id: p.id, point: p.point, note: p.note, questions: JSON.parse(p.questions), at: p.at })), pushed = new Set(pushes.filter((p) => now() - p.at < 7 * 864e5).map((p) => p.point));
    const points = G.points.filter(pub).map((p) => ({ id: p.id, chapter: p.chapter, title: p.title, ok: p.ok, hidden: p.hidden, by: p.by, n: qn.get(p.id) || 0, emph: +(emph.get(p.id) || 0).toFixed(1), pushed: pushed.has(p.id) ? 1 : 0, pages: (src.get(p.id) || {}).pg || 0, clips: (src.get(p.id) || {}).au || 0 }));
    const state = {}; let did = 0; const t0 = new Date(today() + "T00:00:00+08:00").getTime(); for (const r of S.all("select * from learned where user=? and course=?", u.id, c.id)) { state[r.point] = r.state; if (r.at >= t0 && r.state === "ok") did++; }
    const cards = S.all("select k.* from cards k join questions q on q.id=k.question where k.user=? and k.course=?", u.id, c.id);
    const plan = Plan.build({ today: today(), exam: c.exam_at || "", points, state, cards, doneToday: did });
    return { course: { id: c.id, name: c.name, teacher: c.teacher, role: c.mine, boss: c.boss, exam_at: c.exam_at, exam_scope: c.exam_scope, exam_src: c.exam_src, open_upload: c.open_upload, need_ok: c.need_ok, voice: (voiceOf(c) || {}).label || "", ...(c.boss ? { cls: c.cls || "", cls_name: c.cls_name || "", voice_set: c.voice || "", voices: voices().map((v) => ({ key: v.key, label: v.label })) } : {}), invite: c.boss || !c.need_ok ? c.invite : "", members: S.one("select count(*) as n from members where course=?", c.id).n, stamp: c.stamp },
      points, state, plan, pushes, ...(lite ? {} : { tasks: X.tasks.list(u, c), lessons: X.live.list(u, c) }), wrong: cards.filter((k) => k.last_ok === 0).length, didQ: cards.length, loose: G.loose, questions: G.questions,
      files: S.all(`select id,kind,name,size,state,msg,progress,pages,secs,created,user from files where course=? and state${lite ? " in ('queued','working')" : "!='part'"} order by created desc`, c.id).map((f) => ({ ...f, mine: f.user === u.id, user: undefined, label: KIND[f.kind] })), ai: X.llm.on(), asr: X.brain.asrOn(), ocr: X.ocr.on() };
  }
  // 一个知识点：课件页、录音片段、题
  function point(u, p, c) {
    const { S } = X, pages = S.all("select c.page, c.text, c.file, f.name from chunks c join files f on f.id=c.file where c.point=? and c.page is not null order by f.created, c.page", p.id).map((r) => ({ page: r.page, name: r.name, text: clip(r.text, 1500), img: fs.existsSync(S.file(r.file, "p" + r.page + ".jpg")) ? media(r.file, "p" + r.page + ".jpg") : "" }));
    const clips = []; for (const r of S.all("select c.*, f.name, f.has_media from chunks c join files f on f.id=c.file where c.point=? and c.t0 is not null order by f.created, c.ord", p.id)) { const q = clips[clips.length - 1]; if (q && q.file === r.file && r.t0 - q.t1 < 25) { q.t1 = r.t1; q.text.push({ t: r.t0, s: r.clear ? r.text : "", e: r.emph >= 1.5 ? r.why : "" }); q.emph += Math.max(0, r.emph); } else clips.push({ file: r.file, name: r.name, t0: r.t0, t1: r.t1, emph: Math.max(0, r.emph), src: r.has_media ? media(r.file, "a.mp3") : "", text: [{ t: r.t0, s: r.clear ? r.text : "", e: r.emph >= 1.5 ? r.why : "" }] }); }
    const qs = S.all("select * from questions where point=? and (hidden=0 or ?=1) order by id", p.id, c.boss ? 1 : 0).filter((q) => c.boss || !c.need_ok || q.ok), push = S.one("select * from pushes where point=? order by id desc limit 1", p.id); if (push) for (const id of JSON.parse(push.questions)) { const q = S.one("select * from questions where id=?", id); if (q && !qs.some((x) => x.id === id)) qs.push(q); }
    return { id: p.id, course: p.course, chapter: p.chapter, title: p.title, summary: p.summary, by: p.by, ok: p.ok, hidden: p.hidden, pages, clips: clips.sort((a, b) => b.emph - a.emph || b.t1 - b.t0 - (a.t1 - a.t0)).slice(0, 12), questions: qs.map((q) => qview(u, q)), note: push ? push.note : "", listen: listenOf(p, c), state: (S.one("select state from learned where user=? and point=?", u.id, p.id) || {}).state || "" };
  }
  // 考前一页纸：每个知识点留最要紧的几行，按「对你有多要紧」打分，网页按分量挑到放得下为止
  function sheet(u, c) {
    const { S } = X, v = view(u, c, 1), by = (q, ...a) => { const m = new Map(); for (const r of S.all(q, ...a)) { if (!m.has(r.point)) m.set(r.point, []); m.get(r.point).push(r); } return m; };
    const say = by("select point, text, why, emph from chunks where course=? and t0 is not null and clear=1 and emph>=1.5 and point is not null order by emph desc", c.id), pg = by("select point, page, text from chunks where course=? and page is not null and point is not null order by page", c.id);
    const bad = by(`select q.point, q.stem, q.options, q.answer, q.solved, q.kind, k.wrong_n, k.last_ok from cards k join questions q on q.id=k.question where k.user=? and k.course=? and k.wrong_n>0 and q.hidden=0${c.need_ok && !c.boss ? " and q.ok=1" : ""} order by k.last_ok, k.wrong_n desc`, u.id, c.id);
    const L = v.points.filter((p) => !p.hidden && p.by !== "talk").map((p, i) => { const w = bad.get(p.id) || [], st = v.state[p.id] || "", raw = S.one("select summary from points where id=?", p.id).summary || ((pg.get(p.id) || [])[0] || {}).text || "", lines = raw.split("\n").map((x) => x.trim()).filter((x) => x && x !== p.title && x.length > 1);
      return { id: p.id, i, title: p.title, chapter: p.chapter, state: st, pages: (pg.get(p.id) || []).map((x) => x.page).slice(0, 4), n: p.n, text: clip(lines.join("\n"), 260), say: (say.get(p.id) || []).slice(0, 2).map((x) => ({ s: clip(x.text, 90), why: x.why })),
        wrong: w.slice(0, 2).map((q) => { const a = q.answer || q.solved, o = JSON.parse(q.options).filter((x) => a.includes(x.k)).map((x) => x.k + ". " + x.t).join("；"); return { stem: clip(q.stem, 140), answer: clip(o || a, 120), still: q.last_ok === 0 }; }), score: +(Plan.weight(p) + (st === "hard" ? 8 : st === "ok" ? -1.5 : 0) + w.reduce((m, q) => m + (q.last_ok === 0 ? 4 : 1.5), 0)).toFixed(2) }; });
    return { name: c.name, exam_at: c.exam_at, exam_scope: c.exam_scope, points: L, talk: v.points.length - L.length > 0 && !L.length ? 1 : 0 };
  }
  function qview(u, q) { const k = X.S.one("select * from cards where user=? and question=?", u.id, q.id); return { id: q.id, point: q.point, no: q.no, kind: q.kind, stem: q.stem, options: JSON.parse(q.options), by: q.by, hidden: q.hidden, ok: q.ok, graded: (q.kind === "choice" || q.kind === "multi" || q.kind === "judge") && !!(q.answer || q.solved), last: k ? k.last_ok : null, from: q.file ? (X.S.one("select name from files where id=?", q.file) || {}).name : "" }; }
  const answerOf = (q) => ({ answer: q.answer || q.solved, explain: q.explain, steps: q.steps ? JSON.parse(q.steps) : [], mine: q.answer ? "资料里给的答案" : q.solved ? "AI 解的，可能有错，和同学、老师对一下" : "" });
  function practice(u, c, mode) {
    const { S } = X, vis = `q.course=? and q.hidden=0${c.need_ok && !c.boss ? " and q.ok=1" : ""}`; let r = [];
    if (mode === "wrong") r = S.all(`select q.* from questions q join cards k on k.question=q.id and k.user=? where ${vis} and k.last_ok=0 order by k.at`, u.id, c.id);
    else if (mode === "loose") r = S.all(`select q.* from questions q where ${vis} and q.point is null order by q.id`, c.id);
    else if (mode === "mock") { const g = new Map(); for (const q of S.all(`select q.* from questions q where ${vis} order by random()`, c.id)) g.set(q.point, [...(g.get(q.point) || []), q]); const L = [...g.values()].sort(() => Math.random() - 0.5); for (let i = 0; r.length < 15 && L.some((x) => x[i]); i++) for (const x of L) if (x[i]) r.push(x[i]); r = r.slice(0, 15); }
    else { const v = view(u, c), ids = v.plan.review; r = ids.map((i) => S.one("select * from questions where id=?", i)).filter(Boolean); for (const p of [...v.plan.hard, ...v.plan.learn]) for (const q of S.all(`select q.* from questions q left join cards k on k.question=q.id and k.user=? where ${vis} and q.point=? and k.question is null order by q.id limit 4`, u.id, c.id, p)) if (!r.some((x) => x.id === q.id)) r.push(q); }
    return r.slice(0, 40).map((q) => qview(u, q));
  }
  // 讲一遍：每段话配一页课件和一串声音地址
  function lecView(u, p, c, l, v, script) {
    const pg = X.brain.lecPages(p.id), parts = JSON.parse(l.parts), base = { title: p.title, label: v.label, ok: l.ok, edited: l.edited, can: c.boss && canEdit(u, v) };
    const out = parts.map((x) => { const g = pg[x.p - 1]; return { p: x.p, say: x.say, page: g ? g.page : 0, name: g ? g.name : "", text: g ? g.text.slice(0, 900) : "", img: g && fs.existsSync(X.S.file(g.file, "p" + g.page + ".jpg")) ? media(g.file, "p" + g.page + ".jpg") : "" }; });
    if (script) return { ...base, parts: out, pages: pg.map((g, i) => ({ p: i + 1, n: g.page, name: g.name })) };
    const r = o.voice().open(parts.map((x) => x.say), v.key, "crs" + u.id); return { ...base, parts: out.map((x, i) => ({ ...x, audio: r.parts[i] })) };
  }
  // 老师页：只有合计，不带名字；不到 3 个人的不显示
  function classView(c) {
    const { S } = X, FEW = 3, pts = S.all("select id,title,chapter from points where course=? and hidden=0 order by ord", c.id), n = S.one("select count(*) as n from members where course=? and role='student'", c.id).n, week = now() - 7 * 864e5;
    const A = new Map(S.all("select q.point as p, count(distinct k.user) as u, sum(k.wrong_n) as w, sum(k.right_n) as r, count(distinct case when k.wrong_n>0 then k.user end) as wu from cards k join questions q on q.id=k.question join members m on m.course=k.course and m.user=k.user and m.role='student' where k.course=? group by q.point", c.id).map((x) => [x.p, x]));
    const H = new Map(S.all("select l.point as p, count(*) as u from learned l join members m on m.course=l.course and m.user=l.user and m.role='student' where l.course=? and l.state='hard' group by l.point", c.id).map((x) => [x.p, x.u])), Q = new Map(S.all("select a.point as p, count(distinct a.user) as u from asks a join members m on m.course=a.course and m.user=a.user and m.role='student' where a.course=? and a.at>? group by a.point", c.id, week).map((x) => [x.p, x.u]));
    const rows = pts.map((p) => { const a = A.get(p.id) || { u: 0, w: 0, r: 0, wu: 0 }, h = H.get(p.id) || 0, q = Q.get(p.id) || 0, ok = a.u >= FEW; return { id: p.id, title: p.title, chapter: p.chapter, did: ok ? a.u : 0, wrong: ok && a.wu >= 1 ? a.wu : 0, rate: ok ? Math.round((100 * a.w) / Math.max(1, a.w + a.r)) : null, hard: h >= FEW ? h : 0, asked: q >= FEW ? q : 0, few: (a.u > 0 && a.u < FEW) || (h > 0 && h < FEW) || (q > 0 && q < FEW), heat: (ok ? a.wu * (a.w / Math.max(1, a.w + a.r)) : 0) + (h >= FEW ? h * 1.2 : 0) + (q >= FEW ? q * 0.6 : 0) }; }).sort((a, b) => b.heat - a.heat);
    const act = S.one("select count(distinct user) as n from days where course=? and day>=? and user in (select user from members where course=? and role='student')", c.id, Plan.add(today(), -6), c.id).n, qs = n >= FEW && act >= FEW ? S.all("select a.q, p.title, a.grounded from asks a left join points p on p.id=a.point join members m on m.course=a.course and m.user=a.user and m.role='student' where a.course=? order by a.id desc limit 20", c.id) : [];
    return { students: n, active: act >= FEW || act === 0 ? act : null, few: FEW, rows, top: rows.filter((r) => r.heat > 0).slice(0, 3), asks: qs.sort(() => Math.random() - 0.5).map((x) => ({ q: clip(x.q, 120), title: x.title || "", found: x.grounded })), holes: qs.filter((x) => !x.grounded).length };
  }
  const beat = (u, course, n = 0) => X.S.run("insert into days(user,course,day,done) values(?,?,?,?) on conflict(user,course,day) do update set done=done+excluded.done", u.id, course, today(), n);
  const usedBytes = (course) => X.S.one("select coalesce(sum(size),0) as n from files where course=?", course).n;
  const isDay = (s) => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(s);

  // ---------- 接口 ----------
  async function api(req, res, u0, { json, body, ip }) {
    const { S, brain, llm } = X, M = req.method, P = u0.pathname.slice("/dl/course/api".length).split("/").filter(Boolean), J = (x) => json(res, 200, x == null ? { ok: true } : pics(x));
    if (M === "GET" && P[0] === "health") return J({ on: true, ai: llm.on(), asr: brain.asrOn(), ears: brain.ears().length, ocr: X.ocr.on(), voice: voices().length > 0, agent: llm.agentOn() });
    if (M === "POST" && P[0] === "login") { rate("in" + ip, 60, 60e3); return J(await login(await body(req, 8e3))); }
    const u = user(req), [a, b, c, d] = P; rate("u" + u.id, 600, 60e3);
    if (M === "POST" && a === "logout") { S.run("delete from tokens where hash=?", hash(String(req.headers.authorization).replace(/^Bearer\s+/i, "").trim())); return J(); }
    if (a === "agent") return await X.agent.api(u, M, b, c, { req, res, body, J, rate });
    if (M === "GET" && a === "me") return J({ name: u.name, role: u.role, courses: S.all("select c.*, m.role as mine from courses c join members m on m.course=c.id where m.user=? order by m.joined desc", u.id).map((x) => { x.boss = x.mine !== "student"; const v = view(u, x, 1); return { ...v.course, plan: { ...v.plan, days: undefined }, points: v.points.length, tasks: X.tasks.todo(u, x), lost: X.live.todo(u, x), names: Object.fromEntries(v.points.filter((p) => v.plan.learn.includes(p.id) || v.plan.hard.includes(p.id)).map((p) => [p.id, { t: p.title, why: Plan.why(p) }])), wrong: v.wrong, working: v.files.filter((f) => ["queued", "working"].includes(f.state)).length, push: v.pushes[0] && now() - v.pushes[0].at < 7 * 864e5 && v.state[v.pushes[0].point] !== "ok" ? v.pushes[0] : null }; }) });
    if (M === "POST" && a === "classes") { rate("cl" + u.id, 30, 600e3); await classes(u, await body(req, 8e3)); return J({ classes: inCls(u), near: near(u) }); }
    if (M === "POST" && a === "near" && b) {   // 进同班同学开放的课
      const x = near(u).find((y) => y.id === b); if (!x) { if (S.one("select 1 as x from members where course=? and user=?", b, u.id)) return J({ id: b }); throw err(404, "这门课没有开放给你的班，找建课的人要邀请链接"); }
      if (x.members >= 500) throw err(429, "这门课的人满了（500 人）"); S.run("insert or ignore into members(course,user,role,joined) values(?,?,?,?)", b, u.id, "student", now()); return J({ id: b });
    }
    if (M === "POST" && a === "courses") {
      const x = await body(req, 8e3), name = clip(x.name, 30); if (!name) throw err(400, "课程叫什么名字？"); if (S.one("select count(*) as n from courses where owner=?", u.id).n >= 20) throw err(429, "最多建 20 门课，先删掉不用的");
      const id = S.id(), t = u.role === "teacher", k = setCls(u, x.cls); S.tx(() => { S.run("insert into courses(id,name,teacher,owner,invite,need_ok,created) values(?,?,?,?,?,?,?)", id, name, clip(x.teacher, 20) || (t ? u.name : ""), u.id, S.id(8), t ? 1 : 0, now()); S.run("insert into members(course,user,role,joined) values(?,?,?,?)", id, u.id, t ? "teacher" : "owner", now()); if (k.cls) S.run("update courses set cls=?, cls_name=? where id=?", k.cls, k.cls_name, id); }); return J({ id });
    }
    if (a === "join" && b && M === "GET") { rate("jn" + ip, 40, 600e3); const x = S.one("select id,name,teacher from courses where invite=?", b); if (!x) throw err(404, "邀请码不对，或者已经换了新的"); return J({ name: x.name, teacher: x.teacher, members: S.one("select count(*) as n from members where course=?", x.id).n }); }
    if (a === "join" && b && M === "POST") { rate("jn" + ip, 400, 600e3); const x = S.one("select id from courses where invite=?", b); if (!x) throw err(404, "邀请码不对，或者已经换了新的"); if (S.one("select count(*) as n from members where course=?", x.id).n >= 500) throw err(429, "这门课的人满了（500 人）"); S.run("insert or ignore into members(course,user,role,joined) values(?,?,?,?)", x.id, u.id, "student", now()); return J({ id: x.id }); }

    if (a === "c") {
      const k = member(u, b);
      if (M === "GET" && !c) { beat(u, k.id); return J(view(u, k)); }
      if (M === "GET" && c === "files") return J({ stamp: k.stamp, files: view(u, k).files });
      if (M === "PATCH" && !c) {
        boss(k); const x = await body(req, 8e3), s = {}; if (x.name != null && clip(x.name, 30)) s.name = clip(x.name, 30); if (x.teacher != null) s.teacher = clip(x.teacher, 20); if (x.exam_at != null) { if (x.exam_at && !isDay(x.exam_at)) throw err(400, "考试日期不对"); s.exam_at = x.exam_at; s.exam_src = clip(x.exam_src, 300); } if (x.exam_scope != null) s.exam_scope = clip(x.exam_scope, 200); for (const f of ["open_upload", "need_ok"]) if (x[f] != null) s[f] = x[f] ? 1 : 0; if (x.voice != null) { if (!["", "off"].includes(x.voice) && !voices().some((v) => v.key === x.voice)) throw err(400, "没有这个声音"); s.voice = x.voice; } if (x.cls != null && x.cls !== (k.cls || "")) Object.assign(s, setCls(u, x.cls));
        const ks = Object.keys(s); if (ks.length) S.run(`update courses set ${ks.map((f) => f + "=?").join(",")}, stamp=stamp+1 where id=?`, ...ks.map((f) => s[f]), k.id); return J(view(u, member(u, b)));
      }
      if (M === "DELETE" && !c) { if (k.owner !== u.id) throw err(403, "只有建课的人能删"); const fs0 = S.all("select id from files where course=?", k.id); S.tx(() => { S.run("delete from jobs where course=?", k.id); for (const t of ["cards", "learned", "days"]) S.run(`delete from ${t} where course=?`, k.id); S.run("delete from courses where id=?", k.id); }); fs0.forEach((f) => S.drop(f.id)); return J(); }
      if (M === "POST" && c === "leave") { if (k.owner === u.id) throw err(400, "你是建课的人，不能退出；不要了就删掉这门课"); S.tx(() => { for (const t of ["cards", "learned", "days", "asks"]) S.run(`delete from ${t} where course=? and user=?`, k.id, u.id); X.tasks.leave(k.id, u.id); X.live.leave(k.id, u.id); S.run("delete from members where course=? and user=?", k.id, u.id); }); return J(); }
      if (M === "POST" && c === "invite") { boss(k); const v = S.id(8); S.run("update courses set invite=? where id=?", v, k.id); return J({ invite: v }); }
      if (M === "GET" && c === "members") { boss(k); return J({ members: S.all("select u.id, u.name, u.account, m.role from members m join users u on u.id=m.user where m.course=? order by m.role desc, m.joined", k.id).map((m) => ({ ...m, owner: m.id === k.owner, me: m.id === u.id })) }); }
      if (M === "POST" && c === "members") { boss(k); const x = await body(req, 2e3); if (+x.id === k.owner) throw err(400, "建课的人不用改"); if (x.remove) S.run("delete from members where course=? and user=?", k.id, +x.id); else if (["teacher", "student"].includes(x.role)) S.run("update members set role=? where course=? and user=?", x.role, k.id, +x.id); return J(); }
      if (M === "POST" && c === "files") return J(await newFile(u, k, await body(req, 12e6)));
      if (M === "POST" && c === "ocr") {   // 认一张照片 / 一页扫描件 → 文字，不存图
        if (!k.boss && !k.open_upload) throw err(403, "这门课只有建课的人和老师能传资料"); if (S.use(u.id, "ocr", today()) >= lim.ocr) throw err(429, `今天认了 ${lim.ocr} 张了，明天再来`);
        const img = await raw(req, 8e6), jp = img[0] === 0xff && img[1] === 0xd8, pn = img[0] === 0x89 && img[1] === 0x50; if (!jp && !pn) throw err(400, "只认 JPG、PNG 图片"); S.add(u.id, "ocr", today()); const r = await X.ocr.read(img); return J({ text: r.text, lines: r.lines, sure: r.sure || 0, turned: r.turned || 0 });
      }
      if (M === "GET" && c === "practice") return J({ questions: practice(u, k, u0.searchParams.get("m") || "today") });
      if (M === "GET" && c === "asks") return J({ asks: S.all("select id,point,q,a,cites,grounded,at from asks where course=? and user=? order by id desc limit 30", k.id, u.id).map((x) => ({ ...x, cites: cites(k, JSON.parse(x.cites)) })) });
      if (M === "POST" && c === "ask") return ask(u, k, await body(req, 8e3), res);
      if (M === "GET" && c === "class") { boss(k); return J(classView(k)); }
      if (M === "GET" && c === "sheet") return J(sheet(u, k));
      if (M === "GET" && c === "live") { rate("lv" + u.id, 60, 60e3); return J(X.live.live(u, k)); }
      if (M === "GET" && c === "lesson" && d) return J(X.live.lesson(u, k, d));
      if (c === "marks") { if (M === "POST" && !d) { beat(u, k.id); return J(X.live.mark(u, k, await body(req, 2e3))); } if (M === "PATCH" && d) { X.live.edit(u, k, d, await body(req, 2e3)); return J(); } if (M === "DELETE" && d) { X.live.drop(u, k, d); return J(); } }
      if (c === "tasks") {
        const T = X.tasks; if (M === "GET" && !d) return J({ tasks: T.list(u, k) }); if (M === "GET" && d === "pick") { boss(k); return J({ questions: T.pick(u, k, (u0.searchParams.get("p") || "").split(",").map(Number).filter(Boolean), +u0.searchParams.get("n")) }); }
        if (M === "GET") return J(T.full(u, k, d)); if (M === "POST" && d && P[4] === "read") return J(T.read(u, k, d));
        boss(k); if (M === "POST" && !d) { rate("tk" + u.id, 40, 3600e3); return J(T.give(u, k, await body(req, 2e4))); } if (M === "PATCH" && d) { T.edit(k, d, await body(req, 8e3)); return J(T.full(u, k, d)); } if (M === "DELETE" && d) { T.drop(k, d); return J(); }
      }
      if (M === "POST" && c === "push") { boss(k); const x = await body(req, 8e3), p = S.one("select id from points where id=? and course=?", +x.point || 0, k.id); if (!p) throw err(404, "没有这个知识点"); const qs = (Array.isArray(x.questions) ? x.questions : []).map(Number).filter((i) => S.one("select 1 as x from questions where id=? and course=?", i, k.id)).slice(0, 10); S.run("insert into pushes(course,user,point,note,questions,at) values(?,?,?,?,?,?)", k.id, u.id, p.id, clip(x.note, 300), JSON.stringify(qs), now()); S.run("update points set ok=1, hidden=0 where id=?", p.id); for (const i of qs) S.run("update questions set ok=1 where id=?", i); S.run("delete from learned where point=? and state='ok'", p.id); S.touch(k.id); return J(); }
      if (M === "POST" && c === "okall") { boss(k); S.run("update points set ok=1 where course=? and hidden=0", k.id); S.run("update questions set ok=1 where course=? and hidden=0", k.id); S.touch(k.id); return J(); }
      if (M === "POST" && c === "redo") { boss(k); brain.push(k.id, "match", k.id); return J(); }
    }
    if (a === "f") {
      const { f, c: k } = ofFile(u, b), mine = f.user === u.id || k.boss; if (!mine) throw err(403, "不是你传的，不能改");
      if (M === "PUT" && c === "part") return J(await part(req, f, +u0.searchParams.get("at") || 0));
      if (M === "PUT" && c === "page") { const n = +d; if (f.kind !== "slides" || !(n > 0 && n < 2000)) throw err(400, "页码不对"); const buf = await raw(req, 1.5e6); if (!(buf[0] === 0xff && buf[1] === 0xd8)) throw err(400, "页面图片不对"); if (usedBytes(k.id) + buf.length > lim.course) throw err(413, "这门课的空间满了"); const file = S.file(f.id, "p" + n + ".jpg"); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf); S.run("update files set size=size+?, has_media=1 where id=?", buf.length, f.id); return J(); }
      if (M === "PUT" && c === "pic") { const n = +d; if (f.kind === "audio" || !(n > 0 && n <= 600)) throw err(400, "图片编号不对"); const buf = await raw(req, 1.2e6); if (!(buf[0] === 0xff && buf[1] === 0xd8) && !(buf[0] === 0x89 && buf[1] === 0x50)) throw err(400, "只收 JPG、PNG"); if (usedBytes(k.id) + buf.length > lim.course) throw err(413, "这门课的空间满了"); const file = S.file(f.id, "i" + n + ".jpg"); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, buf); S.run("update files set size=size+? where id=?", buf.length, f.id); return J(); }
      if (M === "POST" && c === "done") { if (f.state !== "part") return J(); if (f.got !== f.size) throw err(409, "还没传完"); S.run("update files set state='queued', msg='排队中' where id=?", f.id); S.touch(k.id); brain.push(k.id, "audio", f.id); return J(); }
      if (M === "PATCH" && !c) { if (f.kind !== "audio") throw err(400, "只有录音能改"); X.live.began(f.id, (await body(req, 1e3)).began); S.touch(k.id); return J(); }
      if (M === "POST" && c === "again") { S.run("update files set state='queued', msg='排队中', progress=0 where id=?", f.id); S.touch(k.id); brain.push(k.id, f.kind === "audio" && f.has_media + fs.existsSync(S.file(f.id, "raw")) ? "audio" : "text", f.id); return J(); }
      if (M === "GET" && c === "text") return J({ name: f.name, chunks: S.all("select page,t0,t1,text,emph,why from chunks where file=? order by ord limit 2000", f.id) });
      if (M === "DELETE") { S.tx(() => { S.run("delete from jobs where ref=?", f.id); S.run("delete from points where file=?", f.id); S.run("delete from questions where file=?", f.id); S.run("delete from files where id=?", f.id); }); S.drop(f.id); S.touch(k.id); brain.push(k.id, "match", k.id); return J(); }
    }
    if (a === "p") {
      const { p, c: k } = ofPoint(u, b);
      if (M === "GET") return J(point(u, p, k));
      if (M === "POST" && c === "state") { const s = (await body(req, 1e3)).state; if (!["ok", "hard", ""].includes(s)) throw err(400, "不对"); if (s) S.run("insert into learned(user,point,course,state,at) values(?,?,?,?,?) on conflict(user,point) do update set state=excluded.state, at=excluded.at", u.id, p.id, k.id, s, now()); else S.run("delete from learned where user=? and point=?", u.id, p.id); beat(u, k.id, 1); return J({ plan: view(u, k).plan }); }
      if (M === "PATCH" && !c) { boss(k); const x = await body(req, 8e3), s = {}; if (clip(x.title, 60)) s.title = clip(x.title, 60); if (x.summary != null) s.summary = clip(unpic(x.summary), 1500); if (x.chapter != null) s.chapter = clip(x.chapter, 60); for (const f of ["ok", "hidden"]) if (x[f] != null) s[f] = x[f] ? 1 : 0; if (s.title || s.summary != null) s.ok = 1; const ks = Object.keys(s); if (ks.length) S.run(`update points set ${ks.map((f) => f + "=?").join(",")} where id=?`, ...ks.map((f) => s[f]), p.id); if (s.ok) S.run("update questions set ok=1 where point=? and hidden=0", p.id); S.touch(k.id); return J(point(u, S.one("select * from points where id=?", p.id), k)); }
      if (M === "POST" && c === "listen") {
        const x = await body(req, 2e3), v = voiceOf(k); if (!v) throw err(400, "这门课还没选用谁的声音讲"); if (x.fresh) boss(k); const have = S.one("select ok from lectures where point=?", p.id); if (k.need_ok && !k.boss && !(have && have.ok)) throw err(403, "老师还没确认这段讲稿");
        if (!have || x.fresh) { if (S.use(u.id, "lec", today()) >= lim.lec) throw err(429, "今天新讲的够多了，明天再来"); S.add(u.id, "lec", today()); }
        const l = await brain.lecture(p.id, !!x.fresh); if (!l) throw err(503, llm.on() ? "这次没写好讲稿，再点一次" : "AI 现在用不了，过一会儿再试"); beat(u, k.id); return J(lecView(u, p, k, l, v, !!x.script));
      }
      if (M === "PATCH" && c === "lecture") { boss(k); const x = await body(req, 20e3), l = S.one("select * from lectures where point=?", p.id); if (!l) throw err(404, "还没有讲稿"); if (Array.isArray(x.parts)) { if (!canEdit(u, voiceOf(k))) throw err(403, "用老师本人的声音讲时，讲稿只有老师账号能改，免得拿老师的声音说别的话"); const n = brain.lecPages(p.id).length, parts = x.parts.slice(0, 12).map((y) => ({ p: Math.min(n, Math.max(0, +y.p || 0)), say: brain.spoken(y.say) })).filter((y) => y.say); if (!parts.length) throw err(400, "讲稿不能是空的"); S.run("update lectures set parts=?, edited=1, ok=1 where point=?", JSON.stringify(parts), p.id); } else if (x.ok != null) S.run("update lectures set ok=? where point=?", x.ok ? 1 : 0, p.id); return J(); }
      if (M === "POST" && c === "more") { boss(k); if (S.use(u.id, "more", today()) >= 30) throw err(429, "今天出题次数到了，明天再来"); S.add(u.id, "more", today()); const ids = await brain.more(p.id); if (!ids.length) throw err(503, llm.on() ? "这次没出好，再点一次" : "AI 出题现在用不了"); return J({ questions: ids.map((i) => { const q = S.one("select * from questions where id=?", i); return { ...qview(u, q), ...answerOf(q) }; }) }); }
    }
    if (a === "q") {
      const { q, c: k } = ofQ(u, b);
      if (M === "GET") return J(qview(u, q));
      if (M === "POST" && (c === "hint" || c === "steps")) { let x = q; if (!q.hint) { if (S.use(u.id, "solve", today()) >= lim.solve) throw err(429, "今天看的讲解太多了，明天再来"); S.add(u.id, "solve", today()); x = (await brain.solve(q.id)) || q; } if (c === "hint") return J({ hint: x.hint || "", src: hintSrc(x) }); return J({ ...answerOf(x), src: hintSrc(x) }); }
      if (M === "POST" && c === "answer") {
        const x = await body(req, 4e3), right = (q.answer || q.solved).trim(); let ok = !!x.ok, graded = false;
        if (x.choice != null && right && ["choice", "multi", "judge"].includes(q.kind)) { const norm = (s) => (q.kind === "judge" ? (/^(对|√|正确)/.test(s) ? "对" : "错") : [...new Set(String(s).replace(/[^A-H]/g, ""))].sort().join("")); ok = norm(String(x.choice)) === norm(right); graded = true; }
        if (x.choice != null && !graded && x.ok == null) return J({ graded: false, ...answerOf(q), steps: [], src: hintSrc(q) });
        const old = S.one("select * from cards where user=? and question=?", u.id, q.id), nx = Plan.next(old, ok, today(), k.exam_at || "");
        S.run("insert into cards(user,question,course,box,due,right_n,wrong_n,last_ok,at) values(?,?,?,?,?,?,?,?,?) on conflict(user,question) do update set box=excluded.box, due=excluded.due, right_n=right_n+excluded.right_n, wrong_n=wrong_n+excluded.wrong_n, last_ok=excluded.last_ok, at=excluded.at", u.id, q.id, k.id, nx.box, nx.due, ok ? 1 : 0, ok ? 0 : 1, ok ? 1 : 0, now()); beat(u, k.id, 1); const task = x.task ? X.tasks.record(u, k, x.task, q.id, ok) : null;
        return J({ ok, graded, due: nx.due, ...(task ? { task } : {}), ...answerOf(q), steps: [], src: hintSrc(q) });
      }
      if (M === "PATCH") { boss(k); const x = await body(req, 2e4), s = {}; if (x.answer != null) s.answer = clip(unpic(x.answer), 4000); if (x.stem != null && clip(x.stem, 6000)) s.stem = clip(unpic(x.stem), 6000); if (x.hidden != null) s.hidden = x.hidden ? 1 : 0; if (x.point != null) { const p = +x.point ? S.one("select id from points where id=? and course=?", +x.point, k.id) : { id: null }; if (!p) throw err(400, "没有这个知识点"); s.point = p.id; s.score = 1; } s.ok = 1; const ks = Object.keys(s); S.run(`update questions set ${ks.map((f) => f + "=?").join(",")} where id=?`, ...ks.map((f) => s[f]), q.id); if (s.answer != null || s.stem) S.run("update questions set hint='', steps='', solved='' where id=?", q.id); S.touch(k.id); return J(qview(u, S.one("select * from questions where id=?", q.id))); }
    }
    throw err(404, "没有这个接口");
  }
  // 这道题对应课件哪一页、录音哪一段
  function hintSrc(q) { const { S, brain } = X; return cites({ id: q.course }, brain.near(q.course, q.stem + " " + JSON.parse(q.options).map((x) => x.t).join(" "), q.point, 4).filter((s) => s.rel > 0.12).slice(0, 2).map((s) => ({ file: s.file, name: s.name, page: s.page, t0: s.t0, t1: s.t1, text: clip(s.text, 120) }))).filter((x) => x && S); }
  const cites = (c, list) => list.map((s) => { const f = X.S.one("select has_media from files where id=?", s.file); return { ...s, src: f && f.has_media ? media(s.file, s.page ? "p" + s.page + ".jpg" : "a.mp3") : "", file: undefined, gone: !f }; });

  async function newFile(u, k, x) {
    const { S, brain } = X; if (!k.boss && !k.open_upload) throw err(403, "这门课只有建课的人和老师能传资料"); if (!KIND[x.kind]) throw err(400, "这种资料还不支持");
    if (S.one("select count(*) as n from files where course=?", k.id).n >= 400) throw err(413, "这门课的资料太多了（400 份）"); if (!x.consent) throw err(400, "先确认这些资料可以给本课的同学用");
    const st = fs.statfsSync(dir); if (st.bavail * st.bsize < lim.free) throw err(507, "服务器硬盘快满了，先删掉不用的录音"); const id = S.id(), name = clip(String(x.name || KIND[x.kind]).replace(/[\\/:*?"<>|\u0000-\u001f]/g, " "), 120);
    const add = (state, size) => S.run("insert into files(id,course,user,kind,name,size,state,msg,consent,pages,created) values(?,?,?,?,?,?,?,?,1,?,?)", id, k.id, u.id, x.kind, name, size, state, state === "part" ? "" : "排队中", Array.isArray(x.pages) ? x.pages.length : 0, now()), began = x.began ? X.live.okBegan(x.began) : null;
    if (x.kind === "audio" && Array.isArray(x.segs)) {   // 字幕、带时间的文字稿：不用转了
      const segs = x.segs.filter((s) => s && isFinite(s.t0) && s.text).slice(0, 6000); if (!segs.length) throw err(400, "没读到文字");
      S.tx(() => { add("ready", 0); segs.forEach((s, i) => { const t = clip(s.text, 600), e = T.emphasis(t); S.run("insert into chunks(course,file,ord,t0,t1,text,emph,why) values(?,?,?,?,?,?,?,?)", k.id, id, i, +s.t0, +s.t1 || +s.t0 + 10, t, e.score, e.why); }); S.run("update files set msg='', progress=1, secs=? where id=?", +segs[segs.length - 1].t1 || 0, id); if (began) X.live.began(id, began); }); S.touch(k.id); brain.push(k.id, "match", k.id, 500); return { id };
    }
    if (x.kind === "audio") { const size = +x.size || 0; if (!(size > 1000) || size > lim.audio) throw err(413, "一个录音最大 600 M，太大的先剪成几段"); if (usedBytes(k.id) + size > lim.course + lim.audio) throw err(413, "这门课的空间满了，先删掉不用的录音"); add("part", size); if (began) X.live.began(id, began); const f = S.file(id, "raw"); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ""); for (const z of S.all("select id from files where state='part' and created<?", now() - 2 * 864e5)) { S.run("delete from files where id=?", z.id); S.drop(z.id); } return { id, part: 4e6 }; }
    const pages = (Array.isArray(x.pages) ? x.pages : []).slice(0, 1500).map((p, i) => ({ page: +p.page || i + 1, text: clip(p.text, 8000).replace(/〔图:(\d{1,4}):(\d{1,4}x\d{1,4})〕/g, `〔图:${id}/$1:$2〕`).replace(/〔图:(?![a-z0-9]{12}\/)[^〕]*〕/g, "〔图〕") })); if (!pages.some((p) => p.text.length > 1)) throw err(400, "没读到文字：可能是图片或扫描件，换成能复制文字的文件");
    S.tx(() => { add("queued", 0); pages.forEach((p, i) => S.run("insert into chunks(course,file,ord,page,text) values(?,?,?,?,?)", k.id, id, i, x.kind === "questions" ? null : p.page, p.text)); }); S.touch(k.id); brain.push(k.id, "text", id, x.kind === "slides" && x.images ? 400 : 0); return { id };
  }
  const raw = (req, max) => new Promise((ok, bad) => { let n = 0; const a = []; req.on("data", (d) => { n += d.length; if (n > max) { bad(err(413, "太大了")); req.destroy(); } else a.push(d); }); req.on("end", () => ok(Buffer.concat(a))); req.on("error", bad); });
  // 断点续传：at 必须正好接在已经收到的后面；重复发同一块不会写坏
  async function part(req, f, at) {
    const { S } = X; if (f.state !== "part") throw err(409, "已经传完了"); const buf = await raw(req, 8.5e6), got = S.one("select got from files where id=?", f.id).got;
    if (at + buf.length <= got) return { got }; if (at !== got) return { got }; if (got + buf.length > f.size) throw err(400, "比说好的大"); fs.appendFileSync(S.file(f.id, "raw"), buf); S.run("update files set got=? where id=?", got + buf.length, f.id); return { got: got + buf.length };
  }
  async function ask(u, k, x, res) {
    const { S, brain } = X, q = clip(x.q, 800); if (q.length < 2) throw err(400, "想问什么？"); if (S.use(u.id, "ask", today()) >= lim.ask) throw err(429, `今天问了 ${lim.ask} 个了，明天再问`); S.add(u.id, "ask", today()); beat(u, k.id, 1);
    const p = +x.point && S.one("select id from points where id=? and course=?", +x.point, k.id), ac = new AbortController(); res.on("close", () => { if (!res.writableEnded) ac.abort(); });
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no", ...cors(res.lgOrigin) }); const send = (o) => { if (!res.destroyed) res.write("data: " + JSON.stringify(o) + "\n\n"); };
    const ping = setInterval(() => send({ ping: 1 }), 10e3);
    try { const r = await brain.answer(k.id, q, { point: p ? p.id : 0, free: !!x.free, onText: (t) => send({ t }), signal: ac.signal }); if (ac.signal.aborted) return; const near = p ? p.id : (brain.near(k.id, q, 0, 1)[0] || {}).point || null; const id = Number(S.run("insert into asks(course,user,point,q,a,cites,grounded,at) values(?,?,?,?,?,?,?,?)", k.id, u.id, near, q, r.text, JSON.stringify(r.cites), r.grounded, now()).lastInsertRowid); send({ done: { id, ...r, cites: cites(k, r.cites), point: near } }); } catch (e) { send({ error: e.status ? e.message : "没答出来，再问一次" }); if (!e.status) log("我的课答疑：" + e.message); } finally { clearInterval(ping); res.end(); }
  }

  const cors = (og) => (og ? { "access-control-allow-origin": og, vary: "Origin" } : {});
  // 是这里的地址就处理，返回 true
  async function handle(req, res, u, ctx) {
    if (!/^\/dl\/course\//.test(u.pathname)) return false;
    const og = String(req.headers.origin || ""), okOg = ORIGINS.test(og) || (o.origins && o.origins.includes(og)) ? og : ""; res.lgOrigin = okOg;
    const json = (r, code, x) => { if (r.headersSent) return r.end(); const b = Buffer.from(JSON.stringify(x)); r.writeHead(code, { "content-type": "application/json; charset=utf-8", "content-length": b.length, "cache-control": "no-store", "x-content-type-options": "nosniff", ...cors(okOg) }); r.end(b); };
    try {
      if (req.method === "OPTIONS") { res.writeHead(204, { ...cors(okOg), "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE", "access-control-allow-headers": "authorization,content-type,range", "access-control-max-age": "86400" }); res.end(); return true; }
      if (!on()) throw err(503, "「我的课」还没在服务器上开通（跑一次 course-setup.sh）"); boot();
      if (/^\/dl\/course\/m\//.test(u.pathname) && (req.method === "GET" || req.method === "HEAD")) sendMedia(req, res, u); else if (u.pathname === "/dl/course/mcp") { if (og && !okOg) throw err(403, "不接受别的网站发来的请求"); await X.agent.mcp(req, res, { json, body: ctx.body, rate }); } else await api(req, res, u, { json, body: ctx.body, ip: ctx.ip });
    } catch (e) { if (!e.status) log("我的课出错：" + (e.stack || e.message).split("\n").slice(0, 3).join(" ")); json(res, e.status || 500, { error: e.status ? e.message : /太大了|格式不对/.test(e.message) ? e.message : "服务器出了点问题，再试一次" }); }
    return true;
  }
  return { handle, stop() { if (X) { X.ocr.stop(); X.agent.stop(); X.brain.stop(); try { X.S.close(); } catch (e) {} } }, get inner() { return X; } };
}
module.exports = { create };
