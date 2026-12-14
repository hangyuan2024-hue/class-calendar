# 上色组件（custom_rasterizer、mesh_processor）：先用捞小智下好的编译件，装上了才算；都没有就说清楚
import os
import sys
import tempfile
import unittest
from unittest import mock

HERE = os.path.dirname(__file__)
sys.path.insert(0, os.path.join(HERE, ".."))
import lao3d.run as R  # noqa: E402


class TexgenTest(unittest.TestCase):
    def _tree(self):
        hy = tempfile.mkdtemp()
        root = os.path.join(hy, "Hunyuan3D-2")
        os.makedirs(os.path.join(root, "hy3dgen", "shapegen")); open(os.path.join(root, "hy3dgen", "shapegen", "__init__.py"), "w").close()
        os.makedirs(os.path.join(root, "hy3dgen", "texgen", "differentiable_renderer"))
        wd = tempfile.mkdtemp()
        py = "cp%d%d" % sys.version_info[:2]
        whl = os.path.join(wd, "custom_rasterizer-0.1-%s-%s-win_amd64.whl" % (py, py)); open(whl, "w").close()
        open(os.path.join(wd, "mesh_processor.%s-win_amd64.pyd" % py), "w").close()
        return hy, root, wd, whl

    def test_install_from_downloaded(self):
        hy, root, wd, whl = self._tree()
        installed = []
        def imp(code, cwd=None):
            if "custom_rasterizer" in code:
                return bool(installed)
            return True     # mesh_processor：拷进去了就当能 import
        with mock.patch.dict(os.environ, {"LAO3D_WHEEL_DIR": wd}), mock.patch.object(R, "_pip", lambda a, i: installed.append(a)), \
                mock.patch.object(R, "_import_ok", imp), mock.patch.object(R, "say", lambda **k: None):
            R._texgen(hy, None)
        self.assertEqual(installed[0], ["--no-deps", "--force-reinstall", whl])
        d = os.path.join(root, "hy3dgen", "texgen", "differentiable_renderer")
        self.assertTrue(any(n.startswith("mesh_processor") for n in os.listdir(d)), "mesh_processor 拷进 differentiable_renderer 文件夹")

    def test_nothing_clear_error(self):
        hy, root, wd, whl = self._tree()
        os.remove(whl)
        with mock.patch.dict(os.environ, {"LAO3D_WHEEL_DIR": wd}), mock.patch.object(R, "_pip", lambda a, i: None), \
                mock.patch.object(R, "_import_ok", lambda c, cwd=None: False), mock.patch.object(R, "say", lambda **k: None), \
                mock.patch("shutil.which", lambda n: None):
            with self.assertRaises(RuntimeError) as cm:
                R._texgen(hy, None)
        self.assertIn("NO_TEXGEN", str(cm.exception))
        self.assertIn("custom_rasterizer", str(cm.exception))


if __name__ == "__main__":
    unittest.main()
