"""Media needed by the preview, generated once on copies in data/cache (never in assets/ or library/).

- Subscribe / follow reminder of the video's network: library brand mp4 keyed to VP9 with alpha (the browser plays it
  in the Player), recorded in data/cache/subscribe.json.
- Logos with process=luma_key: brightness becomes alpha.
Usage: python preview_prep.py <video_dir> <library_dir> <theme_json>
"""
import hashlib
import json
import sys
from pathlib import Path

from PIL import Image

from common import app_dir, guard_write, progress, read_json, run_ffmpeg, write_json


def key_overlay(source: Path, color: str, output: Path) -> None:
    run_ffmpeg(["-i", str(source), "-vf", f"colorkey={color}:0.22:0.08,format=yuva420p", "-c:v", "libvpx-vp9",
                "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-crf", "20", "-b:v", "0", "-an", str(output)])


def luma_key(source: Path, output: Path) -> None:
    image = Image.open(source).convert("RGBA")
    alpha = image.convert("L")
    image = Image.merge("RGBA", (*Image.new("RGB", image.size, (255, 255, 255)).split(), alpha))
    box = image.getchannel("A").point(lambda a: 255 if a > 16 else 0).getbbox()
    image.crop(box).save(output)


def network_of(plan: dict) -> str:
    """Same rule as networkOf in app/src/model/plan.ts: a 16:9 video is always YouTube."""
    output = plan.get("output") or {}
    return "youtube" if output.get("format") == "landscape" else output.get("network") or "youtube"


def reminder_overlay(theme: dict, network: str) -> dict | None:
    """{file, keyColor} of the network's reminder animation, None when the theme has none for it."""
    sub = theme["subscribe"]
    if network == "youtube":
        return {"file": sub["file"], "keyColor": sub["keyColor"]}
    return (sub.get("networks") or {}).get(network)


def prepare_reminder(video: Path, app: Path, library: Path, theme: dict, plan: dict) -> None:
    """Keys the network's animation into data/cache/subscribe_<hash>.webm, named after what it is made from (network,
    file, its size and date, key colour), and records it in subscribe.json: another network or a replaced animation is
    keyed again, never shown from an old copy."""
    cache = app / "cache"
    network = network_of(plan)
    overlay = reminder_overlay(theme, network)
    source = library / overlay["file"] if overlay else None
    if not source or not source.exists():
        print(f"no {network} reminder animation in the library (Brand kit): the reminder is not shown")
        (cache / "subscribe.json").unlink(missing_ok=True)
        return
    stat = source.stat()
    key = f"{network}|{overlay['file']}|{stat.st_size}|{int(stat.st_mtime)}|{overlay['keyColor']}"
    target = cache / f"subscribe_{hashlib.sha1(key.encode()).hexdigest()[:10]}.webm"
    if not target.exists():
        progress(0.1, f"keying the {network} reminder")
        guard_write(video, target)
        key_overlay(source, overlay["keyColor"], target)
        print("reminder overlay ->", target)
    write_json(cache / "subscribe.json", {"file": target.relative_to(video).as_posix(), "network": network})
    for old in [*cache.glob("subscribe_*.webm"), cache / "subscribe.webm"]:
        if old != target:
            try:
                old.unlink(missing_ok=True)
            except OSError:
                pass  # open in the preview: unused, removed next time


def main() -> None:
    video, library, theme_file = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    theme = json.loads(theme_file.read_text(encoding="utf-8"))
    app = app_dir(video)
    plan = read_json(app / "plan.json") or {}
    if plan.get("subscribe"):
        prepare_reminder(video, app, library, theme, plan)
    assets = {a["id"]: a for a in plan.get("assets", [])}
    for logo in plan.get("logos", []):
        if logo.get("process") == "luma_key":
            out = app / "cache" / f"{logo['asset']}.luma_key.png"
            if not out.exists():
                guard_write(video, out)
                luma_key(video / assets[logo["asset"]]["file"], out)
                print("luma key ->", out)
    progress(1, "preview media ready")


if __name__ == "__main__":
    main()
