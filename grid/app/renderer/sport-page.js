// 体育教练这一页：打开时才载入（sport/index.html，和网页版同一份），离开就清掉——摄像头跟着关，不在后台开着
//   「陪我做深蹲」「我要做 20 个俯卧撑」「体育教练」这样的话（对话框里打的），直接到这一页、选好动作和个数
(function () {
  "use strict";
  const f = document.querySelector("#sportFrame"); if (!f) return;
  const ID = { 深蹲: "squat", 俯卧撑: "pushup", 平板支撑: "plank", 仰卧起坐: "situp", 弓步蹲: "lunge", 弓箭步: "lunge", 弓步: "lunge", 开合跳: "jack", 高抬腿: "highknee", 臀桥: "bridge", 靠墙静蹲: "wallsit", 靠墙蹲: "wallsit", 侧平举: "raise" };
  let want = "", on = false;
  window.addEventListener("lg-page", (e) => {
    const now = e.detail === "sport"; document.body.classList.toggle("page-sport", now);
    if (now && (!on || want)) { f.src = "sport/index.html" + want.trim(); want = ""; } else if (!now && on) f.src = "about:blank";
    on = now;
  });
  function parse(text) {
    const t = String(text || "").replace(/[\s，。！!,.~～]/g, ""); if (!t || t.length > 18 || /[?？]|怎么|为什么|好处|多少|几个|作用|PPT|教案|计划/i.test(t)) return null;
    if (/^(打开|进入|启动)?(捞捞)?体育教练$/.test(t)) return { q: "" };
    const k = Object.keys(ID).find((x) => t.includes(x)); if (!k) return null;
    const m = t.replace(k, "#").match(/^(?:捞小智)?(?:请|来)?(?:陪我|带我|教我|帮我看着?|看着我|我要|我想|我来|开始|一起)(?:一起)?(?:练习|练|做|来)?(\d{1,3})?(?:个|次|秒|下)?(?:一下|一会儿?|一组)?#(\d{1,3})?(?:个|次|秒|下)?(?:吧|一下|一组)?$/); if (!m) return null;
    const n = +(m[1] || m[2] || 0); return { q: "?ex=" + ID[k] + (n ? "&target=" + n : "") };
  }
  window.LaoSportParse = parse;
  window.LaoSportAsk = (text) => { const r = parse(text); if (!r) return false; want = r.q || " "; window.dispatchEvent(new CustomEvent("lg-go", { detail: "sport" })); return true; };
})();
