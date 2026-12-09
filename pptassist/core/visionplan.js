"use strict";
// 看图这步"本机参与多少、先走谁"：按电脑性能智能调。
//   定位（CV 框出能点的东西）永远是纯本机——这是云端比不上的（像素级、快、离线、免费、不外传）。
//   这里只决定"认"这一步（标号挑哪个 / 这是不是那个图标）交给谁：本机看图模型，还是云端。
//
// 入参：
//   tierKey   本机看图引擎挑中的档位：4b（强显卡）/ 2b（中）/ share（借对话大模型）/ cpu（没显卡）/ null（没有本机引擎）
//   hasLocal  本机有没有看图引擎
//   hasCloud  云端有没有能看图的模型（已接好 Key 且这阵子没被限流）
//   online    能不能上网
//   forced    用户在设置里钉死了："local" 只用本机 / "cloud" 只用云端 / ""（自动）
//   dedicated 本机看图模型是「专用动作小模型」（捞小智电脑版的 2B：只看世界引擎的帧、出动作）：看照片、看快照这类先交给云端
//
// 返回：{ order:["local"|"cloud"...], ratio, tier, why }
//   order 按先后试，前面的不成再换后面的；ratio 是"本机参与比例"的粗略刻度（含定位那一半），给界面显示用。
function plan(o = {}) {
  const tier = o.tierKey || null;
  // 本机能不能看图，看的是有没有本机这条路（对话大模型带视觉组件也算），不取决于有没有独立引擎档位；
  // tier 只用来细调"认"这步本机参与多少。
  const hasLocal = !!o.hasLocal;
  const hasCloud = !!o.hasCloud;
  const online = o.online !== false;
  const forced = o.forced || "";

  // 用户钉死的优先
  if (forced === "local") return mk(hasLocal ? ["local"] : [], 1, tier, hasLocal ? "按设置只用本机看图" : "设置成只用本机，但这台还没有本机看图引擎");
  if (forced === "cloud") return mk(hasCloud ? ["cloud"] : (hasLocal ? ["local"] : []), hasCloud ? 0.15 : 1, tier, hasCloud ? "按设置只用云端看图" : "设置成只用云端，但云端还没接好，先用本机顶上");

  // 离线：只能本机
  if (!online) return mk(hasLocal ? ["local"] : [], 1, tier, "现在上不了网，看图全靠本机");

  // 两边都没有
  if (!hasLocal && !hasCloud) return mk([], 0, tier, "本机没有看图引擎、云端也没接好");
  // 只有一边
  if (hasLocal && !hasCloud) return mk(["local"], 1, tier, tier && o.localReady === false ? "云端没接，看图用本机；第一次要先下载本机看图模型（只下一次，下完就快了）" : "云端没接，看图全部本机完成");
  if (!hasLocal && hasCloud) return mk(["cloud"], 0.1, tier, "本机没有看图引擎，这一步交给云端（定位仍是本机）");
  // 本机 2B 专管操作电脑（高频看帧出动作）：别的看图先给云端，不跟它抢；云端不行再本机兜底
  if (o.dedicated) return mk(["cloud", "local"], 0.3, tier, "本机看图模型（2B）专管操作电脑，看照片这类先交给云端；云端不行再本机兜底（定位仍是本机）");

  // 两边都有，但本机看图模型还没准备好（没下载完）：这次先用云端，别让老师干等下载；本机在后台准备，好了自动换回来
  if (tier && o.localReady === false) return mk(["cloud", "local"], 0.3, tier, "本机看图模型还没准备好（正在后台准备），这次先用云端；好了以后自动换回本机");
  // 两边都有：按本机档位决定"认"这步先走谁、本机参与多少
  switch (tier) {
    case "4b":    return mk(["local", "cloud"], 0.9, tier, "本机显卡够强，看图全部本机完成（又快又不限次、不外传），万一本机出错再用云端");
    case "2b":    return mk(["local", "cloud"], 0.75, tier, "本机能看图，这一步本机做，云端只在本机忙不过来时补齐");
    case "share": return mk(["local", "cloud"], 0.6, tier, "本机借用对话大模型看图，云端紧跟着备用");
    case "cpu":   return mk(["cloud", "local"], 0.3, tier, "本机没独立显卡，看图慢，这一步先用云端，云端不行再本机兜底（定位仍是本机）");
    default:      return mk(["cloud", "local"], 0.3, tier, "按本机性能，这一步云端为主、本机兜底");
  }
}
function mk(order, ratio, tier, why) { return { order, ratio, tier, why }; }

// 给界面用的一句话：本机参与比例 → 人话
function phrase(p) {
  if (!p || !p.order || !p.order.length) return "现在看不了图（本机没引擎、云端也没接好）";
  const pct = Math.round((p.ratio || 0) * 100);
  const head = p.order[0] === "local" ? "本机为主" : "云端为主";
  return `看图：${head}（本机参与约 ${pct}%）——${p.why}`;
}

module.exports = { plan, phrase };
