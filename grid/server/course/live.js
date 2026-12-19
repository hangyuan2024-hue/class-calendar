// 我的课 · 课中：同学上课时点「这里没听懂」「老师说重点」，下课后按时间对到录音里老师那句话和知识点
// 老师只看得到某几分钟有多少人没跟上（不到 3 个人的不显示），看不到是谁
"use strict";
const FEW = 3, H = 36e5, err = (status, message) => Object.assign(new Error(message), { status }), clip = (s, n) => String(s == null ? "" : s).trim().slice(0, n);
function create({ S, now, media }) {
  S.db.exec(`create table if not exists marks(id integer primary key, course text references courses(id) on delete cascade, user integer, at integer, kind text, note text default '', cleared integer default 0);
  create index if not exists ix_marks on marks(course,at);`);
  try { S.db.exec("alter table files add column began integer"); } catch (e) { if (!/duplicate/i.test(e.message)) throw e; }
  const KIND = ["lost", "key"], okBegan = (b) => (Number.isFinite(+b) && +b > now() - 400 * 24 * H && +b < now() + H ? Math.round(+b) : null);
  const seesPoint = (k, id) => { if (!id) return null; const p = S.one("select id, title, ok, hidden from points where id=?", id); return p && (k.boss || (!p.hidden && (!k.need_ok || p.ok))) ? p : null; };
  // 网页报「多少秒以前」，不报几点：手机时钟不准、断网后补传都不影响
  function mark(u, k, x) {
    if (!KIND.includes(x.kind)) throw err(400, "不对"); const ago = Math.max(0, Math.min(6 * 3600, +x.ago || 0)), at = now() - ago * 1000;
    const near = S.one("select * from marks where course=? and user=? and kind=? and abs(at-?)<15000", k.id, u.id, x.kind, at); if (near) { if (x.note) S.run("update marks set note=? where id=?", clip(x.note, 100), near.id); return { id: near.id, at: near.at, same: true }; }   // 连点几下算一次
    if (S.one("select count(*) as n from marks where course=? and user=? and at>?", k.id, u.id, now() - 12 * H).n >= 120) throw err(429, "今天标得够多了"); return { id: Number(S.run("insert into marks(course,user,at,kind,note) values(?,?,?,?,?)", k.id, u.id, at, x.kind, clip(x.note, 100)).lastInsertRowid), at };
  }
  const own = (u, k, id) => { const m = S.one("select * from marks where id=? and course=? and user=?", +id || 0, k.id, u.id); if (!m) throw err(404, "这个标记不在了"); return m; };
  function edit(u, k, id, x) { const m = own(u, k, id); if (x.note != null) S.run("update marks set note=? where id=?", clip(x.note, 100), m.id); if (x.cleared != null) S.run("update marks set cleared=? where id=?", x.cleared ? 1 : 0, m.id); }
  const drop = (u, k, id) => S.run("delete from marks where id=?", own(u, k, id).id);
  // 一堆标记 → 每 30 秒一格，数人（不是数次数）
  function bins(L, t0, step, n) { const b = Array.from({ length: n }, () => new Set()); for (const m of L) { const i = Math.floor((m.at - t0) / step); if (i >= 0 && i < n) b[i].add(m.user); } return b.map((s) => s.size); }
  const lostIn = (c, a, b) => S.all("select m.user, m.at from marks m join members x on x.course=m.course and x.user=m.user where m.course=? and m.kind='lost' and m.at>=? and m.at<=? order by m.at", c, a, b);
  function live(u, k) {
    const t = now(), mine = S.all("select id, at, kind, note from marks where course=? and user=? and at>? order by at desc", k.id, u.id, t - 5 * H).map((m) => ({ ...m, ago: Math.round((t - m.at) / 1000) })), out = { mine, now: t };
    if (k.boss) { const L = lostIn(k.id, t - 60 * 60e3, t), r = new Set(L.filter((m) => m.at > t - 3 * 60e3).map((m) => m.user)).size; out.few = FEW; out.recent = r >= FEW ? r : 0; out.bars = bins(L, t - 60 * 60e3, 2 * 60e3, 30).map((n) => (n >= FEW ? n : 0)); out.people = S.one("select count(*) as n from members where course=? and role!='teacher'", k.id).n; }
    return out;
  }

  // ---------- 下课后：时间 → 录音里那句话 → 知识点 ----------
  const segsOf = (f) => S.all("select t0, t1, case when clear=1 then text else '' end as text, point, emph, why from chunks where file=? and t0 is not null order by ord", f);
  function around(G, t) { const L = G.filter((g) => g.t1 > t - 40 && g.t0 < t + 5), n = new Map(); for (const g of L) if (g.point) n.set(g.point, (n.get(g.point) || 0) + Math.min(g.t1, t + 5) - Math.max(g.t0, t - 40)); const p = [...n].sort((a, b) => b[1] - a[1])[0]; return { segs: L, point: p ? p[0] : null }; }   // 没听懂的，多半是刚刚讲过的那几句
  const lessonsOf = (k) => S.all("select id, name, secs, began, created, state, has_media, user from files where course=? and kind='audio' and state!='part' order by coalesce(began,created) desc limit 60", k.id);
  const fits = (f, at) => f.began && at >= f.began - 60e3 && at <= f.began + (f.secs || 0) * 1000 + 60e3;
  const list = (u, k) => { const M = S.all("select at from marks where course=? and user=? and kind='lost' and cleared=0", k.id, u.id); return lessonsOf(k).map((f) => ({ id: f.id, name: f.name, secs: f.secs, began: f.began, state: f.state, lost: M.filter((m) => fits(f, m.at)).length })); };
  // 「今天」用：最近一周标过、已经对上录音、还没弄懂的
  function todo(u, k) { const M = S.all("select at from marks where course=? and user=? and kind='lost' and cleared=0 and at>?", k.id, u.id, now() - 7 * 24 * H); if (!M.length) return null; for (const f of lessonsOf(k)) { const n = f.state === "ready" ? M.filter((m) => fits(f, m.at)).length : 0; if (n) return { file: f.id, n }; } return null; }
  function lesson(u, k, id) {
    const f = S.one("select * from files where id=? and course=? and kind='audio'", String(id), k.id); if (!f) throw err(404, "这节课的录音不在了"); const G = segsOf(f.id), src = f.has_media ? media(f.id, "a.mp3") : "", sees = new Map(), see = (p) => (sees.has(p) ? sees : sees.set(p, seesPoint(k, p))).get(p), open = (g) => !k.need_ok || k.boss || !!see(g.point);
    const T = []; for (const g of G) { const p = see(g.point), q = T[T.length - 1]; if (!p) continue; if (q && q.point === p.id) q.t1 = g.t1; else T.push({ point: p.id, title: p.title, t0: g.t0, t1: g.t1, emph: [] }); if (g.emph >= 1.5) T[T.length - 1].emph.push({ t: g.t0, s: clip(g.text, 200), why: g.why }); }
    const M = []; for (const t of T) { const q = M[M.length - 1]; if (q && t.t1 - t.t0 < 25 && !t.emph.length && q.point !== t.point) { q.t1 = t.t1; continue; } if (q && q.point === t.point) { q.t1 = t.t1; q.emph.push(...t.emph); } else M.push({ ...t, emph: t.emph.slice() }); }   // 一句带过的不单独列
    const at = (ms) => { const t = Math.max(0, (ms - f.began) / 1000), a = around(G, t), p = see(a.point); return { t: Math.round(t), from: Math.max(0, Math.round(a.segs[0] ? Math.min(a.segs[0].t0, t - 20) : t - 40)), say: clip(a.segs.filter((g) => g.text && open(g)).map((g) => g.text).join(" "), 400), point: p ? { id: p.id, title: p.title } : null }; };
    const out = { id: f.id, name: f.name, secs: f.secs, began: f.began, state: f.state, msg: f.msg, src, can: f.user === u.id || k.boss, topics: M, marks: f.began ? S.all("select * from marks where course=? and user=? and at between ? and ? order by at", k.id, u.id, f.began - 60e3, f.began + f.secs * 1000 + 60e3).map((m) => ({ id: m.id, kind: m.kind, note: m.note, cleared: m.cleared, ...at(m.at) })) : [] };
    if (k.boss && f.began) { const L = lostIn(k.id, f.began - 60e3, f.began + f.secs * 1000 + 60e3), hot = []; for (let i = 0; i < L.length; ) { const w = L.filter((m) => m.at >= L[i].at && m.at < L[i].at + 90e3), n = new Set(w.map((m) => m.user)).size; if (n >= FEW) { hot.push({ n, ...at(w[Math.floor(w.length / 2)].at) }); i += w.length; } else i++; } out.hot = hot.sort((a, b) => b.n - a.n).slice(0, 6); out.few = FEW; out.people = S.one("select count(*) as n from members where course=? and role!='teacher'", k.id).n; }
    return out;
  }
  const began = (id, b) => { const v = b == null || b === "" ? null : okBegan(b); if (b && v == null) throw err(400, "录音开始时间不对"); S.run("update files set began=? where id=?", v, id); };
  return { mark, edit, drop, live, list, todo, lesson, began, okBegan, leave: (course, user) => S.run("delete from marks where course=? and user=?", course, user) };
}
module.exports = { create };
