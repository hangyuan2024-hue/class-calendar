# 测试用的假 mathutils：只够几何检查（包围盒、悬空、贴着放）跑起来
import math


class Vector:
    def __init__(self, v=(0.0, 0.0, 0.0)):
        self._v = [float(x) for x in v]

    def __getitem__(self, i):
        return self._v[i]

    def __setitem__(self, i, x):
        self._v[i] = float(x)

    def __len__(self):
        return len(self._v)

    def __iter__(self):
        return iter(self._v)

    x = property(lambda s: s._v[0], lambda s, v: s.__setitem__(0, v))
    y = property(lambda s: s._v[1], lambda s, v: s.__setitem__(1, v))
    z = property(lambda s: s._v[2], lambda s, v: s.__setitem__(2, v))

    def __add__(self, o):
        return Vector([a + b for a, b in zip(self._v, o)])

    def __sub__(self, o):
        return Vector([a - b for a, b in zip(self._v, o)])

    def __mul__(self, k):
        return Vector([a * k for a in self._v])

    def __truediv__(self, k):
        return Vector([a / k for a in self._v])

    @property
    def length(self):
        return math.sqrt(sum(a * a for a in self._v))

    def normalized(self):
        n = self.length or 1.0
        return self / n

    def __repr__(self):
        return "Vector(%s)" % self._v


class Matrix:
    def __init__(self, loc=(0, 0, 0), scale=(1, 1, 1)):
        self.loc, self.sc = list(loc), list(scale)

    def __matmul__(self, v):
        return Vector([v[i] * self.sc[i] + self.loc[i] for i in range(3)])

    @staticmethod
    def Diagonal(d):
        return Matrix(scale=d[:3])


Euler = list
