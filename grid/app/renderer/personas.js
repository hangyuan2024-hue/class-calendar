// 演说人的样子：声音和人配在一起（选了谁的声音，舞台上就是谁）
//   捞小智：机器人（zhi3d.js）；赵老师：Q版公仔（avatar3d.js 的公仔风，照着赵老师的照片配的发型、衣服）
//   形象只是一份数据（发型、颜色、衣服样式），不带照片；有几套「造型」可以换（盘发 / 长发）
"use strict";
(function (root) {
  const ZHAO = { name: "赵老师", skin: "#f7dfd2", hair: "#0d0b0c", eyeStyle: "open", faceShape: "oval", top: "#18181c", bottom: "skirt", pants: "#222228", outfit: "modern", earrings: true, blush: true, bangs: "none" };
  const LIST = [
    { key: "zhi", name: "捞小智", speaker: "laolao-voice", kind: "robot" },
    { key: "zhao", name: "赵老师", speaker: "speaker-zhao", kind: "doll", looks: [{ key: "bun", name: "盘发", spec: { ...ZHAO, hairStyle: "bun" } }, { key: "long", name: "长发", spec: { ...ZHAO, hairStyle: "long" } }] },
  ];
  const bySpeaker = (k) => LIST.find((p) => p.speaker === k) || LIST[0];
  const byKey = (k) => LIST.find((p) => p.key === k) || LIST[0];
  // 选的造型记在这台电脑上
  function lookOf(p) {
    if (!p.looks) return null;
    let k = null; try { k = root.localStorage.getItem("lg-look-" + p.key); } catch (e) {}
    return p.looks.find((x) => x.key === k) || p.looks[0];
  }
  function nextLook(p) {
    if (!p.looks) return null;
    const cur = lookOf(p), n = p.looks[(p.looks.indexOf(cur) + 1) % p.looks.length];
    try { root.localStorage.setItem("lg-look-" + p.key, n.key); } catch (e) {}
    return n;
  }
  root.LaoPersonas = { LIST, bySpeaker, byKey, lookOf, nextLook };
})(typeof window !== "undefined" ? window : globalThis);
