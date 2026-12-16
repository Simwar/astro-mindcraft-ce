"""Draws astro/skins/santa.png: an original 64x64 Minecraft-layout skin of the bot in a Santa suit.

    python3 astro/skins/make_santa.py

The layout is the standard 64x64 player skin (base layer, plus the hat layer for the cap). astro/patch-viewer.cjs
puts it on the bot in the 3D viewer when astro/skins/active.png exists.
"""
from pathlib import Path

from PIL import Image

RED, RED_DARK = (196, 30, 36, 255), (150, 18, 24, 255)
WHITE, WHITE_SHADE = (245, 245, 245, 255), (214, 218, 224, 255)
SKIN, CHEEK = (236, 188, 150, 255), (226, 140, 130, 255)
EYE, BLACK, GOLD = (40, 60, 120, 255), (30, 28, 30, 255), (240, 196, 60, 255)

img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
px = img.load()


def fill(x, y, w, h, color):
    for i in range(x, x + w):
        for j in range(y, y + h):
            px[i, j] = color


def faces(x, y, w, h, d, color):
    """The six faces of a box laid out the skin way: top, bottom, then right, front, left, back."""
    fill(x + d, y, w, d, color)  # top
    fill(x + d + w, y, w, d, color)  # bottom
    fill(x, y + d, d, h, color)  # right
    fill(x + d, y + d, w, h, color)  # front
    fill(x + d + w, y + d, d, h, color)  # left
    fill(x + d + w + d, y + d, w, h, color)  # back


# Head (8x8x8 at 0,0): skin, a white beard over the lower half, eyes and cheeks.
faces(0, 0, 8, 8, 8, SKIN)
fill(8, 8 + 4, 8, 4, WHITE)  # beard, front
fill(9, 8 + 4, 6, 1, WHITE_SHADE)  # moustache line
fill(11, 8 + 5, 2, 1, CHEEK)  # mouth
fill(10, 8 + 2, 1, 1, EYE)
fill(13, 8 + 2, 1, 1, EYE)
fill(9, 8 + 3, 1, 1, CHEEK)
fill(14, 8 + 3, 1, 1, CHEEK)
for x0 in (0, 16):  # beard and white hair on the sides
    fill(x0, 8 + 3, 8, 5, WHITE)
fill(24, 8 + 2, 8, 6, WHITE)  # hair at the back
fill(16, 0, 8, 8, WHITE)  # under the chin

# Hat layer (8x8x8 at 32,0): a red cap with a white fur brim; the pom-pom sits on top.
faces(32, 0, 8, 8, 8, (0, 0, 0, 0))
fill(40, 0, 8, 8, RED)  # top
fill(43, 3, 2, 2, WHITE)  # pom-pom
for x0, w in ((32, 8), (40, 8), (48, 8), (56, 8)):  # right, front, left, back
    fill(x0, 8, w, 2, RED)
    fill(x0, 8 + 2, w, 1, WHITE)
fill(40, 8, 1, 2, RED_DARK)

# Body (8x12x4 at 16,16): a red coat with a white fur placket and hem, and a black belt with a gold buckle.
faces(16, 16, 8, 12, 4, RED)
fill(23, 20, 2, 12, WHITE)  # placket
fill(16, 20 + 11, 24, 1, WHITE)  # hem all round
fill(16, 20 + 6, 24, 2, BLACK)  # belt all round
fill(23, 20 + 6, 2, 2, GOLD)  # buckle

# Arms (4x12x4): red sleeves, a white cuff, black gloves.
for x, y in ((40, 16), (32, 48)):  # right arm, left arm
    faces(x, y, 4, 12, 4, RED)
    fill(x, y + 4 + 8, 16, 1, WHITE)  # cuff
    fill(x, y + 4 + 9, 16, 3, BLACK)  # glove
    fill(x + 8, y, 4, 4, BLACK)  # palm (bottom)

# Legs (4x12x4): red trousers, black boots.
for x, y in ((0, 16), (16, 48)):  # right leg, left leg
    faces(x, y, 4, 12, 4, RED)
    fill(x, y + 4 + 7, 16, 5, BLACK)
    fill(x + 8, y, 4, 4, BLACK)  # sole

out = Path(__file__).with_name("santa.png")
img.save(out)
print(f"wrote {out}")
