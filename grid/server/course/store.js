// 我的课 · 存东西（SQLite 一个文件 + 一个文件夹），和调度中心的数据分开放：<数据文件夹>/course/
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");
function open(dir) {
  fs.mkdirSync(path.join(dir, "files"), { recursive: true });
  const db = new DatabaseSync(path.join(dir, "course.db"));
  db.exec(`pragma journal_mode=wal; pragma synchronous=normal; pragma foreign_keys=on; pragma busy_timeout=4000;
  create table if not exists users(id integer primary key, uid text unique, account text, name text, role text, seen integer);
  create table if not exists tokens(hash text primary key, user integer references users(id) on delete cascade, at integer);
  create table if not exists courses(id text primary key, name text, teacher text, owner integer, invite text unique, exam_at text, exam_scope text, exam_src text, open_upload integer default 0, need_ok integer default 0, created integer, stamp integer default 0);
  create table if not exists members(course text references courses(id) on delete cascade, user integer, role text, joined integer, primary key(course,user));
  create table if not exists files(id text primary key, course text references courses(id) on delete cascade, user integer, kind text, name text, size integer, got integer default 0, state text, msg text default '', progress real default 0, pages integer default 0, secs real default 0, has_media integer default 0, consent integer default 0, created integer);
  create table if not exists chunks(id integer primary key, course text references courses(id) on delete cascade, file text references files(id) on delete cascade, ord integer, page integer, t0 real, t1 real, text text, point integer, emph real default 0, why text default '');
  create index if not exists ix_chunks on chunks(course,file,ord);
  create table if not exists points(id integer primary key, course text references courses(id) on delete cascade, file text, ord real, chapter text, title text, summary text, ok integer default 0, by text, hidden integer default 0);
  create table if not exists questions(id integer primary key, course text references courses(id) on delete cascade, file text, point integer, no integer, kind text, stem text, options text default '[]', answer text default '', explain text default '', hint text default '', steps text default '', solved text default '', ok integer default 0, by text, score real default 0, hidden integer default 0);
  create index if not exists ix_q on questions(course,point);
  create table if not exists cards(user integer, question integer references questions(id) on delete cascade, course text, box integer default 0, due text, right_n integer default 0, wrong_n integer default 0, last_ok integer, at integer, primary key(user,question));
  create table if not exists learned(user integer, point integer references points(id) on delete cascade, course text, state text, at integer, primary key(user,point));
  create table if not exists asks(id integer primary key, course text references courses(id) on delete cascade, user integer, point integer, q text, a text, cites text, grounded integer, at integer);
  create table if not exists pushes(id integer primary key, course text references courses(id) on delete cascade, user integer, point integer, note text, questions text, at integer);
  create table if not exists days(user integer, course text, day text, done integer default 0, primary key(user,course,day));
  create table if not exists usage(day text, user integer, k text, n integer, primary key(day,user,k));
  create table if not exists jobs(id integer primary key, course text, kind text, ref text, state text default 'wait', tries integer default 0, at integer, unique(kind,ref,state));`);
  // 后来加的
  try { db.exec("alter table courses add column voice text default ''"); } catch (e) { if (!/duplicate/i.test(e.message)) throw e; }
  for (const q of ["cls text default ''", "cls_name text default ''"]) try { db.exec("alter table courses add column " + q); } catch (e) { if (!/duplicate/i.test(e.message)) throw e; }
  db.exec("create table if not exists classes(user integer, cls text, name text, at integer, primary key(user,cls)); create index if not exists ix_cls on courses(cls)");   // 谁在哪个班（捞捞课程表的班级，账号服务器说了算）
  db.exec("create table if not exists lectures(point integer primary key references points(id) on delete cascade, sig text, parts text, ok integer default 0, edited integer default 0, at integer)");
  // 录音校对：raw 第二遍听到的，alt 第一遍听到的，conf 两遍对得上多少，clear 听清了没（没听清的不进知识点、不进考前一页纸）
  for (const q of ["chunks add column raw text", "chunks add column alt text", "chunks add column conf real", "chunks add column clear integer default 1", "files add column heard text", "files add column fixsig text", "files add column fixn integer default 0", "files add column outsig text"]) try { db.exec("alter table " + q); } catch (e) { if (!/duplicate/i.test(e.message)) throw e; }
  const cache = new Map(), st = (q) => cache.get(q) || (cache.set(q, db.prepare(q)), cache.get(q));
  const S = {
    db, dir, all: (q, ...a) => st(q).all(...a), one: (q, ...a) => st(q).get(...a), run: (q, ...a) => st(q).run(...a),
    tx(f) { db.exec("begin immediate"); try { const r = f(); db.exec("commit"); return r; } catch (e) { db.exec("rollback"); throw e; } },
    id: (n = 12) => { const a = "abcdefghjkmnpqrstuvwxyz23456789"; let s = ""; while (s.length < n) for (const b of crypto.randomBytes(n)) if (b < 248 && s.length < n) s += a[b % 31]; return s; },
    file: (id, what) => path.join(dir, "files", id.slice(0, 2), id, what),
    drop(id) { fs.rmSync(path.join(dir, "files", id.slice(0, 2), id), { recursive: true, force: true }); },
    touch: (course) => S.run("update courses set stamp=stamp+1 where id=?", course),
    use(user, k, day) { return (S.one("select n from usage where day=? and user=? and k=?", day, user, k) || { n: 0 }).n; },
    add(user, k, day, n = 1) { S.run("insert into usage(day,user,k,n) values(?,?,?,?) on conflict(day,user,k) do update set n=n+excluded.n", day, user, k, n); },
    close: () => db.close(),
  };
  return S;
}
module.exports = { open };
