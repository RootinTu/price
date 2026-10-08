from pathlib import Path
from math import cos, pi, sin

from PIL import Image, ImageDraw, ImageFilter


SIZE = 1024
OUT = Path(__file__).resolve().parents[1] / "build" / "icon.ico"
MSIX_ASSETS = Path(__file__).resolve().parents[1] / "build" / "msix-assets"


def star_points(cx: float, cy: float, outer: float, inner: float, points: int = 4):
    result = []
    for index in range(points * 2):
        radius = outer if index % 2 == 0 else inner
        angle = -pi / 2 + index * pi / points
        result.append((cx + cos(angle) * radius, cy + sin(angle) * radius))
    return result


def main():
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    mask = Image.new("L", (SIZE, SIZE), 0)
    ImageDraw.Draw(mask).rounded_rectangle((42, 42, 982, 982), radius=220, fill=255)

    gradient = Image.new("RGBA", (SIZE, SIZE))
    pixels = gradient.load()
    for y in range(SIZE):
        for x in range(SIZE):
            t = (x + y) / (SIZE * 2)
            glow = max(0, 1 - (((x - 700) ** 2 + (y - 260) ** 2) ** 0.5) / 760)
            pixels[x, y] = (
                int(42 + 70 * t + 28 * glow),
                int(10 + 12 * t),
                int(62 + 45 * t + 24 * glow),
                255,
            )
    image.alpha_composite(Image.composite(gradient, Image.new("RGBA", image.size), mask))

    glow_layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    glow_draw = ImageDraw.Draw(glow_layer)
    glow_draw.ellipse((214, 214, 810, 810), outline=(255, 215, 132, 170), width=26)
    glow_draw.ellipse((286, 286, 738, 738), outline=(255, 226, 158, 105), width=12)
    glow_layer = glow_layer.filter(ImageFilter.GaussianBlur(8))
    image.alpha_composite(glow_layer)

    draw = ImageDraw.Draw(image)
    draw.ellipse((214, 214, 810, 810), outline=(245, 202, 119, 235), width=18)
    draw.ellipse((286, 286, 738, 738), outline=(245, 202, 119, 125), width=8)
    draw.polygon(star_points(512, 512, 205, 42), fill=(255, 226, 159, 255))
    draw.polygon(star_points(758, 308, 58, 13), fill=(255, 239, 197, 245))
    draw.polygon(star_points(286, 718, 38, 9), fill=(255, 239, 197, 215))

    OUT.parent.mkdir(parents=True, exist_ok=True)
    image.save(OUT, format="ICO", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    MSIX_ASSETS.mkdir(parents=True, exist_ok=True)
    for name, size in {
        "StoreLogo.png": (50, 50),
        "Square150x150Logo.png": (150, 150),
        "Square44x44Logo.png": (44, 44),
        "Wide310x150Logo.png": (310, 150),
    }.items():
        if size[0] == size[1]:
            asset = image.resize(size, Image.Resampling.LANCZOS)
        else:
            asset = Image.new("RGBA", size, (31, 10, 48, 255))
            emblem = image.resize((144, 144), Image.Resampling.LANCZOS)
            asset.alpha_composite(emblem, (83, 3))
        asset.save(MSIX_ASSETS / name)
    print(OUT)


if __name__ == "__main__":
    main()
