// 实时模式的反射层：上课常用的话听到就按键，不经过大模型；边听边做（流式）
"use strict";
const assert = require("assert");
const RF = require("../app/reflex");
const ok = (m) => console.log("✓ " + m);
const kinds = (r) => r.all.map((a) => (a.kind === "keys" ? a.combo : a.kind === "media" ? "media:" + a.action + (a.n ? "*" + a.n : "") : a.kind === "goto" ? "goto:" + a.n : a.kind === "wheel" ? "wheel:" + a.d : a.kind)).join(" ");

// 1. 一句话
const P = (t) => RF.parse(t);
assert.equal(kinds(P("下一页")), "pagedown");
assert.equal(kinds(P("请帮我翻到下一页吧")), "pagedown");
assert.equal(kinds(P("上一页")), "pageup");
assert.equal(kinds(P("第五页")), "goto:5");
assert.equal(kinds(P("跳到第12页")), "goto:12");
assert.equal(kinds(P("翻到二十三页")), "goto:23");
assert.equal(kinds(P("开始放映")), "f5");
assert.equal(kinds(P("从这一页开始放")), "shift+f5");
assert.equal(kinds(P("结束放映")), "esc");
assert.equal(kinds(P("黑屏")), "b");
assert.equal(kinds(P("暂停一下")), "media:play_pause");
assert.equal(kinds(P("声音大一点")), "media:volume_up*3");
assert.equal(kinds(P("小声点")), "media:volume_down*3");
assert.equal(kinds(P("下一首")), "media:next");
assert.equal(kinds(P("回到桌面")), "win+d");
assert.equal(kinds(P("往下翻")), "wheel:-600");
assert.equal(kinds(P("下一页 下一页 然后暂停")), "pagedown pagedown media:play_pause");
assert.ok(P("关掉这个窗口").all[0].risky, "关窗口要倒数确认");
ok("一句话：翻页、跳页（中文数字）、放映、黑屏、媒体、音量、桌面、滚动；一句里几条连着做");
// 不是命令的交给大模型
let r = P("帮我打开微信给张三发个消息");
assert.ok(!r.all.length && r.rest === "帮我打开微信给张三发个消息");
r = P("下一页的标题改成红色");
assert.ok(!r.all.length && /下一页的标题/.test(r.rest), JSON.stringify(r));
r = P("暂停 然后打开网易云音乐放周杰伦的晴天");
assert.equal(kinds(r), "media:play_pause"); assert.ok(/打开网易云音乐/.test(r.rest), r.rest);
r = P("上课了同学们");
assert.ok(!r.all.length && r.rest, "「上课」不是方向");
ok("不是命令的整句交给大模型；命令后面跟着别的话（「下一页的标题……」）不乱翻；先做命令、剩下的交给大模型");
// 方向
assert.equal(kinds(P("左 下 左 上")), "left down left up");
assert.equal(kinds(P("向左向右")), "left right");
assert.equal(kinds(P("下")), "down", "单独一个方向（句子说完了）也按");
assert.equal(kinds(P("下滑")), "wheel:-600", "下滑不是方向键");
ok("方向键：「左 下 左 上」一串按出来；「下滑」「下一页」不当方向");

// 直接用手、上课技能
const one = (t) => { const r = P(t); return r.all.map((a) => [a.kind, a.name || a.combo || a.action, (a.args ? JSON.stringify(a.args) : a.sec || "")].join(":")).join(" ") + (r.rest ? " | " + r.rest : ""); };
assert.equal(one("点发送"), 'tool:pc_find:{"what":"发送"}');
assert.equal(one("点一下那个蓝色的登录按钮"), 'tool:pc_find:{"what":"蓝色的登录按钮"}');
assert.equal(one("打开计算器"), 'tool:pc_open:{"target":"计算器"}');
assert.equal(one("打开上次那个PPT"), " | 打开上次那个PPT", "说不清是哪个的交给大模型");
assert.equal(one("打开网易云音乐放晴天"), " | 打开网易云音乐放晴天");
assert.equal(one("输入你好世界"), 'tool:pc_type:{"text":"你好世界"}');
assert.equal(one("随机点名"), "skill:rollcall:");
assert.equal(one("点名"), "skill:rollcall:", "「点名」不是点「名」");
assert.equal(one("计时五分钟"), "skill:timer:300"); assert.equal(one("3分钟倒计时"), "skill:timer:180"); assert.equal(one("倒计时30秒"), "skill:timer:30");
assert.equal(one("停止计时"), "skill:timerStop:");
{ const s = RF.stream({ stable: 0 }); assert.equal(s.feed("点发", false, 0).acts.length, 0); assert.equal(s.feed("点发送", false, 1000).acts.length, 0, "点什么要等说完"); assert.equal(s.feed("点发送", true, 1100).acts.length, 1); }
ok("直接用手：点「发送」「蓝色的登录按钮」、打开计算器、打字（说完才做）；说不清的「打开上次那个 PPT」交给大模型；上课技能：随机点名、计时几分钟 / 几秒、停止计时");

// 2. 流式：边听边做
{
  const s = RF.stream({ stable: 300 });
  let t = 0; const acts = [];
  const feed = (x, fin) => { const r = s.feed(x, fin, t); acts.push(...r.acts); return r; };
  feed("下一", false); assert.equal(acts.length, 0);
  t = 100; feed("下一页", false); assert.equal(acts.length, 0, "句尾的先等稳");
  t = 450; acts.push(...s.tick(t)); assert.equal(acts.length, 1, "稳住 300 毫秒就翻");
  t = 500; feed("下一页下一页", false); assert.equal(acts.length, 1);
  t = 900; acts.push(...s.tick(t)); assert.equal(acts.length, 2);
  t = 950; const fin = feed("下一页下一页", true); assert.equal(acts.length, 2, "说完了不重做"); assert.equal(fin.rest, "");
  ok("流式：句尾的命令字稳住 300 毫秒就做；后面又来一个接着做；说完不重做");
}
{
  const s = RF.stream({ stable: 300 }); let t = 0; const acts = [];
  const feed = (x, fin) => { const r = s.feed(x, fin, t); acts.push(...r.acts); return r; };
  feed("下一页", false); t = 100; feed("下一页的", false); t = 200; feed("下一页的标题", false); t = 700; acts.push(...s.tick(t));
  const fin = feed("下一页的标题改成红色", true);
  assert.equal(acts.length, 0, "「下一页的标题」没翻页"); assert.ok(/下一页的标题改成红色/.test(fin.rest));
  ok("流式：「下一页」后面接着说「的标题……」——没乱翻，整句交给大模型");
}
{
  // 玩 2048：方向一出来就按（不等）
  const s = RF.stream({ stable: 300 }); let t = 0; const got = [];
  const feed = (x, fin) => { const r = s.feed(x, fin, t); got.push(...r.acts.map((a) => a.combo)); return r; };
  feed("左", false); feed("左下", false); assert.deepEqual(got, ["left", "down"], "两个方向一出来就进方向模式：" + got);
  feed("左下左", false); assert.deepEqual(got, ["left", "down", "left"], "之后每个方向马上按");
  feed("左下左上", true); assert.deepEqual(got, ["left", "down", "left", "up"]);
  assert.ok(s.arrow, "下一句也接着方向模式");
  feed("右", false); assert.deepEqual(got.slice(-1), ["right"], "方向模式里第一个字就按");
  feed("右", true); assert.deepEqual(got.slice(-1), ["right"], "说完了不重按");
  const r9 = (t = 20000, feed("左边那个按钮点一下", true)); assert.ok(/左边那个按钮/.test(r9.rest));
  assert.deepEqual(got.slice(-1), ["right"], "8 秒没说方向：退出方向模式，「左边那个按钮」不按左");
  ok("流式方向键：「左 下 左 上」边说边按（不等句子说完），下一句接着按");
}
{
  const one = (t) => { const x = RF.stream({ stable: 0 }).feed(t, true, 0); return x.acts.map((a) => a.kind + ":" + (a.what || a.name || a.combo || "") + (a.n != null ? "#" + a.n : "")).join(","); };
  assert.equal(one("关掉这个弹窗"), "screen:close"); assert.equal(one("把弹出来的广告关了") === "screen:close" || one("关掉广告"), "screen:close");
  assert.equal(one("点刚才弹出来的那个"), "screen:pop"); assert.equal(one("点它"), "screen:pop");
  assert.equal(one("点第二个"), "screen:nth#2"); assert.equal(one("打开第三个"), "screen:nth#3"); assert.equal(one("选最后一个"), "screen:nth#-1");
  assert.equal(one("第二页"), "goto:#2", "第几页还是翻页"); assert.equal(one("点发送"), "tool:pc_find", "点别的还是找着点");
  ok("屏幕记忆的说法：关掉弹窗、点刚弹出来的 / 点它、点第几个 / 最后一个（「第二页」「点发送」不受影响）");
}
assert.equal(RF.cnNum("十五"), 15); assert.equal(RF.cnNum("二十"), 20); assert.equal(RF.cnNum("三"), 3); assert.equal(RF.cnNum("12"), 12);
console.log("实时模式的反射层：全部通过");
