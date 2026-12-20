#!/usr/bin/env python3
"""Reverse It — generate PWA icons (192, 512, maskable 512, apple-touch 180) + favicon.svg.

Run from the project root: python3 scripts/make_icons.py
Art: deep indigo gradient tile with two chunky swap arrows (lime right, magenta left).
"""
from PIL import Image, ImageDraw

ROOT = __file__.rsplit("/scripts/", 1)[0]
OUT = f"{ROOT}/icons"

BG_TOP = (28, 18, 72)      # #1c1248
BG_BOT = (11, 8, 24)       # #0b0818
LIME = (201, 255, 61)      # #c9ff3d
LIME_DEEP = (155, 227, 0)  # #9be300
MAGENTA = (255, 67, 164)   # #ff43a4
MAGENTA_DEEP = (216, 30, 126)

S = 1024  # supersampled canvas


def gradient_bg(size):
    img = Image.new("RGB", (size, size), BG_BOT)
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        r = round(BG_TOP[0] * (1 - t) + BG_BOT[0] * t)
        g = round(BG_TOP[1] * (1 - t) + BG_BOT[1] * t)
        b = round(BG_TOP[2] * (1 - t) + BG_BOT[2] * t)
        for x in range(size):
            px[x, y] = (r, g, b)
    return img


def arrow_layer(draw, cx, cy, scale):
    """Draw two mirrored arrows around (cx, cy). scale 1.0 = full-bleed design."""

    def sx(v):
        return cx + (v - 512) * scale

    def sy(v):
        return cy + (v - 512) * scale

    def box(x0, y0, x1, y1):
        return [sx(x0), sy(y0), sx(x1), sy(y1)]

    def poly(points):
        return [(sx(x), sy(y)) for x, y in points]

    r = 38 * scale
    # Top arrow → right (lime)
    draw.rounded_rectangle(box(196, 344, 742, 420), radius=r, fill=LIME)
    draw.polygon(poly([(712, 288), (930, 382), (712, 476)]), fill=LIME)
    # Bottom arrow ← left (magenta)
    draw.rounded_rectangle(box(282, 604, 828, 680), radius=r, fill=MAGENTA)
    draw.polygon(poly([(312, 548), (94, 642), (312, 736)]), fill=MAGENTA)


def make_icon(size, *, rounded, scale, maskable_bg=None):
    big = gradient_bg(S)
    if maskable_bg is not None:
        big = Image.new("RGB", (S, S), maskable_bg)
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)
    arrow_layer(draw, 512, 512, scale)
    big = Image.alpha_composite(big.convert("RGBA"), layer).convert("RGB")
    if rounded:
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=int(S * 0.225), fill=255)
        out = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        out.paste(big, (0, 0), mask)
        big = out
    return big.resize((size, size), Image.LANCZOS)


def main():
    import os

    os.makedirs(OUT, exist_ok=True)

    # "any" icons: rounded tile, transparent corners, art at 100%
    icon_512 = make_icon(512, rounded=True, scale=1.0)
    icon_512.save(f"{OUT}/icon-512.png")
    icon_192 = make_icon(192, rounded=True, scale=1.4)
    icon_192.save(f"{OUT}/icon-192.png")

    # maskable: full-bleed square, art shrunk into the central safe zone
    mask_512 = make_icon(512, rounded=False, scale=0.82)
    mask_512.save(f"{OUT}/icon-maskable-512.png")

    # apple-touch-icon: opaque square (iOS rounds it itself), no transparency
    apple = make_icon(180, rounded=False, scale=1.25)
    apple.convert("RGB").save(f"{OUT}/apple-touch-icon-180.png")

    with open(f"{OUT}/favicon.svg", "w", encoding="utf-8") as f:
        f.write(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
            '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">'
            '<stop offset="0" stop-color="#1c1248"/><stop offset="1" stop-color="#0b0818"/>'
            "</linearGradient></defs>"
            '<rect width="64" height="64" rx="14" fill="url(#g)"/>'
            '<path d="M12 23.5h28" stroke="#c9ff3d" stroke-width="6.5" stroke-linecap="round"/>'
            '<path d="M36 16.5l10 7-10 7z" fill="#c9ff3d"/>'
            '<path d="M24 40.5h28" stroke="#ff43a4" stroke-width="6.5" stroke-linecap="round"/>'
            '<path d="M28 33.5l-10 7 10 7z" fill="#ff43a4"/>'
            "</svg>"
        )

    for name in ("icon-192.png", "icon-512.png", "icon-maskable-512.png", "apple-touch-icon-180.png"):
        im = Image.open(f"{OUT}/{name}")
        print(f"{name}: {im.size} {im.mode}")


if __name__ == "__main__":
    main()
