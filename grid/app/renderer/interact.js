// 互动动作引擎：让舞台上的形象（赵老师 / 捞小智 / 老师的 3D 小人）像真人一样跟你互动
//   · 眼神：看着你的鼠标；你在打字时看向输入框、身子往前倾着听；你停下来它也收回目光
//   · 对话的节奏：你发出去 → 点头「收到」→ 想（托腮、偶尔歪头、往上看）→ 开口说话
//   · 说话时的动作：按每句话的意思挑（打招呼挥手、夸人开心、道歉鞠躬、「不对」摇头、提问歪头、
//     「第一、首先」比划、「看这里、这道题」指一下、「注意、重点」用力点头）；再按声音的重音点头、手往前顿一下
//   · 戳它：点舞台上的形象，第一下开心挥手，连着戳会歪头、摇头（可以配一句话）
//   · 没人理它：东张西望、伸个懒腰；很久没人理会打瞌睡；你回来了（动鼠标、切回窗口）就醒过来跟你打招呼
//   形象只要实现 talk / mood(名字, 秒)；会 look(x, y, 秒) / beat(力度) 的（公仔风）眼神和重音更细
"use strict";
(function (root) {
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  // 每句话的动作：返回 [动作, 秒数, 重音力度]
  function cue(t) {
    t = String(t || "");
    if (/你好|您好|欢迎|再见|拜拜|早上好|下午好|晚上好|同学们好|大家好/.test(t)) return ["wave", 2, 0.3];
    if (/谢谢|感谢|辛苦了/.test(t)) return ["bow", 1.6, 0.2];
    if (/抱歉|对不起|不好意思|请原谅/.test(t)) return ["bow", 2, 0];
    if (/恭喜|太棒|真棒|厉害|做得好|答对|完全正确|非常好|很好|不错|搞定|完成了|成功/.test(t)) return ["happy", 1.8, 0.4];
    if (/不对|不是这样|错了|不能|不行|别这样|千万别|不要/.test(t)) return ["shake", 1.2, 0.5];
    if (/注意|重点|关键|一定要|记住|务必|特别|最重要/.test(t)) return ["nod", 1.2, 0.9];
    if (/看这里|看这|这一页|如图|下面这|上面这|这道题|这张|左边|右边|这个公式/.test(t)) return ["point", 2, 0.3];
    if (/第[一二三四五六七八九十]|首先|其次|然后|最后|总结|一方面|另一方面/.test(t)) return ["gesture", 2.2, 0.6];
    if (/[？?]\s*$/.test(t)) return ["tilt", 1.6, 0.2];
    if (/[！!]\s*$/.test(t)) return ["happy", 1.2, 0.5];
    return [null, 0, 0.5];
  }
  // 声音里的重音（25 帧一秒的响度）：比前后都响、够响，相隔至少 0.6 秒 → [秒, 力度]
  function beatsOf(levels, minGap = 0.6) {
    const out = [], L = levels || [];
    let last = -9;
    for (let i = 2; i < L.length - 2; i++) {
      const v = L[i];
      if (v > 0.55 && v >= L[i - 1] && v >= L[i + 1] && v >= L[i - 2] && v >= L[i + 2] && i / 25 - last >= minGap) { out.push([i / 25, clamp((v - 0.45) * 1.6, 0.25, 0.9)]); last = i / 25; }
    }
    return out;
  }
  const ROT = ["gesture", "nod", "gesture", null];   // 平常的句子：轮着比划、点头

  function create(o) {
    const av = () => (o.av ? o.av() : null);
    const now = () => (o.now ? o.now() : Date.now());
    const T = { timers: new Set(), raf: 0 };
    const later = (ms, fn) => { const id = setTimeout(() => { T.timers.delete(id); fn(); }, ms); T.timers.add(id); return id; };
    const st = { mode: "idle", last: now(), lastLook: -1e12, typing: -1e12, pokes: [], ri: 0, asleep: false, hidden: 0, beatTimers: [] };
    const act = (m, secs) => { const a = av(); if (a && m) try { a.mood(m, secs); } catch (e) {} };
    const look = (x, y, hold) => { const a = av(); if (a && a.look) try { a.look(x, y, hold); } catch (e) {} };
    const beat = (k) => { const a = av(); if (a && a.beat) try { a.beat(k); } catch (e) {} };
    // 有人来了：打瞌睡的醒过来打个招呼
    function touch() {
      const was = st.asleep;
      st.last = now(); st.asleep = false;
      if (was && st.mode === "idle") act("wave", 1.6);
    }
    // 屏幕上某个点 → 形象该往哪看（-1～1）
    function dirTo(px, py) {
      const el = o.stage; if (!el || !el.getBoundingClientRect) return null;
      const r = el.getBoundingClientRect(); if (!r.width) return null;
      const cx = r.left + r.width / 2, cy = r.top + r.height * 0.32;   // 大约是脸的高度
      return [clamp((px - cx) / Math.max(240, r.width * 1.5), -1, 1), clamp((cy - py) / Math.max(200, r.height * 1.2), -1, 1)];
    }
    function onMove(e) {
      touch();
      const t = now(); if (t - st.lastLook < 80) return; st.lastLook = t;
      if (st.mode === "listen") return;   // 在听你打字：看着输入框
      const d = dirTo(e.clientX, e.clientY); if (d) look(d[0], d[1], 1.4);
    }
    function onVis() {
      if (typeof document === "undefined") return;
      if (document.hidden) { st.hidden = now(); return; }
      if (st.hidden && now() - st.hidden > 60e3 && st.mode === "idle") act("wave", 1.8);
      st.hidden = 0; touch();
    }
    // ---- 对话的节奏 ----
    function userTyping() {
      touch();
      if (st.mode === "talk" || st.mode === "think") return;
      st.mode = "listen";
      const i = o.input && o.input.getBoundingClientRect ? o.input.getBoundingClientRect() : null;
      const d = i ? dirTo(i.left + i.width / 2, i.top + i.height / 2) : [0, -0.5];
      if (d) look(d[0], d[1], 2.5);
      if (now() - st.typing > 1200) { act("listen", 2.5); st.typing = now(); }
      clearTimeout(st.typingEnd); st.typingEnd = later(2500, () => { if (st.mode === "listen") st.mode = "idle"; });
    }
    function userSent() { touch(); st.mode = "think"; act("nod", 0.8); later(800, () => { if (st.mode === "think") thinking(true); }); }
    function thinking(on) {
      if (!on) { if (st.mode === "think") st.mode = "idle"; clearTimeout(st.thinkT); return; }
      st.mode = "think"; act("think", 6);
      // 想得久了：歪一下头、往上看一眼，再接着想
      let k = 0;
      const more = () => { if (st.mode !== "think") return; k++; if (k % 2) { act("tilt", 1.4); look(0.4, 0.6, 1.4); } else act("think", 6); st.thinkT = later(4500, more); };
      clearTimeout(st.thinkT); st.thinkT = later(4500, more);
    }
    function replyStart() { st.mode = "talk"; clearTimeout(st.thinkT); touch(); }
    // 一句话开始念（audio 正在放）：按意思配动作，按重音点头
    function sentence(text, levels, ms) {
      st.mode = "talk"; touch();
      for (const id of st.beatTimers) clearTimeout(id);
      st.beatTimers = [];
      let [m, secs, k] = cue(text);
      if (!m) m = ROT[st.ri++ % ROT.length], secs = 2.2;
      act(m, Math.min(secs, Math.max(1, (ms || 2000) / 1000)));
      look(0, 0.05, Math.max(1, (ms || 2000) / 1000));   // 说话时看着你
      if (k > 0) for (const [t, v] of beatsOf(levels)) { const id = setTimeout(() => beat(v * k), t * 1000); st.beatTimers.push(id); T.timers.add(id); }
    }
    function speechEnd() { if (st.mode === "talk") st.mode = "idle"; touch(); }
    // 戳它：返回一句它可以说的话（界面想念出来就念）
    const POKE = [["happy", 1.4, "嗯？找我呀？"], ["tilt", 1.4, "怎么啦，有问题可以直接问我。"], ["shake", 1.2, "哎呀，别戳啦，我在呢。"], ["wave", 1.6, "好啦好啦，我们继续吧。"]];
    function poke() {
      touch();
      const t = now(); st.pokes = st.pokes.filter((x) => t - x < 6000).concat(t);
      const p = POKE[Math.min(POKE.length - 1, st.pokes.length - 1)];
      act(p[0], p[1]);
      return st.mode === "talk" ? null : p[2];
    }
    // ---- 没人理它：每秒看一次 ----
    let nextIdle = now() + 8000;
    const tick = setInterval(() => {
      if (st.mode !== "idle") return;
      const idle = now() - st.last;
      if (idle > (o.sleepMs || 180e3)) { if (!st.asleep) { st.asleep = true; } if (now() > nextIdle) { act("bow", 5); look(0, -0.8, 5); nextIdle = now() + 5500; } return; }
      if (idle > (o.idleMs || 20e3) && now() > nextIdle) {
        const r = Math.random();
        if (r < 0.45) look(Math.random() * 1.6 - 0.8, Math.random() * 0.8 - 0.3, 1.8);   // 东张西望
        else if (r < 0.65) act("tilt", 1.5);
        else if (r < 0.8) act("happy", 1.2);   // 伸个懒腰、晃一晃
        else act("nod", 0.8);
        nextIdle = now() + 6000 + Math.random() * 5000;
      }
    }, 1000);
    T.timers.add(tick);
    const win = o.window || (typeof window !== "undefined" ? window : null), doc = typeof document !== "undefined" ? document : null;
    const onPoke = () => { const line = poke(); if (line && o.onPoke) o.onPoke(line); };
    if (win) win.addEventListener("mousemove", onMove);
    if (doc) doc.addEventListener("visibilitychange", onVis);
    if (o.input) o.input.addEventListener("input", userTyping);
    if (o.stage) o.stage.addEventListener("click", onPoke);
    function dispose() {
      for (const id of T.timers) { clearTimeout(id); clearInterval(id); }
      if (win) win.removeEventListener("mousemove", onMove);
      if (doc) doc.removeEventListener("visibilitychange", onVis);
      if (o.input) o.input.removeEventListener("input", userTyping);
      if (o.stage) o.stage.removeEventListener("click", onPoke);
    }
    return { userTyping, userSent, thinking, replyStart, sentence, speechEnd, poke, dispose, state: () => ({ mode: st.mode, asleep: st.asleep, idle: now() - st.last }) };
  }
  root.LaoInteract = { create, cue, beatsOf };
  if (typeof module !== "undefined" && module.exports) module.exports = root.LaoInteract;
})(typeof window !== "undefined" ? window : globalThis);
