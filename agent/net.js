// 捞小智 · 连服务器：云端大脑（要本人开、要登录）和外部 AI 的遥控（每台设备单独开）
(function () {
  "use strict";
  const A = window.LaoAgent, local = /^(localhost|127\.0\.0\.1)$/.test(location.hostname), HOST = (local && (new URLSearchParams(location.search).get("api") || sessionStorage.getItem("ag_api"))) || "https://dl.laolaokechengbiao.cn", BASE = HOST + "/dl/course/api", TOK = "cc_course_v1", OPT = "ag_opt_v1";
  if (local && HOST.includes("127.0.0.1")) try { sessionStorage.setItem("ag_api", HOST); } catch (e) {}
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } }, save = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
  const fail = (m, s) => Object.assign(new Error(m), { status: s }); let tok = null, uid = null, going = null, health = null;
  const session = async () => { try { return window.CCAuth ? await CCAuth.session() : null; } catch (e) { return null; } };
  async function raw(m, p, b, t, signal) { let r; try { r = await fetch(BASE + p, { method: m, headers: { ...(b ? { "content-type": "application/json" } : {}), ...(t ? { authorization: "Bearer " + t } : {}) }, body: b ? JSON.stringify(b) : undefined, signal }); } catch (e) { if (signal && signal.aborted) throw e; throw fail("连不上服务器，等一会儿再试", 0); } let j = {}; try { j = await r.json(); } catch (e) {} if (!r.ok) throw fail(j.error || "服务器出了点问题", r.status); return j; }
  async function login(force) { const s = await session(); if (!s) { tok = uid = null; throw fail("先登录捞捞账号", 401); } const c = load(TOK, null); if (!force && c && c.uid === s.user_id && c.token) { uid = c.uid; return (tok = c.token); } return (going = going || raw("POST", "/login", { access_token: s.access_token }).then((r) => { tok = r.token; uid = s.user_id; save(TOK, { uid, token: tok }); return tok; }).finally(() => (going = null))); }
  async function call(m, p, b, signal) { const s = await session(); if (!s) throw fail("先登录捞捞账号", 401); if (!tok || uid !== s.user_id) await login(); try { return await raw(m, p, b, tok, signal); } catch (e) { if (e.status !== 401) throw e; await login(true); return raw(m, p, b, tok, signal); } }
  const opt = () => load(OPT, {}), set = (x) => { save(OPT, { ...opt(), ...x }); A.emit("opt"); if ("link" in x) link(); };
  const able = async () => { if (!health || Date.now() - health.at > 300e3) { let h = {}; try { h = await raw("GET", "/health", null, null, AbortSignal.timeout(6000)); } catch (e) {} health = { at: Date.now(), ok: !!h.agent, up: "agent" in h }; } return health.ok; };
  A.brain = {
    async on() { const s = await session(); A.why = !s ? "登录以后打开云端大脑，我能听懂更多说法。" : ""; if (!s || opt().cloud !== true) return false; const ok = await able(); if (!ok) A.why = "云端大脑现在连不上。"; return ok; },
    async offer() { if (opt().cloud != null || !A.consent || !(await session()) || !(await able())) { if (opt().cloud === false) A.why = "云端大脑没开，在下面的「设置」里可以打开。"; return false; } const y = await A.consent(); if (y != null) set({ cloud: y }); return y === true; },
    step: async (msgs, tools, where, signal) => (await call("POST", "/agent/step", { messages: msgs, tools, where }, signal)).message,
  };
  // 做到一半换了页面，下一页接着做（只在这个标签页里记，关掉就没了）
  A.store = { save: (x) => { try { sessionStorage.setItem("ag_run_v1", JSON.stringify(x)); } catch (e) {} }, load: () => { try { return JSON.parse(sessionStorage.getItem("ag_run_v1")); } catch (e) { return null; } } };
  // ---------- 外部 AI 的遥控：只有本人在这台设备上打开了才连 ----------
  const page = Math.random().toString(36).slice(2, 12).padEnd(8, "0"); let on = 0, ac = null, sent = "";
  async function link() {
    const me = ++on; if (ac) ac.abort(); if (opt().link !== true) return; let bad = 0; sent = "";
    while (me === on) {
      try {
        ac = new AbortController(); const t = A.forMcp(), k = t.map((x) => x.name).join(), r = await call("POST", "/agent/poll", { page, title: document.title, path: location.pathname, visible: !document.hidden, ...(k !== sent ? { tools: t } : {}) }, ac.signal); sent = r.need ? "" : k; bad = 0;
        for (const c of r.calls || []) (async () => { const o = await A.call(c.name, c.args, { name: c.from || "外部 AI", scope: c.scope }); call("POST", "/agent/result", { id: c.id, ok: o.ok, text: o.text }).catch(() => {}); })();
      } catch (e) { if (me !== on) return; if (e.status === 401 || ++bad > 30) return; await new Promise((r) => setTimeout(r, Math.min(60e3, 2000 * 2 ** Math.min(bad, 5)))); }
    }
  }
  A.net = { call, opt, set, session, mcp: HOST + "/dl/course/mcp", link, able };
})();
