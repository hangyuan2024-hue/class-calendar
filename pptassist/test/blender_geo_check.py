# 用假 bpy + 假 mathutils 测几何「眼睛」和精细修改：悬空、散成一堆、离太远；按名字（写一半也认）/ 选中的 改；放到谁上面、贴着谁；删物体
import os
import sys
import tempfile

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "blender_stub"))
sys.path.insert(0, os.path.join(HERE, "..", "core"))
os.environ["LAOLAO_BLENDER_LINK"] = os.path.join(tempfile.mkdtemp(), "link.json")
import blender_addon as A  # noqa: E402
from mathutils import Vector, Matrix  # noqa: E402


def ok(m):
    print("✓ " + m)


class Box:
    """一个长方体：lo 是最小角（世界坐标），size 是尺寸"""
    def __init__(self, name, lo, size, kind="MESH", **props):
        self.name, self.type = name, kind
        self.size = Vector(size)
        self.location = Vector([lo[i] + size[i] / 2 for i in range(3)])
        self.scale = Vector((1, 1, 1))
        self.rotation_euler = [0.0, 0.0, 0.0]
        self.parent, self.children, self.modifiers, self.animation_data = None, [], [], None
        self.material_slots = [type("S", (), {"material": type("M", (), {"name": "m"})()})()]
        self.props = props
        self.hide_viewport = self.hide_render = False
        self.data = None

    def get(self, k, d=None):
        return self.props.get(k, d)

    def keys(self):
        return []

    def visible_get(self):
        return not self.hide_viewport

    def hide_get(self):
        return self.hide_viewport

    def hide_set(self, v):
        self.hide_viewport = v

    @property
    def bound_box(self):
        h = self.size / 2
        return [(sx * h.x, sy * h.y, sz * h.z) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]

    @property
    def matrix_world(self):
        return Matrix(self.location, self.scale)

    @property
    def dimensions(self):
        return Vector([self.size[i] * self.scale[i] for i in range(3)])

    @dimensions.setter
    def dimensions(self, d):
        self.scale = Vector([d[i] / self.size[i] for i in range(3)])


class Objs(dict):
    def __iter__(self):
        return iter(list(self.values()))

    def remove(self, o, do_unlink=True):
        self.pop(o.name, None)


def scene(*boxes, selected=()):
    objs = Objs((b.name, b) for b in boxes)
    A.bpy.data.objects = objs
    A.bpy.data.meshes = []
    A.bpy.data.curves = []
    sc = type("Sc", (), {})()
    sc.objects = objs
    sc.camera = None
    A.bpy.context.scene = sc
    A.bpy.context.selected_objects = [objs[n] for n in selected]
    A.bpy.context.active_object = objs[selected[0]] if selected else None
    return objs


# ---------- 房子拼歪了：屋顶飘在墙上面 0.6 米、招牌一堆飘在半空、一棵树放得老远 ----------
O = scene(Box("地面", (-15, -15, -0.01), (30, 30, 0.01), lx_ground=True),
          Box("墙", (0, 0, 0), (4, 3, 3)), Box("屋顶", (-0.2, -0.2, 3.6), (4.4, 3.4, 0.3)),
          Box("招牌", (8, 0, 5), (1, 0.1, 0.5)), Box("招牌灯", (8, 0, 5.5), (1, 0.1, 0.1)),
          Box("灯", (1, -0.1, 2), (0.2, 0.1, 0.2)),   # 挂在墙上（挨着墙）：不算悬空
          Box("树", (60, 60, 0), (1, 1, 3)), Box("门", (1, -0.05, 0), (1, 0.05, 2.1)))
L = A._layout()
fl = {f["name"]: f for f in L["floating"]}
assert "屋顶" in fl and fl["屋顶"]["above"] == "墙" and abs(fl["屋顶"]["gap"] - 0.6) < 0.01, L
assert "灯" not in fl and "门" not in fl, "挂在墙上、贴着墙的不算悬空"
assert any(set(g) == {"招牌", "招牌灯"} for g in L["loose_piles"]), L
assert "树" in L["far"], L
txt = "\n".join(A._layout_text(L))
assert "屋顶" in txt and "0.60" in txt and "招牌" in txt
ok("几何眼睛：看出屋顶悬空（离墙 0.6 米）、招牌一堆飘在半空、树离主体太远；挂在墙上的灯、贴着墙的门不算")

# ---------- 精细修改：放到谁上面、贴着谁、按半个名字找、改选中的 ----------
r = A.cmd_edit({"objects": ["屋顶"], "on": "墙"})
assert abs(A._wbox(O["屋顶"])[0].z - 3.0) < 1e-6 and "屋顶" not in {f["name"] for f in A._layout()["floating"]}
assert r["changed"][0]["box"][0][2] == 3.0 and not r["floating_now"]
A.cmd_edit({"objects": "招牌", "on": "ground"})   # 名字对得上：只改这一个
assert abs(A._wbox(O["招牌"])[0].z) < 1e-6 and abs(A._wbox(O["招牌灯"])[0].z - 5.5) < 1e-6
A.cmd_edit({"objects": "牌灯", "on": "招牌", "center": True})   # 写一半也认
assert abs(A._wbox(O["招牌灯"])[0].z - 0.5) < 1e-6
A.cmd_edit({"objects": ["树"], "next_to": "墙", "side": "right", "gap": 1})
lo, hi = A._wbox(O["树"])
assert abs(lo.x - 5.0) < 1e-6 and abs(lo.z) < 1e-6 and abs((lo.y + hi.y) / 2 - 1.5) < 1e-6, (lo, hi)
assert not A._layout()["far"]
scene(*O.values(), selected=("门",))
A.cmd_edit({"move": [0.5, 0, 0]})
assert abs(A._wbox(O["门"])[0].x - 1.5) < 1e-6
A.cmd_edit({"objects": ["门"], "size": [1.2, None, None]})
assert abs(O["门"].dimensions.x - 1.2) < 1e-6 and abs(O["门"].dimensions.z - 2.1) < 1e-6, "只改写了的那一个方向"
try:
    A.cmd_edit({"objects": ["窗户"], "move": [1, 0, 0]})
    raise AssertionError("没有的物体应该报错")
except KeyError as e:
    assert "现有" in str(e)
ok("精细修改：放到「墙」上面、放到地上、贴着墙右边隔 1 米、改选中的（老师在 Blender 里点一下）、只改宽度；名字写一半也认；没这个物体会列出现有的")

# ---------- 删物体：名字 / 带某几个字的 / 选中的；太多先确认 ----------
r = A.cmd_delete({"match": "招牌"})
assert set(r["deleted"]) == {"招牌", "招牌灯"} and "招牌" not in A.bpy.data.objects
scene(*A.bpy.data.objects.values(), selected=("灯",))
r = A.cmd_delete({})
assert r["deleted"] == ["灯"]
many = scene(*[Box("砖%d" % i, (i, 0, 0), (1, 1, 1)) for i in range(70)])
try:
    A.cmd_delete({"match": "砖"})
    raise AssertionError("一次删太多要先确认")
except ValueError as e:
    assert "many=true" in str(e)
assert len(A.cmd_delete({"match": "砖", "many": True})["deleted"]) == 70
ok("删物体：按名字 / 名字里带的字 / 选中的；一次删 60 个以上要先跟老师确认")
print("几何检查和精细修改：全部通过")
