// 捞小智的形象卡片：照片 → Q版立绘 → 3D 小人（全部在这台电脑上做，可以一键做完）；导入做好的 avatar.glb；换回机器人；一键删除
//   声音：每个形象配一个（捞小智 / 赵老师这些捞捞里的声音，或者老师自己的录音），换形象声音跟着换
//   分享：库里的形象分享到捞捞；「大家分享的形象」里点一下就下载、换上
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
  let flushStyle = async () => {};   // 定制形象：点做之前先把刚改的存下
  const changed = () => window.dispatchEvent(new CustomEvent("lg-avatar"));
  function paint() {
    if (!A) return;
    $("#avNow").textContent = A.use === "3d" ? (A.currentName || "老师的 3D 小人") : "机器人捞小智";
    paintLib();
    $("#avRobot").hidden = A.use !== "3d";
    const on = (s, ok, can) => { const el = document.querySelector(`.av-st[data-s="${s}"]`); el.classList.toggle("done", !!ok); el.classList.toggle("off", !can); };
    on("engine", A.ready, true); on("photo", A.photo, A.ready); on("draw", A.figure, A.ready && A.photo); on("build", A.has3d && A.use === "3d", A.ready && A.figure);
    $("#avInstall").textContent = A.ready ? "✓ 装好了" : "装 3D 引擎"; $("#avInstall").disabled = A.ready || busy;
    $("#avPhoto").textContent = A.photo ? "换一张照片" : "选照片";
    for (const id of ["avPhoto", "avDraw", "avBuild", "avWipe", "avVoice", "avAuto"]) $("#" + id).disabled = busy;
    paintCloud();
    paintVoiceSel();
    paintVoice();
    $("#avStop").hidden = !busy;
  }
  // 形象库：每个一行（名字、用这个、改名、删除）；加入了捞捞的多一个「给谁用」（演说人，捞捞的不能换）
  const FROM = { blender: "从 Blender 导入", import: "导入的", build: "照片做的", shared: "大家分享的", doll: "Q版公仔", "photo-doll": "照片捏的 Q版公仔" };
  const vLabel = (k) => { const v = (A.voices || []).find((x) => x.key === k); return v ? v.label : ""; };
  // 「用谁的声音」：给现在用的形象（或者机器人）配；选了老师自己的录音、还没传录音：先把传录音的地方打开
  function curVoice() { const it = A.use === "3d" ? (A.lib || []).find((x) => x.id === A.current) : null; return (it && it.voice) || A.voice || "laolao-voice"; }
  let wantTeacher = false;
  function paintVoiceSel() {
    const sel = $("#avVoiceSel"); if (!sel) return;
    const vs = A.voices || [], cur = wantTeacher ? "teacher" : curVoice();
    sel.innerHTML = vs.map((v) => `<option value="${esc(v.key)}"${v.key === cur ? " selected" : ""}>${esc(v.label)}${v.key === "teacher" && !v.ready ? "（先传录音）" : ""}</option>`).join("");
    sel.disabled = busy;
    const v = vs.find((x) => x.key === cur);
    $("#avVoiceNow").textContent = !v ? "" : v.key === "teacher" ? (v.ready ? "照着老师的录音说（要声音组件）" : "") : v.ready || v.key === "laolao-voice" ? (v.lite ? "这台电脑就能念，不用装声音组件" : "") : "第一次用要先下载这个声音（几十 M），下好之前先用捞小智的";
    $("#avTeacherBox").hidden = !(cur === "teacher");
  }
  let naming = null, delArm = null;
  function personasFree() {
    const lk = A.locked || [];
    return (window.LaoPersonas ? window.LaoPersonas.LIST : []).filter((p) => !lk.includes(p.key) && !lk.includes(p.speaker));
  }
  function paintLib() {
    const box = $("#avLib"); if (!box) return;
    const L = A.lib || [];
    // 上次从 Blender 导入的、库里没有了（删了 / 搞丢了）：能找回来
    const back = A.lastBlender ? `<div class="av-li av-back"><span class="av-li-n"><b>上次从 Blender 导入的形象</b><span class="muted small">不在列表里了（${new Date(A.lastBlender.at).toLocaleString()} 导入的）</span></span><span class="grow"></span><button class="btn small primary" data-act="restore">找回来</button></div>` : "";
    if (!L.length && !back) { box.innerHTML = ""; box.hidden = true; return; }
    box.hidden = false;
    const ps = A.keyed ? personasFree() : [], bind = A.bind || {};
    const who = (id) => ps.filter((p) => bind[p.key] === id);
    const row = (id, name, sub, cur, extra) => `<div class="av-li${cur ? " cur" : ""}" data-id="${esc(id)}"><span class="av-li-n">${cur ? "✓ " : ""}<b>${esc(name)}</b><span class="muted small">${esc(sub)}</span></span><span class="grow"></span>${extra}</div>`;
    let h = row("robot", "机器人捞小智", "默认", A.use !== "3d", A.use !== "3d" ? "" : `<button class="btn small" data-act="use">用这个</button>`);
    for (const it of L) {
      const cur = A.use === "3d" && A.current === it.id, w = who(it.id);
      let extra = (cur ? "" : `<button class="btn small" data-act="use">用这个</button>`) + (A.keyed ? (it.shared ? `<button class="btn small" data-act="unshare" title="别人已经下载的还在他们电脑上，只是列表里不再出现">已分享 · 撤回</button>` : it.from === "shared" ? "" : `<button class="btn small" data-act="share" title="分享到捞捞：其他老师在「大家分享的形象」里一键下载">分享</button>`) : "") + (it.kind === "doll" ? `<button class="btn small" data-act="edit">捏一捏</button>` : "") + `<button class="btn small" data-act="ren">改名</button><button class="btn small" data-act="exp" title="存成普通的 .glb 文件（名字就是形象的名字），打开所在的文件夹：拿去 Blender 里「文件 → 导入 → glTF 2.0」接着改">导出</button><button class="btn small" data-act="del">${delArm === it.id ? "确定删除？" : "删除"}</button>`;
      if (ps.length) extra += `<select class="av-bind" data-act="bind" title="给演说人用：选了谁，换成那个人时就是这个形象（捞捞的不能换）"><option value="">给谁用…</option>${ps.map((p) => `<option value="${esc(p.key)}"${bind[p.key] === it.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select>`;
      h += row(it.id, it.name, (FROM[it.from] || "") + (it.voice ? " · " + vLabel(it.voice) : "") + (w.length ? " · " + w.map((p) => p.name).join("、") + "在用" : ""), cur, extra);
    }
    if (A.keyed && ps.length) h += `<div class="muted small av-li-tip">你加入了捞捞：形象能给演说人用（选「给谁用」），换成那个人时就是这个形象。捞捞的形象不能换。</div>`;
    box.innerHTML = back + h;
  }
  // 导入以后：问一下名字（默认名字先填好，直接点「好」也行）
  function askName(it, q) {
    if (!it) return;
    naming = it.id;
    $("#avNameQ").textContent = q || "给这个形象起个名字（以后在列表里点它就能换）：";
    $("#avNameIn").value = it.name || ""; $("#avName").hidden = false;
    setTimeout(() => { $("#avNameIn").focus(); $("#avNameIn").select(); }, 50);
  }
  const nameDone = async (keep) => {
    const id = naming; naming = null; $("#avName").hidden = true;
    if (keep || !id) return;
    try { A = await call("showAvatarRename", id, $("#avNameIn").value); paint(); changed(); toast("名字改好了"); } catch (e) { toast(msgOf(e), true); askName({ id, name: $("#avNameIn").value }); }
  };
  if ($("#avNameOk")) {
    $("#avNameOk").onclick = () => nameDone(false); $("#avNameNo").onclick = () => nameDone(true);
    $("#avNameIn").onkeydown = (e) => { if (e.key === "Enter") nameDone(false); if (e.key === "Escape") nameDone(true); };
  }
  if ($("#avLib")) {
    $("#avLib").onclick = async (e) => {
      const b = e.target.closest("button[data-act]"); if (!b || busy) return;
      const id = b.closest(".av-li").dataset.id, act = b.dataset.act;
      try {
        if (act === "use") { A = await call("showAvatarUse", id === "robot" ? "robot" : id); toast(id === "robot" ? "换回机器人了" : "换成「" + A.currentName + "」了"); changed(); }
        else if (act === "restore") { A = await call("showAvatarRestoreBlender"); toast("找回来了，已经换上"); changed(); paint(); askName(A.added, "找回来了，起个名字："); return; }
        else if (act === "share") { sharing = id; const it = (A.lib || []).find((x) => x.id === id); $("#avShareQ").textContent = `把「${it ? it.name : ""}」分享到捞捞（配的声音一起，老师自己的录音不会带上）`; $("#avShareConsent").checked = false; $("#avShareBox").hidden = false; return; }
        else if (act === "unshare") { A = await call("showAvatarUnshare", id); toast("撤回了：列表里不再出现"); }
        else if (act === "exp") { const r = await call("showAvatarExport", id); toast("导出了：" + r.file + "（在 Blender 里「文件 → 导入 → glTF 2.0」就能打开）"); return; }
        else if (act === "edit") { dollEdit((A.lib || []).find((x) => x.id === id)); return; }
        else if (act === "ren") { const it = (A.lib || []).find((x) => x.id === id); askName(it, "改个名字："); return; }
        else if (act === "del") {
          if (delArm !== id) { delArm = id; paintLib(); setTimeout(() => { if (delArm === id) { delArm = null; paintLib(); } }, 4000); return; }
          delArm = null; A = await call("showAvatarRemove", id); toast("删掉了"); changed();
        }
        paint();
      } catch (x) { toast(msgOf(x), true); }
    };
    $("#avLib").onchange = async (e) => {
      const sel = e.target.closest("select[data-act=bind]"); if (!sel) return;
      const id = sel.closest(".av-li").dataset.id, p = sel.value;
      try {
        // 这个形象原来给谁用的先取消，再给新选的人
        for (const [k, v] of Object.entries(A.bind || {})) if (v === id && k !== p) A = await call("showAvatarBind", k, null);
        if (p) A = await call("showAvatarBind", p, id);
        const pn = personasFree().find((x) => x.key === p);
        toast(p ? `「${(A.lib.find((x) => x.id === id) || {}).name}」给${pn ? pn.name : p}用了：换成${pn ? pn.name : p}时就是这个形象` : "不给演说人用了");
        paint(); changed();
      } catch (x) { toast(msgOf(x), true); refresh(); }
    };
  }
  // 老师自己的录音：有录音就显示截出来的那段说的话（能改）、能试听、能删
  function paintVoice() {
    const v = V || {};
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
  // 云端做（默认）：任何电脑都能用；用不了（没加入捞捞 / 服务器没开通）就说为什么，并把「在这台电脑上做」打开
  let CI = null;
  function paintCloud() {
    if (!$("#avCloudBox")) return;
    const on = !!(CI && CI.on), c = A && A.consent;
    $("#avCloudAuto").disabled = busy || !on;
    // 已经有照片 / 立绘（比如在这台电脑上画好的）：可以单独云端再画一张、或者直接拿这张立绘去云端做 3D
    $("#avCloudRedraw").hidden = !(on && A.photo); $("#avCloudRedraw").disabled = busy;
    $("#avCloudMake").hidden = !(on && A.figure); $("#avCloudMake").disabled = busy;
    $("#avCloudWhy").textContent = !CI ? "" : on ? `今天还能画 ${CI.left.draw} 次立绘、做 ${CI.left.make} 次 3D${CI.by ? "（" + CI.by.make + "）" : "（捞捞的服务器还没更新：做 3D 用不了 Tripo）"}` + (CI.can && CI.can.draw === false ? "（画立绘的额度用完了：一键做会直接用照片做 3D，不是 Q版）" : "") + (CI.can && CI.can.make === false ? "（做 3D 现在没有额度：管理员在阿里百炼开通 Tripo，或者给腾讯混元生3D 买资源包）" : "") : CI.why || "云端做现在用不了";
    $("#avCalBox").hidden = !(CI && CI.needLogin); $("#avCalGo").disabled = busy;
    const who = CI && CI.who;
    $("#avCalWho").hidden = !who;
    if (who) $("#avCalWho").innerHTML = `已登录捞捞课程表：<b>${esc(who.name)}</b>（${({ admin: "管理员", tester: "测试员" })[who.calRole || who.role] || "老师"}）· <a href="#" id="avCalOut">退出</a>`;
    // 一步一步：选照片 → 挑立绘 → 做 3D → 配声音 → 放进 PPT（做到哪一步亮到哪一步，做好了给「放进 PPT」的按钮）
    const cur = A && A.use === "3d" ? (A.lib || []).find((x) => x.id === A.current) : null, made = !!(cur && cur.from === "build");
    const done = [!!(A && A.photo), !!(A && A.figure), made, !!(made && cur.voice)], at = done.indexOf(false);
    const names = ["选照片", "挑立绘", "做 3D", "配声音", "放进 PPT"];
    $("#avFlow").innerHTML = names.map((n, i) => `<span class="${i < 4 && done[i] ? "ok" : i === (at < 0 ? 4 : at) ? "now" : ""}">${i < 4 && done[i] ? "✓" : i + 1} ${n}</span>`).join('<i>›</i>') +
      (made ? `<button class="btn small primary" id="avToPpt">放进 PPT：做讲课视频</button>` : "");
    if ($("#avToPpt")) $("#avToPpt").onclick = () => window.dispatchEvent(new CustomEvent("lg-go", { detail: "lecvid" }));
    if (CI && !on && !$("#avLocal").dataset.auto) { $("#avLocal").open = true; $("#avLocal").dataset.auto = "1"; }
  }
  const cloudVoice = () => { const sel = $("#avVoiceSel"), tv = ((A.voices || []).find((x) => x.key === "teacher") || {}).ready; return sel && sel.value && !(sel.value === "teacher" && !tv) ? sel.value : null; };
  const refresh = async () => { try { A = await call("showAvatar"); V = await call("showTeacherVoice").catch(() => V); CI = await call("showAvatarCloud").catch(() => CI); paint(); } catch (e) {} };
  const run = (fn, ok) => async () => {
    if (busy) return;
    busy = true; paint(); $("#avMsg").textContent = "";
    try { const r = await fn(); if (ok) ok(r); } catch (e) { toast(msgOf(e), true); $("#avMsg").textContent = "没成：" + msgOf(e); }
    finally { busy = false; await refresh(); }
  };
  // 课程表账号登录（要放在 run 定义之后：之前放在前面，整张卡片的按钮都没绑上）
  if ($("#avCalGo")) {
    $("#avCalGo").onclick = run(async () => {
      const r = await call("showCalLogin", $("#avCalAcct").value, $("#avCalPw").value);
      $("#avCalPw").value = "";
      toast(`登录好了：${r.cal.name}（${r.cal.roleName || "老师"}）`);
      window.dispatchEvent(new CustomEvent("lg-account-changed"));
      return r;
    });
    $("#avCalPw").onkeydown = (e) => { if (e.key === "Enter") $("#avCalGo").click(); };
    $("#avCalWho").onclick = (e) => { if (e.target.id !== "avCalOut") return; e.preventDefault(); run(() => call("showCalLogout"), () => { toast("退出了"); window.dispatchEvent(new CustomEvent("lg-account-changed")); })(); };
  }
  // 分享：先勾授权
  let sharing = null;
  if ($("#avShareOk")) {
    $("#avShareNo").onclick = () => { sharing = null; $("#avShareBox").hidden = true; };
    $("#avShareOk").onclick = run(async () => {
      if (!$("#avShareConsent").checked) throw new Error("要先勾选授权");
      const r = await call("showAvatarShare", sharing, { consent: true }); sharing = null; $("#avShareBox").hidden = true;
      toast("分享好了：捞捞里的老师在「大家分享的形象」里就能下载" + (r.voiceNote ? "（" + r.voiceNote + "）" : "")); return r;
    });
  }
  // 大家分享的形象：点开列表，一键下载换上
  async function paintShared() {
    const box = $("#avShared");
    box.hidden = false; box.innerHTML = '<span class="muted small">加载中…</span>';
    try {
      const L = await call("showAvatarShared");
      box.innerHTML = L.length ? L.map((x) => `<div class="av-li" data-sid="${esc(x.id)}"><span class="av-li-n"><b>${esc(x.name)}</b><span class="muted small">${esc(x.by || "")}${x.by ? " · " : ""}${esc(x.voiceLabel)} · ${Math.max(1, Math.round(x.size / 1e6))}M${x.mine ? " · 我分享的" : ""}</span></span><span class="grow"></span>${x.mine ? "" : `<button class="btn small${x.have ? "" : " primary"}" data-act="fetch">${x.have ? "换上" : "下载并换上"}</button>`}</div>`).join("")
        : '<span class="muted small">还没有人分享形象。做好的形象在上面的列表里点「分享」，大家就能下载</span>';
    } catch (e) { box.innerHTML = `<span class="muted small">${esc(msgOf(e))}</span>`; }
  }
  if ($("#avSharedBtn")) {
    $("#avSharedBtn").onclick = () => { if (!$("#avShared").hidden) { $("#avShared").hidden = true; return; } paintShared(); };
    $("#avShared").onclick = async (e) => {
      const b = e.target.closest("button[data-act=fetch]"); if (!b || busy) return;
      const sid = b.closest(".av-li").dataset.sid;
      await run(() => call("showAvatarFetch", sid), (r) => { toast("换上了「" + r.added.name + "」" + (r.added.voice ? "，声音是" + vLabel(r.added.voice) : "")); changed(); voiceChanged(); })();
      paintShared();
    };
  }
  if ($("#avVoiceSel")) $("#avVoiceSel").onchange = async () => {
    const v = $("#avVoiceSel").value, vv = (A.voices || []).find((x) => x.key === v);
    if (v === "teacher" && !(vv && vv.ready)) { wantTeacher = true; paintVoiceSel(); toast("先传一段老师的录音，传好了就用它"); return; }
    wantTeacher = false;
    await run(() => call("showAvatarVoice", A.use === "3d" ? A.current : "robot", v), () => { voiceChanged(); toast("换成" + (vv ? vv.label : "") + "了"); window.dispatchEvent(new CustomEvent("lg-say", { detail: "大家好，我现在用这个声音和你们说话。" })); })();
  };
  $("#avMake").onclick = () => { $("#avSteps").hidden = !$("#avSteps").hidden; refresh(); };
  $("#avInstall").onclick = run(() => call("showAvatarInstall"), () => toast("3D 引擎装好了"));
  $("#avPhoto").onclick = run(async () => { if (!$("#avConsent").checked) throw new Error("要先勾选上面的授权"); return call("showAvatarPhoto", { ok: true }); });
  $("#avDraw").onclick = run(() => call("showAvatarStylize", { n: 3 }), (urls) => showCands(urls || []));
  // 一键做：授权 → 选照片 → 装引擎（第一次）→ 立绘 → 3D → 换上，用上面选的声音
  if ($("#avCloudAuto")) {
    const done3d = (r) => { if (!r) return;
      if (r.needPick) { if (r.cands && r.cands.length) showCands(r.cands); toast("立绘画好了：点一张选它，再点「用这张立绘做 3D」"); $("#avMsg").textContent = "不满意：改改上面的定制，点「再画立绘」"; return; } toast("3D 小人做好了，已经换上"); if (r.cands && r.cands.length) showCands(r.cands); if (r.notes && r.notes.length) $("#avMsg").textContent = r.notes.join("；"); changed(); voiceChanged(); askName(r.added); };
    $("#avCloudAuto").onclick = run(async () => {
      if (!$("#avCloudConsent").checked) throw new Error("要先勾选上面的授权（照片会上传到云端处理）");
      await flushStyle();
      const v = cloudVoice();
      return call("showAvatarAuto", { cloud: true, consent: { ok: true, cloud: true, ali: true, tripo: true }, newPhoto: true, ...(v ? { voice: v } : {}) });
    }, done3d);
    const needConsent = () => { if (!$("#avCloudConsent").checked && !(A.consent && A.consent.cloud && A.consent.ali && A.consent.tripo)) throw new Error("要先勾选上面的授权（图片会上传到云端处理；处理的公司有变化：做 3D 多了 Tripo，要重新勾一次）"); return { consent: { ok: true, cloud: true, ...($("#avCloudConsent").checked ? { ali: true, tripo: true } : {}) } }; };
    $("#avCloudRedraw").onclick = run(async () => { const c = needConsent(); await flushStyle(); return call("showAvatarCloudDraw", c); }, (u) => { if (u && u.length) { showCands(u); toast("又画了一张：点一张选它，再点「用这张立绘做 3D」"); } });
    $("#avCloudMake").onclick = run(async () => { const c = needConsent(); await flushStyle(); const v = cloudVoice(); return call("showAvatarCloudBuild", { ...c, ...(v ? { voice: v } : {}) }); }, done3d);
  }
  if ($("#avAuto")) $("#avAuto").onclick = run(async () => {
    if (!$("#avConsent").checked) throw new Error("要先勾选上面的授权");
    const sel = $("#avVoiceSel"), v = sel && sel.value && !(sel.value === "teacher" && !((A.voices || []).find((x) => x.key === "teacher") || {}).ready) ? sel.value : null;
    return call("showAvatarAuto", { consent: { ok: true }, newPhoto: true, ...(v ? { voice: v } : {}) });
  }, (r) => { if (!r) return; toast("3D 小人做好了，已经换上"); if (r.cands) showCands(r.cands); if (r.notes && r.notes.length) $("#avMsg").textContent = r.notes.join("；"); changed(); voiceChanged(); askName(r.added); });
  $("#avBuild").onclick = run(() => call("showAvatarBuild", {}), (r) => { toast("3D 小人做好了，已经换上"); if (r && r.notes && r.notes.length) $("#avMsg").textContent = r.notes.join("；"); changed(); if (r) askName(r.added); });
  $("#avImport").onclick = run(() => call("showAvatarImport"), (r) => { if (r) { toast("换上了导入的 3D 形象"); changed(); askName(r.added); } });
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
      m.textContent = ((r.fixed || []).length ? "✓ " + r.fixed.join("；") + "。\n" : "") + `✓ 换上了：用了 Blender 里 ${(r.objects || []).length} 个物体` + (names.length ? `，认出 ${names.join("、")}` : "") + (morph ? `，${morph}` : "") + "。" + (r.how && (r.how.arm_L || r.how.arm_R) ? `胳膊是按「${[...new Set([r.how.arm_L, r.how.arm_R].filter(Boolean))].join(" / ")}」找的。` : "") + "右边那张检查图：每种颜色跟一根骨头动，红点是关节。" + ((r.warn || []).length ? "\n注意：" + r.warn.join("；") : "");
      toast("换上了 Blender 里的人物");
      changed();
      A = await call("showAvatar").catch(() => A); paint();
      askName(r.added);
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
    V = r;
    if (r.ready) { wantTeacher = false; try { A = await call("showAvatarVoice", A.use === "3d" ? A.current : "robot", "teacher"); } catch (e) {} }
    voiceChanged();
    toast(r.ready ? "老师的声音准备好了：捞小智现在用老师的声音说话" : "截好了：填上录音里说的话就能用", !r.ready);
    if (r.ready) window.dispatchEvent(new CustomEvent("lg-say", { detail: "大家好，现在我用老师的声音和你们说话。" }));
    return r;
  });
  $("#avVoiceSave").onclick = run(async () => { const r = await call("showTeacherVoiceText", $("#avVoiceText").value); V = r; if (r.ready) { wantTeacher = false; try { A = await call("showAvatarVoice", A.use === "3d" ? A.current : "robot", "teacher"); } catch (e) {} } voiceChanged(); toast("保存好了：捞小智现在用老师的声音说话"); return r; });
  $("#avVoicePlay").onclick = run(async () => { const b64 = await call("showTeacherVoicePreview"); if (!b64) throw new Error("还没有录音"); const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); const u = URL.createObjectURL(new Blob([u8], { type: "audio/wav" })), a = new Audio(u); a.onended = () => URL.revokeObjectURL(u); await a.play(); });
  $("#avVoiceTry").onclick = () => window.dispatchEvent(new CustomEvent("lg-say", { detail: "同学们好，今天这节课我们一步一步来，有不懂的地方随时问我。" }));
  $("#avVoiceDel").onclick = run(async () => { if (!confirm("删掉老师的录音？捞小智会换回原来的声音。")) return null; const r = await call("showTeacherVoiceWipe"); V = r; voiceChanged(); toast("录音删掉了"); return r; });
  $("#avStop").onclick = () => call("showAvatarCancel").catch(() => {});
  function showCands(urls) {
    for (const box of [$("#avCands"), $("#avCloudCands")].filter(Boolean)) {
    box.innerHTML = urls.map((u, i) => `<img src="${esc(u)}" data-i="${i}" title="用这一张做 3D">`).join("");
    box.querySelectorAll("img").forEach((im) => (im.onclick = async () => {
      try { await call("showAvatarChoose", +im.dataset.i); box.querySelectorAll("img").forEach((x) => x.classList.toggle("on", x === im)); await refresh(); toast("选好了：点「用这张立绘做 3D」（在这台电脑上做的点「做成 3D」）"); } catch (e) { toast(msgOf(e), true); }
    }));
    }
  }
  window.lg.on("show", (e) => { if (e && e.type === "avatar") { $("#avMsg").textContent = e.text + (e.p != null ? `（${Math.round(e.p * 100)}%）` : ""); } });
  // ---- Q版公仔：照片捏 / 从头捏，右边实时看 3D，改完保存换上
  const DF = { name: "#adName", hairStyle: "#adHairStyle", bangs: "#adBangs", hair: "#adHair", skin: "#adSkin", eyeStyle: "#adEyeStyle", outfit: "#adOutfit", top: "#adTop", bottom: "#adBottom", pants: "#adPants", shoes: "#adShoes", body: "#adBody", glassesColor: "#adGlassesColor" };
  let dollId = null, dollSt = null, dollT = 0;
  const dollRead = () => { const o = {}; for (const k in DF) o[k] = $(DF[k]).value; o.glasses = $("#adGlasses").checked; o.earrings = $("#adEarrings").checked; o.faceStyle = "doll"; return o; };
  function dollPaintSw() { document.querySelectorAll("#avDollEd .av-sw").forEach((sw) => { const v = $("#" + sw.dataset.for).value.toLowerCase(); sw.querySelectorAll("i").forEach((i) => i.classList.toggle("on", i.dataset.c === v)); }); }
  function dollRender() {
    const host = $("#avDollStage"); if (!host || !window.LaoAvatar || !window.THREE) return;
    const sp = window.LaoAvatar.sanitize(dollRead());
    if (dollSt) { try { dollSt.setSpec(sp); dollPaintSw(); return; } catch (e) { try { dollSt.dispose(); } catch (x) {} dollSt = null; } }
    host.innerHTML = "";
    try { dollSt = window.LaoAvatar.create(host, sp, { transparent: true }); setTimeout(() => { try { dollSt.mood("wave", 2); } catch (e) {} }, 300); } catch (e) { host.innerHTML = '<div class="muted small">这台电脑画不了 3D</div>'; }
    dollPaintSw();
  }
  function dollEdit(it) {
    if (!it || !$("#avDollEd")) return;
    dollId = it.id; const sp = { hairStyle: "bob", bangs: "full", hair: "#2a1b14", skin: "#f3cfb3", eyeStyle: "open", outfit: "modern", top: "#f3f5fb", bottom: "pants", pants: "#3b4a6b", shoes: "#2f3650", body: "chibi", glassesColor: "#3b3b46", ...(it.spec || {}) };
    $("#avSteps").hidden = false; $("#avDollEd").hidden = false;
    for (const k in DF) { const el = $(DF[k]); if (k === "name") el.value = it.name || ""; else if (sp[k] != null) el.value = String(sp[k]); }
    $("#adGlasses").checked = !!sp.glasses; $("#adEarrings").checked = !!sp.earrings; $("#avDollMsg").textContent = "";
    dollRender();
    setTimeout(() => { try { $("#avDollBox").scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch (e) {} }, 50);
  }
  if ($("#avDollBox")) {
    // 色块：点一下就用这个颜色
    document.querySelectorAll("#avDollEd .av-sw").forEach((sw) => { sw.innerHTML = sw.dataset.c.split(",").map((c) => `<i data-c="${c}" style="background:${c}" title="${c}"></i>`).join(""); sw.onclick = (e) => { const i = e.target.closest("i"); if (!i) return; $("#" + sw.dataset.for).value = i.dataset.c; dollRender(); }; });
    const kick = () => { clearTimeout(dollT); dollT = setTimeout(dollRender, 120); };
    $("#avDollEd").addEventListener("change", (e) => { if (e.target.id !== "adName") kick(); });
    $("#avDollEd").addEventListener("input", (e) => { if (e.target.type === "color") kick(); });
    $("#avDollEd").querySelectorAll("[data-mv]").forEach((b) => (b.onclick = () => { if (!dollSt) return; const m = b.dataset.mv; try { if (m === "talk") { let k = 0; const t = setInterval(() => { try { dollSt.talk(0.3 + 0.7 * Math.abs(Math.sin(k++ / 2))); } catch (e) {} if (k > 30) { clearInterval(t); try { dollSt.talk(0); } catch (e) {} } }, 80); } else dollSt.mood(m, 2); } catch (e) {} }));
    $("#avDollClose").onclick = () => { $("#avDollEd").hidden = true; if (dollSt) { try { dollSt.dispose(); } catch (e) {} dollSt = null; } $("#avDollStage").innerHTML = ""; };
    $("#avDollSave").onclick = run(async () => { if (!dollId) throw new Error("先点「用照片捏一个」或「从头捏一个」"); const sp = dollRead(); return call("showAvatarDollSave", dollId, sp, sp.name); }, (r) => { if (!r) return; A = r; paint(); changed(); voiceChanged(); $("#avDollMsg").textContent = "保存好了，已经换上"; toast("公仔保存好了，已经换上"); });
    $("#avDollBlank").onclick = run(async () => { const v = cloudVoice(); return call("showAvatarDollNew", { name: "我的 Q版公仔", ...(v ? { voice: v } : {}) }); }, (r) => { if (!r) return; A = r; paint(); changed(); dollEdit(r.added); toast("捏一个新公仔：右边改发型、颜色、衣服，满意了点「保存，换上它」"); });
    $("#avDollPhoto").onclick = run(async () => {
      if (!$("#avDollConsent").checked) throw new Error("要先勾选上面的授权（照片会发给 AI 看一眼）");
      const v = cloudVoice();
      return call("showAvatarDollFromPhoto", { consent: { ok: true, look: true }, newPhoto: true, ...(v ? { voice: v } : {}) });
    }, (r) => { if (!r) return; A = r; paint(); changed(); voiceChanged(); dollEdit(r.added); toast("照片捏好了，已经换上：不像的地方右边接着改"); });
  }
  // 定制形象：改了就存（存在这台电脑上，下次接着用）
  if ($("#avStyleBox")) {
    const F = { style: "#avStStyle", face: "#avStFace", glasses: "#avStGlasses", clothes: "#avStClothes", hair: "#avStHair", extra: "#avStExtra", n: "#avStN" };
    const fill = (st) => { if (!st) return; for (const k in F) $(F[k]).value = st[k] == null ? "" : String(st[k]); $("#avStPick").checked = st.pick !== false; $("#avStPbr").checked = st.pbr !== false; };
    const read = () => { const o = {}; for (const k in F) o[k] = $(F[k]).value; o.n = +o.n; o.pick = $("#avStPick").checked; o.pbr = $("#avStPbr").checked; return o; };
    let tSave = 0;
    flushStyle = async () => { clearTimeout(tSave); try { await call("showAvatarStyle", read()); } catch (e) {} };
    const saveSt = () => { clearTimeout(tSave); tSave = setTimeout(() => call("showAvatarStyle", read()).catch(() => {}), 300); };
    $("#avStyleBox").addEventListener("change", saveSt); $("#avStyleBox").addEventListener("input", saveSt);
    call("showAvatarStyle").then(fill).catch(() => {});
  }
  // 上次交给云端、捞小智关掉前没取回来的：打开以后自动接着取（服务器那边已经接着做了），不用重做、不再扣次数
  let resumed = false;
  async function resumeCloud() {
    if (resumed || busy || !CI || !CI.on || !(CI.pending > 0)) return;
    resumed = true;
    toast("上次云端做的形象还没取回来：接着取");
    await run(() => call("showAvatarCloudResume"), (r) => {
      if (!r) return;
      if (r.cands && r.cands.length) showCands(r.cands);
      if (r.added) { toast("上次云端做的 3D 小人取回来了，已经换上"); changed(); voiceChanged(); askName(r.added); }
      else toast("上次画的立绘取回来了：点一张选它，再点「用这张立绘做 3D」");
    })();
  }
  window.addEventListener("lg-account", () => { resumed = false; refresh().then(resumeCloud); });   // 左下角「账号」里登录 / 退出了
  refresh().then(resumeCloud); call("showAvatarCands").then((u) => { if (u && u.length) showCands(u); }).catch(() => {});
})();
