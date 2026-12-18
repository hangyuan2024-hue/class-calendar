// 微信小程序 · 体育教练页：微信自带的人体检测（VisionKit，基础库 2.28 起，在手机上算，画面不上传）→ 和网页版同一份 core.js
//   放法：把这个文件夹和 ../core.js 拷进小程序的 pages/sport/，app.json 里加 "pages/sport/coach"；
//   打开：wx.navigateTo({ url: "/pages/sport/coach?ex=squat&target=15" })
//   出声：小程序没有自带的朗读。在 app.js 里给 getApp().sportSay = (文字) => { … }（比如「微信同声传译」插件合成后播放）；没给就震动 + 大字
const C = require("./core.js");
const VS = "attribute vec2 p;attribute vec2 t;uniform mat3 m;varying vec2 v;void main(){vec3 q=m*vec3(p,0.);gl_Position=vec4(q,1.);v=t;}";
const FS = "precision highp float;uniform sampler2D y;uniform sampler2D uv;varying vec2 v;void main(){float Y=texture2D(y,v).r;vec4 c=texture2D(uv,v);float U=c.r-.5,V=c.a-.5;gl_FragColor=vec4(Y+1.402*V,Y-.344*U-.714*V,Y+1.772*U,1.);}";
Page({
  data: { name: "", num: 0, sub: "", cue: "", bad: false, result: null },
  onLoad(q) { this.ex = C.EXERCISES[q.ex] ? q.ex : "squat"; this.target = Math.max(0, Math.min(600, +q.target || 0)); this.pos = 1; this.setData({ name: C.EXERCISES[this.ex].name }); },
  onReady() {
    if (!wx.createVKSession) { this.fail("微信版本太旧，升级微信后再用"); return; }
    wx.createSelectorQuery().select("#cam").fields({ node: true, size: true }).select("#draw").fields({ node: true, size: true }).exec((r) => {
      const dpr = Math.min(2, wx.getSystemInfoSync().pixelRatio || 2);
      this.cam = r[0].node; this.cv = r[1].node; this.w = r[0].width * dpr; this.h = r[0].height * dpr;
      for (const c of [this.cam, this.cv]) { c.width = this.w; c.height = this.h; }
      this.g = this.cv.getContext("2d"); this.gl = this.cam.getContext("webgl"); this.shader(); this.start();
    });
  },
  onUnload() { this.close(); }, onHide() { if (this.sess) this.stop(); },
  fail(t) { this.setData({ cue: t, bad: true }); },
  shader() {
    const gl = this.gl, mk = (k, s) => { const x = gl.createShader(k); gl.shaderSource(x, s); gl.compileShader(x); return x; }, P = (this.prog = gl.createProgram());
    gl.attachShader(P, mk(gl.VERTEX_SHADER, VS)); gl.attachShader(P, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(P); gl.useProgram(P);
    const buf = (n, a) => { const b = gl.createBuffer(), i = gl.getAttribLocation(P, n); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(a), gl.STATIC_DRAW); gl.vertexAttribPointer(i, 2, gl.FLOAT, false, 0, 0); gl.enableVertexAttribArray(i); };
    buf("p", [1, 1, -1, 1, 1, -1, -1, -1]); buf("t", [1, 1, 0, 1, 1, 0, 0, 0]);
    gl.uniform1i(gl.getUniformLocation(P, "y"), 5); gl.uniform1i(gl.getUniformLocation(P, "uv"), 6); this.um = gl.getUniformLocation(P, "m");
  },
  start() {
    this.sess = C.create(this.ex, { target: this.target }); this.anchor = null; this.setData({ result: null, cue: "", num: 0, sub: "" });
    if (this.vk) return;
    const vk = (this.vk = wx.createVKSession({ track: { body: { mode: 1 } }, version: "v1", gl: this.gl, cameraPosition: this.pos }));
    vk.start((err) => {
      if (err) { this.vk = null; this.fail("打不开摄像头，或这台手机不支持人体检测（" + err + "）"); return; }
      this.setPos();
      const got = (a) => { this.anchor = a && a.length ? a.reduce((x, y) => (y.size.width * y.size.height > x.size.width * x.size.height ? y : x)) : null; this.seen = Date.now(); };   // 有好几个人：看离得最近（最大）的
      vk.on("addAnchors", got); vk.on("updateAnchors", got); vk.on("removeAnchors", () => (this.anchor = null));
      const tick = () => { if (this.vk !== vk) return; this.frame(vk); vk.requestAnimationFrame(tick); }; vk.requestAnimationFrame(tick);
    });
  },
  setPos() { const c = this.vk && this.vk.config; if (c) { c.cameraPosition = this.pos; this.vk.config = c; } },
  flip() { this.pos = this.pos ? 0 : 1; this.setPos(); },
  frame(vk) {
    const f = vk.getVKFrame(this.w, this.h); if (!f) return;
    const gl = this.gl, t = f.getCameraTexture(gl, "yuv");
    if (t && t.yTexture && t.uvTexture) { gl.disable(gl.DEPTH_TEST); gl.useProgram(this.prog); gl.uniformMatrix3fv(this.um, false, f.getDisplayTransform()); gl.activeTexture(gl.TEXTURE0 + 5); gl.bindTexture(gl.TEXTURE_2D, t.yTexture); gl.activeTexture(gl.TEXTURE0 + 6); gl.bindTexture(gl.TEXTURE_2D, t.uvTexture); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); }
    if (this.sess) this.judge(Date.now());
  },
  judge(now) {
    const a = this.anchor && now - this.seen < 600 ? this.anchor : null, r = this.sess.push({ t: now, w: this.w, h: this.h, pts: a && C.fromVK(a, this.w, this.h) }), g = this.g;
    g.clearRect(0, 0, this.w, this.h);
    if (r.pts) for (const [x, y] of C.BONES) { const p = r.pts[x], q = r.pts[y]; if (p.v < 0.4 || q.v < 0.4) continue; const hot = r.bad.indexOf(x) >= 0 && r.bad.indexOf(y) >= 0; g.strokeStyle = hot ? "#ff4d4d" : "rgba(255,255,255,.9)"; g.lineWidth = (hot ? 2 : 1) * Math.max(4, this.h / 180); g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x, q.y); g.stroke(); }
    const d = {}, hold = this.sess.ex.kind === "hold", num = hold ? Math.floor(r.holdMs / 1000) : r.reps, bad = r.sev >= 2 || r.ok === false;
    if (num !== this.data.num) d.num = num;
    const sub = hold ? "秒" : "标准 " + r.good; if (sub !== this.data.sub) d.sub = sub;
    if (r.text) { this.cueAt = now; if (r.text !== this.data.cue || bad !== this.data.bad) { d.cue = r.text; d.bad = bad; } } else if (this.data.cue && now - this.cueAt > 1000) d.cue = "";
    if (Object.keys(d).length) this.setData(d);                 // 变了才更新界面：setData 很慢
    if (r.say) { const app = getApp(); if (app && app.sportSay) app.sportSay(r.say); else if (bad && wx.vibrateShort) wx.vibrateShort({ type: "medium" }); }
    if (r.state === "done") this.stop();
  },
  stop() {
    if (!this.sess) { this.start(); return; }
    const r = this.sess.finish(); this.sess = null;
    this.setData({ cue: "", result: { title: r.kind === "hold" ? `${r.name}，标准撑了 ${r.hold} 秒` : `${r.name} ${r.reps} 个，${r.good} 个标准`, faults: r.faults.slice(0, 4) } });
    this.triggerResult(r);
  },
  triggerResult(r) { const ch = this.getOpenerEventChannel && this.getOpenerEventChannel(); if (ch && ch.emit) ch.emit("result", r); },      // 上一页用 events: { result(r) {} } 接
  close() { const v = this.vk; this.vk = null; this.sess = null; if (v) { try { v.destroy ? v.destroy() : v.stop(); } catch (e) {} } },
});
