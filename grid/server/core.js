// 捞捞算力 · 调度中心的核心：成员、电脑、邀请、任务、租约、存档、审核、积分。全部存在一个 SQLite 文件里，重启就恢复。
// 三种分法：
//   map     拆成很多小任务，谁空谁领（生成数据、跑评测）
//   relay   接力训练：一次只跑一段，每隔几分钟存一次档；这台停了，下一台从最近的存档接着算
//   diloco  多台一起训：每一轮各自从同一个存档算一段，交上来的合并成下一轮的存档；掉线的不等，回来再加入
//   record  人工任务（录表情）：成员在软件里自己领
// 租约：领到任务的电脑要定时报平安（续约）；过期没报，任务回到队列，转给别的电脑。
"use strict";
const crypto = require("crypto");
const { DatabaseSync } = require("node:sqlite");

const LEASE_MS = 120000;
const MAX_ATTEMPTS = 5;   // 出错几次放一边
const ENV_ERR = /出错：(装不上：|这台电脑还没装好|这台电脑的客户端太旧)/;   // 是那台电脑自己的环境问题，不算任务失败
const MAX_LOST = 30;      // 掉线几次放一边
const AGING_MS = 3600000, AGING_MAX = 10;   // 训练等久了自动升优先级：每等一小时 +1，最多 +10
// 报错自动归类：[类别, 认法, 叫法, 已知问题怎么处理]
//   release：不是任务本身的错（换台电脑、过一会儿就好）→ 任务交给别人、不算失败次数；但同一个任务这样来回超过 8 次就照常算（比如下载地址真的坏了）
const ERR_KINDS = [
  ["old", /客户端太旧|更新客户端以后/, "客户端太旧", "release"],
  ["env", /装不上：|这台电脑还没装好|No module named|pip/i, "环境没装好", "release"],
  ["vram", /显存|out of memory|OutOfMemory|CUDA_ERROR_OUT_OF_MEMORY/i, "显存不够", "release"],
  ["gpu", /CUDA|cuBLAS|CUBLAS|cudnn|NVML|显卡出错|no kernel image/i, "显卡出错", "release"],
  ["killed", /被系统结束|0x40010004|0xC000013A|1073807364|3221225786|-1073741510/i, "被系统结束（关机、睡眠、关窗口）", "release"],
  ["disk", /ENOSPC|No space left|磁盘.*(满|不够)|空间不够/i, "磁盘满了", "release"],
  ["net", /下载|download|timed? ?out|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|socket hang up|HTTP Error 5\d\d|下不来|下不动|连不上/i, "网络 / 下载", "release"],
  ["slow", /慢得不正常/, "这台电脑太慢", "release"],
  ["data", /数据|JSON|考卷|资料|没拿到/, "数据问题", null],
];
function classifyError(msg) {
  const m = String(msg || "");
  for (const [k, re, name, act] of ERR_KINDS) if (re.test(m)) return { kind: k, name, act };
  return { kind: "other", name: "其他", act: null };
}
const now = () => Date.now();
const J = (s, d = null) => { try { return s == null ? d : JSON.parse(s); } catch (e) { return d; } };
const S = (o) => JSON.stringify(o == null ? null : o);
const hash = (t) => crypto.createHash("sha256").update(String(t)).digest("hex");
const rid = (n = 12) => crypto.randomBytes(n).toString("base64url");

const SCHEMA = `
create table if not exists kv(k text primary key, v text);
create table if not exists members(id integer primary key, name text not null, role text not null default 'member', created integer, points real not null default 0, reviews integer not null default 0, secs real not null default 0, disabled integer not null default 0);
create table if not exists devices(id integer primary key, member_id integer not null, name text, token_hash text unique, info text, state text, policy text, last_seen integer, task_id integer, secs real not null default 0, tasks integer not null default 0, disabled integer not null default 0, created integer, live text);
create table if not exists invites(code text primary key, role text, note text, created integer, expires integer, uses integer not null default 0, max_uses integer not null default 1);
create table if not exists recipes(id text primary key, name text, key text, sig text, meta text, created integer);
create table if not exists stages(id integer primary key, name text, sort integer, note text);
create table if not exists jobs(id integer primary key, name text, stage_id integer, kind text, recipe_id text, params text, req text, state text, priority integer not null default 0, created integer, finished integer, done integer not null default 0, total integer not null default 0, meta text, note text);
create table if not exists tasks(id integer primary key, job_id integer not null, kind text not null default 'run', seq integer, round integer, input text, state text not null default 'queued', attempts integer not null default 0, errors integer not null default 0, lost integer not null default 0, device_id integer, member_id integer, lease_until integer, started integer, finished integer, progress real, result text, error text);
create index if not exists tasks_q on tasks(job_id, state);
create index if not exists tasks_dev on tasks(device_id, started);
create table if not exists ckpts(id integer primary key, job_id integer, task_id integer, step integer, round integer, key text, kind text, created integer, device_id integer);
create table if not exists reviews(id integer primary key, job_id integer, task_id integer, kind text, payload text, need integer, state text not null default 'open', result text, created integer, votes integer not null default 0);
create table if not exists votes(review_id integer, member_id integer, choice text, created integer, primary key(review_id, member_id));
create table if not exists events(id integer primary key, ts integer, type text, msg text, device_id integer, job_id integer, member_id integer);
create table if not exists metrics(job_id integer, step integer, k text, v real, ts integer, device_id integer);
create index if not exists metrics_j on metrics(job_id, k, step);
create table if not exists outputs(id integer primary key, job_id integer, task_id integer, name text, key text, size integer, created integer);
create table if not exists commands(id integer primary key, device_id integer not null, cmd text not null, args text, state text not null default 'queued', created integer, sent integer, done integer, ok integer, result text, by text);
create index if not exists commands_d on commands(device_id, state);
create table if not exists device_days(device_id integer, day text, online_secs real not null default 0, busy_secs real not null default 0, primary key(device_id, day));
create table if not exists lan_links(a integer, b integer, ok integer, rtt real, mbps real, at integer, primary key(a, b));
create table if not exists rpc_helpers(device_id integer primary key, task_id integer, ip text, port integer, at integer);
create table if not exists device_logs(id integer primary key, device_id integer, key text, name text, created integer);
`;

function open(file, opt = {}) {
  const db = new DatabaseSync(file);
  db.exec("pragma journal_mode=wal; pragma busy_timeout=5000;");
  db.exec(SCHEMA);
  // 掉线时任务回到队列，记下是哪台电脑丢的：它连回来时，只要还没别人领走，就把任务还给它（断网期间算的不白算）
  try { db.exec("alter table tasks add column prev_dev integer"); } catch (e) {}
  // 以前某台电脑环境坏了（包装不上），2 秒一个把任务挨个弄「失败」：这些不是任务的错，记的失败次数清掉、放一边的放回来
  try { db.exec("update tasks set state=case state when 'failed' then 'queued' else state end, errors=0, error=null where state in ('queued','failed') and errors>0 and (error like '%出错：装不上：%' or error like '%出错：这台电脑还没装好%' or error like '%出错：这台电脑的客户端太旧%')"); } catch (e) {}
  const q = (sql) => db.prepare(sql);
  const one = (sql, ...a) => q(sql).get(...a);
  const all = (sql, ...a) => q(sql).all(...a);
  const run = (sql, ...a) => q(sql).run(...a);
  const tx = (fn) => { db.exec("begin immediate"); try { const r = fn(); db.exec("commit"); return r; } catch (e) { db.exec("rollback"); throw e; } };
  const clock = opt.clock || now;
  const leaseMs = opt.leaseMs || LEASE_MS;
  const listeners = new Set();

  function event(type, msg, o = {}) {
    run("insert into events(ts,type,msg,device_id,job_id,member_id) values(?,?,?,?,?,?)", clock(), type, msg, o.device || null, o.job || null, o.member || null);
    for (const f of listeners) { try { f({ type, msg, ...o }); } catch (e) {} }
  }
  const kv = { get: (k) => J((one("select v from kv where k=?", k) || {}).v), set: (k, v) => run("insert into kv(k,v) values(?,?) on conflict(k) do update set v=excluded.v", k, S(v)) };

  // ---------- 管理员、成员、电脑 ----------
  function adminToken() {
    let t = kv.get("adminToken");
    if (!t) { t = "adm_" + rid(24); kv.set("adminToken", t); }
    return t;
  }
  const isAdmin = (t) => !!t && t === kv.get("adminToken");
  function invite({ role = "member", note = "", hours = 72, maxUses = 1 } = {}) {
    const code = rid(6).replace(/[-_]/g, "x").slice(0, 8).toUpperCase();
    run("insert into invites(code,role,note,created,expires,max_uses) values(?,?,?,?,?,?)", code, role, note, clock(), clock() + hours * 3600e3, maxUses);
    event("invite", `发了邀请码（${role === "admin" ? "管理员" : "成员"}${note ? "，" + note : ""}）`);
    return { code, role, expires: clock() + hours * 3600e3 };
  }
  // 用邀请码加入：同一个人（名字一样）多台电脑算一个成员
  function join({ code, name, device = {} }) {
    name = String(name || "").trim().slice(0, 20);
    if (!name) throw new Error("写一下你的名字");
    return tx(() => {
      const inv = one("select * from invites where code=?", String(code || "").trim().toUpperCase());
      if (!inv) throw new Error("邀请码不对");
      if (inv.expires < clock()) throw new Error("邀请码过期了，找管理员要一个新的");
      if (inv.uses >= inv.max_uses) throw new Error("邀请码已经用过了，找管理员要一个新的");
      run("update invites set uses=uses+1 where code=?", inv.code);
      let m = one("select * from members where name=?", name);
      if (!m) { run("insert into members(name,role,created) values(?,?,?)", name, inv.role, clock()); m = one("select * from members where name=?", name); }
      else if (inv.role === "admin" && m.role !== "admin") run("update members set role='admin' where id=?", m.id);
      const token = "dev_" + rid(24);
      run("insert into devices(member_id,name,token_hash,info,state,policy,last_seen,created) values(?,?,?,?,?,?,?,?)", m.id, String(device.name || "电脑").slice(0, 40), hash(token), S(device.info || {}), "online", S(device.policy || {}), clock(), clock());
      const d = one("select * from devices where token_hash=?", hash(token));
      event("join", `${name} 的「${d.name}」加入了`, { device: d.id, member: m.id });
      return { token, device: d.id, member: { id: m.id, name: m.name, role: inv.role === "admin" ? "admin" : m.role } };
    });
  }
  // 一台电脑有好几块显卡：每块多开一个「工位」（同一个人，名字是「电脑名 · 第 N 块显卡」），各领各的任务；重复要的给同一个工位换新口令
  function laneDevice(dev, { gpu, name, info } = {}) {
    const cpu = gpu === "cpu";   // CPU 工位：显卡电脑空闲时 CPU 也帮忙（做题、核对、跑大老师）
    const g = cpu ? 0 : Math.max(1, Math.min(15, +gpu || 1));
    const nm = `${String(name || dev.name).slice(0, 30)} · ${cpu ? "CPU" : `第 ${g + 1} 块显卡`}`;
    const token = "dev_" + rid(24);
    const ex = one("select id from devices where member_id=? and name=? and disabled=0", dev.member_id, nm);
    if (ex) run("update devices set token_hash=?, info=?, last_seen=? where id=?", hash(token), S(info || {}), clock(), ex.id);
    else { run("insert into devices(member_id,name,token_hash,info,state,policy,last_seen,created) values(?,?,?,?,?,?,?,?)", dev.member_id, nm, hash(token), S(info || {}), "online", "{}", clock(), clock()); event("join", `「${dev.name}」的${cpu ? " CPU" : `第 ${g + 1} 块显卡`}也来帮忙了`, { device: dev.id, member: dev.member_id }); }
    const d = one("select id from devices where token_hash=?", hash(token));
    return { token, device: d.id, name: nm, ...(cpu ? { cpu: true } : {}) };
  }
  // ---------- 客户端新版本分批推（灰度）：先一台试 → 一半 → 全部；新版出错比旧版多就停下不再推 ----------
  //   客户端下载新版前先问一句（POST /api/update-gate {version}）；老调度中心没有这个接口，客户端照旧直接更新
  //   每一档至少 rolloutMin 分钟（默认 60）；看这一档里已经换上新版的电脑：出错占比比还在旧版的电脑高出 15 个百分点以上 → 停推
  //   （旧版的电脑得算过至少 3 个任务才比；没得比——比如就一两台电脑都换了新版——不停推，到点往下推）
  //   一直没算出几个任务（证据不够）：最多等 rolloutWaitMin（默认 180）分钟，没出错就往下推
  db.exec("create table if not exists rollout(version text primary key, stage text, started integer, stage_at integer, canary text, note text)");
  const RO_MIN = (opt.rolloutMin != null ? opt.rolloutMin : 60) * 60e3, RO_WAIT = (opt.rolloutWaitMin != null ? opt.rolloutWaitMin : 180) * 60e3;
  const verOf = (d) => { try { return String((JSON.parse(d.info || "{}") || {}).version || ""); } catch (e) { return ""; } };
  function rolloutHealth(version, since) {
    const devs = all("select id, info from devices where disabled=0");
    const nv = devs.filter((d) => verOf(d) === version).map((d) => d.id), ov = devs.filter((d) => verOf(d) && verOf(d) !== version).map((d) => d.id);
    const rate = (ids) => {
      if (!ids.length) return { n: 0, err: 0 };
      const q = ids.join(",");
      const done = one(`select count(*) as n from tasks where state='done' and finished>=? and device_id in (${q})`, since).n;
      const err = one(`select count(*) as n from events where type='error' and ts>=? and device_id in (${q})`, since).n;
      return { n: done + err, err, rate: done + err ? err / (done + err) : 0 };
    };
    return { newer: rate(nv), older: rate(ov), devices: nv.length };
  }
  function updateGate(dev, { version, current } = {}) {
    const v = String(version || "").slice(0, 30);
    if (!/^\d+\.\d+\.\d+$/.test(v)) return { ok: true };
    const now = clock();
    let r = one("select * from rollout where version=?", v);
    if (!r && String(current || "") === v) return { ok: true };   // 已经装着最新的（推新版以前就装了）：不算开始推
    if (!r) {
      run("insert into rollout(version,stage,started,stage_at,canary,note) values(?,?,?,?,?,?)", v, "canary", now, now, JSON.stringify([dev.id]), "");
      event("update", `新版 ${v} 先给「${dev.member_name}的${dev.name}」试，没问题再推给大家`, { device: dev.id });
      return { ok: true, stage: "canary" };
    }
    // 往下推一档（或者停推）
    if ((r.stage === "canary" || r.stage === "half") && now - r.stage_at >= RO_MIN) {
      const h = rolloutHealth(v, r.stage_at);
      const enough = h.newer.n >= 3, waited = now - r.stage_at >= RO_WAIT;
      // 要有旧版的电脑对比（至少算过 3 个）才停推：只有一两台电脑、全换了新版的时候，出错多半是电脑自己的事（比如训练环境没装好），不是新版的错
      if (enough && h.older.n >= 3 && h.newer.rate > h.older.rate + 0.15) {
        run("update rollout set stage='paused', stage_at=?, note=? where version=?", now, `新版出错占比 ${Math.round(h.newer.rate * 100)}%，旧版 ${Math.round((h.older.rate || 0) * 100)}%`, v);
        event("update", `新版 ${v} 在试的电脑上出错比旧版多（${h.newer.err}/${h.newer.n} 对 ${h.older.err}/${h.older.n}）：先不推给别人了，看看控制中心的出错信息`, {});
      } else if (enough || waited) {
        const next = r.stage === "canary" ? "half" : "all";
        run("update rollout set stage=?, stage_at=? where version=?", next, now, v);
        event("update", `新版 ${v} ${next === "half" ? "试了没问题：推给一半的电脑" : "一半的电脑也没问题：推给所有电脑"}（新版 ${h.newer.err}/${h.newer.n} 出错，旧版 ${h.older.err}/${h.older.n}）`, {});
      }
      r = one("select * from rollout where version=?", v);
    }
    const canary = JSON.parse(r.canary || "[]");
    // 停推了、这台电脑已经装上了这个坏版本：让它自己退回上一版（客户端留着上一版的安装包）
    const mine = String(current || (J(dev.info, {}) || {}).version || "");
    if (r.stage === "paused" && mine === v) return { ok: false, stage: r.stage, rollback: true, why: `新版 ${v} 出错多（${r.note}）：退回上一版` };
    if (r.stage === "all" || canary.includes(dev.id)) return { ok: true, stage: r.stage };
    if (r.stage === "half" && dev.id % 2 === 0) return { ok: true, stage: r.stage };
    if (r.stage === "paused") return { ok: false, stage: r.stage, why: `新版 ${v} 在试的电脑上出错多，先不更新（${r.note}）` };
    return { ok: false, stage: r.stage, why: r.stage === "canary" ? `新版 ${v} 先在一台电脑上试，没问题再推给你（大约一小时）` : `新版 ${v} 先推给一半的电脑，没问题再推给你（大约一小时）` };
  }
  // 管理员：停推的版本接着推（看过了没问题）/ 直接推给所有人
  function setRollout(version, stage) {
    if (!["canary", "half", "all", "paused"].includes(stage)) throw new Error("没有这一档");
    run("update rollout set stage=?, stage_at=? where version=?", stage, clock(), String(version));
    return one("select * from rollout where version=?", String(version));
  }
  const rollouts = () => all("select * from rollout order by started desc limit 10");

  function auth(token) {
    if (!token) return null;
    const d = one("select d.*, m.name as member_name, m.role as role, m.disabled as m_disabled from devices d join members m on m.id=d.member_id where d.token_hash=?", hash(token));
    if (!d || d.disabled || d.m_disabled) return null;
    return d;
  }

  // 报平安：电脑的状态（显卡、温度、在不在挂机）
  // 本地日期（按调度中心所在的时区）：贡献统计按天算
  const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  function heartbeat(dev, { info, state, policy, live, why } = {}) {
    const now = clock(), prev = one("select last_seen, state from devices where id=?", dev.id) || {};
    // 在线时长 / 在算时长：两次心跳之间不超过 90 秒才算（中间断了的不算）
    const gap = prev.last_seen ? (now - prev.last_seen) / 1000 : 0;
    if (gap > 0 && gap < 90) run("insert into device_days(device_id,day,online_secs,busy_secs) values(?,?,?,?) on conflict(device_id,day) do update set online_secs=online_secs+excluded.online_secs, busy_secs=busy_secs+excluded.busy_secs", dev.id, dayKey(now), gap, prev.state === "busy" || state === "busy" ? gap : 0);
    run("update devices set last_seen=?, info=coalesce(?,info), state=coalesce(?,state), policy=coalesce(?,policy), live=coalesce(?,live) where id=?", now, info ? S({ ...info, why: why || "" }) : null, state || null, policy ? S(policy) : null, live ? S(live) : null, dev.id);
    sweep();
    // 控制中心发给这台电脑的命令（发出去 2 分钟没回话的再发一次）
    const cmds = all("select id, cmd, args from commands where device_id=? and (state='queued' or (state='sent' and sent<?)) order by id limit 5", dev.id, now - 120000);
    for (const c of cmds) run("update commands set state='sent', sent=? where id=?", now, c.id);
    return { time: now, cmds: cmds.map((c) => ({ id: c.id, cmd: c.cmd, args: J(c.args, null) })) };
  }
  const CMDS = ["start", "stop", "auto", "update", "restart", "logs", "clean", "probe", "settings", "assist"];
  function sendCommand(deviceId, cmd, args, by = "管理员") {
    if (!CMDS.includes(cmd)) throw new Error("不认识的命令");
    const d = one("select id, name from devices where id=? and disabled=0", deviceId);
    if (!d) throw new Error("没有这台电脑");
    run("update commands set state='dropped' where device_id=? and cmd=? and state='queued'", d.id, cmd);   // 同样的命令只留最新的
    const id = Number(run("insert into commands(device_id,cmd,args,state,created,by) values(?,?,?,?,?,?)", d.id, cmd, args ? S(args) : null, "queued", clock(), by).lastInsertRowid);
    return { id };
  }
  function commandDone(dev, { id, ok, result }) {
    const c = one("select * from commands where id=? and device_id=?", +id, dev.id);
    if (!c) return { ok: false };
    run("update commands set state='done', done=?, ok=?, result=? where id=?", clock(), ok ? 1 : 0, S(result == null ? null : result).slice(0, 4000), c.id);
    event(ok ? "cmd" : "warn", `「${dev.name}」${ok ? "做好了" : "没做成"}：${c.cmd}${ok ? "" : "（" + String(typeof result === "string" ? result : "").slice(0, 80) + "）"}`, { device: dev.id });
    if (c.cmd === "logs" && ok && result && result.key) run("insert into device_logs(device_id,key,name,created) values(?,?,?,?)", dev.id, result.key, String(result.key).split("/").pop(), clock());
    return { ok: true };
  }
  function commandsOf(deviceId) { return all("select id, cmd, state, created, done, ok, result from commands where device_id=? order by id desc limit 20", deviceId).map((c) => ({ ...c, result: J(c.result, null) })); }
  // 贡献统计：按天、按电脑（在线、在算、做完的任务）；members 汇总
  function stats(days = 14, deviceId = null) {
    const since = dayKey(clock() - (days - 1) * 86400e3);
    const dd = all(`select x.device_id, x.day, x.online_secs, x.busy_secs, d.name as device, m.name as member from device_days x join devices d on d.id=x.device_id join members m on m.id=d.member_id where x.day>=? ${deviceId ? "and x.device_id=?" : ""} order by x.day`, ...(deviceId ? [since, deviceId] : [since]));
    const tk = all(`select device_id, finished, started, state from tasks where finished>=? and device_id is not null ${deviceId ? "and device_id=?" : ""} and state='done'`, ...(deviceId ? [clock() - days * 86400e3, deviceId] : [clock() - days * 86400e3]));
    const tasksBy = {};
    for (const t of tk) { const k = t.device_id + "|" + dayKey(t.finished); tasksBy[k] = (tasksBy[k] || 0) + 1; }
    const rows = dd.map((r) => ({ deviceId: r.device_id, device: r.device, member: r.member, day: r.day, onlineSecs: Math.round(r.online_secs), busySecs: Math.round(r.busy_secs), tasks: tasksBy[r.device_id + "|" + r.day] || 0 }));
    return { today: dayKey(clock()), since, rows };
  }
  function addDeviceLog(dev, key, name) { return { key, name }; }
  function deviceLogs(deviceId) { return all("select id, key, name, created from device_logs where device_id=? order by id desc limit 10", deviceId); }

  // ---------- 配方（训练 / 生成的 Python 代码，管理员签名） ----------
  function addRecipe({ name, key, sig, meta, id }) {
    run("insert into recipes(id,name,key,sig,meta,created) values(?,?,?,?,?,?) on conflict(id) do update set name=excluded.name, key=excluded.key, sig=excluded.sig, meta=excluded.meta", id, name, key, sig, S(meta || {}), clock());
    event("recipe", `新配方「${name}」`);
    return one("select * from recipes where id=?", id);
  }

  // ---------- 阶段、任务 ----------
  function stage(name, note = "") {
    const s = one("select * from stages where name=?", name);
    if (s) return s.id;
    const sort = (one("select coalesce(max(sort),0)+1 as n from stages") || {}).n;
    return Number(run("insert into stages(name,sort,note) values(?,?,?)", name, sort, note).lastInsertRowid);
  }
  // kind=map：params.items（每个任务的输入）或 params.count；relay：params.totalSteps、segSteps；diloco：rounds、width、innerSteps、minDone、roundSecs；record：params.items（每段要读的句子）
  function createJob({ name, stage: st, kind, recipe, params = {}, req = {}, priority = 0, note = "" }) {
    if (!["map", "relay", "diloco", "record"].includes(kind)) throw new Error("没有这种任务：" + kind);
    if (kind !== "record" && !one("select id from recipes where id=?", recipe)) throw new Error("没有这个配方");
    return tx(() => {
      const sid = st ? stage(st) : null;
      let total = 0;
      if (kind === "map" || kind === "record") total = (params.items || []).length || params.count || 0;
      if (kind === "record" && params.perMember) total = 0;   // 每个人都录全部：谁来录就给谁建任务
      if (kind === "relay") total = params.totalSteps;
      if (kind === "diloco") total = params.rounds;
      const id = Number(run("insert into jobs(name,stage_id,kind,recipe_id,params,req,state,priority,created,total,note) values(?,?,?,?,?,?,?,?,?,?,?)", name, sid, kind, recipe || null, S(params), S(req), "active", priority, clock(), total, note).lastInsertRowid);
      if (kind === "map" || (kind === "record" && !params.perMember)) {
        const items = params.items || Array.from({ length: params.count || 0 }, (_, i) => ({ i }));
        items.forEach((it, i) => run("insert into tasks(job_id,kind,seq,input,state) values(?,?,?,?,?)", id, kind === "record" ? "human" : "run", i, S(it), "queued"));
      }
      if (kind === "relay") newSegment(id, params, 0);
      if (kind === "diloco") newRound(id, params, 0);
      event("job", `新任务「${name}」`, { job: id });
      return id;
    });
  }
  function newSegment(jobId, p, from) {
    const to = Math.min(p.totalSteps, from + (p.segSteps || p.totalSteps));
    run("insert into tasks(job_id,kind,seq,input,state) values(?,?,?,?,?)", jobId, "run", from, S({ from, to, totalSteps: p.totalSteps }), "queued");
  }
  function newRound(jobId, p, r) {
    for (let i = 0; i < (p.width || 3); i++) run("insert into tasks(job_id,kind,seq,round,input,state) values(?,?,?,?,?,?)", jobId, "run", i, r, S({ round: r, shard: i, innerSteps: p.innerSteps, width: p.width || 3 }), "queued");
    const meta = J((one("select meta from jobs where id=?", jobId) || {}).meta, {}) || {};
    meta.roundStart = clock(); meta.round = r;
    run("update jobs set meta=? where id=?", S(meta), jobId);
  }

  // 租约过期的任务回到队列（或者放弃）；DiLoCo 一轮到时间了就合并
  function sweep() {
    const t = clock();
    for (const k of all("select t.*, j.kind as jkind, j.name as jname from tasks t join jobs j on j.id=t.job_id where t.state='leased' and t.lease_until<?", t)) {
      const d = one("select d.name, m.name as mn from devices d join members m on m.id=d.member_id where d.id=?", k.device_id) || {};
      // 掉线不怪任务：只记一笔；连着掉线太多次（可能是任务本身把电脑搞崩了）才放一边
      if (k.lost + 1 >= MAX_LOST) { run("update tasks set state='failed', device_id=null, error=? where id=?", `换了 ${k.lost + 1} 台电脑都没算完`, k.id); event("fail", `「${k.jname}」有个任务换了 ${k.lost + 1} 次电脑都没算完，先放一边`, { job: k.job_id }); continue; }
      run("update tasks set state='queued', prev_dev=device_id, device_id=null, lease_until=null, lost=lost+1 where id=?", k.id);
      if (k.device_id) run("update devices set task_id=null where id=? and task_id=?", k.device_id, k.id);
      event("lost", `${d.mn || ""}的「${d.name || "电脑"}」掉线了，「${k.jname}」的任务交给下一台接着算`, { job: k.job_id, device: k.device_id });
    }
    for (const j of all("select * from jobs where kind='diloco' and state='active'")) maybeMerge(j);
  }
  function maybeMerge(j) {
    const p = J(j.params, {}), meta = J(j.meta, {}) || {};
    const r = meta.round || 0;
    if (one("select id from tasks where job_id=? and kind='merge' and round=?", j.id, r)) return;
    const done = all("select * from tasks where job_id=? and kind='run' and round=? and state='done'", j.id, r);
    const width = p.width || 3;
    const late = clock() - (meta.roundStart || 0) > (p.roundSecs || 3600) * 1000;
    if (done.length >= width || (late && done.length >= (p.minDone || 1))) {
      run("update tasks set state='dropped' where job_id=? and kind='run' and round=? and state in ('queued','leased')", j.id, r);
      run("insert into tasks(job_id,kind,seq,round,input,state) values(?,?,?,?,?,?)", j.id, "merge", 0, r, S({ round: r, parts: done.map((x) => J(x.result, {}).delta).filter(Boolean) }), "queued");
      event("merge", `「${j.name}」第 ${r + 1} 轮收齐了 ${done.length} 份，开始合并`, { job: j.id });
    }
  }

  // 机器能不能做这个任务（显存、内存、要不要显卡）
  function fits(req, caps) {
    // CPU 工位（显卡电脑上另开的、只用 CPU 的那个）：只做 req.cpu 的活；req.cpu 的活：有显卡的主工位不做（让显卡去做显卡的活）
    if (caps && caps.cpuOnly && !(req && req.cpu)) return false;
    if (req && req.cpu && caps && caps.vram && !caps.cpuOnly) return false;
    if (!req) return true;
    if (req.gpu && !(caps.gpu && caps.vram)) return false;
    if (req.vram && (caps.vram || 0) < req.vram) return false;
    // 要真正空着这么多显存才派（训练）：客户端报的是「总量 - 已用 + 自己能腾出来的」；别的程序占着就先不派，免得派过去再失败（老客户端不报就不管）
    if (req.needFree && caps.vramFree != null && +caps.vramFree < req.needFree) return false;
    if (req.maxVram && (caps.vram || 0) > req.maxVram) return false;   // 只给小显卡做的活（大显卡去做更吃显存的那一档，别来抢）
    if (req.ram && (caps.ram || 0) < req.ram) return false;
    if (req.os && caps.os && req.os !== caps.os) return false;
    if (req.comfy && !caps.comfy) return false;   // 要装好 AI 引擎（ComfyUI + 画 Q版的模型）
    if (req.llm && !caps.llm) return false;       // 要能跑本地大模型（新版客户端自带 llama.cpp）
    if (req.gsv && !caps.gsv) return false;       // 要能装 GPT-SoVITS 整合包（Windows；训练声音）
    return true;
  }
  // 领一个活
  function lease(dev, caps = {}) {
    sweep();
    return tx(() => {
      const cur = dev.task_id && one("select * from tasks where id=? and state='leased' and device_id=?", dev.task_id, dev.id);
      if (cur) return pack(cur, dev);
      // 正在给别的电脑当帮手（显卡借给它跑大模型）：先不领自己的活
      if (one("select 1 from rpc_helpers h join tasks t on t.id=h.task_id where h.device_id=? and t.state='leased'", dev.id)) return null;
      // 同样优先级的几个活：哪个现在在算的电脑少就先给哪个（几种活一起推进，比如画 Q版 和 做数学题）；
      // 一样少就接着做这台电脑上一个做的（模型还在显存里，不用重新加载）
      const last = (one("select job_id from tasks where device_id=? order by started desc limit 1", dev.id) || {}).job_id || 0;
      // 等久了自动升优先级：一轮里的步骤（训练、评测……）每等一小时 +1、最多 +10；一直开着的造数据任务（有 sig）不升，不然它们会一直压着别的
      const jobs = all(`select j.*, (select count(*) from tasks t where t.job_id=j.id and t.state='leased') as busy,
        j.priority + case when json_extract(j.params,'$.sig') is null and json_extract(j.params,'$.runId') is not null and (select count(*) from tasks t where t.job_id=j.id and t.state='leased')=0
          then min(${AGING_MAX}, max(0, (? - j.created) / ${AGING_MS})) else 0 end as eff
        from jobs j where j.state='active' and j.kind!='record'
        order by eff desc, busy asc, (j.id=?) desc, j.id asc`, clock(), last);
      // 这台电脑做某类任务慢得不正常、自己说了「先别给我这一类」（caps.avoid：配方名）：跳过，给它别的活
      const avoid = new Set(Array.isArray(caps.avoid) ? caps.avoid.map(String).slice(0, 50) : []);
      const recipeName = (id) => (one("select name from recipes where id=?", id) || {}).name;
      for (const j of jobs) {
        if (!fits(J(j.req), caps)) continue;
        if (avoid.size && j.recipe_id && avoid.has(recipeName(j.recipe_id))) continue;
        // 每日一轮里的任务：前面的步骤做完了才能开始
        const deps = J(j.deps, []) || [];
        if (deps.length && one(`select count(*) as n from jobs where id in (${deps.map(Number).join(",")}) and state!='done'`).n) continue;
        // 失败过的任务，排在后面再试；一台电脑不重复领自己刚失败的
        const t = one("select * from tasks where job_id=? and state='queued' and kind in ('run','merge') order by errors asc, case kind when 'merge' then 0 else 1 end, round asc, seq asc limit 1", j.id);
        if (!t) continue;
        // 成组的活（局域网里几台合起来跑大模型）：找不齐帮手就先不给，给别的活
        const gang = (J(j.req) || {}).gang;
        let helpers = null;
        if (gang) { helpers = pickHelpers(dev, gang); if (!helpers) continue; }
        if (helpers) for (const h of helpers) run("insert into rpc_helpers(device_id,task_id,ip,port,at) values(?,?,?,?,?) on conflict(device_id) do update set task_id=excluded.task_id, ip=excluded.ip, port=excluded.port, at=excluded.at", h.d.id, t.id, h.ip, h.port, clock());
        run("update tasks set state='leased', device_id=?, member_id=?, lease_until=?, started=?, attempts=attempts+1, progress=0, prev_dev=null where id=?", dev.id, dev.member_id, clock() + leaseMs, clock(), t.id);
        run("update devices set task_id=? where id=?", t.id, dev.id);
        const tt = one("select * from tasks where id=?", t.id);
        event("lease", `${dev.member_name}的「${dev.name}」开始算「${j.name}」${label(j, tt)}`, { job: j.id, device: dev.id });
        return pack(tt, dev);
      }
      return null;
    });
  }
  function label(j, t) {
    const i = J(t.input, {});
    if (t.kind === "merge") return `（第 ${t.round + 1} 轮合并）`;
    if (j.kind === "relay") return `（第 ${i.from}～${i.to} 步）`;
    if (j.kind === "diloco") return `（第 ${t.round + 1} 轮，第 ${t.seq + 1} 份）`;
    return `（第 ${t.seq + 1} 个）`;
  }
  // 交给电脑的东西：任务、配方、要接着算的存档
  function pack(t, dev) {
    const j = one("select * from jobs where id=?", t.job_id);
    const helpers = all("select ip, port from rpc_helpers where task_id=?", t.id);
    const r = j.recipe_id && one("select * from recipes where id=?", j.recipe_id);
    const out = { ...(helpers.length ? { rpc: helpers.map((h) => `${h.ip}:${h.port}`) } : {}), task: { id: t.id, kind: t.kind, seq: t.seq, round: t.round, input: J(t.input, {}), attempts: t.attempts, leaseUntil: t.lease_until }, job: { id: j.id, name: j.name, kind: j.kind, params: J(j.params, {}) }, recipe: r ? { id: r.id, name: r.name, key: r.key, sig: r.sig, meta: J(r.meta, {}) } : null, resume: null };
    // 前面步骤的结果（文件由电脑下载到本机）、接着上一版训练的起点（warmStart）
    const deps = J(j.deps, []) || [];
    if (deps.length) {
      out.deps = {}; out.files = {};
      for (const d of deps) {
        const dj = one("select * from jobs where id=?", d);
        if (!dj) continue;
        const k = (J(dj.params, {}) || {}).stageKey || String(d), res = (J(dj.meta, {}) || {}).result || {};
        out.deps[k] = { result: res, outputs: all("select name, key, size from outputs where job_id=? order by id", d) };
        for (const [n, v] of Object.entries(res)) if (typeof v === "string" && /^jobs\//.test(v)) out.files[`${k}.${n}`] = v;
      }
    }
    // 参数里指向已发布模型文件的（warmStart、loraTest……）：电脑先下载到本机
    for (const [k, v] of Object.entries(J(j.params, {}) || {})) if (typeof v === "string" && /^jobs\//.test(v)) (out.files = out.files || {})[k] = v;
    // 训练某位老师的声音：params.voiceOf = 名字 → 这位老师录的每一句（带讲稿）和导入的录音
    const vo = (J(j.params, {}) || {}).voiceOf;
    if (vo) { const v = voiceData(vo); out.files = { ...(out.files || {}), ...v.files }; out.extra = { ...(out.extra || {}), texts: v.texts }; }
    // 训练要用到现在为止某一类任务交的所有结果文件（比如 tag = "qa-math" 的讲解）：params.outputsOf
    const of = (J(j.params, {}) || {}).outputsOf;
    if (of) {
      out.files = out.files || {};
      all("select o.key from outputs o join jobs jj on jj.id=o.job_id where json_extract(jj.params,'$.tag')=? order by o.id limit 20000", String(of)).forEach((o, n) => { out.files["data" + n] = o.key; });
    }
    // 学新本事时顺便复习老本行（params.mixOf = [{ tag: "qa-math", max: 40 }]）：那一类任务最近交的几份结果，文件叫 mix_标签_n
    const mo = (J(j.params, {}) || {}).mixOf;
    if (Array.isArray(mo)) {
      out.files = out.files || {};
      for (const m of mo.slice(0, 6)) {
        if (!m || !m.tag) continue;
        all("select o.key from outputs o join jobs jj on jj.id=o.job_id where json_extract(jj.params,'$.tag')=? order by o.id desc limit ?", String(m.tag), Math.max(1, Math.min(400, +m.max || 40))).forEach((o, n) => { out.files["mix_" + String(m.tag).replace(/[^\w-]/g, "") + "_" + n] = o.key; });
      }
    }
    // 声音数据池：所有任务交上来的、名字以 voicepool- / voicedrill- 开头的数据包（各位老师清洗好的录音、练习里念得最好的句子）
    const P_ = J(j.params, {}) || {};
    if (P_.voicePool) {
      out.files = out.files || {};
      all("select key, name from outputs where name like 'voicepool-%' or name like 'voicedrill-%' order by id limit 5000").forEach((o, n) => { out.files[(o.name.startsWith("voicedrill-") ? "drill" : "pool") + n] = o.key; });
    }
    // 用某个已发布模型的最新一版（比如声音底座 voice-base）：文件下载到本机，叫 m_文件名
    if (P_.modelOf) {
      let m = null;
      try { m = one("select files from models where name=? and state='released' order by version desc limit 1", String(P_.modelOf)); } catch (e) {}
      if (m) for (const f of J(m.files, []) || []) (out.files = out.files || {})["m_" + f.name] = f.key;
    }
    // 用好几个已发布模型的最新一版（params.modelsOf = ["base-stack", "qa-lora"]）：文件叫 m_模型名_文件名；extra.models 里记着各是第几版
    if (Array.isArray(P_.modelsOf)) {
      // 「qa-lora/lora」：只要这一个文件（做题的电脑不用下训练用的参数包）
      for (const spec_ of P_.modelsOf.slice(0, 8).map(String)) {
        const [name, only] = spec_.split("/");
        let m = null;
        try { m = one("select version, files from models where name=? and state='released' order by version desc limit 1", name); } catch (e) {}
        if (!m) continue;
        for (const f of J(m.files, []) || []) if (!only || only.split(",").includes(f.name)) (out.files = out.files || {})[`m_${name}_${f.name}`] = f.key;
        out.extra = { ...(out.extra || {}), models: { ...((out.extra || {}).models || {}), [name]: m.version } };
      }
    }
    // 接着上一版训（params.warmStart = 模型名）：把现在发布的那一版训练时交的 peft 包带上（文件名 opt_ 开头 = 下不到也不算错），
    //   再告诉它上一版用了多少条数据 → 这一轮只训新增的 + 抽一部分旧的，不用每次把全部数据从头训一遍
    if (P_.warmStart) {
      try {
        const m = one("select run_id from models where name=? and state='released' order by version desc limit 1", String(P_.warmStart));
        const r = m && one("select jobs from runs where id=?", m.run_id);
        for (const jid of Object.values(J(r && r.jobs, {}) || {})) {
          const jj = one("select meta from jobs where id=?", jid);
          const res = ((J(jj && jj.meta, {}) || {}).result) || {};
          if (res.peft && typeof res.peft === "string") { (out.files = out.files || {}).opt_prev_peft = res.peft; out.extra = { ...(out.extra || {}), prevExamples: +res.examples || 0, prev: { hp: res.hp || {}, ...Object.fromEntries(Object.entries(res).filter(([k, x]) => /^base_/.test(k) && typeof x === "number")), base_name: res.base_name, acc: res.acc, ...(res.tried_k ? { tried_k: res.tried_k, tried_x: res.tried_x } : {}), ...(typeof res.items === "string" ? { items: res.items } : {}), ...(typeof res.base_items === "string" ? { base_items: res.base_items } : {}) } }; }
        }
      } catch (e) {}
    }
    const rs = resumeOf(t, j);
    if (rs) out.resume = rs;
    return out;
  }
  // 从哪个存档接着算：最近的那个（存储里找不到、标成 lost 的不算）
  function resumeOf(t, j) {
    if (j.kind === "relay") {
      const c = one("select * from ckpts where job_id=? and kind='relay' order by step desc, id desc limit 1", j.id);
      if (c) return { key: c.key, step: c.step };
    }
    // 一个人算的大任务（比如训练答题大脑，几个小时）：配方存过档的，换电脑 / 重来时从最近的存档接着算，不从头来
    if (j.kind === "map") {
      const c = one("select * from ckpts where task_id=? and kind='part' order by step desc, id desc limit 1", t.id);
      if (c) return { key: c.key, step: c.step };
    }
    if (j.kind === "diloco") {
      const c = one("select * from ckpts where job_id=? and kind='global' and round=? order by id desc limit 1", j.id, t.round);
      if (c) return { key: c.key, round: c.round };
    }
    return null;
  }
  // 存档在存储里找不到了（调度中心自己核对过，是确定的 404）：标成 lost，以后不再发给任何电脑；返回下一个能用的（更早的存档，没有就 null = 从头算）
  //   以前：一直把这个坏存档发出去，每台电脑都「下载失败 404」、过几分钟再领、再失败，整个训练卡死
  function lostCkpt(taskId, key) {
    const t = one("select * from tasks where id=?", taskId); if (!t) return null;
    const j = one("select * from jobs where id=?", t.job_id);
    const c = one("select * from ckpts where key=? order by id desc limit 1", key);
    run("update ckpts set kind='lost-'||kind where key=? and kind not like 'lost-%'", key);
    const next = resumeOf(t, j);
    event("ckpt", `「${j.name}」的存档${c && c.step != null ? `（第 ${c.step} 步）` : ""}在存储里找不到了：${next ? `退回${next.step != null ? `第 ${next.step} 步` : "上一个"}的存档接着算` : "没有更早的存档，这一轮从头算"}`, { job: j.id });
    return next;
  }
  function mine(dev, taskId) {
    const t = one("select * from tasks where id=?", taskId);
    if (t && t.state === "queued" && t.prev_dev === dev.id) return reclaim(dev, t);
    if (!t || t.state !== "leased" || t.device_id !== dev.id) return null;
    return t;
  }
  // 这台电脑断网超过租约、任务被收回去了，但还没有别的电脑领走：它连回来了，任务还给它，接着算
  function reclaim(dev, t) {
    const j = one("select * from jobs where id=?", t.job_id);
    if (!j || j.state !== "active") return null;
    const r = run("update tasks set state='leased', device_id=?, member_id=?, lease_until=?, prev_dev=null, lost=max(lost-1,0) where id=? and state='queued' and prev_dev=?", dev.id, dev.member_id, clock() + leaseMs, t.id, dev.id);
    if (!Number(r.changes)) return null;
    run("update devices set task_id=? where id=?", t.id, dev.id);
    event("back", `${dev.member_name || ""}的「${dev.name || "电脑"}」连回来了，「${j.name}」还给它接着算`, { job: j.id, device: dev.id });
    return one("select * from tasks where id=?", t.id);
  }
  // 续约，顺便报进度和曲线
  function renew(dev, { task, progress, metrics, live } = {}) {
    const t = mine(dev, task);
    if (!t) return { cancel: true, why: "这个任务已经交给别的电脑了" };
    const j = one("select * from jobs where id=?", t.job_id);
    if (j.state !== "active") return { cancel: true, why: j.state === "paused" ? "管理员暂停了这个任务" : "任务已经结束" };
    run("update tasks set lease_until=?, progress=? where id=?", clock() + leaseMs, progress == null ? t.progress : progress, t.id);
    saveMetrics(j.id, dev.id, metrics);
    if (live) run("update devices set live=? where id=?", S(live), dev.id);
    return { ok: true, leaseUntil: clock() + leaseMs };
  }
  // 中途存档（接力训练用）
  function checkpoint(dev, { task, step, key }) {
    const t = mine(dev, task);
    if (!t) throw new Error("这个任务已经不归你了");
    const j = one("select * from jobs where id=?", t.job_id);
    run("insert into ckpts(job_id,task_id,step,round,key,kind,created,device_id) values(?,?,?,?,?,?,?,?)", j.id, t.id, step, t.round, key, j.kind === "relay" ? "relay" : "part", clock(), dev.id);
    if (j.kind === "relay") run("update jobs set done=max(done,?) where id=?", step, j.id);
    return { ok: true };
  }
  // 做完了
  const saveMetrics = (jobId, devId, metrics) => { for (const m of metrics || []) for (const [k, v] of Object.entries(m)) if (k !== "step" && typeof v === "number" && isFinite(v)) run("insert into metrics(job_id,step,k,v,ts,device_id) values(?,?,?,?,?,?)", jobId, m.step || 0, k, v, clock(), devId); };
  function finish(dev, { task, result = {}, outputs = [], reviews = [], secs, metrics }) {
    return tx(() => {
      const t = mine(dev, task);
      if (!t) return { ok: false, why: "这个任务已经交给别的电脑了，结果不用了" };
      const j = one("select * from jobs where id=?", t.job_id);
      const p = J(j.params, {});
      const spent = secs != null ? secs : (clock() - t.started) / 1000;
      run("update tasks set state='done', finished=?, result=?, progress=1, lease_until=null where id=?", clock(), S(result), t.id);
      saveMetrics(j.id, dev.id, metrics);
      run("update devices set task_id=null, secs=secs+?, tasks=tasks+1 where id=?", spent, dev.id);
      run("update members set secs=secs+?, points=points+? where id=?", spent, spent / 60, dev.member_id);
      for (const o of outputs) run("insert into outputs(job_id,task_id,name,key,size,created) values(?,?,?,?,?,?)", j.id, t.id, o.name, o.key, o.size || 0, clock());
      for (const r of reviews) run("insert into reviews(job_id,task_id,kind,payload,need,created) values(?,?,?,?,?,?)", j.id, t.id, r.kind || "ab", S(r), r.need || p.reviewNeed || 2, clock());
      if (j.kind === "map") {
        const left = one("select count(*) as n from tasks where job_id=? and state in ('queued','leased')", j.id).n;
        run("update jobs set done=(select count(*) from tasks where job_id=? and state='done') where id=?", j.id, j.id);
        if (!left) endJob(j, j.total === 1 ? result : undefined);   // 只有一个小任务的（比如评测）：它的结果就是整个任务的结果
      }
      if (j.kind === "relay") {
        const i = J(t.input, {});
        if (result.ckpt) run("insert into ckpts(job_id,task_id,step,key,kind,created,device_id) values(?,?,?,?,?,?,?)", j.id, t.id, i.to, result.ckpt, "relay", clock(), dev.id);
        run("update jobs set done=? where id=?", i.to, j.id);
        // 到点了（每日一轮的 until）：这一段算完就收尾，用现在的结果
        if (i.to >= p.totalSteps || (p.deadline && clock() >= p.deadline)) endJob(j, result); else newSegment(j.id, p, i.to);
      }
      if (j.kind === "diloco") {
        if (t.kind === "merge") {
          run("insert into ckpts(job_id,task_id,step,round,key,kind,created,device_id) values(?,?,?,?,?,?,?,?)", j.id, t.id, 0, t.round + 1, result.global, "global", clock(), dev.id);
          run("update jobs set done=? where id=?", t.round + 1, j.id);
          event("round", `「${j.name}」第 ${t.round + 1} 轮合并好了${result.loss != null ? "，误差 " + (+result.loss).toFixed(4) : ""}`, { job: j.id });
          if (t.round + 1 >= p.rounds) endJob(j, result); else newRound(j.id, p, t.round + 1);
        } else maybeMerge(j);
      }
      event("done", `${dev.member_name}的「${dev.name}」算完了「${j.name}」${label(j, t)}`, { job: j.id, device: dev.id });
      return { ok: true };
    });
  }
  function endJob(j, result) {
    run("update jobs set state='done', finished=?, meta=json_set(coalesce(meta,'{}'),'$.result',json(?)) where id=?", clock(), S(result || {}), j.id);
    event("jobdone", `「${j.name}」全部完成`, { job: j.id });
  }
  // 到点收尾（每日一轮的 until）：没人领的小任务不做了；正在算的让它算完。
  //   返回 "wait"（还有在算的）、"empty"（一个都没做成）、"done"（收好了，后面的步骤可以开始）
  function cut(jobId) {
    return tx(() => {
      const j = one("select * from jobs where id=?", jobId);
      if (!j || j.state === "done") return "done";
      const dropped = Number(run("update tasks set state='dropped' where job_id=? and state='queued'", j.id).changes);
      const leased = one("select count(*) as n from tasks where job_id=? and state='leased'", j.id).n;
      const done = all("select * from tasks where job_id=? and kind='run' and state='done' order by id", j.id);
      if (j.kind === "map") run("update jobs set total=?, done=? where id=?", done.length + leased, done.length, j.id);
      if (dropped) event("cut", `「${j.name}」到点了：已经做了 ${done.length} 个${leased ? `，还有 ${leased} 个正在算的算完就收尾` : "，收尾"}`, { job: j.id });
      if (leased) return "wait";
      if (!done.length) return "empty";
      const last = J(done[done.length - 1].result, {});
      endJob(j, j.kind === "relay" ? last : done.length === 1 ? last : undefined);
      return "done";
    });
  }
  // 一直开着的任务（随时有人开着就画）：快领完了再补一批
  function addTasks(jobId, n) {
    return tx(() => {
      const j = one("select * from jobs where id=?", jobId);
      if (!j || j.kind !== "map") return 0;
      const from = (one("select coalesce(max(seq),-1)+1 as n from tasks where job_id=?", jobId) || {}).n || 0;
      for (let i = 0; i < n; i++) run("insert into tasks(job_id,kind,seq,input,state) values(?,?,?,?,?)", jobId, "run", from + i, S({ i: from + i }), "queued");
      run("update jobs set total=(select count(*) from tasks where job_id=? and state!='dropped') where id=?", jobId, jobId);
      return n;
    });
  }
  // 换下来（配方或模型更新了）：没人领的不做了，正在算的算完；一个都没做的直接结束
  function retire(jobId) {
    const c = cut(jobId);
    if (c === "empty") run("update jobs set state='done', finished=? where id=? and state!='done'", clock(), jobId);
    return c;
  }
  // 导入的录音：记在「导入的录音」这个任务下，算这位老师的（训练声音时一起用）
  function importVoice({ member, key, name, size }) {
    if (!/^imports\/[\w.\-]+$/.test(String(key || ""))) throw new Error("文件不对");
    const m = one("select * from members where name=?", String(member || ""));
    if (!m) throw new Error("没有叫「" + member + "」的成员（要先用邀请链接加入）");
    const find = () => one("select * from jobs where kind='record' and json_extract(params,'$.purpose')='voice-import' order by id limit 1");
    if (!find()) createJob({ name: "导入的录音", stage: "阶段 1 · 数据", kind: "record", params: { purpose: "voice-import", perMember: true, items: [] } });
    return tx(() => {
      const j = find();
      const tid = Number(run("insert into tasks(job_id,kind,seq,input,state,member_id,finished,result) values(?,?,?,?,?,?,?,?)", j.id, "human", 0, S({ import: name }), "done", m.id, clock(), S({ imported: true })).lastInsertRowid);
      run("insert into outputs(job_id,task_id,name,key,size,created) values(?,?,?,?,?,?)", j.id, tid, String(name || key).slice(0, 120), key, +size || 0, clock());
      event("record", `导入了${m.name}的录音「${name}」`, { job: j.id, member: m.id });
      return { ok: true };
    });
  }
  // 某位老师的声音数据：录的每一句（有讲稿）+ 导入的整段录音（没有讲稿，要先切开、识别）
  // 控制中心「老师的声音」：每位成员录了几句、导入了哪些录音 / 讲课视频
  function voices() {
    return all("select id, name from members where disabled=0 order by id").map((m) => {
      const rows = all(`select o.name, o.size, o.created, json_extract(j.params,'$.purpose') as purpose from outputs o join tasks t on t.id=o.task_id join jobs j on j.id=o.job_id
        where j.kind='record' and t.member_id=? and t.state='done' and json_extract(j.params,'$.purpose') like 'voice%' order by o.id`, m.id);
      const imports = rows.filter((r) => r.purpose === "voice-import").map((r) => ({ name: r.name, size: r.size, created: r.created }));
      return { member: m.name, recs: rows.filter((r) => r.purpose !== "voice-import" && /\.webm$/.test(r.name)).length, imports };
    });
  }
  // 讲课视频里的老师不一定装了捞捞算力：先按名字登记成成员（以后她用邀请链接加入、填同一个名字，就是同一个人）
  function addMember(name) {
    name = String(name || "").trim().slice(0, 30);
    if (!name || /[<>"'&]/.test(name)) throw new Error("名字不对");
    if (!one("select 1 from members where name=?", name)) { run("insert into members(name,role,created) values(?,?,?)", name, "member", clock()); event("join", `登记了老师「${name}」（还没装捞捞算力也能先传她的讲课视频）`); }
    return { ok: true, name };
  }
  function voiceData(memberName) {
    const m = one("select * from members where name=?", String(memberName || ""));
    if (!m) return { files: {}, texts: {} };
    const files = {}, texts = {};
    all(`select o.key, o.name, t.input, json_extract(j.params,'$.purpose') as purpose from outputs o join tasks t on t.id=o.task_id join jobs j on j.id=o.job_id
         where j.kind='record' and t.member_id=? and t.state='done' and json_extract(j.params,'$.purpose') like 'voice%' order by o.id limit 5000`, m.id).forEach((o, n) => {
      if (o.purpose === "voice-import") { files["imp" + n] = o.key; return; }
      const k = /^s(\d{3})\.webm$/.exec(o.name);
      if (!k) return;
      const line = ((J(o.input, {}) || {}).lines || [])[+k[1]];
      if (!line) return;
      files["rec" + n] = o.key; texts["rec" + n] = line;
    });
    return { files, texts };
  }
  // 训练要用的人工审核结果：只给手上正领着这个任务的电脑（params.dataset 写的是哪一类审核）
  function dataset(dev, { task }) {
    const t = mine(dev, task);
    if (!t) throw new Error("这个任务已经不归你了");
    const tag = (J(one("select params from jobs where id=?", t.job_id).params, {}) || {}).dataset;
    if (!tag) throw new Error("这个任务不用审核数据");
    return all("select r.id, r.job_id, r.kind, r.payload, r.result, r.created from reviews r where r.state='done' and json_extract(r.payload,'$.tag')=? order by r.id", String(tag))
      .map((r) => ({ id: r.id, job: r.job_id, kind: r.kind, payload: J(r.payload, {}), result: J(r.result, {}), created: r.created }));
  }
  // 出错了；release=true 是老师要用电脑了（不算失败次数）
  // env=true 是那台电脑自己的环境有问题（包装不上、引擎起不来）：也不算任务失败，交给别的电脑
  function fail(dev, { task, error, release, env }) {
    const t = mine(dev, task);
    if (!t) return { ok: true };
    // 旧版客户端不会说 env：从报错认出来（包装不上、没装引擎、客户端太旧，都是那台电脑的事）
    if (!release && ENV_ERR.test(String(error || ""))) env = true;
    if (env) release = true;
    // 报错自动归类：已知的、不是任务本身的错（显存、显卡、被系统结束、磁盘、网络……）→ 交给别的电脑、不算失败次数（来回超过 8 次照常算）
    const ck = classifyError(error);
    let auto = false;
    if (!release && ck.act === "release" && t.attempts < 8) { release = true; auto = true; }
    run("update tasks set state='queued', device_id=null, prev_dev=null, lease_until=null, error=?, errors=errors+? where id=?", String(error || "").slice(0, 2000), release ? 0 : 1, t.id);
    run("update devices set task_id=null where id=?", dev.id);
    const j = one("select * from jobs where id=?", t.job_id);
    if (!release && t.errors + 1 >= MAX_ATTEMPTS) run("update tasks set state='failed' where id=?", t.id);
    if (auto) { event("error", `【${ck.name}·已知问题，自动处理】${dev.member_name}的「${dev.name}」算「${j.name}」出错了，任务交给别的电脑、不算失败：${String(error || "").split("\n").filter(Boolean).pop() || "没说原因"}`, { job: j.id, device: dev.id }); return { ok: true, kind: ck.kind }; }
    event(release && !env ? "release" : "error", release ? env ? `${dev.member_name}的「${dev.name}」现在算不了「${j.name}」（这台电脑的环境有问题，任务交给别人）：${String(error || "").split("\n").filter(Boolean).pop() || "没说原因"}` : `${dev.member_name}的「${dev.name}」要用电脑了，「${j.name}」交给别人接着算` : `${dev.member_name}的「${dev.name}」算「${j.name}」出错了：${String(error || "").split("\n").filter(Boolean).pop() || "没说原因"}`, { job: j.id, device: dev.id });
    return { ok: true };
  }

  // ---------- 人工任务：录表情 ----------
  function humanNext(dev, jobId) {
    sweep();
    return tx(() => {
      const cur = one("select t.* from tasks t join jobs j on j.id=t.job_id where t.kind='human' and t.state='leased' and t.member_id=? and j.state='active' and (? is null or t.job_id=?) limit 1", dev.member_id, jobId || null, jobId || null);
      let t = cur || one("select t.* from tasks t join jobs j on j.id=t.job_id where t.kind='human' and t.state='queued' and j.state='active' and not coalesce(json_extract(j.params,'$.perMember'),0) and (? is null or t.job_id=?) order by j.priority desc, t.seq asc limit 1", jobId || null, jobId || null);
      // 每个人都要录全部的（录声音：每位老师的声音单独训练）：这个人还没录的下一段，现建一个任务给他
      if (!t) {
        for (const pj of all("select * from jobs where kind='record' and state='active' and json_extract(params,'$.perMember') and (? is null or id=?) order by priority desc, id asc", jobId || null, jobId || null)) {
          const items = (J(pj.params, {}) || {}).items || [];
          const mine = new Set(all("select seq from tasks where job_id=? and member_id=? and state in ('leased','done')", pj.id, dev.member_id).map((x) => x.seq));
          const seq = items.findIndex((_, i) => !mine.has(i));
          if (seq < 0) continue;
          const old = one("select * from tasks where job_id=? and member_id=? and seq=? and state='queued'", pj.id, dev.member_id, seq);
          const id = old ? old.id : Number(run("insert into tasks(job_id,kind,seq,input,state,member_id) values(?,?,?,?,?,?)", pj.id, "human", seq, S(items[seq]), "queued", dev.member_id).lastInsertRowid);
          run("update jobs set total=(select count(*) from tasks where job_id=?) + 0 where id=?", pj.id, pj.id);
          t = one("select * from tasks where id=?", id);
          break;
        }
      }
      if (!t) return null;
      if (!cur) run("update tasks set state='leased', device_id=?, member_id=?, lease_until=?, started=?, attempts=attempts+1 where id=?", dev.id, dev.member_id, clock() + 6 * 3600e3, clock(), t.id);
      const j = one("select * from jobs where id=?", t.job_id);
      return { task: { id: t.id, seq: t.seq, input: J(t.input, {}) }, job: { id: j.id, name: j.name, params: J(j.params, {}), done: j.done, total: j.total } };
    });
  }
  function humanDone(dev, { task, outputs = [], result = {} }) {
    return tx(() => {
      const t = one("select * from tasks where id=? and kind='human' and member_id=? and state='leased'", task, dev.member_id);
      if (!t) throw new Error("这一段已经交过了");
      run("update tasks set state='done', finished=?, result=?, device_id=? where id=?", clock(), S(result), dev.id, t.id);
      for (const o of outputs) run("insert into outputs(job_id,task_id,name,key,size,created) values(?,?,?,?,?,?)", t.job_id, t.id, o.name, o.key, o.size || 0, clock());
      run("update jobs set done=(select count(*) from tasks where job_id=? and state='done') where id=?", t.job_id, t.job_id);
      const pts = (result.secs || 60) / 60 * 3;
      run("update members set points=points+? where id=?", pts, dev.member_id);
      const j = one("select * from jobs where id=?", t.job_id);
      if (j.done >= j.total && !(J(j.params, {}) || {}).perMember) endJob(j);   // 每个人都录的：一直开着，新同事来了也能录
      event("record", `${dev.member_name}录好了「${j.name}」第 ${t.seq + 1} 段`, { job: j.id, device: dev.id, member: dev.member_id });
      return { ok: true };
    });
  }

  // ---------- 人工审核：大家都能做 ----------
  function reviewNext(dev) {
    return one("select r.*, j.name as job_name from reviews r join jobs j on j.id=r.job_id where r.state='open' and not exists(select 1 from votes v where v.review_id=r.id and v.member_id=?) order by r.votes desc, r.id asc limit 1", dev.member_id) || null;
  }
  function vote(dev, { review, choice }) {
    return tx(() => {
      const r = one("select * from reviews where id=?", review);
      if (!r) throw new Error("没有这一条");
      if (r.state !== "open") return { ok: true, closed: true };
      const p = J(r.payload, {});
      const allowed = p.choices ? p.choices.map((c) => c.id || c) : r.kind === "ab" ? ["a", "b", "same", "bad"] : ["pass", "fail", "skip"];
      if (!allowed.includes(choice)) throw new Error("选项不对");
      try { run("insert into votes(review_id,member_id,choice,created) values(?,?,?,?)", r.id, dev.member_id, choice, clock()); } catch (e) { return { ok: true, dup: true }; }
      run("update reviews set votes=votes+1 where id=?", r.id);
      run("update members set reviews=reviews+1, points=points+1 where id=?", dev.member_id);
      const vs = all("select choice, count(*) as n from votes where review_id=? and choice!='skip' group by choice order by n desc", r.id);
      const total = vs.reduce((a, b) => a + b.n, 0);
      // 够票数、而且第一名过半就定下来；票数到两倍还分不出来，也定下来（记成平局）
      if ((total >= r.need && vs[0] && vs[0].n * 2 > total) || total >= r.need * 2) {
        const res = { choice: vs[0] && vs[0].n * 2 > total ? vs[0].choice : "tie", votes: Object.fromEntries(vs.map((v) => [v.choice, v.n])) };
        run("update reviews set state='done', result=? where id=?", S(res), r.id);
      }
      return { ok: true };
    });
  }

  // ---------- 看板 ----------
  function devicesView(admin) {
    return all("select d.*, m.name as member_name, t.job_id, t.progress, j.name as job_name from devices d join members m on m.id=d.member_id left join tasks t on t.id=d.task_id left join jobs j on j.id=t.job_id where d.disabled=0 order by d.id").map((d) => {
      const online = clock() - (d.last_seen || 0) < 90000;
      const info = J(d.info, {}) || {};
      return { id: d.id, name: d.name, member: d.member_name, online, state: online ? (d.task_id ? "busy" : d.state || "idle") : "offline", gpu: info.gpu || "", vram: info.vram || 0, ram: info.ram || 0, version: info.version || "", task: d.task_id ? { job: d.job_id, name: d.job_name, progress: d.progress } : null, secs: d.secs, tasks: d.tasks, live: J(d.live, null), lastSeen: d.last_seen, ...(admin ? { info } : {}) };
    });
  }
  function jobsView() {
    return all("select j.*, s.name as stage_name, s.sort as stage_sort from jobs j left join stages s on s.id=j.stage_id order by coalesce(s.sort, 999), j.id").map((j) => {
      const c = Object.fromEntries(all("select state, count(*) as n from tasks where job_id=? group by state", j.id).map((x) => [x.state, x.n]));
      const rv = one("select count(*) as n, sum(state='done') as d from reviews where job_id=?", j.id);
      const pct = j.state === "done" ? 1 : j.total ? Math.min(1, j.done / j.total) : 0;
      // 速度：最近完成的任务的平均间隔 → 预计还要多久
      let eta = null;
      if (j.state === "active" && j.total && j.done) { const el = (clock() - j.created) / 1000; eta = Math.round(el / j.done * (j.total - j.done)); }
      const meta = J(j.meta, {}) || {};
      return { id: j.id, name: j.name, stage: j.stage_name, kind: j.kind, state: j.state, priority: j.priority, done: j.done, total: j.total, pct, eta, tasks: c, reviews: { total: rv.n || 0, done: rv.d || 0 }, created: j.created, finished: j.finished, round: meta.round, result: meta.result || null, note: j.note, recipe: j.recipe_id };
    });
  }
  // 移出训练网的电脑（控制中心「移出的电脑」：点错了能加回来，口令照旧能用）
  const removedDevices = () => all("select d.id, d.name, m.name as member, d.last_seen from devices d join members m on m.id=d.member_id where d.disabled=1 and m.disabled=0 order by d.last_seen desc limit 30");
  function overview(admin) {
    const jobs = jobsView();
    const stages = all("select * from stages order by sort").map((s) => {
      const js = jobs.filter((j) => j.stage === s.name);
      return { name: s.name, note: s.note, jobs: js.length, pct: js.length ? js.reduce((a, b) => a + b.pct, 0) / js.length : 0 };
    });
    const devices = devicesView(admin);
    const total = jobs.length ? jobs.reduce((a, b) => a + b.pct, 0) / jobs.length : 0;
    return { removed: admin ? removedDevices() : undefined, 
      time: clock(), total, stages, jobs, devices,
      online: devices.filter((d) => d.online).length,
      busy: devices.filter((d) => d.state === "busy").length,
      reviewsOpen: (one("select count(*) as n from reviews where state='open'") || {}).n,
      events: all("select * from events order by id desc limit 40"),
      board: board(),
    };
  }
  function board() {
    return all("select m.id, m.name, m.points, m.secs, m.reviews, (select count(*) from devices d where d.member_id=m.id and d.disabled=0) as devices, (select count(*) from tasks t where t.member_id=m.id and t.state='done' and t.kind='human') as records from members m where m.disabled=0 order by m.points desc");
  }
  function jobDetail(id) {
    const j = jobsView().find((x) => x.id === +id);
    if (!j) return null;
    const ks = all("select distinct k from metrics where job_id=?", id).map((x) => x.k);
    const curves = Object.fromEntries(ks.map((k) => [k, all("select step, v from metrics where job_id=? and k=? order by step, ts", id, k).filter((r, i, a) => i % Math.ceil(a.length / 400 || 1) === 0).map((r) => [r.step, r.v])]));
    const tasks = all("select t.id,t.kind,t.seq,t.round,t.state,t.attempts,t.errors,t.lost,t.progress,t.error,t.started,t.finished,d.name as device,m.name as member from tasks t left join devices d on d.id=t.device_id left join members m on m.id=t.member_id where t.job_id=? order by t.id desc limit 60", id);
    const ckpts = all("select step, round, kind, created from ckpts where job_id=? order by id desc limit 10", id);
    const outputs = all("select name, key, size from outputs where job_id=? order by id desc limit 200", id);
    const reviews = all("select id, kind, state, votes, result, payload from reviews where job_id=? order by id desc limit 200", id).map((r) => ({ ...r, result: J(r.result), payload: J(r.payload) }));
    return { ...j, curves, tasks, ckpts, outputs, reviews };
  }
  function setJob(id, { state, priority }) {
    const j = one("select * from jobs where id=?", id);
    if (!j) throw new Error("没有这个任务");
    if (state && ["active", "paused"].includes(state) && j.state !== "done") { run("update jobs set state=? where id=?", state, id); event("job", `「${j.name}」${state === "paused" ? "暂停了" : "继续"}`, { job: id }); }
    if (priority != null) run("update jobs set priority=? where id=?", +priority, id);
    return { ok: true };
  }
  function setDevice(id, { disabled }) { run("update devices set disabled=? where id=?", disabled ? 1 : 0, id); if (disabled) { const d = one("select * from devices where id=?", id); if (d && d.task_id) run("update tasks set state='queued', device_id=null, lease_until=null where id=? and state='leased'", d.task_id); } return { ok: true }; }
  function retry(jobId) { run("update tasks set state='queued', errors=0, lost=0, error=null where job_id=? and state='failed'", jobId); run("update jobs set state='active' where id=? and state!='done'", jobId); return { ok: true }; }

  // ---------- 同一个局域网的几台电脑连起来算（llama.cpp RPC：一台主机 + 几台帮手，模型按层分到几台的显卡上）----------
  //   · 电脑报自己的局域网地址（只报 10.x / 172.16-31.x / 192.168.x）、能不能当帮手（客户端带 rpc-server）
  //   · 调度中心让同一个出口地址、同一个网段的电脑互相测一下：连不连得通（校园 Wi-Fi 常开「客户端隔离」）、每秒多少 MB
  //   · 成组的活（req.gang = { size, minMbps }）：主机领活时，同时把测通过的几台空闲电脑拉来当帮手；活结束帮手自动放回
  const ipNum = (ip) => String(ip || "").split(".").reduce((a, x) => a * 256 + (+x || 0), 0);
  const sameNet = (a, b) => { const m = ipNum(a.mask || "255.255.255.0"); return (ipNum(a.ip) & m) >>> 0 === (ipNum(b.ip) & m) >>> 0 && (ipNum(b.mask || "255.255.255.0") === m); };
  const lanOf = (d) => { const i = J(d.info, {}) || {}; return { lan: Array.isArray(i.lan) ? i.lan.slice(0, 8) : [], port: +i.lanPort || 0, rpc: !!i.rpc, rpcPort: +i.rpcPort || 50052, pubip: i.pubip || "" }; };
  function lanKey(id) { let k = kv.get("lankey:" + id); if (!k) { k = rid(18); kv.set("lankey:" + id, k); } return k; }
  // 两台之间测过、通的：网速（MB/秒）；没测过 / 不通：null
  function link(a, b) {
    const r = one("select * from lan_links where ((a=? and b=?) or (a=? and b=?)) and at>? order by at desc limit 1", a, b, b, a, clock() - 24 * 3600e3);
    return r && r.ok ? r.mbps || 0 : null;
  }
  // 心跳的时候顺便告诉电脑：局域网口令、要不要和谁测一下、要不要当帮手
  function lanExtras(dev, info) {
    const out = {};
    const me = lanOf({ info: S(info || {}) });
    if (me.lan.length && me.port) out.lanKey = lanKey(dev.id);
    // 帮手：主机的活还在算 → 接着开着 rpc-server；活结束了 → 放回
    const h = one("select h.*, t.state from rpc_helpers h left join tasks t on t.id=h.task_id where h.device_id=?", dev.id);
    if (h) { if (h.state === "leased") out.rpc = { task: h.task_id, port: h.port, ip: h.ip }; else run("delete from rpc_helpers where device_id=?", dev.id); }
    // 该测了：同一个出口地址、同一个网段、在线、6 小时内没测过的（每台电脑 20 分钟最多派一次）
    if (me.lan.length && me.port && clock() - (+kv.get("lantest_at:" + dev.id) || 0) > 20 * 60e3) {
      const peers = [];
      for (const d of all("select * from devices where id!=? and last_seen>? and coalesce(disabled,0)=0", dev.id, clock() - 120e3)) {
        const o = lanOf(d);
        if (!o.port || !o.lan.length || (me.pubip && o.pubip && me.pubip !== o.pubip)) continue;
        if (one("select 1 from lan_links where ((a=? and b=?) or (a=? and b=?)) and at>?", dev.id, d.id, d.id, dev.id, clock() - 6 * 3600e3)) continue;
        const ip = o.lan.find((x) => me.lan.some((y) => sameNet(x, y)));
        if (ip) peers.push({ id: d.id, ip: ip.ip, port: o.port, key: lanKey(d.id) });
        if (peers.length >= 4) break;
      }
      if (peers.length) { out.lantest = peers; kv.set("lantest_at:" + dev.id, clock()); }
    }
    return out;
  }
  function lanReport(dev, { results } = {}) {
    let n = 0;
    for (const r of Array.isArray(results) ? results.slice(0, 20) : []) {
      const b = +r.peer;
      if (!b || b === dev.id) continue;
      run("insert into lan_links(a,b,ok,rtt,mbps,at) values(?,?,?,?,?,?) on conflict(a,b) do update set ok=excluded.ok, rtt=excluded.rtt, mbps=excluded.mbps, at=excluded.at", dev.id, b, r.ok ? 1 : 0, +r.rtt || null, +r.mbps || null, clock());
      n++;
    }
    if (n) event("lan", `${dev.member_name}的「${dev.name}」测了局域网里的 ${n} 台：` + (results || []).map((r) => (r.ok ? `通（${Math.round(r.mbps || 0)}MB/秒）` : "不通")).join("、"), { device: dev.id });
    return { ok: true, n };
  }
  // 主机领成组的活：找齐 size-1 台空闲、测通过、网速够的帮手（显卡越空的越先）；找不齐返回 null（这个活先不给它）
  function pickHelpers(dev, gang) {
    const need = Math.max(0, (+gang.size || 2) - 1), minMbps = +gang.minMbps || 0;
    const busy = new Set(all("select h.device_id from rpc_helpers h join tasks t on t.id=h.task_id where t.state='leased'").map((r) => r.device_id));
    const cands = [];
    for (const d of all("select * from devices where id!=? and last_seen>? and task_id is null and state='idle' and coalesce(disabled,0)=0", dev.id, clock() - 90e3)) {
      if (busy.has(d.id)) continue;
      const o = lanOf(d), mb = link(dev.id, d.id);
      if (!o.rpc || mb == null || mb < minMbps) continue;
      const me = lanOf(dev), ip = o.lan.find((x) => me.lan.some((y) => sameNet(x, y)));
      if (!ip) continue;
      cands.push({ d, ip: ip.ip, port: o.rpcPort, mb, vram: +(J(d.info, {}) || {}).vram || 0 });
    }
    cands.sort((a, b) => b.vram - a.vram || b.mb - a.mb);
    return cands.length >= need ? cands.slice(0, need) : null;
  }
  const lanView = () => ({ devices: all("select d.id, d.name, m.name as member, d.info, d.last_seen from devices d join members m on m.id=d.member_id").map((d) => ({ id: d.id, name: d.name, member: d.member, ...lanOf(d), online: d.last_seen > clock() - 120e3 })).filter((d) => d.lan.length),
    links: all("select * from lan_links where at>? order by at desc", clock() - 7 * 86400e3), helpers: all("select * from rpc_helpers") });

  // ---------- 每天一份简报（北京时间早上 8 点，放进「动态」）：昨天算了多少、出了什么错（按类别）、发布了哪些模型、新版推得怎么样 ----------
  function brief(since = clock() - 86400e3) {
    const n = (sql, ...a) => (one(sql, ...a) || {}).n || 0;
    const done = n("select count(*) as n from tasks where state='done' and finished>=?", since);
    const errs = {};
    for (const e of all("select msg, device_id from events where type='error' and ts>=?", since)) { const c = classifyError(e.msg); const x = (errs[c.kind] = errs[c.kind] || { name: c.name, n: 0, devices: new Set() }); x.n++; if (e.device_id) x.devices.add(e.device_id); }
    const errList = Object.entries(errs).map(([k, v]) => ({ kind: k, name: v.name, n: v.n, devices: v.devices.size })).sort((a, b) => b.n - a.n);
    let models = [];
    try { models = all("select name, version, state, note from models where created>=? order by id", since); } catch (e) {}
    const online = n("select count(*) as n from devices where last_seen>=?", since);
    const ro = all("select version, stage, note from rollout where stage_at>=? or started>=?", since, since);
    const failedTasks = n("select count(*) as n from tasks where state='failed' and coalesce(finished, lease_until, started, 0)>=?", since);
    const lines = [`昨天 ${online} 台电脑在线，算完 ${done} 个小任务${failedTasks ? `，${failedTasks} 个彻底失败` : ""}。`];
    lines.push(errList.length ? "出错：" + errList.map((e) => `${e.name} ${e.n} 次（${e.devices} 台电脑）`).join("；") + "。" : "没有出错。");
    if (models.length) lines.push("模型：" + models.map((m) => `「${m.name}」第 ${m.version} 版${m.state === "released" ? "发布了" : m.state === "candidate" ? "等你点发布" : "没发布（" + (m.note || "") + "）"}`).join("；") + "。");
    if (ro.length) lines.push("新版推送：" + ro.map((r) => `${r.version} ${({ canary: "先一台试", half: "推给一半", all: "推给全部", paused: "停推了" })[r.stage] || r.stage}`).join("；") + "。");
    const todo = errList.filter((e) => ["disk", "old", "env"].includes(e.kind)).map((e) => ({ disk: "有电脑磁盘满了：在控制中心看是哪台，清一清", old: "有电脑的客户端太旧：等它自动更新，或者遥控「立刻更新」", env: "有电脑环境没装好：在控制中心看出错信息" })[e.kind]);
    if (todo.length) lines.push("要你看一眼的：" + todo.join("；") + "。");
    return { since, done, failed: failedTasks, online, errors: errList, models, rollouts: ro, text: lines.join("") };
  }
  // 这台电脑正在算的任务要用的某个文件在存储里的名字（下载的后备路用：经调度中心转一道）
  const inputCache = new Map();
  function inputKey(dev, taskId, k) {
    const t = one("select * from tasks where id=? and state='leased' and device_id=?", +taskId, dev.id);
    if (!t) return null;
    let c = inputCache.get(t.id);
    if (!c || clock() - c.at > 10 * 60e3) { const pk = pack(t, dev); c = { at: clock(), files: { ...(pk.files || {}), ...(pk.recipe ? { "@recipe": pk.recipe.key } : {}) } }; inputCache.set(t.id, c); if (inputCache.size > 200) inputCache.delete(inputCache.keys().next().value); }
    return c.files[String(k)] || null;   // "@recipe"：这个任务的配方（电脑那边照样核对签名）
  }
  // 每分钟调一次：北京时间过了早上 8 点、今天还没发 → 发一份
  function dailyBrief() {
    const d = new Date(clock() + 8 * 3600e3), today = d.toISOString().slice(0, 10);
    if (d.getUTCHours() < 8 || kv.get("brief_day") === today) return null;
    kv.set("brief_day", today);
    const b = brief();
    event("brief", "【每日简报】" + b.text);
    return b;
  }

  return {
    db, kv, event, brief, dailyBrief, classifyError, inputKey, lanExtras, lanReport, lanView, on: (f) => (listeners.add(f), () => listeners.delete(f)),
    adminToken, isAdmin, invite, join, auth, removedDevices, heartbeat, addRecipe, stage, createJob, lease, renew, checkpoint, lostCkpt, finish, fail, sweep,
    humanNext, humanDone, reviewNext, vote, cut, retire, addTasks, dataset, importVoice, voiceData, voices, addMember, laneDevice, updateGate, setRollout, rollouts, sendCommand, commandDone, commandsOf, stats, deviceLogs, overview, jobDetail, devicesView, board, setJob, setDevice, retry,
    recipe: (id) => one("select * from recipes where id=?", id), recipes: () => all("select id,name,meta,created from recipes order by created desc"),
    review: (id) => one("select * from reviews where id=?", id),
    invites: () => all("select * from invites order by created desc limit 50"),
    exportReviews: (jobId) => all("select r.id, r.kind, r.payload, r.result, r.state from reviews r where r.job_id=?", jobId).map((r) => ({ ...r, payload: J(r.payload), result: J(r.result) })),
    outputs: (jobId) => all("select * from outputs where job_id=? order by id", jobId),
    close: () => db.close(),
  };
}

module.exports = { open, hash };
