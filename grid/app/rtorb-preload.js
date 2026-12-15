// 实时模式小精灵的桥：「停」、鼠标是不是指在按钮上（指着才能点，平时穿透）
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("rtorb", { stop: () => ipcRenderer.send("rt-stop"), hover: (on) => ipcRenderer.send("rt-hover", !!on),
  drag: (kind, x, y) => ipcRenderer.send("rt-drag", String(kind), +x || 0, +y || 0) });
