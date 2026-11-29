// 捞小智 · 多个助手一起干活（多模型协同）：大任务拆成几件互不依赖的小事，同时交给几个「助手」做，做完交回来，捞小智再汇总
//   · 角色（o.crew()，来自 cloud.js 的协同设置）：每个角色有名字、职责、用哪个模型、能不能查资料
//       自动分配：研究员（便宜的模型，查资料）、写手（现在的大脑，写内容）、审稿人（最强的模型，挑错）
//       自定义：老师在「设置 → 大脑 → 多模型协同」里自己加角色、给每个角色挑模型
//     每件小事交给最合适的角色（任务里写了 role 就用它，没写就按职责自动挑）；最后审稿人看一遍所有结果，把错漏挑出来交给捞小智汇总时改
//   · 没配角色时跟以前一样：所有助手都用「干活模型」（cloud.workerModel()：默认是现在这家最便宜的那个），不审稿
//   · 省 token：助手只拿到「总任务一句话 + 自己那一件」，不带整段对话；每份结果限长；捞小智只看结果，不看助手的过程
//   · 助手只能查（联网搜索、读网页、查资料、查课表 / 成绩 / 考试 / 空教室 / 通知、读导图），不能办（请假、调课、审批这些要捞小智自己问清楚再办）
//   · 本机模型一次只能做一件：用本机模型的角色排队做，云端的照样同时做
"use strict";

const READ_ONLY = new Set(["campus_whoami", "get_timetable", "get_grades", "get_exams", "find_free_rooms", "my_requests", "pending_approvals", "search_notices",
  "web_search", "read_page", "answer_from_sources", "mindmap_list", "mindmap_read"]);
const HELPER_SYS = "你是「捞小智」团队里的一个助手。只做分给你的这一件事，做完直接交结果：先写结论，再写要点和依据（查到的写出处），不寒暄、不反问、不重复题目。" +
  "需要事实就用工具查，查不到就写「没查到」，不要编。用简体中文。";
const REVIEW_SYS = "你是「捞小智」团队里的审稿人。几个助手分头做完了一个任务，你只负责挑错，不重写：" +
  "逐条指出事实错误、前后矛盾、算错的、漏掉的要求、和总任务不符的地方，每条写清是哪一份、错在哪、应该怎么改；没问题就只回「没发现问题」。不寒暄，用简体中文，400 字以内。";
const MAX_RESULT = 1600;

const schemaOf = (list) => list.map((t) => ({ type: "function", function: { name: t.name, description: t.desc, parameters: { type: "object", properties: t.params || {}, required: t.req || [] } } }));
// 按职责挑角色：任务和「角色名 + 职责」有多少相同的两字词
const grams = (s) => { const t = String(s || "").replace(/\s+/g, ""), g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
const HINTS = [[/查|搜|找|资料|数据|出处|新闻|政策|价格|参数|调研|了解/, /研究|查|资料|调研/], [/写|起草|讲稿|文案|方案|总结|整理|出题|题目|翻译|代码|编/, /写|作|编|出题/], [/算|推导|证明|计算|公式/, /算|推导|数学|理科/], [/3D|三维|建模|Blender|blender|场景|模型/, /3D|三维|建模|设计|规划/]];
function pickRole(task, roles) {
  const work = roles.filter((r) => !r.reviewer);
  if (!work.length) return null;
  if (task.role) { const hit = work.find((r) => r.name === task.role) || work.find((r) => r.name.includes(task.role) || task.role.includes(r.name)); if (hit) return hit; }
  const text = task.title + " " + task.todo, g = grams(text);
  let best = work[0], bestScore = -1;
  for (const r of work) {
    let sc = 0; for (const x of grams(r.name + r.duty)) if (g.has(x)) sc++;
    for (const [tq, rq] of HINTS) if (tq.test(text) && rq.test(r.name + r.duty)) sc += 3;
    if (sc > bestScore) { best = r; bestScore = sc; }
  }
  return best;
}

function create(o) {
  const emit = (e) => { try { o.onEvent && o.onEvent(e); } catch (x) {} };
  const maxTasks = o.maxTasks || 6;
  let stopped = false, running = [];
  // 本机模型一次只能做一件：排队
  let localQ = Promise.resolve();
  const onLocal = (fn) => { const p = localQ.then(fn, fn); localQ = p.catch(() => {}); return p; };

  // 现在的角色：配了协同就用配的；没配就一个「助手」用干活模型（和以前一样）
  function roles() {
    const list = (o.crew ? o.crew() : null) || [];
    if (list.length) return list.map((r) => ({ name: r.name, duty: r.duty || "", model: r.model || (o.worker ? o.worker() : null), modelName: r.modelName || r.model || "", tools: r.tools || "read", reviewer: !!r.reviewer }));
    return [{ name: "助手", duty: "", model: o.worker ? o.worker() : null, modelName: o.workerName ? o.workerName() : "", tools: "read", reviewer: false }];
  }

  async function ask(msgs, model, tools, onTool) {
    const byName = new Map(tools.map((t) => [t.name, t]));
    const R = o.rounds || 4;
    for (let round = 0; round < R; round++) {
      if (stopped) throw new Error("停下了");
      const last = round === R - 1;
      const go = () => o.llm.chat(msgs, { model, think: false, temperature: 0.3, maxTokens: 1500, mode: "team", ...(tools.length && !last ? { tools: schemaOf(tools) } : {}) });
      const p = model === "local" ? onLocal(() => { const q = go(); running.push(q); return q; }) : go();
      running.push(p);
      let r; try { r = await p; } finally { running = running.filter((x) => x !== p); }
      if (!r.tool_calls || !r.tool_calls.length) return (r.content || "").trim();
      msgs.push({ role: "assistant", content: r.content || "", tool_calls: r.tool_calls });
      for (const c of r.tool_calls) {
        let a = {}; try { a = JSON.parse(c.function.arguments || "{}"); } catch (e) {}
        const t = byName.get(c.function.name);
        let res; try { if (!t) throw new Error("助手不能用这个工具：" + c.function.name); onTool && onTool(t, a); res = await t.run(a); } catch (e) { res = { error: e.message }; }
        msgs.push({ role: "tool", tool_call_id: c.id, name: c.function.name, content: JSON.stringify(res).slice(0, 3000) });
      }
    }
    return "";
  }

  function helper(i, task, goal, role, tools) {
    const sys = HELPER_SYS + (role.name !== "助手" ? `\n你在团队里的角色：${role.name}。${role.duty}` : "");
    const msgs = [{ role: "system", content: sys },
      { role: "user", content: `总任务：${goal || task.title}\n你负责第 ${i + 1} 件：${task.title}\n要做的：${task.todo}\n直接交结果，${o.limit || 600} 字以内。` }];
    return ask(msgs, role.model, role.tools === "none" ? [] : tools, (t, a) => emit({ type: "team", i, stage: "tool", title: task.title, role: role.name, say: t.say ? t.say(a) : t.name }));
  }

  async function run(a) {
    const goal = String(a.goal || "").slice(0, 300);
    const tasks = (Array.isArray(a.tasks) ? a.tasks : []).map((t) => ({ title: String((t && t.title) || "").trim().slice(0, 60), todo: String((t && (t.todo || t.detail)) || "").trim().slice(0, 600), role: String((t && t.role) || "").trim().slice(0, 20) }))
      .filter((t) => t.title && t.todo).slice(0, maxTasks);
    if (tasks.length < 2) throw new Error("大任务要拆成至少两件互不依赖的小事（每件写 title 和 todo）；只有一件就自己做");
    const R = roles(), tools = (o.tools ? o.tools() : []).filter((t) => READ_ONLY.has(t.name));
    const who = tasks.map((t) => pickRole(t, R));
    const allLocal = who.every((r) => r.model === "local");
    const conc = allLocal ? 1 : Math.max(1, o.concurrency || 3);
    const reviewer = a.review === false ? null : R.find((r) => r.reviewer);
    stopped = false;
    const named = R.length > 1 || R[0].name !== "助手";
    emit({ type: "team", stage: "plan", tasks: tasks.map((t, i) => (named ? `${who[i].name}：` : "") + t.title), roles: who.map((r) => ({ name: r.name, model: r.modelName })), review: reviewer ? reviewer.name : null,
      model: named ? [...new Set(who.map((r) => r.modelName).concat(reviewer ? [reviewer.modelName] : []))].join("、") : (o.workerName ? o.workerName() : who[0].model) });
    const out = new Array(tasks.length);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(conc, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++, t = tasks[i], role = who[i], t0 = Date.now();
        emit({ type: "team", i, stage: "start", title: t.title, role: role.name, model: role.modelName });
        try {
          let r = await helper(i, t, goal, role, tools);
          if (!r) throw new Error("没交出结果");
          if (r.length > MAX_RESULT) r = r.slice(0, MAX_RESULT) + "…（后面省了）";
          out[i] = { title: t.title, ...(named ? { role: role.name, model: role.modelName } : {}), ok: true, result: r };
          emit({ type: "team", i, stage: "done", title: t.title, role: role.name, ok: true, secs: Math.round((Date.now() - t0) / 1000) });
        } catch (e) {
          out[i] = { title: t.title, ...(named ? { role: role.name } : {}), ok: false, error: e.message };
          emit({ type: "team", i, stage: "done", title: t.title, role: role.name, ok: false, error: e.message });
        }
      }
    }));
    const res = { helpers: tasks.length, ok: out.filter((x) => x.ok).length, results: out, note: "这是几个助手交回来的结果：汇总成一个完整、不重复的回答给对方（不用说是助手做的）；有没做成的照实说，必要时自己补上" };
    // 审稿人：看一遍所有结果挑错（不重写），捞小智汇总时照着改
    if (reviewer && res.ok && !stopped) {
      const t0 = Date.now(), i = tasks.length;
      emit({ type: "team", i, stage: "start", title: "审稿：挑错漏", role: reviewer.name, model: reviewer.modelName });
      try {
        const body = out.map((x, k) => `【第 ${k + 1} 份 · ${x.title}${x.role ? "（" + x.role + "）" : ""}】\n${x.ok ? x.result : "没做成：" + x.error}`).join("\n\n");
        const notes = await ask([{ role: "system", content: REVIEW_SYS + (reviewer.duty ? "\n" + reviewer.duty : "") }, { role: "user", content: `总任务：${goal || tasks.map((t) => t.title).join("、")}\n\n${body}` }], reviewer.model, [], null);
        if (notes) { res.review = { by: reviewer.name, model: reviewer.modelName, notes: notes.slice(0, 1500) }; res.note += "。审稿人挑出的问题（review.notes）汇总时一定要改正；它说没问题就照常汇总"; }
        emit({ type: "team", i, stage: "done", title: "审稿：挑错漏", role: reviewer.name, ok: true, secs: Math.round((Date.now() - t0) / 1000) });
      } catch (e) { emit({ type: "team", i, stage: "done", title: "审稿：挑错漏", role: reviewer.name, ok: false, error: e.message }); }
    }
    return res;
  }

  const desc = () => {
    const R = roles(), work = R.filter((r) => !r.reviewer), rv = R.find((r) => r.reviewer);
    const rs = R.length > 1 || R[0].name !== "助手" ? `团队里的角色：${work.map((r) => `「${r.name}」${r.duty ? "（" + r.duty.slice(0, 40) + "）" : ""}`).join("、")}；每件可以写 role 指定交给谁，不写就自动挑。${rv ? `做完后「${rv.name}」会挑一遍错，结果里的 review.notes 汇总时要改正。` : ""}` : "";
    return "大任务拆给几个助手同时做（更快、更省）：把任务拆成 2～" + maxTasks + " 件互不依赖、能分开做的小事（比如分别查几样东西再对比、分几部分写、一章一章整理、出一套题的几个部分），" +
      "每件写 title（几个字）和 todo（要做什么、要交什么）；goal 写总任务一句话。" + rs + "助手们只能查，不能办事（请假、调课、审批你自己来）。做完你把结果汇总。简单的问题、一步就能答的别用。";
  };
  const tool = {
    name: "team_work",
    get desc() { return desc(); },
    params: { goal: { type: "string" }, tasks: { type: "array", items: { type: "object", properties: { title: { type: "string" }, todo: { type: "string" }, role: { type: "string", description: "交给哪个角色（可不写）" } }, required: ["title", "todo"] } }, review: { type: "boolean", description: "要不要审稿人挑错（默认要）" } },
    req: ["tasks"],
    say: (a) => `分给 ${Array.isArray(a.tasks) ? Math.min(a.tasks.length, maxTasks) : "几"} 个助手同时做`,
    run,
  };
  function stop() { stopped = true; for (const p of running) { try { p.abort && p.abort(); } catch (e) {} } }
  return { tool, run, stop, roles, READ_ONLY };
}

module.exports = { create, pickRole, READ_ONLY, HELPER_SYS, REVIEW_SYS };
