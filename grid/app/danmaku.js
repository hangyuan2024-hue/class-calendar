// 上课 · 扫码弹幕（老师电脑这边）
//   两条路一起开，自动选一个放进二维码：
//     · 经捞捞服务器（https://dl.…/dl/class/教室）：学生用流量、连别的 Wi‑Fi 都能发 —— 连得上服务器就用它
//     · 局域网直连（http://老师电脑IP:18620/dl/class/教室）：学生连同一个 Wi‑Fi，直接发给老师电脑；没网的教室也能用
//       连不上服务器（没网、内网电脑、通用版）就自动用这个；两条都有时老师可以换
//   两条路来的弹幕都到这里：挡词、先审后发、拉黑，然后交给投影那一层（overlay）飘过去
//   上课听写的文字也走这两条路送到学生手机上（学生在上面画重点，每句几个人画了再送回来）
"use strict";
const http = require("http"), os = require("os"), fs = require("fs"), path = require("path");
const Room = require("../shared/class-room");

const PAGE = path.join(__dirname, "..", "shared", "class-student.html");
const LAN_PORT = 18620;
// 默认挡掉的（老师可以再加）；比较时去掉空格和符号，大小写不管
const BAD = ["傻逼", "傻b", "煞笔", "sb", "操你", "草你", "cnm", "nmsl", "草泥马", "尼玛", "你妈", "滚蛋", "去死", "妈的", "他妈", "tmd", "fuck", "shit", "智障", "脑残", "废物", "垃圾老师", "弱智"];
const norm = (s) => String(s || "").toLowerCase().replace(/[\s\p{P}\p{S}_]/gu, "");

// 局域网地址：挑真网卡的私有 IPv4（不要虚拟机、VPN、Docker 那些）
function lanIp(ifs = os.networkInterfaces()) {
  const cand = [];
  for (const [name, list] of Object.entries(ifs || {})) {
    if (/vmware|virtualbox|vbox|vethernet|hyper-v|docker|wsl|loopback|tailscale|zerotier|utun|tun|tap|vpn|clash|bridge|npcap/i.test(name)) continue;
    for (const a of list || []) {
      if (a.internal || (a.family !== "IPv4" && a.family !== 4)) continue;
      const ip = a.address;
      const pri = /^192\.168\./.test(ip) ? 3 : /^10\./.test(ip) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 1 : 0;
      if (!pri) continue;
      cand.push({ ip, score: pri + (/wi-?fi|wlan|无线|以太网|ethernet|^en|^eth/i.test(name) ? 10 : 0) });
    }
  }
  cand.sort((a, b) => b.score - a.score);
  return cand.length ? cand[0].ip : null;
}

function createDanmaku(o = {}) {
  const fetchFn = o.fetch || globalThis.fetch;
  const relayBase = o.relay ? String(o.relay).replace(/\/+$/, "") : "";
  const deliver = o.deliver || (() => {});   // 上屏：{ text, nick }
  const changed = o.onChange || (() => {});
  let S = null;
  let cfg = { open: true, review: false, words: [], screen: true };
  const recent = [];   // 老师这边列表：{ id, text, nick, who, net, via, state: shown | held | dropped | blocked | filtered }
  const blocked = new Set();
  let seq = 0;
  // 上课听写：整节课的文字（老师电脑这边是全的；学生那边是这里送过去的）
  const D = { on: false, lines: [], n: 0, relayAck: 0, lanHeat: {}, relayHeat: {}, pushing: false, again: false, map: null, mapVer: 0, mapRelay: -1 };
  const page = () => fs.readFileSync(o.page || PAGE, "utf8");

  function pub() {
    if (!S) return { on: false, ...cfg, list: [], dict: dictPub() };
    const url = S.mode === "relay" ? S.relayUrl : S.lanUrl;
    return {
      on: true, mode: S.mode, url, room: S.room, lanUrl: S.lanUrl, relayUrl: S.relayUrl, can: { lan: !!S.lanUrl, relay: !!S.relayUrl },
      open: cfg.open, review: cfg.review, words: cfg.words, screen: cfg.screen, qr: !!S.qr, blocked: blocked.size,
      list: recent.slice(-60).reverse().map((m) => ({ id: m.id, text: m.text, nick: m.nick, state: m.state, via: m.via, t: m.t })),
      held: recent.filter((m) => m.state === "held").length,
      dict: dictPub(),
    };
  }
  const emit = () => changed(pub());
  function heatAll() { const h = {}; for (const src of [D.lanHeat, D.relayHeat]) for (const [n, c] of Object.entries(src)) h[n] = (h[n] || 0) + c; return h; }
  function dictPub() {
    const h = heatAll();
    const hot = Object.entries(h).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 8)
      .map(([n, c]) => { const l = D.lines.find((x) => x.n === +n); return l ? { n: +n, text: l.text, count: c } : null; }).filter(Boolean);
    return { on: D.on, count: D.lines.length, lines: D.lines.slice(-120), hot };
  }
  // 把还没送到的文字送给学生：局域网直接放进去；服务器那条记着送到第几句，没送成的下次一起补
  async function pushFeed(extra = {}) {
    if (!S) return;
    const s = S;
    const lr = lanRooms.rooms.get(s.room);
    if (lr && s.lanKey) try { lanRooms.feed(s.room, s.lanKey, { on: D.on, lines: D.lines.filter((x) => x.n > lr.feed.n), map: D.map, ...extra }); } catch (e) {}
    if (!s.relay) return;
    if (D.pushing) { D.again = true; return; }
    D.pushing = true;
    try {
      do {
        D.again = false;
        const lines = D.lines.filter((x) => x.n > D.relayAck).slice(0, 400), mv = D.mapVer;
        const r = await relayCall(`/dl/class/${s.room}/feed?k=${s.relay.key}`, { method: "POST", body: JSON.stringify({ on: D.on, lines, ...(mv !== D.mapRelay ? { map: D.map } : {}), ...extra }) }, 8000);
        if (S !== s) return;
        D.relayAck = r.n || D.relayAck; D.mapRelay = mv; extra = {};
        if (D.mapVer !== D.mapRelay) D.again = true;
        if (D.lines.some((x) => x.n > D.relayAck)) D.again = true;
      } while (D.again);
    } catch (e) { /* 下一句再补 */ } finally { D.pushing = false; }
  }

  function incoming(m, via) {
    if (!S) return;
    const it = { id: ++seq, text: m.text, nick: m.nick || "", who: m.who, net: m.net, via, kind: m.kind, t: Date.now(), state: "shown" };
    const flat = norm(it.text + " " + it.nick);
    if (blocked.has(it.who) || blocked.has(it.net)) it.state = "blocked";
    else if (BAD.concat(cfg.words).some((w) => w && flat.includes(norm(w)))) it.state = "filtered";
    else if (/(https?:|www\.|\.com|\.cn\b|\d{7,})/i.test(it.text)) it.state = "held";   // 网址、号码：老师看过再说
    else if (cfg.review && it.kind !== "react") it.state = "held";
    recent.push(it); if (recent.length > 300) recent.shift();
    if (it.state === "shown" && cfg.screen) deliver({ text: it.text, nick: it.nick, kind: it.kind });
    emit();
  }

  // ---------- 局域网 ----------
  const lanRooms = Room.create({ local: true, page, markWakeMs: 0, onMsg: (id, m) => { if (S && id === S.room) incoming(m, "lan"); } });
  // 局域网这边学生画重点：老师电脑自己就是教室，隔一会儿看一下
  const heatTimer = setInterval(() => {
    if (!S) return;
    const r = lanRooms.rooms.get(S.room); if (!r) return;
    const h = {}; for (const [n, set] of r.marks) if (set.size) h[n] = set.size;
    if (JSON.stringify(h) !== JSON.stringify(D.lanHeat)) { D.lanHeat = h; emit(); }
  }, 1500);
  heatTimer.unref && heatTimer.unref();
  function startLan(room) {
    const ip = (o.lanIp || lanIp)();
    if (!ip) return Promise.resolve(null);
    const lk = lanRooms.newRoom("", room).key;
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url, "http://x");
      lanRooms.handle(req, res, u, req.socket.remoteAddress || "").then((done) => { if (!done) { res.writeHead(404); res.end(); } }).catch(() => { try { res.writeHead(500); res.end(); } catch (e) {} });
    });
    srv.requestTimeout = 15000; srv.headersTimeout = 10000;
    const tryListen = (port) => new Promise((ok) => {
      srv.once("error", () => ok(null));
      srv.listen(port, "0.0.0.0", () => ok(srv.address().port));
    });
    return tryListen(o.lanPort == null ? LAN_PORT : o.lanPort).then((p) => p || tryListen(0)).then((p) => {
      if (!p) { try { srv.close(); } catch (e) {} return null; }
      return { srv, key: lk, url: `http://${ip}:${p}/dl/class/${room}` };
    });
  }

  // ---------- 经服务器 ----------
  async function relayCall(p, opt = {}, ms = 6000) {
    const r = await fetchFn(relayBase + p, { ...opt, signal: AbortSignal.timeout(ms), headers: { "content-type": "application/json" } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(d.error || "服务器 " + r.status), { status: r.status });
    return d;
  }
  async function pollLoop(s) {
    let after = 0, fails = 0, mv = 0;
    while (S === s && s.relay) {
      try {
        const d = await relayCall(`/dl/class/${s.room}/poll?k=${s.relay.key}&after=${after}&mv=${mv}`, {}, 35000);
        if (S !== s) return;
        if (d.gone) { s.relay = null; s.relayUrl = null; if (s.mode === "relay" && s.lanUrl) s.mode = "lan"; emit(); return; }
        for (const m of d.msgs || []) incoming(m, "relay");
        if (d.marks && JSON.stringify(d.marks) !== JSON.stringify(D.relayHeat)) { D.relayHeat = d.marks; emit(); }
        after = d.n || after; mv = d.mv || mv; fails = 0;
      } catch (e) {
        if (S !== s) return;
        if (e.status === 403 || e.status === 404) { s.relay = null; s.relayUrl = null; if (s.lanUrl) s.mode = "lan"; emit(); return; }
        fails++; await new Promise((r) => setTimeout(r, Math.min(15000, 1000 * fails)));
      }
    }
  }

  async function start(opt = {}) {
    if (S) await stop();
    let relay = null, room = null;
    if (relayBase && fetchFn) {
      try { relay = await relayCall("/dl/class/new", { method: "POST", body: "{}" }, 5000); room = relay.room; } catch (e) { relay = null; }
    }
    if (!room) { const tmp = Room.create({ local: true }); room = tmp.newRoom("").room; }
    const lan = await startLan(room);
    if (!relay && !lan) throw new Error("开不了弹幕：这台电脑既连不上捞捞服务器，也没连 Wi‑Fi / 网线");
    if (opt.open != null) cfg.open = !!opt.open;
    S = { room, relay, relayUrl: relay ? `${relayBase}/dl/class/${room}` : null, lan, lanUrl: lan ? lan.url : null, lanKey: lan ? lan.key : null, qr: false };
    D.relayAck = 0; D.lanHeat = {}; D.relayHeat = {}; D.mapRelay = -1;
    S.mode = opt.mode === "lan" && lan ? "lan" : relay ? "relay" : "lan";
    recent.length = 0;
    if (opt.title != null) await setTitle(opt.title);
    if (!cfg.open) await set({ open: false });
    if (relay) pollLoop(S);
    if (D.on || D.lines.length || D.map) pushFeed();   // 先开了听写、后开的教室：之前的文字也给学生
    emit();
    return pub();
  }
  async function stop() {
    const s = S; S = null;
    if (!s) return pub();
    if (s.lan) try { s.lan.srv.close(); s.lan.srv.closeAllConnections && s.lan.srv.closeAllConnections(); } catch (e) {}
    try { lanRooms.rooms.delete(s.room); } catch (e) {}
    if (s.relay) relayCall(`/dl/class/${s.room}/close?k=${s.relay.key}`, { method: "POST", body: "{}" }).catch(() => {});
    emit();
    return pub();
  }
  async function setTitle(t) {
    if (!S) return;
    const r = lanRooms.rooms.get(S.room); if (r) r.title = Room.clean(t, 30);
    if (S.relay) await relayCall(`/dl/class/${S.room}/set?k=${S.relay.key}`, { method: "POST", body: JSON.stringify({ title: t }) }).catch(() => {});
  }
  async function set(b = {}) {
    if ("review" in b) cfg.review = !!b.review;
    if ("screen" in b) cfg.screen = !!b.screen;
    if ("words" in b) cfg.words = String(b.words || "").split(/[\s,，、]+/).map((w) => w.trim()).filter(Boolean).slice(0, 200);
    if ("open" in b) {
      cfg.open = !!b.open;
      if (S) {
        const r = lanRooms.rooms.get(S.room); if (r) r.open = cfg.open;
        if (S.relay) await relayCall(`/dl/class/${S.room}/set?k=${S.relay.key}`, { method: "POST", body: JSON.stringify({ open: cfg.open }) }).catch(() => {});
      }
    }
    if ("mode" in b && S) { if (b.mode === "lan" && S.lanUrl) S.mode = "lan"; else if (b.mode === "relay" && S.relayUrl) S.mode = "relay"; }
    if ("qr" in b && S) S.qr = !!b.qr;
    emit();
    return pub();
  }
  function act(id, what) {
    const m = recent.find((x) => x.id === Number(id));
    if (!m) throw new Error("找不到这一条");
    if (what === "pass") { if (m.state !== "shown") { m.state = "shown"; deliver({ text: m.text, nick: m.nick, kind: m.kind }); } }
    else if (what === "drop") { if (m.state === "held" || m.state === "shown") m.state = "dropped"; }
    else if (what === "block") { blocked.add(m.who); for (const x of recent) if (x.who === m.who && (x.state === "held" || x.state === "shown")) x.state = "blocked"; }
    else throw new Error("不支持");
    emit();
    return pub();
  }
  // ---------- 上课听写 ----------
  function dictOn(v) { D.on = !!v; pushFeed(); emit(); return pub(); }
  function dictAdd(text) {
    text = Room.clean(text, 300);
    if (!text) return null;
    const l = { n: ++D.n, text, t: Date.now() };
    D.lines.push(l); if (D.lines.length > 3000) D.lines.shift();
    pushFeed(); emit();
    return l;
  }
  // 上课实时导图：树（{ text, children }）→ 学生手机上的「导图」
  function mapSet(t) {
    const slim = (x, d) => (x && typeof x === "object" && d < 6 ? { t: String(x.text != null ? x.text : x.t || "").slice(0, 60), c: (x.children || x.c || []).map((y) => slim(y, d + 1)).filter(Boolean) } : null);
    const m = t ? slim(t, 0) : null;
    if (JSON.stringify(m) === JSON.stringify(D.map)) return;
    D.map = m; D.mapVer++;
    pushFeed();
  }
  function dictClear() { D.lines = []; D.n = 0; D.relayAck = 0; D.lanHeat = {}; D.relayHeat = {}; pushFeed({ clear: true }); emit(); return pub(); }
  function dictText() {
    const h = heatAll();
    return D.lines.map((l) => (h[l.n] ? `【${h[l.n]} 人画了重点】` : "") + l.text).join("\n");
  }
  return { start, stop, set, act, state: pub, incoming, mapSet, dictOn, dictAdd, dictClear, dictText, dictLines: () => D.lines.slice(), heat: heatAll, _S: () => S };
}
module.exports = { createDanmaku, lanIp, BAD, norm };
