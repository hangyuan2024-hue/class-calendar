/* 我的课 · 每天做什么（网页的示例课程和服务器共用这一份，不调用大模型，算法写死、说得清理由）
 *   point：{ id, title, chapter, n（对应几道题）, emph（老师强调了多少）, pushed }
 *   state：{ point → "ok" 懂了 / "hard" 没懂 / 无 }；cards：[{ question, point, box, due, wrong_n }] */
(function (root, f) { if (typeof module === "object" && module.exports) module.exports = f(); else root.CoursePlan = f(); })(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  var DAY = 864e5, GAP = [0, 1, 3, 7, 14, 30];   // 做对一次隔 1 天再考，再对隔 3 天……
  var key = function (d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); };
  var add = function (k, n) { var p = k.split("-"); return key(new Date(+p[0], p[1] - 1, +p[2] + n)); };
  var diff = function (a, b) { var p = a.split("-"), q = b.split("-"); return Math.round((Date.UTC(p[0], p[1] - 1, p[2]) - Date.UTC(q[0], q[1] - 1, q[2])) / DAY); };
  // 做完一道题，下次什么时候再见；快考试了就不排到考试后面去
  function next(card, ok, today, exam) {
    var box = ok ? Math.min(5, (card && card.box || 0) + 1) : 0, due = add(today, ok ? GAP[box] : 1);
    if (exam && diff(exam, today) > 1 && diff(due, exam) >= 0) due = add(exam, -1);
    return { box: box, due: due };
  }
  function weight(p) { return 1 + Math.min(6, (p.n || 0) * 0.8) + Math.min(6, Math.max(-1, p.emph || 0) * 0.7) + (p.pushed ? 6 : 0); }
  function why(p) { var a = []; if (p.pushed) a.push("老师发来的"); if (p.emph >= 2.5) a.push("老师强调过"); if (p.n) a.push("复习题里有 " + p.n + " 道"); return a.join("，"); }
  // 排到考试：先按课件顺序学完；来不及就先学分量重的
  function build(o) {
    var today = o.today, exam = o.exam && diff(o.exam, today) >= 0 ? o.exam : "", left = exam ? diff(exam, today) : 0, st = o.state || {}, perDay = o.perDay || 5, did = o.doneToday || 0;   // did：今天已经学完几个（当天的份量不会学完又冒出来）
    var todo = o.points.filter(function (p) { return !st[p.id]; }), hard = o.points.filter(function (p) { return st[p.id] === "hard"; });
    var study = exam ? Math.max(1, left - Math.min(3, Math.floor(left / 4))) : Math.ceil((todo.length + did) / 2) || 1, cap = Math.max(1, Math.ceil((todo.length + did) / study)), tight = exam && cap > perDay, cut = [];
    if (tight) { cap = perDay; var keep = todo.slice().sort(function (a, b) { return weight(b) - weight(a); }).slice(0, Math.max(0, study * cap - did)), ids = {}; keep.forEach(function (p) { ids[p.id] = 1; }); cut = todo.filter(function (p) { return !ids[p.id]; }); todo = todo.filter(function (p) { return ids[p.id]; }); }
    todo.sort(function (a, b) { return (b.pushed ? 1 : 0) - (a.pushed ? 1 : 0); });
    var due = (o.cards || []).filter(function (c) { return c.due && diff(c.due, today) <= 0; }).sort(function (a, b) { return (b.wrong_n || 0) - (a.wrong_n || 0) || (a.due < b.due ? -1 : 1); });
    var days = [], n = exam ? Math.min(60, left) : Math.min(14, Math.ceil(todo.length / cap)), i = 0;
    for (var d = 0; d < Math.max(1, n); d++) { var take = todo.slice(i, i + (d ? cap : Math.max(0, cap - did))); i += take.length; days.push({ day: add(today, d), learn: take.map(function (p) { return p.id; }), review: !take.length && !(d === 0 && did) }); }
    var now = days[0] ? days[0].learn : [];
    return { today: today, exam: exam, left: exam ? left : null, tight: !!tight, cut: cut.map(function (p) { return p.id; }), hard: hard.slice(0, 3).map(function (p) { return p.id; }), learn: now, review: due.slice(0, o.reviewCap || 12).map(function (c) { return c.question; }), reviewAll: due.length, days: days, cap: cap, did: did, done: o.points.length - o.points.filter(function (p) { return st[p.id] !== "ok"; }).length, total: o.points.length };
  }
  return { build: build, next: next, weight: weight, why: why, key: key, add: add, diff: diff, GAP: GAP };
});
