// 捞捞课程表账号接入调度中心：老师用课程表的账号登录捞小智，就能用云端做形象（不用先加入捞捞算力、不用邀请码）
//   · 课程表的账号在课程表的数据库（Supabase）里：调度中心拿老师登录后的凭证，问课程表数据库「这是谁、是什么身份」
//     （GET /auth/v1/user 认人；GET /rest/v1/profiles 看 role，用的是老师自己的凭证，只能看到自己那一行）
//   · 只认 role = teacher / admin / tester（老师、网站管理员、测试员）；学生账号说清楚「只给老师用」
//   · 认过以后发一张调度中心自己的口令（cal_ 开头，只存哈希），之后捞小智拿它调云端做形象；课程表的密码、凭证调度中心都不留
//   · 每 7 天要重新认一次（老师换了身份、账号被停用就跟着失效）；管理员在控制中心能看到谁登录过、能停用
//   课程表数据库的地址、匿名密钥（公开的，网站 config.js 里就有）可以用 CAL_SB_URL、CAL_SB_ANON 改
"use strict";
const crypto = require("crypto");

const SB_URL = "https://br-brave-deer-5873ae6f.supabase2.aidap-global.cn-beijing.volces.com";
const SB_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjMzNzEwOTUyNjksInJvbGUiOiJhbm9uIn0.WaD9_FSQy0vUU7Vi6H-PtzC-kTU8wNvE5R9yVJU5Mhk";
const ROLES = { teacher: "老师", admin: "管理员", tester: "测试员" };
const ID0 = 1e9;   // 课程表账号在调度中心里的编号从 10 亿开始，和电脑的编号分开（限额、任务按这个记）
const hash = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");

function create({ db, env = process.env, fetchFn = fetch, now = Date.now, ttlDays = 7, log = () => {} }) {
  db.exec("create table if not exists cal_users(id integer primary key, uid text unique, account text, name text, role text, token_hash text, created integer, verified integer, disabled integer default 0)");
  const sb = (env.CAL_SB_URL || SB_URL).replace(/\/+$/, ""), anon = env.CAL_SB_ANON || SB_ANON;
  async function ask(p, tok) {
    let r;
    try { r = await fetchFn(sb + p, { headers: { apikey: anon, authorization: "Bearer " + tok }, signal: AbortSignal.timeout(15000) }); }
    catch (e) { throw new Error("连不上捞捞课程表的数据库：" + e.message); }
    if (r.status === 401 || r.status === 403) throw new Error("课程表的登录已经失效了，重新登录一次");
    if (!r.ok) throw new Error("课程表的数据库出错了（" + r.status + "）");
    return r.json();
  }
  // 拿老师在课程表登录后的凭证（access_token）换一张调度中心的口令
  async function login(b = {}) {
    const tok = String(b.access_token || "");
    if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok)) throw new Error("没拿到课程表的登录凭证");
    const u = await ask("/auth/v1/user", tok);
    if (!u || !u.id) throw new Error("课程表没认出这个账号");
    const rows = await ask(`/rest/v1/profiles?id=eq.${encodeURIComponent(u.id)}&select=id,account,display_name,role`, tok);
    const p = Array.isArray(rows) ? rows[0] : null;
    if (!p) throw new Error("课程表里没有这个账号的资料");
    if (!ROLES[p.role]) throw new Error("云端做形象现在只给老师用：这个账号在捞捞课程表里不是老师、管理员或测试员（学生请找老师，或者用邀请码加入捞捞）");
    const old = db.prepare("select * from cal_users where uid=?").get(u.id);
    if (old && old.disabled) throw new Error("这个账号被管理员停用了云端做形象");
    const token = "cal_" + crypto.randomBytes(24).toString("base64url");
    const name = String(p.display_name || p.account || "老师").slice(0, 30), account = String(p.account || "").slice(0, 40);
    if (old) db.prepare("update cal_users set account=?, name=?, role=?, token_hash=?, verified=? where id=?").run(account, name, p.role, hash(token), now(), old.id);
    else db.prepare("insert into cal_users(uid,account,name,role,token_hash,created,verified) values(?,?,?,?,?,?,?)").run(u.id, account, name, p.role, hash(token), now(), now());
    log(`课程表账号登录：${name}（${account}，${ROLES[p.role]}）`);
    return { token, account, name, role: p.role, roleName: ROLES[p.role] };
  }
  // 调度中心口令 → 「这个人」（形状和电脑差不多：id、member_name、role；cal: true 表示是课程表账号）
  function auth(token) {
    if (!token || !String(token).startsWith("cal_")) return null;
    const r = db.prepare("select * from cal_users where token_hash=?").get(hash(token));
    if (!r || r.disabled || !ROLES[r.role]) return null;
    if (now() - r.verified > ttlDays * 86400e3) return null;   // 太久没重新认：要重新登录（身份可能变了）
    return { id: ID0 + r.id, cal: true, uid: r.uid, account: r.account, member_name: r.name, role: r.role === "admin" ? "admin" : "teacher", calRole: r.role };
  }
  function logout(dev) { if (dev && dev.cal) db.prepare("update cal_users set token_hash=null where id=?").run(dev.id - ID0); return { ok: true }; }
  const list = () => db.prepare("select id, account, name, role, created, verified, disabled from cal_users order by verified desc limit 300").all();
  function disable(b = {}) { db.prepare("update cal_users set disabled=?, token_hash=case when ? then null else token_hash end where id=?").run(b.disabled ? 1 : 0, b.disabled ? 1 : 0, +b.id); return { ok: true }; }
  return { login, auth, logout, list, disable, sb, ID0 };
}

module.exports = { create, SB_URL, SB_ANON, ROLES };
