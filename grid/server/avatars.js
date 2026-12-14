// 捞捞 · 大家分享的形象：老师在捞小智里做好 / 导入的 3D 形象（avatar.glb）分享到捞捞，加入了捞捞的其他电脑一键下载、直接换上
//   · 分享要勾授权：形象里的人是本人，或者已经得到本人同意给捞捞里的其他人用（授权时间、哪台电脑记下来）
//   · 每个形象带着「配哪个声音」（捞小智 / 赵老师……公开的演说人；老师自己的录音不跟着走——录音只在本机）
//   · 两步传：先登记拿一个上传地址（直传存储，不经过调度中心），传完再说「好了」；存储里看得到文件才算分享出去
//   · 分享的人能撤回；管理员在控制中心能下架。存储里的文件撤回 / 下架时不删（只是不再列出、不再给下载地址），省得误删
"use strict";
const crypto = require("crypto");

const MAX = 200e6, PER_DEV = 20;
const clean = (n) => String(n || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 24);
const VOICE = /^(laolao-voice|speaker-[\w-]{1,40})$/;

function create({ db, store, exists, now = Date.now }) {
  db.exec("create table if not exists avatars(id text primary key, device_id integer, member text, name text, voice text, size integer, sha256 text, key text, state text, consent integer, at integer, gone integer)");
  const row = (id) => db.prepare("select * from avatars where id=?").get(String(id || ""));
  const pub = (r, dev) => ({ id: r.id, name: r.name, voice: r.voice || "laolao-voice", size: r.size, by: r.member || "", at: r.at, mine: !!(dev && r.device_id === dev.id) });
  function share(dev, b = {}) {
    if (b.consent !== true) throw new Error("要先勾选授权：形象里的人是本人，或者已经得到本人同意给捞捞里的其他人用");
    const name = clean(b.name); if (!name) throw new Error("形象要有个名字");
    const size = +b.size; if (!(size > 12 && size <= MAX)) throw new Error("模型大小不对（最大 200MB）");
    const sha = String(b.sha256 || "").toLowerCase(); if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error("缺校验码");
    const voice = VOICE.test(String(b.voice || "")) ? String(b.voice) : "laolao-voice";
    const n = db.prepare("select count(*) n from avatars where device_id=? and gone is null").get(dev.id).n;
    if (n >= PER_DEV) throw new Error(`这台电脑已经分享了 ${n} 个形象：先撤回几个不用的`);
    // 同一台电脑同一个模型再分享：还是原来那条（改名字、改声音），不重复
    const same = db.prepare("select * from avatars where device_id=? and sha256=? and gone is null").get(dev.id, sha);
    if (same && same.state === "ready") { db.prepare("update avatars set name=?, voice=?, at=? where id=?").run(name, voice, now(), same.id); return { id: same.id, done: true }; }
    const id = same ? same.id : "av" + now().toString(36) + crypto.randomBytes(3).toString("hex");
    const key = `shared/avatars/${id}.glb`;
    if (same) db.prepare("update avatars set name=?, voice=?, size=?, at=? where id=?").run(name, voice, size, now(), id);
    else db.prepare("insert into avatars(id,device_id,member,name,voice,size,sha256,key,state,consent,at) values(?,?,?,?,?,?,?,?,?,?,?)").run(id, dev.id, String(dev.member_name || "").slice(0, 30), name, voice, size, sha, key, "uploading", now(), now());
    return { id, url: store.url("PUT", key, 3600) };
  }
  async function done(dev, b = {}) {
    const r = row(b.id); if (!r || r.device_id !== dev.id || r.gone) throw new Error("没有这个分享");
    if (r.state === "ready") return { ok: true };
    if (!(await exists(r.key))) throw new Error("存储里还看不到这个文件（没传完？）：再传一次");
    db.prepare("update avatars set state='ready', at=? where id=?").run(now(), r.id);
    return { ok: true };
  }
  const list = (dev) => db.prepare("select * from avatars where state='ready' and gone is null order by at desc limit 200").all().map((r) => pub(r, dev));
  function get(dev, b = {}) {
    const r = row(b.id); if (!r || r.state !== "ready" || r.gone) throw new Error("这个形象已经撤回了");
    return { ...pub(r, dev), sha256: r.sha256, url: store.url("GET", r.key, 3600) };
  }
  function unshare(dev, b = {}, admin = false) {
    const r = row(b.id); if (!r || r.gone) throw new Error("没有这个分享");
    if (!admin && r.device_id !== dev.id) throw new Error("只有分享的那台电脑能撤回");
    db.prepare("update avatars set gone=? where id=?").run(now(), r.id);
    return { ok: true };
  }
  const all = () => db.prepare("select * from avatars order by at desc limit 500").all().map((r) => ({ ...pub(r), device: r.device_id, state: r.gone ? "已撤回" : r.state === "ready" ? "已分享" : "没传完", consentAt: r.consent }));
  return { share, done, list, get, unshare, all };
}

module.exports = { create, MAX };
