"""Radio propagation teaching animations (HF / VHF / UHF / MUOS SATCOM), USCG-flavored.

Usage:
    .venv/Scripts/python make_animations.py                 # render every GIF into ./gifs
    .venv/Scripts/python make_animations.py hf_skip muos    # only scenes whose name contains a word
    .venv/Scripts/python make_animations.py --preview DIR   # a few PNG stills per scene into DIR
"""
import math
import os
import sys

import numpy as np
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.collections import LineCollection
from matplotlib.patches import Arc, Circle, Polygon, Rectangle, Wedge
from PIL import Image

plt.rcParams["font.family"] = ["Segoe UI", "DejaVu Sans"]

BG = "#0b1626"
SEA = "#11395c"
LAND = "#3d6b4c"
ROCK = "#55606b"
ION = "#8b6cff"
TXT = "#eaf2fb"
DIM = "#8fa3b8"
GREEN = "#5be37d"
RED = "#ff5a5f"
AMBER = "#ffb703"
CYAN = "#4cc9f0"
PINK = "#f472b6"
CG_ORANGE = "#f2552c"
CG_BLUE = "#1f4e9c"

FRAME_MS = 60


# ----------------------------------------------------------------- basics
def setup(ax, bg=BG):
    ax.cla()
    ax.set_xlim(0, 16)
    ax.set_ylim(0, 9)
    ax.axis("off")
    ax.add_patch(Rectangle((0, 0), 16, 9, color=bg, zorder=-10))


def header(ax, title, chip=None, chipcolor=CYAN):
    ax.text(0.45, 8.38, title, fontsize=27, fontweight="bold", color=TXT, va="center", zorder=60)
    if chip:
        ax.text(15.5, 8.38, chip, fontsize=15, fontweight="bold", color=BG, ha="right", va="center",
                zorder=60, bbox=dict(boxstyle="round,pad=0.45", fc=chipcolor, ec="none"))


def caption(ax, s):
    ax.add_patch(Rectangle((0, 0), 16, 1.15, color="#070e19", zorder=50))
    ax.plot([0, 16], [1.15, 1.15], color="#24384f", lw=1, zorder=51)
    ax.text(0.45, 0.575, s, fontsize=15.5, color="#d7e3f0", va="center", zorder=52, linespacing=1.35)


def txt(ax, x, y, s, size=13.5, color=TXT, ha="center", va="center", weight="normal", z=40, alpha=1.0, **kw):
    ax.text(x, y, s, fontsize=size, color=color, ha=ha, va=va, fontweight=weight, zorder=z, alpha=alpha, **kw)


def clamp(v, a=0.0, b=1.0):
    return max(a, min(b, v))


def ease(u):
    u = clamp(u)
    return u * u * (3 - 2 * u)


def lerp_color(c0, c1, u):
    a = np.array(matplotlib.colors.to_rgb(c0))
    b = np.array(matplotlib.colors.to_rgb(c1))
    return tuple(a + (b - a) * clamp(u))


def tf(pts, x, y, s=1.0, rot=0.0, flip=False):
    p = np.array(pts, float).reshape(-1, 2).copy()
    if flip:
        p[:, 0] *= -1
    p *= s
    a = math.radians(rot)
    c, sn = math.cos(a), math.sin(a)
    q = np.c_[p[:, 0] * c - p[:, 1] * sn, p[:, 0] * sn + p[:, 1] * c]
    q[:, 0] += x
    q[:, 1] += y
    return q


def arclen(p):
    d = np.hypot(*np.diff(p, axis=0).T)
    return np.r_[0, np.cumsum(d)]


def sub(p, a, b):
    """Portion of polyline p between length fractions a..b."""
    s = arclen(p)
    L = s[-1]
    a = clamp(a) * L
    b = clamp(b) * L
    if b <= a:
        return p[:0]
    ss = np.r_[a, s[(s > a) & (s < b)], b]
    return np.c_[np.interp(ss, s, p[:, 0]), np.interp(ss, s, p[:, 1])]


def resample(p, n=200):
    s = arclen(p)
    ss = np.linspace(0, s[-1], n)
    return np.c_[np.interp(ss, s, p[:, 0]), np.interp(ss, s, p[:, 1])]


def pl(ax, p, color, lw=2.5, alpha=1.0, z=5, ls="-"):
    if len(p) > 1 and alpha > 0.003:
        ax.plot(p[:, 0], p[:, 1], color=color, lw=lw, alpha=clamp(alpha), zorder=z, ls=ls,
                solid_capstyle="round", dash_capstyle="round")


def flow(ax, p, t, color, n=3, frac=0.07, lw=4.5, speed=1, base=0.38, base_lw=2.2, z=5, alpha=1.0):
    """Faint path with bright pulses running along it."""
    if alpha <= 0.003:
        return
    if base:
        pl(ax, p, color, base_lw, base * alpha, z)
    for k in range(n):
        a = (t * speed + k / n) % 1.0
        seg = sub(p, a, a + frac)
        pl(ax, seg, color, lw * 2.4, 0.22 * alpha, z + 1)
        pl(ax, seg, color, lw, alpha, z + 2)


def fade_line(ax, p, color, lw=3, a0=1.0, a1=0.0, z=5):
    if len(p) < 2:
        return
    p = resample(p, 60)
    segs = np.stack([p[:-1], p[1:]], axis=1)
    rgb = matplotlib.colors.to_rgb(color)
    al = np.linspace(a0, a1, len(segs))
    ax.add_collection(LineCollection(segs, colors=[(*rgb, clamp(a)) for a in al], linewidths=lw, zorder=z,
                                     capstyle="round"))


def bez(A, C, B, n=40):
    u = np.linspace(0, 1, n)[:, None]
    return (1 - u) ** 2 * A + 2 * u * (1 - u) * C + u ** 2 * B


def sky(P0, P1, peak_y, f=0.75):
    """Skywave ray: straight up, a smooth refraction turn, straight down."""
    P0 = np.array(P0, float)
    P1 = np.array(P1, float)
    mid = (P0 + P1) / 2
    C = np.array([mid[0], mid[1] + (peak_y - mid[1]) / 0.875])
    return sky_c(P0, P1, C, f)


def sky_c(P0, P1, C, f=0.75):
    P0 = np.array(P0, float)
    P1 = np.array(P1, float)
    C = np.array(C, float)
    A = P0 + (C - P0) * f
    B = P1 + (C - P1) * f
    return np.vstack([P0[None], bez(A, C, B), P1[None]])


def check(ax, x, y, s=0.2, z=45):
    ax.add_patch(Circle((x, y), s * 1.25, fc="#0b1626", ec=GREEN, lw=2, zorder=z))
    ax.plot([x - s * 0.6, x - s * 0.15, x + s * 0.65], [y, y - s * 0.5, y + s * 0.5], color=GREEN, lw=3.5,
            zorder=z + 1, solid_capstyle="round")


def cross(ax, x, y, s=0.2, z=45):
    ax.add_patch(Circle((x, y), s * 1.25, fc="#0b1626", ec=RED, lw=2, zorder=z))
    for sg in (1, -1):
        ax.plot([x - s * 0.5, x + s * 0.5], [y - sg * s * 0.5, y + sg * s * 0.5], color=RED, lw=3.5, zorder=z + 1,
                solid_capstyle="round")


# ----------------------------------------------------------------- icons
def _poly(ax, pts, x, y, s, rot, flip, color, z):
    ax.add_patch(Polygon(tf(pts, x, y, s, rot, flip), closed=True, fc=color, ec="none", zorder=z))


def _line(ax, pts, x, y, s, rot, flip, color, lw, z):
    q = tf(pts, x, y, s, rot, flip)
    ax.plot(q[:, 0], q[:, 1], color=color, lw=lw, zorder=z, solid_capstyle="round")


def cutter(ax, x, y, s=1.0, rot=0.0, flip=False, z=20):
    """White-hull cutter with racing stripe. Returns antenna-top position."""
    a = (x, y, s, rot, flip)
    _poly(ax, [(-1.2, 0.3), (-1.1, 0.0), (1.0, 0.0), (1.32, 0.38), (0.3, 0.32)], *a, "#f4f7fa", z)
    _poly(ax, [(0.60, 0.0), (0.74, 0.0), (0.93, 0.355), (0.79, 0.345)], *a, CG_ORANGE, z + 1)
    _poly(ax, [(0.78, 0.0), (0.83, 0.0), (1.02, 0.36), (0.97, 0.357)], *a, CG_BLUE, z + 1)
    _poly(ax, [(-0.55, 0.3), (-0.55, 0.52), (0.4, 0.52), (0.48, 0.32)], *a, "#dfe6ee", z)
    _poly(ax, [(-0.12, 0.52), (-0.12, 0.72), (0.28, 0.72), (0.34, 0.52)], *a, "#f4f7fa", z)
    _poly(ax, [(-0.45, 0.52), (-0.45, 0.7), (-0.28, 0.7), (-0.28, 0.52)], *a, "#c9d3dd", z)
    _line(ax, [(0.06, 0.72), (0.06, 1.15)], *a, "#dfe6ee", 1.6 * max(s, 0.6), z)
    _line(ax, [(-0.08, 0.98), (0.2, 0.98)], *a, "#dfe6ee", 1.2 * max(s, 0.6), z)
    return tf([(0.06, 1.15)], *a)[0]


def boat(ax, x, y, s=1.0, rot=0.0, flip=False, z=20):
    """Orange response boat. Returns antenna-top position."""
    a = (x, y, s, rot, flip)
    _poly(ax, [(-0.5, 0.15), (-0.43, 0.0), (0.4, 0.0), (0.58, 0.19)], *a, CG_ORANGE, z)
    _poly(ax, [(-0.2, 0.16), (-0.2, 0.34), (0.12, 0.34), (0.2, 0.17)], *a, "#cfd8e1", z)
    _line(ax, [(-0.05, 0.34), (-0.05, 0.6)], *a, "#dfe6ee", 1.3, z)
    return tf([(-0.05, 0.6)], *a)[0]


def helo(ax, x, y, s=1.0, rot=0.0, flip=False, z=20, spin=0.0):
    a = (x, y, s, rot, flip)
    th = np.linspace(0, 2 * math.pi, 28)
    _poly(ax, np.c_[0.42 * np.cos(th), 0.17 * np.sin(th)], *a, CG_ORANGE, z)
    _poly(ax, [(-0.3, 0.06), (-0.95, 0.1), (-0.95, 0.03), (-0.3, -0.08)], *a, CG_ORANGE, z)
    _poly(ax, [(-0.98, 0.0), (-0.9, 0.28), (-0.82, 0.28), (-0.84, 0.0)], *a, "#f4f7fa", z)
    _poly(ax, [(0.12, 0.02), (0.36, 0.02), (0.3, 0.12), (0.14, 0.13)], *a, "#16324f", z + 1)
    _poly(ax, [(-0.12, -0.16), (-0.02, -0.16), (0.03, 0.16), (-0.07, 0.16)], *a, "#f4f7fa", z + 1)
    _line(ax, [(0.0, 0.17), (0.0, 0.27)], *a, "#dfe6ee", 1.5, z)
    w = 0.62 * (0.55 + 0.45 * abs(math.cos(spin)))
    _line(ax, [(-w, 0.27), (w, 0.27)], *a, "#dfe6ee", 1.8, z)
    _line(ax, [(-0.2, -0.17), (-0.2, -0.26), (0.22, -0.26), (0.22, -0.17)], *a, "#dfe6ee", 1.2, z)
    return tf([(0.0, -0.2)], *a)[0]


def tower(ax, x, y, h=1.0, rot=0.0, z=20, color="#cfd8e1"):
    a = (x, y, 1.0, rot, False)
    w = 0.16 * h
    _line(ax, [(-w, 0), (0, h), (w, 0)], *a, color, 1.6, z)
    for f in (0.25, 0.5, 0.75):
        ww = w * (1 - f)
        _line(ax, [(-ww, h * f), (ww, h * f)], *a, color, 1.0, z)
        _line(ax, [(-w * (1 - f + 0.25), h * (f - 0.25)), (ww, h * f)], *a, color, 0.8, z)
    top = tf([(0, h)], *a)[0]
    ax.add_patch(Circle(top, 0.055, fc=RED, ec="none", zorder=z + 1))
    return top


def dish(ax, x, y, s=1.0, aim=60.0, z=20, color="#dfe6ee"):
    """Ground-station dish aimed at `aim` degrees above +x."""
    ax.plot([x - 0.18 * s, x, x + 0.18 * s], [y, y + 0.32 * s, y], color=color, lw=1.8, zorder=z)
    c = np.array([x, y + 0.36 * s])
    u = np.linspace(-1, 1, 20)
    par = np.c_[0.16 * u ** 2, 0.34 * u]
    q = tf(par, c[0], c[1], s, aim)
    ax.add_patch(Polygon(q, closed=True, fc=color, ec="none", zorder=z + 1))
    feed = tf([(0.0, 0.0), (0.3, 0.0)], c[0], c[1], s, aim)
    ax.plot(feed[:, 0], feed[:, 1], color=color, lw=1.2, zorder=z + 1)
    return feed[1]


def satellite(ax, x, y, s=1.0, rot=0.0, z=25):
    a = (x, y, s, rot, False)
    for sg in (-1, 1):
        _poly(ax, [(sg * 0.22, -0.11), (sg * 0.95, -0.11), (sg * 0.95, 0.11), (sg * 0.22, 0.11)], *a, "#2f6fd6", z)
        for k in (0.4, 0.58, 0.76):
            _line(ax, [(sg * k, -0.11), (sg * k, 0.11)], *a, "#0b1626", 0.8, z + 1)
    _poly(ax, [(-0.2, -0.2), (0.2, -0.2), (0.2, 0.2), (-0.2, 0.2)], *a, "#e2b340", z + 1)
    th = np.linspace(0, 2 * math.pi, 30)
    _poly(ax, np.c_[0.3 * np.cos(th), -0.42 + 0.1 * np.sin(th)], *a, "#cfd8e1", z + 1)
    _line(ax, [(0, -0.2), (0, -0.42)], *a, "#cfd8e1", 1.2, z)
    return tf([(0, -0.5)], *a)[0]


def stars(ax, seed=3, n=70, ymin=1.2, alpha=0.55):
    r = np.random.default_rng(seed)
    ax.scatter(r.uniform(0, 16, n), r.uniform(ymin, 9, n), s=r.uniform(0.5, 4, n), color="#cfe0f5", alpha=alpha,
               zorder=-5, linewidths=0)


class Earth:
    """Curved-earth helper: theta is degrees from the top of the arc, + to the right."""

    def __init__(self, cx, top, R):
        self.cx, self.R, self.cy = cx, R, top - R

    def pt(self, th, h=0.0):
        a = math.radians(th)
        return np.array([self.cx + (self.R + h) * math.sin(a), self.cy + (self.R + h) * math.cos(a)])

    def th_x(self, x):
        return math.degrees(math.asin((x - self.cx) / self.R))

    def at_x(self, x, h=0.0):
        return self.pt(self.th_x(x), h)

    def arc(self, th0, th1, h=0.0, n=60):
        return np.array([self.pt(a, h) for a in np.linspace(th0, th1, n)])

    def height(self, p):
        p = np.atleast_2d(p)
        return np.hypot(p[:, 0] - self.cx, p[:, 1] - self.cy) - self.R

    def draw(self, ax, color=SEA, z=2):
        ax.add_patch(Circle((self.cx, self.cy), self.R, fc=color, ec="#2b77b3", lw=2, zorder=z))

    def land(self, ax, th0, th1, color=LAND, depth=1.5, z=3, h=0.04):
        ax.add_patch(Wedge((self.cx, self.cy), self.R + h, 90 - th1, 90 - th0, width=depth, fc=color, ec="none",
                           zorder=z))

    def shell(self, ax, h0, h1, color=ION, alpha=0.3, z=1, span=60):
        n = 6
        for i in range(n):
            a = h0 + (h1 - h0) * i / n
            b = h0 + (h1 - h0) * (i + 1) / n
            w = 1 - abs((i + 0.5) / n - 0.5) * 1.3
            ax.add_patch(Wedge((self.cx, self.cy), self.R + b, 90 - span, 90 + span, width=b - a, fc=color,
                               ec="none", alpha=alpha * w, zorder=z))


# ================================================================ HF scenes
def hf_skip(ax, t):
    setup(ax)
    header(ax, "HF: Sky Wave, Ground Wave and the Skip Zone", "HF  3–30 MHz", AMBER)
    E = Earth(8, 2.9, 40)
    E.shell(ax, 3.3, 4.5)
    E.draw(ax)
    E.land(ax, E.th_x(-1), E.th_x(2.7))
    txt(ax, 15.5, E.at_x(15.2, 3.9)[1], "IONOSPHERE  (F layer)", 14, "#d9cfff", ha="right", weight="bold", z=3)

    thx = E.th_x(1.5)
    P0 = tower(ax, *E.at_x(1.5), h=0.95, rot=-thx)
    txt(ax, 1.5, E.at_x(1.5)[1] - 0.35, "Shore station", 12, TXT)

    # ground wave
    # leaves the antenna at the top of the tower, then follows the curve of the sea
    gh = 0.42
    g1 = np.array(E.at_x(3.0, gh), float)
    gw = np.vstack([bez(np.array(P0, float), np.array([2.3, P0[1] + 0.05]), g1, 24),
                    E.arc(E.th_x(3.0), E.th_x(5.9), gh)[1:]])
    fade_line(ax, gw, GREEN, 4.5, 0.95, 0.0, z=6)
    for k in range(4):
        a = (t * 2 + k / 4) % 1.0
        pl(ax, sub(gw, a, a + 0.07), GREEN, 7, (1 - a) ** 1.3, 8)
    txt(ax, 3.9, E.at_x(3.9)[1] + 1.0, "Ground wave", 14, GREEN, weight="bold")

    # sky waves
    for i, xr in enumerate((10.4, 12.4, 14.4)):
        P1 = E.at_x(xr, 0.08)
        ray = sky(P0, P1, E.at_x((1.5 + xr) / 2, 3.95)[1])
        flow(ax, ray, t + i * 0.11, AMBER, n=3, frac=0.05, speed=2)
    txt(ax, 4.9, 5.75, "Sky wave", 13, AMBER, weight="bold")

    # coverage bars beneath the surface
    def bar(x0, x1, color, label):
        a = E.arc(E.th_x(x0), E.th_x(x1), -0.2)
        pl(ax, a, color, 7, 0.9, 6)
        m = E.at_x((x0 + x1) / 2, -0.58)
        txt(ax, m[0], m[1], label, 12.5, color, weight="bold")

    bar(1.6, 5.5, GREEN, "ground-wave coverage")
    bar(5.7, 10.2, RED, "SKIP ZONE — no signal")
    bar(10.4, 15.4, AMBER, "sky-wave coverage")

    b = E.at_x(7.9)
    boat(ax, b[0], b[1], 0.75, -E.th_x(7.9))
    cross(ax, b[0], b[1] + 0.95)
    c = E.at_x(12.4)
    cutter(ax, c[0], c[1], 0.55, -E.th_x(12.4))
    check(ax, c[0] + 0.75, c[1] + 0.95)
    caption(ax, "HF sky waves refract off the ionosphere and come back down far past the horizon.\n"
                "The skip zone is between the end of the ground wave and the first sky-wave return. It has no signal.")


def _absorbed(E, ray, hcut):
    r = resample(ray, 300)
    idx = np.argmax(E.height(r) > hcut)
    return r[: max(idx, 2)]


def _through(P0, ray, ytop=7.75):
    """Ray that follows `ray` to the layer, bends only slightly, and exits to space."""
    A = ray[1]
    d = (A - P0) / np.linalg.norm(A - P0)

    def rot(v, deg):
        a = math.radians(deg)
        return np.array([v[0] * math.cos(a) - v[1] * math.sin(a), v[0] * math.sin(a) + v[1] * math.cos(a)])

    d2 = rot(d, -9)
    B = A + d * 0.7 + d2 * 0.8
    curve = bez(A, A + d * 0.7, B, 20)
    L = (ytop - B[1]) / d2[1]
    return np.vstack([P0[None], curve, (B + d2 * L)[None]])


def hf_freq(ax, t):
    setup(ax)
    header(ax, "HF: Select a Frequency Between the LUF and the MUF", "HF  3–30 MHz", AMBER)
    E = Earth(8, 2.9, 40)
    E.shell(ax, 1.2, 1.6, "#ff8fa3", 0.35)
    E.shell(ax, 3.2, 4.5)
    E.draw(ax)
    E.land(ax, E.th_x(12.4), E.th_x(17))
    txt(ax, 15.5, E.at_x(15.3, 3.85)[1], "F layer (refracts)", 13, "#d9cfff", ha="right", weight="bold", z=3)
    txt(ax, 15.5, E.at_x(15.3, 1.4)[1], "D layer (absorbs, daytime)", 13, "#ffc2cc", ha="right", weight="bold", z=3)

    c = E.at_x(2.9)
    P0 = cutter(ax, c[0], c[1], 0.55, -E.th_x(2.9))
    s = E.at_x(13.5)
    P1 = tower(ax, s[0], s[1], 0.9, -E.th_x(13.5))
    good = sky(P0, P1, E.at_x(8.2, 3.9)[1])
    low = _absorbed(E, good, 1.5)
    high = _through(P0, good)

    ph = min(int(t * 3), 2)
    u = t * 3 - ph
    specs = [
        (low, RED, "TOO LOW  (below LUF)", "the D layer absorbs it", (6.5, 4.85)),
        (good, GREEN, "USABLE  (between LUF and MUF)", "it comes back to Earth", (8.2, 6.15)),
        (high, AMBER, "TOO HIGH  (above MUF)", "it goes through into space", (11.9, 7.5)),
    ]
    for i, (p, col, name, what, lab) in enumerate(specs):
        if i > ph:
            continue
        if i < ph:
            if i == 0:
                fade_line(ax, p, col, 2.2, 0.35, 0.0)
            else:
                pl(ax, p, col, 2.2, 0.3)
            txt(ax, lab[0], lab[1], what, 12, col, alpha=0.5, weight="bold")
            continue
        prog = ease(u / 0.4)
        if i == 0:
            fade_line(ax, sub(p, 0, prog), col, 3.5, 1.0, 0.15 if prog < 1 else 0.0, z=7)
        else:
            pl(ax, sub(p, 0, prog), col, 3.2, 0.9, 7)
        if prog >= 1 and i > 0:
            flow(ax, p, u, col, n=3, frac=0.05, speed=2, base=0)
        if u > 0.4:
            txt(ax, lab[0], lab[1], what, 13.5, col, weight="bold")
            if i == 1:
                check(ax, P1[0] + 0.5, P1[1] + 0.25)
            if i == 0:
                cross(ax, p[-1][0] + 0.15, p[-1][1] + 0.3, 0.17)

    # frequency gauge
    gx, gy0, gh = 0.5, 3.75, 3.6
    ax.add_patch(Rectangle((0.25, gy0 - 0.3), 1.75, gh + 0.95, fc="#0e1c30", ec="#2a415c", lw=1, zorder=30))
    for k, col in enumerate((RED, GREEN, AMBER)):
        ax.add_patch(Rectangle((gx, gy0 + k * gh / 3), 0.34, gh / 3, fc=col, ec="none", zorder=31,
                               alpha=1.0 if k == ph else 0.3))
    txt(ax, 1.12, gy0 + gh + 0.4, "FREQUENCY", 10.5, DIM, weight="bold")
    for k, lab in ((1, "LUF"), (2, "MUF")):
        yy = gy0 + k * gh / 3
        ax.plot([gx - 0.08, gx + 0.5], [yy, yy], color=TXT, lw=1.5, zorder=33)
        txt(ax, gx + 0.58, yy, lab, 12, TXT, ha="left", weight="bold")
    ym = gy0 + (ph + 0.5) * gh / 3
    ax.add_patch(Polygon([(gx + 0.42, ym), (gx + 0.7, ym + 0.14), (gx + 0.7, ym - 0.14)], fc=TXT, zorder=34))
    txt(ax, 2.3, 7.6, specs[ph][2], 17, specs[ph][1], weight="bold", ha="left")
    caption(ax, "Below the LUF (lowest usable frequency) the D layer absorbs the signal. Above the MUF (maximum usable\n"
                "frequency) the signal goes through the F layer. Use a frequency between them, as high as the MUF permits.")


def hf_daynight(ax, t):
    if t < 0.4:
        d = 1.0
    elif t < 0.5:
        d = 1 - ease((t - 0.4) / 0.1)
    elif t < 0.9:
        d = 0.0
    else:
        d = ease((t - 0.9) / 0.1)
    setup(ax, lerp_color("#080f1b", "#17406b", d))
    header(ax, "HF: The Ionosphere in Day and Night")
    E = Earth(8, 2.9, 40)
    if d < 0.5:
        stars(ax, 5, 60, 5.0, alpha=0.6 * (1 - 2 * d))

    def layer(h0, h1, name, alpha, color=ION):
        if alpha < 0.02:
            return
        E.shell(ax, h0, h1, color, 0.42 * alpha)
        txt(ax, 15.6, E.at_x(15.3, (h0 + h1) / 2)[1], name, 13, "#e6deff", ha="right", weight="bold", z=3,
            alpha=clamp(alpha * 1.3))

    n = 1 - d
    layer(1.0, 1.3, "D", d, "#ff8fa3")
    layer(1.75, 2.05, "E", 0.3 + 0.7 * d)
    layer(2.65 + 0.65 * n, 3.05 + 0.35 * n, "F1" if d > 0.5 else "", d if d > 0.5 else 0.0)
    layer(3.6 - 0.35 * n, 4.2 - 0.3 * n, "F2" if d > 0.5 else "F", 1.0)
    E.draw(ax, lerp_color("#0c2740", SEA, d))
    E.land(ax, E.th_x(12.4), E.th_x(17), lerp_color("#24402e", LAND, d))

    c = E.at_x(2.6)
    P0 = cutter(ax, c[0], c[1], 0.55, -E.th_x(2.6))
    s = E.at_x(13.5)
    P1 = tower(ax, s[0], s[1], 0.9, -E.th_x(13.5))

    HI, LO = CYAN, AMBER
    ad = clamp((d - 0.7) / 0.3)
    an = clamp((0.3 - d) / 0.3)
    hi_day = sky(P0, P1, E.at_x(8, 3.95)[1])
    lo_base = sky(P0 + [0.0, 0.0], P1, E.at_x(8, 3.3)[1], f=0.7)
    lo_day = _absorbed(E, lo_base, 1.25)
    lo_night = sky(P0, P1, E.at_x(8, 3.55)[1])
    hi_night = _through(P0, sky(P0, P1, E.at_x(8, 4.3)[1]), ytop=7.9)
    if ad > 0:
        flow(ax, hi_day, t, HI, n=3, frac=0.05, speed=5, alpha=ad)
        fade_line(ax, lo_day, LO, 3.2, ad, 0.0, z=7)
        cross(ax, lo_day[-1][0] - 0.1, lo_day[-1][1] + 0.38, 0.16) if ad > 0.6 else None
        txt(ax, 5.3, 4.05, "the D layer absorbs it", 12.5, LO, ha="left", weight="bold", alpha=ad)
        txt(ax, 8.0, 7.42, "F2 refracts it", 12.5, HI, weight="bold", alpha=ad)
    if an > 0:
        flow(ax, lo_night, t, LO, n=3, frac=0.05, speed=5, alpha=an)
        pl(ax, hi_night, HI, 2.6, 0.75 * an, 6, ls=(0, (4, 3)))
        txt(ax, 10.4, 7.55, "above the MUF now: it goes into space", 12.5, HI, ha="left", weight="bold", alpha=an)
        txt(ax, 8.0, 6.05, "F refracts it", 12.5, LO, weight="bold", alpha=an)
    if ad > 0.6 or an > 0.6:
        check(ax, P1[0] + 0.5, P1[1] + 0.25)

    # legend
    for k, (col, lab) in enumerate(((HI, "Higher frequency  (example: 12 MHz)"), (LO, "Lower frequency  (example: 4 MHz)"))):
        yy = 7.75 - k * 0.42
        ax.plot([0.5, 1.1], [yy, yy], color=col, lw=4, zorder=40, solid_capstyle="round")
        txt(ax, 1.3, yy, lab, 13, TXT, ha="left")
    # sun / moon and banner
    if d > 0.5:
        a = (d - 0.5) * 2
        ax.add_patch(Circle((15.1, 8.38), 0.3, fc="#ffd24a", ec="none", alpha=a, zorder=60))
        for k in range(8):
            an_ = k * math.pi / 4 + t * 2 * math.pi
            ax.plot([15.1 + 0.38 * math.cos(an_), 15.1 + 0.5 * math.cos(an_)],
                    [8.38 + 0.38 * math.sin(an_), 8.38 + 0.5 * math.sin(an_)], color="#ffd24a", lw=2, alpha=a,
                    zorder=60)
        txt(ax, 14.4, 8.38, "DAY: FREQ UP", 18, "#ffd24a", ha="right", weight="bold", alpha=a, z=60)
    else:
        a = (0.5 - d) * 2
        bgc = lerp_color("#080f1b", "#17406b", d)
        ax.add_patch(Circle((15.1, 8.38), 0.3, fc="#dfe6ee", ec="none", alpha=a, zorder=60))
        ax.add_patch(Circle((15.22, 8.46), 0.26, fc=bgc, ec="none", zorder=61))
        txt(ax, 14.4, 8.38, "NIGHT: FREQ DOWN", 18, "#cfd8ff", ha="right", weight="bold", alpha=a, z=60)
    caption(ax, "Sunlight makes the ionosphere. In daylight the D layer absorbs low HF, and a dense F2 layer supports high HF.\n"
                "At night there is no D layer and the F layer is less dense. The MUF decreases, so use lower frequencies.")


def hf_nvis(ax, t):
    setup(ax)
    header(ax, "HF NVIS: Straight Up and Straight Back Down", "HF  2–10 MHz", AMBER)
    ax.add_patch(Rectangle((0, 6.55), 16, 1.0, fc=ION, alpha=0.16, ec="none", zorder=1))
    ax.add_patch(Rectangle((0, 6.8), 16, 0.5, fc=ION, alpha=0.2, ec="none", zorder=1))
    txt(ax, 15.5, 7.05, "IONOSPHERE", 13.5, "#d9cfff", ha="right", weight="bold", z=3)
    sea = 2.3
    ax.add_patch(Rectangle((0, 1.1), 16, sea - 1.1, fc=SEA, ec="none", zorder=2))
    ax.plot([0, 16], [sea, sea], color="#2b77b3", lw=2, zorder=3)
    mtn = [(4.7, sea), (5.5, 3.5), (6.2, 4.5), (6.8, 4.0), (7.6, 5.3), (8.4, 4.2), (9.0, 4.6), (9.7, 3.4),
           (10.4, 2.75), (11.2, 2.55), (16, 2.5), (16, 1.1), (4.7, 1.1)]
    ax.add_patch(Polygon(mtn, fc=ROCK, ec="none", zorder=4))
    ax.add_patch(Polygon([(7.25, 4.8), (7.6, 5.3), (7.95, 4.75), (7.75, 4.9), (7.6, 4.75), (7.45, 4.92)], fc="#eef3f8",
                         zorder=5))
    ax.add_patch(Polygon([(10.4, 2.75), (11.2, 2.55), (16, 2.5), (16, 2.3), (10.2, 2.3)], fc=LAND, zorder=5))

    P0 = cutter(ax, 2.7, sea, 0.6)
    P1 = tower(ax, 12.6, 2.52, 0.85)
    txt(ax, 12.6, 2.05, "Station behind the mountains", 12, TXT, z=45)
    # blocked direct path
    hit = np.array([5.25, 3.1])
    pl(ax, np.array([P0, hit]), RED, 2.5, 0.9, 8, ls=(0, (3, 3)))
    cross(ax, hit[0], hit[1], 0.16)
    txt(ax, 3.9, 3.45, "line of sight\nblocked", 11.5, RED, weight="bold", linespacing=1.1)

    lands = [(0.7, sea), (4.3, sea), (7.6, 5.3), (10.0, 3.1), (12.62, 3.37), (15.2, 2.5)]
    for i, L in enumerate(lands):
        ray = sky(P0, np.array(L), 7.05, f=0.8)
        col = GREEN if i == 4 else AMBER
        flow(ax, ray, t + i * 0.13, col, n=2, frac=0.05, speed=2, lw=4 if i == 4 else 3.2,
             base=0.5 if i == 4 else 0.3)
    check(ax, P1[0] + 0.5, P1[1] + 0.15)
    ax.add_patch(Arc(tuple(P0), 1.5, 1.5, theta1=66, theta2=100, color=TXT, lw=1.5, zorder=30))
    txt(ax, P0[0] + 0.15, P0[1] + 1.1, "70–90°", 12, TXT, weight="bold")
    ax.annotate("", xy=(0.4, 1.62), xytext=(15.6, 1.62), arrowprops=dict(arrowstyle="<->", color=GREEN, lw=2),
                zorder=45)
    txt(ax, 8, 1.62, "  continuous coverage for a few hundred miles, with no skip zone  ", 13, GREEN, weight="bold",
        z=46, bbox=dict(fc=SEA, ec="none", pad=1.5))
    caption(ax, "Near-Vertical Incidence Skywave: a low HF frequency goes almost vertically up and comes back down.\n"
                "It covers the skip zone and gets to stations that mountains, islands or fjord walls hide from VHF.")


def hf_multihop(ax, t):
    setup(ax, "#070d18")
    stars(ax, 8, 80, 1.2)
    header(ax, "HF Long Range: Many Bounces", "HF  3–30 MHz", AMBER)
    E = Earth(8, 5.0, 11)
    E.shell(ax, 1.45, 2.05, ION, 0.42, span=80)
    ax.add_patch(Circle((E.cx, E.cy), E.R + 0.18, fc="#2b77b3", alpha=0.25, ec="none", zorder=1))
    E.draw(ax)
    E.land(ax, 33, 60, depth=1.2)
    q_ = E.pt(13.3, 1.75)
    txt(ax, q_[0], q_[1], "IONOSPHERE", 13, "#e6deff", weight="bold", z=3, rotation=-13.3)

    a0, a1 = -40, 40
    c = E.pt(a0)
    cutter(ax, c[0], c[1], 0.5, -a0)
    s = E.pt(a1)
    tower(ax, s[0], s[1], 0.75, -a1)
    bounces = [a0, -13.3, 13.3, a1]
    hops = []
    for i in range(3):
        m = (bounces[i] + bounces[i + 1]) / 2
        hops.append(sky_c(E.pt(bounces[i], 0.1), E.pt(bounces[i + 1], 0.1), E.pt(m, 2.3)))
    path = np.vstack(hops)
    L = arclen(path)[-1]
    ends = np.cumsum([arclen(h)[-1] for h in hops]) / L
    prog = clamp(t / 0.62)
    for i, h in enumerate(hops):
        st = 0 if i == 0 else ends[i - 1]
        frac = clamp((prog - st) / (ends[i] - st))
        pl(ax, h, AMBER, 1.5, 0.18, 4, ls=(0, (2, 3)))
        pl(ax, sub(h, 0, frac), AMBER, 3.6 - 0.7 * i, 0.95 - 0.2 * i, 6)
        if frac > 0.5:
            m = (bounces[i] + bounces[i + 1]) / 2
            q = E.pt(m, 2.55)
            txt(ax, q[0], q[1], f"BOUNCE {i + 1}", 13.5, AMBER, weight="bold", rotation=-m)
    if prog < 1:
        head = sub(path, prog - 0.001, prog)[-1:]
        if len(head):
            ax.add_patch(Circle(head[0], 0.2, fc=AMBER, alpha=0.3, ec="none", zorder=9))
            ax.add_patch(Circle(head[0], 0.09, fc="#fff3cf", ec="none", zorder=10))
    else:
        flow(ax, path, (t - 0.62) / 0.38, "#fff3cf", n=3, frac=0.03, speed=2, base=0, lw=3.5)
        check(ax, s[0] - 0.75, s[1] + 0.9)
    for i, b in enumerate(bounces[1:3]):
        if prog > ends[i]:
            q = E.pt(b, -0.42)
            txt(ax, q[0], q[1], "sea reflection", 12, "#bfe3ff", weight="bold", rotation=-b, z=30)
    txt(ax, 0.45, 7.55, "Each bounce off the F layer: a maximum of ~2,000 NM", 14, TXT, ha="left", weight="bold")
    txt(ax, 0.45, 7.12, "Each bounce, off the sky or the sea, decreases the signal strength", 13, DIM, ha="left")
    caption(ax, "The sea is a good reflector, so a sky wave can bounce between the ionosphere and the ocean many times.\n"
                "Thus a cutter in the middle of the ocean can speak to a shore station thousands of miles away.")


# ================================================================ VHF scenes
def vhf_los(ax, t):
    setup(ax)
    header(ax, "VHF: Line of Sight and the Radio Horizon", "VHF  30–300 MHz", GREEN)
    R = 20.0
    E = Earth(8, 4.1, R)
    E.draw(ax)
    tt = -18.0
    E.land(ax, -30, -15.5)
    b0 = E.pt(tt)
    A = tower(ax, b0[0], b0[1], 0.9, -tt)
    hA = float(E.height(A)[0])
    alpha_t = math.degrees(math.acos(R / (R + hA)))

    tb = 3.0 - 15.0 * math.cos(2 * math.pi * t)
    bp = E.pt(tb)
    B = boat(ax, bp[0], bp[1], 0.62, -tb, flip=math.sin(2 * math.pi * t) < 0)
    hB = float(E.height(B)[0])
    alpha_b = math.degrees(math.acos(R / (R + hB)))
    cutoff = tt + alpha_t + alpha_b
    nm_per_deg = 28.3 / (alpha_t + alpha_b)
    rng = (tb - tt) * nm_per_deg
    ok = tb < cutoff

    # tangent ray and shadow
    T = E.pt(tt + alpha_t)
    dvec = (T - A) / np.linalg.norm(T - A)
    Q = A + dvec * (16.3 - A[0]) / dvec[0]
    arc = E.arc(tt + alpha_t, 26, 0, 50)
    ax.add_patch(Polygon(np.vstack([T[None], Q[None], arc[::-1]]), fc=RED, alpha=0.13, ec="none", zorder=4))
    pl(ax, np.array([A, Q]), TXT, 1.4, 0.55, 5, ls=(0, (5, 4)))
    ax.add_patch(Circle(T, 0.07, fc=TXT, zorder=6))
    txt(ax, T[0] + 0.1, T[1] - 0.45, "radio horizon", 12, TXT, weight="bold", z=30)
    q_ = E.pt(15.5, -0.55)
    txt(ax, q_[0], q_[1], "below the radio horizon: no signal", 12.5, "#ff9da0", weight="bold", z=6,
        rotation=-15.5)

    link = np.array([A, B])
    if ok:
        flow(ax, link, t, GREEN, n=3, frac=0.07, speed=8, base=0.6, base_lw=2.6)
        check(ax, B[0], B[1] + 0.5)
    else:
        pl(ax, link, RED, 2.4, 0.9, 7, ls=(0, (3, 3)))
        cross(ax, B[0], B[1] + 0.5)

    txt(ax, b0[0] + 0.15, b0[1] - 0.4, "Shore tower, 400 ft", 12, TXT, z=30)
    # formula + readout
    txt(ax, 0.45, 7.55, r"Radio horizon (NM) $\approx$ 1.23 $\times$ ( $\sqrt{h_1}$ + $\sqrt{h_2}$ )     heights in feet",
        15, TXT, ha="left", weight="bold")
    txt(ax, 0.45, 7.05, "400 ft tower + 9 ft boat antenna   →   about 28 NM", 13.5, DIM, ha="left")
    ax.add_patch(Rectangle((11.0, 5.75), 4.6, 1.75, fc="#0e1c30", ec="#2a415c", lw=1, zorder=30))
    txt(ax, 11.25, 7.08, f"Range:  {rng:4.0f} NM", 19, TXT, ha="left", weight="bold")
    txt(ax, 11.25, 6.4, "GOOD COMMS" if ok else "NO COMMS", 19, GREEN if ok else RED, ha="left", weight="bold")
    txt(ax, 11.25, 5.98, "Channel 16  ·  156.8 MHz", 11.5, DIM, ha="left")
    caption(ax, "VHF moves in almost straight lines and does not follow the curve of the Earth. When the boat goes below\n"
                "the radio horizon of the tower, the signal goes above it into space. (The curve is not to scale.)")


def vhf_height(ax, t):
    setup(ax)
    header(ax, "VHF/UHF: Antenna Height Gives Range", "VHF / UHF", GREEN)
    R = 20.0
    E = Earth(8, 3.2, R)
    E.draw(ax)
    th0 = -17.0
    rows = [("Handheld on a small boat", 6), ("Cutter mast", 80), ("Shore tower", 400), ("Helicopter", 1500)]
    k_u = 2.6 / 1500.0
    # timeline: rise to each milestone and dwell
    seg = 0.22
    stage = min(int(t / seg), 4)
    u = (t - stage * seg) / seg
    sq = [math.sqrt(r[1]) for r in rows]
    if stage < 4:
        prev = sq[stage - 1] if stage > 0 else sq[0]
        s = prev + (sq[stage] - prev) * ease(u / 0.4)
        active = stage if u >= 0.4 or stage == 0 else stage - 1
        target = stage
    else:
        s = sq[3] + (sq[0] - sq[3]) * ease((t - 4 * seg) / (1 - 4 * seg))
        active, target = 3, 3
    h_ft = s * s
    h_u = h_ft * k_u
    alpha = math.degrees(math.acos(R / (R + h_u)))
    nm = 1.23 * math.sqrt(h_ft)

    base = E.pt(th0)
    A = E.pt(th0, h_u)
    T = E.pt(th0 + alpha)
    pl(ax, E.arc(th0, th0 + alpha, 0.03), GREEN, 7, 0.95, 6)
    dvec = (T - A) / max(np.linalg.norm(T - A), 1e-6)
    pl(ax, np.array([A, T + dvec * 2.2]), TXT, 1.5, 0.6, 7, ls=(0, (5, 4)))
    flow(ax, np.array([A, T]), t, GREEN, n=2, frac=0.1, speed=6, base=0.5, base_lw=2.2, z=8)
    ax.add_patch(Circle(T, 0.08, fc=TXT, zorder=12))
    lab = E.pt(th0 + alpha, -0.45)
    txt(ax, lab[0], lab[1], f"horizon  {nm:.0f} NM", 13.5, TXT, weight="bold", z=30)

    if target == 0:
        boat(ax, base[0], base[1], 0.6, -th0)
    elif target == 1:
        cutter(ax, base[0], base[1], 0.42, -th0)
    if target >= 2:
        pl(ax, np.array([base, A]), "#cfd8e1", 1.6 if target == 2 else 0.8, 0.9 if target == 2 else 0.35, 9,
           ls="-" if target == 2 else (0, (2, 3)))
    if target == 3:
        helo(ax, A[0], A[1] + 0.12, 0.6, 0, spin=t * 60)
    ax.add_patch(Circle(A, 0.07, fc=AMBER, ec="none", zorder=30))
    txt(ax, A[0] + 0.25, A[1] + (0.5 if target < 3 else 0.55), f"{h_ft:,.0f} ft", 14, AMBER, ha="left", weight="bold")

    # table
    x0, y0 = 8.9, 7.55
    txt(ax, x0, y0, "ANTENNA", 11, DIM, ha="left", weight="bold")
    txt(ax, 13.6, y0, "HEIGHT", 11, DIM, ha="right", weight="bold")
    txt(ax, 15.5, y0, "HORIZON", 11, DIM, ha="right", weight="bold")
    for i, (name, hf) in enumerate(rows):
        yy = y0 - 0.5 * (i + 1)
        on = i == active
        if on:
            ax.add_patch(Rectangle((x0 - 0.15, yy - 0.22), 6.85, 0.44, fc=GREEN, alpha=0.2, ec="none", zorder=29))
        col = TXT if on else DIM
        w = "bold" if on else "normal"
        txt(ax, x0, yy, name, 14, col, ha="left", weight=w)
        txt(ax, 13.6, yy, f"{hf:,} ft", 14, col, ha="right", weight=w)
        txt(ax, 15.5, yy, f"{1.23 * math.sqrt(hf):.0f} NM", 14, GREEN if on else DIM, ha="right", weight=w)
    txt(ax, 0.45, 7.55, r"Distance to radio horizon (NM) $\approx$ 1.23 $\times$ $\sqrt{h_{ft}}$", 15, TXT, ha="left",
        weight="bold")
    caption(ax, "A higher antenna moves the radio horizon out, but only in proportion to the square root of the height.\n"
                "Four times the height gives two times the range. Thus towers are on high ground, and aircraft are good relays.")


def _ground8(x):
    return 2.0 + 1.9 * np.exp(-((x - 6.5) / 1.0) ** 2)


def vhf_shadow(ax, t):
    setup(ax)
    header(ax, "VHF/UHF: Terrain Causes Radio Shadows", "VHF / UHF", GREEN)
    sea = 2.0
    ax.add_patch(Rectangle((0, 1.1), 16, sea - 1.1, fc=SEA, ec="none", zorder=2))
    ax.plot([0, 16], [sea, sea], color="#2b77b3", lw=2, zorder=3)
    ax.add_patch(Polygon([(0, 1.1), (0, 4.6), (1.9, 4.6), (2.3, 3.6), (2.5, 2.6), (3.0, sea), (3.0, 1.1)], fc=LAND,
                         zorder=4))
    xs = np.linspace(4.0, 9.0, 80)
    ax.add_patch(Polygon(np.c_[xs, np.maximum(_ground8(xs), sea - 0.02)], fc=ROCK, zorder=4))
    A = tower(ax, 1.2, 4.6, 1.4)
    txt(ax, 1.25, 4.25, "High-site tower", 12, TXT, z=30)
    txt(ax, 6.5, 2.75, "Island", 12.5, "#e3e8ee", weight="bold", z=30)

    peak = np.array([6.5, 3.9])
    slope = (peak[1] - A[1]) / (peak[0] - A[0])
    xhit = peak[0] + (sea - peak[1]) / slope
    xs2 = np.linspace(6.5, 9.2, 30)
    shadow = np.vstack([np.c_[xs2, _ground8(xs2)], [(xhit, sea)]])
    ax.add_patch(Polygon(shadow, fc=RED, alpha=0.2, ec="none", zorder=5))
    pl(ax, np.array([peak, [xhit, sea]]), RED, 1.5, 0.8, 6, ls=(0, (4, 3)))
    ax.annotate("RADIO SHADOW", xy=(8.35, 3.0), xytext=(10.2, 4.3), color="#ff9da0", fontsize=13.5,
                fontweight="bold", ha="left", zorder=40,
                arrowprops=dict(arrowstyle="-", color="#ff9da0", lw=1.3))
    txt(ax, 10.2, 4.72, "only a weak, diffracted signal gets in", 11.5, "#ff9da0", ha="left")

    # expanding wavefronts with shadowing
    N, Rmax = 9, 15.5
    rgb = matplotlib.colors.to_rgb(GREEN)
    ang = np.radians(np.linspace(-115, 35, 260))
    ss = np.linspace(0.03, 0.99, 45)[None, :]
    for k in range(N):
        r = ((t + k / N) % 1.0) * Rmax
        if r < 0.3:
            continue
        P = np.c_[A[0] + r * np.cos(ang), A[1] + r * np.sin(ang)]
        sx = A[0] + (P[:, 0:1] - A[0]) * ss
        sy = A[1] + (P[:, 1:2] - A[1]) * ss
        blocked = np.any((sy < _ground8(sx)) & (sx > 4.0), axis=1)
        above = (P[:, 1] > np.where(P[:, 0] > 3.0, _ground8(P[:, 0]), 4.6)) & (P[:, 0] < 16.2) & (P[:, 1] < 8.0)
        fade = (1 - r / Rmax) ** 0.7
        al = np.where(blocked, 0.1, 0.85) * fade * above
        segs = np.stack([P[:-1], P[1:]], axis=1)
        a2 = np.minimum(al[:-1], al[1:])
        keep = a2 > 0.005
        ax.add_collection(LineCollection(segs[keep], colors=[(*rgb, a) for a in a2[keep]], linewidths=2.4,
                                         zorder=7))

    for x, s_, good, kind in ((4.25, 0.7, True, boat), (9.75, 0.7, False, boat), (13.7, 0.5, True, cutter)):
        top = kind(ax, x, sea, s_)
        (check if good else cross)(ax, x, top[1] + 0.45)
    caption(ax, "VHF and UHF bend very little around obstacles. Islands, headlands and cliffs cause a shadow behind them.\n"
                "A small quantity of energy diffracts across the top, and less at higher frequencies. Move, or get more height.")


# ================================================================ UHF scenes
def uhf_multipath(ax, t):
    setup(ax)
    header(ax, "Multipath: Direct Wave and Sea-Reflected Wave", "VHF / UHF", CYAN)
    sea = 2.0
    ax.add_patch(Rectangle((0, 1.1), 16, sea - 1.1, fc=SEA, ec="none", zorder=2))
    ax.plot([0, 16], [sea, sea], color="#2b77b3", lw=2, zorder=3)
    Rx = cutter(ax, 13.0, sea, 0.8)
    hx = 4.6 - 2.4 * math.cos(2 * math.pi * t)
    going_right = math.sin(2 * math.pi * t) >= 0
    Tx = helo(ax, hx, 6.1, 0.9, 0, flip=not going_right, spin=t * 80)
    img = np.array([Rx[0], 2 * sea - Rx[1]])
    u = (Tx[1] - sea) / (Tx[1] - img[1])
    G = Tx + (img - Tx) * u
    direct = np.array([Tx, Rx])
    refl = np.array([Tx, G, Rx])
    flow(ax, direct, t, CYAN, n=3, frac=0.06, speed=8, base=0.55)
    flow(ax, refl, t, AMBER, n=3, frac=0.06, speed=8, base=0.55)
    ax.add_patch(Circle(G, 0.09, fc=AMBER, zorder=12))
    m = Tx + (Rx - Tx) * 0.25
    txt(ax, m[0] + 0.2, m[1] + 0.3, "direct", 13, CYAN, weight="bold", ha="left")
    txt(ax, G[0], sea - 0.42, "reflected from the sea", 13, AMBER, weight="bold")

    d_dir = np.linalg.norm(Rx - Tx)
    d_ref = np.linalg.norm(G - Tx) + np.linalg.norm(Rx - G)
    phi = 2 * math.pi * (d_ref - d_dir) / 0.3 + math.pi
    rho = 0.8
    amp = abs(1 + rho * complex(math.cos(phi), math.sin(phi)))
    lvl = amp / (1 + rho)

    # inset: waves at the receive antenna
    px, py, pw, phh = 10.15, 5.0, 5.45, 2.8
    ax.add_patch(Rectangle((px, py), pw, phh, fc="#0e1c30", ec="#2a415c", lw=1, zorder=30))
    txt(ax, px + 0.2, py + phh - 0.28, "AT THE CUTTER'S ANTENNA", 11, DIM, ha="left", weight="bold")
    xw = np.linspace(px + 0.25, px + 3.9, 200)
    k = 2 * math.pi * 1.0
    w = 2 * math.pi * 4 * t
    yc, sc = py + 1.5, 0.33
    a = np.sin(k * (xw - px) - w)
    b = rho * np.sin(k * (xw - px) - w + phi)
    ax.plot(xw, yc + sc * a, color=CYAN, lw=1.6, alpha=0.85, zorder=32)
    ax.plot(xw, yc + sc * b, color=AMBER, lw=1.6, alpha=0.85, zorder=32)
    ax.plot(xw, yc + sc * (a + b), color="#ffffff", lw=3, zorder=33)
    ax.plot([xw[0], xw[-1]], [yc, yc], color="#2a415c", lw=1, zorder=31)
    txt(ax, px + 0.25, py + 0.5, "direct", 11.5, CYAN, ha="left", weight="bold")
    txt(ax, px + 1.15, py + 0.5, "+ reflected", 11.5, AMBER, ha="left", weight="bold")
    txt(ax, px + 2.65, py + 0.5, "= received", 11.5, "#ffffff", ha="left", weight="bold")
    col = lerp_color(RED, GREEN, (lvl - 0.2) / 0.6)
    state = "IN PHASE: strong" if lvl > 0.72 else ("OUT OF PHASE: fade" if lvl < 0.38 else "partial cancellation")
    txt(ax, px + 0.25, py + 0.2, state, 12.5, col, ha="left", weight="bold")
    bx, by, bh = px + 4.5, py + 0.3, 1.85
    ax.add_patch(Rectangle((bx, by), 0.5, bh, fc="#16263d", ec="#2a415c", zorder=31))
    ax.add_patch(Rectangle((bx, by), 0.5, bh * lvl, fc=col, ec="none", zorder=32))
    txt(ax, bx + 0.25, by + bh + 0.25, "SIGNAL", 11, DIM, weight="bold")
    caption(ax, "Across water the receiver hears two copies of the signal: one direct and one reflected from the sea. As the range\n"
                "or altitude changes, they go in and out of phase, so the signal increases and fades. A change of height helps.")


def bands_compare(ax, t):
    setup(ax, "#070d18")
    stars(ax, 11, 50, 6.0)
    header(ax, "HF, VHF and UHF SATCOM: Where Does the Signal Go?")
    R = 20.0
    E = Earth(8, 2.9, R)
    E.shell(ax, 2.7, 3.4, ION, 0.42)
    E.draw(ax)
    E.land(ax, 14.5, 30)
    txt(ax, 15.5, E.at_x(15.2, 3.05)[1], "IONOSPHERE", 12.5, "#e6deff", ha="right", weight="bold", z=3)
    c = E.pt(-17)
    P0 = cutter(ax, c[0], c[1], 0.5, 17)
    s = E.pt(17)
    P1 = tower(ax, s[0], s[1], 0.8, -17)
    bq = E.pt(-6.5)
    Bt = boat(ax, bq[0], bq[1], 0.6, 6.5)
    S = np.array([11.3, 7.5])
    satellite(ax, S[0], S[1], 0.55, -8)
    txt(ax, S[0] + 0.75, S[1] + 0.05, "MUOS", 12, TXT, ha="left", weight="bold")

    hf = sky_c(P0, P1, E.pt(0, 3.67))
    vhf_near = np.array([P0, Bt])
    hA = float(E.height(P0)[0])
    T = E.pt(-17 + math.degrees(math.acos(R / (R + hA))), 0.02)
    dv = (T - P0) / np.linalg.norm(T - P0)
    vhf_far = np.array([P0, P0 + dv * (16.2 - P0[0]) / dv[0]])
    sd = S + [0, -0.3]
    uhf = np.array([P0, sd, P1])

    ph = min(int(t * 3), 2)
    u = t * 3 - ph
    items = [
        (AMBER, "HF  3–30 MHz", "refracts off the ionosphere: past line of sight, long range"),
        (GREEN, "VHF  30–300 MHz", "line of sight only: Channel 16, Rescue 21 (UHF LOS radios are the same)"),
        (CYAN, "UHF SATCOM", "straight up through the ionosphere to a satellite, which sends it back down"),
    ]
    for i, (col, name, what) in enumerate(items):
        on = i == ph
        yy = 7.6 - 0.5 * i
        ax.plot([0.5, 1.0], [yy, yy], color=col, lw=5, alpha=1 if on else 0.35, zorder=40, solid_capstyle="round")
        txt(ax, 1.2, yy, name, 14.5, col, ha="left", weight="bold", alpha=1 if on else 0.45)
        txt(ax, 4.55, yy, what, 12.5, TXT, ha="left", alpha=1 if on else 0.35)

    def draw(i, paths):
        col = items[i][0]
        if i == ph:
            prog = ease(u / 0.3)
            for p in paths:
                pl(ax, sub(p, 0, prog), col, 3, 0.9, 7)
                if prog >= 1:
                    flow(ax, p, u, col, n=3, frac=0.045, speed=3, base=0)
        else:
            for p in paths:
                pl(ax, p, col, 1.8, 0.22, 5)

    draw(0, [hf])
    draw(1, [vhf_near, vhf_far])
    draw(2, [uhf])
    if u > 0.3:
        if ph == 0:
            check(ax, P1[0] + 0.45, P1[1] + 0.3)
        elif ph == 1:
            check(ax, Bt[0], Bt[1] + 0.45)
            cross(ax, P1[0] + 0.45, P1[1] + 0.3)
            txt(ax, 12.2, vhf_far[1][1] - 0.95, "goes above the far station", 12, GREEN, weight="bold", ha="center",
                rotation=7)
        else:
            check(ax, P1[0] + 0.45, P1[1] + 0.3)
    caption(ax, "The same cutter and three paths. HF bends back to Earth. VHF goes straight: good inside the horizon, of no use\n"
                "past it. UHF SATCOM also goes straight, but up to a satellite that sends it back down far away.")


# ================================================================ MUOS scenes
CONTINENTS = [
    [(-168, 65), (-162, 70), (-140, 70), (-120, 71), (-95, 72), (-82, 70), (-78, 62), (-64, 60), (-56, 52), (-66, 45),
     (-70, 42), (-76, 35), (-81, 31), (-80, 25), (-84, 30), (-90, 29), (-97, 26), (-97, 20), (-91, 18), (-87, 21),
     (-83, 10), (-78, 8), (-82, 8), (-86, 12), (-95, 16), (-105, 20), (-110, 23), (-115, 31), (-121, 35), (-124, 41),
     (-124, 48), (-131, 55), (-140, 60), (-152, 59), (-160, 56), (-165, 60)],
    [(-55, 82), (-25, 83), (-18, 75), (-25, 69), (-42, 60), (-52, 65), (-58, 75), (-68, 78)],
    [(-78, 8), (-72, 12), (-62, 10), (-52, 5), (-50, 0), (-36, -6), (-39, -15), (-42, -23), (-48, -27), (-55, -35),
     (-62, -39), (-66, -46), (-69, -53), (-74, -52), (-74, -44), (-72, -35), (-70, -20), (-76, -14), (-81, -5),
     (-79, 0)],
    [(-17, 15), (-16, 22), (-10, 29), (-6, 35), (10, 37), (11, 33), (20, 31), (32, 31), (35, 28), (38, 20), (43, 12),
     (51, 12), (49, 5), (42, -2), (39, -8), (40, -16), (35, -24), (31, -30), (26, -34), (19, -34), (15, -27),
     (12, -17), (13, -8), (9, 0), (9, 4), (-5, 5), (-10, 6)],
    [(-9, 37), (-9, 43), (-1, 44), (-4, 48), (2, 51), (8, 54), (5, 58), (6, 62), (14, 68), (26, 71), (40, 67),
     (45, 68), (60, 69), (70, 73), (90, 76), (105, 78), (115, 74), (140, 73), (160, 70), (180, 69), (180, 65),
     (172, 61), (163, 58), (160, 52), (156, 51), (155, 58), (142, 59), (135, 55), (141, 52), (132, 43), (128, 40),
     (129, 35), (126, 34), (122, 39), (118, 38), (122, 31), (120, 25), (110, 21), (107, 17), (109, 12), (105, 9),
     (100, 13), (99, 8), (103, 1), (98, 8), (97, 16), (91, 22), (86, 20), (80, 15), (78, 8), (73, 16), (70, 21),
     (67, 25), (57, 25), (56, 27), (50, 30), (48, 29), (52, 24), (56, 24), (59, 22), (55, 17), (45, 13), (43, 13),
     (39, 21), (35, 28), (34, 31), (36, 36), (30, 36), (27, 37), (26, 40), (23, 40), (23, 36), (20, 40), (13, 45),
     (18, 40), (16, 38), (12, 42), (8, 44), (3, 43), (0, 39), (-2, 37), (-5, 36)],
    [(114, -22), (122, -17), (130, -12), (136, -12), (137, -16), (142, -11), (146, -19), (153, -26), (151, -34),
     (146, -39), (138, -35), (131, -31), (124, -33), (116, -35), (114, -28)],
    [(-5, 50), (1, 51), (0, 54), (-2, 57), (-5, 58), (-6, 55), (-3, 53)],
    [(130, 32), (136, 34), (141, 36), (142, 41), (145, 44), (141, 45), (139, 38), (133, 35)],
    [(44, -25), (47, -25), (50, -15), (48, -13), (44, -17)],
    [(95, 5), (104, -3), (106, -6), (101, -3)],
    [(109, 1), (117, 7), (119, 1), (116, -4), (110, -3)],
    [(131, -1), (141, -3), (147, -6), (150, -10), (141, -9), (138, -7), (132, -3)],
    [(173, -35), (178, -38), (174, -41), (171, -44), (167, -46), (170, -42)],
    [(-24, 65), (-14, 66), (-14, 64), (-22, 63)],
]
MUOS_SATS = [(-177, "Pacific", "177°W", CYAN), (-100, "CONUS", "100°W", GREEN), (-15.5, "Atlantic", "15.5°W", AMBER),
             (75, "Indian Ocean", "75°E", PINK)]
MUOS_RAF = [(-158.0, 21.5, "Wahiawa, Hawaii", "left", 3, 2), (-76.3, 36.6, "Chesapeake, Virginia", "left", 3, 2),
            (14.4, 37.1, "Niscemi, Sicily", "left", 3, 2), (114.6, -28.8, "Geraldton, Australia", "right", -3, -5)]


def _footprint(lon0, gamma_deg):
    g = math.radians(gamma_deg)
    b = np.linspace(0, 2 * math.pi, 120)
    lat = np.degrees(np.arcsin(np.sin(g) * np.cos(b)))
    dlon = np.degrees(np.arctan2(np.sin(b) * np.sin(g), np.cos(g) * np.ones_like(b)))
    return np.c_[lon0 + dlon, lat]


def muos_constellation(ax, t):
    setup(ax)
    header(ax, "MUOS: Four Satellites, Near-Global Coverage", "UHF SATCOM", CYAN)
    x0, x1 = 0.6, 15.4
    sc = (x1 - x0) / 360.0
    lat0, lat1 = -58, 84
    y0 = 1.4
    yc = y0 - lat0 * sc

    def xy(lon, lat):
        return np.c_[x0 + (np.asarray(lon, float) + 180) * sc, yc + np.asarray(lat, float) * sc]

    frame = Rectangle((x0, y0), x1 - x0, (lat1 - lat0) * sc, fc="#0d2b47", ec="#2a415c", lw=1.2, zorder=1)
    ax.add_patch(frame)
    for lon in range(-150, 180, 30):
        q = xy([lon, lon], [lat0, lat1])
        ax.plot(q[:, 0], q[:, 1], color="#1c4266", lw=0.6, zorder=2)
    for lat in range(-30, 90, 30):
        q = xy([-180, 180], [lat, lat])
        ax.plot(q[:, 0], q[:, 1], color="#1c4266" if lat else "#3a6a96", lw=0.6 if lat else 1.1, zorder=2)
    for poly in CONTINENTS:
        p = np.array(poly, float)
        ax.add_patch(Polygon(xy(p[:, 0], p[:, 1]), fc="#35584a", ec="#4c7a66", lw=0.7, zorder=3))

    all_on = t > 0.66
    pulse = 0.5 + 0.5 * math.sin(2 * math.pi * t * 6)
    for i, (lon, name, lab, col) in enumerate(MUOS_SATS):
        st = 0.04 + 0.15 * i
        if t < st:
            continue
        g = 71.4 * ease((t - st) / 0.13)
        if g > 1:
            fp = _footprint(lon, g)
            for shift in (-360, 0, 360):
                q = xy(fp[:, 0] + shift, fp[:, 1])
                pch = Polygon(q, fc=col, ec=col, lw=2, alpha=0.13 + (0.05 * pulse if all_on else 0.0), zorder=5)
                ax.add_patch(pch)
                pch.set_clip_path(frame)
                edge = Polygon(q, fc="none", ec=col, lw=2, alpha=0.95, zorder=6)
                ax.add_patch(edge)
                edge.set_clip_path(frame)
        p = xy([lon], [0])[0]
        px = clamp(p[0], x0 + 0.45, x1 - 0.45)
        satellite(ax, px, p[1], 0.33)
        txt(ax, px, p[1] - 0.42, name, 12, col, weight="bold", z=41,
            bbox=dict(fc="#0b1626", ec="none", alpha=0.75, pad=1.2))
        txt(ax, px, p[1] - 0.74, lab, 11, TXT, z=41, bbox=dict(fc="#0b1626", ec="none", alpha=0.75, pad=1.0))

    a_g = ease((t - 0.68) / 0.08)
    if a_g > 0:
        for lon, lat, name, ha, dx, dy in MUOS_RAF:
            p = xy([lon], [lat])[0]
            ax.add_patch(Rectangle((p[0] - 0.09, p[1] - 0.09), 0.18, 0.18, fc="#ffffff", ec=BG, lw=1.2, alpha=a_g,
                                   zorder=42))
            txt(ax, p[0] + (0.17 if ha == "left" else -0.17), p[1] + 0.02 + dy * 0.04, name, 11, "#ffffff", ha=ha,
                weight="bold", alpha=a_g, z=42, bbox=dict(fc="#0b1626", ec="none", alpha=0.7 * a_g, pad=1.0))
        ax.add_patch(Rectangle((0.6, 7.52), 0.18, 0.18, fc="#ffffff", ec="none", alpha=a_g, zorder=42))
        txt(ax, 0.9, 7.61, "Ground stations (Radio Access Facilities)", 12.5, TXT, ha="left", alpha=a_g)
    a_p = ease((t - 0.8) / 0.08)
    if a_p > 0:
        q = xy([-180, 180], [71.4, 71.4])
        ax.plot(q[:, 0], q[:, 1], color="#ffffff", lw=1.6, ls=(0, (5, 4)), alpha=a_p, zorder=43)
        txt(ax, x1 - 0.15, q[0, 1] + 0.22, "Arctic: satellites are low on the horizon, so there is less coverage", 12.5,
            "#ffffff", ha="right", weight="bold", alpha=a_p, z=44,
            bbox=dict(fc="#0b1626", ec="none", alpha=0.75 * a_p, pad=1.5))
    txt(ax, 15.4, 7.61, "footprints shown to ~10° elevation  ·  approximate longitudes  ·  and one spare in orbit",
        11.5, DIM, ha="right")
    caption(ax, "Each MUOS satellite is 19,300 NM above the equator and sees almost one third of the Earth. Four satellites\n"
                "overlap to cover approximately 65°S to 65°N. Four ground stations connect them into one network.")


def muos_path(ax, t):
    setup(ax, "#070d18")
    stars(ax, 21, 90, 3.0)
    header(ax, "MUOS: How a Call Gets Through", "UHF SATCOM", CYAN)
    g = 2.45
    ax.add_patch(Rectangle((0, 1.1), 16, g - 1.1, fc=SEA, ec="none", zorder=2))
    ax.plot([0, 16], [g, g], color="#2b77b3", lw=2, zorder=3)
    ax.add_patch(Polygon([(4.3, 1.1), (4.6, g + 0.1), (11.4, g + 0.1), (11.7, 1.1)], fc=LAND, zorder=4))
    U1 = cutter(ax, 1.9, g, 0.7)
    U2 = helo(ax, 14.0, 4.3, 0.85, 0, flip=True, spin=t * 80)
    U2 = U2 + [0, 0.4]
    SA, SB = np.array([4.5, 7.0]), np.array([11.5, 7.0])
    sa = satellite(ax, SA[0], SA[1], 0.6, 6)
    sb = satellite(ax, SB[0], SB[1], 0.6, -6)
    txt(ax, SA[0], 7.72, "MUOS satellite", 12.5, TXT, weight="bold")
    txt(ax, SB[0], 7.72, "MUOS satellite", 12.5, TXT, weight="bold")
    D1 = dish(ax, 6.3, g + 0.1, 1.2, 112)
    D2 = dish(ax, 9.7, g + 0.1, 1.2, 68)
    ax.add_patch(Rectangle((7.55, g + 0.1), 0.9, 0.55, fc="#cfd8e1", ec="none", zorder=20))
    for k in range(3):
        ax.add_patch(Rectangle((7.66 + k * 0.26, g + 0.3), 0.14, 0.18, fc="#16324f", zorder=21))
    # one ground station: a single fenced site with two antennas and the switching building
    ax.add_patch(Rectangle((5.15, g + 0.1), 5.7, 1.72, fc="#ffffff", alpha=0.05, ec="none", zorder=5))
    ax.add_patch(Rectangle((5.15, g + 0.1), 5.7, 1.72, fill=False, ec=AMBER, lw=1.8, ls=(0, (5, 4)), zorder=22))
    txt(ax, 8.0, g + 1.58, "ONE RAF GROUND STATION", 13.5, AMBER, weight="bold", z=46)
    txt(ax, 8.0, g + 1.26, "two antennas, one site", 11.5, TXT, z=46)
    txt(ax, 8.0, g + 0.9, "Switching", 11.5, TXT)
    txt(ax, 1.9, g - 0.38, "Cutter", 12, TXT, z=30)
    txt(ax, 14.0, 3.6, "Aircraft", 12, TXT, z=30)

    fy = g - 0.42
    VIOLET = "#c084fc"
    segs = [
        (np.array([U1, sa]), CYAN, "1  UHF uplink", "300–320 MHz", (2.75, 5.3), "right"),
        (np.array([sa, D1]), VIOLET, "2  Ka-band feeder", "down to the ground", (5.75, 5.0), "left"),
        (np.array([[6.3, g + 0.1], [6.3, fy], [9.7, fy], [9.7, g + 0.1]]), AMBER, "3  The RAF routes the call", "", (8.0, fy - 0.33),
         "center"),
        (np.array([D2, sb]), VIOLET, "4  Ka-band feeder", "back up", (10.25, 5.0), "right"),
        (np.array([sb, U2]), CYAN, "5  UHF downlink", "360–380 MHz", (13.2, 6.0), "left"),
    ]
    st0, dur = 0.05, 0.16
    for i, (p, col, l1, l2, lp, ha) in enumerate(segs):
        prog = clamp((t - st0 - i * dur) / dur)
        pl(ax, p, col, 1.5, 0.25, 6, ls=(0, (2, 3)))
        if prog > 0:
            pl(ax, sub(p, 0, prog), col, 3.4, 0.95, 8)
            a = clamp(prog * 3)
            if l2:
                txt(ax, lp[0], lp[1], l1, 13, col, ha=ha, weight="bold", alpha=a)
                txt(ax, lp[0], lp[1] - 0.34, l2, 12, TXT, ha=ha, alpha=a)
            else:
                txt(ax, lp[0], lp[1], l1, 13, col, ha=ha, weight="bold", alpha=a, z=45)
        if 0 < prog < 1:
            h = sub(p, 0, prog)[-1]
            ax.add_patch(Circle(h, 0.26, fc=col, alpha=0.3, ec="none", zorder=12))
            ax.add_patch(Circle(h, 0.11, fc="#ffffff", ec="none", zorder=13))
        if t >= st0 + 5 * dur:
            flow(ax, p, (t - st0 - 5 * dur) / (1 - st0 - 5 * dur) + i * 0.2, "#ffffff", n=1, frac=0.12, speed=1,
                 base=0, lw=3)
    if t >= st0 + 5 * dur:
        check(ax, 14.9, 4.75)
    caption(ax, "MUOS operates like a cell network in orbit. The satellite is only the tower: it sends the UHF signal of the user\n"
                "down to one RAF ground station on Ka-band. The RAF routes the call and sends it back up and down to the far user.")


def muos_lookangle(ax, t):
    setup(ax, "#070d18")
    stars(ax, 33, 80, 1.2)
    header(ax, "MUOS Look Angle: Latitude Is Important", "UHF SATCOM", CYAN)
    Re = 1.5
    C = np.array([2.6, 4.25])
    ratio = 6378.137 / 42164.0
    S = C + [Re / ratio, 0]
    ax.add_patch(Circle(C, Re + 0.07, fc="#2b77b3", alpha=0.3, ec="none", zorder=1))
    ax.add_patch(Circle(C, Re, fc=SEA, ec="#2b77b3", lw=2, zorder=2))
    for a0, a1 in ((66.5, 113.5), (246.5, 293.5)):
        ax.add_patch(Wedge(C, Re, a0, a1, width=0.16, fc="#eef3f8", ec="none", zorder=3))
    ax.plot([C[0] - Re, C[0] + Re], [C[1], C[1]], color="#3a6a96", lw=1.2, zorder=3)
    ax.plot([C[0], C[0]], [C[1] - Re - 0.3, C[1] + Re + 0.3], color="#3a6a96", lw=1, ls=(0, (4, 3)), zorder=3)
    txt(ax, C[0] - 0.75, C[1] - 0.2, "Equator", 11, "#bfe3ff", z=4)
    txt(ax, C[0], C[1] + Re + 0.5, "N", 12, "#bfe3ff", weight="bold")
    satellite(ax, S[0] + 0.35, S[1], 0.6, 90)
    txt(ax, S[0] + 0.3, S[1] - 1.0, "MUOS\n(geostationary)", 12.5, TXT, weight="bold", linespacing=1.15)
    ax.annotate("", xy=(C[0] + Re, C[1] - 2.05), xytext=(S[0], C[1] - 2.05),
                arrowprops=dict(arrowstyle="<->", color=DIM, lw=1.3), zorder=5)
    txt(ax, (C[0] + Re + S[0]) / 2, C[1] - 2.32, "19,300 NM above the equator   (Earth and orbit drawn to scale)", 12.5,
        DIM)

    lat = 42.5 - 42.5 * math.cos(2 * math.pi * t)
    ph = math.radians(lat)
    P = C + Re * np.array([math.cos(ph), math.sin(ph)])
    hdir = np.array([math.sin(ph), -math.cos(ph)])
    el = math.degrees(math.atan2(math.cos(ph) - ratio, math.sin(ph)))
    rng_km = math.sqrt(6378.137 ** 2 + 42164.0 ** 2 - 2 * 6378.137 * 42164.0 * math.cos(ph))
    if el >= 20:
        col, status = GREEN, "Good look angle"
    elif el >= 10:
        col, status = AMBER, "Low: masts, terrain and ship roll can block it"
    elif el >= 0:
        col, status = RED, "Marginal: heavy fading, sea-surface multipath"
    else:
        col, status = RED, "Below the horizon: no MUOS"
    pl(ax, np.array([P - hdir * 1.0, P + hdir * 1.9]), TXT, 1.4, 0.7, 6, ls=(0, (4, 3)))
    q = P + hdir * 1.95
    txt(ax, q[0] + 0.1, q[1] - 0.22, "local horizon", 11, TXT, ha="left", alpha=0.85)
    link = np.array([P, S])
    if el >= 0:
        flow(ax, link, t, col, n=4, frac=0.04, speed=8, base=0.7, base_lw=2.4)
    else:
        pl(ax, link, RED, 2, 0.8, 6, ls=(0, (3, 3)))
    ang_h = lat - 90
    if el > 0.5:
        ax.add_patch(Arc(tuple(P), 1.5, 1.5, theta1=ang_h, theta2=ang_h + el, color=col, lw=3, zorder=30))
        am = math.radians(ang_h + el / 2)
        txt(ax, P[0] + 1.08 * math.cos(am), P[1] + 1.08 * math.sin(am), f"{el:.0f}°", 14, col, weight="bold", z=31)
    cutter(ax, P[0], P[1], 0.3, lat - 90, z=20)

    ax.add_patch(Rectangle((6.6, 5.5), 9.0, 2.3, fc="#0e1c30", ec="#2a415c", lw=1, zorder=30))
    rows = [("Cutter latitude", f"{lat:.0f}° N", TXT), ("Elevation to satellite", f"{el:.0f}°" if el >= 0 else "—", col),
            ("Slant range", f"{rng_km / 1.852:,.0f} NM", TXT), ("One-way delay", f"{rng_km / 299.792:.0f} ms", TXT)]
    for i, (k, v, c_) in enumerate(rows):
        yy = 7.48 - 0.4 * i
        txt(ax, 6.9, yy, k, 14, DIM, ha="left")
        txt(ax, 11.2, yy, v, 15.5, c_, ha="left", weight="bold")
    txt(ax, 6.9, 5.78, status, 14.5, col, ha="left", weight="bold")
    caption(ax, "A geostationary satellite stays above the equator. As you sail farther north, it is lower in the sky.\n"
                "At 65° N the best look angle is approximately 17°, at 75° N approximately 6°, and past 81° it is below the horizon.")


# ================================================================ render
SCENES = [
    ("01_hf_skywave_skip_zone", hf_skip, 110),
    ("02_hf_luf_muf_frequency", hf_freq, 170),
    ("03_hf_day_vs_night", hf_daynight, 200),
    ("04_hf_nvis", hf_nvis, 110),
    ("05_hf_long_haul_bounces", hf_multihop, 150),
    ("06_vhf_line_of_sight", vhf_los, 180),
    ("07_vhf_antenna_height", vhf_height, 190),
    ("08_vhf_uhf_terrain_shadow", vhf_shadow, 110),
    ("09_uhf_multipath_over_water", uhf_multipath, 180),
    ("10_bands_hf_vhf_uhf_compared", bands_compare, 190),
    ("11_muos_constellation_coverage", muos_constellation, 180),
    ("12_muos_call_path", muos_path, 180),
    ("13_muos_look_angle_latitude", muos_lookangle, 180),
]


def frame_image(fig):
    fig.canvas.draw()
    return Image.frombuffer("RGBA", fig.canvas.get_width_height(), fig.canvas.buffer_rgba()).convert("RGB")


def build_palette(frames, colors=255, samples=24):
    """One shared palette for the whole animation.

    Big flat areas are down-weighted so small accent colours (check marks, icons, labels) keep their own entries.
    """
    idx = np.linspace(0, len(frames) - 1, min(samples, len(frames))).astype(int)
    px = np.concatenate([np.asarray(frames[j])[::2, ::2].reshape(-1, 3) for j in idx]).astype(np.uint32)
    packed = (px[:, 0] << 16) | (px[:, 1] << 8) | px[:, 2]
    uniq, counts = np.unique(packed, return_counts=True)
    rep = np.repeat(uniq, np.ceil(counts ** 0.3).astype(int))
    w = 1024
    rep = np.concatenate([rep, np.full((-len(rep)) % w, rep[0], dtype=rep.dtype)])
    rgb = np.stack([(rep >> 16) & 255, (rep >> 8) & 255, rep & 255], axis=1).astype(np.uint8).reshape(-1, w, 3)
    fixed = [BG, SEA, LAND, ROCK, ION, TXT, DIM, GREEN, RED, AMBER, CYAN, PINK, CG_ORANGE, CG_BLUE, "#ffffff",
             "#070e19", "#f4f7fa", "#ffd24a", "#c084fc", "#e2b340", "#2f6fd6"]
    fixed = [tuple(int(round(v * 255)) for v in matplotlib.colors.to_rgb(c)) for c in fixed]
    auto = Image.fromarray(rgb, "RGB").quantize(colors=colors - len(fixed), method=Image.Quantize.MEDIANCUT)
    table = [v for c in fixed for v in c] + auto.getpalette()[: (colors - len(fixed)) * 3]
    pal = Image.new("P", (1, 1))
    pal.putpalette(table + [0] * (768 - len(table)))
    return pal


def render(name, fn, n, outdir):
    fig = plt.figure(figsize=(12.8, 7.2), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    frames = []
    for i in range(n):
        fn(ax, i / n)
        frames.append(frame_image(fig))
    plt.close(fig)
    pal = build_palette(frames)
    q = [f.quantize(palette=pal, dither=Image.Dither.NONE) for f in frames]
    path = os.path.join(outdir, name + ".gif")
    q[0].save(path, save_all=True, append_images=q[1:], duration=FRAME_MS, loop=0, optimize=False)
    print(f"{name}.gif  {n} frames  {os.path.getsize(path) / 1e6:.1f} MB", flush=True)


def preview(name, fn, outdir, ts=(0.1, 0.45, 0.8)):
    fig = plt.figure(figsize=(12.8, 7.2), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    for t in ts:
        fn(ax, t)
        frame_image(fig).save(os.path.join(outdir, f"{name}_{int(t * 100):02d}.png"))
    plt.close(fig)


if __name__ == "__main__":
    args = sys.argv[1:]
    here = os.path.dirname(os.path.abspath(__file__))
    if args and args[0] == "--preview":
        out = args[1]
        os.makedirs(out, exist_ok=True)
        want = args[2:]
        for name, fn, n in SCENES:
            if not want or any(w in name for w in want):
                preview(name, fn, out)
                print("preview", name, flush=True)
    else:
        out = os.path.join(here, "gifs")
        os.makedirs(out, exist_ok=True)
        for name, fn, n in SCENES:
            if not args or any(w in name for w in args):
                render(name, fn, n, out)
