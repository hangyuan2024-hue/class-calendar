/* course-inbox.js —— 从「我的课」点「画成思维导图」过来：把这门课的章节、知识点、笔记变成一张新导图
 * 内容放在同一个网站的 localStorage（mm_inbox_v1），取走就删；同一门课再点一次是另一张新图，不覆盖画过的 */
(function () {
  "use strict";
  var K = "mm_inbox_v1", busy = false, tries = 0;
  function take() {
    if (busy || !window.Mindmap || !Mindmap.parseText || !Mindmap.create || window.MM_BOOTING) return; var x = null;
    try { x = JSON.parse(localStorage.getItem(K) || "null"); } catch (e) {}
    if (!x || !x.text) return; if (Date.now() - x.t > 600000) { try { localStorage.removeItem(K); } catch (e) {} return; }
    busy = true; var p = Mindmap.parseText(String(x.text).slice(0, 60000)), want = p.root.text;
    Promise.resolve(Mindmap.create("blank", "", p.root)).catch(function () {}).then(function () {
      busy = false; var c = Mindmap.state().cur, ok = c && c.title === String(want).slice(0, 80);   // 真的打开了才算收到；没打开（存储还没准备好）过一会儿再来
      if (ok) { try { localStorage.removeItem(K); } catch (e) {} tidy(); } else if (++tries < 4) setTimeout(take, 2500);
    });
  }
  // 用导图自带的「自动整理」排成一边展开的样子；等字体好了再量一次，免得框比字窄
  function tidy() { var go = function () { try { Mindmap.refresh(); Mindmap.organize("all"); Mindmap.refresh(); } catch (e) {} }; (document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve()).then(function () { setTimeout(go, 400); }); }
  window.addEventListener("message", function (ev) { if (ev.origin === location.origin && ev.data && ev.data.mmb === 1 && ev.data.t === "inbox") take(); });
  setTimeout(take, 600); setTimeout(take, 2500);
})();
