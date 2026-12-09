// 捞小智和捞捞算力同一时间只开一边：
//   捞小智开着（界面在「对话」那边）→ 空闲了算力也不自动开始；点「开始」→ 捞小智的服务关上、算力算；
//   切回「对话」（打开捞小智）→ 算力马上停下、进程清掉、手上的交还调度中心；离开捞小智一会儿 → 空闲了算力照常自动算
"use strict";
process.removeAllListeners("warning"); process.on("warning", () => {});
const assert = require("assert");
const fs = require("fs"), os = require("os"), path = require("path");
const Server = require("../server");
const { createService } = require("../app/service");
const PY = process.env.PYTHON || "python3";
const ok = (m) => console.log("✓", m);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lg-side-"));
process.env.LG_ADMIN_HOME = path.join(tmp, "admin");
const Tools = require("../tools/grid");

(async () => {
  const app = Server.create({ data: path.join(tmp, "server"), leaseMs: 3000 });
  const port = await app.listen(0, "127.0.0.1");
  const url = `http://127.0.0.1:${port}`;
  const admin = await Tools.login(url, app.core.adminToken());
  // 一个慢的配方：每个小任务睡 20 秒（看得出「在算」、能被叫停）
  const rc = path.join(tmp, "slow.py");
  fs.writeFileSync(rc, "import time\nimport lg\nt = lg.task()\nfor i in range(200):\n    time.sleep(0.1)\n    lg.progress(i / 200)\nlg.done(ok=1)\n");
  const plan = path.join(tmp, "plan.json");
  fs.writeFileSync(plan, JSON.stringify({ jobs: [{ name: "慢慢算", kind: "map", recipe: rc, params: { count: 3 } }] }));
  await Tools.plan(admin, plan);
  const inv = await Tools.api(admin, "/api/admin/invite", { maxUses: 5, server: url });
  const EV = [];
  let idle = 3600;
  const svc = createService({ user: path.join(tmp, "me"), version: "t", python: PY, send: (ch, d) => EV.push({ ch, d }), xzHoldMs: 1500,
    idleSecs: async () => idle, agentOpt: { tickMs: 100, hbMs: 300, leaseEveryMs: 100, renewMs: 300, gpuInfo: async () => ({ temp: 60 }), gpuApps: async () => [] } });
  await svc.H.join(inv.link, "小明", "测试电脑");
  await svc.H.setPolicy({ mode: "idle", idleMin: 1 });

  // 1. 界面在「对话」那边（打开着捞小智）：电脑空闲了也不自动算
  await svc.H.uiMode("chat");
  await sleep(800);
  assert.ok(!svc.agent().current() && /捞小智在用/.test(svc.agent().status().why || ""), "捞小智开着：不自动算：" + JSON.stringify(svc.agent().status().why));
  ok("界面在「对话」那边（捞小智开着）：电脑空闲了算力也不自动开始（" + svc.agent().status().why + "）");

  // 2. 点「开始」：捞小智那边关上，算力马上算
  await svc.H.setManual("on");
  for (let i = 0; i < 60 && !svc.agent().current(); i++) await sleep(100);
  assert.ok(svc.agent().current(), "点了开始就算");
  assert.equal((await svc.H.side()).side, "grid");
  assert.ok(EV.some((e) => e.ch === "side" && e.d.side === "grid"), "界面知道现在是算力那一边");
  ok("点「开始」：切到算力那一边（捞小智的服务关上），马上开始算");

  // 3. 切回「对话」= 打开捞小智：算力马上停下，进程清掉，手上的交还调度中心
  const pid = svc.agent().current().child && svc.agent().current().child.pid;
  await svc.H.setManual("auto");
  const t0 = Date.now();
  const r = await svc.H.uiMode("chat");
  for (let i = 0; i < 50 && svc.agent().current(); i++) await sleep(100);
  assert.ok(r.side === "xiaozhi" && !svc.agent().current(), "打开捞小智：算力停下了");
  let alive = false; if (pid) { try { process.kill(pid, 0); alive = true; } catch (e) { alive = false; } }
  assert.ok(!alive, "算力的进程清掉了");
  await sleep(500);
  assert.ok(!svc.agent().current() && /捞小智在用/.test(svc.agent().status().why || ""), "捞小智开着：不再自动接着算");
  ok(`切回「对话」（打开捞小智）：${Date.now() - t0} 毫秒算力停下，进程清掉，没再自动开始`);

  // 4. 离开捞小智一会儿（这里调成 1.5 秒），电脑空闲：算力照常自动算，又切到算力那一边
  await svc.H.uiMode("grid");
  for (let i = 0; i < 60 && !svc.agent().current(); i++) await sleep(100);
  assert.ok(svc.agent().current() && (await svc.H.side()).side === "grid", "离开捞小智、电脑空闲：照常自动算");
  ok("离开捞小智一会儿、电脑空闲：算力照常自动算，又切到算力那一边");

  await svc.H.uiMode("chat");
  for (let i = 0; i < 50 && svc.agent().current(); i++) await sleep(100);
  await svc.shutdown().catch(() => {});
  try { app.close(); } catch (e) {}
  console.log("捞小智和捞捞算力只开一边：全部通过");
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
