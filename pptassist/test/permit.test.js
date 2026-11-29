// 操作电脑前先问老师：允许这一次 / 30 分钟都允许 / 始终允许（记下来）/ 不允许；没人回答 3 分钟当不允许；定时任务不弹框；Blender、外面的 AI 都走这里
"use strict";
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const P = require("../core/permit");
const ok = (m) => console.log("✓ " + m);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lx-permit-"));

const keep = setInterval(() => {}, 1000);   // 等「没人回答」的计时器是 unref 的：别让测试提前退出
(async () => {
  let t = 1e12; const asked = []; let reply = "once";
  const file = path.join(tmp, "permits.json");
  const mk = () => P.create({ file, now: () => t, timeoutMs: 80, ask: (r) => { asked.push(r); if (reply) setTimeout(() => pm.answer(r.id, reply), 5); } });
  let pm = mk();
  assert.equal(await pm.check({ kind: "blender", title: "在 Blender 里执行代码：加讲台", code: "lx.add('cube')" }), "once");
  assert.equal(asked[0].label, "在 Blender 里动手"); assert.equal(asked[0].code, "lx.add('cube')");
  assert.equal(await pm.check({ kind: "blender", title: "再加一个" }), "once"); assert.equal(asked.length, 2, "「允许这一次」下次还问");
  reply = "session"; await pm.check({ kind: "blender", title: "x" });
  reply = null; assert.equal(await pm.check({ kind: "blender", title: "y" }), "session"); assert.equal(asked.length, 3, "30 分钟里不再问");
  t += 31 * 60e3;
  await assert.rejects(pm.check({ kind: "blender", title: "z" }), /等了 3 分钟老师没确认/);
  ok("允许这一次（下次还问）、这 30 分钟都允许（过了再问）、没人回答当不允许");
  reply = "deny"; await assert.rejects(pm.check({ kind: "app", title: "打开 Blender" }), (e) => e.code === "DENIED" && /没同意「打开电脑上的程序」/.test(e.message));
  reply = "always"; await pm.check({ kind: "app", title: "打开 Blender" });
  pm = mk(); reply = null; asked.length = 0;
  assert.equal(await pm.check({ kind: "app", title: "打开 Blender" }), "always"); assert.equal(asked.length, 0, "「始终允许」记下来了，重开也不再问");
  assert.equal(pm.list().find((k) => k.kind === "app").policy, "always");
  pm.set("blender", "never"); await assert.rejects(pm.check({ kind: "blender", title: "x", auto: true }), /设置 → 安全里设成了不允许/);
  pm.set("blender", "ask"); assert.equal(await pm.check({ kind: "blender", title: "定时任务", auto: true }), "auto", "定时任务（老师自己建的）不弹框");
  pm.reset(); assert.ok(pm.list().every((k) => k.policy === "ask"));
  ok("不允许、始终允许（存下来）、设置里改成不允许 / 全部改回每次问；老师建的定时任务不弹框（设成不允许的除外）");

  // Blender 的工具：动手的先问，看的不问；外面的 AI 按「外面的 AI」这一类问
  const B = require("../core/blender");
  process.env.LAOLAO_BLENDER_LINK = path.join(tmp, "nolink.json");
  const pm2 = P.create({ file: path.join(tmp, "p2.json"), ask: (r) => { asked.push(r); setTimeout(() => pm2.answer(r.id, "deny"), 5); } });
  const b = B.create({ dir: path.join(tmp, "d") });
  const T = Object.fromEntries(b.tools({ permit: pm2 }).map((x) => [x.name, x])); asked.length = 0;
  await assert.rejects(T.blender_run.run({ goal: "加讲台", code: "lx.add('cube')" }), /老师没同意「在 Blender 里动手」/);
  await assert.rejects(T.blender_scene.run({}), /还没连上/); assert.equal(asked.length, 1, "只是看场景：不问");
  await assert.rejects(b.mcpCall("blender_run", { goal: "加讲台", code: "x" }, { permit: pm2, who: "Cursor" }), /外面的 AI 经捞小智操作电脑/);
  assert.equal(asked[1].kind, "mcp"); assert.match(asked[1].title, /^Cursor想在 Blender 里执行代码/);
  const T2 = Object.fromEntries(b.tools({ permit: pm2, auto: true }).map((x) => [x.name, x])); asked.length = 0;
  await assert.rejects(T2.blender_run.run({ goal: "x", code: "x" }), /还没连上/); assert.equal(asked.length, 0, "定时任务里的捞小智：不弹框，直接去做");
  ok("Blender：动手的（跑代码、文件、渲染、打开程序）先问，只是看的不问；外面的 AI 按自己那一类问、写明是谁；定时任务里不弹框");
  console.log("操作电脑前先问：全部通过"); clearInterval(keep);
})().catch((e) => { console.error(e); process.exit(1); });
