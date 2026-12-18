// 打包前：认脸用的 MediaPipe face_mesh（Apache-2.0，模型在包里，本机跑）拷进界面；表情参数标准（shared/expr.js）给录表情页面用
"use strict";
const fs = require("fs"), path = require("path");
const R = path.join(__dirname, "..");
const src = path.join(R, "node_modules", "@mediapipe", "face_mesh"), out = path.join(R, "app", "renderer", "vendor", "mediapipe", "face_mesh");
fs.mkdirSync(out, { recursive: true });
for (const f of fs.readdirSync(src)) if (/\.(js|wasm|data|binarypb|tflite)$/.test(f)) fs.copyFileSync(path.join(src, f), path.join(out, f));
for (const f of ["README.md", "LICENSE"]) if (fs.existsSync(path.join(src, f))) fs.copyFileSync(path.join(src, f), path.join(out, f));
fs.copyFileSync(path.join(R, "shared", "expr.js"), path.join(R, "app", "renderer", "expr.js"));
console.log("mediapipe face_mesh、expr.js → app/renderer");
// AI 引擎（ComfyUI）的安装、启动、下模型、交节点图：和捞捞PPT助手用同一套代码（只维护一份）
const ppt = path.join(R, "..", "pptassist", "core"), pout = path.join(R, "app", "ppt");
fs.mkdirSync(pout, { recursive: true });
for (const f of ["engine.js", "workflows.js", "dl.js", "installer.js", "mirror.js"]) fs.copyFileSync(path.join(ppt, f), path.join(pout, f));
console.log("pptassist/core 的 AI 引擎代码 → app/ppt");
// 成品展示「捞小智」（讲题 + 做 PPT + 办教务的事 + 说话）：也是和捞捞PPT助手同一份代码
for (const f of ["chat.js", "cloud.js", "team.js", "files.js", "folder.js", "modelstore.js", "agent.js", "xiaozhi.js", "campus.js", "checkup.js", "pptedit.js", "pptx.js", "deck.js", "pptview.js", "latex2omml.js", "gridmodels.js", "voice.js", "media.js", "systts.js", "ai3d.js", "websearch.js", "ground.js", "sources.js", "research.js", "mindmap.js", "kbfiles.js", "webexam.js", "voiceexam.js", "eyes.js", "pptlab.js", "blender.js", "blender_addon.py", "schedule.js"]) fs.copyFileSync(path.join(ppt, f), path.join(pout, f));
// 捞捞PPT助手并进了捞小智（插件「讲课视频」、左边的「上课」）：它的后台（core 里的全部代码）拷过来
for (const f of fs.readdirSync(ppt)) if (/\.(js|py|ps1)$/.test(f)) fs.copyFileSync(path.join(ppt, f), path.join(pout, f));
// 视频左上角的「AI生成」标识图（media.js 要用；漏了它，讲课视频一合成就报「Error opening input files」）
fs.cpSync(path.join(ppt, "assets"), path.join(pout, "assets"), { recursive: true });
// 以前把网站的思维导图整个拷进来（app/mindmap）跑在嵌的页面里；现在是捞小智自己写的（renderer/mm-*.js），不用拷了
fs.rmSync(path.join(R, "app", "mindmap"), { recursive: true, force: true });
// 原来嵌在窗口里的 PPT助手界面（app/pptui）不要了：讲课视频是捞小智自己的界面（renderer/lecture.js）
fs.rmSync(path.join(R, "app", "pptui"), { recursive: true, force: true });
// 展示里的 PPT 预览（大图 + 缩略图）
fs.copyFileSync(path.join(R, "..", "pptassist", "renderer", "deckview.js"), path.join(R, "app", "renderer", "deckview.js"));
// 展示里的形象：捞小智（app/renderer/zhi3d.js，自带）+ three.js
// 老师的 3D 小人（捞捞形象工坊做的 avatar.glb）：和捞捞PPT助手同一份渲染代码 + 工坊的 Python 代码
fs.copyFileSync(path.join(R, "..", "pptassist", "renderer", "avatar3d.js"), path.join(R, "app", "renderer", "avatar3d.js"));
fs.rmSync(path.join(R, "app", "ai3d"), { recursive: true, force: true });
fs.cpSync(path.join(R, "..", "pptassist", "ai3d", "lao3d"), path.join(R, "app", "ai3d", "lao3d"), { recursive: true, filter: (f) => !/__pycache__|\.pyc$/.test(f) });
// PPT 讲课的「会说话的视频」用到的第三方代码（LatentSync、YuNet，许可证在 NOTICE.md）
fs.cpSync(path.join(R, "..", "pptassist", "ai3d", "third_party"), path.join(R, "app", "ai3d", "third_party"), { recursive: true, filter: (f) => !/__pycache__|\.pyc$/.test(f) });
fs.mkdirSync(path.join(R, "app", "renderer", "vendor", "three"), { recursive: true });
fs.copyFileSync(path.join(R, "node_modules", "three", "build", "three.min.js"), path.join(R, "app", "renderer", "vendor", "three", "three.min.js"));
fs.copyFileSync(path.join(R, "node_modules", "three", "examples", "js", "loaders", "GLTFLoader.js"), path.join(R, "app", "renderer", "vendor", "three", "GLTFLoader.js"));
// 回答里的公式：KaTeX（仓库里思维导图用的同一份，打包时拷过来，不用联网）
fs.rmSync(path.join(R, "app", "renderer", "vendor", "katex"), { recursive: true, force: true });
fs.cpSync(path.join(R, "..", "learn", "mindmap", "vendor", "katex"), path.join(R, "app", "renderer", "vendor", "katex"), { recursive: true });
// 思维导图里的 PDF 节点：PDF.js（仓库里 learn/mindmap 带的那一份）+ 给旧一点的 Chrome 补功能的 pdf-polyfill.js；后台线程先加载补丁再加载 PDF.js
{
  const src = path.join(R, "..", "learn", "mindmap"), out = path.join(R, "app", "renderer", "vendor", "pdfjs");
  fs.rmSync(out, { recursive: true, force: true });
  for (const d of ["build", "cmaps", "standard_fonts", "wasm"]) fs.cpSync(path.join(src, "vendor", "pdfjs", d), path.join(out, d), { recursive: true });
  fs.copyFileSync(path.join(src, "js", "pdf-polyfill.js"), path.join(out, "pdf-polyfill.js"));
  fs.writeFileSync(path.join(out, "build", "pdf.worker.lg.mjs"), 'import "../pdf-polyfill.js";\nimport "./pdf.worker.mjs";\n');
}
// 体育教练：和网页版（仓库 sport/）同一份，连识别模型一起拷进来，不用联网
fs.rmSync(path.join(R, "app", "renderer", "sport"), { recursive: true, force: true });
fs.cpSync(path.join(R, "..", "sport"), path.join(R, "app", "renderer", "sport"), { recursive: true, filter: (f) => !/miniprogram|\.md$/.test(f) });
console.log("成品展示的代码、three.js → app/ppt、app/renderer");
