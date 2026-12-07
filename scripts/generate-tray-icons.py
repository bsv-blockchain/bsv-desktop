"""
Tray (menu bar / notification area) icons, drawn from the BSV logo's geometry: the octagon and its
eight-point star, which stay legible at 16-24 px where the full 26-line mark turns to mush.

  macOS   trayTemplate.png / @2x        black on transparent; macOS tints it for light/dark menu bars
          trayBadgeTemplate.png / @2x   the same with a dot cut into the corner (something waiting)
  Win/Lin tray-<size>.png               the app icon's look: white mark on a black rounded tile,
          tray-badge-<size>.png         readable on light and dark taskbars; badge = orange dot
  Busy    traySpin<n>Template(@2x).png  macOS: the mark turned n/8 of 45° (the octagon repeats every 45°,
          tray-spin<n>-<size>.png       so frames 0-7 loop into a seamless turn); Windows/Linux tiles
  Done    trayDone(@2x).png             a green circle with a white check (full colour, not a template),
          tray-done-<size>.png          shown briefly when the work finishes

Run: python3 scripts/generate-tray-icons.py   (writes build/tray/)
"""
import math
from PIL import Image, ImageDraw

OUT = 'build/tray'
S = 8  # supersampling


def mark(px, width_ratio, dot_ratio, scale=0.44, angle=0.0):
    W = px * S
    img = Image.new('L', (W, W), 0)
    d = ImageDraw.Draw(img)
    r, c = W * scale, W / 2
    pts = [(c + r * math.cos(math.radians(-90 + 45 * k + angle)), c + r * math.sin(math.radians(-90 + 45 * k + angle))) for k in range(8)]
    width = max(1, round(W * width_ratio))
    for step in (1, 3):
        for k in range(8):
            d.line([pts[k], pts[(k + step) % 8]], fill=255, width=width)
    dot = W * dot_ratio
    for x, y in pts:
        d.ellipse([x - dot, y - dot, x + dot, y + dot], fill=255)
    return img


def down(img, px):
    return img.resize((px, px), Image.LANCZOS)


def mac(pt, badge, angle=0.0, name=None):
    for scale, suffix in ((1, ''), (2, '@2x')):
        px = pt * scale
        alpha = mark(px, 0.045, 0.053, angle=angle)
        if badge:
            W = px * S
            d = ImageDraw.Draw(alpha)
            cx, cy, r = W * 0.80, W * 0.80, W * 0.17
            d.ellipse([cx - r * 1.45, cy - r * 1.45, cx + r * 1.45, cy + r * 1.45], fill=0)  # clear ring
            d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=255)
        alpha = down(alpha, px)
        out = Image.new('RGBA', (px, px), (0, 0, 0, 0))
        out.putalpha(alpha)
        out.save(f"{OUT}/{name or ('tray' + ('Badge' if badge else '') + 'Template')}{suffix}.png")


def tile(px, badge, angle=0.0):
    W = px * S
    base = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    m = Image.new('L', (W, W), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, W - 1, W - 1), radius=round(W * 0.22), fill=255)
    base.paste(Image.new('RGBA', (W, W), (24, 24, 24, 255)), (0, 0), m)
    glyph = mark(px, 0.055, 0.062, scale=0.39, angle=angle)
    base.paste(Image.new('RGBA', (W, W), (255, 255, 255, 255)), (0, 0), glyph)
    if badge:
        d = ImageDraw.Draw(base)
        cx, cy, r = W * 0.80, W * 0.20, W * 0.19
        d.ellipse([cx - r * 1.3, cy - r * 1.3, cx + r * 1.3, cy + r * 1.3], fill=(24, 24, 24, 255))
        d.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 149, 0, 255))
    return down(base, px)


def done(px, inset):
    W = px * S
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    m = W * inset
    d.ellipse([m, m, W - m, W - m], fill=(52, 199, 89, 255))  # system green
    w = max(1, round(W * 0.09))
    d.line([(W * 0.31, W * 0.52), (W * 0.45, W * 0.65), (W * 0.70, W * 0.37)], fill=(255, 255, 255, 255), width=w, joint='curve')
    for x, y in ((W * 0.31, W * 0.52), (W * 0.70, W * 0.37)):
        d.ellipse([x - w / 2, y - w / 2, x + w / 2, y + w / 2], fill=(255, 255, 255, 255))
    return down(img, px)


SPIN_FRAMES = 8
for badge in (False, True):
    mac(18, badge)
    for px in (16, 20, 24, 32, 48, 64):
        tile(px, badge).save(f"{OUT}/tray{'-badge' if badge else ''}-{px}.png")
for n in range(SPIN_FRAMES):
    angle = 45 * n / SPIN_FRAMES
    mac(18, False, angle=angle, name=f'traySpin{n}Template')
    for px in (16, 24, 32, 48):
        tile(px, False, angle=angle).save(f"{OUT}/tray-spin{n}-{px}.png")
done(18, 0.08).save(f"{OUT}/trayDone.png")
done(36, 0.08).save(f"{OUT}/trayDone@2x.png")
for px in (16, 24, 32, 48):
    done(px, 0.04).save(f"{OUT}/tray-done-{px}.png")
print('ok')
