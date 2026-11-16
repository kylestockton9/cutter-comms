"""Re-encode ./gifs into ./gifs_email: smaller frames, fewer colours, and only the pixels that change per frame.

Usage: .venv/Scripts/python compress_gifs.py [width=960] [colors=255] [frame_step=1]
"""
import glob
import os
import sys

import numpy as np
from PIL import Image

from make_animations import build_palette

W = int(sys.argv[1]) if len(sys.argv) > 1 else 960
COLORS = int(sys.argv[2]) if len(sys.argv) > 2 else 255
STEP = int(sys.argv[3]) if len(sys.argv) > 3 else 1
here = os.path.dirname(os.path.abspath(__file__))
out = os.path.join(here, "gifs_email")
os.makedirs(out, exist_ok=True)
total = 0
for path in sorted(glob.glob(os.path.join(here, "gifs", "*.gif"))):
    im = Image.open(path)
    H = round(W * im.height / im.width)
    rgb, dur = [], []
    for i in range(im.n_frames):
        im.seek(i)
        rgb.append(im.convert("RGB").resize((W, H), Image.LANCZOS) if W != im.width else im.convert("RGB"))
        dur.append(im.info.get("duration", 60))
    if STEP > 1:
        dur = [sum(dur[i:i + STEP]) for i in range(0, len(rgb), STEP)]
        rgb = rgb[::STEP]
    pal = build_palette(rgb, COLORS)
    T = 255  # transparent index = "same as previous frame"
    frames, prev = [], None
    for f in rgb:
        a = np.array(f.quantize(palette=pal, dither=Image.Dither.NONE))
        d = a.copy()
        if prev is not None:
            d[a == prev] = T
        prev = a
        g = Image.fromarray(d, "P")
        g.putpalette(pal.getpalette())
        frames.append(g)
    dst = os.path.join(out, os.path.basename(path))
    frames[0].save(dst, save_all=True, append_images=frames[1:], duration=dur, loop=0, optimize=False,
                   transparency=T, disposal=1)
    # verify the file decodes back to the intended frames
    chk = Image.open(dst)
    chk.seek(chk.n_frames - 1)
    err = np.abs(np.asarray(chk.convert("RGB"), int) - np.asarray(rgb[-1], int)).mean()
    sz = os.path.getsize(dst)
    total += sz
    print(f"{os.path.basename(dst):42s} {sz / 1e6:5.2f} MB  frames {chk.n_frames}/{len(frames)}  last-frame err {err:.2f}")
print(f"TOTAL {total / 1e6:.1f} MB")
