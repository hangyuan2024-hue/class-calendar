"use strict";
// 论文实验：经验共享经不经得起「坏电脑」（node bench/share.js）
//   6 台电脑在微信里学到「发送」在右下角（各自有一点偏差）；1 台坏电脑报「发送」在左上角、做成过 50 次，
//   还编了一个只有它有的按钮。看合并出来的：位置跟着大多数、坏的那份不算；只有一台有的不发；管理员说「不对」的拿掉
const EXP = require("../core/exp"), POOL = require("../../grid/shared/exp-pool");
const fs = require("fs"), os = require("os"), path = require("path");
const win = { x: 0, y: 0, w: 1000, h: 700 };
function device(i, liar) {
  const X = EXP.create({ dir: fs.mkdtempSync(path.join(os.tmpdir(), "sh" + i + "-")) });
  const j = (v) => v + ((i * 37) % 7 - 3) * 2;   // 每台电脑一点点偏差（几个像素）
  const els = liar ? [{ label: "发送", kind: "button", box: { x: 40, y: 30, w: 70, h: 30 } }, { label: "全删", kind: "button", box: { x: 500, y: 300, w: 60, h: 30 } }]
    : [{ label: "发送", kind: "button", box: { x: j(880), y: j(640), w: 70, h: 30 } }, { label: "搜索", kind: "input", box: { x: j(70), y: j(20), w: 200, h: 28 } }];
  const n = liar ? 50 : 4;
  for (let k = 0; k < n; k++) for (const el of els) X.outcome({ app: "Weixin", win, el, changed: true });
  return { device: 100 + i, snap: POOL.clean(X.share("Weixin")) };
}
const rows = [...[0, 1, 2, 3, 4, 5].map((i) => device(i, false)), device(6, true)];
const show = (m, tag) => {
  const sends = Object.values(m.els).filter((e) => e.name === "发送"), send = sends.sort((p, q) => q.devices - p.devices)[0], fake = Object.values(m.els).find((e) => e.name === "全删");
  const lie = sends.find((e) => e.rel.x < 0.2 && e.rel.y < 0.2);
  const c = send ? { x: +(send.rel.x + send.rel.w / 2).toFixed(3), y: +(send.rel.y + send.rel.h / 2).toFixed(3) } : null;
  console.log(`${tag}：「发送」合并位置 ${c ? `(${c.x}, ${c.y})` : "没有"}，${send ? send.devices : 0} 台电脑支持；坏电脑报的左上角那个「发送」${lie ? "发出去了" : "没发出去（只有它一台）"}；编出来的「全删」${fake ? "发出去了" : "没发出去（只有它一台）"}；没发出去的一共 ${m.dropped} 条`);
  return { send: c, devices: send ? send.devices : 0, lieShared: !!lie, fake: !!fake, dropped: m.dropped };
};
const a = show(POOL.merge(rows, []), "7 台合并（含 1 台坏电脑）");
const key = Object.keys(POOL.merge(rows, []).els).find((k) => k.startsWith("搜索"));
const b = show(POOL.merge(rows, [{ key, ok: false }]), "管理员说「搜索」不对以后");
const sAfter = POOL.merge(rows, [{ key, ok: false }]).els[key];
console.log("「搜索」还在不在共享池里：" + (sAfter ? "在" : "不在"));
const truth = { x: (880 + 35) / 1000, y: (640 + 15) / 700 };
console.log(`真位置 (${truth.x.toFixed(3)}, ${truth.y.toFixed(3)})，合并结果偏了 ${Math.round(Math.hypot((a.send.x - truth.x) * 1000, (a.send.y - truth.y) * 700))} 像素`);
fs.writeFileSync(path.join(__dirname, "share.json"), JSON.stringify({ merged: a, afterVerdict: b, searchKept: !!sAfter, truth }, null, 1));
