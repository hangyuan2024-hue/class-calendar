// 测试用：假装是 office_host.ps1（一行 JSON 进、一行「@@R {json}」出），里面有一份 Word 文档、一张 Excel 表、一份 PPT
const rl = require("readline").createInterface({ input: process.stdin });
const doc = { name: "教案.docx", paras: ["第一课 光的折射", "教学目标", "理解折射定律"] };
const sheet = { name: "成绩.xlsx", cells: { A1: "姓名", B1: "成绩", A2: "小红", B2: 90 } };
const send = (o) => process.stdout.write("@@R " + JSON.stringify(o) + "\n");
send({ ready: true, ps: "5.1" });
rl.on("line", (line) => {
  const r = JSON.parse(line);
  const ok = (data) => send({ id: r.id, ok: true, data });
  const bad = (error) => send({ id: r.id, ok: false, error, line: 1 });
  if (r.cmd === "status") return ok({ word: { installed: ["Word", "WPS 文字"], running: "Word", docs: [{ name: doc.name, active: true }] }, excel: { installed: ["Excel"], running: null, docs: [] }, ppt: { installed: [], running: null, docs: [] } });
  if (r.cmd === "read" && r.app === "word") return ok({ name: doc.name, paragraphs: doc.paras.map((t, i) => ({ i: i + 1, text: t })) });
  if (r.cmd === "read" && r.app === "excel") return bad("Word / WPS 文字 都没开着：先打开文件，或者让我打开");
  if (r.cmd === "edit") {
    const res = [];
    for (const [i, op] of r.args.ops.entries()) {
      if (op.op === "replace") { doc.paras = doc.paras.map((p) => p.split(op.find).join(op.replace)); res.push({ i: i + 1, op: op.op, ok: true, msg: "替换了" }); }
      else if (op.op === "append") { doc.paras.push(op.text); res.push({ i: i + 1, op: op.op, ok: true, msg: "加了" }); }
      else { res.push({ i: i + 1, op: op.op, ok: false, error: "Word 不认这个操作：" + op.op }); break; }
    }
    return ok({ doc: doc.name, results: res, ok: res.every((x) => x.ok), backup: r.args.backupDir + "/教案-改之前.docx" });
  }
  if (r.cmd === "run") return ok({ printed: "跑了：" + r.args.code.length });
  if (r.cmd === "hang") return;   // 不回（测超时）
  if (r.cmd === "die") process.exit(3);
  bad("不认识的命令：" + r.cmd);
});
