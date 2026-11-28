# 测试用的假 bpy：只够 blender_addon.py 的连接服务、run、出错提示这些逻辑跑起来（真的建模要在真 Blender 里）
class _Obj:
    def __init__(self, name):
        self.name = name
        self.location = (0.0, 0.0, 0.0)
        self.rotation_euler = (0.0, 0.0, 0.0)
        self.scale = (1.0, 1.0, 1.0)
        self.data = None
        self.material_slots = []
        self.modifiers = []
        self.animation_data = None


class _Objects(dict):
    def new_fake(self, name):
        o = _Obj(name)
        self[name] = o
        return o

    def __iter__(self):
        return iter(list(self.values()))

    def remove(self, o, do_unlink=True):
        self.pop(o.name, None)


class _Timers:
    def __init__(self):
        self.fns = []

    def register(self, fn, first_interval=0, persistent=False):
        self.fns.append(fn)

    def is_registered(self, fn):
        return fn in self.fns

    def unregister(self, fn):
        self.fns.remove(fn)


class _App:
    version_string = "4.2.0 (假的)"
    background = True
    timers = _Timers()


class _Data:
    objects = _Objects()
    filepath = ""


class _VL:
    def update(self):
        pass


class _Ctx:
    view_layer = _VL()


class _Ed:
    def undo_push(self, message=""):
        raise RuntimeError("后台模式没有撤销")


class _Ops:
    ed = _Ed()


app = _App()
data = _Data()
context = _Ctx()
ops = _Ops()
types = None
