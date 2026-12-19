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
  A.local = async (text) => {
    const q = text.trim().replace(/^(捞小智|小智)[，,\s]*/, "").replace(/^(请|麻烦|帮我)+/, "").replace(/[。！!]+$/, ""); if (/^(撤销|撤回)(一下)?$/.test(q)) return { answer: { text: (await A.undo()).text } };
    for (const [re, name, args] of A.rules) if (re.test(q)) return { calls: [{ name, args: args || {} }] };
    const m = /^(?:打开|去|回到?|进入)\s*(.{2,12})$/.exec(q), b = m && Object.keys(B).find((k) => B[k][0].includes(m[1]) || m[1].includes(B[k][0])); return b ? { calls: [{ name: "board_open", args: { board: b } }] } : null;
  };
  A.fallback = () => ({ text: "这句要打开云端大脑我才听得懂。" + (A.why || "") });
})();
