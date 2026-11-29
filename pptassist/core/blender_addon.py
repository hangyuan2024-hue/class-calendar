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

    def mat(self, obj, color="#cccccc", metallic=0.0, roughness=0.5, emission=None, strength=1.0, alpha=1.0, name=None, replace=True):
        """给物体上一个材质（原理化 BSDF）。color：#RRGGBB / 颜色名 / (r,g,b)；emission：发光颜色；alpha<1 半透明。自动处理 Blender 4.x 改名的接口。"""
        if isinstance(obj, str):
            obj = self.obj(obj)
        m = bpy.data.materials.new(name or (obj.name + "-材质"))
        m.use_nodes = True
        b = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
        def put(keys, val):
            for k in keys:
                if k in b.inputs:
                    b.inputs[k].default_value = val
                    return True
            return False
        put(["Base Color"], _hex(color))
        put(["Metallic"], float(metallic))
        put(["Roughness"], float(roughness))
        if emission is not None:
            put(["Emission Color", "Emission"], _hex(emission))
            put(["Emission Strength"], float(strength))
        if alpha < 1:
            put(["Alpha"], float(alpha))
            for attr, val in (("blend_method", "BLEND"), ("surface_render_method", "BLENDED")):
                try:
                    setattr(m, attr, val)
                except Exception:
                    pass
        m.diffuse_color = _hex(color)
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


lx = _LX()


# ---------------------------------------------------------------- 命令
BAD = re.compile(r"\b(subprocess|os\.system|os\.popen|os\.remove|os\.unlink|os\.rmdir|shutil\.rmtree|shutil\.move|socket|urllib|requests|http\.client|ctypes|__import__|importlib|open_mainfile|quit_blender|sys\.exit)\b")


def cmd_ping(a):
    return {"blender": bpy.app.version_string, "file": bpy.data.filepath or "", "objects": len(bpy.data.objects), "background": bool(bpy.app.background)}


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
    if "KeyError" in msg and ("input" in msg or "bpy_prop_collection" in msg):
        h.append("节点接口在 Blender 4.x 改了名（比如 Emission → Emission Color、Specular → Specular IOR Level、Subsurface → Subsurface Weight）：材质用 lx.mat，或者先 blender_api 查一下")
    if "has no attribute" in msg:
        h.append("这个版本没有这个属性 / 函数：用 blender_api 查正确的名字，不要猜")
    if "enum" in msg and "not found" in msg:
        h.append("枚举值写错了：报错里列着能用的值，从里面挑；渲染引擎用 lx 的写法或 blender_render 的 engine 参数")
    return h


def cmd_run(a):
    code = str(a.get("code") or "")
    if not code.strip():
        raise ValueError("代码是空的")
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
                "printed": buf.getvalue()[-1500:], "hints": _hint(msg), "changes_before_error": _diff(before, _state()),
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
    return {"ok": True, "printed": buf.getvalue()[-3000:], "result": r, "changes": _diff(before, _state()), "secs": round(time.time() - t0, 2)}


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


CMDS = {"persist": cmd_persist, "ping": cmd_ping, "scene": cmd_scene, "object": cmd_object, "run": cmd_run, "api": cmd_api, "shot": cmd_shot, "render": cmd_render, "undo": cmd_undo, "file": cmd_file}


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
