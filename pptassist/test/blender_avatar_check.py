# -*- coding: utf-8 -*-
# 「从 Blender 导入形象」（core/blender_avatar.py）的检查：造几个像捞小智在 Blender 里搭的那种小人，看关节找得准不准；
#   再用假的 bpy 走一遍从 Blender 收集物体的流程。用法：python3 blender_avatar_check.py 输出文件夹
import math, os, sys
import numpy as np
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "core"))
# 造几个测试用的小人（glTF 坐标：y 朝上、面朝 +z），像捞小智在 Blender 里用基本形状搭的那种
import blender_avatar as BA

def sphere(c, r, sx=1, sy=1, sz=1, n=16):
    th, ph = np.meshgrid(np.linspace(0, np.pi, n + 1), np.linspace(0, 2 * np.pi, 2 * n, endpoint=False), indexing="ij")
    P = np.stack([np.sin(th) * np.cos(ph) * sx, np.cos(th) * sy, np.sin(th) * np.sin(ph) * sz], -1).reshape(-1, 3) * r + c
    T = []
    m = 2 * n
    for i in range(n):
        for j in range(m):
            a, b, c2, d = i * m + j, i * m + (j + 1) % m, (i + 1) * m + j, (i + 1) * m + (j + 1) % m
            T += [[a, c2, b], [b, c2, d]]
    return P, np.array(T)

def cyl(a, b, r, n=16, rings=8):
    a, b = np.array(a, float), np.array(b, float)
    d = b - a; L = np.linalg.norm(d); d /= L
    u = np.cross(d, [0, 0, 1.0]) if abs(d[2]) < 0.9 else np.cross(d, [1.0, 0, 0]); u /= np.linalg.norm(u); v = np.cross(d, u)
    P = []
    for k in range(rings + 1):
        for j in range(n):
            t = 2 * np.pi * j / n
            P.append(a + d * L * k / rings + r * (np.cos(t) * u + np.sin(t) * v))
    P += [a, b]
    P = np.array(P); T = []
    for k in range(rings):
        for j in range(n):
            p, q, s, t = k * n + j, k * n + (j + 1) % n, (k + 1) * n + j, (k + 1) * n + (j + 1) % n
            T += [[p, q, s], [q, t, s]]
    ca, cb = len(P) - 2, len(P) - 1
    for j in range(n):
        T += [[ca, (j + 1) % n, j], [cb, rings * n + j, rings * n + (j + 1) % n]]
    return P, np.array(T)

def obj(name, PT, mat=0, path=()):
    P, T = PT
    c = P.mean(0)
    N = P - c; N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    return {"name": name, "path": list(path), "pos": P * 1.0, "nor": N, "uv": None, "tri": T, "mat": np.full(len(T), mat), "groups": None}

MATS = [{"name": "皮肤", "color": [0.95, 0.8, 0.7, 1]}, {"name": "衣服", "color": [0.3, 0.4, 0.8, 1]}, {"name": "头发", "color": [0.1, 0.08, 0.07, 1]}, {"name": "黑", "color": [0.05, 0.05, 0.05, 1]}]

def doll(names=True, tpose=False, scale=1.7, rigged=False):
    """一米七的老师：大头公仔比例。names=False 时所有物体都叫「立方体.001」这种"""
    s = scale / 1.7
    parts = []
    def P(name, pt, mat):
        parts.append(obj(name if names else "Mesh.%03d" % len(parts), (pt[0] * s, pt[1]), mat))
    P("头", sphere([0, 1.42, 0], 0.2, 1, 1.05, 0.95), 0)
    P("头发", sphere([0, 1.47, -0.03], 0.215, 1.02, 0.95, 0.95), 2)
    P("左眼", sphere([0.07, 1.44, 0.18], 0.025, 1, 1, 0.5, n=8), 3)
    P("右眼", sphere([-0.07, 1.44, 0.18], 0.025, 1, 1, 0.5, n=8), 3)
    P("嘴", sphere([0, 1.34, 0.185], 0.03, 1, 0.35, 0.4, n=8), 3)
    P("脖子", cyl([0, 1.16, 0], [0, 1.25, 0], 0.045), 0)
    P("身体", cyl([0, 0.78, 0], [0, 1.18, 0], 0.16, rings=10), 1)
    P("裙子", cyl([0, 0.6, 0], [0, 0.8, 0], 0.19), 1)
    if tpose:
        P("左臂", cyl([0.17, 1.12, 0], [0.62, 1.12, 0], 0.045), 1); P("右臂", cyl([-0.17, 1.12, 0], [-0.62, 1.12, 0], 0.045), 1)
        P("左手", sphere([0.68, 1.12, 0], 0.05), 0); P("右手", sphere([-0.68, 1.12, 0], 0.05), 0)
    else:
        P("左臂", cyl([0.215, 1.13, 0], [0.25, 0.72, 0], 0.045), 1); P("右臂", cyl([-0.215, 1.13, 0], [-0.25, 0.72, 0], 0.045), 1)
        P("左手", sphere([0.255, 0.66, 0], 0.05), 0); P("右手", sphere([-0.255, 0.66, 0], 0.05), 0)
    P("左腿", cyl([0.08, 0.06, 0], [0.08, 0.66, 0], 0.055), 0); P("右腿", cyl([-0.08, 0.06, 0], [-0.08, 0.66, 0], 0.055), 0)
    P("左鞋", sphere([0.08, 0.04, 0.04], 0.06, 1, 0.6, 1.5), 3); P("右鞋", sphere([-0.08, 0.04, 0.04], 0.06, 1, 0.6, 1.5), 3)
    for p in parts:
        p["materials"] = MATS
    bones = None
    if rigged:
        b = lambda h, t, p: {"head": np.array(h) * s, "tail": np.array(t) * s, "parent": p}
        bones = {"mixamorig:Hips": b([0, 0.68, 0], [0, 0.85, 0], None), "mixamorig:Spine": b([0, 0.85, 0], [0, 0.98, 0], "mixamorig:Hips"),
                 "mixamorig:Spine1": b([0, 0.98, 0], [0, 1.05, 0], "mixamorig:Spine"), "mixamorig:Spine2": b([0, 1.05, 0], [0, 1.14, 0], "mixamorig:Spine1"),
                 "mixamorig:Neck": b([0, 1.17, 0], [0, 1.24, 0], "mixamorig:Spine2"), "mixamorig:Head": b([0, 1.24, 0], [0, 1.62, 0], "mixamorig:Neck"),
                 "mixamorig:LeftShoulder": b([0.05, 1.13, 0], [0.2, 1.13, 0], "mixamorig:Spine2"), "mixamorig:LeftArm": b([0.215, 1.11, 0], [0.235, 0.91, 0], "mixamorig:LeftShoulder"),
                 "mixamorig:LeftForeArm": b([0.235, 0.91, 0], [0.25, 0.72, 0], "mixamorig:LeftArm"), "mixamorig:LeftHand": b([0.25, 0.72, 0], [0.26, 0.61, 0], "mixamorig:LeftForeArm"),
                 "mixamorig:LeftHandIndex1": b([0.26, 0.64, 0.02], [0.26, 0.6, 0.02], "mixamorig:LeftHand"),
                 "mixamorig:RightShoulder": b([-0.05, 1.13, 0], [-0.2, 1.13, 0], "mixamorig:Spine2"), "mixamorig:RightArm": b([-0.215, 1.11, 0], [-0.235, 0.91, 0], "mixamorig:RightShoulder"),
                 "mixamorig:RightForeArm": b([-0.235, 0.91, 0], [-0.25, 0.72, 0], "mixamorig:RightArm"), "mixamorig:RightHand": b([-0.25, 0.72, 0], [-0.26, 0.61, 0], "mixamorig:RightForeArm"),
                 "mixamorig:LeftUpLeg": b([0.08, 0.66, 0], [0.08, 0.36, 0], "mixamorig:Hips"), "mixamorig:LeftLeg": b([0.08, 0.36, 0], [0.08, 0.08, 0], "mixamorig:LeftUpLeg"),
                 "mixamorig:LeftFoot": b([0.08, 0.08, 0], [0.08, 0.02, 0.1], "mixamorig:LeftLeg"), "mixamorig:LeftToeBase": b([0.08, 0.02, 0.1], [0.08, 0.02, 0.13], "mixamorig:LeftFoot"),
                 "mixamorig:RightUpLeg": b([-0.08, 0.66, 0], [-0.08, 0.36, 0], "mixamorig:Hips"), "mixamorig:RightLeg": b([-0.08, 0.36, 0], [-0.08, 0.08, 0], "mixamorig:RightUpLeg"),
                 "mixamorig:RightFoot": b([-0.08, 0.08, 0], [-0.08, 0.02, 0.1], "mixamorig:RightLeg"), "mixamorig:RightToeBase": b([-0.08, 0.02, 0.1], [-0.08, 0.02, 0.13], "mixamorig:RightFoot")}
    return parts, bones

# ---- 假的 bpy：够 blender_avatar.gather 用（真 Blender 的接口：foreach_get、loop_triangles、matrix_world…）
class Seq:
    def __init__(self, n, **attrs): self.n, self.a = n, attrs
    def __len__(self): return self.n
    def foreach_get(self, k, out):
        v = np.asarray(self.a[k]).reshape(-1)
        if out.dtype == bool: out[:] = v.astype(bool)
        else: out[:] = v
    def __iter__(self): return iter(self.a.get("items", []))
class UVL:
    def __init__(self, uv): self.data = Seq(len(uv), uv=uv)
class UVS:
    def __init__(self, uv): self.active = UVL(uv) if uv is not None else None
class Mod:
    def __init__(self, typ): self.type, self.ratio = typ, 1.0
class Mods(list):
    def __init__(self, o): super().__init__(); self.o = o; self.removed = 0
    def new(self, name, typ): m = Mod(typ); self.append(m); return m
    def remove(self, m): list.remove(self, m); self.removed += 1
class Mesh:
    def __init__(self, P, T, uv=None):
        self._P, self._T = P, T
        n = len(P); vn = P - P.mean(0); vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-9)
        loops = T.reshape(-1)
        self.vertices = Seq(n, co=P, normal=vn, items=[])
        self.loops = Seq(len(loops), vertex_index=loops)
        A = P[T]; pn = np.cross(A[:, 1] - A[:, 0], A[:, 2] - A[:, 0]); pn /= np.maximum(np.linalg.norm(pn, axis=1, keepdims=True), 1e-12)
        self.polygons = Seq(len(T), use_smooth=np.ones(len(T), bool), normal=pn)
        self.loop_triangles = Seq(len(T), loops=np.arange(len(loops)), polygon_index=np.arange(len(T)), material_index=np.zeros(len(T), int))
        self.uv_layers = UVS(np.random.rand(len(loops), 2) if uv else None)
    def calc_loop_triangles(self): pass
class Mat:
    def __init__(self, name, col): self.name, self.diffuse_color, self.use_nodes, self.node_tree = name, list(col), False, None
class Slot:
    def __init__(self, m): self.material = m
class Col:
    def __init__(self, name): self.name = name; self.all_objects = []
class Obj:
    def __init__(self, name, P, T, mat, M=None, typ="MESH", visible=True):
        self.name, self.type, self._vis = name, typ, visible
        self.matrix_world = M if M is not None else np.eye(4).tolist()
        self.mesh = Mesh(P, T) if P is not None else None
        self.material_slots = [Slot(mat)] if mat else []
        self.parent, self.children, self.users_collection, self.vertex_groups = None, [], [], []
        lo, hi = (P.min(0), P.max(0)) if P is not None else (np.zeros(3), np.zeros(3))
        self.bound_box = [[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]
        self.dimensions = list(hi - lo)
        self.cleared = 0
        self.data = type("Me", (), {"loops": [0] * (len(T) * 3 if P is not None else 0), "polygons": [0] * (len(T) if P is not None else 0)})()
        self.modifiers = Mods(self)
    def visible_get(self): return self._vis
    def evaluated_get(self, dg): return self
    def to_mesh(self):
        dec = [m for m in self.modifiers if m.type == "DECIMATE"]
        if dec and self.mesh is not None:   # 减面：留一部分三角形
            k = max(1, int(len(self.mesh.loop_triangles) * dec[0].ratio))
            T = self.mesh._T[:k]
            return Mesh(self.mesh._P, T)
        return self.mesh
    def to_mesh_clear(self): self.cleared += 1
class Objs(dict):
    def get(self, k, d=None): return dict.get(self, k, d)
class Ctx:
    def __init__(self, obs, sel):
        self.scene = type("S", (), {"objects": obs})()
        self.view_layer = type("VL", (), {"update": lambda self: None})()
        self.selected_objects = sel
    def evaluated_depsgraph_get(self): return None
class BPY:
    def __init__(self, obs, sel=()):
        self.context = Ctx(obs, list(sel))
        self.data = type("D", (), {"objects": Objs({o.name: o for o in obs}), "collections": Objs()})()
        self.path = type("P", (), {"abspath": staticmethod(lambda f: f)})()


def _glb_parts(glb):
    import json, struct
    n = struct.unpack("<I", glb[12:16])[0]
    js = json.loads(glb[20:20 + n])
    return js, glb[20 + n + 8:]


def _acc(js, binc, i):
    a = js["accessors"][i]; v = js["bufferViews"][a["bufferView"]]
    dt = {5126: np.float32, 5123: np.uint16, 5125: np.uint32}[a["componentType"]]
    k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
    return np.frombuffer(binc, dt, a["count"] * k, v["byteOffset"]).reshape(a["count"], k)


def skirt_doll():
    ps, _ = doll(False)
    for p in ps:
        if p["name"] == "Mesh.007":   # 裙子 → A 字裙：上面窄、下面宽到手外面
            P = p["pos"]
            k = np.clip((0.8 - P[:, 1]) / 0.35, 0, 1)
            sc = (0.19 + 0.13 * k) / 0.19
            P[:, 0] *= sc; P[:, 2] *= sc
            P[:, 1] = 0.8 - (0.8 - P[:, 1]) * 1.75
            p["pos"] = P
            c = P.mean(0); N = P - c; N[:, 1] = 0; p["nor"] = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    for p in ps:   # 胳膊、身子的法线：从轴往外（真实模型的样子）
        if p["name"] in ("Mesh.006", "Mesh.008", "Mesh.009"):
            P = p["pos"]; a0, b0 = P[-2], P[-1]; ab = b0 - a0
            t = np.clip((P - a0) @ ab / (ab @ ab), 0, 1); N = P - (a0 + t[:, None] * ab)
            p["nor"] = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    Pc, Tc, Nc, Lc, b0 = [], [], [], [], 0
    for k, p in enumerate(ps):
        Pc.append(p["pos"]); Tc.append(p["tri"] + b0); Nc.append(p["nor"]); Lc.append(np.full(len(p["pos"]), k)); b0 += len(p["pos"])
    one = {"name": "dacf2052", "path": [], "pos": np.concatenate(Pc), "nor": np.concatenate(Nc), "uv": None, "tri": np.concatenate(Tc), "mat": np.zeros(sum(len(t) for t in Tc), int), "groups": None, "materials": MATS}
    return one, np.concatenate(Lc)


def fused_doll():
    """大臂整段贴着身子（并进了身子那块，横切分不出来），只有小臂、手单独垂着；A 字裙，手碰到裙子"""
    one, which = skirt_doll()
    keep = ~np.isin(which, [8, 9])           # 去掉整条胳膊
    s = 1.7 / 1.7
    extra = []
    for sx in (1, -1):
        extra.append(obj("x", cyl([sx * 0.235, 0.93, 0], [sx * 0.25, 0.72, 0], 0.042)))
    P, T, N, W = [one["pos"]], [], [one["nor"]], [which]
    # 原来的三角形里去掉胳膊的
    old = one["tri"]
    T.append(old[keep[old].all(1)])
    b0 = len(one["pos"])
    for k, e in enumerate(extra):
        Pe = e["pos"]; a0, b1 = Pe[-2], Pe[-1]; ab = b1 - a0
        t = np.clip((Pe - a0) @ ab / (ab @ ab), 0, 1); Ne = Pe - (a0 + t[:, None] * ab)
        P.append(Pe); N.append(Ne / np.maximum(np.linalg.norm(Ne, axis=1, keepdims=True), 1e-9)); T.append(e["tri"] + b0); W.append(np.full(len(Pe), 20 + k)); b0 += len(Pe)
    # 身子上面加宽成肩膀（大臂并在里面）
    Pc = np.concatenate(P)
    body = np.concatenate(W) == 6
    up = body & (Pc[:, 1] > 0.95)
    k = np.clip((Pc[:, 1] - 0.95) / 0.2, 0, 1)
    Pc[up, 0] *= (1 + 0.38 * k[up])
    one2 = dict(one, pos=Pc, nor=np.concatenate(N), tri=np.concatenate(T), mat=np.zeros(sum(len(t) for t in T), int))
    return one2, np.concatenate(W)


def skirt_case(out, auto, doll_fn=None):
    one, which = (doll_fn or skirt_doll)()
    glb, rep, pv = BA.build([one], None, auto=auto)
    open(os.path.join(out, "skirt%s.png" % ("" if auto else "_onepiece")), "wb").write(pv)
    js_, binc = _glb_parts(glb)
    pr = js_["meshes"][0]["primitives"][0]["attributes"]
    jn, wt = _acc(js_, binc, pr["JOINTS_0"]), _acc(js_, binc, pr["WEIGHTS_0"])
    armk = [BA.NAMES.index(n) for n in ("shoulder_L", "elbow_L", "wrist_L", "shoulder_R", "elbow_R", "wrist_R")]
    armw = sum((wt * (jn == k)).sum(1) for k in armk)
    frac = float((armw[which == 7] > 0.1).mean())
    arms = [float((armw[which == k] > 0.5).mean()) for k in (8, 9, 10, 11)]   # 两条胳膊、两只手
    return frac, arms, rep


def main(out):
    os.makedirs(out, exist_ok=True)
    H = 1.25 / 1.7
    hang = {"shoulder_L": [0.215, 1.11], "wrist_L": [0.25, 0.72], "handTip_L": [0.255, 0.61], "neck": [0, 1.2], "head": [0, 1.24], "hip_L": [0.08, 0.64], "shoulder_R": [-0.215, 1.11], "wrist_R": [-0.25, 0.72]}
    tpose = {"shoulder_L": [0.17, 1.12], "shoulder_R": [-0.17, 1.12], "neck": [0, 1.2]}   # 手的位置：放下来了，另外查
    cases = [("named", doll(True), hang, 0.06, ["blink", "talk"]), ("unnamed", doll(False), hang, 0.08, ["blink", "talk"]),
             ("tpose", doll(True, tpose=True), tpose, 0.06, ["blink", "talk"]), ("tpose_unnamed", doll(False, tpose=True), tpose, 0.08, None),
             ("rigged", doll(False, rigged=True), hang, 0.03, None)]
    # 所有部件合成一个物体（叫「赵老师」）
    ps, _ = doll(False)
    Pc, Tc, Mc, b = [], [], [], 0
    for p in ps:
        Pc.append(p["pos"]); Tc.append(p["tri"] + b); Mc.append(p["mat"]); b += len(p["pos"])
    one = {"name": "赵老师", "path": [], "pos": np.concatenate(Pc), "nor": np.concatenate([p["nor"] for p in ps]), "uv": None, "tri": np.concatenate(Tc), "mat": np.concatenate(Mc), "groups": None, "materials": MATS}
    cases.append(("joined", ([one], None), hang, 0.08, ["blink", "talk"]))
    for tag, (parts, bones), exp, tol, morphs in cases:
        glb, rep, pv = BA.build(parts, bones)
        open(os.path.join(out, tag + ".glb"), "wb").write(glb)
        open(os.path.join(out, tag + ".png"), "wb").write(pv)
        J = rep["joints"]
        for k, (x, y) in exp.items():
            d = ((J[k][0] / H - x) ** 2 + (J[k][1] / H - y) ** 2) ** 0.5
            assert d < tol * 1.7, "%s: %s 应在 (%.2f,%.2f) 找到 (%.2f,%.2f)" % (tag, k, x, y, J[k][0] / H, J[k][1] / H)
        assert not [w for w in rep["warn"] if "胳膊" in w and "放下来" not in w], (tag, rep["warn"])
        if tag.startswith("tpose"):
            assert any("放下来" in w for w in rep["warn"]), rep["warn"]
            assert J["handTip_L"][1] < J["shoulder_L"][1] - 0.3, "平举的胳膊放下来了"
        if morphs:
            assert rep["morphs"] == morphs, (tag, rep["morphs"])
        assert pv[:8] == b"\x89PNG\r\n\x1a\n"
    print("ok 关节：起了名字的、没名字的（按形状认）、平举的、合成一个物体的、本来有骨架（Mixamo）的，都找得准")
    # 自动摆正：侧着、背着、斜着、躺着的都转成站着、脸朝前（看脸和头发的颜色、脚尖朝哪）
    def turned(R, names=True):
        ps, bs = doll(names)
        for p in ps:
            p["pos"] = p["pos"] @ R.T
            p["nor"] = p["nor"] @ R.T
        return ps
    def ry(d):
        a = math.radians(d); return np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])
    rx = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])   # 往后倒，躺下
    for tag, R, names in [("right", ry(90), True), ("left", ry(-90), False), ("back", ry(180), True), ("odd", ry(37), True), ("lying", rx, True), ("lying_side", rx @ ry(90), False)]:
        glb, rep, pv = BA.build(turned(R, names), None)
        open(os.path.join(out, "turn_" + tag + ".png"), "wb").write(pv)
        J = rep["joints"]
        for k, (x, y) in hang.items():
            d = ((J[k][0] / H - x) ** 2 + (J[k][1] / H - y) ** 2) ** 0.5
            assert d < 0.08 * 1.7, "%s 转过来以后 %s 不对：%s %s" % (tag, k, J[k], rep["fixed"])
        assert J["toe_L"][2] > J["ankle_L"][2], (tag, "脚尖要朝前", rep["fixed"])
        assert rep["fixed"], tag
    # 像 AI 生成的模型：一整块、材质一个颜色、颜色全在贴图上（gather 从贴图取到每个顶点）；鞋子不往前（只能靠脸认前后）
    ps, _ = doll(False)
    Pc, Tc, Cc, b0 = [], [], [], 0
    for k, p in enumerate(ps):
        P = p["pos"].copy()
        if k in (13, 14):   # 鞋：前后对称
            P[:, 2] -= P[:, 2].mean()
        c = np.tile([0.3, 0.32, 0.4], (len(P), 1))
        if k == 0:   # 头：前面皮肤，后面（被头发挡住）
            c[P[:, 2] > 0.02] = [0.93, 0.78, 0.68]
        if k == 1:   # 头发：黑
            c[:] = [0.08, 0.06, 0.05]
        Pc.append(P); Tc.append(p["tri"] + b0); Cc.append(c); b0 += len(P)
    for deg in (180, 90):
        R = ry(deg)
        one = {"name": "dacf2052-19b9", "path": ["Collection"], "pos": np.concatenate(Pc) @ R.T, "nor": np.zeros((b0, 3)) + [0, 0, 1], "uv": None, "tri": np.concatenate(Tc),
               "mat": np.zeros(sum(len(t) for t in Tc), int), "groups": None, "materials": [{"name": "贴图", "color": [1, 1, 1, 1]}], "col": np.concatenate(Cc)}
        glb, rep, pv = BA.build([one], None)
        J = rep["joints"]
        assert rep["fixed"] and "脸朝前" in rep["fixed"][-1], (deg, rep["fixed"])
        assert J["head"][2] < J["headTop"][2] + 0.2 and abs(J["shoulder_L"][0] / H - 0.215) < 0.1, (deg, J["shoulder_L"])
    print("ok 一整块、颜色在贴图上的模型：靠脸（皮肤色）和后脑勺（头发）认出前后")
    glb, rep, pv = BA.build(doll(True)[0], None)
    assert rep["fixed"] == [], rep["fixed"]
    print("ok 自动摆正：侧着（左右）、背着、斜着、躺着的都转成站着、脸朝前；本来就正的不动")
    # 胳膊贴着裙子（一整块网格、A 字裙往外张、手碰到裙子）：裙子不能跟着胳膊走
    for auto in (True, False):   # False：不按形状认部件（真的一整块网格走的路：剪影找关节 + 按胳膊粗细和表面朝向分皮）
        frac, arms, rep = skirt_case(out, auto)
        assert frac < 0.04, ("裙子有 %.0f%% 跟着胳膊动" % (frac * 100), auto, rep["how"])
        assert min(arms) > 0.9, ("胳膊、手没跟着胳膊", auto, arms, rep["how"], rep["warn"])
    # 大臂整段贴着身子（从手肘往下才分得开）：往上接到肩膀，不把整条胳膊画进裙子
    one, which = fused_doll()
    glb, rep, pv = BA.build([one], None, auto=False)
    open(os.path.join(out, "fused.png"), "wb").write(pv)
    J = rep["joints"]
    for k, (x, y) in {"shoulder_L": [0.2, 1.11], "wrist_L": [0.25, 0.72], "shoulder_R": [-0.2, 1.11], "wrist_R": [-0.25, 0.72]}.items():
        d = ((J[k][0] / H - x) ** 2 + (J[k][1] / H - y) ** 2) ** 0.5
        assert d < 0.07 * 1.7, ("大臂贴着身子", k, J[k][0] / H, J[k][1] / H, rep["how"])
    assert "往上接到肩膀" in rep["how"]["arm_L"], rep["how"]
    js_, binc = _glb_parts(glb)
    pr = js_["meshes"][0]["primitives"][0]["attributes"]
    jn, wt = _acc(js_, binc, pr["JOINTS_0"]), _acc(js_, binc, pr["WEIGHTS_0"])
    armw = sum((wt * (jn == BA.NAMES.index(n))).sum(1) for n in ("shoulder_L", "elbow_L", "wrist_L", "shoulder_R", "elbow_R", "wrist_R"))
    assert (armw[which == 7] > 0.1).mean() < 0.06, (armw[which == 7] > 0.1).mean()   # 只有手按进裙子的那一圈
    assert (armw[np.isin(which, [20, 21])] > 0.5).mean() > 0.9
    print("ok 大臂整段贴着身子、只有小臂分得开：顺着胳膊往上接到肩膀；裙子不跟胳膊走")
    print("ok 胳膊贴着裙子（一整块、A 字裙、手碰到裙子）：裙子不跟胳膊走，胳膊和手跟着胳膊（按部件认、按剪影认都对）")
    # 捞小智导出的形象再拿回 Blender、再导进来（找回来的那种）：骨架是捞小智自己的（hips、shoulder_L……），一一对上、原来的权重照用
    one, which = skirt_doll()
    glb1, rep1, _ = BA.build([one], None, auto=False)
    js_, binc = _glb_parts(glb1)
    pr = js_["meshes"][0]["primitives"]
    P = _acc(js_, binc, pr[0]["attributes"]["POSITION"]).astype(float)
    Nn = _acc(js_, binc, pr[0]["attributes"]["NORMAL"]).astype(float)
    jn = _acc(js_, binc, pr[0]["attributes"]["JOINTS_0"]).astype(int)
    wt = _acc(js_, binc, pr[0]["attributes"]["WEIGHTS_0"]).astype(float)
    T = np.concatenate([_acc(js_, binc, q["indices"]).reshape(-1, 3).astype(int) for q in pr])
    G = np.zeros((len(P), len(BA.NAMES)))
    for k in range(4):
        np.add.at(G, (np.arange(len(P)), jn[:, k]), wt[:, k])
    # Blender 导入 glTF：骨头在各自关节的位置（节点里存的是相对上级的平移，累加起来）
    nodes = js_["nodes"]; skin = js_["skins"][0]["joints"]
    par = {c: i for i, nd in enumerate(nodes) for c in nd.get("children", [])}
    def world(i):
        t = np.array(nodes[i].get("translation", [0, 0, 0]), float)
        return t + (world(par[i]) if i in par and nodes[par[i]].get("name") in BA.NAMES else 0)
    bones = {nodes[i]["name"]: {"head": world(i), "tail": world(i) + [0, 0.05, 0], "parent": nodes[par[i]]["name"] if i in par and nodes[par[i]].get("name") in BA.NAMES else None} for i in skin}
    back = {"name": "LaoAvatarBody", "path": ["LaoAvatar"], "pos": P, "nor": Nn, "uv": None, "tri": T, "mat": np.zeros(len(T), int), "groups": {"names": list(BA.NAMES), "w": G}, "materials": MATS}
    glb2, rep2, _ = BA.build([back], bones, auto=False)
    assert rep2["how"].get("weights") == "用了原来刷好的权重", rep2["how"]
    for k in ("shoulder_L", "elbow_L", "wrist_L", "hip_L", "neck"):
        d = np.linalg.norm(np.array(rep2["joints"][k]) - np.array(rep1["joints"][k]))
        assert d < 0.01, (k, rep1["joints"][k], rep2["joints"][k])
    js2, bin2 = _glb_parts(glb2)
    pr2 = js2["meshes"][0]["primitives"][0]["attributes"]
    jn2, wt2 = _acc(js2, bin2, pr2["JOINTS_0"]).astype(int), _acc(js2, bin2, pr2["WEIGHTS_0"]).astype(float)
    arm = [BA.NAMES.index(n) for n in ("shoulder_L", "elbow_L", "wrist_L", "shoulder_R", "elbow_R", "wrist_R")]
    a1 = sum((wt * (jn == k)).sum(1) for k in arm); a2 = sum((wt2 * (jn2 == k)).sum(1) for k in arm)
    assert np.abs(a1 - a2).max() < 0.05, np.abs(a1 - a2).max()
    print("ok 捞小智导出的形象拿回 Blender 再导进来：骨头一一对上（shoulder_L 是大臂不是锁骨），原来的权重照用")
    # 名字认部位
    for n, lab in [("左臂", "arm"), ("右手", "hand"), ("头发", "hair"), ("眼镜", "glasses"), ("左眼", "eye"), ("嘴巴", "mouth"), ("身体", "torso"), ("裙子", "torso"), ("左鞋", "foot"), ("右腿", "leg"), ("UpperArm.L", "arm"), ("Hand_R", "hand"), ("Head", "head"), ("Armature", None), ("Cube.001", None)]:
        assert BA.label_of(n) == lab, (n, BA.label_of(n), lab)
    for n, k in [("mixamorig:RightArm", ("shoulder", -1)), ("mixamorig:LeftForeArm", ("elbow", 1)), ("upper_arm.L", ("shoulder", 1)), ("DEF-forearm.R", ("elbow", -1)), ("hand.L", ("wrist", 1)), ("thigh.R", ("hip", -1)), ("mixamorig:LeftHandIndex1", (None, 1)), ("spine.003", ("chest", 0)), ("Head", ("head", 0))]:
        assert BA._bone_kind(n) == k, (n, BA._bone_kind(n), k)
    print("ok 认名字：中文、英文部件名，Mixamo / Rigify 骨头名")
    # 假 bpy：从 Blender 收集（坐标换算、matrix_world、排除地面和看不见的、选中的优先、指定的名字不存在报错）
    parts, _ = doll(True)
    mats, obs = {}, []
    for p in parts:
        P = p["pos"]
        Pb = np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1)
        m = mats.setdefault(p["name"][-1], Mat("材质" + p["name"][-1], [0.5, 0.5, 0.5, 1]))
        M = np.eye(4); M[:3, :3] *= 2; M[:3, 3] = [3, 1, 0]
        obs.append(Obj(p["name"], Pb / 2, p["tri"], m, M=M))
    floor = np.array([[-5, -5, 0], [5, -5, 0], [5, 5, 0], [-5, 5, 0]], float)
    obs.append(Obj("地面", floor, np.array([[0, 1, 2], [0, 2, 3]]), Mat("草地", [0, 1, 0, 1])))
    obs.append(Obj("Plane", floor, np.array([[0, 1, 2], [0, 2, 3]]), None))
    obs.append(Obj("藏起来的", floor + 9, np.array([[0, 1, 2], [0, 2, 3]]), None, visible=False))
    rep = BA.run(BPY(obs), {"path": os.path.join(out, "fake.glb")})
    assert sorted(rep["objects"]) == sorted(p["name"] for p in parts), rep["objects"]
    assert rep["source"] == "场景里看得见的" and isinstance(rep["how"], dict)
    j = rep["joints"]["shoulder_L"]
    assert abs(j[0] / H - 0.215) < 0.1 and abs(j[1] / H - 1.11) < 0.1, j
    assert all(o.cleared for o in obs if o.name in rep["objects"])
    assert os.path.exists(os.path.join(out, "fake_check.png"))
    sel = [o for o in obs if o.name in ("头", "身体", "左臂", "右臂", "左腿", "右腿")]
    # 物体都挂在「赵老师」下面：导入时拿它当名字
    for o in obs:
        if o.name not in ("地面", "Plane", "藏起来的"):
            o.parent = type("Par", (), {"name": "赵老师", "parent": None, "type": "EMPTY"})()
    rp = BA.run(BPY(obs), {"path": os.path.join(out, "fakeP.glb")})
    assert rp.get("name") == "赵老师", rp.get("name")
    for o in obs:
        o.parent = None
    rep2 = BA.run(BPY(obs, sel), {"path": os.path.join(out, "fake2.glb")})
    assert sorted(rep2["objects"]) == sorted(o.name for o in sel) and rep2["source"] == "选中的"
    # 面太多：在 Blender 里临时加减面修改器，算完拿掉（原模型不动）；报告里说减了多少
    rep3 = BA.run(BPY(obs, sel), {"path": os.path.join(out, "fake3.glb"), "max_tris": 2000})
    assert rep3["fixed"] and "减到" in rep3["fixed"][0], rep3["fixed"]
    assert rep3["tris"] < 3000, rep3["tris"]
    assert all(len(o.modifiers) == 0 and o.modifiers.removed == 1 for o in sel), "减面的修改器要拿掉"
    try:
        BA.run(BPY(obs), {"objects": ["没有这个"], "path": os.path.join(out, "x.glb")})
        raise AssertionError("应该报错")
    except ValueError as e:
        assert "没有这个" in str(e)
    print("ok 从 Blender 收集：没选就找场景里的人（地面、看不见的不要），选了就只用选中的；面太多的先减面，Blender 里的原模型不动")


if __name__ == "__main__":
    main(sys.argv[1])
