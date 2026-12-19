// 我的课 · 老师布置的练习：选题、截止时间、完成情况
// 老师看到多少人做完、哪道题错得多；布置时打开了「看谁没做完」才有名单，而且只有交没交，看不到谁错了哪道
"use strict";
const { clipM } = require("./text"), FEW = 3, err = (status, message) => Object.assign(new Error(message), { status }), clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);
function create({ S, now, qview, answerOf, heat }) {
  S.db.exec(`create table if not exists tasks(id integer primary key, course text references courses(id) on delete cascade, user integer, title text, note text, points text default '[]', questions text default '[]', due text, names integer default 0, at integer);
  create index if not exists ix_tasks on tasks(course);
  create table if not exists taskdone(task integer references tasks(id) on delete cascade, user integer, question integer, ok integer, at integer, primary key(task,user,question));`);
  const ms = (d) => Date.parse(d.replace(" ", "T") + ":00+08:00"), ids = (s) => JSON.parse(s);
  const isDue = (d) => /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01]) ([01]\d|2[0-3]):[0-5]\d$/.test(d) && Number.isFinite(ms(d));
  // 题被删了、藏了就不算数，免得有人永远做不完
  const alive = (t) => ids(t.questions).filter((i) => S.one("select 1 as x from questions where id=? and course=? and hidden=0", i, t.course)), live = (t) => { const q = alive(t); return q.length ? q : [0]; };   // 0：只要求看，不用做题
  const of = (k, id) => { const t = S.one("select * from tasks where id=? and course=?", +id || 0, k.id); if (!t) throw err(404, "这份练习不在了，可能老师收回了"); return t; };
  const mineOf = (u, t, q) => { const r = new Map(S.all("select question, ok, at from taskdone where task=? and user=?", t.id, u.id).map((x) => [x.question, x])), d = q.filter((i) => r.has(i)); return { did: d.length, done: d.length === q.length, late: d.length === q.length && Math.max(...d.map((i) => r.get(i).at)) > ms(t.due), r }; };
  const people = (c) => S.all("select u.id, u.name from members m join users u on u.id=m.user where m.course=? and m.role!='teacher' order by m.joined", c);
  function stats(t, q) {   // 全班：做完几个、每道错多少（不到 3 个人做的不显示）
    const P = people(t.course), by = new Map(); for (const r of S.all("select user, question, at from taskdone where task=?", t.id)) { const a = by.get(r.user) || by.set(r.user, new Map()).get(r.user); a.set(r.question, r.at); }
    const fin = P.filter((p) => by.has(p.id) && q.every((i) => by.get(p.id).has(i))), late = fin.filter((p) => Math.max(...q.map((i) => by.get(p.id).get(i))) > ms(t.due));
    return { people: P.length, done: fin.length, late: late.length, doing: P.filter((p) => by.has(p.id)).length - fin.length, ...(t.names ? { missing: P.filter((p) => !fin.includes(p)).map((p) => p.name), lates: late.map((p) => p.name) } : {}) };
  }
  function head(u, k, t) { const q = live(t), m = mineOf(u, t, q), over = now() > ms(t.due); return { id: t.id, title: t.title, note: t.note, due: t.due, over, n: q[0] ? q.length : 0, names: t.names, at: t.at, mine: { did: m.did, done: m.done, late: m.late }, by: (S.one("select name from users where id=?", t.user) || {}).name || "", ...(k.boss ? { stats: stats(t, q) } : {}) }; }
  const list = (u, k) => S.all("select * from tasks where course=? order by due desc limit 40", k.id).map((t) => head(u, k, t));
  // 学生「今天」用：没做完、过期不超过 3 天的
  const todo = (u, k) => (k.mine === "teacher" ? [] : S.all("select * from tasks where course=? order by due", k.id).filter((t) => now() - ms(t.due) < 3 * 864e5).map((t) => { const q = live(t), m = mineOf(u, t, q); return m.done ? null : { id: t.id, title: t.title, due: t.due, over: now() > ms(t.due), left: q.length - m.did, n: q[0] ? q.length : 0 }; }).filter(Boolean).slice(0, 10));
  function full(u, k, id) {
    const t = of(k, id), q = live(t), m = mineOf(u, t, q), h = head(u, k, t), Q = q[0] ? q.map((i) => S.one("select * from questions where id=?", i)) : [];
    const out = { ...h, points: ids(t.points).map((i) => S.one("select id, title from points where id=? and course=? and hidden=0", i, k.id)).filter(Boolean), questions: Q.map((x) => ({ ...qview(u, x), did: m.r.has(x.id) ? m.r.get(x.id).ok : null })) };
    if (k.boss) { const M = new Map(S.all("select d.question as q, count(*) as n, sum(d.ok) as r from taskdone d join members m on m.course=? and m.user=d.user and m.role!='teacher' where d.task=? group by d.question", k.id, t.id).map((x) => [x.q, x])); out.few = FEW; out.rows = Q.map((x) => { const r = M.get(x.id) || { n: 0, r: 0 }, ok = r.n >= FEW; return { id: x.id, point: x.point, stem: clipM(x.stem.split("\n")[0], 110), answer: clipM(x.answer || x.solved, 80), n: ok ? r.n : 0, wrong: ok ? r.n - r.r : null }; }); }
    return out;
  }
  // 挑题：没指定知识点就挑全班卡得多的，再挑老师强调过、题多的；每个知识点轮着来，没有答案的往后放
  function pick(u, k, points, n) {
    n = Math.min(30, Math.max(1, n || 10)); const L = S.all("select * from questions where course=? and hidden=0 and point is not null order by id", k.id), H = new Map(heat(k).map((r, i) => [r.id, r.heat * 1000 - i])), E = new Map(S.all("select point, sum(max(0,emph)) as e from chunks where course=? and point is not null group by point", k.id).map((r) => [r.point, r.e]));
    const used = new Map(); for (const t of S.all("select questions from tasks where course=?", k.id)) for (const i of ids(t.questions)) used.set(i, 1); const G = new Map(); for (const q of L) { if (points.length && !points.includes(q.point)) continue; if (!G.has(q.point)) G.set(q.point, []); G.get(q.point).push(q); }
    for (const l of G.values()) l.sort((a, b) => (used.get(a.id) || 0) - (used.get(b.id) || 0) || ((b.answer || b.solved) ? 1 : 0) - ((a.answer || a.solved) ? 1 : 0) || a.id - b.id);
    const O = [...G.keys()].sort((a, b) => (H.get(b) || 0) + (E.get(b) || 0) - (H.get(a) || 0) - (E.get(a) || 0)), out = []; for (let i = 0; out.length < n && O.some((p) => G.get(p)[i]); i++) for (const p of O) if (G.get(p)[i] && out.length < n) out.push(G.get(p)[i]);
    return out.map((q) => ({ ...qview(u, q), answer: answerOf(q).answer, used: used.has(q.id) }));
  }
  function give(u, k, x) {
    const title = clip(x.title, 40); if (!title) throw err(400, "给这份练习起个名字"); const due = String(x.due || ""); if (!isDue(due)) throw err(400, "选一下截止时间"); if (ms(due) <= now()) throw err(400, "截止时间已经过了，往后改一改"); if (ms(due) > now() + 200 * 864e5) throw err(400, "截止时间太远了");
    const uniq = (a) => [...new Set((Array.isArray(a) ? a : []).map(Number))], Q = uniq(x.questions).filter((i) => S.one("select 1 as x from questions where id=? and course=? and hidden=0", i, k.id)), P = uniq(x.points).filter((i) => S.one("select 1 as x from points where id=? and course=? and hidden=0", i, k.id)).slice(0, 30);
    if (Q.length > 50) throw err(400, "一次最多 50 道题"); if (!Q.length && !P.length) throw err(400, "至少选一道题，或者一个要看的知识点"); if (S.one("select count(*) as n from tasks where course=?", k.id).n >= 200) throw err(429, "布置得太多了，先删掉旧的");
    if (x.names && !["teacher", "admin"].includes(u.role)) throw err(403, "只有老师账号能看谁没做完"); let id;
    S.tx(() => { id = Number(S.run("insert into tasks(course,user,title,note,points,questions,due,names,at) values(?,?,?,?,?,?,?,?,?)", k.id, u.id, title, clip(x.note, 300), JSON.stringify(P), JSON.stringify(Q), due, x.names ? 1 : 0, now()).lastInsertRowid); for (const i of Q) S.run("update questions set ok=1 where id=?", i); for (const i of P) S.run("update points set ok=1 where id=?", i); S.touch(k.id); }); return { id };
  }
  function edit(k, id, x) { const t = of(k, id); if (x.due != null) { if (!isDue(String(x.due))) throw err(400, "截止时间不对"); S.run("update tasks set due=? where id=?", x.due, t.id); } if (x.title != null && clip(x.title, 40)) S.run("update tasks set title=? where id=?", clip(x.title, 40), t.id); if (x.note != null) S.run("update tasks set note=? where id=?", clip(x.note, 300), t.id); if (x.names === 0 || x.names === false) S.run("update tasks set names=0 where id=?", t.id); S.touch(k.id); }   // 名单只能关，不能做到一半再打开
  const drop = (k, id) => { const t = of(k, id); S.run("delete from tasks where id=?", t.id); S.touch(k.id); };
  // 记第一次做的对错，重做不改
  function record(u, k, id, q, ok) { const t = S.one("select * from tasks where id=? and course=?", +id || 0, k.id); if (!t || !live(t).includes(q)) return null; S.run("insert or ignore into taskdone(task,user,question,ok,at) values(?,?,?,?,?)", t.id, u.id, q, ok ? 1 : 0, now()); const m = mineOf(u, t, live(t)); return { did: m.did, done: m.done, late: m.late }; }
  const read = (u, k, id) => { const t = of(k, id); if (live(t)[0]) throw err(400, "这份练习有题，做完才算"); return record(u, k, id, 0, true); };
  const has = (course, q) => S.all("select questions from tasks where course=?", course).some((t) => ids(t.questions).includes(q));
  return { list, todo, full, pick, give, edit, drop, record, read, has, leave: (course, user) => S.run("delete from taskdone where user=? and task in (select id from tasks where course=?)", user, course) };
}
module.exports = { create };
