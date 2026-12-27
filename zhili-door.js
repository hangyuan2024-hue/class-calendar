// 「枝里数字人」的入口：只给管理员和放行的账号看见。
// 管理员直接显示。别人把自己的账号名算成一串摘要，去问枝里的服务器在不在放行名单里（不带登录凭证），答案在这台设备上记半天。
// 这里只管显不显示，真正能不能进，由枝里的服务器在进门时核对本人。
(function () {
  "use strict";
  var HOST = "https://zhili-test.laolaokechengbiao.cn", KEY = "zhili_door_v1";
  var door = window.ZhiliDoor = { on: false, check: check };
  function read() { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } }
  function keep(id, ok) { try { localStorage.setItem(KEY, JSON.stringify({ id: id, ok: ok, until: Date.now() + (ok ? 720 : 2) * 60000 })); } catch (e) {} }
  function show(on) {
    if (door.on === on) return;
    door.on = on;
    // 工作台的快捷按钮、手机「我的」；官网首页的卡片、「全部板块」菜单
    ["qZhili", "meZhili", "zhiliCard", "menuZhili"].forEach(function (id) { var b = document.getElementById(id); if (b) { b.classList.toggle("hidden", !on); b.hidden = !on; } });
    try { renderTabs(); } catch (e) {}
  }
  async function markOf(account) {
    var d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("zhili-door:" + account)));
    return Array.from(d, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }
  async function check() {
    try {
      if (typeof bootstrap === "function") await bootstrap();   // 工作台：和页面共用那一次请求，不另外去查账号
      var me = await CCAuth.me(); if (!me) return show(false);
      if (me.role === "admin") return show(true);
      var old = read(), same = old.id === me.id && !!old.ok;
      if (old.id === me.id && Date.now() < old.until) return show(same);
      if (same) show(true);
      var stop = new AbortController(), t = setTimeout(function () { stop.abort(); }, 8000);
      var r = await fetch(HOST + "/auth/door", { method: "POST", body: new URLSearchParams({ mark: await markOf(String(me.account || "").toLowerCase()) }), credentials: "omit", cache: "no-store", referrerPolicy: "strict-origin", signal: stop.signal });
      clearTimeout(t);
      if (!r.ok) return;                                         // 枝里在更新、网络不好：先照上次的来
      var ok = (await r.json()).ok === true; keep(me.id, ok); show(ok);
    } catch (e) {}
  }
  check();
})();
