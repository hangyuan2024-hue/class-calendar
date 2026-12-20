// 错题合成一份（course-wrong.js）：课内学习的错题拿到「我的课」里做，结果按课内学习自己的规则补记回去。课内这一边用的是真的数据库代码
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path"), vm = require("vm"), R = path.join(__dirname, "../.."), ok = (m) => console.log("✓ " + m);
const CoursePlan = require("../../course/plan.js"), CourseDay = require("../../course/day.js");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cwrong-")); fs.cpSync(path.join(R, "learn/courses_app/back/db"), path.join(tmp, "db"), { recursive: true }); const DB = require(path.join(tmp, "db/index.js"));
// 一个账号、两台设备（网页各有各的 localStorage），账号里的小文件是共用的
const acct = new Map(); let uid = "u", net = true, puts = 0, clock = 0;
const rpc = async (f, a) => { if (!net) throw new Error("没有网络"); if (f === "learn_fs_get") return a.p_paths.filter((p) => acct.has(uid + p)).map((p) => ({ p, data: acct.get(uid + p) })); assert.equal(f, "learn_fs_put"); assert.ok(/^[0-9a-f]{64}$/.test(a.p_sha)); puts++; acct.set(uid + a.p_path, a.p_data); };
class D2 extends Date { constructor(...a) { a.length ? super(...a) : super(Date.now() + clock); } static now() { return Date.now() + clock; } }
function page() { const mem = new Map(), ls = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) }, w = { CCAuth: { session: async () => (uid ? { user_id: uid } : null), rpc }, CourseDay, localStorage: ls, crypto: globalThis.crypto, TextEncoder, TextDecoder, atob, btoa, Date: D2, console, setTimeout, addEventListener() {} }; w.window = w; vm.runInNewContext(fs.readFileSync(path.join(R, "course-wrong.js"), "utf8"), w); return w.KnWrong; }
const plain = (x) => JSON.parse(JSON.stringify(x)), file = (n) => JSON.parse(Buffer.from(acct.get(uid + "/meta/" + n), "base64").toString());
// 课内学习的接口：和 server.js 里一样，直接调数据库那一层
const api = async (u, o) => {
  const [p, q] = u.split("?"), P = p.split("/").filter(Boolean), b = o && o.body ? JSON.parse(o.body) : null; if (P[0] === "courses" && P.length === 1) return plain(DB.listCourses());
  if (P[0] === "mistakes") { const r = DB.getMistakeDetail(+P[1]); if (!r) throw Object.assign(new Error("找不到错题"), { status: 404 }); return plain(r); }
  if (P[2] === "mistakes" && P.length === 3) { assert.equal(q, "reviewStatus=unreviewed"); return plain(DB.listMistakes(+P[1], { reviewStatus: "unreviewed" })); }
  if (P[4] === "review") return plain(b ? DB.applyMistakeReview(+P[3], b, !P[5]) : DB.getMistakeReview(+P[3])); throw new Error("没有 " + u);
};
(async () => {
  const C1 = DB.createCourse("C语言").id, C2 = DB.createCourse("数学建模").id, node = DB.createKnowledgeNode(C1, null, "指针与函数参数", "knowledge").id;
  const add = (c, t, q, type, x = {}, n = []) => DB.createMistake(c, t, x.img || "", q, x.img ? "image/jpeg" : "", n, { mistakeType: type, ...x }).id, ch = (a) => JSON.stringify(a.map((t, i) => ({ id: "ABCD"[i], text: t })));
  const single = add(C1, "单选", "下面哪个能交换两个数", "execution", { questionFormat: "choice", optionsJson: ch(["传值", "传地址", "都不行"]), correctOption: "B" }, [node]), multi = add(C1, "多选", "哪些是合法的指针写法", "knowledge", { questionFormat: "choice", choiceType: "multiple", optionsJson: ch(["*p", "&a", "p*"]), correctOption: '["A","B"]' });
  const know = add(C1, "野指针", "什么是野指针？", "knowledge", { answerContent: "指向不确定的内存" }), think = add(C1, "思路", "为什么数组名不能自增？$a+1$", "thinking", { answerContent: "它是常量" }), un = add(C1, "没分类", "printf 的返回值是什么", "unclassified", { answerContent: "输出的字符数" }), blank = add(C1, "没答案", "这道还没写答案", "execution"), photo = add(C1, "照片题", "", "execution", { img: "/uploads/a.jpg", answerContent: "42" }), other = add(C2, "线性规划", "写出对偶问题", "execution", { answerContent: "见书" });
  const learn = page(), web = page(), phone = page(); let r = await learn.sync(api, "u"); assert.equal(r.left, 8); assert.equal(puts, 1); await learn.sync(api, "u"); assert.equal(puts, 1, "没变就不重复写"); assert.ok(!acct.get("u/meta/wrong.json").includes("uploads") && !JSON.stringify(file("wrong.json")).includes("/uploads/"), "照片的地址不出去"); ok("课内学习把没复习好的错题写进本人账号，没变化不重复写");

  const courses = [{ id: "c1", name: "C 语言程序设计", wrong: 3, plan: { review: [1], hard: [], learn: [], left: 5 }, names: {} }, { id: "c2", name: "大学物理", wrong: 0, plan: { review: [], hard: [], learn: [], left: null }, names: {} }], pts = [{ id: 7, title: "指针与函数参数" }, { id: 8, title: "野指针" }, { id: 9, title: "文件读写" }];
  await web.load(); let J = web.join(courses); assert.deepEqual([J[0].own, J[0].kn, J[0].wrong, J[0].knDue, J[1].wrong], [3, 6, 9, 5, 0]); assert.equal(web.join(courses), J, "没变化就不重算"); assert.deepEqual(plain(web.join(J)).map((c) => c.wrong), [9, 0], "加过一次的不再加"); assert.equal(web.blank(courses[0]).length, 1); assert.deepEqual(plain(web.rest(courses)), [{ name: "数学建模", n: 1, cid: C2 }]);
  const T = CourseDay.todo(J, CoursePlan.key(new Date())); assert.equal(T[0].t, "复习 6 道做过的题"); const F = (n, L) => (web.find(n, L.map((name) => ({ name }))) || { name: null }).name; assert.equal(F("高数", ["高等数学", "大学物理"]), "高等数学"); assert.equal(F("大物", ["大学物理实验", "大学物理"]), "大学物理"); assert.equal(F("线代", ["高等数学", "线性代数"]), "线性代数"); assert.equal(F("大学物理实验", ["大学物理"]), null); assert.equal(F("大英", ["大学物理"]), null);
  ok("错题数合起来；今天最多排 5 道；没写答案的、没建课的单独列");

  let Q = web.mix([{ id: 1, stem: "什么是 野指针" }, { id: 2, stem: "printf的返回值是什么？" }], courses[0], pts, true), k = (i) => Q.find((q) => q.id === "k" + i); assert.equal(Q.length, 2 + 5); assert.equal(Q[1].dup.id, un); assert.equal(Q[0].dup, undefined, "太短的不当成同一道"); assert.equal(web.count(courses[0]), 5, "两边都有的只算一道");
  assert.equal(k(single).point, 7, "按标签对知识点"); assert.equal(k(know).point, 8, "按题目里的词"); assert.equal(k(photo).stem, "照片题"); assert.equal(k(photo).point, 0); assert.deepEqual([k(single).kind, k(multi).kind, k(single).graded, k(know).graded], ["choice", "multi", true, false]); assert.ok(!Q.some((q) => q.id === "k" + blank)); ok("和我的课的错题放一起：同一道只留一道，对得上知识点的配上");

  let a = web.answer(k(single).kn, { choice: "A" }); assert.deepEqual([a.ok, a.graded, a.answer], [false, true, "B"]); a = web.answer(k(multi).kn, { choice: "BA" }); assert.equal(a.ok, true); assert.equal(web.answer(k(know).kn, {}).graded, false, "只看答案不算做过"); web.answer(k(know).kn, { ok: true }); web.answer(k(think).kn, { ok: false }); web.answer(k(photo).kn, { ok: true }); web.answer(Q[1].dup, { ok: true }); await web.flush();
  assert.equal(web.count(courses[0]), 2); assert.equal(web.due(courses[0]).length, 0, "今天做过的明天再考"); clock = 864e5; assert.equal(web.due(courses[0]).length, 2); clock = 0; await phone.load(); assert.equal(phone.count(courses[0]), 2, "手机上也一样"); ok("做完马上划掉，没做对的明天再来，别的设备看到的一样");

  net = false; const p2 = phone.mix([], courses[0], pts, true).find((q) => q.id === "k" + think).kn; phone.answer(p2, { ok: true }); await phone.flush(); assert.equal(file("wrong-done.json").done[think].ok, 0); net = true; await phone.load(true); await phone.flush(); assert.equal(file("wrong-done.json").done[think].ok, 1); ok("断网做的先记在本机，有网再传；同一道题以后做的为准");

  DB.updateMistake(photo, { answer_content: "43" }); r = await learn.sync(api, "u"); const S = (i) => DB.getMistakeDetail(i).review_status; assert.deepEqual([single, multi, know, think, un, photo].map(S), ["unreviewed", "reviewed", "reviewed", "reviewed", "reviewed", "unreviewed"]); assert.equal(r.n, 5); assert.deepEqual(file("wrong-done.json").done, {});
  const ev = DB.listMistakeReviewEvents(single, 1e9, 10).events; assert.equal(ev[0].result, "incorrect"); assert.equal(DB.listMistakeReviewEvents(know, 1e9, 10).events[0].result, "correct"); assert.deepEqual(file("wrong.json").items.map((x) => x.id).sort((x, y) => x - y), [single, blank, photo, other].sort((x, y) => x - y)); ok("课内学习按自己的步骤补记，有复习历史；中途改过的题不硬记");
  const n0 = DB.listMistakeReviewEvents(single, 1e9, 50).events.length; await learn.sync(api, "u"); assert.equal(DB.listMistakeReviewEvents(single, 1e9, 50).events.length, n0, "不重复记"); await web.load(true); assert.equal(web.count(courses[0]), 2); DB.deleteMistake(single); web.answer(web.of(courses[0]).find((x) => x.id === single), { ok: true }); await web.flush(); await learn.sync(api, "u"); assert.deepEqual(file("wrong-done.json").done, {}); ok("记过的不再记，删掉的题不会卡住");
  // 正在课内做到一半的题，别处做完了
  let v = DB.getMistakeReview(other); DB.applyMistakeReview(other, { action: "start", requestId: "x", expectedVersion: v.version }, true); await web.load(true); web.answer(web.of({ name: "数学建模" })[0], { ok: true }); await web.flush(); await learn.sync(api, "u"); assert.equal(S(other), "reviewed"); ok("课内做到一半的题也能接上");

  uid = "v"; await web.load(true); assert.equal(web.count(courses[0]), 0); assert.equal(web.rest(courses).length, 0); uid = ""; await web.load(true); assert.equal(web.count(courses[0]), 0); ok("换账号、退出登录：看不到上一个人的错题");
  const order = (f, L) => { const s = fs.readFileSync(path.join(R, f), "utf8"); let p = -1; for (const x of L) { const i = s.search(new RegExp('<script[^>]*src="[^"]*' + x.replace(/[.?/]/g, "\\$&"))); assert.ok(i > p, `${f} 里 ${x} 的顺序不对`); p = i; } }; order("index.html", ["auth.js", "course/day.js", "course-wrong.js", "course-hub.js"]); order("course/index.html", ["auth.js", "day.js", "course-wrong.js", "course-hub.js", "app.js"]); order("code/run/index.html", ["auth.js", "course-wrong.js", "course-hub.js"]); order("learn/courses/index.html", ["auth.js", "course-wrong.js", "site-bridge.js"]);
  for (const f of ["site-bridge.js", "site.css"]) assert.equal(fs.readFileSync(path.join(R, "learn/courses", f), "utf8"), fs.readFileSync(path.join(R, "learn/runtime/courses-site", f), "utf8"), f + " 两份要一样"); ok("四个页面的脚本顺序；课内学习的两份对接代码一致");
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} console.log("错题合成一份：全部通过"); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
