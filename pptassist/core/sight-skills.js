// 慧眼 · 肌肉记忆（技能）：做成过一次的事（小脑把计划一步步做完、每步都核对过），存成「技能」，下次直接照做——
//   不用大模型再想一遍，也不用每个按钮都重新找：上次点的那个东西在窗口里的相对位置、上面的字、长相都记着，
//   这次先去老地方看一眼，对得上就点（几十毫秒），对不上才重新找（界面改版了也不怕）
//   · 计划里填的具体内容（歌名、联系人、文件名）换成空：{歌名}——同一个技能换首歌照样能用
//   · 记成功几次、失败几次；失败多了不再自动用（交回给大模型想）
//   存在本机一个 JSON 里，不上传
"use strict";
const fs = require("fs");
const path = require("path");
const CB = require("./sight-cerebellum");

function create(o = {}) {
  const file = typeof o.file === "function" ? o.file : () => o.file || null;
  const now = o.now || (() => Date.now());
  let db = null, saveT = null;
  function load() {
    if (db) return db;
    db = {};
    try { const f = file(); if (f && fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, "utf8")); if (j && j.skills && typeof j.skills === "object") db = j.skills; } } catch (e) { db = {}; }
    return db;
  }
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { const f = file(); if (!f) return; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, skills: db }, null, 1)); } catch (e) {} }, o.saveMs == null ? 600 : o.saveMs);
    if (saveT.unref) saveT.unref();
  }
  // 存：steps 是这次做成功的计划（已经是步骤数组）；vars 这次填的值（存的时候把值换回 {名字}）；trace 每步实际点到的东西
  function put(name, steps, vars, trace, meta = {}) {
    name = String(name || "").trim().slice(0, 40); if (!name) throw new Error("技能要有个名字");
    const back = (s) => { if (typeof s !== "string") return s; let t = s; for (const [k, v] of Object.entries(vars || {})) if (v != null && String(v).length >= 1) t = t.split(String(v)).join("{" + k + "}"); return t; };
    const clean = CB.parse(steps).map((st) => Object.fromEntries(Object.entries(st).map(([k, v]) => [k, back(v)])));
    const anchors = []; (trace || []).forEach((t, i) => { anchors[i] = t ? { label: back(t.el ? t.el.label : "") || "", kind: t.el ? t.el.kind : "", rel: t.rel || null } : null; });
    const L = load(), old = L[name];
    // 每个软件各记一份位置：在酷狗学会的技能，到 QQ 音乐做成一次，就多一份 QQ 音乐的位置（原来那份不丢）
    const apps = { ...((old && old.apps) || (old && old.app ? { [old.app]: old.anchors } : {})) }; if (meta.app) apps[meta.app] = anchors;
    L[name] = { name, desc: String(meta.desc || (old && old.desc) || "").slice(0, 120), app: (old && old.app) || meta.app || "", steps: clean, anchors, apps, vars: Object.keys(vars || {}),
      ok: (old ? old.ok : 0) + 1, fail: old ? old.fail : 0, at: now(), created: old ? old.created : now() };
    save(); return L[name];
  }
  const get = (name) => load()[String(name || "").trim()] || null;
  function result(name, ok) { const s = get(name); if (!s) return; if (ok) s.ok++; else s.fail++; s.at = now(); save(); }
  function remove(name) { const L = load(); delete L[String(name || "").trim()]; save(); }
  // 列给大模型看：名字、要填什么、做过几次
  function list() {
    return Object.values(load()).sort((a, b) => b.at - a.at).slice(0, 40).map((s) => ({ name: s.name, desc: s.desc, app: s.app, apps: Object.keys(s.apps || (s.app ? { [s.app]: 1 } : {})), vars: s.vars, steps: s.steps.length, ok: s.ok, fail: s.fail, usable: s.fail < 3 || s.ok > s.fail * 2 }));
  }
  return { put, get, result, remove, list, flush: () => { clearTimeout(saveT); try { const f = file(); if (f) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ v: 1, skills: load() }, null, 1)); } } catch (e) {} } };
}

module.exports = { create };
