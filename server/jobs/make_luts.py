"""Writes the LUTs shipped in library/luts (.cube, 33 points), from plain colour formulas: original work, free to use.
Run again only to change them: python server/jobs/make_luts.py library/luts

- teal-orange: teal shadows, warm highlights, skin kept warm (the blockbuster split).
- warm-film: lifted blacks, rolled-off highlights, golden and a little less colour.
- bleach-bypass: silver, contrasted, low colour (gritty, serious topics).
- cool-night: blue, darker mid tones, calm colour (tech at night).
- clean-contrast: neutral, a gentle S curve and a little more colour (natural, just crisper).
"""
import sys
from pathlib import Path

SIZE = 33


def clamp(v: float) -> float:
    return max(0.0, min(1.0, v))


def luma(r: float, g: float, b: float) -> float:
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def saturate(rgb: tuple, s: float) -> tuple:
    y = luma(*rgb)
    return tuple(y + (c - y) * s for c in rgb)


def s_curve(x: float, k: float) -> float:
    """Contrast around 0.5 that keeps 0 and 1 (smoothstep mixed in by k)."""
    return x + k * (x * x * (3 - 2 * x) - x)


def teal_orange(r, g, b):
    y = luma(r, g, b)
    shadow, high = max(0.0, 0.5 - y) * 2, max(0.0, y - 0.5) * 2
    r, g, b = r - 0.06 * shadow + 0.07 * high, g + 0.02 * shadow + 0.02 * high, b + 0.08 * shadow - 0.07 * high
    return saturate(tuple(s_curve(c, 0.25) for c in (r, g, b)), 1.08)


def warm_film(r, g, b):
    rgb = tuple(0.04 + 0.92 * c for c in (r, g, b))
    rgb = (rgb[0] * 1.04, rgb[1], rgb[2] * 0.92)
    rgb = tuple(c - 0.12 * max(0.0, c - 0.75) for c in rgb)
    return saturate(rgb, 0.9)


def bleach_bypass(r, g, b):
    y = luma(r, g, b)
    rgb = saturate((r, g, b), 0.45)
    return tuple(s_curve(0.7 * c + 0.3 * y, 0.6) for c in rgb)


def cool_night(r, g, b):
    rgb = (r * 0.9, g * 0.97, b * 1.08 + 0.02)
    rgb = tuple(clamp(c) ** 1.12 for c in rgb)
    return saturate(rgb, 0.85)


def clean_contrast(r, g, b):
    return saturate(tuple(s_curve(c, 0.3) for c in (r, g, b)), 1.1)


LUTS = {
    "teal-orange": teal_orange,
    "warm-film": warm_film,
    "bleach-bypass": bleach_bypass,
    "cool-night": cool_night,
    "clean-contrast": clean_contrast,
}


def write(folder: Path, name: str, fn) -> None:
    lines = [f'TITLE "{name}"', f"LUT_3D_SIZE {SIZE}", "DOMAIN_MIN 0 0 0", "DOMAIN_MAX 1 1 1"]
    n = SIZE - 1
    for bi in range(SIZE):  # red varies fastest
        for gi in range(SIZE):
            for ri in range(SIZE):
                out = fn(ri / n, gi / n, bi / n)
                lines.append(" ".join(f"{clamp(c):.5f}" for c in out))
    (folder / f"{name}.cube").write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    target = Path(sys.argv[1])
    target.mkdir(parents=True, exist_ok=True)
    for name, fn in LUTS.items():
        write(target, name, fn)
        print(f"wrote {target / name}.cube")
