// 从捞捞调度进入枝里：把当前登录交给枝里核实，枝里再开自己的登录。凭证放在 POST 正文里，不进网址。
(function () {
  "use strict";
  // 枝里现在开在测试站，只对管理员和放行的账号开放。正式站装好以后，把 LIVE 换成 https://zhili.laolaokechengbiao.cn
  const TEST = "https://zhili-test.laolaokechengbiao.cn", LIVE = TEST;
  const Q = new URLSearchParams(location.search), HOST = Q.get("env") === "test" ? TEST : LIVE;
  // to=world 直接到「未来课堂」（数字人）。从「我的课」来的，登录后回到原来那一页；# 后面的内容原样带过去，枝里会再核对一次
  const NEXT = Q.get("to") === "world" ? "/world" : Q.get("to") === "mycourse" ? "/mycourse/" + (/^#\/[\w%./~-]{0,600}$/.test(location.hash) ? location.hash : "") : "";
  const $ = (id) => document.getElementById(id);
  const show = (text, id) => { $("msg").textContent = text; for (const k of ["go", "login"]) $(k).hidden = k !== id; };
  $("login").href = "login.html?next=" + encodeURIComponent("zhili.html" + location.search + (NEXT ? location.hash : ""));
  let busy = false;
  async function enter() {
    if (busy) return; busy = true; show("正在进入…");
    try {
      const s = await CCAuth.session();
      if (!s || !s.access_token) return show("先登录捞捞账号，再进入枝里。", "login");
      // 首页下次打开时重新问一遍能不能进，刚放行的人马上看得到入口
      try { const d = JSON.parse(localStorage.getItem("zhili_door_v1")); if (d && !d.ok) localStorage.removeItem("zhili_door_v1"); } catch (e) {}
      const f = document.createElement("form"), add = (name, value) => { const i = document.createElement("input"); i.type = "hidden"; i.name = name; i.value = value; f.append(i); };
      f.method = "post"; f.action = HOST + "/auth/laolao"; f.hidden = true;
      add("access_token", s.access_token); if (NEXT) add("next", NEXT);
      document.body.append(f); f.submit(); f.remove();
    } catch (e) { show("没能进入：" + (e && e.message || "网络不好") + "。", "go"); }
    finally { busy = false; }
  }
  $("go").onclick = enter;
  // 从枝里按「返回」回到这页时不再自动跳走，否则会退不出来
  const nav = performance.getEntriesByType("navigation")[0];
  const back = () => show("点一下进入枝里。", "go");
  window.addEventListener("pageshow", (e) => { if (e.persisted) back(); });
  if (nav && nav.type === "back_forward") back(); else enter();
})();
