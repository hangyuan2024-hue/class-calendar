// 实时模式字幕条的桥：只有一个「停」
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("rtbar", { stop: () => ipcRenderer.send("rt-stop") });
