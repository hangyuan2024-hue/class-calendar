// 捞小智的 MCP 接口 · 命令行转接（给只会用「命令」接 MCP 的软件用，比如 Claude 桌面版）
//   它从标准输入一行一行读 JSON-RPC，转给捞小智本机接口的 /mcp，再把回答一行一行写回去。
//   用法（捞小智界面上「接入 Blender → 复制配置」会给出完整的一段）：
//     命令：捞小智.exe（带环境变量 ELECTRON_RUN_AS_NODE=1）或者 node
//     参数：mcpstdio.js <捞小智的数据文件夹>
//   Key 和端口从数据文件夹的 localapi.json 里读，配置里不用写 Key。
"use strict";
const fs = require("fs");
const path = require("path");
const http = require("http");

const dir = process.argv[2] || process.env.LAOLAO_DIR || "";
function conf() {
  let st = {};
  try { st = JSON.parse(fs.readFileSync(path.join(dir, "localapi.json"), "utf8")); } catch (e) {}
  return { key: process.env.LAOLAO_KEY || st.key, port: +(process.env.LAOLAO_PORT || st.port || 18321) };
}
const say = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const fail = (id, msg) => { if (id != null) say({ jsonrpc: "2.0", id, error: { code: -32000, message: msg } }); };

function post(line) {
  let msg = null; try { msg = JSON.parse(line); } catch (e) { return say({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "不是 JSON" } }); }
  const ids = Array.isArray(msg) ? msg.map((m) => m && m.id).filter((x) => x != null) : [msg && msg.id];
  const { key, port } = conf();
  if (!key) return ids.forEach((id) => fail(id, "找不到捞小智的 Key：先打开捞小智，在「接入 Blender」里打开本机接口"));
  const body = Buffer.from(line);
  const r = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", timeout: 3700000,
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "Content-Length": body.length, Authorization: "Bearer " + key } }, (res) => {
    let s = ""; res.setEncoding("utf8"); res.on("data", (c) => (s += c));
    res.on("end", () => {
      if (res.statusCode === 202 || !s.trim()) return;
      let j = null; try { j = JSON.parse(s); } catch (e) {}
      if (!j) return ids.forEach((id) => fail(id, "捞小智回的不是 JSON（" + res.statusCode + "）"));
      if (j.error && !j.jsonrpc) return ids.forEach((id) => fail(id, j.error));
      say(j);
    });
  });
  r.on("timeout", () => r.destroy(new Error("捞小智没响应")));
  r.on("error", (e) => ids.forEach((id) => fail(id, e.code === "ECONNREFUSED" ? "捞小智没开着（或者本机接口关了）：打开捞小智再试" : e.message)));
  r.end(body);
}

let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) post(line); }
});
process.stdin.on("end", () => { if (buf.trim()) post(buf.trim()); });
