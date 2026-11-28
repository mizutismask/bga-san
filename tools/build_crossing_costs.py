"""Bake the card artwork's Ames digits into a lossless, 6x crossing-cost sprite.

Usage: python tools/build_crossing_costs.py path/to/Ames-Regular.otf path/to/CARTES_SAN_RECTO.pdf
The font is an input only; it is not shipped to the browser.
"""

import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont
import numpy as np
import pymupdf


SCALE = 6
TILE_WIDTH, TILE_HEIGHT = 38, 34
FONT_SIZE = 300
font = ImageFont.truetype(sys.argv[1], FONT_SIZE)
reference = font.getbbox("3")
# Match the wider, shorter lettering printed on the production card triangles.
scale_x = 14 * SCALE / (reference[2] - reference[0])
scale_y = 17 * SCALE / (reference[3] - reference[1])
sprite = Image.new("RGBA", (TILE_WIDTH * SCALE * 9, TILE_HEIGHT * SCALE))
production = pymupdf.open(sys.argv[2])
printed_cost_pages = {3: 39, 4: 64, 5: 56, 6: 44}

for cost in range(9):
    tile = Image.new("RGBA", (TILE_WIDTH * SCALE, TILE_HEIGHT * SCALE))
    ImageDraw.Draw(tile).polygon(
        [(0, 0), (TILE_WIDTH * SCALE - 1, TILE_HEIGHT * SCALE // 2), (0, TILE_HEIGHT * SCALE - 1)],
        fill="white",
    )
    if cost in printed_cost_pages:
        # Render the original outlined lettering, rather than approximate its font.
        page = production[printed_cost_pages[cost]]
        zoom = 200 * SCALE / page.trimbox.width
        pixmap = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), clip=page.trimbox)
        card = Image.frombytes("RGB", (pixmap.width, pixmap.height), pixmap.samples)
        pixels = np.asarray(card.crop((7 * SCALE, 202 * SCALE, 28 * SCALE, 222 * SCALE))).astype(float)
        blue = (pixels[:, :, 2] > pixels[:, :, 0] + 3) & (pixels[:, :, 1] > pixels[:, :, 0] + 2)
        alpha = np.where(blue, np.clip((255 - pixels[:, :, 0]) / (255 - 92), 0, 1) * 255, 0)
        if cost == 3:
            # Blue card art can enter the crop's corners; retain just the digit.
            remaining = set(zip(*np.where(alpha > 0)))
            components = []
            while remaining:
                pending = [remaining.pop()]
                component = set(pending)
                while pending:
                    y, x = pending.pop()
                    for neighbor in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                        if neighbor in remaining:
                            remaining.remove(neighbor)
                            component.add(neighbor)
                            pending.append(neighbor)
                components.append(component)
            digit = max(components, key=len)
            cleaned = np.zeros_like(alpha)
            for y, x in digit:
                cleaned[y, x] = alpha[y, x]
            alpha = cleaned
        mask = Image.fromarray(alpha.astype("uint8"))
        position = (7 * SCALE, 7 * SCALE)
    else:
        bounds = font.getbbox(str(cost), stroke_width=6)
        mask = Image.new("L", (bounds[2] - bounds[0], bounds[3] - bounds[1]))
        ImageDraw.Draw(mask).text(
            (-bounds[0], -bounds[1]), str(cost), font=font, fill=255, stroke_width=6, stroke_fill=255,
        )
        mask = mask.resize(
            (round(mask.width * scale_x), round(mask.height * scale_y)),
            Image.Resampling.LANCZOS,
        )
        position = (16 * SCALE - mask.width // 2, 17 * SCALE - mask.height // 2)
    ink = Image.new("RGBA", mask.size, (92, 164, 218))
    ink.putalpha(mask)
    tile.alpha_composite(ink, position)
    sprite.alpha_composite(tile, (cost * TILE_WIDTH * SCALE, 0))

destination = Path(__file__).resolve().parents[1] / "img" / "crossing-costs.png"
sprite.save(destination, optimize=True)
print(f"Saved {destination.name}: {sprite.width} x {sprite.height}, costs 0-8 at {SCALE}x")
