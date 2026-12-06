// 经验地图窗口的桥（app/expmap.js）：只能看经验、判对错、开关分享、在真窗口上对照，别的都碰不到
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
const call = (op, a) => ipcRenderer.invoke("exp-map", op, a || {});
contextBridge.exposeInMainWorld("lgExp", {
  label: "这台电脑的经验库",
  local: true,
  list: () => call("list"),
  summary: (app) => call("summary", { app }),
  audit: (app) => call("audit", { app }),
  verdict: (app, key, ok) => call("verdict", { app, key, ok: !!ok }),
  skills: (app) => call("skills", { app }),
  share: (on) => call("share", { on: !!on }),
  ghost: (app, mode) => call("ghost", { app, ...(mode === "redraw" ? { mode } : {}) }),
  // 潜在语言：手册里每条规矩用了几次、对了几次；学到的图标；它眼里的这一屏（截图只在这一下用，不存不传）
  lang: (app) => call("lang", { app }),
  icons: (app) => call("icons", { app }),
  redraw: (app) => call("redraw", { app }),
});
