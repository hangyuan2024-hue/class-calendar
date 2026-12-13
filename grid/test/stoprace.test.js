// 「领任务」的请求在路上时老师点了「停止」/「暂停」（CI 上 live.test 偶发：状态被晚到的「现在没有要算的」盖成了 idle）：
//   这一轮开头查的时候还能算，回来时已经停了 → 领到的还回去、不开始算，状态照实是「停了」
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const Agent = require("../worker/agent");
const ok = (m) => console.log("✓", m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function once(how, task) {
  const calls = []; let release = null;
  const fetch = async (url, init) => {
    const p = new URL(url).pathname, body = init && init.body ? JSON.parse(init.body) : null;
    calls.push({ p, body });
    if (p === "/api/lease") { await new Promise((r) => { release = r; }); return { ok: true, status: 200, json: async () => (task ? { task } : {}) }; }
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const a = Agent.create({ server: "http://127.0.0.1:9", token: "t", workDir: fs.mkdtempSync(path.join(os.tmpdir(), "lg-race-")), fetch, tickMs: 30, hbMs: 1e9, leaseEveryMs: 10, noSweep: true, netProbe: [] });
  a.setManual("on");
  a.start();
  for (let i = 0; i < 100 && !release; i++) await sleep(10);
  assert.ok(release, "发出了领任务的请求");
  if (how === "off") a.setManual("off"); else a.pause(true);
  release();
  await sleep(200);
  const st = a.status();
  await a.stop();
  return { st, calls };
}

(async () => {
  let r = await once("off", null);
  assert.strictEqual(r.st.state, "paused", "点了停止：晚到的「没有要算的」不能把状态改成空闲：" + JSON.stringify(r.st));
  assert.match(r.st.why, /停止/);
  r = await once("off", { id: "T1", job: { id: 1, name: "x" } });
  assert.strictEqual(r.st.state, "paused");
  assert.ok(r.calls.some((c) => c.p === "/api/fail" && c.body.task === "T1" && c.body.release), "领到的还回去（不记失败）：" + JSON.stringify(r.calls.map((c) => c.p)));
  r = await once("pause", { id: "T2", job: { id: 1, name: "x" } });
  assert.strictEqual(r.st.state, "paused");
  assert.ok(r.calls.some((c) => c.p === "/api/fail" && c.body.task === "T2" && c.body.release));
  ok("领任务的请求在路上时点了停止 / 暂停：领到的还回去、不开始算，状态照实是「停了」（不被晚到的回复盖成空闲）");
  console.log("停止竞态：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
