# 立绘自己先挑一遍（lao3d/pick.py）+ 画立绘的要求里写着做 3D 要注意的（头发拢到后面、不用纯黑、正面柔光）
import os
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, ".."))
from lao3d.pick import score, rank  # noqa: E402


def doll(path, hair="#3a2618", body="#7fa3c8", beard=False, cut=False, small_head=False, hide_face=False):
    """画一个简笔的 Q版立绘：大头（头发 + 脸）、身子、两条腿"""
    im = Image.new("RGB", (832, 1216), "white")
    d = ImageDraw.Draw(im)
    hr = 170 if small_head else 260
    cx, cy = 416, 120 + hr
    d.ellipse((cx - hr - 20, cy - hr - 30, cx + hr + 20, cy + hr - 60), fill=hair)
    if not hide_face:
        d.ellipse((cx - hr + 30, cy - hr + 60, cx + hr - 30, cy + hr - 10), fill="#f5d0bd")
    if beard:
        d.rectangle((cx - 150, cy + hr - 60, cx + 150, cy + hr + 120), fill="#111111")
    top = cy + hr - 20
    d.rounded_rectangle((cx - 200, top, cx + 200, top + 380), 60, fill=body)
    bot = 1216 if cut else top + 520
    d.rectangle((cx - 150, top + 380, cx - 40, bot), fill=body)
    d.rectangle((cx + 40, top + 380, cx + 150, bot), fill=body)
    im.save(path)
    return path


class PickTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="pick-")
        self.f = lambda n, **k: doll(os.path.join(self.tmp, n + ".png"), **k)

    def test_good(self):
        r = score(self.f("good"))
        self.assertTrue(r["ok"], r)
        self.assertGreater(r["score"], 0.9)

    def test_black_and_beard(self):
        r = score(self.f("black", body="#101010", beard=True))
        self.assertFalse(r["ok"])
        self.assertTrue(any("太黑" in x for x in r["problems"]), r)
        self.assertTrue(any("胡子" in x for x in r["problems"]), r)

    def test_cut_and_hidden_face(self):
        self.assertTrue(any("边缘" in x for x in score(self.f("cut", cut=True))["problems"]))
        self.assertTrue(any("脸" in x for x in score(self.f("hid", hide_face=True))["problems"]))

    def test_rank(self):
        fs = [self.f("b", body="#101010", beard=True), self.f("g"), self.f("c", cut=True)]
        order = [os.path.basename(f) for f, _ in rank(fs)]
        self.assertEqual(order[0], "g.png", "没毛病的排第一")
        self.assertEqual(order[-1], "b.png", "又黑又挡下巴的排最后")

    def test_prompt_for_3d(self):
        from lao3d.stylize import prompt_for, NEGATIVE, BACK
        p = prompt_for(False, "photo")
        self.assertIn("不要垂在胸前", p)
        self.assertIn("不要用纯黑", p)
        self.assertIn("颜色太深的换成", p)
        self.assertIn("胡子", NEGATIVE)
        self.assertIn("背对镜头", BACK)


if __name__ == "__main__":
    unittest.main()
