# -*- coding: utf-8 -*-
# 捞捞 · Blender 里做好的人物 → 捞小智的形象（avatar.glb，捞小智的动作引擎直接能让它挥手、点头、指、说话）
#   在 Blender 里跑（连接插件的 avatar 命令加载这个文件），只用 Blender 自带的 numpy，不用装别的。
#   1. 收集人物：选中的物体（连带子物体）；没选就用场景里看得见的（地面、墙、桌椅、灯、镜头这些除外）。骨架摆回静止姿势再读
#   2. 认部位，三种办法按顺序用：
#      · 人物本来就有骨架：认骨头名字（Mixamo、Rigify、upper_arm.L、左上臂……）
#      · 物体名字：头 / 头发 / 眼睛 / 嘴 / 身体 / 左臂 / 右手 / 腿 / 鞋……（捞小智在 Blender 里搭的都是中文名字）
#      · 都认不出：从正面看的剪影找——最细的地方是脖子，身子两边单独垂下来的是胳膊（最低处是手），下面分开的两块是腿
#   3. 绑骨骼：动作引擎用的那 17 个关节（hips … wrist_L / wrist_R …）；每块皮跟哪根骨头动——
#      头、头发、眼睛跟头；胳膊上的只跟这条胳膊；身子上的不跟胳膊（挥手不会把衣服带起来）；本来就刷好了权重的照用
#   4. 会眨眼、会说话：认出眼睛、嘴的物体就做两个形变（blink 眼睛压扁、talk 嘴往下张开）
#   5. 写 avatar.glb（脚踩 y=0、身高 1.25、正面朝 +z，和形象工坊做的一样）+ 一张检查图（正面剪影按骨头上色，关节标红点）
import json
import math
import re
import struct
import zlib

import numpy as np

H_TARGET = 1.25
JOINTS = [
    ("hips", None), ("spine", "hips"), ("chest", "spine"), ("neck", "chest"), ("head", "neck"),
    ("shoulder_L", "chest"), ("elbow_L", "shoulder_L"), ("wrist_L", "elbow_L"),
    ("shoulder_R", "chest"), ("elbow_R", "shoulder_R"), ("wrist_R", "elbow_R"),
    ("hip_L", "hips"), ("knee_L", "hip_L"), ("ankle_L", "knee_L"),
    ("hip_R", "hips"), ("knee_R", "hip_R"), ("ankle_R", "knee_R"),
]
NAMES = [n for n, _ in JOINTS]
# 每个关节带动的骨头段（从这个关节到哪）
SEG = {"hips": "spine", "spine": "chest", "chest": "neck", "neck": "head", "head": "headTop",
       "shoulder_L": "elbow_L", "elbow_L": "wrist_L", "wrist_L": "handTip_L", "shoulder_R": "elbow_R", "elbow_R": "wrist_R", "wrist_R": "handTip_R",
       "hip_L": "knee_L", "knee_L": "ankle_L", "ankle_L": "toe_L", "hip_R": "knee_R", "knee_R": "ankle_R", "ankle_R": "toe_R"}
EXTRA = ("headTop", "handTip_L", "handTip_R", "toe_L", "toe_R")

# ---------------------------------------------------------------- 认名字
_LAB = [
    ("glasses", r"眼镜|glasses|spectacle|goggle"),
    ("eye", r"眼|eye|瞳|pupil|iris|sclera"),
    ("mouth", r"嘴|唇|mouth|(?<![a-z])lips?(?![a-z])"),
    ("brow", r"眉|睫|brow|lash"),
    ("hair", r"发|hair|马尾|刘海|辫|bang|ponytail|(?<![a-z])bun(?![a-z])|braid"),
    ("neck", r"脖|颈|neck"),
    ("arm", r"臂|胳膊|袖|肘|(?<![a-z])(upper_?|fore_?|lower_?)?arms?(?![a-z])|sleeve|elbow|bicep"),
    ("hand", r"手|hand|palm|finger|thumb|指|拳|fist|glove|wrist|腕"),
    ("foot", r"脚|足|鞋|靴|foot|feet|shoe|boot|(?<![a-z])toes?(?![a-z])|sole|sneaker"),
    ("leg", r"腿|膝|袜|(?<![a-z])legs?(?![a-z])|thigh|shin|calf|knee|sock"),
    ("head", r"头|脸|耳|鼻|腮|下巴|head|face|skull|(?<![a-z])ears?(?![a-z])|nose|cheek|chin"),
    ("torso", r"身|躯|胸|腰|臀|裙|衣|裤|肚|背|领|扣|肩|torso|body|chest|waist|hip|skirt|shirt|coat|dress|pant|belly|collar|(?<![a-z])tie(?![a-z])|button|pelvis|spine|jacket|vest|shoulder|trunk"),
]
_LAB = [(k, re.compile(p, re.I)) for k, p in _LAB]
HEADISH = ("head", "hair", "eye", "mouth", "brow", "glasses")
LIMB = ("arm", "hand", "leg", "foot")
_SIDE_L = re.compile(r"左|left|(?:^|[^a-z])l(?:$|[^a-z])|[._\-]l$|_l_", re.I)
_SIDE_R = re.compile(r"右|right|(?:^|[^a-z])r(?:$|[^a-z])|[._\-]r$|_r_", re.I)
# 不是人身上的东西（没选物体、自动找人物的时候排除）
SCENERY = re.compile(r"地面|地板|地上|草地|ground|floor|plane|平面|背景|backdrop|background|舞台|stage|墙|wall|天花|ceiling|桌|desk|table|椅|chair|凳|窗|window|门|door|灯|lamp|light|镜头|camera|天空|sky|房|room|建筑|building|树|tree|路|road|黑板|board|讲台|podium", re.I)


def label_of(name):
    s = str(name or "")
    for k, rx in _LAB:
        if rx.search(s):
            return k
    return None


def side_of_name(name):
    s = str(name or "")
    l, r = bool(_SIDE_L.search(s)), bool(_SIDE_R.search(s))
    return 1 if l and not r else -1 if r and not l else 0


# ---------------------------------------------------------------- 认骨头（人物本来就有骨架）
def _bone_kind(n):
    s = n.lower()
    s = re.sub(r"^(mixamorig\d*[:_]|def[-_.]|org[-_.]|mch[-_.]|bip\d*[ _]|cc_base_)", "", s)
    side = 1 if re.search(r"left|左|(^|[._\- ])l($|[._\- ]|\d)", s) or re.match(r"l[A-Z_]", n) else \
        -1 if re.search(r"right|右|(^|[._\- ])r($|[._\- ]|\d)", s) or re.match(r"r[A-Z_]", n) else 0
    # 去掉表示左右的字（LeftArm → arm、upper_arm.L → upper_arm），剩下的认是哪根
    s = re.sub(r"^(left|right|左|右)[ _.\-]?|[ _.\-]?(left|right|左|右)$|[._\- ](l|r)$|^(l|r)[._\- ]", "", s)
    if re.search(r"finger|thumb|index|middle|ring|pinky|指|eye|jaw|tongue|teeth|lid|brow|twist|roll|ik|pole|target|ctrl|prop|weapon", s):
        return None, side
    if re.search(r"fore_?arm|lower_?arm|lowerarm|小臂|前臂", s):
        return "elbow", side
    if re.search(r"upper_?arm|upperarm|上臂|大臂|(?<![a-z])arm(?![a-z])|^arm", s) and "fore" not in s:
        return "shoulder", side
    if re.search(r"hand|wrist|手(?!臂)|腕|palm", s):
        return "wrist", side
    if re.search(r"thigh|up_?leg|upleg|upper_?leg|大腿", s):
        return "hip", side
    if re.search(r"shin|calf|lower_?leg|knee|小腿|(?<![a-z])leg(?![a-z])", s):
        return "knee", side
    if re.search(r"toe|ball|脚趾", s):
        return "toe", side
    if re.search(r"foot|ankle|脚|足", s):
        return "ankle", side
    if re.search(r"clavicle|shoulder|锁骨|肩", s):
        return "clavicle", side
    if re.search(r"head|头", s) and "top" not in s and "end" not in s:
        return "head", 0
    if re.search(r"neck|颈|脖", s):
        return "neck", 0
    if re.search(r"chest|upper_?chest|spine0?0?[2-9]|spine\.00[2-9]|胸", s):
        return "chest", 0
    if re.search(r"hips|pelvis|髋|臀|^root$|^torso$", s):
        return "hips", 0
    if re.search(r"spine|腰|abdomen|waist", s):
        return "spine", 0
    return None, side


def joints_from_bones(bones):
    """bones：{名字: {"head": [x,y,z], "tail": [...], "parent": 名字或 None}}（已经换成 glTF 坐标、摆正）→ (J, 骨头→关节的对应)"""
    J, owner, spines = {}, {}, []
    # 捞小智自己导出的形象（骨头就叫 hips、shoulder_L、elbow_L……）：一一对上，不用猜
    #   注意这里的 shoulder_L 是大臂的根（不是锁骨），hip_L 是大腿根——按通用的名字猜会认错
    own = {n: n for n in NAMES if n in bones}
    if len(own) >= 11:
        for n in own:
            J[n] = np.array(bones[n]["head"], float)
            owner[n] = n
        for n in bones:
            if n in owner:
                continue
            p = bones[n].get("parent")
            hops = 0
            while p and p not in owner and hops < 30:
                p = bones.get(p, {}).get("parent")
                hops += 1
            if p in owner:
                owner[n] = owner[p]
        return J, owner
    for n, b in bones.items():
        k, s = _bone_kind(n)
        if k is None:
            continue
        h, t = np.array(b["head"], float), np.array(b["tail"], float)
        if k in ("shoulder", "elbow", "wrist", "hip", "knee", "ankle", "toe", "clavicle"):
            if s == 0:
                s = 1 if h[0] > 0 else -1
            nm = "_" + ("L" if s > 0 else "R")
            if k == "clavicle":
                owner[n] = "chest"
                continue
            if k == "toe":
                J.setdefault("toe" + nm, h)
                owner[n] = "ankle" + nm
                continue
            J.setdefault(k + nm, h)
            owner[n] = k + nm
            if k == "wrist":
                J.setdefault("handTip" + nm, t)
            if k == "ankle":
                J.setdefault("toe" + nm, t)
        elif k == "spine":
            spines.append((h[1], n, h))
        else:
            J.setdefault(k, h)
            owner[n] = k
            if k == "head":
                J.setdefault("headTop", t)
    # 好几节脊椎（spine、spine.001、spine.002…）：最下面一节是 spine，有胸就不管，没胸用最上面一节
    spines.sort(key=lambda x: x[0])
    for i, (_, n, h) in enumerate(spines):
        if i == 0:
            J.setdefault("spine", h)
            owner[n] = "spine"
        elif i == len(spines) - 1 and "chest" not in J and len(spines) > 1:
            J["chest"] = h
            owner[n] = "chest"
        else:
            owner[n] = "spine"
    # 没对上的骨头：跟着最近的、对上了的上级
    for n in bones:
        if n in owner:
            continue
        p = bones[n].get("parent")
        hops = 0
        while p and p not in owner and hops < 30:
            p = bones.get(p, {}).get("parent")
            hops += 1
        if p in owner:
            owner[n] = owner[p]
    return J, owner


# ---------------------------------------------------------------- 没名字的部件：按形状和位置认
def components(pos, tri, eps=1e-4):
    """连在一起的几块（顶点按位置焊起来再看三角形连通）→ 每个顶点属于第几块"""
    key = np.round(pos / eps).astype(np.int64)
    _, weld = np.unique(key, axis=0, return_inverse=True)
    weld = weld.reshape(-1)
    par = np.arange(weld.max() + 1)

    def find(x):
        r = x
        while par[r] != r:
            r = par[r]
        while par[x] != r:
            par[x], x = r, par[x]
        return r
    t = weld[tri]
    for a, b in ((0, 1), (1, 2)):
        for u, v in zip(t[:, a], t[:, b]):
            ru, rv = find(u), find(v)
            if ru != rv:
                par[max(ru, rv)] = min(ru, rv)
    root = np.array([find(x) for x in range(len(par))])
    _, comp = np.unique(root[weld], return_inverse=True)
    return comp.reshape(-1)


def auto_labels(pos, vlab, vside, groups, H=H_TARGET):
    """groups：每个顶点属于第几块（没名字的那些物体 / 连通块）。给认不出名字的块按形状定部位；返回 (vlab, vside, 认出的说明)"""
    vlab = vlab.copy()
    vside = vside.copy()
    info = []
    G = []
    for g in np.unique(groups):
        m = groups == g
        p = pos[m]
        lo, hi = p.min(0), p.max(0)
        labs = vlab[m]
        G.append({"g": g, "m": m, "lo": lo, "hi": hi, "c": (lo + hi) / 2, "ext": hi - lo, "n": int(m.sum()),
                  "lab": labs[0] if (labs == labs[0]).all() else "mixed", "vol": float(np.prod(np.maximum(hi - lo, 0.01 * H)))})
    known = lambda lab: any(x["lab"] == lab for x in G)
    free = [x for x in G if x["lab"] == ""]
    if not free or len(G) < 3:
        return vlab, vside, info
    xc = float(np.median(pos[:, 0]))
    cen = lambda x: abs(x["c"][0] - xc) < 0.06 * H

    def setl(x, lab, side=0):
        x["lab"] = lab
        vlab[x["m"]] = lab
        if lab in LIMB:
            vside[x["m"]] = side if side else (1 if x["c"][0] > xc else -1)
        info.append(lab)
    # 身子：中间、跨过半身高的最大一块
    torso = [x for x in G if x["lab"] == "torso"]
    if not torso:
        # 身子：中间、从腰往上一直到脖子的那块（不是最大的那块：A 字裙、大裙摆可能比上身还大）
        cand = [x for x in free if cen(x) and x["lo"][1] < 0.6 * H and x["hi"][1] > 0.45 * H and x["ext"][1] < 0.7 * H]
        if cand:
            vmax = max(x["vol"] for x in cand)
            t = max([x for x in cand if x["vol"] > 0.15 * vmax], key=lambda x: x["hi"][1])
            setl(t, "torso")
            torso = [t]
    if not torso:
        return vlab, vside, info
    T_lo = min(x["lo"][1] for x in torso)
    T_hi = max(x["hi"][1] for x in torso)
    # 身子多宽：按胸口那一段量（裙摆再宽也不算）
    tm = np.zeros(len(pos), bool)
    for x in torso:
        tm |= x["m"]
    chest = tm & (pos[:, 1] > T_lo + 0.6 * (T_hi - T_lo))
    T_half = float(np.abs(pos[chest, 0] - xc).max()) if chest.any() else max(max(abs(x["hi"][0] - xc), abs(x["lo"][0] - xc)) for x in torso)
    free = [x for x in G if x["lab"] == ""]
    # 头：中间、在身子上面的最大一块；和它重叠的（头发、帽子）也跟头
    head = [x for x in G if x["lab"] == "head"]
    if not head:
        cand = [x for x in free if cen(x) and x["lo"][1] > T_hi - 0.08 * H and x["hi"][1] > 0.8 * H]
        if cand:
            h = max(cand, key=lambda x: x["vol"])
            setl(h, "head")
            head = [h]
    if head:
        h = max(head, key=lambda x: x["vol"])
        hl, hh, hc, he = h["lo"], h["hi"], h["c"], h["ext"]
        for x in [x for x in G if x["lab"] == ""]:
            inside = (x["c"][1] > hl[1] - 0.02 * H) and abs(x["c"][0] - hc[0]) < he[0] * 0.75
            if not inside:
                continue
            small = max(x["ext"]) < 0.3 * max(he)
            front = x["c"][2] > hc[2] + 0.2 * he[2]
            if small and front and x["c"][1] > hc[1] - 0.12 * he[1] and abs(x["c"][0] - hc[0]) > 0.12 * he[0]:
                setl(x, "eye")
            elif small and front and x["c"][1] < hc[1] - 0.1 * he[1] and abs(x["c"][0] - hc[0]) < 0.12 * he[0]:
                setl(x, "mouth")
            else:
                setl(x, "hair" if x["vol"] > 0.3 * h["vol"] else "head")
        # 脖子：头和身子之间中间的一小块
        for x in [x for x in G if x["lab"] == ""]:
            if cen(x) and x["lo"][1] > T_hi - 0.06 * H and x["hi"][1] < hh[1] and x["c"][1] < hl[1] + 0.05 * H:
                setl(x, "neck")
    # 两边的：胳膊、手；下面的：腿、脚
    for x in [x for x in G if x["lab"] == ""]:
        lat = abs(x["c"][0] - xc) > max(T_half * 0.85, 0.05 * H)
        if lat and x["c"][1] > 0.25 * H and x["c"][1] < T_hi + 0.05 * H:
            setl(x, "arm")
        elif x["c"][1] < T_lo + 0.02 * H and abs(x["c"][0] - xc) > 0.02 * H:
            setl(x, "foot" if x["hi"][1] < 0.1 * H else "leg")
        elif x["c"][1] < T_lo + 0.05 * H and cen(x) and x["ext"][0] > T_half:
            setl(x, "torso")   # 裙子
    # 每边最远、最小的那块胳膊是手
    for s in (1, -1):
        arms = [x for x in G if x["lab"] == "arm" and (x["c"][0] - xc) * s > 0]
        if len(arms) >= 2:
            sh = np.array([xc + s * T_half, T_hi, 0])
            far = max(arms, key=lambda x: np.linalg.norm(x["c"] - sh))
            big = max(arms, key=lambda x: x["vol"])
            if far is not big and far["vol"] < 0.6 * big["vol"]:
                setl(far, "hand", s)
    return vlab, vside, info


# ---------------------------------------------------------------- 小工具
def _seg_dist(P, a, b):
    ab = b - a
    L2 = float(ab @ ab)
    if L2 < 1e-12:
        return np.linalg.norm(P - a, axis=1)
    t = np.clip((P - a) @ ab / L2, 0, 1)
    return np.linalg.norm(P - (a + t[:, None] * ab), axis=1)


def sample_surface(pos, tri, n=60000, seed=0):
    """按面积在表面上撒点（找关节用）"""
    A = pos[tri]
    area = 0.5 * np.linalg.norm(np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]), axis=1)
    if area.sum() <= 0:
        return pos.copy(), np.arange(len(pos))
    rng = np.random.default_rng(seed)
    k = rng.choice(len(tri), size=n, p=area / area.sum())
    u, v = rng.random(n), rng.random(n)
    flip = u + v > 1
    u[flip], v[flip] = 1 - u[flip], 1 - v[flip]
    P = A[k, 0] + (A[k, 1] - A[k, 0]) * u[:, None] + (A[k, 2] - A[k, 0]) * v[:, None]
    return np.concatenate([P, pos]), np.concatenate([k, np.full(len(pos), -1)])


def _runs(row):
    idx = np.nonzero(row)[0]
    if not len(idx):
        return []
    br = np.nonzero(np.diff(idx) > 1)[0]
    st = np.concatenate([[idx[0]], idx[br + 1]])
    en = np.concatenate([idx[br], [idx[-1]]])
    return list(zip(st.tolist(), en.tolist()))


# ---------------------------------------------------------------- 横着切一刀：看截面上有几圈（一整块网格里分出胳膊）
def weld(pos, eps=1e-5):
    key = np.round(pos / eps).astype(np.int64)
    _, w = np.unique(key, axis=0, return_inverse=True)
    return w.reshape(-1)


def _welded(pos, wv):
    out = np.zeros((wv.max() + 1, 3))
    out[wv] = pos
    return out


def slice_loops(pos, tri, h):
    """在高度 h 横切网格：返回每一圈截线上的点（N,3）。网格碰在一起的地方是一圈，中间有缝（哪怕一毫米）就是两圈"""
    vy = pos[:, 1] - h
    vy[np.abs(vy) < 1e-9] = 1e-9
    up = vy > 0
    su = up[tri].sum(1)
    T = tri[(su == 1) | (su == 2)]
    if not len(T):
        return []
    ks, ps = [], []
    for a_, b_ in ((0, 1), (1, 2), (2, 0)):
        a, b = T[:, a_], T[:, b_]
        x = up[a] != up[b]
        k = np.where(x, np.minimum(a, b).astype(np.int64) * 10_000_000 + np.maximum(a, b), -1)
        t = vy[a] / (vy[a] - vy[b])
        ks.append(k)
        ps.append(pos[a] + (pos[b] - pos[a]) * t[:, None])
    K = np.stack(ks, 1)
    Pt = np.stack(ps, 1)
    sel = K >= 0
    ek = np.full((len(T), 2), -1, np.int64)
    ep = np.zeros((len(T), 2, 3))
    for r in range(len(T)):
        c = np.nonzero(sel[r])[0][:2]
        if len(c) == 2:
            ek[r] = K[r, c]
            ep[r] = Pt[r, c]
    ok = (ek >= 0).all(1)
    ek, ep = ek[ok], ep[ok]
    if not len(ek):
        return []
    uk, inv = np.unique(ek.reshape(-1), return_inverse=True)
    inv = inv.reshape(-1, 2)
    par = np.arange(len(uk))

    def f(x):
        while par[x] != x:
            par[x] = par[par[x]]
            x = par[x]
        return x
    for a, b in inv:
        ra, rb = f(a), f(b)
        if ra != rb:
            par[max(ra, rb)] = min(ra, rb)
    root = np.array([f(x) for x in range(len(uk))])
    pts = np.zeros((len(uk), 3))
    pts[inv[:, 0]] = ep[:, 0]
    pts[inv[:, 1]] = ep[:, 1]
    return [pts[root == r] for r in np.unique(root)]


# ---------------------------------------------------------------- 找关节
class Finder:
    def __init__(self, P, lab_of_pt, side_of_pt, mesh=None):
        self.P, self.lab, self.side = P, lab_of_pt, side_of_pt
        self.mesh = mesh   # (焊好的顶点, 三角形)：横切找胳膊用
        self.H = float(P[:, 1].max())
        self.warn, self.how = [], {}
        c = self.H / 160.0
        self.c = c
        self.x0g = float(P[:, 0].min()) - 2 * c
        self.nx = int(math.ceil((P[:, 0].max() - self.x0g) / c)) + 3
        self.ny = int(math.ceil(self.H / c)) + 2
        ix = ((P[:, 0] - self.x0g) / c).astype(int)
        iy = np.clip((P[:, 1] / c).astype(int), 0, self.ny - 1)
        occ = np.zeros((self.ny, self.nx), bool)
        occ[iy, ix] = True
        # 补上撒点没撒到的小缝
        occ = occ | np.roll(occ, 1, 1) | np.roll(occ, -1, 1)
        occ = occ | np.roll(occ, 1, 0) | np.roll(occ, -1, 0)
        self.occ, self.ix, self.iy = occ, ix, iy

    def xw(self, col):
        return self.x0g + (col + 0.5) * self.c

    def col(self, x):
        return int((x - self.x0g) / self.c)

    def zat(self, x, y, r=None, mask=None):
        r = r or 0.04 * self.H
        P = self.P
        m = (np.abs(P[:, 0] - x) < r) & (np.abs(P[:, 1] - y) < r)
        if mask is not None:
            m &= mask
        if m.sum() < 3:
            m = np.linalg.norm(P[:, :2] - [x, y], axis=1) < 3 * r
            if mask is not None:
                m &= mask
        if m.sum() == 0:
            return float(np.median(P[:, 2]))
        zs = P[m, 2]
        return float((zs.min() + zs.max()) / 2)   # 前后的中间（关节在身体里面）

    def central(self, r, x0):
        runs = _runs(self.occ[r])
        if not runs:
            return None
        c0 = self.col(x0)
        best = min(runs, key=lambda q: 0 if q[0] <= c0 <= q[1] else min(abs(q[0] - c0), abs(q[1] - c0)))
        return best

    def find(self, parts):
        """parts：按标签分好的点（下标）。返回关节 J（模型空间）"""
        P, H, J = self.P, self.H, {}
        mid = (P[:, 1] > 0.35 * H) & (P[:, 1] < 0.7 * H)
        x0 = float(np.median(P[mid, 0])) if mid.any() else 0.0
        if "torso" in parts and len(parts["torso"]) > 50:
            x0 = float(np.median(P[parts["torso"], 0]))
        self.x0 = x0
        # ---- 头、脖子
        hd = np.concatenate([parts[k] for k in HEADISH if k in parts]) if any(k in parts for k in HEADISH) else np.zeros(0, int)
        head_only = parts.get("head", np.zeros(0, int))
        if len(head_only) > 30 or len(hd) > 60:
            src = head_only if len(head_only) > 30 else hd
            hb = float(np.percentile(P[src, 1], 1))
            if "neck" in parts and len(parts["neck"]) > 10:
                nk = P[parts["neck"]]
                yn = float(nk[:, 1].min() + 0.35 * (nk[:, 1].max() - nk[:, 1].min()))
                xn = float(np.median(nk[:, 0]))
            else:
                yn, xn = hb - 0.03 * H, float(np.median(P[src, 0]))
            top = float(P[hd if len(hd) else src, 1].max())
            J["neck"] = np.array([xn, yn, self.zat(xn, yn)])
            J["head"] = np.array([xn, hb + 0.015 * H, self.zat(xn, hb + 0.05 * H, mask=None)])
            J["headTop"] = np.array([xn, top, J["head"][2]])
            self.how["head"] = "部件"
        else:
            lo, hi = int(0.45 * self.ny), int(0.95 * self.ny)
            ws = []
            for r in range(lo, hi):
                q = self.central(r, x0)
                ws.append((q[1] - q[0] + 1) if q else 0)
            ws = np.convolve(np.array(ws, float), np.ones(5) / 5, mode="same")
            k = int(np.argmin(ws[2:-2])) + 2 if len(ws) > 6 else 0
            # 最细的地方上面要比它宽（那是头）；不然按比例估
            above = ws[k + 2:] if k + 2 < len(ws) else np.zeros(0)
            if len(above) and above.max() > ws[k] * 1.15 and ws[k] > 0:
                rn = lo + k
                self.how["head"] = "剪影"
            else:
                rn = int(0.82 * self.ny)
                self.warn.append("没找到脖子（从正面看头和身子一样宽），按比例估的；不准的话把头部物体的名字改成带「头」的")
                self.how["head"] = "估计"
            q = self.central(rn, x0)
            xn = self.xw((q[0] + q[1]) / 2) if q else x0
            yn = (rn + 0.5) * self.c
            J["neck"] = np.array([xn, yn - 0.03 * H, self.zat(xn, yn)])
            J["head"] = np.array([xn, yn + 0.015 * H, self.zat(xn, yn + 0.05 * H)])
            J["headTop"] = np.array([xn, H, J["head"][2]])
        yn = J["neck"][1]
        # ---- 腿、裆部
        legs = {}
        for s in (1, -1):
            k = []
            for lab in ("leg", "foot"):
                if lab in parts:
                    idx = parts[lab]
                    k.append(idx[self.side[idx] == s])
            k = np.concatenate(k) if k else np.zeros(0, int)
            if len(k) > 30:
                legs[s] = k
        if len(legs) == 2:
            leg_idx = np.concatenate(list(legs.values()))
            lp = P[parts["leg"]] if "leg" in parts and len(parts["leg"]) > 30 else P[leg_idx]
            yc = float(np.percentile(lp[:, 1], 98))
            self.how["legs"] = "部件"
        else:
            yc = None
            top_split = None
            for r in range(1, int(0.6 * self.ny)):
                q = [x for x in _runs(self.occ[r]) if abs(self.xw((x[0] + x[1]) / 2) - x0) < 0.3 * H]
                if len(q) >= 2:
                    top_split = r
                elif top_split is not None and r - top_split > 2:
                    break
            if top_split and top_split > 0.06 * self.ny:
                yc = (top_split + 0.5) * self.c
                self.how["legs"] = "剪影"
            else:
                yc = 0.42 * yn
                self.how["legs"] = "估计"
                self.warn.append("没看到分开的两条腿（长裙、袍子？），腿按比例估的（站着不动，影响不大）")
        yc = min(yc, yn - 0.15 * H)
        for name, f in (("hips", 0.06), ("spine", 0.4), ("chest", 0.75)):
            y = yc + f * (yn - yc)
            q = self.central(min(self.ny - 1, int(y / self.c)), x0)
            xm = self.xw((q[0] + q[1]) / 2) if q else x0
            J[name] = np.array([xm, y, self.zat(xm, y)])
        for s, nm in ((1, "L"), (-1, "R")):
            if s in legs:
                lp = P[legs[s]]
                yb = float(lp[:, 1].min())
                top = lp[lp[:, 1] > np.percentile(lp[:, 1], 85)]
                bot = lp[lp[:, 1] < yb + 0.12 * (yc - yb + 1e-6)]
                hx, ax = float(np.median(top[:, 0])), float(np.median(bot[:, 0]))
                foot = P[parts["foot"][self.side[parts["foot"]] == s]] if "foot" in parts else np.zeros((0, 3))
                ya = float(foot[:, 1].max()) if len(foot) > 20 else yb + 0.22 * (yc - yb)
                toe_z = float((foot if len(foot) > 20 else bot)[:, 2].max())
            else:
                m = (P[:, 1] < yc) & ((P[:, 0] - x0) * s > 0)
                lp = P[m] if m.sum() > 20 else P[P[:, 1] < yc + 0.05 * H]
                yb = float(lp[:, 1].min()) if len(lp) else 0.0
                hx = ax = float(np.median(lp[:, 0])) if len(lp) else x0 + s * 0.06 * H
                ya = yb + 0.22 * (yc - yb)
                toe_z = float(lp[lp[:, 1] < yb + 0.05 * H, 2].max()) if (lp[:, 1] < yb + 0.05 * H).any() else 0.08
            yh = yc + 0.02 * H if s not in legs else yc - 0.02 * H
            J["hip_" + nm] = np.array([hx, yh, self.zat(hx, yh)])
            J["ankle_" + nm] = np.array([ax, ya, self.zat(ax, ya)])
            J["knee_" + nm] = (J["hip_" + nm] + J["ankle_" + nm]) / 2
            J["knee_" + nm][2] = self.zat(J["knee_" + nm][0], J["knee_" + nm][1])
            J["toe_" + nm] = np.array([ax, yb + 0.02 * H, toe_z])
        # ---- 胳膊
        tq = self.central(min(self.ny - 1, int((yc + 0.5 * (yn - yc)) / self.c)), x0)
        torso_half = (self.xw(tq[1]) - self.xw(tq[0])) / 2 if tq else 0.12 * H
        for s, nm in ((1, "L"), (-1, "R")):
            arm = parts.get("arm", np.zeros(0, int))
            hand = parts.get("hand", np.zeros(0, int))
            arm = arm[self.side[arm] == s]
            hand = hand[self.side[hand] == s]
            if len(arm) + len(hand) > 40:
                self._arm_from_parts(J, s, nm, P[arm] if len(arm) else None, P[hand] if len(hand) else None)
                self.how["arm_" + nm] = "部件"
            elif not (self.mesh is not None and self._arm_from_slices(J, s, nm, x0, yc, yn)) and not self._arm_from_silhouette(J, s, nm, x0, yc, yn, torso_half):
                self._arm_guess(J, s, nm, x0, yc, yn, torso_half)
        return J

    def _arm_from_parts(self, J, s, nm, A, Hd):
        H = self.H
        pts = np.concatenate([x for x in (A, Hd) if x is not None])
        neck = J["neck"]
        c = pts.mean(0)
        d = np.linalg.svd(pts - c, full_matrices=False)[2][0]
        t = (pts - c) @ d
        e1, e2 = c + d * t.min(), c + d * t.max()
        # 离脖子近的一头是肩膀
        if np.linalg.norm(e1 - neck) > np.linalg.norm(e2 - neck):
            e1, e2, d = e2, e1, -d
        tt = (pts - c) @ d
        # 胳膊粗细：垂直于轴的半径
        rad = float(np.median(np.linalg.norm((pts - c) - np.outer(tt, d), axis=1))) if A is not None else 0.03 * H
        sh = e1 + d * min(rad, 0.3 * np.linalg.norm(e2 - e1))
        sh[2] = c[2] if A is None else float(np.median(A[:, 2]))
        if Hd is not None and len(Hd) > 20:
            th = (Hd - sh) @ d
            tip = sh + d * th.max()
            wr = sh + d * max(th.min(), 0.55 * th.max())
        else:
            tip = e2
            wr = sh + (tip - sh) * 0.73
        el = sh + (wr - sh) * 0.507
        J["shoulder_" + nm], J["elbow_" + nm], J["wrist_" + nm], J["handTip_" + nm] = sh, el, wr, tip

    def _arm_from_slices(self, J, s, nm, x0, yc, yn):
        """一层层横切：身子那圈旁边单独的小圈是胳膊（头发垂在后面的不算）；从上往下连成一条，就是胳膊的中线"""
        pos, tri = self.mesh
        H = self.H
        lv = np.arange(yn - 0.03 * H, max(yc - 0.12 * H, 0.2 * H), -0.012 * H)
        chain = []
        miss = 0
        for h in lv:
            loops = slice_loops(pos, tri, h)
            if not loops:
                continue
            info = [(L, L.mean(0), L.max(0) - L.min(0)) for L in loops if len(L) >= 4]
            if not info:
                continue
            # 身子那圈：包着中线、最大的
            body = max(info, key=lambda q: (q[0][:, 0].min() - 0.01 <= x0 <= q[0][:, 0].max() + 0.01, len(q[0])))
            bz, bd = body[1][2], max(body[2][2], 1e-6)
            cand = [q for q in info if q is not body and (q[1][0] - x0) * s > 0 and q[2][0] < 0.14 * H and q[2][2] < 0.16 * H
                    and q[1][2] > bz - 0.35 * bd                                  # 不是垂在背后的头发
                    and (q[1][0] - x0) * s > 0.04 * H]
            if chain and cand:
                last = chain[-1][1]
                cand = [q for q in cand if np.linalg.norm(q[1][[0, 2]] - last[[0, 2]]) < 0.08 * H] or []
            if cand:
                q = max(cand, key=lambda q: len(q[0]))
                chain.append((h, q[1], q[2]))
                miss = 0
            elif chain:
                miss += 1
                if miss > 2:
                    break
        if len(chain) < 6:
            return False
        ys = np.array([c[0] for c in chain])
        C = np.array([c[1] for c in chain])
        C[:, 1] = ys
        dia = float(np.median([max(c[2][0], c[2][2]) for c in chain]))
        top, bot = C[0], C[-1]
        d = C[-1] - C[0]
        if np.linalg.norm(d) < 1e-6:
            return False
        d /= np.linalg.norm(d)
        # 肩膀一般在脖子下面一点；分出来的最上面一截要是低得多（大臂整段贴着身子，从手肘往下才分得开）：顺着胳膊往上接到肩膀那么高
        ys = yn - 0.035 * H
        joined = top[1] < ys - 0.07 * H
        if joined and d[1] < -0.3:
            sh = top + (-d) * ((ys - top[1]) / (-d[1]))
            # 肩膀不会比身子还靠外太多、也不会跑进身子中间
            sh[0] = x0 + s * float(np.clip((sh[0] - x0) * s, 0.06 * H, 0.16 * H))
            sh[1] = ys
            d = bot - sh
            d /= np.linalg.norm(d)
        else:
            sh = top + np.array([0, min(0.6 * dia, yn - 0.02 * H - top[1]), 0])
            sh[1] = min(sh[1], yn - 0.02 * H)
        # 胳膊（到指尖）一般是身高的 0.36 左右；量到的比这短（手碰着身子、裙子，下面分不出来了）就按这个长度往下接
        L_meas = float(np.linalg.norm(bot - sh)) + 0.5 * dia
        L = max(L_meas, 0.34 * H)
        tip = sh + d * L
        self._chain(J, nm, sh, tip)
        self.how["arm_" + nm] = "横切" + ("（大臂贴着身子，往上接到肩膀）" if joined else "") + ("" if L_meas >= 0.34 * H else "（手碰着身子，按比例接上）")
        return True

    def _arm_from_silhouette(self, J, s, nm, x0, yc, yn, torso_half):
        """身子旁边单独的那块（从正面看和身子之间有缝）"""
        H, c = self.H, self.c
        r0, r1 = max(0, int((yc - 0.15 * H) / c)), min(self.ny - 1, int(yn / c))
        mask_rows = {}
        widths = []
        for r in range(r0, r1):
            q = self.central(r, x0)
            if not q:
                continue
            side = [x for x in _runs(self.occ[r]) if x != q and ((x[0] + x[1]) / 2 - (q[0] + q[1]) / 2) * s > 0]
            if side:
                x = min(side, key=lambda x: abs((x[0] + x[1]) / 2 - (q[1] if s > 0 else q[0])))
                mask_rows[r] = x
                widths.append(x[1] - x[0] + 1)
        if len(mask_rows) < 0.08 * self.ny:
            # 平举（T / A 字）：肩膀那么高的地方特别宽
            rs = int((yn - 0.08 * H) / c)
            q = self.central(max(0, rs), x0)
            if q and (self.xw(q[1]) - self.xw(q[0])) > 4.0 * torso_half:
                P = self.P
                m = ((P[:, 0] - x0) * s > torso_half * 1.25) & (P[:, 1] > yc) & (P[:, 1] < yn + 0.05 * H)
                if m.sum() > 50:
                    A = P[m]
                    tip = A[np.argmax(A[:, 0] * s)]
                    sh_y = float(np.median(A[np.abs(A[:, 0] - (x0 + s * torso_half * 1.3)) < 0.03 * H, 1])) if (np.abs(A[:, 0] - (x0 + s * torso_half * 1.3)) < 0.03 * H).any() else yn - 0.06 * H
                    sh = np.array([x0 + s * torso_half * 0.9, sh_y, self.zat(x0 + s * torso_half, sh_y)])
                    self._chain(J, nm, sh, tip)
                    self.how["arm_" + nm] = "剪影（平举）"
                    return True
            return False
        rows = sorted(mask_rows)
        arm_w = float(np.median(widths)) * c
        top_r = rows[-1]
        P = self.P
        sel = np.zeros(len(P), bool)
        for r in rows:
            a, b = mask_rows[r]
            sel |= (self.iy == r) & (self.ix >= a) & (self.ix <= b)
        A = P[sel]
        if len(A) < 20:
            return False
        tip = A[np.argmin(A[:, 1])]
        top = A[A[:, 1] > A[:, 1].max() - 0.04 * H]
        sx = float(np.median(top[:, 0]))
        sy = min((top_r + 0.5) * c + 0.55 * arm_w, yn - 0.02 * H)
        sh = np.array([sx, sy, float(np.median(top[:, 2]))])
        self._chain(J, nm, sh, tip, zs=A)
        self.how["arm_" + nm] = "剪影"
        return True

    def _chain(self, J, nm, sh, tip, zs=None):
        tip = np.array(tip, float)
        if zs is not None and len(zs):
            tip[2] = float(np.median(zs[zs[:, 1] < zs[:, 1].min() + 0.05 * self.H, 2])) if (zs[:, 1] < zs[:, 1].min() + 0.05 * self.H).any() else tip[2]
        J["shoulder_" + nm] = sh
        J["elbow_" + nm] = sh + (tip - sh) * 0.37
        J["wrist_" + nm] = sh + (tip - sh) * 0.73
        J["handTip_" + nm] = tip

    def _arm_guess(self, J, s, nm, x0, yc, yn, torso_half):
        H = self.H
        r = int((yc + 0.86 * (yn - yc)) / self.c)
        q = self.central(min(self.ny - 1, r), x0)
        outer = self.xw(q[1] if s > 0 else q[0]) if q else x0 + s * torso_half
        arm_w = 0.08 * H
        sh = np.array([outer - s * arm_w / 2, yc + 0.86 * (yn - yc), 0.0])
        sh[2] = self.zat(sh[0], sh[1])
        rq = self.central(int(yc / self.c), x0)
        ox = self.xw(rq[1] if s > 0 else rq[0]) if rq else outer
        tip = np.array([ox - s * arm_w / 2, yc - 0.02 * H, sh[2]])
        self._chain(J, nm, sh, tip)
        self.how["arm_" + nm] = "估计"
        self.warn.append(("左" if s > 0 else "右") + "胳膊和身子贴在一起，按比例估的；挥手不准的话，把胳膊、手的物体名字改成带「左臂」「右手」这样的，或者在 Blender 里把胳膊和身子分开一点")


def fix_order(J, warn):
    """关节的上下次序不对（找错了）就按比例理顺"""
    H = H_TARGET
    if not (J["hips"][1] < J["spine"][1] < J["chest"][1] < J["neck"][1] < J["head"][1] < J["headTop"][1]):
        y0, y1 = J["hips"][1], J["neck"][1]
        if y1 <= y0 + 0.1 * H:
            y0, y1 = 0.42 * H, 0.78 * H
            J["neck"][1] = y1
        J["spine"][1] = y0 + 0.4 * (y1 - y0)
        J["chest"][1] = y0 + 0.75 * (y1 - y0)
        J["head"][1] = max(J["head"][1], y1 + 0.03 * H)
        J["headTop"][1] = max(J["headTop"][1], J["head"][1] + 0.08 * H)
        warn.append("身子上的关节次序理顺过（找到的有点乱），动作可能不太准")
    for nm in ("L", "R"):
        if J["shoulder_" + nm][1] > J["neck"][1]:
            J["shoulder_" + nm][1] = J["neck"][1] - 0.02 * H


# ---------------------------------------------------------------- 蒙皮
def _arm_gate(pos, nor, J, nm, H=H_TARGET):
    """没名字的皮（一整块网格）里哪些是这条胳膊：离胳膊骨头不超过胳膊本身的粗细，而且表面朝外（背着骨头）。
    胳膊贴着裙子、身子的时候，裙子那块离骨头也近，但它的表面是朝另一边的——不会被胳膊带走"""
    segs = [(J["shoulder_" + nm], J["elbow_" + nm]), (J["elbow_" + nm], J["wrist_" + nm]), (J["wrist_" + nm], J["handTip_" + nm])]
    best = np.full(len(pos), np.inf)
    rad = np.zeros((len(pos), 3))
    tt = np.zeros(len(pos))
    which = np.zeros(len(pos), int)
    for k, (a, b) in enumerate(segs):
        ab = b - a
        L2 = max(float(ab @ ab), 1e-12)
        t = np.clip((pos - a) @ ab / L2, 0, 1)
        c = a + t[:, None] * ab
        v = pos - c
        d = np.linalg.norm(v, axis=1)
        m = d < best
        best[m], rad[m], tt[m], which[m] = d[m], v[m], t[m], k
    rad /= np.maximum(best[:, None], 1e-9)
    nn = nor / np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    dot = (rad * nn).sum(1)
    # 胳膊多粗：大臂、小臂中段朝外的皮离骨头的距离
    m = (which < 2) & (tt > 0.15) & (tt < 0.85) & (dot > 0.7) & (best < 0.08 * H)
    r = float(np.median(best[m])) if m.sum() > 20 else 0.035 * H
    r = float(np.clip(r, 0.012 * H, 0.045 * H))   # 胳膊不会比这粗（量错了也不至于把一大片裙子划进来）
    ok = (best < max(1.6 * r, r + 0.012 * H)) & ((dot > -0.1) | (best < 0.5 * r))
    return ok, r


def skin(pos, vlab, vside, J, group_w=None, nor=None):
    """每个顶点跟哪几根骨头动（最多 4 根）。group_w：(N, 17) 本来刷好的权重（行和为 0 的照算）"""
    n = len(pos)
    K = len(NAMES)
    D = np.full((n, K), np.inf)
    for k, nm in enumerate(NAMES):
        D[:, k] = _seg_dist(pos, J[nm], J[SEG[nm]])
    allow = np.ones((n, K), bool)
    ix = {nm: k for k, nm in enumerate(NAMES)}
    arm_k = {1: [ix["shoulder_L"], ix["elbow_L"], ix["wrist_L"]], -1: [ix["shoulder_R"], ix["elbow_R"], ix["wrist_R"]]}
    leg_k = {1: [ix["hip_L"], ix["knee_L"], ix["ankle_L"]], -1: [ix["hip_R"], ix["knee_R"], ix["ankle_R"]]}
    body_k = [ix["hips"], ix["spine"], ix["chest"], ix["neck"]]

    def only(m, ks):
        a = np.zeros(K, bool)
        a[ks] = True
        allow[m] = a

    for lab in HEADISH:
        only(vlab == lab, [ix["head"]])
    only(vlab == "neck", [ix["neck"], ix["head"]])
    for s in (1, -1):
        only((vlab == "arm") & (vside == s), arm_k[s])
        only((vlab == "hand") & (vside == s), [arm_k[s][2], arm_k[s][1]])
        only((vlab == "leg") & (vside == s), leg_k[s])
        only((vlab == "foot") & (vside == s), [leg_k[s][2]])
    only(vlab == "torso", body_k + [ix["hip_L"], ix["hip_R"]])
    # 没名字的：胳膊只管胳膊粗细以内、表面朝外的皮（有法线时）；不然按位置：肩膀以外的；腿只管裆部以下的
    un = vlab == ""
    for s in (1, -1):
        nm = "L" if s > 0 else "R"
        if nor is not None:
            ok, _ = _arm_gate(pos, nor, J, nm)
            bad = un & (~ok | ((pos[:, 0] - J["chest"][0]) * s < 0))
        else:
            inner = (pos[:, 0] - J["chest"][0]) * s < (abs(J["shoulder_" + nm][0] - J["chest"][0]) * 0.8)
            low_arm = pos[:, 1] < J["shoulder_" + nm][1] - 0.25 * abs(J["shoulder_" + nm][1] - J["hips"][1])
            bad = un & (inner & low_arm | ((pos[:, 0] - J["chest"][0]) * s < 0))
        allow[np.ix_(bad, arm_k[s])] = False
        allow[np.ix_(un & ((pos[:, 0] - J["hips"][0]) * s < -0.01), leg_k[s])] = False
    allow[np.ix_(un & (pos[:, 1] > J["hips"][1] + 0.03), leg_k[1] + leg_k[-1])] = False
    # 头上的（脖子以上、离头近）只跟头和脖子
    allow[np.ix_(un & (pos[:, 1] > J["head"][1]), [k for k in range(K) if k not in (ix["head"], ix["neck"])])] = False
    none = ~allow.any(1)
    allow[none] = True
    Dm = np.where(allow, D, np.inf)
    d0 = Dm.min(1, keepdims=True)
    W = np.where(np.isfinite(Dm), (np.maximum(d0, 1e-4) / np.maximum(Dm, 1e-4)) ** 8, 0.0)
    W[W < 0.02] = 0
    if group_w is not None:
        g = group_w.sum(1) > 1e-6
        W[g] = group_w[g]
    order = np.argsort(-W, axis=1)[:, :4]
    w4 = np.take_along_axis(W, order, 1)
    w4 = w4 / np.maximum(w4.sum(1, keepdims=True), 1e-9)
    return order.astype(np.uint16), w4.astype(np.float32)


# ---------------------------------------------------------------- 平举（T / A 字）的胳膊放下来
def _rot(a, b):
    a, b = a / np.linalg.norm(a), b / np.linalg.norm(b)
    v, c = np.cross(a, b), float(a @ b)
    if np.linalg.norm(v) < 1e-9:
        return np.eye(3)
    K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + K + K @ K * (1 / (1 + c))


def relax_arms(pos, nor, jidx, w, J, warn):
    """动作引擎站着不动时胳膊保持做模型时的样子：做成平举的，站着就一直平举。按权重把胳膊绕肩膀转下来（垂在身子两边），再绑"""
    ix = {n: k for k, n in enumerate(NAMES)}
    turned = []
    for s, nm in ((1, "L"), (-1, "R")):
        S = J["shoulder_" + nm]
        v = J["handTip_" + nm] - S
        if np.linalg.norm(v) < 1e-6:
            continue
        tgt = np.array([s * 0.22, -1.0, 0.04])
        ang = math.degrees(math.acos(np.clip(v @ tgt / np.linalg.norm(v) / np.linalg.norm(tgt), -1, 1)))
        if ang < 30:
            continue
        R = _rot(v, tgt)
        ks = [ix["shoulder_" + nm], ix["elbow_" + nm], ix["wrist_" + nm]]
        a = np.zeros(len(pos))
        for k in ks:
            a += (w * (jidx == k)).sum(1)
        a = np.clip(a, 0, 1)[:, None]
        pos[:] = a * ((pos - S) @ R.T + S) + (1 - a) * pos
        nor[:] = a * (nor @ R.T) + (1 - a) * nor
        for k in ("elbow_", "wrist_", "handTip_"):
            J[k + nm] = (J[k + nm] - S) @ R.T + S
        turned.append("左" if s > 0 else "右")
    if turned:
        warn.append("、".join(turned) + "胳膊做的时候是抬起来的，导入时放下来垂在身子两边了（站着不动时自然些）")
    return pos, nor


# ---------------------------------------------------------------- 眨眼、说话（形变）
def morphs(pos, vlab, vobj):
    blink = np.zeros_like(pos)
    talk = np.zeros_like(pos)
    has = []
    for o in np.unique(vobj[vlab == "eye"]):
        m = (vobj == o) & (vlab == "eye")
        p = pos[m]
        lo, hi = p[:, 1].min(), p[:, 1].max()
        cy = lo + 0.35 * (hi - lo)
        tgt = cy + (p[:, 1] - cy) * 0.08
        blink[m, 1] = tgt - p[:, 1]
        # 眼睛往里收一点点，免得压扁后露在脸外面
        blink[m, 2] = -(p[:, 2] - p[:, 2].min()) * 0.3
    if (vlab == "eye").any():
        has.append("blink")
    m = vlab == "mouth"
    if m.any():
        p = pos[m]
        top = p[:, 1].max()
        h = max(top - p[:, 1].min(), 0.004)
        cx = p[:, 0].mean()
        talk[m, 1] = -(top - p[:, 1]) * 1.6 - 0.25 * h
        talk[m, 0] = (p[:, 0] - cx) * -0.12
        has.append("talk")
    return blink, talk, has


# ---------------------------------------------------------------- 写 glb
class _Builder:
    def __init__(self):
        self.bin = bytearray()
        self.views, self.accessors = [], []

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        off = len(self.bin)
        self.bin += data
        v = {"buffer": 0, "byteOffset": off, "byteLength": len(data)}
        if target:
            v["target"] = target
        self.views.append(v)
        return len(self.views) - 1

    def accessor(self, arr, ctype, typ, target=None, minmax=False):
        arr = np.ascontiguousarray(arr)
        a = {"bufferView": self.view(arr.tobytes(), target), "componentType": ctype, "count": int(len(arr)), "type": typ}
        if minmax:
            a["min"] = [float(x) for x in arr.min(0)]
            a["max"] = [float(x) for x in arr.max(0)]
        self.accessors.append(a)
        return len(self.accessors) - 1


def write_glb(pos, nor, uv, idx, fmat, mats, J, jidx, w, morph=None, extras=None, name="LaoAvatar"):
    B = _Builder()
    attrs = {"POSITION": B.accessor(pos.astype(np.float32), 5126, "VEC3", 34962, minmax=True), "NORMAL": B.accessor(nor.astype(np.float32), 5126, "VEC3", 34962),
             "TEXCOORD_0": B.accessor(uv.astype(np.float32), 5126, "VEC2", 34962),
             "JOINTS_0": B.accessor(jidx.astype(np.uint16), 5123, "VEC4", 34962), "WEIGHTS_0": B.accessor(w.astype(np.float32), 5126, "VEC4", 34962)}
    targets, tnames = [], []
    if morph:
        for k, d in morph:
            targets.append({"POSITION": B.accessor(d.astype(np.float32), 5126, "VEC3", 34962, minmax=True)})
            tnames.append(k)
    js = {"asset": {"version": "2.0", "generator": "laolao blender_avatar"}, "scene": 0, "scenes": [{"nodes": [0]}], "nodes": [], "meshes": [], "materials": [], "textures": [], "images": [],
          "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}]}
    prims = []
    for mi, m in enumerate(mats):
        sel = idx[fmat == mi]
        if len(sel) == 0:
            continue
        mat = {"name": m.get("name") or "mat%d" % mi, "pbrMetallicRoughness": {"baseColorFactor": [float(c) for c in m.get("color", [0.8, 0.8, 0.8, 1])], "metallicFactor": 0.0, "roughnessFactor": float(m.get("roughness", 0.6))}, "doubleSided": True}
        if m.get("alpha", 1.0) < 0.99:
            mat["alphaMode"] = "BLEND"
        if m.get("emission"):
            mat["emissiveFactor"] = [float(c) for c in m["emission"][:3]]
        if m.get("image"):
            iv = B.view(bytes(m["image"]))
            js["images"].append({"bufferView": iv, "mimeType": m.get("mime") or "image/png"})
            js["textures"].append({"sampler": 0, "source": len(js["images"]) - 1})
            mat["pbrMetallicRoughness"]["baseColorTexture"] = {"index": len(js["textures"]) - 1}
        js["materials"].append(mat)
        pr = {"attributes": attrs, "indices": B.accessor(sel.astype(np.uint32).reshape(-1), 5125, "SCALAR", 34963), "material": len(js["materials"]) - 1}
        if targets:
            pr["targets"] = targets
        prims.append(pr)
    mesh = {"name": name + "Mesh", "primitives": prims}
    if targets:
        mesh["weights"] = [0.0] * len(targets)
        mesh["extras"] = {"targetNames": tnames}
    js["meshes"].append(mesh)
    root = {"name": name, "children": [1]}
    js["nodes"] = [root, {"name": name + "Body", "mesh": 0, "skin": 0}]
    first = 2
    par = {n: p for n, p in JOINTS}
    for n in NAMES:
        p = np.asarray(J[n], float)
        pp = np.asarray(J[par[n]], float) if par[n] else np.zeros(3)
        js["nodes"].append({"name": n, "translation": [float(x) for x in (p - pp)]})
    for k, n in enumerate(NAMES):
        if par[n]:
            js["nodes"][first + NAMES.index(par[n])].setdefault("children", []).append(first + k)
        else:
            root["children"].append(first + k)
    ibm = np.zeros((len(NAMES), 16), np.float32)
    for k, n in enumerate(NAMES):
        m = np.eye(4)
        m[:3, 3] = -np.asarray(J[n], float)
        ibm[k] = m.T.reshape(-1)
    js["skins"] = [{"name": name + "Skin", "joints": list(range(first, first + len(NAMES))), "inverseBindMatrices": B.accessor(ibm, 5126, "MAT4")}]
    if not js["images"]:
        for k in ("images", "textures", "samplers"):
            js.pop(k)
    if extras:
        js["extras"] = extras
    js["bufferViews"], js["accessors"] = B.views, B.accessors
    while len(B.bin) % 4:
        B.bin.append(0)
    js["buffers"] = [{"byteLength": len(B.bin)}]
    jb = json.dumps(js, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    while len(jb) % 4:
        jb += b" "
    total = 12 + 8 + len(jb) + 8 + len(B.bin)
    return struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(jb), 0x4E4F534A) + jb + struct.pack("<II", len(B.bin), 0x004E4942) + bytes(B.bin)


# ---------------------------------------------------------------- 检查图：正面剪影按骨头上色，关节红点、骨头连线
_PAL = np.array([[230, 159, 0], [86, 180, 233], [0, 158, 115], [240, 228, 66], [0, 114, 178], [213, 94, 0], [204, 121, 167], [120, 120, 120],
                 [150, 90, 200], [60, 200, 160], [200, 60, 80], [100, 160, 40], [40, 100, 200], [250, 140, 120], [160, 200, 250], [200, 170, 60], [90, 60, 40]], np.uint8)


def png(img):
    h, w = img.shape[:2]
    raw = b"".join(b"\x00" + img[y].tobytes() for y in range(h))
    ch = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)) + ch(b"IDAT", zlib.compress(raw, 6)) + ch(b"IEND", b"")


def preview(P, bone, J, size=420):
    lo, hi = P[:, :2].min(0), P[:, :2].max(0)
    sc = (size - 40) / max(hi[1] - lo[1], hi[0] - lo[0], 1e-6)
    W = int((hi[0] - lo[0]) * sc) + 40
    img = np.full((size, W, 3), 250, np.uint8)
    zb = np.full((size, W), -1e9)
    X = ((P[:, 0] - lo[0]) * sc + 20).astype(int)
    Y = (size - 20 - (P[:, 1] - lo[1]) * sc).astype(int)
    ok = (X >= 0) & (X < W) & (Y >= 0) & (Y < size)
    order = np.argsort(P[:, 2])
    for i in order[ok[order]]:
        img[Y[i], X[i]] = _PAL[bone[i] % len(_PAL)]
    for d in ((0, 1), (1, 0), (1, 1)):
        pass
    to = lambda p: (int((p[0] - lo[0]) * sc + 20), int(size - 20 - (p[1] - lo[1]) * sc))

    def line(a, b, col):
        (x0, y0), (x1, y1) = to(a), to(b)
        n = max(abs(x1 - x0), abs(y1 - y0), 1)
        for t in np.linspace(0, 1, n + 1):
            x, y = int(round(x0 + (x1 - x0) * t)), int(round(y0 + (y1 - y0) * t))
            img[max(0, y - 1): y + 1, max(0, x - 1): x + 1] = col

    for n, p in JOINTS:
        if p:
            line(J[p], J[n], (30, 30, 30))
    for n in NAMES:
        line(J[n], J[SEG[n]], (30, 30, 30))
    for n in list(NAMES) + list(EXTRA):
        x, y = to(J[n])
        img[max(0, y - 3): y + 4, max(0, x - 3): x + 4] = (220, 30, 30)
    return png(img)


# ---------------------------------------------------------------- 自动摆正：站起来、脸朝前
def _skin(col):
    r, g, b = col[:, 0], col[:, 1], col[:, 2]
    return (r > 0.3) & (r >= g) & (g >= b * 0.85) & (r - b > 0.05) & (r - b < 0.55)


def _count_blobs(P2, n=48):
    """二维点（已缩到 0..1）连成几块（数腿用）。格子按点的多少定粗细；太小的碎块不算"""
    if len(P2) < 10:
        return 0
    n = int(np.clip(math.sqrt(len(P2)) / 2.5, 8, n))
    g = np.zeros((n + 2, n + 2), bool)   # 四周留一圈空（roll 会从一边绕到另一边，把左右两只脚连成一块）
    ij = np.clip((P2 * (n - 1)).astype(int), 0, n - 1) + 1
    g[ij[:, 0], ij[:, 1]] = True
    g = g | np.roll(g, 1, 0) | np.roll(g, 1, 1)
    n = n + 2
    seen = np.zeros_like(g)
    sizes = []
    for i, j in zip(*np.nonzero(g)):
        if seen[i, j]:
            continue
        st = [(i, j)]
        seen[i, j] = True
        c = 0
        while st:
            a, b = st.pop()
            c += 1
            for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                x, y = a + da, b + db
                if 0 <= x < n and 0 <= y < n and g[x, y] and not seen[x, y]:
                    seen[x, y] = True
                    st.append((x, y))
        sizes.append(c)
    tot = sum(sizes)
    return sum(1 for c in sizes if c >= max(3, 0.08 * tot))


def _rot_y(f):
    """绕竖轴转，把水平方向 f 转到 +z"""
    ang = math.atan2(f[0], f[2])
    c, s_ = math.cos(-ang), math.sin(-ang)
    return np.array([[c, 0, s_], [0, 1, 0], [-s_, 0, c]])


def auto_orient(pos, col=None):
    """人物躺着、侧着、背对着都摆正：返回 (3x3 旋转, 说明)。
    · 哪边朝上：最长的方向是身高；两头里分成两块的（两条腿）是下面
    · 哪边是左右：胸口到大腿这一段（带着胳膊）最宽的方向是左右
    · 哪边是前面：头上前面是脸（皮肤色）、后面是头发；脚尖朝前"""
    R = np.eye(3)
    notes = []
    P = pos - pos.mean(0)
    ext = P.max(0) - P.min(0)
    # ---- 站起来
    if ext[1] < 0.75 * max(ext[0], ext[2]):
        ax = 0 if ext[0] >= ext[2] else 2
        lo_, hi_ = P[:, ax].min(), P[:, ax].max()
        L = hi_ - lo_
        other = [i for i in range(3) if i != ax]

        def blobs(m):
            Q = P[m][:, other]
            Q = (Q - Q.min(0)) / max(float((Q.max(0) - Q.min(0)).max()), 1e-9)
            return _count_blobs(Q)
        low, high = blobs(P[:, ax] < lo_ + 0.08 * L), blobs(P[:, ax] > hi_ - 0.08 * L)
        up = np.zeros(3)
        up[ax] = -1.0 if low < high else 1.0      # 两块的那头是脚
        v = np.cross(up, [0, 1, 0])
        sn, cs = np.linalg.norm(v), float(up @ [0, 1, 0])
        K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]]) / max(sn, 1e-9)
        R0 = np.eye(3) + sn * K + (1 - cs) * K @ K
        R = R0 @ R
        P = P @ R0.T
        notes.append("原来是躺着的，扶起来了")
    # ---- 脸朝前
    y0, H = P[:, 1].min(), P[:, 1].max() - P[:, 1].min()
    band = (P[:, 1] > y0 + 0.45 * H) & (P[:, 1] < y0 + 0.85 * H)
    X = P[band][:, [0, 2]]
    if len(X) < 20:
        return R, notes
    X = X - X.mean(0)
    w, V = np.linalg.eigh(np.cov(X.T))
    lat = V[:, 1]   # 最宽的方向是左右
    ratio = math.sqrt(max(w[1], 1e-12) / max(w[0], 1e-12))
    cand = np.array([-lat[1], 0.0, lat[0]])   # 和左右垂直的水平方向：前或者后
    cand /= np.linalg.norm(cand)

    def cue(f):
        sc = 0.0
        t = P @ f
        feet = P[:, 1] < y0 + 0.05 * H
        ankle = (P[:, 1] > y0 + 0.07 * H) & (P[:, 1] < y0 + 0.16 * H)
        if feet.sum() > 10 and ankle.sum() > 10:
            sc += float(np.clip((t[feet].mean() - t[ankle].mean()) / (0.015 * H), -1, 1))
        if col is not None:
            hd = P[:, 1] > y0 + 0.84 * H
            if hd.sum() > 30:
                # 只看最外面那一层（看得见的）：头发下面包着的头皮、脸上贴的眼睛嘴巴不算——
                #   绕竖轴分成一格一格（角度 × 高度），每格只留离中心最远的那个点
                Q, C = P[hd], col[hd]
                cx, cz = Q[:, 0].mean(), Q[:, 2].mean()
                ang = np.arctan2(Q[:, 0] - cx, Q[:, 2] - cz)
                rad = np.hypot(Q[:, 0] - cx, Q[:, 2] - cz)
                ia = ((ang + math.pi) / (2 * math.pi) * 48).astype(int) % 48
                iy = np.clip(((Q[:, 1] - Q[:, 1].min()) / max(float(np.ptp(Q[:, 1])), 1e-9) * 12).astype(int), 0, 11)
                cell = ia * 12 + iy
                order = np.lexsort((-rad, cell))
                first = order[np.r_[True, cell[order][1:] != cell[order][:-1]]]
                d = np.cos(ang[first] - math.atan2(f[0], f[2]))
                sk = _skin(C[first])
                fr, bk = d > 0.5, d < -0.5
                if fr.sum() > 3 and bk.sum() > 3:
                    sc += 2.0 * float(sk[fr].mean() - sk[bk].mean())
        return sc
    if ratio < 1.08:
        notes.append("看不出左右（身子前后和左右一样宽），没转方向；不对的话在 Blender 里把人转成面朝 -Y 再导")
        return R, notes
    sc = cue(cand)
    if abs(sc) < 0.15:
        f = cand if cand[2] >= 0 else -cand   # 看不出前后：按离原来正面近的
        notes.append("看不出哪面是脸，按原来的朝向猜的；转反了就在 Blender 里把人转成面朝 -Y 再导")
    else:
        f = cand if sc > 0 else -cand
    ang = math.degrees(math.atan2(f[0], f[2]))
    snap = round(ang / 90) * 90
    if abs(ang - snap) < 12:
        a_ = math.radians(snap)
        f = np.array([math.sin(a_), 0.0, math.cos(a_)])
        ang = snap
    if abs(ang) > 3:
        R = _rot_y(f) @ R
        side = {90: "侧着（脸朝右边）", -90: "侧着（脸朝左边）", 180: "背对着", -180: "背对着"}.get(int(round(ang)), "斜着（转了 %d°）" % round(ang))
        notes.append("原来是%s，自动转成脸朝前了" % side)
    return R, notes


# ---------------------------------------------------------------- 主流程（不碰 bpy，测试里直接喂数据）
def build(objs, bones=None, parts=None, name="LaoAvatar", auto=True):
    """objs：[{name, path（上级的名字，认名字用）, pos (N,3) glTF 坐标, nor, uv（可以 None）, tri (M,3), mat (M,) 全局材质下标, groups（可以 None：{"names": [...], "w": (N,G)})}]
    bones：{名字: {head, tail, parent}}（glTF 坐标）或 None；parts：老师 / 模型指定的 {标签: [物体名]}
    返回 (glb bytes, report dict, 检查图 png bytes)"""
    if not objs:
        raise ValueError("没找到人物：在 Blender 里先选中人物（所有部件），再导入")
    warn = []
    pos = np.concatenate([o["pos"] for o in objs]).astype(np.float64)
    # 自动摆正（躺着的扶起来，侧着、背着的转成脸朝前）：头上的颜色（脸是皮肤色、后脑勺是头发）、脚尖朝哪
    col = None
    if all(o.get("col") is not None for o in objs):
        col = np.concatenate([o["col"] for o in objs]).astype(np.float64)
    else:
        mats0 = objs[0].get("materials") or [{}]
        cs = []
        for o in objs:
            vm = np.zeros(len(o["pos"]), np.int64)
            vm[o["tri"].reshape(-1)] = np.repeat(o["mat"], 3)
            cs.append(np.array([(mats0[k] if k < len(mats0) else {}).get("color", [0.8, 0.8, 0.8, 1])[:3] for k in range(len(mats0))])[np.clip(vm, 0, len(mats0) - 1)])
        col = np.concatenate(cs)
    R, fixed = auto_orient(pos, col)
    c0 = pos.mean(0)
    pos = (pos - c0) @ R.T
    for o in objs:
        o["nor"] = np.asarray(o["nor"], float) @ R.T
    if bones:
        bones = {k: {**b, "head": (np.asarray(b["head"], float) - c0) @ R.T, "tail": (np.asarray(b["tail"], float) - c0) @ R.T} for k, b in bones.items()}
    lo, hi = pos.min(0), pos.max(0)
    if hi[1] - lo[1] < 1e-6:
        raise ValueError("人物是平的（没有高度）")
    s = H_TARGET / (hi[1] - lo[1])
    off = np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2])
    tf = lambda p: (np.asarray(p, float) - off) * s
    pos = tf(pos)
    # 部位：老师指定的 > 物体名字（自己的，再看上级的）
    pmap = {}
    for lab, ns in (parts or {}).items():
        for n in (ns if isinstance(ns, (list, tuple)) else [ns]):
            pmap[str(n)] = lab
    vlab, vside, vobj, used = [], [], [], []
    base = 0
    for oi, o in enumerate(objs):
        n = len(o["pos"])
        lab = pmap.get(o["name"]) or label_of(o["name"])
        if not lab:
            for pn in o.get("path") or []:
                lab = pmap.get(pn) or label_of(pn)
                if lab:
                    break
        p = pos[base: base + n]
        cx = float(np.median(p[:, 0]))
        sd = 0
        if lab in LIMB:
            sd = (1 if cx > 0 else -1) if abs(cx) > 0.02 * H_TARGET else side_of_name(o["name"])
        lab_arr = np.full(n, lab or "", dtype=object)
        sd_arr = np.full(n, sd, int)
        if lab in LIMB and sd == 0:   # 一个物体里有两边（「两条胳膊」）：按左右分
            sd_arr = np.where(p[:, 0] >= 0, 1, -1)
        vlab.append(lab_arr)
        vside.append(sd_arr)
        vobj.append(np.full(n, oi))
        used.append({"name": o["name"], "part": lab or "", "side": ("左" if sd > 0 else "右" if sd < 0 else "")})
        base += n
    vlab, vside, vobj = np.concatenate(vlab).astype("<U12"), np.concatenate(vside), np.concatenate(vobj)
    tri = np.concatenate([o["tri"] + b for o, b in zip(objs, np.cumsum([0] + [len(o["pos"]) for o in objs])[:-1])]).astype(np.int64)
    fmat = np.concatenate([o["mat"] for o in objs]).astype(np.int64)
    # 名字认不出的：按形状认（每个物体一块；只有一个物体的话，按连在一起的几块分）
    if auto and (vlab == "").any():
        grp = vobj.copy()
        if len(objs) <= 2:
            grp = components(pos, tri) + vobj * 100000
        vlab, vside, auto = auto_labels(pos, vlab, vside, grp)
        for u in used:
            if not u["part"]:
                lab = vlab[vobj == used.index(u)]
                if len(lab) and (lab == lab[0]).all() and lab[0]:
                    u["part"], u["auto"] = lab[0], True
                    if lab[0] in LIMB:
                        sd = int(np.sign(np.median(vside[vobj == used.index(u)])))
                        u["side"] = "左" if sd > 0 else "右" if sd < 0 else ""
    # 找关节：先在表面撒点（每个点带着它那块皮的部位）
    SP, sk = sample_surface(pos, tri, 60000)
    vert_of = np.where(sk >= 0, tri[np.maximum(sk, 0), 0], np.arange(len(SP)) - (len(SP) - len(pos)))
    vert_of = np.clip(vert_of, 0, len(pos) - 1)
    wv = weld(pos)
    F = Finder(SP, vlab[vert_of], vside[vert_of], mesh=(_welded(pos, wv), wv[tri]))
    parts_pts = {}
    for lab in set(vlab.tolist()):
        if lab:
            parts_pts[lab] = np.nonzero(vlab[vert_of] == lab)[0]
    J = F.find(parts_pts)
    warn += F.warn
    how = dict(F.how)
    # 本来就有骨架：认得出的骨头位置最准，盖过上面找的
    owner = {}
    if bones:
        bt = {k: {"head": tf(b["head"]), "tail": tf(b["tail"]), "parent": b.get("parent")} for k, b in bones.items()}
        JB, owner = joints_from_bones(bt)
        got = [k for k in JB if k in J or k in EXTRA]
        for k in got:
            J[k] = np.array(JB[k], float)
        if got:
            how["bones"] = "骨架（%d 个关节）" % len([k for k in got if k in NAMES])
            for nm, zh in (("L", "左"), ("R", "右")):
                if all(k + "_" + nm in JB for k in ("shoulder", "elbow", "wrist")):
                    warn[:] = [x for x in warn if not x.startswith(zh + "胳膊")]
                    how["arm_" + nm] = "骨架"
            if all(k in JB for k in ("hip_L", "hip_R")):
                warn[:] = [x for x in warn if "腿" not in x]
            if "neck" in JB and "head" in JB:
                warn[:] = [x for x in warn if "脖子" not in x]
    for k in list(NAMES) + list(EXTRA):
        if k not in J:
            raise ValueError("少了关节 " + k)
        J[k] = np.asarray(J[k], float)
    fix_order(J, warn)
    # 本来刷好的权重：骨头 → 关节
    group_w = None
    if owner and all(o.get("groups") for o in objs):
        G = np.zeros((len(pos), len(NAMES)))
        b0 = 0
        for o in objs:
            g = o["groups"]
            for gi, gn in enumerate(g["names"]):
                j = owner.get(gn)
                if j in NAMES:
                    G[b0: b0 + len(o["pos"]), NAMES.index(j)] += g["w"][:, gi]
            b0 += len(o["pos"])
        if (G.sum(1) > 1e-6).mean() > 0.9:
            group_w = G
            how["weights"] = "用了原来刷好的权重"
    nor = np.concatenate([o["nor"] for o in objs]).astype(np.float64)
    jidx, w = skin(pos, vlab, vside, J, group_w, nor)
    pos, nor = relax_arms(pos, nor, jidx, w, J, warn)
    blink, talk, has = morphs(pos, vlab, vobj)
    morph = [(k, d * 1.0) for k, d in (("blink", blink), ("talk", talk)) if k in has]
    if "blink" not in has:
        warn.append("没认出眼睛（物体名字里带「眼」的）：不会眨眼")
    if "talk" not in has:
        warn.append("没认出嘴（物体名字里带「嘴」的）：说话时嘴不动")
    nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-9)
    uv = np.concatenate([o["uv"] if o.get("uv") is not None else np.zeros((len(o["pos"]), 2)) for o in objs])
    mats = objs[0].get("materials") or [{}]
    joints = [{"name": n, "parent": (NAMES.index(p) if p else -1), "pos": [float(x) for x in J[n]]} for n, p in JOINTS]
    extra = {k: [float(x) for x in J[k]] for k in EXTRA}
    lao = {"v": 1, "src": "blender", "fixed": fixed, "height": H_TARGET, "joints": joints, "extra": extra, "warn": warn, "parts": used[:200], "how": how,
           "landmarks": {"top": float(J["headTop"][1]), "neck": float(J["neck"][1]), "crotch": float(J["hips"][1])}}
    glb = write_glb(pos, nor, uv, tri, fmat, mats, J, jidx, w, morph=morph, extras={"lao": lao}, name=name)
    # 检查图：撒的点按跟哪根骨头动上色
    SP2, sk2 = sample_surface(pos, tri, 30000, seed=1)
    v2 = np.clip(np.where(sk2 >= 0, tri[np.maximum(sk2, 0), 0], np.arange(len(SP2)) - (len(SP2) - len(pos))), 0, len(pos) - 1)
    pv = preview(SP2, jidx[v2, 0], J)
    rep = {"fixed": fixed, "verts": int(len(pos)), "tris": int(len(tri)), "objects": len(objs), "parts": used[:60], "how": how, "warn": warn, "morphs": has,
           "joints": {k: [round(float(x), 3) for x in J[k]] for k in list(NAMES) + list(EXTRA)}, "size": len(glb)}
    return glb, rep, pv


# ---------------------------------------------------------------- Blender 那边：收集人物
def _to_gltf(M):   # Blender（Z 朝上，人面朝 -Y）→ glTF（Y 朝上，面朝 +Z）
    return np.stack([M[:, 0], M[:, 2], -M[:, 1]], 1)


def gather(bpy, names=None, collection=None, scenery_ok=False, max_tris=80000):
    """从 Blender 收集人物 → objs, bones, info"""
    import os
    scene = bpy.context.scene
    vl = bpy.context.view_layer
    GEO = ("MESH", "CURVE", "SURFACE", "FONT", "META")
    pick = []
    if names:
        for n in names:
            ob = bpy.data.objects.get(n)
            if ob is None:
                raise ValueError("Blender 里没有叫「%s」的物体" % n)
            pick.append(ob)
    elif collection:
        col = bpy.data.collections.get(collection)
        if col is None:
            raise ValueError("Blender 里没有叫「%s」的集合" % collection)
        pick = list(col.all_objects)
    else:
        pick = [o for o in bpy.context.selected_objects]
    how = "选中的" if pick and not names and not collection else "指定的" if pick else "场景里看得见的"
    # 连带子物体；选中的是骨架：它带的网格
    allp = set()

    def add(o):
        if o in allp:
            return
        allp.add(o)
        for c in o.children:
            add(c)

    for o in pick:
        add(o)
    if not pick:
        for o in scene.objects:
            if o.type in GEO and o.visible_get() and (scenery_ok or not SCENERY.search(o.name)):
                allp.add(o)
    for o in list(allp):
        if o.type == "ARMATURE":
            for c in scene.objects:
                if c.type in GEO and (c.parent == o or any(m.type == "ARMATURE" and m.object == o for m in getattr(c, "modifiers", []))):
                    allp.add(c)
    obs = [o for o in allp if o.type in GEO and o.visible_get()]
    if not pick:
        # 自动找的：去掉又扁又大的（地面）
        def dims(o):
            return [o.dimensions[i] * 1.0 for i in range(3)]
        if obs:
            zs = []
            for o in obs:
                M = np.array(o.matrix_world)
                bb = np.array([list(c) for c in o.bound_box], float) @ M[:3, :3].T + M[:3, 3]
                zs.append((float(bb[:, 2].min()), float(bb[:, 2].max())))
            H = max(z[1] for z in zs) - min(z[0] for z in zs)
            obs = [o for o, z in zip(obs, zs) if not (z[1] - z[0] < 0.02 * H and max(dims(o)[:2]) > 0.5 * H)]
    if not obs:
        raise ValueError("没找到人物：在 Blender 里先选中人物（所有部件），再导入")
    # 骨架摆回静止姿势
    arms = set()
    for o in obs:
        if o.parent and o.parent.type == "ARMATURE":
            arms.add(o.parent)
        for m in getattr(o, "modifiers", []):
            if m.type == "ARMATURE" and m.object:
                arms.add(m.object)
    old = {a: a.data.pose_position for a in arms}
    for a in arms:
        a.data.pose_position = "REST"
    # 面太多的（AI 生成的模型常有几十万个面）先减面：说话、挥手用不着那么细，文件小了捞小智读得快、动得顺
    dec, total = [], 0
    for o in obs:
        if o.type == "MESH":
            try:
                total += len(o.data.loops) - 2 * len(o.data.polygons)
            except Exception:
                pass
    if max_tris and total > max_tris * 1.2:
        r = max(0.02, float(max_tris) / total)
        for o in obs:
            if o.type != "MESH" or not hasattr(o.modifiers, "new"):
                continue
            try:
                m = o.modifiers.new("laolao_decimate", "DECIMATE")
                m.ratio = r
                try:
                    m.use_collapse_triangulate = True
                except Exception:
                    pass
                dec.append((o, m))
            except Exception:
                pass
    vl.update()
    dg = bpy.context.evaluated_depsgraph_get()
    mats, mkey, pix = [], {}, {}
    objs = []
    try:
        for o in obs:
            oe = o.evaluated_get(dg)
            me = oe.to_mesh()
            try:
                if me is None or len(me.polygons) == 0:
                    continue
                me.calc_loop_triangles()
                nv, nl, nt = len(me.vertices), len(me.loops), len(me.loop_triangles)
                co = np.empty(nv * 3)
                me.vertices.foreach_get("co", co)
                co = co.reshape(-1, 3)
                lv = np.empty(nl, np.int64)
                me.loops.foreach_get("vertex_index", lv)
                tl = np.empty(nt * 3, np.int64)
                me.loop_triangles.foreach_get("loops", tl)
                tl = tl.reshape(-1, 3)
                tp = np.empty(nt, np.int64)
                me.loop_triangles.foreach_get("polygon_index", tp)
                tm = np.empty(nt, np.int64)
                me.loop_triangles.foreach_get("material_index", tm)
                psm = _smooth_flags(me)
                # 法线自己算（Blender 4.1 / 5.x 改过法线的接口，自己算哪个版本都一样）：平滑的面用顶点法线，不平滑的用这个三角形的
                tv = lv[tl]
                A3 = co[tv]
                tn = np.cross(A3[:, 1] - A3[:, 0], A3[:, 2] - A3[:, 0])
                vn = np.zeros((nv, 3))
                for k in range(3):
                    np.add.at(vn, tv[:, k], tn)
                vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
                tn /= np.maximum(np.linalg.norm(tn, axis=1, keepdims=True), 1e-12)
                uvl = None
                if me.uv_layers.active is not None:
                    uvl = np.empty(nl * 2)
                    me.uv_layers.active.data.foreach_get("uv", uvl)
                    uvl = uvl.reshape(-1, 2)
                # 每个角一个顶点，再按（原顶点、uv、法线）合并
                cl = tl.reshape(-1)
                cp = np.repeat(tp, 3)
                cvi = lv[cl]
                cn = np.where(psm[cp][:, None], vn[cvi], np.repeat(tn, 3, axis=0))
                cuv = uvl[cl] if uvl is not None else np.zeros((len(cl), 2))
                key = np.concatenate([cvi[:, None].astype(np.float64), np.round(cuv * 4096), np.round(cn * 64)], 1)
                uk, inv = np.unique(key, axis=0, return_inverse=True)
                inv = inv.reshape(-1)
                first = np.zeros(len(uk), np.int64)
                first[inv[::-1]] = np.arange(len(inv))[::-1]
                M = np.array(o.matrix_world)
                P = co[cvi[first]] @ M[:3, :3].T + M[:3, 3]
                Nn = cn[first] @ np.linalg.inv(M[:3, :3])
                if np.linalg.det(M[:3, :3]) < 0:
                    tri = inv.reshape(-1, 3)[:, ::-1]
                else:
                    tri = inv.reshape(-1, 3)
                uv = cuv[first].copy()
                uv0 = uv.copy()
                uv[:, 1] = 1 - uv[:, 1]
                # 材质
                slots = [s.material for s in o.material_slots] or [None]
                gm = []
                for m in slots:
                    k = m.name if m else "__none__"
                    if k not in mkey:
                        mkey[k] = len(mats)
                        mats.append(_mat_info(bpy, m, os))
                    gm.append(mkey[k])
                gm = np.array(gm, np.int64)
                mi = gm[np.clip(tm, 0, len(gm) - 1)]
                # 每个顶点的颜色（贴图上取，没贴图用材质颜色）：自动摆正时认脸和头发
                vmat = np.repeat(mi, 3)[first]
                col = np.array([mats[k]["color"][:3] for k in range(len(mats))], float)[vmat]
                for k in np.unique(vmat):
                    px = _pixels(mats[k], pix)
                    if px is None or uvl is None:
                        continue
                    sel = vmat == k
                    h_, w_ = px.shape[:2]
                    xi = np.clip(((uv0[sel, 0] % 1.0) * w_).astype(int), 0, w_ - 1)
                    yi = np.clip(((uv0[sel, 1] % 1.0) * h_).astype(int), 0, h_ - 1)
                    col[sel] = px[yi, xi, :3]
                # 原来刷好的权重（有骨架的人物）
                groups = None
                if arms and len(o.vertex_groups):
                    gn = [g.name for g in o.vertex_groups]
                    Wv = np.zeros((nv, len(gn)))
                    for v in me.vertices:
                        for g in v.groups:
                            if g.group < len(gn):
                                Wv[v.index, g.group] = g.weight
                    groups = {"names": gn, "w": Wv[cvi[first]]}
                path = []
                p = o.parent
                while p is not None and len(path) < 6:
                    path.append(p.name)
                    p = p.parent
                for c in o.users_collection:
                    path.append(c.name)
                objs.append({"name": o.name, "path": path, "pos": _to_gltf(P), "nor": _to_gltf(Nn), "uv": uv, "tri": tri, "mat": mi, "groups": groups, "col": col})
            finally:
                oe.to_mesh_clear()
        bones = None
        if arms:
            bones = {}
            for a in arms:
                Mw = np.array(a.matrix_world)
                for b in a.data.bones:
                    h = Mw[:3, :3] @ np.array(b.head_local) + Mw[:3, 3]
                    t = Mw[:3, :3] @ np.array(b.tail_local) + Mw[:3, 3]
                    bones[b.name] = {"head": _to_gltf(h[None])[0], "tail": _to_gltf(t[None])[0], "parent": b.parent.name if b.parent else None}
    finally:
        for o, m in dec:
            try:
                o.modifiers.remove(m)
            except Exception:
                pass
        for a, v in old.items():
            a.data.pose_position = v
        vl.update()
    for o in objs:
        o["materials"] = mats
    info = {"source": how, "objects": [o["name"] for o in objs]}
    # 人物的名字：这些物体共同的上级（比如导进来的「赵老师」下面挂着头、头发、裙子……）；集合、骨架这类通用名字不算
    from collections import Counter
    GENERIC = re.compile(r"^(collection|scene|场景|集合|armature|骨架|empty|空物体|root|world|sketchfab|gltf|object)", re.I)
    ups = Counter(p for o in objs for p in (o.get("path") or [])[:1] if p and not GENERIC.search(p))
    if ups:
        nm, k = ups.most_common(1)[0]
        if k >= max(2, len(objs) // 2):
            info["name"] = nm
    if dec:
        info["decimated"] = [int(total), int(sum(len(o["tri"]) for o in objs))]
    return objs, bones, info


def _pixels(info, cache):
    """材质贴图的像素（h, w, 4），读一次存着；太大的隔几个取一个"""
    img = info.get("_img")
    if img is None:
        return None
    k = id(img)
    if k in cache:
        return cache[k]
    px = None
    try:
        w, h = int(img.size[0]), int(img.size[1])
        if w > 0 and h > 0:
            a = np.empty(w * h * 4, np.float32)
            img.pixels.foreach_get(a)
            px = a.reshape(h, w, 4)
            st = max(1, max(w, h) // 1024)
            px = px[::st, ::st]
    except Exception:
        px = None
    cache[k] = px
    return px


def _smooth_flags(me):
    """每个面是不是平滑着色（Blender 4.1 起是 sharp_face 属性，老版本是 use_smooth）"""
    n = len(me.polygons)
    try:
        at = me.attributes.get("sharp_face")
        if at is not None and at.domain == "FACE":
            v = np.empty(n, bool)
            at.data.foreach_get("value", v)
            return ~v
    except Exception:
        pass
    try:
        v = np.empty(n, bool)
        me.polygons.foreach_get("use_smooth", v)
        return v
    except Exception:
        return np.ones(n, bool)


def _image_bytes(bpy, img, os):
    """贴图的字节：png / jpg / webp 直接用；别的格式（tga、exr、Blender 里生成的）另存成 png"""
    data = None
    try:
        if img.packed_file is not None:
            data = bytes(img.packed_file.data)
        else:
            f = bpy.path.abspath(img.filepath)
            if f and os.path.isfile(f):
                with open(f, "rb") as fh:
                    data = fh.read()
    except Exception:
        data = None
    if data and data[:8] == b"\x89PNG\r\n\x1a\n":
        return data, "image/png"
    if data and data[:2] == b"\xff\xd8":
        return data, "image/jpeg"
    if data and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return data, "image/webp"
    try:
        import tempfile
        if not img.has_data:
            img.reload()
        if img.size[0] < 1:
            return None, None
        t = os.path.join(tempfile.gettempdir(), "laolao_tex_%d.png" % (abs(hash(img.name)) % 100000))
        im2 = img.copy()
        try:
            im2.filepath_raw = t
            im2.file_format = "PNG"
            im2.save()
        finally:
            bpy.data.images.remove(im2)
        with open(t, "rb") as fh:
            data = fh.read()
        os.remove(t)
        return data, "image/png"
    except Exception:
        return None, None


def _mat_info(bpy, m, os):
    info = {"name": m.name if m else "默认", "color": [0.8, 0.8, 0.8, 1.0], "roughness": 0.6}
    if m is None:
        return info
    try:
        info["color"] = [float(c) for c in m.diffuse_color]
    except Exception:
        pass
    try:
        if m.use_nodes and m.node_tree:
            bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf:
                bc = bsdf.inputs.get("Base Color")
                if bc is not None:
                    if not bc.is_linked:
                        info["color"] = [float(c) for c in bc.default_value]
                    else:
                        src = bc.links[0].from_node
                        img = getattr(src, "image", None) if src.type == "TEX_IMAGE" else None
                        if img is not None:
                            info["_img"] = img
                            data, mime = _image_bytes(bpy, img, os)
                            if mime:
                                info["image"], info["mime"] = data, mime
                                info["color"] = [1.0, 1.0, 1.0, 1.0]
                r = bsdf.inputs.get("Roughness")
                if r is not None and not r.is_linked:
                    info["roughness"] = float(r.default_value)
                a = bsdf.inputs.get("Alpha")
                if a is not None and not a.is_linked:
                    info["alpha"] = float(a.default_value)
                    info["color"][3] = float(a.default_value)
                e = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
                es = bsdf.inputs.get("Emission Strength")
                if e is not None and not e.is_linked and es is not None and float(es.default_value) > 0:
                    k = min(1.0, float(es.default_value))
                    em = [float(c) * k for c in e.default_value[:3]]
                    if max(em) > 0.02:
                        info["emission"] = em
    except Exception:
        pass
    return info


def run(bpy, args):
    """连接插件的 avatar 命令：args = {path, objects?, collection?, parts?, name?}"""
    import base64
    objs, bones, info = gather(bpy, args.get("objects"), args.get("collection"), bool(args.get("scenery")), int(args.get("max_tris") or 80000))
    glb, rep, pv = build(objs, bones, args.get("parts"), name="LaoAvatar")
    if info.get("decimated"):
        a, b = info["decimated"]
        rep["fixed"] = ["模型有 %.1f 万个面，减到 %.1f 万（动起来顺，看着差不多；Blender 里的原模型没动）" % (a / 1e4, b / 1e4)] + rep["fixed"]
    p = args.get("path")
    if p:
        with open(p, "wb") as f:
            f.write(glb)
        with open(p[:-4] + "_check.png" if p.endswith(".glb") else p + "_check.png", "wb") as f:
            f.write(pv)
    rep.update(info)
    if info.get("name"):
        rep["name"] = info["name"]
    rep["path"] = p
    rep["check"] = "data:image/png;base64," + base64.b64encode(pv).decode()
    return rep
