// 捞小智 · 定时任务页：建、改、暂停、现在跑一次、删；看上一次做得怎么样（点开那段对话）
//   到点提醒：弹一条横幅（要念的话念出来，show.js 的 LaoSay）；后台做完：横幅 + 左边对话列表里多一段「⏰ …」
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  if (!$("#p-tasks")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const msg = (e) => String((e && e.message) || e).replace(/^Error invoking remote method 'call': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return; el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(el._t); el._t = setTimeout(() => (el.hidden = true), err ? 6000 : 2800); };
  const when = (t) => { const d = new Date(t), p = (n) => String(n).padStart(2, "0"); return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
  const WD = ["一", "二", "三", "四", "五", "六", "日"];
  let kind = "prompt", editing = null, blend = null, running = null;

  // ---------- 表单 ----------
  $("#tkDays").innerHTML = WD.map((d, i) => `<label><input type="checkbox" value="${i + 1}"${i < 5 ? " checked" : ""}>${d}</label>`).join("");
  const today = () => { const d = new Date(Date.now() + 864e5), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  $("#tkDate").value = today();
  const PH = { prompt: "就像在对话框里说的那样，比如：整理今天的课表和要交的作业，做成一份清单", remind: "提醒什么，比如：第三节课去 A302 上课，带上 U 盘", blender: "在 Blender 里做什么，比如：把场景渲染成 1080p 的动画视频" };
  function setKind(k) {
    kind = k;
    document.querySelectorAll("#tkKind button").forEach((b) => b.classList.toggle("on", b.dataset.k === k));
    $("#tkText").placeholder = PH[k];
    $("#tkBlendRow").hidden = k !== "blender";
    if (!editing) $("#tkSpeak").checked = k === "remind";
  }
  $("#tkKind").onclick = (e) => { const b = e.target.closest("button[data-k]"); if (b) setKind(b.dataset.k); };
  function paintWhen() {
    const r = $("#tkRepeat").value;
    $("#tkDate").hidden = r !== "once"; $("#tkDays").hidden = r !== "weekly"; $("#tkDayL").hidden = r !== "monthly";
    $("#tkTime").hidden = r === "interval"; $("#tkEveryL").hidden = r !== "interval";
  }
  $("#tkRepeat").onchange = paintWhen;
  $("#tkBlend").onclick = async () => { try { const f = await call("showTaskPickBlend"); if (f) { blend = f; $("#tkBlendName").textContent = f.split(/[\\/]/).pop(); } } catch (e) { toast(msg(e), true); } };
  function formWhen() {
    const r = $("#tkRepeat").value, w = { repeat: r };
    if (r === "interval") w.every = +$("#tkEvery").value;
    else w.time = $("#tkTime").value;
    if (r === "once") w.date = $("#tkDate").value;
    if (r === "weekly") w.days = [...document.querySelectorAll("#tkDays input:checked")].map((x) => +x.value);
    if (r === "monthly") w.day = +$("#tkDay").value;
    return w;
  }
  function resetForm() {
    editing = null; blend = null; $("#tkText").value = ""; $("#tkName").value = ""; $("#tkBlendName").textContent = "";
    $("#tkFormTitle").textContent = "新建定时任务"; $("#tkSave").textContent = "建好"; $("#tkCancel").hidden = true; setKind("prompt");
  }
  $("#tkCancel").onclick = resetForm;
  $("#tkSave").onclick = async () => {
    const a = { kind, text: $("#tkText").value, name: $("#tkName").value, when: formWhen(), speak: $("#tkSpeak").checked, ...(kind === "blender" ? { blend } : {}) };
    try {
      const t = editing ? await call("showTaskUpdate", editing, a) : await call("showTaskAdd", a);
      toast(`${editing ? "改好了" : "建好了"}：「${t.name}」${t.whenText}，下一次 ${t.nextText || "—"}`);
      resetForm(); load();
    } catch (e) { toast(msg(e), true); }
  };
  function edit(t) {
    editing = t.id; setKind(t.kind); blend = t.blend || null;
    $("#tkText").value = t.text; $("#tkName").value = t.name; $("#tkSpeak").checked = !!t.speak; $("#tkBlendName").textContent = blend ? blend.split(/[\\/]/).pop() : "";
    const w = t.when; $("#tkRepeat").value = w.repeat;
    if (w.time) $("#tkTime").value = w.time; if (w.date) $("#tkDate").value = w.date; if (w.every) $("#tkEvery").value = w.every; if (w.day) $("#tkDay").value = w.day;
    document.querySelectorAll("#tkDays input").forEach((x) => (x.checked = (w.days || []).includes(+x.value)));
    paintWhen();
    $("#tkFormTitle").textContent = "改「" + t.name + "」"; $("#tkSave").textContent = "保存"; $("#tkCancel").hidden = false;
    $("#tkText").focus();
  }

  // ---------- 列表 ----------
  let rows = [];
  function paint() {
    const box = $("#tkList");
    if (!rows.length) { box.innerHTML = `<div class="glass sh-card tk-empty muted">还没有定时任务。左边建一个，或者在对话里说「每天早上 7 点提醒我……」。</div>`; return; }
    box.innerHTML = rows.map((t) => {
      const last = (t.runs || [])[0];
      const run = running && running.id === t.id;
      return `<div class="glass sh-card tk-item${t.on ? "" : " off"}" data-id="${esc(t.id)}">
        <div class="sh-card-h"><span class="tk-k k-${esc(t.kind)}">${esc(t.kindText)}</span><b>${esc(t.name)}</b><span class="grow"></span>
          <label class="sw" title="${t.on ? "暂停" : "恢复"}"><input type="checkbox" data-a="on"${t.on ? " checked" : ""}><i></i></label></div>
        <div class="tk-meta"><span>${esc(t.whenText)}</span><span class="muted">${run ? "正在做…" : t.on && t.nextText ? "下一次 " + esc(t.nextText) : t.on ? "" : "暂停了"}</span></div>
        <div class="tk-text muted small">${esc(t.text)}</div>
        ${last ? `<div class="tk-last ${last.ok ? "ok" : "bad"}">${last.ok ? "✓" : "✕"} 上一次 ${when(last.at)}${last.manual ? "（手动）" : ""}：${esc((last.ok ? last.summary : last.error) || "").slice(0, 120)}${last.chat ? ` <a data-a="chat" data-chat="${esc(last.chat)}">看那段对话</a>` : ""}</div>` : ""}
        <div class="btns"><button class="btn small" data-a="run"${run ? " disabled" : ""}>现在做一次</button><button class="btn small ghost" data-a="edit">改</button><button class="btn small ghost" data-a="del">删</button></div>
      </div>`;
    }).join("");
  }
  async function load() { try { const r = await call("showTasks"); rows = r.tasks || []; running = r.running || null; paint(); } catch (e) {} }
  $("#tkList").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-a]"); if (!b) return;
    const id = b.closest(".tk-item").dataset.id, t = rows.find((x) => x.id === id); if (!t) return;
    try {
      if (b.dataset.a === "run") { b.disabled = true; toast(t.kind === "remind" ? "提醒一下试试" : "开始做「" + t.name + "」：做完会弹通知"); call("showTaskRun", id).then(load).catch((x) => toast(msg(x), true)); setTimeout(load, 300); }
      else if (b.dataset.a === "edit") edit(t);
      else if (b.dataset.a === "del") { if (confirm(`删掉「${t.name}」？`)) { await call("showTaskRemove", id); load(); } }
      else if (b.dataset.a === "chat") { window.dispatchEvent(new CustomEvent("lg-open-chat", { detail: b.dataset.chat })); }
    } catch (x) { toast(msg(x), true); }
  });
  $("#tkList").addEventListener("change", async (e) => {
    const x = e.target.closest('input[data-a="on"]'); if (!x) return;
    try { await call("showTaskUpdate", x.closest(".tk-item").dataset.id, { on: x.checked }); load(); } catch (er) { toast(msg(er), true); load(); }
  });
  window.addEventListener("lg-page", (e) => { if (e.detail === "tasks") load(); });

  // ---------- 到点了：提醒横幅（念出来）、后台做完的横幅 ----------
  function banner(html, cls, ms) {
    const d = document.createElement("div"); d.className = "tk-banner " + (cls || ""); d.innerHTML = html + '<button class="x" aria-label="关掉">×</button>';
    document.body.appendChild(d);
    d.querySelector(".x").onclick = () => d.remove();
    if (ms) setTimeout(() => d.remove(), ms);
    return d;
  }
  window.lg.on("show", (e) => {
    if (!e || e.type !== "task") return;
    if (e.stage === "remind") {
      banner(`<b>⏰ ${esc(e.task.name)}</b><span>${esc(e.task.text)}</span>`, "remind");
      if (e.task.speak && window.LaoSay) window.LaoSay(e.task.text);
    } else if (e.stage === "start") { running = { id: e.id }; const dot = $("#navTaskDot"); if (dot) { dot.hidden = false; dot.className = "dot"; } paint(); }
    else if (e.stage === "done") {
      running = null; const dot = $("#navTaskDot"); if (dot) dot.hidden = true;
      const b = banner(`<b>${e.ok ? "✓" : "✕"} 定时任务${e.ok ? "做完了" : "没做成"}：${esc(e.name)}</b><span>${esc((e.ok ? e.summary : e.error) || "").slice(0, 160)}</span>${e.chat ? '<a class="go">看那段对话</a>' : ""}`, e.ok ? "ok" : "bad", 30000);
      const g = b.querySelector(".go"); if (g) g.onclick = () => { b.remove(); window.dispatchEvent(new CustomEvent("lg-open-chat", { detail: e.chat })); };
      if (e.ok && e.speak && window.LaoSay) window.LaoSay(e.summary);
      load();
    }
  });
  setKind("prompt"); paintWhen(); load();
})();
