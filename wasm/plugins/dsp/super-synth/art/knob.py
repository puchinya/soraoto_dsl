"""Draws the knob of the screen into archive/ui/knob.webp: one frame below the other, from the lowest value to the highest.

The ring is cut out where the value has been, so the color of the knob shows through (GUI spec §69.5). Needs Pillow:
    python3 wasm/plugins/dsp/super-synth/art/knob.py
"""
import math
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

FRAMES, SIZE, FINE = 61, 104, 4
N = SIZE * FINE
MIDDLE = N / 2
START, SWEEP = 135, 270


def disc(radius, fill, blur=0, dy=0):
    layer = Image.new("RGBA", (N, N))
    r = radius * FINE
    ImageDraw.Draw(layer).ellipse([MIDDLE - r, MIDDLE - r + dy * FINE, MIDDLE + r, MIDDLE + r + dy * FINE], fill=fill)
    return layer.filter(ImageFilter.GaussianBlur(blur * FINE)) if blur else layer


def shaded(radius, top, bottom):
    """A disc that is lit from above."""
    ramp = Image.linear_gradient("L").resize((N, N))
    face = Image.composite(Image.new("RGBA", (N, N), bottom), Image.new("RGBA", (N, N), top), ramp)
    face.putalpha(disc(radius, "white").getchannel("A"))
    return face


def brushed(radius):
    """The turned metal of the cap: light that repeats twice around the middle."""
    small = 208
    face = Image.new("L", (small, small))
    face.putdata([round(86 + 46 * math.cos(2 * (math.atan2(y - small / 2, x - small / 2) + 0.95)) ** 3) for y in range(small) for x in range(small)])
    face = Image.merge("RGBA", [face, face, face.point(lambda v: min(255, v + 5)), Image.new("L", (small, small), 255)]).resize((N, N), Image.Resampling.BICUBIC)
    face.putalpha(disc(radius, "white").getchannel("A"))
    return face


BASE = Image.new("RGBA", (N, N))
for part in [disc(56, "#0b0c0e"), disc(41, "#000000c0", 3, 3), shaded(37, "#6b7078", "#1b1d20"), shaded(35, "#2c2f34", "#3b3f45"), brushed(31)]:
    BASE.alpha_composite(part)
RING = [MIDDLE - 48 * FINE, MIDDLE - 48 * FINE, MIDDLE + 48 * FINE, MIDDLE + 48 * FINE]

sheet = Image.new("RGBA", (SIZE, SIZE * FRAMES))
for i in range(FRAMES):
    angle = START + SWEEP * i / (FRAMES - 1)
    frame = BASE.copy()
    draw = ImageDraw.Draw(frame)
    draw.arc(RING, START, START + SWEEP, fill="#2a2d32", width=5 * FINE)
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    draw.line([MIDDLE + 14 * FINE * c, MIDDLE + 14 * FINE * s, MIDDLE + 30 * FINE * c, MIDDLE + 30 * FINE * s], fill="#f6f7f8", width=4 * FINE)
    cut = Image.new("L", (N, N), 255)
    if i:
        ImageDraw.Draw(cut).arc(RING, START, angle, fill=0, width=5 * FINE)
    frame.putalpha(ImageChops.multiply(frame.getchannel("A"), cut))
    sheet.paste(frame.resize((SIZE, SIZE), Image.Resampling.LANCZOS), (0, SIZE * i))
sheet.save(Path(__file__).parents[1] / "archive/ui/knob.webp", lossless=True, quality=100, method=6)
