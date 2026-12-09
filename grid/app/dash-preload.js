// 控制大屏的桥（app/dash.js 开的窗口用）：只能问几样事、收大屏的消息，没有任何本地的能力
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("lgDash", {
  call: (op, a) => ipcRenderer.invoke("dash", String(op || ""), a == null ? null : a),
  on: (cb) => { const f = (_e, m) => { try { cb(m); } catch (e) {} }; ipcRenderer.on("dash", f); return () => ipcRenderer.removeListener("dash", f); },
});
