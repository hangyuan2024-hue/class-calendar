// 捞捞思维导图（捞小智版）的导图库：存在这台电脑上，文件格式和网站 / 捞捞课程表电脑版一模一样（同一个文件夹，两边互通）
//   maps/<导图编号>/map.json         导图本身（v3：nodes、edges、pos、size……）；图片、PDF 也在这个文件夹里
//   maps/.library.json               文件夹：{ version: 1, folders: [{ id, name, parentId }], placements: { 导图编号: 文件夹编号 } }
//   maps/.trash/<编号>/              删掉的导图（整个文件夹搬进来，能找回来）；.trash/index.json 记着从哪来、什么时候删的
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const validId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id) && !["__proto__", "constructor", "prototype"].includes(id);
const fail = (m, status = 400) => Object.assign(new Error(m), { status });
const IMG = /\.(png|jpe?g|gif|webp|pdf)$/i;

function defaultRoot() { return path.join(process.env.APPDATA || path.join(require("os").homedir(), ".config"), "捞捞课程表", "mindmap", "maps"); }

function create(o = {}) {
  const ROOT = path.resolve(o.root || process.env.MM_STORAGE_DIR || defaultRoot());
  fs.mkdirSync(ROOT, { recursive: true });
  const dir = (id) => { if (!validId(id)) throw fail("导图编号不对"); return path.join(ROOT, id); };
  const read = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { if (e.code === "ENOENT") return fb; throw e; } };
  const write = (f, d) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + "." + crypto.randomBytes(6).toString("hex") + ".tmp"; fs.writeFileSync(t, JSON.stringify(d, null, 2)); fs.renameSync(t, f); };
  const newId = (p = "m") => p + Date.now().toString(36) + crypto.randomBytes(4).toString("hex");

  // ---------- 导图 ----------
  function summary(id) {
    const f = path.join(ROOT, id, "map.json");
    let m; try { m = JSON.parse(fs.readFileSync(f, "utf8")); } catch (e) { return null; }
    const st = fs.statSync(f);
    const nodes = Array.isArray(m.nodes) ? m.nodes : [];
    return { id, title: String(m.title || "思维导图"), updated: Number(m.updated) || st.mtimeMs, nodeCount: nodes.length, preview: nodes.slice(0, 6).map((n) => String(n.text || "").slice(0, 30)) };
  }
  function list() {
    const out = [];
    for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) if (e.isDirectory() && validId(e.name)) { const s = summary(e.name); if (s) out.push(s); }
    return out.sort((a, b) => b.updated - a.updated);
  }
  function get(id) {
    const m = read(path.join(dir(id), "map.json"), null);
    if (!m) throw fail("这张导图找不到了（可能在别处删掉了）", 404);
    m.id = id;
    return m;
  }
  function save(map) {
    if (!map || typeof map !== "object" || !Array.isArray(map.nodes)) throw fail("导图内容不对");
    if (!map.id) map.id = newId();
    if (!validId(map.id)) throw fail("导图编号不对");
    if (map.nodes.length > 5000) throw fail("节点太多（最多 5000 个）");
    const m = { ...map, title: String(map.title || "思维导图").trim().slice(0, 80) || "思维导图", updated: Date.now(), v: 3, flat: true };
    write(path.join(dir(m.id), "map.json"), m);
    return { id: m.id, updated: m.updated, title: m.title };
  }
  // ---------- 图片、PDF（放在导图自己的文件夹里，map.media 记着） ----------
  function addMedia(id, name, bytes) {
    const d = dir(id);
    name = String(name || "图片.png").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/^\.+/, "").slice(-80) || "图片.png";
    if (!IMG.test(name)) throw fail("只能放图片（png、jpg、gif、webp）或 PDF");
    const b = Buffer.from(bytes || []);
    if (!b.length || b.length > 50 * 1024 * 1024) throw fail("文件太大了（最多 50M）");
    let file = name, k = 1;
    while (fs.existsSync(path.join(d, file))) { file = name.replace(/(\.[a-z0-9]+)$/i, `-${++k}$1`); }
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, file), b);
    const item = { id: newId("md"), name: file, mime: /\.pdf$/i.test(file) ? "application/pdf" : "image/" + file.split(".").pop().toLowerCase().replace("jpg", "jpeg"), bytes: b.length, sourceMap: id };
    // 网站那边有 .media.json 的话，记一笔，网站 / 课程表电脑版打开也认得这个文件
    const mf = path.join(d, ".media.json");
    try { if (fs.existsSync(mf)) { const all = JSON.parse(fs.readFileSync(mf, "utf8")) || {}; all[item.id] = item; fs.writeFileSync(mf, JSON.stringify(all)); } } catch (e) {}
    return item;
  }
  function mediaPath(id, name) {
    const f = path.join(dir(id), String(name || ""));
    if (path.dirname(f) !== dir(id) || !IMG.test(f) || !fs.existsSync(f)) throw fail("没有这个文件", 404);
    return f;
  }

  // 节点复制到别的导图：图片、PDF 文件跟着拷过去（重名就改个名），返回新的 media 记录
  function copyMedia(from, to, items) {
    if (from === to) return items;
    return (Array.isArray(items) ? items : []).slice(0, 200).map((m) => {
      const r = addMedia(to, m.name, fs.readFileSync(mediaPath(from, m.name)));
      return { ...m, name: r.name };
    });
  }
  // 删掉没有节点在用的图片、PDF 文件
  function removeMedia(id, name) { const f = mediaPath(id, name); fs.rmSync(f, { force: true }); return { ok: true }; }
  // 导出：放在「文档 / 捞小智导图」里
  function exportFile(dirOut, title, ext, bytes) {
    const safe = String(title || "思维导图").replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 60) || "思维导图";
    if (!/^(png|pdf|md)$/.test(ext)) throw fail("不支持这种格式");
    fs.mkdirSync(dirOut, { recursive: true });
    let f = path.join(dirOut, `${safe}.${ext}`), k = 1;
    while (fs.existsSync(f)) f = path.join(dirOut, `${safe}（${++k}）.${ext}`);
    fs.writeFileSync(f, Buffer.from(bytes || []));
    return { file: f };
  }

  // ---------- 文件夹 ----------
  const LIB = path.join(ROOT, ".library.json");
  function lib() {
    const v = read(LIB, null);
    if (!v || v.version !== 1 || !Array.isArray(v.folders)) return { version: 1, folders: [], placements: {} };
    v.placements = v.placements && typeof v.placements === "object" ? v.placements : {};
    return v;
  }
  const folderName = (n) => { n = String(n || "").trim(); if (!n || n.length > 80 || /[\x00-\x1f<>:"/\\|?*]/.test(n)) throw fail("文件夹名字 1–80 个字，不能有 \\ / : * ? \" < > |"); return n; };
  function folders() { return lib(); }
  function addFolder(name, parentId = null) {
    const v = lib(); name = folderName(name);
    if (parentId && !v.folders.some((f) => f.id === parentId)) throw fail("上一级文件夹不在了");
    if (v.folders.some((f) => f.parentId === (parentId || null) && f.name === name)) throw fail("这里已经有同名的文件夹了");
    const f = { id: newId("f"), name, parentId: parentId || null };
    v.folders.push(f); write(LIB, v); return f;
  }
  function renameFolder(id, name) { const v = lib(), f = v.folders.find((x) => x.id === id); if (!f) throw fail("文件夹不在了", 404); f.name = folderName(name); write(LIB, v); return f; }
  function moveFolder(id, parentId) {
    const v = lib(), f = v.folders.find((x) => x.id === id); if (!f) throw fail("文件夹不在了", 404);
    for (let at = parentId; at; at = (v.folders.find((x) => x.id === at) || {}).parentId) if (at === id) throw fail("不能把文件夹放进它自己里面");
    f.parentId = parentId || null; write(LIB, v); return f;
  }
  // 删文件夹：里面的导图回到「未分类」，子文件夹往上挪一级（不删导图）
  function removeFolder(id) {
    const v = lib(), f = v.folders.find((x) => x.id === id); if (!f) return lib();
    for (const c of v.folders) if (c.parentId === id) c.parentId = f.parentId;
    for (const [m, fid] of Object.entries(v.placements)) if (fid === id) delete v.placements[m];
    v.folders = v.folders.filter((x) => x.id !== id); write(LIB, v); return v;
  }
  function place(mapId, folderId) {
    const v = lib(); if (!validId(mapId)) throw fail("导图编号不对");
    if (folderId && !v.folders.some((f) => f.id === folderId)) throw fail("文件夹不在了");
    if (folderId) v.placements[mapId] = folderId; else delete v.placements[mapId];
    write(LIB, v); return v;
  }

  // ---------- 回收站 ----------
  const TRASH = path.join(ROOT, ".trash"), TIDX = path.join(TRASH, "index.json");
  function trashList() { return (read(TIDX, { items: [] }).items || []).filter((x) => fs.existsSync(path.join(TRASH, x.key))); }
  function remove(id) {
    const d = dir(id); if (!fs.existsSync(d)) throw fail("这张导图找不到了", 404);
    const s = summary(id) || { title: id };
    const key = id + "-" + Date.now().toString(36);
    fs.mkdirSync(TRASH, { recursive: true });
    fs.renameSync(d, path.join(TRASH, key));
    const v = lib(), folder = v.placements[id] || null; if (folder) { delete v.placements[id]; write(LIB, v); }
    const items = trashList(); items.unshift({ key, id, title: s.title, folder, deleted: Date.now() });
    write(TIDX, { items: items.slice(0, 500) });
    return { key };
  }
  function restore(key) {
    const items = trashList(), it = items.find((x) => x.key === key); if (!it) throw fail("回收站里没有这一张", 404);
    let id = it.id; if (fs.existsSync(path.join(ROOT, id))) id = newId();
    fs.renameSync(path.join(TRASH, key), path.join(ROOT, id));
    if (id !== it.id) { const m = read(path.join(ROOT, id, "map.json"), null); if (m) { m.id = id; write(path.join(ROOT, id, "map.json"), m); } }
    if (it.folder && lib().folders.some((f) => f.id === it.folder)) place(id, it.folder);
    write(TIDX, { items: items.filter((x) => x.key !== key) });
    return { id };
  }
  function purge(key) {
    const items = trashList(), it = items.find((x) => x.key === key); if (!it) return { ok: true };
    const p = path.join(TRASH, key); if (path.dirname(p) === TRASH) fs.rmSync(p, { recursive: true, force: true });
    write(TIDX, { items: items.filter((x) => x.key !== key) });
    return { ok: true };
  }
  function duplicate(id) {   // 连图片、PDF 一起复制
    const m = get(id), nid = newId();
    fs.cpSync(dir(id), path.join(ROOT, nid), { recursive: true });
    try { fs.rmSync(path.join(ROOT, nid, ".media.json"), { force: true }); } catch (e) {}
    return save({ ...m, id: nid, title: (m.title || "思维导图") + "（副本）" });
  }

  return { root: ROOT, list, get, save, newId, addMedia, mediaPath, copyMedia, removeMedia, exportFile, folders, addFolder, renameFolder, moveFolder, removeFolder, place, trashList, remove, restore, purge, duplicate, summary };
}
module.exports = { create, validId, defaultRoot };
