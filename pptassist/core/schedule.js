// 捞小智的定时任务：到点让捞小智做一件事 / 提醒一下 / 在 Blender 里跑点东西
//   存在 schedule.json（这台电脑上），时间都按这台电脑的本地时间算
//   一个任务：{ id, name, kind: "prompt" | "remind" | "blender", text, when, speak, on, next, last, runs: [{ at, ok, chat, summary, error }] }
//   when：{ repeat: "once", date: "YYYY-MM-DD", time: "HH:MM" }
//        { repeat: "daily" | "weekdays", time }
//        { repeat: "weekly", days: [1..7]（1 是周一）, time }
//        { repeat: "monthly", day: 1..31, time }
//        { repeat: "interval", every: 分钟（≥ 5）, from?: "HH:MM", to?: "HH:MM" }（只在这段时间里每隔几分钟一次）
//   软件关着的时候错过的：重新打开后 12 小时内的补做一次，更早的跳过（不会一下子补一堆）
"use strict";
const fs = require("fs");
const path = require("path");

const KINDS = { prompt: "让捞小智做一件事", remind: "提醒", blender: "在 Blender 里做" };
const WD = ["", "一", "二", "三", "四", "五", "六", "日"];
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const isoWd = (d) => ((d.getDay() + 6) % 7) + 1;   // 1 周一 … 7 周日
function parseHm(s) {
  const m = /^\s*(\d{1,2})[:：](\d{2})\s*$/.exec(String(s || ""));
  if (!m || +m[1] > 23 || +m[2] > 59) return null;
  return [+m[1], +m[2]];
}
const at = (d, [h, mi]) => { const x = new Date(d); x.setHours(h, mi, 0, 0); return x; };

// 规范化 + 检查：说不清的直接报错（给界面和模型看的中文）
function normWhen(w) {
  w = w || {};
  const repeat = String(w.repeat || "once");
  const out = { repeat };
  if (repeat === "interval") {
    const every = Math.round(+w.every);
    if (!(every >= 5 && every <= 24 * 60)) throw new Error("每隔多少分钟：5～1440 之间");
    out.every = every;
    if (w.from || w.to) { if (!parseHm(w.from) || !parseHm(w.to)) throw new Error("时间段写成 08:00 到 18:00 这样"); out.from = w.from; out.to = w.to; }
    return out;
  }
  const t = parseHm(w.time);
  if (!t) throw new Error("几点：写成 07:30 这样");
  out.time = `${pad(t[0])}:${pad(t[1])}`;
  if (repeat === "once") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(w.date || "")) || isNaN(new Date(w.date + "T00:00:00"))) throw new Error("哪一天：写成 2026-12-01 这样");
    out.date = w.date;
  } else if (repeat === "weekly") {
    const days = [...new Set((Array.isArray(w.days) ? w.days : [w.days]).map((x) => Math.round(+x)).filter((x) => x >= 1 && x <= 7))].sort();
    if (!days.length) throw new Error("每周几：至少选一天（1 是周一，7 是周日）");
    out.days = days;
  } else if (repeat === "monthly") {
    const day = Math.round(+w.day);
    if (!(day >= 1 && day <= 31)) throw new Error("每月几号：1～31");
    out.day = day;
  } else if (repeat !== "daily" && repeat !== "weekdays") throw new Error("重复：once 一次 / daily 每天 / weekdays 工作日 / weekly 每周 / monthly 每月 / interval 每隔几分钟");
  return out;
}

// 从 from（不含）往后，下一次该跑的时间；没有了（一次性的过了）就是 null
function nextRun(w, from) {
  from = new Date(from);
  if (w.repeat === "interval") {
    const step = w.every * 60000;
    let t = new Date(Math.floor(from.getTime() / step) * step + step);   // 对齐到整点的倍数（每 30 分钟：:00 和 :30）
    if (!w.from) return t;
    const a = parseHm(w.from), b = parseHm(w.to);
    for (let i = 0; i < 3 * 24 * 60 / Math.max(5, w.every) + 2; i++, t = new Date(t.getTime() + step)) {
      const m = t.getHours() * 60 + t.getMinutes(), lo = a[0] * 60 + a[1], hi = b[0] * 60 + b[1];
      if (lo <= hi ? m >= lo && m <= hi : m >= lo || m <= hi) return t;
    }
    return null;
  }
  const tm = parseHm(w.time);
  if (w.repeat === "once") { const t = at(new Date(w.date + "T00:00:00"), tm); return t > from ? t : null; }
  for (let i = 0; i <= 400; i++) {
    const d = new Date(from); d.setDate(d.getDate() + i);
    const t = at(d, tm);
    if (t <= from) continue;
    const wd = isoWd(t);
    if (w.repeat === "daily") return t;
    if (w.repeat === "weekdays" && wd <= 5) return t;
    if (w.repeat === "weekly" && w.days.includes(wd)) return t;
    if (w.repeat === "monthly") {
      const last = new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate();   // 31 号这种：小月就在月底那天
      if (t.getDate() === Math.min(w.day, last)) return t;
    }
  }
  return null;
}

// 给人看的：「每个工作日 07:30」「12 月 1 日 08:00（一次）」
function describe(w) {
  if (w.repeat === "interval") return `每 ${w.every >= 60 && w.every % 60 === 0 ? w.every / 60 + " 小时" : w.every + " 分钟"}${w.from ? `（${w.from}～${w.to}）` : ""}`;
  if (w.repeat === "once") { const d = new Date(w.date + "T00:00:00"); return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${w.time}（一次）`; }
  if (w.repeat === "daily") return `每天 ${w.time}`;
  if (w.repeat === "weekdays") return `每个工作日 ${w.time}`;
  if (w.repeat === "weekly") return `每周${w.days.map((d) => WD[d]).join("、")} ${w.time}`;
  if (w.repeat === "monthly") return `每月 ${w.day} 号 ${w.time}`;
  return "";
}

function create(o = {}) {
  const now = o.now || (() => new Date());
  const FILE = typeof o.file === "function" ? o.file : () => o.file;
  const MISS = o.missWindowMs || 12 * 3600e3;
  let st = { tasks: [] };
  try { const j = JSON.parse(fs.readFileSync(FILE(), "utf8")); if (j && Array.isArray(j.tasks)) st = j; } catch (e) {}
  const save = () => { try { const f = FILE(); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + ".tmp", JSON.stringify(st, null, 1)); fs.renameSync(f + ".tmp", f); } catch (e) {} };
  const find = (id) => { const t = st.tasks.find((x) => x.id === id); if (!t) throw new Error("没有这个定时任务（可能已经删了）"); return t; };
  const view = (t) => ({ ...t, whenText: describe(t.when), kindText: KINDS[t.kind], nextText: t.next ? `${ymd(new Date(t.next))} ${hm(new Date(t.next))}` : null, runs: (t.runs || []).slice(0, 10) });

  function clean(a, old = {}) {
    const kind = KINDS[a.kind] ? a.kind : old.kind || "prompt";
    const text = String(a.text != null ? a.text : old.text || "").trim().slice(0, 2000);
    if (!text) throw new Error(kind === "remind" ? "提醒什么：写一句话" : "要做什么：写一句话（就像在对话框里说的那样）");
    const name = String(a.name != null ? a.name : old.name || "").trim().slice(0, 40) || text.replace(/\s+/g, " ").slice(0, 20);
    const when = normWhen(a.when || old.when);
    const out = { kind, name, text, when, speak: a.speak != null ? !!a.speak : old.speak != null ? old.speak : kind === "remind", on: a.on != null ? !!a.on : old.on != null ? old.on : true };
    if (kind === "blender" && (a.blend != null || old.blend)) out.blend = String(a.blend != null ? a.blend : old.blend || "").trim() || null;
    return out;
  }
  function add(a) {
    const t = { id: "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...clean(a || {}), created: now().getTime(), runs: [] };
    const n = nextRun(t.when, now());
    if (!n) throw new Error("这个时间已经过了：换一个以后的时间");
    t.next = n.getTime();
    st.tasks.push(t); save();
    return view(t);
  }
  function update(id, a) {
    const t = find(id); Object.assign(t, clean(a || {}, t));
    const n = t.on ? nextRun(t.when, now()) : null; t.next = n ? n.getTime() : null;
    if (t.on && !n) t.on = false;
    save(); return view(t);
  }
  function remove(id) { find(id); st.tasks = st.tasks.filter((x) => x.id !== id); save(); return true; }
  const list = () => st.tasks.slice().sort((a, b) => (a.next || 9e15) - (b.next || 9e15)).map(view);

  // 到点的：返回要跑的任务（同时把它们的「下一次」往后挪，防止重复跑）；错过太久的跳过
  function due() {
    const t0 = now().getTime(), out = [];
    let changed = false;
    for (const t of st.tasks) {
      if (!t.on || !t.next || t.next > t0) continue;
      changed = true;
      const late = t0 - t.next;
      const n = nextRun(t.when, new Date(t0));
      if (late > MISS) { (t.runs = t.runs || []).unshift({ at: t.next, ok: false, skipped: true, error: "那时候捞小智没开着，错过太久了，跳过" }); t.runs = t.runs.slice(0, 20); }
      else out.push({ ...view(t), dueAt: t.next, late });
      t.next = n ? n.getTime() : null;
      if (!n) t.on = false;
    }
    if (changed) save();
    return out;
  }
  // 手动「现在跑一次」：不动下一次的时间
  function get(id) { return view(find(id)); }
  function record(id, r) {
    const t = st.tasks.find((x) => x.id === id); if (!t) return;
    t.last = { at: now().getTime(), ok: !!r.ok };
    (t.runs = t.runs || []).unshift({ at: now().getTime(), ok: !!r.ok, ...(r.chat ? { chat: r.chat } : {}), ...(r.summary ? { summary: String(r.summary).slice(0, 300) } : {}), ...(r.error ? { error: String(r.error).slice(0, 300) } : {}), ...(r.manual ? { manual: true } : {}) });
    t.runs = t.runs.slice(0, 20); save();
  }

  // ---------- 给捞小智的工具：对话里说「每天早上 7 点提醒我…」「每周五下午做一份本周小结」也能建 ----------
  const WHEN = { type: "object", description: "什么时候：repeat=once 一次（写 date YYYY-MM-DD 和 time HH:MM）/ daily 每天 / weekdays 工作日 / weekly 每周（days：1 周一…7 周日）/ monthly 每月（day）/ interval 每隔 every 分钟（可写 from、to 只在这段时间里）",
    properties: { repeat: { type: "string", enum: ["once", "daily", "weekdays", "weekly", "monthly", "interval"] }, time: { type: "string" }, date: { type: "string" }, days: { type: "array", items: { type: "integer" } }, day: { type: "integer" }, every: { type: "integer" }, from: { type: "string" }, to: { type: "string" } }, required: ["repeat"] };
  function tools() {
    return [
      { name: "schedule_add", desc: "建一个定时任务（到点自动做，捞小智要开着，可以缩到后台）。kind：remind 到点提醒（text 写提醒的话）/ prompt 到点让捞小智做一件事（text 写要它做的事，就像对它说的话，比如「整理今天的课表和要交的作业」）/ blender 到点在 Blender 里做（比如夜里渲染动画；blend 可以写要打开的 .blend）。说「明天」「下周三」先换算成日期。speak：做完 / 提醒时念出来", params: { kind: { type: "string", enum: Object.keys(KINDS) }, name: { type: "string", description: "短名字，列表里显示" }, text: { type: "string" }, when: WHEN, speak: { type: "boolean" }, blend: { type: "string" } }, req: ["kind", "text", "when"], changes: true,
        say: (a) => `建定时任务「${a.name || String(a.text || "").slice(0, 16)}」`, run: (a) => { const t = add(a); return { ok: true, id: t.id, name: t.name, when: t.whenText, next: t.nextText, note: "建好了，定时任务页能看到、能改；到点捞小智要开着（关窗口会留在后台）" }; } },
      { name: "schedule_list", desc: "看有哪些定时任务（下一次什么时候、上一次做得怎么样）", params: {}, say: () => "看定时任务", run: () => ({ count: st.tasks.length, tasks: list().map((t) => ({ id: t.id, name: t.name, kind: t.kindText, when: t.whenText, next: t.nextText, on: t.on, last: t.runs[0] ? { ok: t.runs[0].ok, summary: t.runs[0].summary, error: t.runs[0].error } : null })) }) },
      { name: "schedule_remove", desc: "删掉一个定时任务（id 从 schedule_list 拿）", params: { id: { type: "string" } }, req: ["id"], changes: true, say: () => "删定时任务", run: (a) => { const t = get(a.id); remove(a.id); return { ok: true, removed: t.name }; } },
      { name: "schedule_toggle", desc: "暂停 / 恢复一个定时任务（on=false 暂停）", params: { id: { type: "string" }, on: { type: "boolean" } }, req: ["id", "on"], changes: true, say: (a) => (a.on ? "恢复定时任务" : "暂停定时任务"), run: (a) => { const t = update(a.id, { on: !!a.on }); return { ok: true, name: t.name, on: t.on, next: t.nextText }; } },
    ];
  }
  return { add, update, remove, list, get, due, record, tools, describe, nextRun };
}

const RE = /提醒|定时|闹钟|到点|每天|每周|每月|每晚|每早|每个工作日|工作日|每隔|几点.{0,6}(叫|提醒|做)|日程|定时任务/;
module.exports = { create, nextRun, describe, normWhen, KINDS, RE };
