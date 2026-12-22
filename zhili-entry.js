// 从捞捞调度进入枝里：把当前登录交给枝里核实，枝里再开自己的登录。凭证放在 POST 正文里，不进网址。
(function () {
  "use strict";
  const TEST = new URLSearchParams(location.search).get("env") === "test";
  const HOST = TEST ? "https://zhili-test.laolaokechengbiao.cn" : "https://zhili.laolaokechengbiao.cn";
  const $ = (id) => document.getElementById(id);
  const show = (text, id) => { $("msg").textContent = text; for (const k of ["go", "login"]) $(k).hidden = k !== id; };
  $("login").href = "login.html?next=" + encodeURIComponent("zhili.html" + (TEST ? "?env=test" : ""));
  let busy = false;
  async function enter() {
    if (busy) return; busy = true; show("正在进入…");
    try {
      const s = await CCAuth.session();
      if (!s || !s.access_token) return show("先登录捞捞账号，再进入枝里。", "login");
      const f = document.createElement("form"), i = document.createElement("input");
      f.method = "post"; f.action = HOST + "/auth/laolao"; f.hidden = true;
      i.type = "hidden"; i.name = "access_token"; i.value = s.access_token;
      f.append(i); document.body.append(f); f.submit(); f.remove();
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
