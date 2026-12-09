// 捞小智的定时任务：到点提醒、让后台的捞小智做一件事（不打扰界面上的对话）、做完存成一段对话、弹通知；
//   对话里说「每天 7 点提醒我…」就建一个；显卡被训练占着又没开云端就说清楚没做成
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const Show = require("../app/show");

const ok = (m) => console.log("✓ " + m);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lx-tasks-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(404); r.end("{}"); });
  await new Promise((d) => srv.listen(0, "127.0.0.1", d));
  const reqs = [];
  // 假的大模型：说「每天早上 7 点半提醒我看课表」→ 调 schedule_add；后台任务 → 直接回答
  const llama = http.createServer((q, r) => {
    let b = ""; q.on("data", (c) => (b += c));
    q.on("end", () => {
      const body = JSON.parse(b || "{}"); reqs.push(body); r.writeHead(200, { "content-type": "text/event-stream" });
      const ms = body.messages || [], last = ms[ms.length - 1] || {}, t = typeof last.content === "string" ? last.content : "";
      const say = (w) => { r.write(`data: ${JSON.stringify({ choices: [{ delta: { content: w } }] })}\n\n`); r.end("data: [DONE]\n\n"); };
      if (last.role === "user" && /提醒我看课表/.test(t)) {
        r.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "schedule_add", arguments: JSON.stringify({ kind: "remind", name: "看课表", text: "该看今天的课表了", when: { repeat: "weekdays", time: "07:30" } }) } }] } }] })}\n\n`);
        return r.end("data: [DONE]\n\n");
      }
      if (last.role === "tool") return say("建好了：每个工作日 07:30 提醒你看课表。");
      if (last.role === "user" && /定时任务「整理课表」/.test(t)) return say("做好了：今天有 3 节课，第一节 8:00 在 A302。");
      say("你好。");
    });
  });
  await new Promise((d) => llama.listen(0, "127.0.0.1", d));
  const llm = { ok: () => true, running: () => true, touch() {}, ensure: async () => `http://127.0.0.1:${llama.address().port}` };
  let clock = new Date("2026-11-30T07:00:00"), busy = null;
  const ev = [], notes = [];
  const dir = path.join(tmp, "show");
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "cloud.json"), JSON.stringify({ current: "local", offline: true }));   // 老师选了「纯离线模式」：对话走本机大模型（平时默认走云端）
  const show = Show.create({ dir: () => dir, server: () => `http://127.0.0.1:${srv.address().port}`, llm, send: (e) => ev.push(e), busy: () => busy, used: () => false,
    now: () => new Date(clock), noSchedule: true, notify: (t, b) => notes.push([t, b]) });

  // ---------- 对话里说一句就建好 ----------
  await show.send("每个工作日早上 7 点半提醒我看课表");
  let L = show.scheduleList().tasks;
  assert.equal(L.length, 1); assert.equal(L[0].kind, "remind"); assert.equal(L[0].whenText, "每个工作日 07:30"); assert.equal(L[0].nextText, "2026-11-30 07:30");
  const sys = reqs[0].messages[0].content; assert.match(sys, /schedule_add/);
  assert.ok(reqs[0].tools.some((t) => t.function.name === "schedule_add"), "说到「每个工作日 / 提醒」才带定时任务的工具");
  ok("对话里说「每个工作日早上 7 点半提醒我看课表」：捞小智建好定时任务（每个工作日 07:30，下一次今天 07:30）");

  // ---------- 到点提醒：横幅（念出来）+ 系统通知 ----------
  clock = new Date("2026-11-30T07:30:05"); show.scheduleTick(); await sleep(50);
  const rm = ev.find((e) => e.type === "task" && e.stage === "remind");
  assert.ok(rm && rm.task.text === "该看今天的课表了" && rm.task.speak, "提醒默认念出来");
  assert.deepEqual(notes[0], ["捞小智提醒：看课表", "该看今天的课表了"]);
  L = show.scheduleList().tasks; assert.equal(L[0].nextText, "2026-12-01 07:30", "下一次是明天（工作日）"); assert.ok(L[0].runs[0].ok);
  show.scheduleTick(); await sleep(30); assert.equal(ev.filter((e) => e.stage === "remind").length, 1, "同一个点不会提醒两次");
  ok("到点提醒：界面横幅（念出来）+ 系统通知；下一次挪到明天，不会重复提醒");

  // ---------- 让后台的捞小智做一件事：不打扰界面上的对话，做完存成一段对话 ----------
  const t2 = show.scheduleAdd({ kind: "prompt", name: "整理课表", text: "整理今天的课表", when: { repeat: "daily", time: "07:40" } });
  clock = new Date("2026-11-30T07:40:01"); show.scheduleTick();
  for (let i = 0; i < 100 && !ev.some((e) => e.type === "task" && e.stage === "done"); i++) await sleep(50);
  const dn = ev.find((e) => e.type === "task" && e.stage === "done");
  assert.ok(dn.ok && /3 节课/.test(dn.summary) && dn.chat);
  assert.ok(ev.some((e) => e.type === "task" && e.stage === "start" && e.id === t2.id));
  assert.ok(!ev.some((e) => e.type === "delta" && /3 节课/.test(e.text || "")), "后台做的不往界面上的对话里写");
  const chatF = path.join(dir, "chats", dn.chat + ".json");
  const rec = JSON.parse(fs.readFileSync(chatF, "utf8"));
  assert.match(rec.title, /^⏰ 整理课表 · 11-30 07:40$/); assert.ok(rec.messages.some((m) => m.role === "assistant" && /3 节课/.test(m.content)));
  assert.ok(notes.some(([t, b]) => t === "定时任务做完了：整理课表" && /3 节课/.test(b)));
  const r2 = show.scheduleList().tasks.find((x) => x.id === t2.id).runs[0]; assert.ok(r2.ok && r2.chat === dn.chat);
  const last = reqs[reqs.length - 1].messages.find((m) => m.role === "user");
  assert.match(last.content, /对方不在电脑前：不要反问/);
  ok("让捞小智做一件事：后台的捞小智做（界面上的对话不受影响），做完存成一段「⏰ 整理课表 · 11-30 07:40」、弹通知、记下结果");

  // ---------- 显卡被训练占着、没开云端：不硬做，说清楚 ----------
  busy = "训练捞捞的声音"; ev.length = 0;
  const r3 = await show.scheduleRun(t2.id);
  assert.equal(r3.ok, false); assert.match(r3.error, /训练捞捞的声音.*云端/);
  busy = null;
  ok("显卡被训练任务占着、大脑又不是云端：不硬做，记下「那时在算……」");

  // ---------- 改、暂停、删；错过太久的跳过 ----------
  const u = show.scheduleUpdate(t2.id, { on: false }); assert.equal(u.on, false); assert.equal(u.next, null);
  const u2 = show.scheduleUpdate(t2.id, { on: true, when: { repeat: "weekly", days: [5], time: "17:00" } }); assert.equal(u2.whenText, "每周五 17:00"); assert.equal(u2.nextText, "2026-12-04 17:00");
  assert.throws(() => show.scheduleAdd({ kind: "remind", text: "x", when: { repeat: "once", date: "2026-11-01", time: "08:00" } }), /已经过了/);
  assert.throws(() => show.scheduleAdd({ kind: "remind", text: "x", when: { repeat: "daily" } }), /几点/);
  clock = new Date("2026-12-05T09:00:00"); ev.length = 0; show.scheduleTick(); await sleep(50);
  const t2r = show.scheduleList().tasks.find((x) => x.id === t2.id);
  assert.ok(t2r.runs[0].skipped, "周五 17:00 那次软件没开着、错过 16 小时：跳过，不补"); assert.equal(t2r.nextText, "2026-12-11 17:00");
  show.scheduleRemove(t2.id); assert.ok(!show.scheduleList().tasks.some((x) => x.id === t2.id));
  ok("改时间、暂停 / 恢复、删；已经过了的时间、没写几点的说清楚；软件没开着错过太久的跳过（12 小时内的补做一次）");

  show.shutdown && show.shutdown(); srv.close(); llama.close();
  console.log("定时任务：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
