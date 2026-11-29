// 捞小智的形象卡片：照片 → Q版立绘 → 3D 小人（全部在这台电脑上做）；导入做好的 avatar.glb；换回机器人；一键删除
//   做好 / 换了以后发 lg-avatar 事件，show.js 把舞台上的形象换掉
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#avCard")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const msgOf = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '\w+': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return; el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), err ? 6000 : 2800); };
  let A = null, busy = false, V = null;
  const changed = () => window.dispatchEvent(new CustomEvent("lg-avatar"));
  function paint() {
    if (!A) return;
    $("#avNow").textContent = A.use === "3d" ? "老师的 3D 小人" : "机器人捞小智";
    $("#avRobot").hidden = A.use !== "3d";
    const on = (s, ok, can) => { const el = document.querySelector(`.av-st[data-s="${s}"]`); el.classList.toggle("done", !!ok); el.classList.toggle("off", !can); };
    on("engine", A.ready, true); on("photo", A.photo, A.ready); on("draw", A.figure, A.ready && A.photo); on("build", A.has3d && A.use === "3d", A.ready && A.figure);
    $("#avInstall").textContent = A.ready ? "✓ 装好了" : "装 3D 引擎"; $("#avInstall").disabled = A.ready || busy;
    $("#avPhoto").textContent = A.photo ? "换一张照片" : "选照片";
    for (const id of ["avPhoto", "avDraw", "avBuild", "avWipe", "avVoice"]) $("#" + id).disabled = busy;
    paintVoice();
    $("#avStop").hidden = !busy;
  }
  // 老师的声音（第 ⑤ 步）：有录音就显示截出来的那段说的话（能改）、能试听、能删
  function paintVoice() {
    const el = document.querySelector('.av-st[data-s="voice"]'); if (!el) return;
    const v = V || {};
    el.classList.toggle("done", !!v.ready);
    $("#avVoice").textContent = v.has ? "换一段录音" : "选录音";
    $("#avVoiceBox").hidden = !v.has;
    if (v.has) {
      $("#avVoiceInfo").textContent = `从「${v.from}」里截了 ${v.secs} 秒当参考。` + (v.needText ? "没听清这段说的什么：在下面填上录音里说的话，再点「保存文字」。" : "下面是听写出来的文字，有错字就改（要和录音一字不差，念出来才像）。");
      if (document.activeElement !== $("#avVoiceText")) $("#avVoiceText").value = v.text || "";
    }
    for (const id of ["avVoicePlay", "avVoiceSave", "avVoiceTry", "avVoiceDel"]) $("#" + id).disabled = busy;
    $("#avVoiceTry").disabled = busy || !v.ready;
  }
  const voiceChanged = () => window.dispatchEvent(new CustomEvent("lg-voice"));
  const refresh = async () => { try { A = await call("showAvatar"); V = await call("showTeacherVoice").catch(() => V); paint(); } catch (e) {} };
  const run = (fn, ok) => async () => {
    if (busy) return;
    busy = true; paint(); $("#avMsg").textContent = "";
    try { const r = await fn(); if (ok) ok(r); } catch (e) { toast(msgOf(e), true); $("#avMsg").textContent = "没成：" + msgOf(e); }
    finally { busy = false; await refresh(); }
  };
  $("#avMake").onclick = () => { $("#avSteps").hidden = !$("#avSteps").hidden; refresh(); };
  $("#avInstall").onclick = run(() => call("showAvatarInstall"), () => toast("3D 引擎装好了"));
  $("#avPhoto").onclick = run(async () => { if (!$("#avConsent").checked) throw new Error("要先勾选上面的授权"); return call("showAvatarPhoto", { ok: true }); });
  $("#avDraw").onclick = run(() => call("showAvatarStylize", { n: 3 }), (urls) => showCands(urls || []));
  $("#avBuild").onclick = run(() => call("showAvatarBuild", {}), (r) => { toast("3D 小人做好了，已经换上"); if (r && r.notes && r.notes.length) $("#avMsg").textContent = r.notes.join("；"); changed(); });
  $("#avImport").onclick = run(() => call("showAvatarImport"), (r) => { if (r) { toast("换上了导入的 3D 形象"); changed(); } });
  // Blender 里做好的人物一键导入：认部位、绑骨骼、换上（Blender 要开着、连着；先在 Blender 里选中人物）
  //   要算几十秒（Blender 那边会卡住一会儿）：按钮上显示在导、过了几秒；结果和出的错写在卡片上（不是一闪就没）
  if ($("#avBlender")) $("#avBlender").onclick = async () => {
    const b = $("#avBlender"), m = $("#avBlMsg");
    if (busy || b.disabled) return;
    const t0 = Date.now(), label = b.textContent;
    const tick = () => { const s = Math.round((Date.now() - t0) / 1000); m.className = "muted small av-blmsg"; m.textContent = `正在从 Blender 导入（${s} 秒）：认部位、绑骨骼……模型大的话要一两分钟，这时 Blender 会卡住，别关它。`; };
    b.disabled = true; b.textContent = "导入中…"; m.hidden = false; tick();
    const timer = setInterval(tick, 1000);
    try {
      const r = await call("showAvatarBlender", {});
      const parts = (r.parts || []).filter((p) => p.part), names = [...new Set(parts.map((p) => ({ head: "头", hair: "头发", eye: "眼睛", mouth: "嘴", torso: "身子", arm: "胳膊", hand: "手", leg: "腿", foot: "脚", neck: "脖子", brow: "眉毛", glasses: "眼镜" }[p.part] || p.part)))];
      const morph = (r.morphs || []).length ? "会眨眼、说话张嘴" : "";
      m.className = "small av-blmsg ok";
      m.textContent = ((r.fixed || []).length ? "✓ " + r.fixed.join("；") + "。\n" : "") + `✓ 换上了：用了 Blender 里 ${(r.objects || []).length} 个物体` + (names.length ? `，认出 ${names.join("、")}` : "") + (morph ? `，${morph}` : "") + "。右边那张检查图：每种颜色跟一根骨头动，红点是关节。" + ((r.warn || []).length ? "\n注意：" + r.warn.join("；") : "");
      toast("换上了 Blender 里的人物");
      changed();
    } catch (e) {
      m.className = "small av-blmsg err"; m.textContent = "没导成：" + msgOf(e);
      toast("没导成：" + msgOf(e), true);
    } finally { clearInterval(timer); b.disabled = false; b.textContent = label; refresh(); }
  };
  $("#avRobot").onclick = run(() => call("showAvatarUse", "robot"), () => changed());
  $("#avWipe").onclick = run(async () => { if (!confirm("照片、立绘、3D 模型全部删掉，授权也撤回？")) return null; const r = await call("showAvatarWipe"); $("#avCands").innerHTML = ""; changed(); toast("都删掉了"); return r; });
  $("#avVoice").onclick = run(async () => {
    if (!$("#avVoiceConsent").checked) throw new Error("要先勾选上面的授权（录音里是本人，或者已经得到本人同意）");
    const r = await call("showTeacherVoicePick", { ok: true }); if (!r) return null;
    V = r; voiceChanged();
    toast(r.ready ? "老师的声音准备好了：捞小智现在用老师的声音说话" : "截好了：填上录音里说的话就能用", !r.ready);
    if (r.ready) window.dispatchEvent(new CustomEvent("lg-say", { detail: "大家好，现在我用老师的声音和你们说话。" }));
    return r;
  });
  $("#avVoiceSave").onclick = run(async () => { const r = await call("showTeacherVoiceText", $("#avVoiceText").value); V = r; voiceChanged(); toast("保存好了：捞小智现在用老师的声音说话"); return r; });
  $("#avVoicePlay").onclick = run(async () => { const b64 = await call("showTeacherVoicePreview"); if (!b64) throw new Error("还没有录音"); const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); const u = URL.createObjectURL(new Blob([u8], { type: "audio/wav" })), a = new Audio(u); a.onended = () => URL.revokeObjectURL(u); await a.play(); });
  $("#avVoiceTry").onclick = () => window.dispatchEvent(new CustomEvent("lg-say", { detail: "同学们好，今天这节课我们一步一步来，有不懂的地方随时问我。" }));
  $("#avVoiceDel").onclick = run(async () => { if (!confirm("删掉老师的录音？捞小智会换回原来的声音。")) return null; const r = await call("showTeacherVoiceWipe"); V = r; voiceChanged(); toast("录音删掉了"); return r; });
  $("#avStop").onclick = () => call("showAvatarCancel").catch(() => {});
  function showCands(urls) {
    $("#avCands").innerHTML = urls.map((u, i) => `<img src="${esc(u)}" data-i="${i}" title="用这一张做 3D">`).join("");
    $("#avCands").querySelectorAll("img").forEach((im) => (im.onclick = async () => {
      try { await call("showAvatarChoose", +im.dataset.i); $("#avCands").querySelectorAll("img").forEach((x) => x.classList.toggle("on", x === im)); await refresh(); toast("选好了：点「做成 3D」"); } catch (e) { toast(msgOf(e), true); }
    }));
  }
  window.lg.on("show", (e) => { if (e && e.type === "avatar") { $("#avMsg").textContent = e.text + (e.p != null ? `（${Math.round(e.p * 100)}%）` : ""); } });
  refresh(); call("showAvatarCands").then((u) => { if (u && u.length) showCands(u); }).catch(() => {});
})();
