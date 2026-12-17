// 原来的捞捞PPT助手，现在是捞小智的插件「讲课视频」：不再嵌一个单独的界面（WebContentsView），
//   捞小智自己的界面（renderer/lecture.js）直接调它的后台（app/ppt/service.js）。
//   只放行讲课视频用得到的这些操作；老师以前在 PPT助手里做的东西都在 LaolaoPPT 文件夹里，接着用
"use strict";
const path = require("path");

const ALLOW = new Set([
  "state", "openPpt", "openPptFile", "draft", "synth", "segFromWav", "previewAudio",
  "pickRecording", "dropRecording", "hasRecording",
  "videoBegin", "videoFrame", "videoEnd", "videoCancel", "posterUrl", "build",
  "openFile", "reveal", "saveLayout", "saveIntro", "backdrop", "putStill",
]);

function createPptHost(o) {
  let svc = null;
  function service() {
    if (svc) return svc;
    const { createService } = require(path.join(o.pptDir, "service.js"));
    svc = createService({
      user: o.userDir, documents: o.documents, version: o.version, sharedStore: true,
      send: (ch, d) => { const w = o.win(); if (w && !w.isDestroyed()) w.webContents.send("ppt", { ch, d }); },
      pickFile: o.pickFile, pickDir: o.pickDir,
      openPath: o.openPath, reveal: o.reveal,
      llamaExe: o.llama || null, llamaCpuExe: o.llama || null, embedded: true,
      openExternal: o.openExternal || (() => {}),
    });
    return svc;
  }
  async function call(method, args) {
    method = String(method || "");
    if (!ALLOW.has(method)) throw new Error("不支持的操作：" + method);
    const S = service();
    if (typeof S.H[method] !== "function") throw new Error("不支持的操作：" + method);
    return S.H[method](...(Array.isArray(args) ? args : []));
  }
  return { call, service, ALLOW };
}
module.exports = { createPptHost, ALLOW };
