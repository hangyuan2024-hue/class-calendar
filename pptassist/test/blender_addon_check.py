# 用假 bpy 测 Blender 连接插件：连接服务（口令、拒绝网页）、主线程排队执行、run 的结果 / 出错提示 / 安全检查、改了什么
import json
import os
import sys
import tempfile
import threading
import time
import urllib.request

try:   # Windows 的控制台默认不是 UTF-8：打印 ✓ 和中文会报错
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "blender_stub"))
sys.path.insert(0, os.path.join(HERE, "..", "core"))
tmp = tempfile.mkdtemp()
os.environ["LAOLAO_BLENDER_LINK"] = os.path.join(tmp, "link.json")
import blender_addon as A  # noqa: E402


def ok(m):
    print("✓ " + m)


# run：成功、带回 result / print、改了什么
r = A.cmd_run({"code": "D.objects.new_fake('桌子')\nprint('加好了')\nresult = len(D.objects)", "goal": "加桌子"})
assert r["ok"] and r["result"] == 1 and "加好了" in r["printed"] and r["changes"] == {"added": ["桌子"]}, r
# 出错：哪一行、那一行的代码、改法提示、出错前已经做了的改动
r = A.cmd_run({"code": "D.objects.new_fake('椅子')\nx = D.objects.get('没有')\nx.location = (1, 2, 3)"})
assert not r["ok"] and r["line"] == 3 and r["code_line"].startswith("x.location") and "NoneType" in r["error"], r
assert any("名字写错" in h for h in r["hints"]) and r["changes_before_error"] == {"added": ["椅子"]}, r
r = A.cmd_run({"code": "bpy.ops.object.mode_set(mode='EDIT')"})
assert not r["ok"], r
ok("run：带回 result 和 print、列出加了 / 改了哪些物体；出错时给出错的行、代码、改法提示和出错前的改动")
try:
    A.cmd_run({"code": "import subprocess\nsubprocess.run(['calc'])"})
    raise AssertionError("应该拒绝")
except PermissionError as e:
    assert "subprocess" in str(e)
ok("安全：代码里有 subprocess / 删文件 / 联网这些就不跑")

# 代码自动适配版本：模型常写 Blender 3.x 的写法、或者整段带着 ``` 发过来
c, f = A._compat("```python\nb.inputs['Specular'].default_value = 0.5\nb.inputs[\"Emission Strength\"].default_value = 2\n    me.use_auto_smooth = True\n```")
assert "```" not in c and "inputs['Specular IOR Level']" in c and 'inputs["Emission Strength"]' in c, c
assert "    pass  # Blender 4.1+" in c and len(f) == 3, f
r = A.cmd_run({"code": "```python\nresult = 1 + 1\n```"})
assert r["ok"] and r["result"] == 2 and r["auto_fixed"], r
assert A._preset("wood")["tex"] == "wood" and A._preset("砖")["tex"] == "brick" and A._preset("木地板") is A.PRESETS["地板"] and A._preset("不存在") is None
ok("代码自动适配版本（材质接口改名、4.1 没了 auto smooth、EEVEE 改名、去掉 ```），告诉模型改了什么；材质预设认中英文别名")

# 旧版插件当场换新版：捞小智发来的那段代码（和 core/blender.js 里的一样）把新版的命令换进正在跑的插件
A.CMDS.pop("edit", None)
hot = ("import importlib.util\n_spec = importlib.util.spec_from_file_location(\"laolao_blender_hot\", %r)\n_new = importlib.util.module_from_spec(_spec)\n_spec.loader.exec_module(_new)\n"
       "_g = type(lx).obj.__globals__\n_g[\"CMDS\"].clear()\n_g[\"CMDS\"].update(_new.CMDS)\nresult = _new.ADDON_HASH") % A.__file__.replace("\\", "/")
r = A.cmd_run({"code": hot, "trusted": True})
assert r["ok"] and r["result"] == A.ADDON_HASH and len(A.ADDON_HASH) == 12, r
assert "edit" in A.CMDS and A.CMDS["edit"].__module__ == "laolao_blender_hot", "新版的命令换进去了"
assert A.cmd_ping({})["addon"] == A.ADDON_HASH
try:
    A.cmd_run({"code": hot})
    raise AssertionError("不带 trusted 的不能 import")
except PermissionError:
    pass
ok("Blender 里跑的是旧版插件：捞小智当场把新版的命令换进去（不用关 Blender）；模型自己写的代码照样不能 import")

# 连接服务：口令、拒绝网页、排队到主线程（后台模式自己转圈）
port = A.start()
link = json.load(open(os.environ["LAOLAO_BLENDER_LINK"], encoding="utf-8"))
assert link["port"] == port and len(link["token"]) == 32
stop = False


def loop():
    while not stop:
        A._pump()
        time.sleep(0.01)


threading.Thread(target=loop, daemon=True).start()


def post(body, token=None, origin=None):
    req = urllib.request.Request("http://127.0.0.1:%d/cmd" % port, data=json.dumps(body).encode(), method="POST",
                                 headers={"Content-Type": "application/json", "X-Laolao-Token": token or link["token"], **({"Origin": origin} if origin else {})})
    try:
        with urllib.request.urlopen(req, timeout=10) as res:
            return res.status, json.loads(res.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


code, j = post({"cmd": "ping"})
assert code == 200 and j["ok"] and j["data"]["blender"].startswith("4.2"), j
code, j = post({"cmd": "ping"}, token="x" * 32)
assert code == 401
code, j = post({"cmd": "ping"}, origin="https://evil.example")
assert code == 403
code, j = post({"cmd": "run", "args": {"code": "result = 6 * 7"}})
assert j["data"]["result"] == 42, j
code, j = post({"cmd": "nope"})
assert not j["ok"] and "没有这个命令" in j["error"]
ok("连接服务：只听本机、要口令、不接网页的请求；命令排队到主线程执行完才回")

# 同一个 Blender 里第二份插件（装好的那份 + 捞小智 --python 带的那份）：不再开第二个服务，连接信息不变
import importlib.util  # noqa: E402
_spec = importlib.util.spec_from_file_location("laolao_blender_copy", A.__file__)
A2 = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(A2)
assert A2.start() == port and A2._server is None
assert json.load(open(os.environ["LAOLAO_BLENDER_LINK"], encoding="utf-8"))["token"] == link["token"]
code, j = post({"cmd": "ping"})
assert code == 200, j
ok("同一个 Blender 里装了两份插件：只开一个服务，口令不会对不上")

# 端口独占：别的程序（或者别的 Blender）占着端口，就换下一个，不和它挤同一个端口
B = A2._Srv(("127.0.0.1", 0), A2._H)
try:
    try:
        A2._Srv(("127.0.0.1", B.server_address[1]), A2._H).server_close()
        raise AssertionError("同一个端口不该开两次")
    except OSError:
        pass
finally:
    B.server_close()
ok("端口独占：有人占着就换下一个（Windows 上不再两个 Blender 挤一个端口）")
stop = True
A.stop()
assert not os.path.exists(os.environ["LAOLAO_BLENDER_LINK"])
ok("关掉时删掉连接信息（捞小智就知道 Blender 关了）")
print("Blender 连接插件：全部通过")
