# -*- coding: utf-8 -*-
# 捞小智 ↔ Blender 连接插件
#   在 Blender 里开一个只听本机（127.0.0.1）的小服务，捞小智把老师的话变成操作发过来，这里在 Blender 的主线程里执行。
#   两种用法：
#     · 捞小智「打开 Blender」：blender --python laolao_blender.py（不用装，开着就连上）
#     · 一直用：Blender「编辑 → 偏好设置 → 插件 → 从磁盘安装」选这个文件，勾上「捞小智连接」
#   连接信息（端口 + 一次性口令）写在 ~/.laolao/blender-link.json，只有本机的捞小智读得到。
bl_info = {
    "name": "捞小智连接 (Laolao Link)",
    "author": "捞捞课程表",
    "version": (1, 0, 0),
    "blender": (3, 6, 0),
    "location": "自动在后台运行",
    "description": "让捞小智（和通过捞小智接入的 AI）操作 Blender：建模、改场景、做动画、渲染",
    "category": "System",
}

import bpy
import contextlib
import io
import json
import math
import os
import queue
import re
import secrets
import socket
import tempfile
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import mathutils
    from mathutils import Vector, Matrix, Euler
except Exception:  # 测试环境里没有
    mathutils = Vector = Matrix = Euler = None

PORT0 = 18330
LINK = os.environ.get("LAOLAO_BLENDER_LINK") or os.path.join(os.path.expanduser("~"), ".laolao", "blender-link.json")
OUT = os.path.join(tempfile.gettempdir(), "laolao-blender")

# 这份插件的指纹：捞小智对一下，Blender 里跑的是旧版就当场换成新版（不用关 Blender）
try:
    import hashlib
    with open(__file__, "rb") as _fh:
        ADDON_HASH = hashlib.sha1(_fh.read()).hexdigest()[:12]
except Exception:
    ADDON_HASH = ""

_jobs = queue.Queue()
_server = None
_token = None
_port = None
_last_undo = []   # 每次 run 前记一笔，撤销时用


# ---------------------------------------------------------------- 工具函数
def _v(x, n=3):
    try:
        return [round(float(a), n) for a in x]
    except Exception:
        return None


def _hex(c):
    """#RRGGBB / (r,g,b) / (r,g,b,a) / 颜色名 → 线性 RGBA（Blender 材质里用的）"""
    names = {"红": "#e53935", "red": "#e53935", "绿": "#43a047", "green": "#43a047", "蓝": "#1e88e5", "blue": "#1e88e5",
             "黄": "#fdd835", "yellow": "#fdd835", "橙": "#fb8c00", "orange": "#fb8c00", "紫": "#8e24aa", "purple": "#8e24aa",
             "白": "#ffffff", "white": "#ffffff", "黑": "#111111", "black": "#111111", "灰": "#9e9e9e", "gray": "#9e9e9e", "grey": "#9e9e9e",
             "粉": "#f48fb1", "pink": "#f48fb1", "棕": "#795548", "brown": "#795548", "青": "#00acc1", "cyan": "#00acc1", "金": "#d4af37", "gold": "#d4af37", "银": "#c0c0c0", "silver": "#c0c0c0"}
    if isinstance(c, str):
        c = names.get(c.strip().lower(), names.get(c.strip(), c)).lstrip("#")
        if len(c) == 3:
            c = "".join(ch * 2 for ch in c)
        rgb = [int(c[i:i + 2], 16) / 255.0 for i in (0, 2, 4)]
        a = 1.0
    else:
        c = list(c)
        rgb = [float(x) for x in c[:3]]
        if max(rgb) > 1.0:
            rgb = [x / 255.0 for x in rgb]
        a = float(c[3]) if len(c) > 3 else 1.0
    lin = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in rgb]
    return (lin[0], lin[1], lin[2], a)


def _obj_brief(o):
    d = {"name": o.name, "type": o.type, "loc": _v(o.location, 2), "rot_deg": [round(math.degrees(a), 1) for a in o.rotation_euler], "scale": _v(o.scale, 2)}
    try:
        d["size"] = _v(o.dimensions, 2)
    except Exception:
        pass
    if o.parent:
        d["parent"] = o.parent.name
    if o.type in ("MESH", "CURVE", "FONT", "META", "SURFACE"):
        try:
            lo, hi = _wbox(o)
            d["box"] = [_v(lo, 2), _v(hi, 2)]   # 世界坐标里的最小角、最大角：底面高度是 box[0][2]，顶面是 box[1][2]
        except Exception:
            pass
    mats = [s.material.name for s in getattr(o, "material_slots", []) if s.material]
    if mats:
        d["materials"] = mats
    if getattr(o, "modifiers", None) and len(o.modifiers):
        d["modifiers"] = [m.type for m in o.modifiers]
    ad = o.animation_data
    if ad and ad.action:
        r = ad.action.frame_range
        d["anim"] = [int(r[0]), int(r[1])]
    if o.hide_get() if hasattr(o, "hide_get") else False:
        d["hidden"] = True
    if o.type == "LIGHT":
        d["light"] = {"kind": o.data.type, "energy": round(o.data.energy, 1)}
    if o.type == "CAMERA":
        d["lens"] = round(o.data.lens, 1)
    if o.type == "FONT":
        d["text"] = o.data.body[:60]
    return d


def _state():
    """每个物体的关键状态（比较 run 前后改了什么）"""
    s = {}
    for o in bpy.data.objects:
        try:
            s[o.name] = (tuple(round(a, 4) for a in o.location), tuple(round(a, 4) for a in o.rotation_euler), tuple(round(a, 4) for a in o.scale),
                         o.data.name if o.data else None, tuple(sl.material.name if sl.material else "" for sl in o.material_slots),
                         len(o.modifiers) if hasattr(o, "modifiers") else 0, bool(o.animation_data and o.animation_data.action))
        except Exception:
            s[o.name] = None
    return s


def _diff(a, b):
    add = [k for k in b if k not in a]
    rem = [k for k in a if k not in b]
    mod = [k for k in b if k in a and a[k] != b[k]]
    out = {}
    if add:
        out["added"] = add[:40]
    if rem:
        out["removed"] = rem[:40]
    if mod:
        out["changed"] = mod[:40]
    return out


def _engine(kind):
    items = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    kind = (kind or "eevee").lower()
    if kind.startswith("cyc"):
        return "CYCLES"
    if kind.startswith("work"):
        return "BLENDER_WORKBENCH"
    for want in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        if want in items:
            return want
    return items[0]


def _bbox(objs=None):
    pts = []
    for o in (objs or bpy.context.scene.objects):
        if o.type not in {"MESH", "CURVE", "FONT", "SURFACE", "META", "ARMATURE"} or not o.visible_get():
            continue
        if objs is None and o.get("lx_ground"):   # 地面不算（不然镜头、灯光会按 30 米的地面去摆）
            continue
        for c in o.bound_box:
            pts.append(o.matrix_world @ Vector(c))
    if not pts:
        return Vector((0, 0, 0)), 2.0
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return (lo + hi) / 2, max((hi - lo).length / 2, 0.5)


VIEWS = {"front": (0, -1, 0.3), "back": (0, 1, 0.3), "left": (-1, 0, 0.3), "right": (1, 0, 0.3), "top": (0, -0.001, 1), "iso": (1, -1, 0.8)}


def _frame_cam(cam, view="iso", objs=None):
    c, r = _bbox(objs)
    d = Vector(VIEWS.get(view, VIEWS["iso"])).normalized()
    fov = cam.data.angle if cam.data.type == "PERSP" else math.radians(40)
    dist = r / math.tan(fov / 2) * 1.15
    cam.location = c + d * dist
    cam.rotation_euler = (c - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.clip_end = max(cam.data.clip_end, dist * 4)


CJK_FONTS = ["C:/Windows/Fonts/simhei.ttf", "C:/Windows/Fonts/msyh.ttc", "C:/Windows/Fonts/simsun.ttc", "/System/Library/Fonts/PingFang.ttc", "/System/Library/Fonts/STHeiti Medium.ttc",
             "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc", "/usr/share/fonts/truetype/wqy/wqy-microhei.ttc"]


def _cjk_font():
    for f in bpy.data.fonts:
        if any(os.path.normcase(f.filepath) == os.path.normcase(p) for p in CJK_FONTS):
            return f
    for p in CJK_FONTS:
        if os.path.exists(p):
            try:
                return bpy.data.fonts.load(p)
            except Exception:
                continue
    return None


# ---------------------------------------------------------------- lx：写代码用的小帮手（让模型的代码短、少踩版本差异的坑）
# ---------------------------------------------------------------- 材质预设（程序纹理：木纹、砖缝、颗粒；不用贴图文件）
PRESETS = {
    "木头": {"color": "#8b5a2b", "c2": "#5e3a1a", "roughness": 0.55, "tex": "wood", "scale": 3, "bump": 0.15},
    "地板": {"color": "#a8743f", "c2": "#7a4f27", "roughness": 0.35, "tex": "wood", "scale": 2, "bump": 0.1, "coat": 0.3},
    "砖墙": {"color": "#a4462e", "c2": "#7d3220", "mortar": "#cfc6b8", "roughness": 0.85, "tex": "brick", "scale": 4, "bump": 0.35},
    "白墙": {"color": "#efebe4", "c2": "#dcd6cc", "roughness": 0.9, "tex": "noise", "scale": 30, "bump": 0.05},
    "混凝土": {"color": "#9a9a96", "c2": "#7c7c78", "roughness": 0.9, "tex": "noise", "scale": 12, "bump": 0.2},
    "石头": {"color": "#8a8680", "c2": "#5f5b55", "roughness": 0.85, "tex": "voronoi", "scale": 6, "bump": 0.4},
    "瓦片": {"color": "#8e3b2c", "c2": "#5f2219", "mortar": "#3a1a14", "roughness": 0.7, "tex": "brick", "scale": 6, "bump": 0.4},
    "玻璃": {"color": "#d8ecf5", "roughness": 0.03, "transmission": 1.0, "ior": 1.45, "alpha": 0.35},
    "水": {"color": "#2f7fa8", "c2": "#1d5c80", "roughness": 0.05, "transmission": 0.9, "ior": 1.33, "tex": "noise", "scale": 4, "bump": 0.3, "alpha": 0.7},
    "金属": {"color": "#b8bcc2", "c2": "#9da1a7", "metallic": 1.0, "roughness": 0.3, "tex": "noise", "scale": 40, "bump": 0.02},
    "金": {"color": "#e6b84a", "metallic": 1.0, "roughness": 0.2},
    "铜": {"color": "#c27a4a", "metallic": 1.0, "roughness": 0.3},
    "塑料": {"color": "#e0e0e0", "roughness": 0.35, "coat": 0.2},
    "布": {"color": "#5b6f8c", "c2": "#4a5c75", "roughness": 0.95, "tex": "noise", "scale": 80, "bump": 0.1},
    "皮革": {"color": "#5a3622", "c2": "#3e2416", "roughness": 0.6, "tex": "voronoi", "scale": 40, "bump": 0.15},
    "草地": {"color": "#4f7d32", "c2": "#3a6024", "roughness": 0.95, "tex": "noise", "scale": 25, "bump": 0.3},
    "泥土": {"color": "#6b4d33", "c2": "#4e3724", "roughness": 0.95, "tex": "noise", "scale": 10, "bump": 0.3},
    "沙子": {"color": "#d8c08e", "c2": "#c2a874", "roughness": 0.95, "tex": "noise", "scale": 60, "bump": 0.15},
    "黑板": {"color": "#23392c", "c2": "#1c2f24", "roughness": 0.85, "tex": "noise", "scale": 20, "bump": 0.02},
    "屏幕": {"color": "#101418", "roughness": 0.15, "emission": "#2b4a6b", "strength": 0.6},
}
ALIASES = {"wood": "木头", "木": "木头", "木纹": "木头", "floor": "地板", "木地板": "地板", "brick": "砖墙", "砖": "砖墙", "红砖": "砖墙", "wall": "白墙", "墙": "白墙", "墙面": "白墙", "plaster": "白墙",
           "concrete": "混凝土", "水泥": "混凝土", "stone": "石头", "石": "石头", "rock": "石头", "roof": "瓦片", "瓦": "瓦片", "屋顶": "瓦片", "tile": "瓦片", "glass": "玻璃", "窗": "玻璃",
           "water": "水", "metal": "金属", "steel": "金属", "钢": "金属", "铁": "金属", "不锈钢": "金属", "gold": "金", "黄金": "金", "copper": "铜", "plastic": "塑料", "fabric": "布", "cloth": "布",
           "布料": "布", "leather": "皮革", "grass": "草地", "草": "草地", "lawn": "草地", "dirt": "泥土", "soil": "泥土", "土": "泥土", "sand": "沙子", "沙": "沙子", "chalkboard": "黑板", "screen": "屏幕", "显示器": "屏幕"}
PRESET_NAMES = list(PRESETS.keys())


def _preset(name):
    n = str(name or "").strip()
    return PRESETS.get(n) or PRESETS.get(ALIASES.get(n.lower(), ALIASES.get(n, "")))


def _texture(nt, bsdf, P, base, scale):
    """程序纹理接到 Base Color 和 Normal（凹凸）上"""
    N, L = nt.nodes, nt.links
    co = N.new("ShaderNodeTexCoord")
    mp = N.new("ShaderNodeMapping")
    mp.inputs["Scale"].default_value = (scale, scale, scale)
    L.new(co.outputs["Object"], mp.inputs["Vector"])
    c2 = _hex(P.get("c2", P["color"]))
    kind = P["tex"]
    if kind == "brick":
        t = N.new("ShaderNodeTexBrick")
        L.new(mp.outputs["Vector"], t.inputs["Vector"])
        t.inputs["Color1"].default_value = base
        t.inputs["Color2"].default_value = c2
        t.inputs["Mortar"].default_value = _hex(P.get("mortar", "#cccccc"))
        t.inputs["Scale"].default_value = 1.0
        t.inputs["Mortar Size"].default_value = 0.02
        col, fac = t.outputs["Color"], t.outputs["Fac"]
    else:
        if kind == "wood":
            t = N.new("ShaderNodeTexWave")
            t.inputs["Distortion"].default_value = 6.0
            t.inputs["Detail"].default_value = 3.0
            try:
                t.wave_type = "RINGS"
            except Exception:
                pass
        elif kind == "voronoi":
            t = N.new("ShaderNodeTexVoronoi")
        else:
            t = N.new("ShaderNodeTexNoise")
            t.inputs["Detail"].default_value = 8.0
        L.new(mp.outputs["Vector"], t.inputs["Vector"])
        fac = t.outputs["Fac"] if "Fac" in t.outputs else t.outputs["Distance"]
        ramp = N.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = c2
        ramp.color_ramp.elements[1].color = base
        ramp.color_ramp.elements[0].position = 0.3
        ramp.color_ramp.elements[1].position = 0.75
        L.new(fac, ramp.inputs["Fac"])
        col = ramp.outputs["Color"]
    L.new(col, bsdf.inputs["Base Color"])
    if P.get("bump"):
        bp = N.new("ShaderNodeBump")
        bp.inputs["Strength"].default_value = float(P["bump"])
        bp.inputs["Distance"].default_value = 0.02
        L.new(fac, bp.inputs["Height"])
        L.new(bp.outputs["Normal"], bsdf.inputs["Normal"])


class _LX:
    """在 blender_run 的代码里用 lx.xxx(...)。都返回 Blender 物体 / 材质，可以接着改。"""

    color = staticmethod(_hex)

    def obj(self, name):
        o = bpy.data.objects.get(name)
        if not o:
            raise KeyError("场景里没有叫「%s」的物体（现有：%s）" % (name, "、".join(list(bpy.data.objects.keys())[:30])))
        return o

    def _link(self, o, collection=None):
        col = bpy.data.collections.get(collection) if collection else None
        if collection and not col:
            col = bpy.data.collections.new(collection)
            bpy.context.scene.collection.children.link(col)
        (col or bpy.context.scene.collection).objects.link(o)
        return o

    def add(self, kind="cube", name=None, size=1.0, loc=(0, 0, 0), rot=(0, 0, 0), scale=None, segments=32, text="文字", collection=None, smooth=None):
        """加一个基本形状：cube / sphere / ico / cylinder / cone / plane / torus / monkey / text / empty。rot 用角度。不用 bpy.ops，后台也能用。"""
        import bmesh
        kind = kind.lower()
        if kind == "text":
            cu = bpy.data.curves.new(name or "文字", "FONT")
            cu.body = text
            cu.size = size
            cu.align_x = "CENTER"
            if any(ord(ch) > 127 for ch in text):   # Blender 自带的字体没有中文（会显示成方框）：用系统里的中文字体
                f = _cjk_font()
                if f:
                    cu.font = f
            o = bpy.data.objects.new(name or "文字", cu)
        elif kind == "empty":
            o = bpy.data.objects.new(name or "空物体", None)
            o.empty_display_size = size
        else:
            me = bpy.data.meshes.new(name or kind)
            bm = bmesh.new()
            s = size
            if kind == "cube":
                bmesh.ops.create_cube(bm, size=s)
            elif kind in ("sphere", "uv_sphere"):
                bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=max(8, segments // 2), radius=s / 2)
            elif kind in ("ico", "icosphere"):
                bmesh.ops.create_icosphere(bm, subdivisions=3, radius=s / 2)
            elif kind == "cylinder":
                bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=s / 2, radius2=s / 2, depth=s)
            elif kind == "cone":
                bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=s / 2, radius2=0, depth=s)
            elif kind == "plane":
                bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=s / 2)
            elif kind == "torus":
                R, r0 = s / 2, s / 8
                for i in range(segments):
                    for j in range(12):
                        a, b = 2 * math.pi * i / segments, 2 * math.pi * j / 12
                        bm.verts.new(((R + r0 * math.cos(b)) * math.cos(a), (R + r0 * math.cos(b)) * math.sin(a), r0 * math.sin(b)))
                bm.verts.ensure_lookup_table()
                for i in range(segments):
                    for j in range(12):
                        q = [bm.verts[((i + di) % segments) * 12 + (j + dj) % 12] for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1))]
                        bm.faces.new(q)
            elif kind == "monkey":
                bmesh.ops.create_monkey(bm)
                bmesh.ops.scale(bm, vec=(s / 2, s / 2, s / 2), verts=bm.verts)
            else:
                bm.free()
                raise ValueError("lx.add 不认识「%s」：可以用 cube / sphere / ico / cylinder / cone / plane / torus / monkey / text / empty" % kind)
            bm.to_mesh(me)
            bm.free()
            o = bpy.data.objects.new(name or kind, me)
            if smooth or (smooth is None and kind in ("sphere", "uv_sphere", "ico", "icosphere", "cylinder", "cone", "torus", "monkey")):
                for p in me.polygons:
                    p.use_smooth = True
        self._link(o, collection)
        o.location = loc
        o.rotation_euler = [math.radians(a) for a in rot]
        if scale is not None:
            o.scale = scale if isinstance(scale, (list, tuple)) else (scale, scale, scale)
        return o

    def mat(self, obj, color=None, metallic=None, roughness=None, emission=None, strength=1.0, alpha=1.0, name=None, replace=True, preset=None, scale=None):
        """给物体上一个材质（原理化 BSDF）。color：#RRGGBB / 颜色名 / (r,g,b)；emission：发光颜色；alpha<1 半透明。自动处理 Blender 4.x 改名的接口。
        preset：木头 / 地板 / 砖墙 / 白墙 / 混凝土 / 石头 / 瓦片 / 玻璃 / 水 / 金属 / 金 / 铜 / 塑料 / 布 / 皮革 / 草地 / 泥土 / 沙子 / 黑板 / 屏幕——
        带程序纹理（木纹、砖缝、颗粒），比纯色真实得多；color 写了就换主色。scale 调纹理疏密。"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        P = _preset(preset) if preset else None
        if preset and not P:
            raise ValueError("没有「%s」这种材质预设：可以用 %s" % (preset, " / ".join(PRESET_NAMES)))
        base = color or (P and P["color"]) or "#cccccc"
        m = bpy.data.materials.new(name or (obj.name + "-" + (str(preset) if preset else "材质")))
        m.use_nodes = True
        nt = m.node_tree
        b = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        def put(keys, val):
            for k in keys:
                if k in b.inputs:
                    b.inputs[k].default_value = val
                    return True
            return False
        put(["Base Color"], _hex(base))
        put(["Metallic"], float(metallic if metallic is not None else (P or {}).get("metallic", 0.0)))
        put(["Roughness"], float(roughness if roughness is not None else (P or {}).get("roughness", 0.5)))
        if P and P.get("transmission"):
            put(["Transmission Weight", "Transmission"], float(P["transmission"]))
            put(["IOR"], float(P.get("ior", 1.45)))
        if P and P.get("coat"):
            put(["Coat Weight", "Clearcoat"], float(P["coat"]))
        if emission is not None or (P and P.get("emission")):
            put(["Emission Color", "Emission"], _hex(emission if emission is not None else P["emission"]))
            put(["Emission Strength"], float(strength if emission is not None else P.get("strength", 1.0)))
        if alpha < 1 or (P and P.get("alpha", 1) < 1):
            put(["Alpha"], float(min(alpha, (P or {}).get("alpha", 1))))
            for attr, val in (("blend_method", "BLEND"), ("surface_render_method", "BLENDED")):
                try:
                    setattr(m, attr, val)
                except Exception:
                    pass
        if P and P.get("tex"):
            try:
                _texture(nt, b, P, _hex(base), float(scale or P.get("scale", 5)))
            except Exception:
                pass   # 纹理没接上就用纯色，不影响
        m.diffuse_color = _hex(base)
        if obj.data is not None and hasattr(obj.data, "materials"):
            if replace:
                obj.data.materials.clear()
            obj.data.materials.append(m)
        return m

    def light(self, kind="SUN", energy=None, loc=(4, -4, 6), color="#ffffff", look_at=(0, 0, 0), size=1.0, name=None):
        """加灯：SUN 太阳光 / POINT 点光 / AREA 面光 / SPOT 聚光。energy 不写按种类给一个合适的亮度。"""
        kind = kind.upper()
        d = bpy.data.lights.new(name or ("灯-" + kind), kind)
        d.energy = energy if energy is not None else {"SUN": 3.0, "POINT": 800.0, "AREA": 400.0, "SPOT": 1000.0}.get(kind, 100.0)
        d.color = _hex(color)[:3]
        if kind == "AREA":
            d.size = size
        o = self._link(bpy.data.objects.new(name or ("灯-" + kind), d))
        o.location = loc
        if look_at is not None:
            self.look_at(o, look_at)
        return o

    def camera(self, loc=(7, -7, 5), look_at=(0, 0, 0.5), lens=50, active=True, name="镜头"):
        """加一个摄像机，对准 look_at（坐标或物体名），active=True 设成渲染用的镜头。"""
        d = bpy.data.cameras.new(name)
        d.lens = lens
        o = self._link(bpy.data.objects.new(name, d))
        o.location = loc
        self.look_at(o, look_at)
        if active:
            bpy.context.scene.camera = o
        return o

    def frame_all(self, cam=None, view="iso"):
        """让摄像机把所有东西都框进来：view = front / back / left / right / top / iso"""
        cam = cam or bpy.context.scene.camera or self.camera()
        if isinstance(cam, str):
            cam = self.obj(cam)
        _frame_cam(cam, view)
        return cam

    def look_at(self, obj, target):
        if isinstance(obj, str):
            obj = self.obj(obj)
        t = self.obj(target).matrix_world.translation if isinstance(target, str) else Vector(target)
        bpy.context.view_layer.update()
        q = (t - obj.matrix_world.translation).to_track_quat("-Z", "Y")
        if obj.parent:   # 有父物体：朝向要换算到父物体的坐标里
            q = obj.parent.matrix_world.to_quaternion().inverted() @ q
        obj.rotation_euler = q.to_euler()
        return obj

    def key(self, obj, frame, location=None, rotation=None, scale=None, interp=None, **props):
        """在第 frame 帧打关键帧：location=(x,y,z)，rotation=(角度)，scale=数字或三元组；也能写别的属性，比如 key(o, 1, hide_render=False)。interp：LINEAR / BEZIER / CONSTANT"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        if location is not None:
            obj.location = location
            obj.keyframe_insert("location", frame=frame)
        if rotation is not None:
            obj.rotation_euler = [math.radians(a) for a in rotation]
            obj.keyframe_insert("rotation_euler", frame=frame)
        if scale is not None:
            obj.scale = scale if isinstance(scale, (list, tuple)) else (scale, scale, scale)
            obj.keyframe_insert("scale", frame=frame)
        for k, v in props.items():
            setattr(obj, k, v)
            obj.keyframe_insert(k, frame=frame)
        if interp:
            self.ease(obj, interp)
        return obj

    def ease(self, obj, interp="BEZIER"):
        """改这个物体所有关键帧的过渡：LINEAR 匀速 / BEZIER 缓入缓出 / CONSTANT 跳变"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        for fc in self._fcurves(obj):
            for kp in fc.keyframe_points:
                kp.interpolation = interp.upper()
        return obj

    def _fcurves(self, obj):
        ad = obj.animation_data
        if not ad or not ad.action:
            return []
        act = ad.action
        if hasattr(act, "fcurves") and len(getattr(act, "fcurves", [])):
            return list(act.fcurves)
        out = []   # Blender 4.4+ 分层动作
        for layer in getattr(act, "layers", []):
            for strip in layer.strips:
                for bag in getattr(strip, "channelbags", []):
                    out.extend(bag.fcurves)
        return out

    def frames(self, start=1, end=120, fps=24):
        sc = bpy.context.scene
        sc.frame_start, sc.frame_end = int(start), int(end)
        sc.render.fps = int(fps)
        return (sc.frame_start, sc.frame_end, sc.render.fps)

    def turntable(self, target=(0, 0, 0.5), frames=120, radius=None, height=None, cam=None):
        """转台展示：摄像机绕着 target 转一整圈（frames 帧），做展示动画用"""
        c, r = _bbox()
        if isinstance(target, str):
            target = tuple(self.obj(target).matrix_world.translation)
        radius = radius or r * 3.2
        height = height if height is not None else c.z + r * 1.1
        piv = self.add("empty", name="转台中心", loc=target)
        cam = cam or bpy.context.scene.camera or self.camera()
        if isinstance(cam, str):
            cam = self.obj(cam)
        cam.parent = piv
        cam.location = (0, -radius, height - target[2])
        self.look_at(cam, target)
        sc = bpy.context.scene
        self.frames(sc.frame_start, sc.frame_start + frames - 1, sc.render.fps)
        self.key(piv, sc.frame_start, rotation=(0, 0, 0))
        self.key(piv, sc.frame_start + frames, rotation=(0, 0, 360), interp="LINEAR")
        return piv

    def world(self, color="#20232a", strength=1.0):
        """背景颜色 / 环境光"""
        w = bpy.context.scene.world or bpy.data.worlds.new("World")
        bpy.context.scene.world = w
        w.use_nodes = True
        bg = next((n for n in w.node_tree.nodes if n.type == "BACKGROUND"), None)
        if bg:
            bg.inputs[0].default_value = _hex(color)
            bg.inputs[1].default_value = strength
        return w

    def parent(self, child, parent, keep=True):
        if isinstance(child, str):
            child = self.obj(child)
        if isinstance(parent, str):
            parent = self.obj(parent)
        mw = child.matrix_world.copy()
        child.parent = parent
        if keep:
            child.matrix_world = mw
        return child

    def delete(self, *names):
        """删物体（名字或物体）"""
        n = 0
        for x in names:
            o = bpy.data.objects.get(x) if isinstance(x, str) else x
            if o:
                bpy.data.objects.remove(o, do_unlink=True)
                n += 1
        return n

    def clear(self, keep_camera=False, keep_lights=False):
        """清空场景（新做一个之前用）"""
        for o in list(bpy.data.objects):
            if (keep_camera and o.type == "CAMERA") or (keep_lights and o.type == "LIGHT"):
                continue
            bpy.data.objects.remove(o, do_unlink=True)
        for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.curves, bpy.data.lights, bpy.data.cameras):
            for d in list(coll):
                if d.users == 0:
                    coll.remove(d)
        return True

    def modifier(self, obj, kind="SUBSURF", **opts):
        """加修改器：SUBSURF 细分（levels=2）/ BEVEL 倒角（width=0.05）/ SOLIDIFY 加厚 / ARRAY 阵列（count=5）/ MIRROR 镜像 / BOOLEAN 布尔（object=另一个物体, operation=DIFFERENCE）"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        m = obj.modifiers.new(kind.title(), kind.upper())
        for k, v in opts.items():
            if k == "object" and isinstance(v, str):
                v = self.obj(v)
            setattr(m, k, v)
        return m

    # ------------------------------------------------ 做得好看、尺寸对：按真实尺寸摆、材质预设、一键灯光
    def box(self, name, size=(1, 1, 1), at=(0, 0, 0), rot=(0, 0, 0), collection=None, bevel=None, preset=None, color=None):
        """按真实尺寸放一个长方体：size=(长 x, 宽 y, 高 z) 米；at=(x, y, 底面的 z)——底面放在 at 的高度上（摆在地上就写 z=0，放在 0.75 米高的桌面上就写 0.75）。
        bevel=0.01 倒个小角更真实；preset / color 顺手上材质。"""
        o = self.add("cube", name=name, size=1.0, loc=(at[0], at[1], at[2] + size[2] / 2.0), rot=rot, collection=collection)
        o.scale = (float(size[0]), float(size[1]), float(size[2]))
        self.apply_scale(o)
        if bevel:
            self.bevel(o, bevel)
        if preset or color:
            self.mat(o, color=color or "#cccccc", preset=preset)
        return o

    def cyl(self, name, r=0.5, h=1.0, at=(0, 0, 0), rot=(0, 0, 0), segments=32, collection=None, preset=None, color=None, cone=False):
        """按真实尺寸放圆柱（柱子、桌腿、杯子）：r 半径、h 高（米），at=(x, y, 底面的 z)。cone=True 是圆锥。"""
        o = self.add("cone" if cone else "cylinder", name=name, size=1.0, loc=(at[0], at[1], at[2] + h / 2.0), rot=rot, segments=segments, collection=collection)
        o.scale = (r * 2, r * 2, h)
        self.apply_scale(o)
        if preset or color:
            self.mat(o, color=color or "#cccccc", preset=preset)
        return o

    def apply_scale(self, obj):
        """把缩放写进网格（尺寸不变，scale 回到 1）：倒角、阵列、贴图才不会被拉歪"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        if obj.type == "MESH" and tuple(obj.scale) != (1.0, 1.0, 1.0):
            obj.data.transform(Matrix.Diagonal((obj.scale[0], obj.scale[1], obj.scale[2], 1.0)))
            obj.scale = (1, 1, 1)
            obj.data.update()
        return obj

    def bevel(self, obj, width=0.02, segments=3):
        """倒角（边缘不再是刀切的直角，打光后好看很多）"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        self.apply_scale(obj)
        m = obj.modifiers.new("倒角", "BEVEL")
        m.width = float(width)
        m.segments = int(segments)
        try:
            m.limit_method = "ANGLE"
        except Exception:
            pass
        return m

    def smooth(self, obj, on=True):
        """光滑着色（球、圆柱、曲面用；方块别用）"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        if obj.type == "MESH":
            for p in obj.data.polygons:
                p.use_smooth = bool(on)
        return obj

    def array(self, obj, count=5, offset=(1.2, 0, 0)):
        """阵列：一排桌子、一排窗户。offset 是每个之间相隔多少米（x, y, z）"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        m = obj.modifiers.new("阵列", "ARRAY")
        m.count = int(count)
        m.use_relative_offset = False
        m.use_constant_offset = True
        m.constant_offset_displace = offset
        return m

    def cut(self, obj, cutter, hide=True):
        """在 obj 上挖洞（门洞、窗洞）：cutter 是挖掉的那块形状（物体或名字），做完自动藏起来"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        if isinstance(cutter, str):
            cutter = self.obj(cutter)
        m = obj.modifiers.new("挖洞-" + cutter.name, "BOOLEAN")
        m.operation = "DIFFERENCE"
        m.object = cutter
        if hide:
            cutter.hide_render = True
            cutter.display_type = "WIRE"
            try:
                cutter.hide_set(True)
            except Exception:
                cutter.hide_viewport = True
        return m

    def group(self, name, *objs):
        """把几个物体放进一个集合（一栋房子 / 一套桌椅），老师在大纲里好找"""
        col = bpy.data.collections.get(name)
        if not col:
            col = bpy.data.collections.new(name)
            bpy.context.scene.collection.children.link(col)
        for o in objs:
            if isinstance(o, str):
                o = self.obj(o)
            for c in list(o.users_collection):
                c.objects.unlink(o)
            col.objects.link(o)
        return col

    def ground(self, size=30, preset="草地", name="地面"):
        """铺一块地面（默认草地），东西放在上面才不像飘在空中"""
        o = bpy.data.objects.get(name)
        if not o:
            o = self.add("plane", name=name, size=size)
        o["lx_ground"] = True
        self.mat(o, preset=preset)
        return o

    def studio(self, target=None, style="day", ground=None, camera=True, view="iso"):
        """一键把画面弄好看：天空 / 环境光 + 主光 + 补光 + 轮廓光，色彩管理用 AgX/Filmic，镜头对准整体。
        style：day 白天 / soft 柔和室内 / night 夜晚 / studio 摄影棚（灰背景）。ground="草地" 顺手铺地面。重复调会替换之前的灯。"""
        for o in list(bpy.data.objects):
            if o.get("lx_studio"):
                bpy.data.objects.remove(o, do_unlink=True)
        if ground:
            self.ground(preset=ground)
        S = {"day": ("#bcd7f2", 1.0, "#fff4e0", 3.5), "soft": ("#e9e4dc", 0.8, "#fff1dd", 2.0), "night": ("#0b1430", 0.25, "#9db8ff", 0.8), "studio": ("#5a5f66", 0.6, "#ffffff", 3.0)}
        sky, sky_s, sun_c, sun_e = S.get(style, S["day"])
        self.world(sky, sky_s)
        c, r = _bbox()
        r = max(r, 1.0)
        made = []
        if style in ("day", "night"):
            s = self.light("SUN", energy=sun_e, loc=(c.x + r, c.y - r, c.z + 2 * r), color=sun_c, look_at=tuple(c), name="主光-太阳")
            try:
                s.data.angle = math.radians(3)
            except Exception:
                pass
            made.append(s)
        else:
            made.append(self.light("AREA", energy=600 * r * r / 4, loc=(c.x + 1.5 * r, c.y - 1.5 * r, c.z + 1.8 * r), color=sun_c, look_at=tuple(c), size=r, name="主光"))
        made.append(self.light("AREA", energy=150 * r * r / 4, loc=(c.x - 1.8 * r, c.y - 1.0 * r, c.z + r), look_at=tuple(c), size=r * 1.5, name="补光"))
        made.append(self.light("AREA", energy=250 * r * r / 4, loc=(c.x, c.y + 2 * r, c.z + 1.5 * r), look_at=tuple(c), size=r, name="轮廓光"))
        for o in made:
            o["lx_studio"] = True
        sc = bpy.context.scene
        vs = sc.view_settings
        for vt in ("AgX", "Filmic"):
            try:
                vs.view_transform = vt
                break
            except Exception:
                continue
        try:
            sc.render.engine = _engine("eevee")
        except Exception:
            pass
        ee = getattr(sc, "eevee", None)
        for attr, val in (("use_gtao", True), ("use_soft_shadows", True), ("use_raytracing", True), ("use_shadows", True)):
            try:
                setattr(ee, attr, val)
            except Exception:
                pass
        cam = None
        if camera:
            cam = sc.camera or self.camera()
            self.frame_all(cam, view=view)
        return {"lights": [o.name for o in made], "camera": cam.name if cam else None, "style": style}

    def on(self, obj, base, center=False, gap=0.0):
        """把 obj 放到 base 上面：obj 的底面贴着 base 的顶面（base="ground" 就是放到地上）。center=True 顺便水平居中到 base 中间"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        bpy.context.view_layer.update()
        lo, hi = _wbox(obj)
        if base in ("ground", "地面", "地上", None):
            gs = [o for o in _solids() if o != obj and _is_ground(o, _wbox(o))]
            top = max([_wbox(g)[1].z for g in gs], default=0.0)
            obj.location.z += top + gap - lo.z
            return obj
        if isinstance(base, str):
            base = self.obj(base)
        blo, bhi = _wbox(base)
        obj.location.z += bhi.z + gap - lo.z
        if center:
            obj.location.x += (blo.x + bhi.x) / 2 - (lo.x + hi.x) / 2
            obj.location.y += (blo.y + bhi.y) / 2 - (lo.y + hi.y) / 2
        return obj

    def next_to(self, obj, other, side="right", gap=0.0, align=True):
        """把 obj 贴着 other 放：side = right(+x) / left(-x) / back(+y) / front(-y) / top / bottom；gap 留多少米；align=True 另外两个方向对齐中心（上下方向对齐底面）"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        if isinstance(other, str):
            other = self.obj(other)
        bpy.context.view_layer.update()
        lo, hi = _wbox(obj)
        olo, ohi = _wbox(other)
        ax = {"right": (0, 1), "left": (0, -1), "back": (1, 1), "front": (1, -1), "top": (2, 1), "bottom": (2, -1),
              "右": (0, 1), "左": (0, -1), "后": (1, 1), "前": (1, -1), "上": (2, 1), "下": (2, -1)}.get(side)
        if not ax:
            raise ValueError("side 只能是 right / left / back / front / top / bottom")
        i, sgn = ax
        d = [0.0, 0.0, 0.0]
        d[i] = (ohi[i] + gap - lo[i]) if sgn > 0 else (olo[i] - gap - hi[i])
        if align:
            for j in range(3):
                if j == i:
                    continue
                d[j] = (olo[j] - lo[j]) if j == 2 else ((olo[j] + ohi[j]) / 2 - (lo[j] + hi[j]) / 2)
        obj.location = obj.location + Vector(d)
        return obj

    def check(self):
        """检查做出来的东西：没材质、穿到地下、悬空、尺寸离谱、重叠、默认名字、没灯没镜头。返回问题列表（空的就是没问题）"""
        return _check()


lx = _LX()


# ---------------------------------------------------------------- 命令
BAD = re.compile(r"\b(subprocess|os\.system|os\.popen|os\.remove|os\.unlink|os\.rmdir|shutil\.rmtree|shutil\.move|socket|urllib|requests|http\.client|ctypes|__import__|importlib|open_mainfile|quit_blender|sys\.exit)\b")


def cmd_ping(a):
    return {"blender": bpy.app.version_string, "file": bpy.data.filepath or "", "objects": len(bpy.data.objects), "background": bool(bpy.app.background), "addon": ADDON_HASH}


def cmd_scene(a):
    sc = bpy.context.scene
    objs = list(sc.objects)
    lim = int(a.get("limit") or 80)
    return {
        "blender": bpy.app.version_string, "file": os.path.basename(bpy.data.filepath) or "（没存过）", "scene": sc.name,
        "unit": sc.unit_settings.system, "frames": [sc.frame_start, sc.frame_end], "fps": sc.render.fps, "frame_now": sc.frame_current,
        "engine": sc.render.engine, "resolution": [sc.render.resolution_x, sc.render.resolution_y],
        "camera": sc.camera.name if sc.camera else None, "count": len(objs),
        "objects": [_obj_brief(o) for o in objs[:lim]], **({"more": len(objs) - lim} if len(objs) > lim else {}),
        "collections": [c.name for c in bpy.data.collections][:30],
        "selected": [o.name for o in getattr(bpy.context, "selected_objects", None) or []][:30],
        "active": bpy.context.active_object.name if getattr(bpy.context, "active_object", None) else None,
    }


def cmd_object(a):
    o = lx.obj(a.get("name", ""))
    d = _obj_brief(o)
    if o.type == "MESH":
        me = o.data
        d["mesh"] = {"verts": len(me.vertices), "faces": len(me.polygons), "smooth": any(p.use_smooth for p in me.polygons[:200])}
    mats = []
    for s in o.material_slots:
        m = s.material
        if not m:
            continue
        info = {"name": m.name}
        if m.use_nodes:
            b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if b:
                for k in ("Base Color", "Metallic", "Roughness", "Alpha"):
                    if k in b.inputs:
                        v = b.inputs[k].default_value
                        info[k] = _v(v) if hasattr(v, "__len__") else round(v, 3)
            info["nodes"] = [n.type for n in m.node_tree.nodes][:20]
        mats.append(info)
    d["materials"] = mats
    d["modifiers"] = [{"name": m.name, "type": m.type} for m in getattr(o, "modifiers", [])]
    d["children"] = [c.name for c in o.children]
    d["keyframes"] = {fc.data_path + "[%d]" % fc.array_index: [int(k.co[0]) for k in fc.keyframe_points][:20] for fc in lx._fcurves(o)}
    d["props"] = {k: str(o[k])[:80] for k in o.keys() if not k.startswith("_")}
    return d


def _hint(msg):
    h = []
    if "NoneType" in msg:
        h.append("拿到的是 None：名字写错了，或者物体 / 节点不存在。先 blender_scene 看清楚现有的名字，或者用 lx.obj('名字')（找不到会列出现有的）")
    if "poll()" in msg or "context is incorrect" in msg or "Context" in msg:
        h.append("bpy.ops 需要界面上下文，这里用不了：改用 bpy.data 的写法，或者 lx.add / lx.mat / lx.key 这些帮手")
    if "unexpected keyword" in msg or "takes" in msg and "argument" in msg:
        h.append("参数名 / 个数不对：lx 帮手的参数看 RULES 里的写法；bpy.ops 的参数先 blender_api 查")
    if "KeyError" in msg and ("input" in msg or "bpy_prop_collection" in msg):
        h.append("节点接口在 Blender 4.x 改了名（比如 Emission → Emission Color、Specular → Specular IOR Level、Subsurface → Subsurface Weight）：材质用 lx.mat，或者先 blender_api 查一下")
    if "'BlendData' object has no attribute 'collection'" in msg:
        h.append("把物体放进场景要写 C.scene.collection.objects.link(o)（bpy.data 里是 collections，复数）；更省事用 lx.box / lx.add，会自动放进场景")
    if "has no attribute" in msg:
        h.append("这个版本没有这个属性 / 函数：用 blender_api 查正确的名字，不要猜")
    if "enum" in msg and "not found" in msg:
        h.append("枚举值写错了：报错里列着能用的值，从里面挑；渲染引擎用 lx 的写法或 blender_render 的 engine 参数")
    return h


# ---------------------------------------------------------------- 质量检查（不用看图也能查出来的毛病：没材质、穿地、悬空、尺寸离谱、重叠、默认名字、没灯没镜头）
DEFAULT_NAME = re.compile(r"^(Cube|Sphere|Cylinder|Plane|Cone|Torus|Icosphere|Suzanne|cube|sphere|cylinder|plane|cone|torus|ico|monkey)(\.\d+)?$")


def _check():
    sc = bpy.context.scene
    issues, tips = [], []
    meshes = [o for o in sc.objects if o.type in ("MESH", "CURVE", "FONT") and o.visible_get()][:400]
    box = {}
    for o in meshes:
        pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
        box[o.name] = (Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))), Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))
    has_ground = any(o.get("lx_ground") for o in meshes) or any((box[o.name][1] - box[o.name][0]).z < 0.05 and (box[o.name][1] - box[o.name][0]).x > 5 for o in meshes)
    nomat = [o.name for o in meshes if o.type == "MESH" and not any(s.material for s in o.material_slots)]
    if nomat:
        issues.append("没有材质（渲染出来是一片灰白）：%s → lx.mat(名字, preset='木头 / 砖墙 / 白墙 / 玻璃 / 金属…') 或 color=" % "、".join(nomat[:12]))
    defaults = [o.name for o in meshes if DEFAULT_NAME.match(o.name)]
    if defaults:
        tips.append("还是默认名字：%s → 改成好认的中文名（老师会按名字说「把桌子挪一下」）" % "、".join(defaults[:12]))
    for o in meshes:
        lo, hi = box[o.name]
        d = hi - lo
        if o.get("lx_ground"):
            continue
        if max(d) > 300:
            issues.append("「%s」大得离谱（%.0f 米）：单位是米，检查 size / scale" % (o.name, max(d)))
        elif max(d) < 0.005:
            issues.append("「%s」小得看不见（%.4f 米）" % (o.name, max(d)))
        if has_ground and lo.z < -0.03:
            issues.append("「%s」有一部分在地面以下（最低 z=%.2f）：用 lx.box / lx.cyl 的 at=(x, y, 底面高度) 摆，底面放在 0 上" % (o.name, lo.z))
    names = list(box)
    for i, a in enumerate(names):
        for b in names[i + 1:i + 200]:
            if (box[a][0] - box[b][0]).length < 0.01 and (box[a][1] - box[b][1]).length < 0.01:
                issues.append("「%s」和「%s」完全重叠（重复建了一次？）" % (a, b))
    L = _layout()
    for f in L["floating"][:15]:
        issues.append("「%s」悬空：底面离下面的「%s」还有 %.2f 米 → %s" % (f["name"], f["above"], f["gap"], f["fix"]))
    for g in L["loose_piles"][:6]:
        issues.append("散开了：%s 这一堆既没挨着地面也没挨着别的部件（东西要拼在一起：用 on= / next_to= 贴上去）" % "、".join(g))
    if L["far"]:
        tips.append("离主体很远：%s（是不是放错位置了）" % "、".join(L["far"]))
    if not any(o.type == "LIGHT" for o in sc.objects):
        issues.append("场景里没有灯（画面会很平、发灰）：做完调一次 lx.studio()（白天）或 lx.studio(style='soft')（室内）")
    if not sc.camera:
        issues.append("没有镜头：lx.camera() 或 lx.studio() 会放一个并对准")
    return {"ok": not issues, "issues": issues[:30], "tips": tips[:15], "objects": len(meshes),
            "note": "issues 要改；tips 看情况。改完再 blender_check 一次，然后 blender_look 看一眼" if issues or tips else "没查出问题，用 blender_look 看一眼效果"}


def cmd_check(a):
    return _check()


# ---------------------------------------------------------------- 代码自动适配这台 Blender 的版本（模型常写老版本 / 新版本的写法）
PRINCIPLED_RENAMES = {"Specular": "Specular IOR Level", "Emission": "Emission Color", "Subsurface": "Subsurface Weight", "Clearcoat Roughness": "Coat Roughness",
                      "Clearcoat": "Coat Weight", "Transmission": "Transmission Weight", "Sheen": "Sheen Weight"}


def _compat(code):
    fixes = []
    c = code.strip("\n")
    m = re.match(r"^\s*```[\w+-]*\s*\n(.*?)\n?\s*```\s*$", c, re.S)
    if m:
        c = m.group(1)
        fixes.append("去掉了代码外面的 ``` 标记")
    ver = tuple(getattr(bpy.app, "version", (4, 2, 0)))
    if ver >= (4, 0, 0):
        def rn(mm):
            fixes.append("材质接口「%s」在 Blender 4.x 改名叫「%s」，已替换" % (mm.group(2), PRINCIPLED_RENAMES[mm.group(2)]))
            return "inputs[%s%s%s]" % (mm.group(1), PRINCIPLED_RENAMES[mm.group(2)], mm.group(1))
        c = re.sub(r"""inputs\[\s*(['"])(Specular|Emission|Subsurface|Clearcoat Roughness|Clearcoat|Transmission|Sheen)\1\s*\]""", rn, c)
    if ver >= (4, 1, 0):
        out = []
        for ln in c.split("\n"):
            if re.match(r"^\s*[\w.\[\]'\"]+\.(use_auto_smooth|auto_smooth_angle)\s*=", ln):
                out.append(re.match(r"^(\s*)", ln).group(1) + "pass  # Blender 4.1+ 没有 " + re.search(r"(use_auto_smooth|auto_smooth_angle)", ln).group(1))
                fixes.append("Blender 4.1 起没有 use_auto_smooth / auto_smooth_angle，那一行跳过了（要光滑用 lx.smooth）")
            else:
                out.append(ln)
        c = "\n".join(out)
        c2 = re.sub(r"shade_smooth\(\s*use_auto_smooth\s*=\s*\w+\s*\)", "shade_smooth()", c)
        if c2 != c:
            fixes.append("shade_smooth 去掉了 use_auto_smooth 参数")
            c = c2
    c2 = re.sub(r"\b(D|bpy\.data)\.collection\.objects\.link\(", "C.scene.collection.objects.link(", c)
    if c2 != c:
        fixes.append("bpy.data 没有 collection：改成 C.scene.collection.objects.link（放进场景）")
        c = c2
    try:
        items = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
        for a, b in (("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"), ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT")):
            if re.search(r"['\"]%s['\"]" % a, c) and a not in items and b in items:
                c = re.sub(r"(['\"])%s\1" % a, r"\g<1>%s\g<1>" % b, c)
                fixes.append("这台 Blender 的 EEVEE 叫 %s，已替换" % b)
                break
    except Exception:
        pass
    return c, fixes


def cmd_run(a):
    code = str(a.get("code") or "")
    if not code.strip():
        raise ValueError("代码是空的")
    code, fixes = _compat(code)
    m = BAD.search(code)
    if m and not a.get("trusted"):
        raise PermissionError("为了安全，这里不能用「%s」：只操作 Blender 里的东西；存文件、导入导出用 blender_file，渲染用 blender_render" % m.group(1))
    try:
        bpy.ops.ed.undo_push(message="捞小智：" + str(a.get("goal") or "改动")[:60])
    except Exception:
        pass
    _last_undo.append(time.time())
    before = _state()
    ns = {"bpy": bpy, "C": bpy.context, "D": bpy.data, "math": math, "mathutils": mathutils, "Vector": Vector, "Matrix": Matrix, "Euler": Euler, "lx": lx, "result": None}
    buf = io.StringIO()
    t0 = time.time()
    try:
        with contextlib.redirect_stdout(buf):
            exec(compile(code, "<捞小智>", "exec"), ns)
    except Exception as e:
        tb = traceback.extract_tb(e.__traceback__)
        line = next((f.lineno for f in reversed(tb) if f.filename == "<捞小智>"), None)
        lines = code.splitlines()
        msg = "%s: %s" % (type(e).__name__, e)
        return {"ok": False, "error": msg[:900], "line": line, "code_line": lines[line - 1].strip()[:200] if line and line <= len(lines) else None,
                "printed": buf.getvalue()[-1500:], "hints": _hint(msg), "changes_before_error": _diff(before, _state()), **({"auto_fixed": fixes} if fixes else {}),
                "note": "出错之前做了的改动还在（changes_before_error）；改好代码再跑，或者 blender_undo 撤掉这一步"}
    r = ns.get("result")
    try:
        json.dumps(r)
    except Exception:
        r = str(r)
    try:
        bpy.context.view_layer.update()
    except Exception:
        pass
    warn = []
    try:   # 每跑完一步顺手看一下有没有拼歪（悬空、散开）：模型马上就知道，不用等到最后
        warn = _layout_text(_layout())[:6]
    except Exception:
        pass
    return {"ok": True, "printed": buf.getvalue()[-3000:], "result": r, "changes": _diff(before, _state()), "secs": round(time.time() - t0, 2), **({"auto_fixed": fixes} if fixes else {}),
            **({"layout_warnings": warn, "layout_note": "这些是现在算出来的拼接问题：这一步就该贴上的马上用 blender_edit 的 on / next_to 修；还没做到的部分可以先不管，交差前都要修好"} if warn else {})}


def cmd_api(a):
    """查 Blender 的接口：bpy.ops.xxx.yyy 的参数、bpy.types.Xxx 的属性、某个节点的输入输出；或者用关键词搜"""
    q = str(a.get("query") or "").strip()
    if not q:
        raise ValueError("要查什么？比如 bpy.ops.mesh.primitive_cylinder_add、Object、ShaderNodeBsdfPrincipled，或者一个关键词")
    def props(rna):
        out = []
        for p in rna.properties:
            if p.identifier == "rna_type":
                continue
            d = {"name": p.identifier, "type": p.type}
            if p.type == "ENUM":
                d["values"] = [e.identifier for e in p.enum_items][:30]
            elif p.type in ("FLOAT", "INT") and getattr(p, "array_length", 0):
                d["len"] = p.array_length
            if p.description:
                d["desc"] = p.description[:80]
            out.append(d)
        return out[:80]
    if q.startswith("bpy.ops."):
        _, _, mod, fn = q.split(".", 3)
        op = getattr(getattr(bpy.ops, mod), fn)
        rna = op.get_rna_type()
        return {"operator": q, "desc": rna.description, "params": props(rna), "note": "bpy.ops 在这里常常因为没有界面上下文用不了；能用 bpy.data / lx 帮手的优先用那些"}
    name = q.replace("bpy.types.", "")
    t = getattr(bpy.types, name, None)
    if t is not None:
        out = {"type": name, "desc": t.bl_rna.description, "props": props(t.bl_rna), "functions": [f.identifier for f in t.bl_rna.functions][:60]}
        if name.startswith("ShaderNode") or name.startswith("GeometryNode") or name.startswith("CompositorNode"):
            try:
                nt = bpy.data.node_groups.new("_probe", "ShaderNodeTree" if name.startswith("ShaderNode") else "GeometryNodeTree" if name.startswith("GeometryNode") else "CompositorNodeTree")
                n = nt.nodes.new(name)
                out["inputs"] = [s.name for s in n.inputs]
                out["outputs"] = [s.name for s in n.outputs]
                bpy.data.node_groups.remove(nt)
            except Exception as e:
                out["inputs_error"] = str(e)[:120]
        return out
    # 关键词搜：在 bpy.types 和 bpy.ops 里找名字带它的
    k = q.lower()
    types = [n for n in dir(bpy.types) if k in n.lower()][:40]
    ops = []
    for mod in dir(bpy.ops):
        if mod.startswith("_"):
            continue
        try:
            for fn in dir(getattr(bpy.ops, mod)):
                if k in fn.lower() or k in mod.lower():
                    ops.append("bpy.ops.%s.%s" % (mod, fn))
        except Exception:
            pass
    return {"search": q, "types": types, "ops": ops[:60], "note": "再用完整的名字查一次就能看到参数 / 属性"}


def _out(name, ext):
    os.makedirs(OUT, exist_ok=True)
    base = re.sub(r"[\\/:*?\"<>|\s]+", "_", str(name or "blender"))[:40] or "blender"
    return os.path.join(OUT, "%s-%s.%s" % (base, time.strftime("%m%d-%H%M%S"), ext))


@contextlib.contextmanager
def _render_settings(sc):
    r = sc.render
    ims = r.image_settings
    keep = {"engine": r.engine, "x": r.resolution_x, "y": r.resolution_y, "pct": r.resolution_percentage, "path": r.filepath, "fmt": ims.file_format,
            "cam": sc.camera, "fs": sc.frame_start, "fe": sc.frame_end, "media": getattr(ims, "media_type", None)}
    try:
        yield r
    finally:
        try:
            if keep["media"] is not None and getattr(ims, "media_type", None) != keep["media"]:
                ims.media_type = keep["media"]
            ims.file_format = keep["fmt"]
        except Exception:
            pass
        r.engine, r.resolution_x, r.resolution_y, r.resolution_percentage, r.filepath = keep["engine"], keep["x"], keep["y"], keep["pct"], keep["path"]
        sc.camera = keep["cam"]
        sc.frame_start, sc.frame_end = keep["fs"], keep["fe"]


def _set_png(ims):
    if hasattr(ims, "media_type"):
        try:
            ims.media_type = "IMAGE"
        except Exception:
            pass
    ims.file_format = "PNG"


def _viewport_shot(f):
    """Blender 窗口里 3D 视图现在的样子（和老师在 Blender 里看到的一样）；后台模式 / 找不到 3D 视图就返回 False"""
    if bpy.app.background:
        return False
    for win in bpy.context.window_manager.windows:
        for area in win.screen.areas:
            if area.type != "VIEW_3D":
                continue
            region = next((r for r in area.regions if r.type == "WINDOW"), None)
            if not region:
                continue
            with bpy.context.temp_override(window=win, area=area, region=region):
                area.tag_redraw()
                try:   # 刚改完东西，3D 视图还没重画：先让它画一遍再截
                    bpy.ops.wm.redraw_timer(type="DRAW_WIN_SWAP", iterations=1)
                except Exception:
                    pass
                bpy.ops.screen.screenshot_area(filepath=f)
            return os.path.exists(f)
    return False


def cmd_shot(a):
    """快照：view=viewport 截 Blender 窗口里的 3D 视图；其他（camera / iso / front…）用 Workbench 很快地渲一张小图"""
    sc = bpy.context.scene
    view = a.get("view") or ("camera" if sc.camera else "iso")
    if view == "multi":
        return _shot_multi(a)
    f = _out("快照", "png")
    if view == "viewport":
        try:
            if _viewport_shot(f):
                return {"image": f, "view": "viewport"}
        except Exception:
            pass
        view = "camera" if sc.camera else "iso"   # 截不了窗口：退回渲一张
    tmp = None
    with _render_settings(sc) as r:
        r.engine = "BLENDER_WORKBENCH"
        try:
            sc.display.shading.light = "STUDIO"
            sc.display.shading.color_type = "MATERIAL"
        except Exception:
            pass
        r.resolution_x, r.resolution_y, r.resolution_percentage = int(a.get("w") or 800), int(a.get("h") or 600), 100
        if view != "camera" or not sc.camera:
            d = bpy.data.cameras.new("_快照镜头")
            tmp = bpy.data.objects.new("_快照镜头", d)
            sc.collection.objects.link(tmp)
            _frame_cam(tmp, view if view in VIEWS else "iso")
            sc.camera = tmp
        _set_png(r.image_settings)
        r.filepath = f
        try:
            bpy.ops.render.render(write_still=True)
        finally:
            if tmp:
                cd = tmp.data
                bpy.data.objects.remove(tmp, do_unlink=True)
                bpy.data.cameras.remove(cd)
    return {"image": f, "view": view}


# ---------------------------------------------------------------- 几何「眼睛」：不靠看图也知道东西是不是拼在一起（悬空、散成几堆、离得太远、穿到地下）
def _wbox(o):
    pts = [o.matrix_world @ Vector(c) for c in o.bound_box]
    return (Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))), Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))))


def _solids(limit=200):
    return [o for o in bpy.context.scene.objects if o.type in ("MESH", "CURVE", "FONT", "META", "SURFACE") and o.visible_get()][:limit]


def _is_ground(o, b):
    d = b[1] - b[0]
    return bool(o.get("lx_ground")) or (d.z < 0.06 and d.x > 6 and d.y > 6)


def _gap(a, b):
    """两个包围盒之间的距离（挨着 / 交叠 = 0）"""
    dx = max(0.0, b[0].x - a[1].x, a[0].x - b[1].x)
    dy = max(0.0, b[0].y - a[1].y, a[0].y - b[1].y)
    dz = max(0.0, b[0].z - a[1].z, a[0].z - b[1].z)
    return math.sqrt(dx * dx + dy * dy + dz * dz)


def _xy_overlap(a, b):
    ox = min(a[1].x, b[1].x) - max(a[0].x, b[0].x)
    oy = min(a[1].y, b[1].y) - max(a[0].y, b[0].y)
    return max(0.0, ox) * max(0.0, oy)


def _layout(touch=0.03):
    """物体之间的关系：谁悬空（底下隔着多高是谁）、整个场景散成几堆、谁离大家太远"""
    objs = _solids()
    B = {o.name: _wbox(o) for o in objs}
    grounds = [o.name for o in objs if _is_ground(o, B[o.name])]
    gz = max([B[n][1].z for n in grounds], default=0.0)
    items = [o for o in objs if o.name not in grounds]
    names = [o.name for o in items]
    parent = {n: n for n in names}
    GROUND = "__ground__"
    parent[GROUND] = GROUND

    def find(x):
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def join(a, b):
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[ra] = rb
    for i, a in enumerate(names):
        if B[a][0].z <= gz + touch:
            join(a, GROUND)
        for b in names[i + 1:]:
            if _gap(B[a], B[b]) <= touch:
                join(a, b)
    floating = []
    for o in items:
        n = o.name
        lo, hi = B[n]
        if lo.z <= gz + touch or o.parent:
            continue
        if any(m != n and _gap(B[n], B[m]) <= touch for m in names):
            continue   # 挨着别的东西（挂在墙上、插在里面）
        below = [(lo.z - B[m][1].z, m) for m in names if m != n and _xy_overlap(B[n], B[m]) > 0 and B[m][1].z <= lo.z + touch]
        if below:
            g, m = min(below)
            floating.append({"name": n, "gap": round(g, 2), "above": m, "fix": "blender_edit 用 on='%s' 把它放到「%s」上面（或者本来就该挂着就挨着墙放）" % (m, m)})
        else:
            floating.append({"name": n, "gap": round(lo.z - gz, 2), "above": "地面", "fix": "blender_edit 用 on='ground' 放到地上，或者挪到该托着它的东西上"})
    groups = {}
    for n in names:
        groups.setdefault(find(n), []).append(n)
    fl = {f["name"] for f in floating}
    piles = [g for r, g in groups.items() if find(GROUND) != r and not (len(g) == 1 and g[0] in fl)]
    far = []
    if len(names) > 3:   # 离大家太远：按中位数算中心和典型距离（被远处那一个带偏）
        cs = {n: (B[n][0] + B[n][1]) / 2 for n in names}
        med = lambda xs: sorted(xs)[len(xs) // 2]
        c = Vector((med([v.x for v in cs.values()]), med([v.y for v in cs.values()]), med([v.z for v in cs.values()])))
        typ = med([(v - c).length for v in cs.values()]) or 1.0
        far = [n for n in names if (cs[n] - c).length > max(typ * 4, typ + 10)]
    return {"objects": len(names), "ground": grounds, "floating": floating, "loose_piles": [g[:8] for g in piles][:10], "far": far[:10]}


def _layout_text(L):
    out = []
    for f in L["floating"][:15]:
        out.append("「%s」悬空：底面离下面的「%s」还有 %.2f 米" % (f["name"], f["above"], f["gap"]))
    for g in L["loose_piles"][:6]:
        out.append("这一堆没挨着地面也没挨着别的：%s" % "、".join(g))
    if L["far"]:
        out.append("离主体很远（是不是放错位置了）：%s" % "、".join(L["far"]))
    return out


def _parts(objs):
    if objs in (None, "", "selected"):
        sel = [o for o in bpy.context.selected_objects] if hasattr(bpy.context, "selected_objects") else []
        if not sel and getattr(bpy.context, "active_object", None):
            sel = [bpy.context.active_object]
        if not sel:
            raise ValueError("Blender 里没有选中的物体：写上物体名字（blender_scene 看名字），或者请老师在 Blender 里点一下要改的东西")
        return sel
    if isinstance(objs, str):
        objs = [objs]
    out, miss = [], []
    for x in objs:
        o = bpy.data.objects.get(x)
        if o:
            out.append(o)
            continue
        hits = [p for p in bpy.data.objects if x and x in p.name]   # 名字写一半也认（「桌子」→ 课桌-1、课桌-2）
        if hits:
            out.extend(hits)
        else:
            miss.append(x)
    if miss:
        raise KeyError("没有这些物体：%s（现有：%s）" % ("、".join(miss), "、".join(list(bpy.data.objects.keys())[:40])))
    return out


def _vec3(v, base):
    v = list(v) + [None] * (3 - len(v)) if isinstance(v, (list, tuple)) else [v, None, None]
    return Vector(tuple(base[i] if v[i] is None else float(v[i]) for i in range(3)))


def cmd_edit(a):
    """精细修改（不用写代码）：按名字 / 选中的物体 挪、转、缩放、设尺寸、放到谁上面、贴着谁、改名、换材质、藏起来"""
    objs = _parts(a.get("objects") if a.get("objects") is not None else a.get("name"))
    try:
        bpy.ops.ed.undo_push(message="捞小智：改 " + "、".join(o.name for o in objs[:3]))
    except Exception:
        pass
    _last_undo.append(time.time())
    did = []
    for o in objs:
        if a.get("move") is not None:
            o.location = o.location + _vec3(a["move"], (0, 0, 0))
            did.append("挪")
        if a.get("to") is not None:
            o.location = _vec3(a["to"], o.location)
            did.append("移到")
        if a.get("rotate") is not None:
            r = _vec3(a["rotate"], (0, 0, 0))
            o.rotation_euler = [o.rotation_euler[i] + math.radians(r[i]) for i in range(3)]
            did.append("转")
        if a.get("rotation") is not None:
            r = _vec3(a["rotation"], [math.degrees(x) for x in o.rotation_euler])
            o.rotation_euler = [math.radians(x) for x in r]
            did.append("转到")
        if a.get("scale") is not None:
            s = a["scale"]
            s = (s, s, s) if isinstance(s, (int, float)) else _vec3(s, (1, 1, 1))
            o.scale = [o.scale[i] * s[i] for i in range(3)]
            did.append("缩放")
        if a.get("size") is not None:
            bpy.context.view_layer.update()
            o.dimensions = _vec3(a["size"], o.dimensions)
            did.append("设尺寸")
        bpy.context.view_layer.update()
        if a.get("on") is not None:
            lx.on(o, a["on"], center=bool(a.get("center")))
            did.append("放到上面")
        if a.get("next_to") is not None:
            lx.next_to(o, a["next_to"], side=a.get("side") or "right", gap=float(a.get("gap") or 0))
            did.append("贴着放")
        if a.get("preset") or a.get("color"):
            lx.mat(o, color=a.get("color"), preset=a.get("preset"))
            did.append("换材质")
        if a.get("hide") is not None:
            o.hide_viewport = o.hide_render = bool(a["hide"])
            try:
                o.hide_set(bool(a["hide"]))
            except Exception:
                pass
            did.append("藏" if a["hide"] else "显示")
        if a.get("rename") and len(objs) == 1:
            o.name = str(a["rename"])[:60]
            did.append("改名")
    bpy.context.view_layer.update()
    L = _layout()
    mine = {o.name for o in objs}
    return {"changed": [dict(_obj_brief(o), box=[_v(_wbox(o)[0], 2), _v(_wbox(o)[1], 2)]) for o in objs[:20]], "did": sorted(set(did)),
            "floating_now": [f for f in L["floating"] if f["name"] in mine]}


def cmd_delete(a):
    """删物体：名字（写一半也认）/ 选中的 / match 名字里带这几个字的 / collection 整个集合；children=True 连子物体一起删"""
    if a.get("collection"):
        col = bpy.data.collections.get(a["collection"])
        if not col:
            raise KeyError("没有叫「%s」的集合（有：%s）" % (a["collection"], "、".join(c.name for c in bpy.data.collections)))
        objs = list(col.all_objects)
    elif a.get("match"):
        objs = [o for o in bpy.data.objects if str(a["match"]) in o.name]
    else:
        objs = _parts(a.get("objects") if a.get("objects") is not None else a.get("name"))
    if a.get("children"):
        more = []
        for o in objs:
            more.extend(o.children_recursive if hasattr(o, "children_recursive") else o.children)
        objs = objs + [m for m in more if m not in objs]
    if not objs:
        return {"deleted": [], "note": "没有要删的"}
    if len(objs) > 60 and not a.get("many"):
        raise ValueError("一次要删 %d 个，太多了：先跟老师确认，确认了再带上 many=true" % len(objs))
    try:
        bpy.ops.ed.undo_push(message="捞小智：删 %d 个物体" % len(objs))
    except Exception:
        pass
    _last_undo.append(time.time())
    names = [o.name for o in objs]
    for o in objs:
        try:
            bpy.data.objects.remove(o, do_unlink=True)
        except Exception:
            pass
    for coll in (bpy.data.meshes, bpy.data.curves):
        for d in list(coll):
            if d.users == 0:
                coll.remove(d)
    return {"deleted": names, "left": len(bpy.data.objects), "note": "删错了可以 blender_undo 撤回"}


def _shot_multi(a):
    """四个角度拼成一张（左上正面、右上右侧、左下俯视、右下斜上方）：一张图看全，比单张好判断位置和比例"""
    import numpy as np
    w, h = int(a.get("w") or 640), int(a.get("h") or 480)
    files = [cmd_shot({"view": v, "w": w, "h": h})["image"] for v in ("front", "right", "top", "iso")]
    canvas = np.ones((h * 2 + 4, w * 2 + 4, 4), dtype=np.float32)
    for i, f in enumerate(files):
        im = bpy.data.images.load(f, check_existing=False)
        iw, ih = im.size[0], im.size[1]
        px = np.empty(iw * ih * 4, dtype=np.float32)
        im.pixels.foreach_get(px)
        bpy.data.images.remove(im)
        px = px.reshape(ih, iw, 4)[:h, :w]
        r, c = divmod(i, 2)
        y0 = (1 - r) * (h + 4) + (0 if r else 0)   # Blender 的图从下往上存：第一行（正面、右侧）放在上半
        x0 = c * (w + 4)
        canvas[y0:y0 + px.shape[0], x0:x0 + px.shape[1]] = px
        try:
            os.remove(f)
        except Exception:
            pass
    out = _out("四视图", "png")
    img = bpy.data.images.new("_四视图", w * 2 + 4, h * 2 + 4, alpha=True)
    img.pixels.foreach_set(canvas.ravel())
    img.filepath_raw = out
    img.file_format = "PNG"
    img.save()
    bpy.data.images.remove(img)
    return {"image": out, "view": "multi", "layout": "左上正面、右上右侧、左下俯视、右下斜上方"}


def cmd_render(a):
    sc = bpy.context.scene
    kind = a.get("kind") or "still"
    made_cam = None
    if not sc.camera:
        made_cam = lx.camera()
        lx.frame_all(made_cam, "iso")
    t0 = time.time()
    with _render_settings(sc) as r:
        r.engine = _engine(a.get("engine"))
        pct = int(a.get("percent") or 100)
        if a.get("width"):
            r.resolution_x, r.resolution_y = int(a["width"]), int(a.get("height") or round(int(a["width"]) * 9 / 16))
        r.resolution_percentage = max(10, min(200, pct))
        s = a.get("samples")
        if s:
            if r.engine == "CYCLES":
                sc.cycles.samples = int(s)
            elif "EEVEE" in r.engine:
                try:
                    sc.eevee.taa_render_samples = int(s)
                except Exception:
                    pass
        if r.engine == "CYCLES" and a.get("gpu", True):
            try:
                prefs = bpy.context.preferences.addons["cycles"].preferences
                for t in ("OPTIX", "CUDA", "HIP", "METAL", "ONEAPI"):
                    try:
                        prefs.compute_device_type = t
                        prefs.get_devices()
                        if any(d.type == t for d in prefs.devices):
                            for d in prefs.devices:
                                d.use = True
                            sc.cycles.device = "GPU"
                            break
                    except Exception:
                        continue
            except Exception:
                pass
        if kind == "still":
            if a.get("frame") is not None:
                sc.frame_set(int(a["frame"]))
            f = _out(a.get("name") or "渲染", "png")
            _set_png(r.image_settings)
            r.filepath = f
            bpy.ops.render.render(write_still=True)
            out = {"image": f}
        else:
            if a.get("start") is not None:
                sc.frame_start = int(a["start"])
            if a.get("end") is not None:
                sc.frame_end = int(a["end"])
            f = _out(a.get("name") or "动画", "mp4")
            base = f[:-4] + "_"
            ims = r.image_settings
            video = True
            try:
                if hasattr(ims, "media_type"):
                    ims.media_type = "VIDEO"
                ims.file_format = "FFMPEG"
                r.ffmpeg.format = "MPEG4"
                r.ffmpeg.codec = "H264"
                try:
                    r.ffmpeg.constant_rate_factor = "HIGH"
                except Exception:
                    pass
            except Exception:
                video = False
                _set_png(ims)
            r.filepath = base
            bpy.ops.render.render(animation=True)
            folder = os.path.dirname(base)
            made = sorted([os.path.join(folder, x) for x in os.listdir(folder) if os.path.join(folder, x).startswith(base)], key=os.path.getmtime)
            if video:
                vids = [x for x in made if x.lower().endswith((".mp4", ".mkv", ".avi", ".mov"))]
                if not vids:
                    raise RuntimeError("动画渲完了但没找到视频文件")
                os.replace(vids[-1], f)
                out = {"video": f}
            else:
                out = {"frames": made, "note": "这一版 Blender 没法直接出视频，渲成了一张张 PNG"}
            out["frame_range"] = [sc.frame_start, sc.frame_end]
    out.update({"engine": _engine(a.get("engine")), "secs": round(time.time() - t0, 1)})
    if made_cam:
        out["camera_made"] = made_cam.name
    return out


def cmd_undo(a):
    for w in bpy.context.window_manager.windows:
        try:
            with bpy.context.temp_override(window=w, area=w.screen.areas[0]):
                bpy.ops.ed.undo()
            if _last_undo:
                _last_undo.pop()
            return {"ok": True}
        except Exception as e:
            err = e
    raise RuntimeError("这次撤销不了（后台模式或者没有可撤销的）：请在 Blender 里按 Ctrl+Z")


def cmd_file(a):
    act = a.get("action")
    p = a.get("path") or ""
    ext = os.path.splitext(p)[1].lower()
    if act == "save":
        if p:
            bpy.ops.wm.save_as_mainfile(filepath=p, copy=bool(a.get("copy")))
        elif bpy.data.filepath:
            bpy.ops.wm.save_mainfile()
        else:
            p = _out("场景", "blend")
            bpy.ops.wm.save_as_mainfile(filepath=p)
        return {"saved": p or bpy.data.filepath}
    if act in ("open", "new"):
        # 换文件会把当前场景整个换掉：放到下一轮再做（在这一轮里换，Blender 有时会崩）
        def later():
            if act == "open":
                bpy.ops.wm.open_mainfile(filepath=p)
            else:
                bpy.ops.wm.read_homefile(use_empty=bool(a.get("empty", True)))
            return None
        bpy.app.timers.register(later, first_interval=0.2)
        return {"ok": True, "note": "正在%s，过一两秒再查场景" % ("打开 " + os.path.basename(p) if act == "open" else "新建")}
    if act == "import":
        before = set(bpy.data.objects.keys())
        if ext in (".glb", ".gltf"):
            bpy.ops.import_scene.gltf(filepath=p)
        elif ext == ".fbx":
            bpy.ops.import_scene.fbx(filepath=p)
        elif ext == ".obj":
            (bpy.ops.wm.obj_import if hasattr(bpy.ops.wm, "obj_import") else bpy.ops.import_scene.obj)(filepath=p)
        elif ext == ".stl":
            (bpy.ops.wm.stl_import if hasattr(bpy.ops.wm, "stl_import") else bpy.ops.import_mesh.stl)(filepath=p)
        elif ext == ".ply":
            (bpy.ops.wm.ply_import if hasattr(bpy.ops.wm, "ply_import") else bpy.ops.import_mesh.ply)(filepath=p)
        else:
            raise ValueError("能导入 glb / gltf / fbx / obj / stl / ply")
        return {"imported": sorted(set(bpy.data.objects.keys()) - before)[:60]}
    if act == "export":
        only = a.get("objects")
        if only:
            for o in bpy.context.view_layer.objects:
                o.select_set(o.name in only)
        sel = bool(only)
        if ext in (".glb", ".gltf"):
            bpy.ops.export_scene.gltf(filepath=p, export_format="GLB" if ext == ".glb" else "GLTF_SEPARATE", use_selection=sel)
        elif ext == ".fbx":
            bpy.ops.export_scene.fbx(filepath=p, use_selection=sel)
        elif ext == ".obj":
            (bpy.ops.wm.obj_export if hasattr(bpy.ops.wm, "obj_export") else bpy.ops.export_scene.obj)(filepath=p, **({"export_selected_objects": sel} if hasattr(bpy.ops.wm, "obj_export") else {"use_selection": sel}))
        elif ext == ".stl":
            (bpy.ops.wm.stl_export if hasattr(bpy.ops.wm, "stl_export") else bpy.ops.export_mesh.stl)(filepath=p)
        else:
            raise ValueError("能导出 glb / gltf / fbx / obj / stl")
        return {"exported": p, "size": os.path.getsize(p) if os.path.exists(p) else None}
    raise ValueError("action 只能是 save / open / new / import / export")


def cmd_persist(a):
    """装成 Blender 的插件并设成启用：以后老师直接打开 Blender，捞小智就能连上（不用再手动装）"""
    import addon_utils
    import shutil
    src = os.path.abspath(__file__)
    dst_dir = bpy.utils.user_resource("SCRIPTS", path="addons", create=True)
    dst = os.path.join(dst_dir, "laolao_blender.py")
    same = os.path.exists(dst) and open(dst, "rb").read() == open(src, "rb").read()
    if not same and os.path.normcase(src) != os.path.normcase(dst):
        shutil.copyfile(src, dst)
    enabled = "laolao_blender" in bpy.context.preferences.addons
    if not enabled:
        try:
            addon_utils.enable("laolao_blender", default_set=True, persistent=True)
        except TypeError:
            addon_utils.enable("laolao_blender", default_set=True)
        try:
            bpy.ops.wm.save_userpref()
        except Exception:
            pass
    return {"installed": dst, "updated": not same, "enabled": "laolao_blender" in bpy.context.preferences.addons}


def cmd_avatar(a):
    """把 Blender 里的人物导入成捞小智的形象：认部位、绑动作引擎的骨骼、写 avatar.glb（程序在 laolao_avatar.py，捞小智放在插件旁边）"""
    import importlib.util
    lib = a.get("lib") or os.path.join(os.path.dirname(os.path.abspath(__file__)), "laolao_avatar.py")
    if not os.path.isfile(lib):
        raise ValueError("找不到形象导入的程序（laolao_avatar.py）：重新打开捞小智再试")
    spec = importlib.util.spec_from_file_location("laolao_avatar", lib)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    args = dict(a)
    args["path"] = a.get("path") or _out("形象", "glb")
    return mod.run(bpy, args)


CMDS = {"avatar": cmd_avatar, "edit": cmd_edit, "delete": cmd_delete, "layout": lambda a: _layout(), "check": cmd_check, "persist": cmd_persist, "ping": cmd_ping, "scene": cmd_scene, "object": cmd_object, "run": cmd_run, "api": cmd_api, "shot": cmd_shot, "render": cmd_render, "undo": cmd_undo, "file": cmd_file}


# ---------------------------------------------------------------- 主线程执行（Blender 的数据只能在主线程里改）
def _pump():
    t0 = time.time()
    while time.time() - t0 < 0.05:
        try:
            job = _jobs.get_nowait()
        except queue.Empty:
            break
        try:
            job["out"] = {"ok": True, "data": CMDS[job["cmd"]](job["args"])}
        except Exception as e:
            job["out"] = {"ok": False, "error": "%s: %s" % (type(e).__name__, e), "trace": traceback.format_exc()[-1500:]}
        job["ev"].set()
    return 0.05


def call(cmd, args=None, timeout=600):
    """在别的线程里调：排队等主线程执行完"""
    if cmd not in CMDS:
        return {"ok": False, "error": "没有这个命令：%s" % cmd}
    job = {"cmd": cmd, "args": args or {}, "ev": threading.Event()}
    _jobs.put(job)
    if not job["ev"].wait(timeout):
        return {"ok": False, "error": "Blender 没在 %d 秒内做完（可能卡住了，或者在渲染很大的东西）" % timeout}
    return job["out"]


class _H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, obj):
        b = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def do_POST(self):
        if self.headers.get("Origin"):   # 网页不能来调（防止浏览器里的网页偷偷操作）
            return self._send(403, {"ok": False, "error": "不接受网页的请求"})
        if self.headers.get("X-Laolao-Token") != _token:
            return self._send(401, {"ok": False, "error": "口令不对"})
        n = int(self.headers.get("Content-Length") or 0)
        if n > 8 * 1024 * 1024:
            return self._send(413, {"ok": False, "error": "请求太大"})
        try:
            body = json.loads(self.rfile.read(n).decode("utf-8") or "{}")
        except Exception:
            return self._send(400, {"ok": False, "error": "不是 JSON"})
        self._send(200, call(body.get("cmd"), body.get("args") or {}, float(body.get("timeout") or 600)))

    def do_GET(self):
        self._send(200, {"ok": True, "laolao": True, "pid": os.getpid(), "port": _port})


class _Srv(ThreadingHTTPServer):
    # Windows 上默认的「地址可重用」会让两个 Blender 同时占住同一个端口，请求被旧的那个接走 →「口令不对」
    # 这里改成独占：端口有人用就换下一个
    allow_reuse_address = False
    daemon_threads = True

    def server_bind(self):
        ex = getattr(socket, "SO_EXCLUSIVEADDRUSE", None)
        if ex is not None:
            try:
                self.socket.setsockopt(socket.SOL_SOCKET, ex, 1)
            except Exception:
                pass
        ThreadingHTTPServer.server_bind(self)


def _write_link():
    os.makedirs(os.path.dirname(LINK), exist_ok=True)
    tmp = LINK + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"port": _port, "token": _token, "pid": os.getpid(), "blender": bpy.app.version_string, "at": time.time()}, fh)
    os.replace(tmp, LINK)


def start():
    global _server, _token, _port
    if _server:
        return _port
    # 同一个 Blender 里已经有一份在跑（比如捞小智用 --python 打开的，又装成了插件）：不再开第二个
    #   记在 sys 上（Blender 读文件时会清空 driver_namespace，靠它判断不住，结果一个 Blender 里开了两个服务、口令对不上）
    import sys
    live = getattr(sys, "_laolao_link", None)
    if live and live.get("pid") == os.getpid() and live.get("alive", lambda: True)():
        return live.get("port")
    _token = secrets.token_hex(16)
    for p in range(PORT0, PORT0 + 10):
        try:
            _server = _Srv(("127.0.0.1", p), _H)
            _port = p
            break
        except OSError:
            continue
    if not _server:
        raise RuntimeError("18330～18339 端口都被占了")
    _server.daemon_threads = True
    threading.Thread(target=_server.serve_forever, daemon=True).start()
    if not bpy.app.timers.is_registered(_pump):
        bpy.app.timers.register(_pump, persistent=True)
    _write_link()
    srv = _server
    try:
        import sys
        sys._laolao_link = {"pid": os.getpid(), "port": _port, "alive": lambda: _server is srv}
    except Exception:
        pass
    try:   # Windows 控制台可能打不出中文：打不出就算了，别让插件因为这一句起不来
        print("[Laolao] link server on 127.0.0.1:%d" % _port)
    except Exception:
        pass
    return _port


def stop():
    global _server
    if _server:
        try:
            _server.shutdown()
            _server.server_close()
        except Exception:
            pass
    _server = None
    try:
        if bpy.app.timers.is_registered(_pump):
            bpy.app.timers.unregister(_pump)
    except Exception:
        pass
    try:   # 先读完、关上文件再删（Windows 上文件开着删不掉）
        with open(LINK, encoding="utf-8") as fh:
            mine = json.load(fh).get("pid") == os.getpid()
        if mine:
            os.remove(LINK)
    except Exception:
        pass


def register():
    start()


def unregister():
    stop()


if __name__ == "__main__":
    register()
    if bpy.app.background:   # 后台模式（blender -b --python）：自己转圈处理请求，不然脚本一跑完 Blender 就退出了
        try:
            while True:
                _pump()
                time.sleep(0.05)
        except KeyboardInterrupt:
            stop()
