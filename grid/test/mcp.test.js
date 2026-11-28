// 捞小智的 MCP 接口：外面的 AI（Cursor、Claude…）经捞小智操作 Blender
//   本机接口的 /mcp（Streamable HTTP，只回 JSON）+ 命令行转接 mcpstdio.js（Claude 桌面版这种只认命令的）
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const ok = (m) => console.log("✓ " + m);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lx-mcp-"));
const calls = [];
const api = require("../app/localapi").create({ dir: () => dir, port: 18400 + Math.floor(Math.random() * 500), backend: async () => ({ url: "http://127.0.0.1:1" }),
  mcp: { tools: async () => [{ name: "blender_scene", description: "看场景", inputSchema: { type: "object", properties: {} } }],
    call: async (n, a) => { calls.push([n, a]); if (n === "blender_run" && a.code === "boom") throw new Error("第 2 行出错"); return { content: [{ type: "text", text: JSON.stringify({ objects: ["Cube"] }) }], isError: false }; } } });

function post(port, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const d = Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const r = http.request({ host: "127.0.0.1", port, path: "/mcp", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": d.length, ...headers } }, (res) => {
      let s = ""; res.on("data", (c) => (s += c)); res.on("end", () => resolve({ code: res.statusCode, j: s ? JSON.parse(s) : null }));
    });
    r.on("error", reject); r.end(d);
  });
}

(async () => {
  const port = await api.start();
  const key = api.key(), A = { Authorization: "Bearer " + key };
  let r = await post(port, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26", clientInfo: { name: "Cursor" } } }, A);
  assert.equal(r.j.result.protocolVersion, "2025-03-26"); assert.ok(r.j.result.capabilities.tools); assert.equal(r.j.result.serverInfo.name, "laolao-xiaozhi");
  r = await post(port, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "1999-01-01" } }, A);
  assert.equal(r.j.result.protocolVersion, "2025-06-18", "不认识的版本回自己支持的最新版");
  r = await post(port, { jsonrpc: "2.0", method: "notifications/initialized" }, A); assert.equal(r.code, 202);
  r = await post(port, { jsonrpc: "2.0", id: 2, method: "tools/list" }, A); assert.equal(r.j.result.tools[0].name, "blender_scene");
  r = await post(port, { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "blender_scene", arguments: {} } }, A);
  assert.match(r.j.result.content[0].text, /Cube/); assert.equal(r.j.result.isError, false);
  r = await post(port, { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "blender_run", arguments: { code: "boom" } } }, A);
  assert.equal(r.j.result.isError, true); assert.match(r.j.result.content[0].text, /第 2 行/, "工具出错照 MCP 的规矩放在结果里（isError），AI 看得到原因");
  r = await post(port, [{ jsonrpc: "2.0", id: 5, method: "ping" }, { jsonrpc: "2.0", method: "notifications/x" }], A); assert.deepEqual(r.j, [{ jsonrpc: "2.0", id: 5, result: {} }]);
  r = await post(port, { jsonrpc: "2.0", id: 6, method: "resources/list" }, A); assert.equal(r.j.error.code, -32601);
  assert.equal(api.info().mcp, `http://127.0.0.1:${port}/mcp`); assert.ok(api.info().mcpSeen); assert.equal(api.info().mcpCalls, 2);
  ok("MCP：initialize（协商版本）、tools/list、tools/call（出错放进 isError）、ping、批量、通知回 202、不认识的方法回 -32601");

  r = await post(port, { jsonrpc: "2.0", id: 1, method: "tools/list" }); assert.equal(r.code, 401);
  r = await post(port, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { ...A, Origin: "http://127.0.0.1:3000" }); assert.equal(r.code, 403, "网页不能调（防止浏览器里的网页偷偷操作 Blender）");
  r = await post(port, { jsonrpc: "2.0", id: 1, method: "tools/list" }, { ...A, Origin: "https://evil.example" }); assert.equal(r.code, 403);
  ok("安全：要 Key；带 Origin 的（网页发的）一律不接");

  // 命令行转接：Key 和端口从数据文件夹读
  const st = JSON.parse(fs.readFileSync(path.join(dir, "localapi.json"), "utf8")); assert.equal(st.port, port);
  const cp = spawn(process.execPath, [path.join(__dirname, "..", "app", "mcpstdio.js"), dir], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = []; let buf = "";
  cp.stdout.on("data", (c) => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); } });
  cp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } }) + "\n");
  cp.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  cp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "blender_scene", arguments: {} } }) + "\n");
  for (let i = 0; i < 100 && lines.length < 2; i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(lines.length, 2, "通知不回、两个请求各回一行");
  assert.equal(lines.find((l) => l.id === 1).result.serverInfo.name, "laolao-xiaozhi"); assert.match(lines.find((l) => l.id === 2).result.content[0].text, /Cube/);
  api.stop(false);
  cp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 3, method: "tools/list" }) + "\n");
  for (let i = 0; i < 100 && lines.length < 3; i++) await new Promise((r) => setTimeout(r, 50));
  assert.match(lines[2].error.message, /捞小智没开着/);
  cp.stdin.end();
  ok("命令行转接（Claude 桌面版用）：一行一个请求转给 /mcp，Key 和端口从数据文件夹读；捞小智没开着就说清楚");
  console.log("MCP 接口：全部通过");
})().catch((e) => { console.error(e); process.exit(1); });
