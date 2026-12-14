#!/usr/bin/env python3
"""Armory Forge chest rig art (preview): cuts the painted closed gold chest into a lid and a body along the
chest's real, slanted lid seam, paints the lid's underside from the painted open chest, and bakes the soft
light textures (opening glow + rays). Run from the repo root:  python3 tools/process_chest_lid.py"""
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
D = 'src/art/ui/'
closed = Image.open(D + 'chest-gold.webp').convert('RGBA')      # 128 x 92
opened = Image.open(D + 'chest-gold-open.webp').convert('RGBA')  # 128 x 117
W, H = closed.size
# the lid seam: the top edge of the gold strap, slanted like the chest (left end higher, the right end face turns back up)
SEAM = [(-2, 29.7), (100, 43.6), (130, 36.5)]
def seam_y(x):
    return np.interp(x, [p[0] for p in SEAM], [p[1] for p in SEAM])
# the hinge: the back edge of the lid top, slanted the same way (x0,y0)-(x1,y1)
HX0, HY0, HX1, HY1 = 10.0, 3.0, 122.0, 14.0
T = (HY1 - HY0) / (HX1 - HX0)
def hinge_y(x):
    return HY0 + T * (x - HX0)
yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
a = np.asarray(closed).astype(np.float32)
def cut(mask):
    o = a.copy(); o[..., 3] *= np.clip(mask, 0, 1); return Image.fromarray(o.astype(np.uint8))
# soft 1px edge. the lid reaches 0.5 below the seam and the body 2px up under it, so they overlap and never leave a hairline
lid = cut(np.clip(seam_y(xx + 0.5) + 0.5 - (yy + 0.5) + 0.5, 0, 1))
body = cut(np.clip((yy + 0.5) - (seam_y(xx + 0.5) - 2.0) + 0.5, 0, 1))
lid.save(D + 'chest-gold-lid.webp', lossless=True)
body.save(D + 'chest-gold-body.webp', lossless=True)
# --- the lid's underside, painted from the open chest's lid. Same canvas as the lid (2x), laid out in LID space:
# x along the hinge, v = distance from the hinge toward the lid's free edge (v = V at the front seam). When the lid has swung
# past edge-on it is drawn with a negative v scale, so the free edge ends up on top, as in the painted open chest.
S2 = 2
TLq, TRq, BRq, BLq = (28.0, 11.0), (105.0, 14.0), (111.0, 36.0), (35.0, 33.0)   # the recessed lid face in chest-gold-open
src = np.asarray(opened).astype(np.float32)
oh, ow = src.shape[:2]
def bil(img, px, py):
    px = np.clip(px, 0, ow - 1.001); py = np.clip(py, 0, oh - 1.001)
    x0 = np.floor(px).astype(int); y0 = np.floor(py).astype(int); fx = (px - x0)[..., None]; fy = (py - y0)[..., None]
    return (img[y0, x0] * (1 - fx) * (1 - fy) + img[y0, x0 + 1] * fx * (1 - fy) + img[y0 + 1, x0] * (1 - fx) * fy + img[y0 + 1, x0 + 1] * fx * fy)
Y2, X2 = np.mgrid[0:H * S2, 0:W * S2].astype(np.float32)
X1 = (X2 + 0.5) / S2; Y1 = (Y2 + 0.5) / S2
hy = hinge_y(X1); V = seam_y(X1) - hy; v = Y1 - hy
u = np.clip((X1 - 4.0) / (124.0 - 4.0), 0, 1); b = np.clip(1 - v / V, 0, 1)
px = (1 - b) * ((1 - u) * TLq[0] + u * TRq[0]) + b * ((1 - u) * BLq[0] + u * BRq[0])
py = (1 - b) * ((1 - u) * TLq[1] + u * TRq[1]) + b * ((1 - u) * BLq[1] + u * BRq[1])
col = bil(src, px, py)
inside = (v >= 0) & (v <= V) & (X1 >= 4) & (X1 <= 124)
# feather the edges of the face, and warm/darken it: it is the lid's inside, lit from the chest
edge = np.minimum.reduce([np.clip(v * 2.0, 0, 1), np.clip((V - v) * 2.0, 0, 1), np.clip((X1 - 4) * 1.5, 0, 1), np.clip((124 - X1) * 1.5, 0, 1)])
col[..., :3] *= np.array([0.92, 0.84, 0.74], dtype=np.float32)
col[..., 3] = 255 * edge * inside
Image.fromarray(np.clip(col, 0, 255).astype(np.uint8)).save(D + 'chest-lid-inner.webp', lossless=True)
# --- soft light that follows the chest opening (the lid's footprint on the box top), at 2x with padding for the feathering
PAD = 40
GW, GH = (W + 2 * PAD) * S2, (H + 2 * PAD) * S2
quad = [(4, 30), (100, 43.5), (122, 17), (10, 5)]
def poly_img(pts, fill=255):
    m = Image.new('L', (GW, GH), 0)
    ImageDraw.Draw(m).polygon([((x + PAD) * S2, (y + PAD) * S2) for x, y in pts], fill=fill)
    return m
core = poly_img(quad)
lay = [np.asarray(core.filter(ImageFilter.GaussianBlur(r * S2))).astype(np.float32) / 255 for r in (4, 9, 18)]
inten = np.clip(0.5 * lay[0] + 0.6 * lay[1] + 0.5 * lay[2], 0, 1)
# brighter toward the front lip (where the light first escapes), and a hot centre
gy, gx = np.mgrid[0:GH, 0:GW].astype(np.float32)
fy = gy / S2 - PAD
front = np.clip((fy - 8) / 30, 0.25, 1.0)
inten = np.clip(inten * (0.45 + 0.5 * front), 0, 1) * 0.85
hot = np.clip(lay[0] * lay[1], 0, 1)
r_ = 255 * np.ones_like(inten); g_ = 140 + 80 * np.clip(inten * 1.0 + hot * 0.4, 0, 1); b_ = 30 + 90 * np.clip(hot * 1.0 + inten * 0.15, 0, 1)
glow = np.dstack([r_, g_, b_, 255 * inten]).astype(np.uint8)
Image.fromarray(glow).save(D + 'chest-glow.webp', lossless=True)
# --- a few feathered light rays fanning up out of the opening (drawn additively, origin bottom-centre)
RW, RH = 256, 256
ry, rx = np.mgrid[0:RH, 0:RW].astype(np.float32)
dx = rx - RW / 2; dy = (RH - 6) - ry
ang = np.degrees(np.arctan2(dx, np.maximum(dy, 0.001)))
rad = np.sqrt(dx ** 2 + dy ** 2)
ray = np.zeros_like(rad)
rng = np.random.RandomState(11)
for k, a0 in enumerate([-52, -34, -18, -6, 7, 19, 35, 53]):
    w = 2.2 + 1.6 * rng.rand(); amp = 0.55 + 0.45 * rng.rand()
    ray += amp * np.exp(-0.5 * ((ang - a0) / w) ** 2) * (1 - np.exp(-rad / 14))
fall = np.exp(-(rad / 180) ** 2) * np.clip(1 - rad / 250, 0, 1)
ray = np.clip(ray * fall * 1.1 + 0.5 * np.exp(-(rad / 55) ** 2) * (dy > -4), 0, 1)
ray[dy < -4] = 0
rimg = np.dstack([255 * np.ones_like(ray), 215 + 30 * ray, 150 + 90 * ray, 255 * ray]).astype(np.uint8)
Image.fromarray(rimg).filter(ImageFilter.GaussianBlur(1.2)).save(D + 'chest-rays.webp', lossless=True)
print('ok', lid.size, body.size)

