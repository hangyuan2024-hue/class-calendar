// 捞小智 · 每个页面都有的能力：去别的板块
(function () {
  "use strict";
  const A = window.LaoAgent, ROOT = new URL("../", document.currentScript.src).href;
  const B = { course: ["我的课", "course/", "课件、录音、复习题、每天学什么、按资料答疑、全班情况"], calendar: ["捞捞课程表（首页）", "index.html", "课表、作业、日历、班级墙、打卡、番茄钟、事项、设置、工具"], code: ["在线写代码", "code/run/", "写 C / C++ / Python 并运行，有题库"], learn: ["捞捞学习", "learn/", "思维导图、课内学习"], mindmap: ["思维导图", "learn/mindmap/", "画思维导图（进去后用它自己的 AI）"], manage: ["管理中心", "manage.html", "班级、院系、学校的管理"], sport: ["体育教练", "sport/", "摄像头看动作（本人自己用）"], xiaozhi: ["捞小智电脑版", "xiaozhi/", "下载和介绍"], help: ["功能介绍", "index.html#intro", "怎么用"] };
  A.ROOT = ROOT; A.BOARDS = B;
  A.here = () => { const p = location.pathname; return Object.keys(B).filter((k) => k !== "calendar" && k !== "help").sort((a, b) => B[b][1].length - B[a][1].length).find((k) => new URL(B[k][1], ROOT).pathname === p.replace(/index\.html$/, "")) || "calendar"; };
  A.tool({ name: "board_open", title: "去别的板块", desc: "打开网站的另一个板块。换过去之后能用的能力会跟着变（比如在 code 才能写代码运行，在 course 才能看课程资料）。" + Object.entries(B).map(([k, v]) => `${k}=${v[0]}：${v[2]}`).join("；"), args: { board: { type: "string", enum: Object.keys(B) } }, need: ["board"], note: (a) => B[a.board][0],
    async run(a) { if (a.board === A.here()) return "已经在这个板块了"; location.href = new URL(B[a.board][1], ROOT).href; await new Promise((r) => setTimeout(r, 8000)); return "正在打开，等一下再看"; } });
  // 没有云端大脑时也听得懂的几句：换板块，加上各页面自己的（A.rules = [[正则, 能力名, 参数], …]）
  A.rules = [];
  // ---------- 跨板块：在哪个页面都能问「今天学什么」、开番茄钟、把一门课画成导图（course-hub.js） ----------
  if (window.Hub) {
    const H = window.Hub, need = () => (H.courses().length ? true : "还没有课，先去「我的课」建一门"), pick = (n) => { const c = n ? H.same(n) || H.of(n) : H.courses().length === 1 ? H.courses()[0] : null; if (!c) throw new Error(n ? `没有叫「${n}」的课。现有：${H.courses().map((x) => x.name).join("、")}` : `哪门课？现有：${H.courses().map((x) => x.name).join("、")}`); return c; };
    A.tool({ name: "study_today", title: "看今天学什么", desc: "看每门课今天该学、该复习、该交的，学到哪了、还有几天考试、错题几道、这周专注多久。问「今天学什么」「我学得怎么样」用它", async run() { await H.refresh(); if (!H.courses().length) return "还没有课"; return JSON.stringify({ 今天已经: H.did(), 该做: H.todo().slice(0, 12).map((x) => ({ 做什么: x.t, 课: x.c.name, 为什么: x.s, 分钟: x.min, 地址: "course/" + x.h })), 各门课: H.courses().map((c) => ({ 课: c.name, 知识点: c.points, 懂了: c.plan.done, 错题: c.wrong, 几天后考: c.plan.left, 这周专注分钟: H.minutes(c.id) })) }); } });
    A.tool({ name: "study_open", title: "打开要学的", desc: "打开 study_today 给的地址，直接开始学或做题", args: { path: "study_today 给的地址，course/ 开头" }, need: ["path"], ok: need, async run(a) { if (!/^course\/#\/[\w\/]*$/.test(a.path)) throw new Error("地址不对，用 study_today 给的"); location.href = new URL(a.path, ROOT).href; await new Promise((r) => setTimeout(r, 4000)); return "打开了"; } });
    A.tool({ name: "course_focus", title: "专注学一门课", desc: "开番茄钟专注学某门课，时间会记到这门课上", args: { course: "课名", minutes: { type: "integer", description: "几分钟，默认 25" }, what: "学什么，可以不写" }, need: ["course"], risk: "write", ok: need, run(a) { const c = pick(a.course); H.focus.start({ cid: c.id, name: c.name, title: a.what || "", len: Math.max(5, Math.min(90, +a.minutes || 25)) }); if (typeof pomoAdopt === "function") pomoAdopt(); return `开始了，${c.name}`; } });
    A.tool({ name: "course_mindmap", title: "把一门课画成思维导图", desc: "把这门课的章节、知识点、笔记变成一张新的思维导图并打开", args: { course: "课名" }, need: ["course"], risk: "write", ok: need, async run(a) { return `画好了，${await H.mindmap(pick(a.course).id)} 个知识点`; } });
    A.tool({ name: "course_note", title: "给一门课记笔记", desc: "记一条笔记，挂在这门课（和知识点）上，备忘录里也能看到", args: { course: "课名", point: "知识点名字，可以不写", text: "笔记内容" }, need: ["course", "text"], risk: "write", ok: need, async run(a) { const c = pick(a.course); let p = null; if (a.point) { const t = await H.tree(c.id); p = t.points.find((x) => x.t === a.point) || H.points(a.point, c.id)[0]; } await H.addNote({ cid: c.id, pid: p ? p.id : 0, title: c.name + (p ? " · " + p.t : ""), text: a.text }); return "记下了" + (p ? `，挂在「${p.t}」` : ""); } });
    A.tool({ name: "wrong_list", title: "看错题本", desc: "列出还没做对的错题，「我的课」做错的和「课内学习」里自己记的合在一起。问「我有哪些错题、错得最多的是哪里」用它", args: { course: "课名，不写就是全部" }, outside: true, ok: need, async run(a) { await H.refresh(); const L = a.course ? [pick(a.course)] : H.courses(), K = window.KnWrong; const R = await Promise.all(L.slice(0, 12).map(async (c) => { const own = c.own === 0 ? [] : (await H.call("GET", `/c/${c.id}/practice?m=wrong`)).questions, t = await H.tree(c.id).catch(() => ({ points: [] })), N = new Map(t.points.map((p) => [p.id, p.t])); return { 课: c.name, 几道: c.wrong, 地址: `course/#/do/${c.id}/wrong`, 题: (K ? K.mix(own, c, t.points, true) : own).slice(0, L.length > 1 ? 6 : 20).map((q) => ({ 题目: q.stem.slice(0, 100), 考的是: N.get(q.point) || "", 哪来的: q.kn ? "课内学习" : "我的课" })) }; })); return R.some((x) => x.题.length) ? JSON.stringify(R.filter((x) => x.题.length)).slice(0, 4200) : "现在没有错题"; } });
    A.rules.push([/^(今天|现在)(该|要)?学(什么|啥)$/, "study_today"]);
  }
  A.local = async (text) => {
    const q = text.trim().replace(/^(捞小智|小智)[，,\s]*/, "").replace(/^(请|麻烦|帮我)+/, "").replace(/[。！!]+$/, ""); if (/^(撤销|撤回)(一下)?$/.test(q)) return { answer: { text: (await A.undo()).text } };
    for (const [re, name, args] of A.rules) if (re.test(q)) return { calls: [{ name, args: args || {} }] };
    const m = /^(?:打开|去|回到?|进入)\s*(.{2,12})$/.exec(q), b = m && Object.keys(B).find((k) => B[k][0].includes(m[1]) || m[1].includes(B[k][0])); return b ? { calls: [{ name: "board_open", args: { board: b } }] } : null;
  };
  A.fallback = () => ({ text: "这句要打开云端大脑我才听得懂。" + (A.why || "") });
})();
