// 插件页「模型」：接自己的模型（DeepSeek、通义千问、智谱、Kimi、硅基流动、自定义 OpenAI 兼容接口），填 Key、试一下、查它有哪些模型；
//   多个助手一起做时用哪个模型、要不要思考。改完发 lg-models，对话框下面的模型下拉跟着变
//   Key 输入框平时是空的（界面拿不到完整的 Key），只显示后四位；填了新的才换
(function () {
  "use strict";
  const $ = (s) => document.querySelector(s);
  if (!$("#mdCard")) return;
  const call = (m, ...a) => window.lg.call(m, ...a);
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const msgOf = (e) => String((e && e.message) || e).replace(/^Error invoking remote method '\w+': (Error: )?/, "");
  const toast = (t, err) => { const el = $("#toast"); if (!el) return; el.textContent = t; el.className = "toast" + (err ? " err" : ""); el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), err ? 6000 : 2800); };
  const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(msgOf(e), true); } };
  const changed = () => window.dispatchEvent(new CustomEvent("lg-models"));
  let C = null;
  const LOCAL = "捞小智v1";

  function row(p) {
    // 捞捞内置：不用填 Key（密钥在捞捞的服务器上），加入了捞捞就能用
    if (p.builtin) return `<div class="md-p${p.ready ? " on" : ""}" data-id="${esc(p.id)}">
      <div class="t"><b>${esc(p.name)}</b><span class="st">${p.ready ? "已开通（加入了捞捞就能用，不用填 Key）" : esc(p.why || "加入捞捞以后就能用")}</span></div>
      <div class="md-ms muted small">能选：${p.models.map((m) => esc(m.name)).join("、")}。每人每天有用量上限，用完了换${esc(LOCAL)}或者接自己的 Key。</div>
      <div class="btns"><button class="btn small" data-a="test"${p.ready ? "" : " disabled"}>试一下</button></div>
    </div>`;
    const extra = p.models.filter((m) => m.id === m.name).map((m) => m.id).join(", ");
    return `<div class="md-p${p.keySet ? " on" : ""}" data-id="${esc(p.id)}">
      <div class="t"><b>${esc(p.name)}</b><span class="st">${p.keySet ? `已接上（Key …${esc(p.keyTail)}${p.keyFromEnv ? "，来自环境变量" : ""}）` : "没接"}</span><span class="grow"></span>${p.site ? `<span class="muted small">在 ${esc(p.site.replace(/^https?:\/\//, ""))} 申请 Key</span>` : ""}</div>
      ${p.custom ? `<div class="md-f"><input data-k="name" placeholder="起个名字（比如：学校的模型）" value="${esc(p.name === "自定义（OpenAI 兼容接口）" ? "" : p.name)}"><input data-k="base" placeholder="接口地址，比如 https://xxx.com/v1" value="${esc(p.base)}"></div>` : ""}
      <div class="md-f"><input data-k="key" type="password" autocomplete="off" spellcheck="false" placeholder="${p.keySet ? "要换 Key 就填新的" : "API Key"}"><input data-k="models" placeholder="加模型名（可不填，逗号隔开）" value="${esc(extra)}"></div>
      <div class="md-ms muted small">${p.models.length ? "能选：" + p.models.map((m) => esc(m.name)).join("、") : "还没有模型：点「查有哪些模型」，或者自己填模型名"}</div>
      <div class="btns"><button class="btn small primary" data-a="save">保存</button><button class="btn small" data-a="test"${p.keySet && p.models.length ? "" : " disabled"}>试一下</button><button class="btn small" data-a="list"${p.keySet ? "" : " disabled"}>查有哪些模型</button>${p.keySet && !p.keyFromEnv ? `<span class="grow"></span><button class="btn small ghost" data-a="del">删掉</button>` : ""}</div>
    </div>`;
  }
  function paint() {
    if (!C) return;
    $("#mdNow").textContent = "现在用：" + C.currentName;
    // 正在填的那一家不重画（免得填了一半的字没了）
    const focus = document.activeElement && document.activeElement.closest && document.activeElement.closest(".md-p");
    if (!focus) $("#mdList").innerHTML = C.providers.map(row).join("");
    const w = $("#mdWorker");
    w.innerHTML = `<option value="">自动（${esc(C.workerName)}）</option>` + pickable().map((x) => `<option value="${esc(x.value)}">${esc(x.name)}</option>`).join("");
    w.value = C.worker || "";
    const ey = $("#mdEyes");
    if (ey) { ey.innerHTML = `<option value="">自动（现在用 ${esc(C.eyesNow || LOCAL)}）</option><option value="local">只用${esc(LOCAL)}（本机）</option>` + (C.eyesChoices || []).map((x) => `<option value="${esc(x.value)}">${esc(x.name)}</option>`).join(""); ey.value = C.eyes || ""; }
    $("#shThink").value = C.think;
  }
  const refresh = async () => { try { C = await call("showCloud"); paint(); paintCrew(); } catch (e) {} };
  // 干活模型、角色能选的：云端优先时，没选纯离线就不能选本机（本机对话大模型不开）；「还没接云端」那一行不是选项
  function pickable() { return (C && C.choices ? C.choices : []).filter((x) => x.value && (x.value !== "local" || !C.cloudFirst || C.offline)); }

  // ---------- 多模型协同：自动分配 / 自己定角色（名字、职责、用哪个模型、能不能查资料、是不是审稿人） ----------
  let crewDraft = null;   // 自己定角色时正在改的
  const DEF_ROLES = [{ name: "研究员", duty: "查资料、找事实和数据，写清出处", model: "", tools: "read" }, { name: "写手", duty: "按要求写出完整的内容", model: "", tools: "read" }, { name: "审稿人", duty: "", model: "", tools: "none", reviewer: true }];
  function modelOpts(v) {
    const ch = pickable().filter((x) => x.value !== "auto");
    return `<option value=""${!v ? " selected" : ""}>跟大脑一样</option>` + ch.map((x) => `<option value="${esc(x.value)}"${x.value === v ? " selected" : ""}>${esc(x.name)}</option>`).join("");
  }
  function paintCrew() {
    const box = $("#crewList"); if (!box || !C || !C.crew) return;
    if (box.contains(document.activeElement)) return;   // 正在填的不重画
    const mode = crewDraft ? "custom" : C.crew.mode;
    $("#crewMode").value = mode;
    $("#crewBtns").hidden = mode !== "custom";
    if (mode === "custom") {
      const roles = crewDraft || (crewDraft = (C.crew.roles && C.crew.roles.length ? C.crew.roles : DEF_ROLES).map((r) => ({ ...r })));
      box.innerHTML = roles.map((r, i) => `<div class="crew-row" data-i="${i}">
        <input data-k="name" value="${esc(r.name)}" placeholder="角色名" maxlength="10">
        <select data-k="model" title="这个角色用哪个模型">${modelOpts(r.model)}</select>
        <input data-k="duty" class="grow" value="${esc(r.duty)}" placeholder="${r.reviewer ? "审稿时特别注意什么（可不填）" : "负责什么（比如：设计 3D 场景的部件和尺寸）"}" maxlength="120">
        <label class="crew-ck" title="能联网搜索、查资料"><input type="checkbox" data-k="tools"${r.tools !== "none" ? " checked" : ""}>查资料</label>
        <label class="crew-ck" title="不分活，最后挑一遍所有结果的错"><input type="checkbox" data-k="reviewer"${r.reviewer ? " checked" : ""}>审稿人</label>
        <button class="btn small ghost" data-a="del" title="删掉这个角色">✕</button></div>`).join("");
      return;
    }
    const now = C.crewNow || [];
    box.innerHTML = mode === "off" ? `<div class="muted small">现在助手们都用「${esc(C.workerName)}」，不审稿。</div>`
      : !now.length ? `<div class="muted small">要先接一个云端模型（加入捞捞就有捞捞内置 DeepSeek），才能自动分配；只有${esc(LOCAL)}时助手们一件一件做。</div>`
      : now.map((r) => `<div class="crew-row ro"><b>${esc(r.name)}</b><span class="muted small grow">${esc(r.reviewer ? "最后挑一遍错" : r.duty)}</span><span class="small">${esc(r.modelName)}</span></div>`).join("") + `<div class="muted small">想换人或换模型就选「自己定角色」。</div>`;
  }
  if ($("#mdEyes")) $("#mdEyes").onchange = guard(async () => { await call("showCloudSet", { eyes: $("#mdEyes").value }); await refresh(); toast("看图改成：" + C.eyesNow); });
  if ($("#crewCard")) {
    const rows = () => [...document.querySelectorAll("#crewList .crew-row[data-i]")].map((el) => ({
      name: el.querySelector('[data-k="name"]').value.trim(), model: el.querySelector('[data-k="model"]').value, duty: el.querySelector('[data-k="duty"]').value.trim(),
      tools: el.querySelector('[data-k="tools"]').checked ? "read" : "none", reviewer: el.querySelector('[data-k="reviewer"]').checked }));
    $("#crewMode").onchange = guard(async () => {
      const m = $("#crewMode").value;
      if (m === "custom") { crewDraft = null; C.crew.mode = "custom"; document.activeElement.blur(); paintCrew(); return; }   // 改好按保存
      crewDraft = null;
      await call("showCloudSet", { crew: { mode: m, roles: C.crew.roles || [] } }); await refresh(); changed();
      toast(m === "off" ? "关了：助手们都用同一个模型" : "自动分配：研究员用便宜的模型、写手用现在的大脑、审稿人用最强的");
    });
    $("#crewList").addEventListener("click", (e) => {
      const b = e.target.closest('button[data-a="del"]'); if (!b) return;
      crewDraft = rows(); crewDraft.splice(+b.closest(".crew-row").dataset.i, 1); b.blur(); paintCrew();
    });
    $("#crewList").addEventListener("change", (e) => {   // 审稿人只能有一个：勾了这个就取消别的
      if (e.target.dataset.k !== "reviewer" || !e.target.checked) return;
      document.querySelectorAll('#crewList [data-k="reviewer"]').forEach((x) => { if (x !== e.target) x.checked = false; });
    });
    $("#crewAdd").onclick = () => { crewDraft = rows(); if (crewDraft.length >= 6) return toast("最多 6 个角色", true); crewDraft.push({ name: "", duty: "", model: "", tools: "read" }); document.activeElement.blur(); paintCrew(); const ins = document.querySelectorAll('#crewList [data-k="name"]'); ins[ins.length - 1].focus(); };
    $("#crewSave").onclick = guard(async () => {
      const roles = rows().filter((r) => r.name || r.duty);
      await call("showCloudSet", { crew: { mode: "custom", roles } });
      crewDraft = null; document.activeElement.blur(); await refresh(); changed();
      toast(`保存好了：${roles.length} 个角色一起干活`);
    });
  }

  $("#mdList").addEventListener("click", guard(async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const box = b.closest(".md-p"), id = box.dataset.id, v = (k) => { const el = box.querySelector(`[data-k="${k}"]`); return el ? el.value.trim() : null; };
    const p = C.providers.find((x) => x.id === id);
    if (b.dataset.a === "save") {
      const q = { id };
      if (v("key")) q.key = v("key");
      if (v("models") != null) q.models = v("models");
      if (p.custom) { q.base = v("base"); q.name = v("name"); }
      C = await call("showCloudSet", { provider: q }); document.activeElement.blur(); paint(); changed();
      toast(C.providers.find((x) => x.id === id).keySet ? `${p.name} 接上了：对话框下面能选它的模型` : "保存好了");
      return;
    }
    if (b.dataset.a === "test") {
      b.disabled = true; b.textContent = "正在试…";
      try { const m = p.models[0].id, r = await call("showCloudTest", `${id}/${m}`); toast(`连上了：${r.model}，${(r.ms / 1000).toFixed(1)} 秒回了「${r.reply}」`); await refresh(); }
      finally { b.disabled = false; b.textContent = "试一下"; }
      return;
    }
    if (b.dataset.a === "list") {
      b.disabled = true; b.textContent = "正在查…";
      try {
        const r = await call("showCloudModels", id);
        const el = box.querySelector(".md-ms");
        el.innerHTML = (r.from === "api" ? `它有 ${r.models.length} 个模型（点一个加进下拉）：` : "没查到（这家可能不支持查），常用的：") + r.models.slice(0, 60).map((m) => `<a class="md-add" data-m="${esc(m)}">${esc(m)}</a>`).join(" ");
      } finally { b.disabled = false; b.textContent = "查有哪些模型"; }
      return;
    }
    if (b.dataset.a === "del") { if (!confirm(`删掉 ${p.name} 的 Key？`)) return; C = await call("showCloudSet", { provider: { id, remove: true } }); paint(); changed(); toast("删掉了"); }
  }));
  // 点查到的模型名：加进「自己加的模型名」并保存
  $("#mdList").addEventListener("click", guard(async (e) => {
    const a = e.target.closest(".md-add"); if (!a) return;
    const box = a.closest(".md-p"), id = box.dataset.id, inp = box.querySelector('[data-k="models"]');
    const have = inp.value.split(/[,，\s]+/).filter(Boolean); if (!have.includes(a.dataset.m)) have.push(a.dataset.m);
    C = await call("showCloudSet", { provider: { id, models: have.join(",") } }); paint(); changed(); toast(`加上了 ${a.dataset.m}：对话框下面能选`);
  }));
  $("#mdWorker").onchange = guard(async () => { C = await call("showCloudSet", { worker: $("#mdWorker").value }); paint(); changed(); });
  $("#shThink").onchange = guard(async () => { C = await call("showCloudSet", { think: $("#shThink").value }); paint(); changed(); toast("改好了：开了一段新对话"); });
  window.addEventListener("lg-models-changed", refresh);
  window.addEventListener("lg-models", () => setTimeout(refresh, 50));
  // ---------- 本地模型：共用仓库里的文件、谁用过、现在开着什么 ----------
  const GB = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + "G" : Math.max(1, Math.round(n / 1e6)) + "M");
  const ago = (t) => { const d = (Date.now() - t) / 864e5; return d < 1 ? "今天" : d < 2 ? "昨天" : Math.floor(d) + " 天前"; };
  const PACK = { gsv: "声音组件（GPT-SoVITS）", comfy: "AI 引擎（ComfyUI）", hy3d: "3D 引擎（Hunyuan3D）" };
  async function localModels() {
    const box = document.getElementById("lmList"); if (!box) return;
    let L; try { L = await call("showLocalModels"); } catch (e) { return; }
    if (!L || !L.on) { document.getElementById("lmCard").hidden = true; return; }
    const total = L.files.reduce((a, f) => a + f.size, 0);
    document.getElementById("lmNow").textContent = `${L.files.length} 个模型 · ${GB(total)}` + (L.running.llm ? ` · 大模型开着（约 ${L.running.gb}G 显存）` : "");
    box.innerHTML = (L.files.length ? L.files.map((f) => { const us = Object.entries(f.used || {}).sort((a, b) => b[1] - a[1]); return `<div class="lm-row"><b title="${esc(f.name)}">${esc(f.name)}</b><span>${GB(f.size)}</span><small>${us.length ? us.map(([k, t]) => `${esc(k)} ${ago(t)}`).join("，") : "还没用过"}</small></div>`; }).join("") : `<div class="muted small">仓库里还没有模型：用到时会自动下载到这里</div>`) +
      (L.packs.length ? `<div class="lm-packs">${L.packs.map((p) => `<span class="${p.ok ? "" : "off"}" title="${esc(p.dir)}">${esc(PACK[p.name] || p.name)}${p.ok ? "" : "（不在了）"}</span>`).join("")}</div>` : "");
  }
  if (document.getElementById("lmPrune")) {
    document.getElementById("lmPrune").onclick = async () => { try { const r = await call("showLocalPrune"); toast(r.removed.length ? `清掉 ${r.removed.length} 个，腾出 ${GB(r.freed)}` : "没有 60 天没用的模型"); localModels(); } catch (e) { toast(String(e.message || e), true); } };
    document.getElementById("lmOpen").onclick = () => call("showLocalOpen").catch(() => {});
  }
  window.addEventListener("lg-page", (e) => { if (e.detail === "plugins" || e.detail === "xset") { refresh(); localModels(); } });
  refresh();
})();
