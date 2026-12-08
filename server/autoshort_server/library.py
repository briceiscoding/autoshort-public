"""Brand library edits made from the app: fonts (uploaded files or Google Fonts) and the default theme.

Fonts land in library/fonts/ (never overwritten: a name that exists gets a numbered suffix). The theme patch is
deep-merged into theme/theme.json (shorts) or theme/theme.landscape.json (YouTube 16:9) and validated against schema/theme.schema.json before it is written.
"""
import json
import os
import re
import subprocess
import urllib.parse
import urllib.request
from pathlib import Path

import jsonschema

from .config import SCHEMA_DIR, THEME_FILE, load_config

FONT_EXTENSIONS = (".ttf", ".otf", ".woff", ".woff2")
MAX_FONT_BYTES = 30 * 1024 * 1024
GOOGLE_CSS = "https://fonts.googleapis.com/css?family={family}:100,100i,200,200i,300,300i,400,400i,500,500i,600,600i,700,700i,800,800i,900,900i"
WEIGHT_NAMES = {100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold",
                700: "Bold", 800: "ExtraBold", 900: "Black"}


class LibraryError(Exception):
    pass


def fonts_dir() -> Path:
    folder = load_config().library_root / "fonts"
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def list_fonts() -> list[str]:
    """Font files of the library, as paths relative to the library ("fonts/x.ttf")."""
    return sorted(f"fonts/{f.name}" for f in fonts_dir().iterdir()
                  if f.is_file() and f.suffix.lower() in FONT_EXTENSIONS and not f.name.startswith("._"))


def _safe_name(name: str) -> str:
    stem, ext = os.path.splitext(Path(name).name)
    if ext.lower() not in FONT_EXTENSIONS:
        raise LibraryError(f"not a font file ({', '.join(FONT_EXTENSIONS)}): {name}")
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", stem).strip("-") or "font"
    return stem + ext.lower()


def _free_path(name: str) -> Path:
    folder = fonts_dir()
    path = folder / name
    stem, ext = path.stem, path.suffix
    i = 2
    while path.exists():
        path = folder / f"{stem}-{i}{ext}"
        i += 1
    return path


def save_font(name: str, data: bytes) -> str:
    if not data or len(data) > MAX_FONT_BYTES:
        raise LibraryError("empty or too large font file")
    if data[:4] not in (b"\x00\x01\x00\x00", b"OTTO", b"true", b"wOFF", b"wOF2"):
        raise LibraryError("this file is not a TrueType / OpenType / WOFF font")
    path = _free_path(_safe_name(name))
    path.write_bytes(data)
    return f"fonts/{path.name}"


def _fetch(url: str) -> bytes:
    # A plain client gets TrueType files from the Google Fonts CSS API (browsers get woff2).
    request = urllib.request.Request(url, headers={"User-Agent": "AutoShort"})
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.read()


def import_google_font(family: str) -> list[str]:
    """Download every weight and style of a Google Fonts family into library/fonts. Returns the new files."""
    family = " ".join(family.split())
    if not re.fullmatch(r"[A-Za-z0-9 ]{2,60}", family):
        raise LibraryError("give the family name as shown on fonts.google.com, e.g. Bebas Neue")
    try:
        css = _fetch(GOOGLE_CSS.format(family=urllib.parse.quote(family))).decode("utf-8")
    except Exception as err:
        raise LibraryError(f'"{family}" not found on Google Fonts ({err})') from err
    faces = re.findall(r"font-style:\s*(\w+);\s*font-weight:\s*(\d+);\s*src:\s*url\(([^)]+)\)", css)
    if not faces:
        raise LibraryError(f'"{family}" not found on Google Fonts')
    existing = set(list_fonts())
    added = []
    for style, weight, url in faces:
        name = family.replace(" ", "") + "-" + WEIGHT_NAMES.get(int(weight), weight) + ("Italic" if style == "italic" else "")
        name += Path(urllib.parse.urlparse(url).path).suffix or ".ttf"
        if f"fonts/{name}" in existing:
            continue
        (fonts_dir() / name).write_bytes(_fetch(url))
        added.append(f"fonts/{name}")
    return added


def _merge(base, patch):
    if isinstance(base, dict) and isinstance(patch, dict):
        out = dict(base)
        for key, value in patch.items():
            out[key] = _merge(base.get(key), value) if isinstance(value, dict) and isinstance(base.get(key), dict) else value
        return out
    return patch


def _write_json(path: Path, data: dict) -> None:
    tmp = path.with_suffix(".json.tmp")
    # LF on every OS: theme files are versioned (no whole-file diff after a save on Windows).
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def patch_theme(patch: dict, value: str = "short") -> dict:
    """Deep-merge a partial theme into the default of every video of a format, validated before writing: theme.json
    for the shorts; for YouTube 16:9, theme.landscape.json (only what that format changes over theme.json)."""
    if value == "rough":
        raise LibraryError("a rough cut has no styles: only its silences are cut")
    base = json.loads(THEME_FILE.read_text(encoding="utf-8"))
    if value == "short":
        theme = _merge(base, patch)
    else:
        layer_file = THEME_FILE.with_name(f"theme.{value}.json")
        layer = _merge(json.loads(layer_file.read_text(encoding="utf-8")) if layer_file.exists() else {}, patch)
        theme = _merge(base, layer)
    schema = json.loads((SCHEMA_DIR / "theme.schema.json").read_text(encoding="utf-8"))
    errors = [f"{'/'.join(str(p) for p in e.absolute_path)}: {e.message}"
              for e in jsonschema.Draft202012Validator(schema).iter_errors(theme)]
    if errors:
        raise LibraryError("invalid theme: " + "; ".join(errors[:10]))
    if value == "short":
        _write_json(THEME_FILE, theme)
    else:
        _write_json(layer_file, layer)
    return theme


# ---------------- brand kit: sound effects and the subscribe overlay, imported from the app ----------------

SFX_EXTENSIONS = (".wav", ".mp3", ".ogg", ".m4a", ".flac")
OVERLAY_EXTENSIONS = (".mp4", ".mov", ".webm", ".mkv")
MAX_MEDIA_BYTES = 200 * 1024 * 1024
# Moments that play a sound (theme.json -> sfx), in the order shown in the app.
SFX_RULES = ("cutIn", "logo", "zoom", "conceptTyping", "diagramOpen", "diagramElement", "gauge", "gaugeLanding")
# Their names in the app (Brand kit), for the messages.
SFX_LABELS = {"cutIn": "A picture appears", "logo": "A logo appears", "zoom": "Zoom in", "conceptTyping": "Concept word typed",
              "diagramOpen": "Diagram opens", "diagramElement": "Diagram element drawn", "gauge": "Gauge appears",
              "gaugeLanding": "Gauge lands"}


def _library_dir(sub: str) -> Path:
    folder = load_config().library_root / sub
    folder.mkdir(parents=True, exist_ok=True)
    return folder


def _save_media(sub: str, name: str, data: bytes, extensions: tuple[str, ...]) -> Path:
    stem, ext = os.path.splitext(Path(name).name)
    if ext.lower() not in extensions:
        raise LibraryError(f"expected a {' / '.join(extensions)} file: {name}")
    if not data or len(data) > MAX_MEDIA_BYTES:
        raise LibraryError("empty or too large file")
    stem = re.sub(r"[^A-Za-z0-9_-]+", "-", stem).strip("-") or "file"
    folder = _library_dir(sub)
    path, i = folder / f"{stem}{ext.lower()}", 2
    while path.exists():
        path, i = folder / f"{stem}-{i}{ext.lower()}", i + 1
    path.write_bytes(data)
    return path


def list_luts() -> list[str]:
    """.cube LUTs of the library, as paths relative to the library ("luts/x.cube"), for the cleaned video."""
    return sorted(f"luts/{f.name}" for f in _library_dir("luts").iterdir()
                  if f.is_file() and f.suffix.lower() == ".cube" and not f.name.startswith("._"))


def save_lut(name: str, data: bytes) -> str:
    """Add a 3D LUT (.cube) to library/luts; 1D LUTs and other text are refused."""
    text = data[:200_000].decode("utf-8", errors="replace")
    if "LUT_3D_SIZE" not in text:
        raise LibraryError("not a 3D .cube LUT (no LUT_3D_SIZE line)")
    return f"luts/{_save_media('luts', name, data, ('.cube',)).name}"


def brand_kit() -> dict:
    """What the app needs from the library and whether it is there: subscribe overlay, sound effect per moment."""
    root = load_config().library_root
    theme = json.loads(THEME_FILE.read_text(encoding="utf-8"))
    sfx = theme.get("sfx", {})
    files = sorted(f.name for f in _library_dir("sfx").iterdir() if f.suffix.lower() in SFX_EXTENSIONS)
    return {
        "subscribe": {"file": theme["subscribe"]["file"], "exists": (root / theme["subscribe"]["file"]).is_file()},
        # The reminder of each network of a short (YouTube is the one above).
        "reminders": [{"network": n, "file": f, "exists": bool(f) and (root / f).is_file()}
                      for n in NETWORKS for f in [theme["subscribe"]["file"] if n == "youtube"
                                                  else ((theme["subscribe"].get("networks") or {}).get(n) or {}).get("file")]],
        "sfx": [{"rule": r, "file": sfx.get(r), "exists": bool(sfx.get(r)) and (root / "sfx" / sfx[r]).is_file()}
                for r in SFX_RULES if r in sfx],
        "sfxFiles": files,
        # Where each sound is used: such a sound cannot be deleted.
        "sfxUses": {f: sfx_usage(f) for f in files},
    }


def save_sfx(name: str, data: bytes, rule: str | None = None) -> str:
    """Add a sound to library/sfx; with a rule, it becomes the sound of that moment for every video."""
    if rule and rule not in SFX_RULES:
        raise LibraryError(f"unknown moment {rule}")
    path = _save_media("sfx", name, data, SFX_EXTENSIONS)
    if rule:
        patch_theme({"sfx": {rule: path.name}})
    return path.name


def sfx_usage(name: str) -> list[str]:
    """Where a sound of library/sfx is used: moments of the shorts / 16:9 themes, videos that place it or set it for a
    moment (plan sfx, sfxRules, themeOverrides.sfx)."""
    out = []
    for label, path in (("shorts", THEME_FILE), ("YouTube 16:9", THEME_FILE.with_name("theme.landscape.json"))):
        rules = (json.loads(path.read_text(encoding="utf-8")) if path.is_file() else {}).get("sfx") or {}
        out += [f"{SFX_LABELS.get(rule, rule)} ({label})" for rule, file in rules.items() if file == name]
    projects = load_config().projects_root
    for plan_file in sorted(projects.glob("*/data/plan.json")) if projects.is_dir() else []:
        try:
            plan = json.loads(plan_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        rules = {**(((plan.get("themeOverrides") or {}).get("sfx")) or {}), **(plan.get("sfxRules") or {})}
        if any(s.get("file") == name for s in plan.get("sfx") or []) or name in rules.values():
            out.append(f"video {plan_file.parent.parent.name}")
    return out


def delete_sfx(name: str) -> None:
    """Send a sound of library/sfx to the recycle bin; refused while a moment or a video uses it."""
    from .store import StoreError, send_to_trash
    path = _library_dir("sfx") / Path(name).name
    if Path(name).name != name or path.suffix.lower() not in SFX_EXTENSIONS or not path.is_file():
        raise LibraryError(f"unknown sound {name}")
    used = sfx_usage(name)
    if used:
        raise LibraryError(f"{name} is still used: {', '.join(used)}. Replace it there (Brand kit) or remove it from the "
                           f"video first")
    try:
        send_to_trash(path, "stop listening to it, then try again")
    except StoreError as err:
        raise LibraryError(str(err)) from err


NETWORKS = ("youtube", "instagram", "tiktok")


def key_color_of(path: Path) -> str | None:
    """Colour of the animation's top-left corner (its green background), as ffmpeg's 0xRRGGBB."""
    try:
        done = subprocess.run(["ffmpeg", "-v", "error", "-ss", "0.2", "-i", str(path), "-vf", "crop=8:8:4:4,scale=1:1",
                               "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True, timeout=60)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return "0x" + done.stdout[:3].hex().upper() if done.returncode == 0 and len(done.stdout) >= 3 else None


def save_subscribe_overlay(name: str, data: bytes, network: str = "youtube") -> str:
    """The reminder animation of a network (YouTube subscribe, Instagram or TikTok follow), on a green background
    keyed out, for every video of that network. Its key colour is read from the animation itself."""
    if network not in NETWORKS:
        raise LibraryError(f"unknown network: {network}")
    path = _save_media("brand", name, data, OVERLAY_EXTENSIONS)
    file = f"brand/{path.name}"
    entry = {"file": file, **({"keyColor": color} if (color := key_color_of(path)) else {})}
    if network == "youtube":
        patch_theme({"subscribe": entry})
    else:
        patch_theme({"subscribe": {"networks": {network: {"keyColor": "0x00AF3F", **entry}}}})
    # Keyed copies are named after their source (preview_prep.py): the new animation is keyed again when needed.
    return file
