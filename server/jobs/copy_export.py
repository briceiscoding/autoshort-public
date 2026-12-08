"""Copy the export just made (the newest exports/<slug>[_<network>]_vN.mp4 and its .srt) to the folder chosen at export time.
The copy in the project stays; nothing is ever overwritten: <name>.mp4, then <name>_v2.mp4, <name>_v3.mp4...

Usage: python copy_export.py <video_dir> <dest_dir> <name> <srt: 0|1>
"""
import re
import shutil
import sys
from pathlib import Path

from common import progress, result

INVALID = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def latest_export(video: Path) -> Path:
    pattern = re.compile(rf"{re.escape(video.name)}(_[a-z]+)?_v\d+")
    found = [p for p in (video / "exports").glob(f"{video.name}_*.mp4") if pattern.fullmatch(p.stem)]
    if not found:
        raise SystemExit("no export to copy")
    return max(found, key=lambda p: p.stat().st_mtime)


def network_suffix(video: Path, source: Path) -> str:
    """_<network> when the export is for a network (a name chosen in the app gets it too: one copy per network)."""
    m = re.fullmatch(rf"{re.escape(video.name)}(_[a-z]+)_v\d+", source.stem)
    return m.group(1) if m else ""


def clean_name(name: str, fallback: str) -> str:
    name = INVALID.sub("", name).strip().rstrip(".")
    name = re.sub(r"\.mp4$", "", name, flags=re.IGNORECASE)
    return name or fallback


def free_stem(dest: Path, stem: str) -> str:
    """The first of <stem>, <stem>_v2, <stem>_v3... with neither its .mp4 nor its .srt in dest."""
    n = 1
    while True:
        candidate = stem if n == 1 else f"{stem}_v{n}"
        if not (dest / f"{candidate}.mp4").exists() and not (dest / f"{candidate}.srt").exists():
            return candidate
        n += 1


def main() -> None:
    video, dest = Path(sys.argv[1]), Path(sys.argv[2])
    with_srt = sys.argv[4] == "1"
    if not dest.is_dir():
        raise SystemExit(f"export folder not found: {dest}")
    source = latest_export(video)
    name = clean_name(sys.argv[3], "")
    stem = free_stem(dest, f"{name}{network_suffix(video, source)}" if name else source.stem)
    target = dest / f"{stem}.mp4"
    progress(0.1, f"copy to {target}")
    shutil.copyfile(source, target)
    srt = source.with_suffix(".srt")
    if with_srt and srt.exists():
        shutil.copyfile(srt, dest / f"{stem}.srt")
    print(f"copied {source.name} -> {target}")
    result("copiedTo", str(target))
    progress(1, "copied")


if __name__ == "__main__":
    main()
