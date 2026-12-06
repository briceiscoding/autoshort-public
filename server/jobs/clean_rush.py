"""Cleaned video of the colour grade (grade.clean): the rush with noise reduction (hqdn3d), a .cube LUT of the library
(lut3d, mixed by its strength) and sharpness (cas), encoded almost lossless with NVENC (libx264 when there is no NVIDIA
GPU). The preview and the export then play it instead of the rush: same frames, same timing, same audio. The rush is
only read.

The result is data/cache/clean/clean_<hash>.mp4, indexed in data/cache/clean/index.json with its settings key (the
same string as cleanKey in app/src/model/theme.ts). A key already computed is not computed again; the last
KEEP results are kept, so going back to recent settings is free.

Usage: python clean_rush.py <project_dir> <theme.json> <library_root>
"""
import hashlib
import re
import subprocess
import sys
from pathlib import Path

from common import app_dir, guard_write, progress, read_json, result, write_json

KEEP = 3
# Exact YUV <-> RGB conversion: without it the round trip darkens the picture by about one level.
SWS = "accurate_rnd+full_chroma_int"
LUT_NAME = re.compile(r"^luts/[A-Za-z0-9 _.()-]+\.cube$")


def deep_merge(base, override):
    if not isinstance(base, dict) or not isinstance(override, dict):
        return base if override is None else override
    out = dict(base)
    for key, value in override.items():
        out[key] = deep_merge(out.get(key), value) if isinstance(value, dict) and isinstance(out.get(key), dict) else value
    return out


def grade_of(plan: dict, theme: dict) -> dict:
    """The video's grade: the theme's, with the plan's own (themeOverrides.grade) merged in, like resolveTheme."""
    return deep_merge(theme.get("grade") or {}, (plan.get("themeOverrides") or {}).get("grade") or {})


def clean_key(clean: dict | None) -> str | None:
    """Same string as cleanKey in app/src/model/theme.ts; None when there is nothing to compute."""
    if not clean or not clean.get("on"):
        return None
    denoise, sharpen = float(clean.get("denoise") or 0), float(clean.get("sharpen") or 0)
    strength = float(clean.get("lutStrength") or 0)
    lut = clean.get("lut") if clean.get("lut") and strength > 0.001 else ""
    if denoise <= 0.001 and sharpen <= 0.001 and not lut:
        return None
    return f"denoise={denoise:.2f};sharpen={sharpen:.2f};lut={lut};lutStrength={strength if lut else 0:.2f}"


def filter_graph(clean: dict, lut_file: str | None) -> str:
    """ffmpeg filter graph from [0:v] to [v]. The LUT works in RGB (BT.709 both ways, like the rush); lut_file is a
    bare file name, ffmpeg running in the LUT folder (no drive colon to escape)."""
    steps = []
    d = float(clean.get("denoise") or 0)
    if d > 0.001:
        # 1 = 1.5 x the hqdn3d defaults (4:3:6:4.5): visible on phone footage in low light, no smearing.
        k = 1.5 * d
        steps.append(f"hqdn3d={4 * k:.2f}:{3 * k:.2f}:{6 * k:.2f}:{4.5 * k:.2f}")
    s = float(clean.get("sharpen") or 0)
    sharpen = f",cas=strength={0.7 * s:.3f}" if s > 0.001 else ""
    if not lut_file:
        return "[0:v]" + ",".join(steps or ["null"]) + sharpen + ",format=yuv420p[v]"
    graph = "[0:v]" + "".join(f"{f}," for f in steps) + f"scale=in_color_matrix=bt709:in_range=tv:flags={SWS},format=gbrp"
    strength = float(clean.get("lutStrength") or 0)
    lut = f"lut3d=file={lut_file}:interp=tetrahedral"
    if strength >= 0.999:
        graph += f",{lut}[rgb]"
    else:
        graph += f",split[base][src];[src]{lut}[looked];[looked][base]blend=all_mode=normal:all_opacity={strength:.3f}[rgb]"
    return graph + f";[rgb]scale=out_color_matrix=bt709:out_range=tv:flags={SWS},format=yuv420p" + sharpen + "[v]"


def encoders() -> list[list[str]]:
    """NVENC first (constant quality, near lossless for an intermediate file), libx264 when it is missing or fails.
    A keyframe every second keeps seeking in the preview fast."""
    common = ["-g", "30", "-pix_fmt", "yuv420p", "-color_primaries", "bt709", "-color_trc", "bt709", "-colorspace", "bt709",
              "-color_range", "tv"]
    return [
        ["-c:v", "h264_nvenc", "-preset", "p6", "-tune", "hq", "-rc", "vbr", "-cq", "15", "-b:v", "0", "-profile:v", "high", *common],
        ["-c:v", "libx264", "-preset", "fast", "-crf", "14", *common],
    ]


def encode(rush: Path, graph: str, out: Path, duration: float, cwd: Path) -> str:
    last = ""
    for codec in encoders():
        cmd = ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", str(rush), "-filter_complex", graph,
               "-map", "[v]", "-map", "0:a?", "-c:a", "copy", *codec, "-movflags", "+faststart",
               "-progress", "pipe:1", "-nostats", str(out)]
        proc = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors="replace")
        for line in proc.stdout:
            if line.startswith("out_time_us=") and line.strip()[12:].isdigit() and duration > 0:
                progress(min(0.99, int(line.strip()[12:]) / 1e6 / duration), f"cleaning the video ({codec[1]})")
        err = proc.stderr.read()
        if proc.wait() == 0:
            return codec[1]
        last = err[-1500:]
        print(f"{codec[1]} failed, trying the next encoder: {last.strip()[-300:]}", flush=True)
        out.unlink(missing_ok=True)
    raise SystemExit(f"cleaning failed: {last}")


def main() -> None:
    video, theme_path, library = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
    app = app_dir(video)
    plan = read_json(app / "plan.json") or {}
    probe = read_json(app / "cache" / "probe.json")
    if not probe:
        raise SystemExit("import the rush first")
    clean = grade_of(plan, read_json(theme_path) or {}).get("clean")
    key = clean_key(clean)
    if not key:
        print("no cleaning asked (noise reduction, sharpness and LUT are off)")
        return
    folder = app / "cache" / "clean"
    folder.mkdir(parents=True, exist_ok=True)
    index = [e for e in (read_json(folder / "index.json") or []) if (folder / Path(e["file"]).name).exists()]
    if any(e["key"] == key for e in index):
        print("this cleaned video is already computed")
        write_json(folder / "index.json", index)
        return
    lut_file = None
    lut_dir = library / "luts"
    if "lut=;" not in key:
        lut = clean["lut"]
        if not LUT_NAME.match(lut) or not (library / lut).is_file():
            raise SystemExit(f"LUT not found in the library: {lut}")
        lut_file = Path(lut).name
    out = folder / f"clean_{hashlib.sha1(key.encode()).hexdigest()[:10]}.mp4"
    partial = out.with_name(out.stem + ".part.mp4")
    guard_write(video, partial)
    print(f"cleaning: {key}", flush=True)
    codec = encode(video / probe["rush"], filter_graph(clean, lut_file), partial, float(probe.get("duration") or 0),
                   lut_dir if lut_dir.is_dir() else app)
    partial.replace(out)
    index = [e for e in index if e["key"] != key] + [{"file": f"data/cache/clean/{out.name}", "key": key, "codec": codec}]
    for old in index[:-KEEP]:
        (folder / Path(old["file"]).name).unlink(missing_ok=True)
    write_json(folder / "index.json", index[-KEEP:])
    progress(1, "cleaned video ready")
    result("clean", out.name)


if __name__ == "__main__":
    main()
