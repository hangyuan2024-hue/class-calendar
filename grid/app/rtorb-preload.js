// 实时模式小精灵的桥：「停」、鼠标是不是指在按钮上（指着才能点，平时穿透）
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("rtorb", { stop: () => ipcRenderer.send("rt-stop"), hover: (on) => ipcRenderer.send("rt-hover", !!on),
  drag: (kind, x, y) => ipcRenderer.send("rt-drag", String(kind), +x || 0, +y || 0),
  // 胶囊现在在窗口里占多大（直驱截图时把这块抹掉）
  rect: (x, y, w, h) => ipcRenderer.send("rt-rect", +x || 0, +y || 0, +w || 0, +h || 0) });
