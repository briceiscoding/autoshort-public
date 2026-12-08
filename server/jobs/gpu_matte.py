"""Speaker cutout: Robust Video Matting (CUDA, Apple MPS on macOS), only on the rush ranges that need it. AI venv (ai/.venv).

- What is behind the head (bg cut-ins, texts and logos marked behind, concepts by default with concepts.behindHead), plus a 0.5 s margin:
  data/cache/matte/<start_ms>_<end_ms>.webm, the rush pixels with the speaker's alpha (the speaker drawn over them).
- The background treatment of the colour grade (grade.background), over every kept span:
  data/cache/matte/<start_ms>_<end_ms>_bg.webm, the rush pixels with the inverse alpha (the background, treated and
  drawn over the rush: the speaker stays the rush itself, at full quality). Indexed with "kind": "background".

VP9 with alpha, played by the browser in the preview and by Remotion at export, indexed in data/cache/matte/index.json
as rush times. With a cleaned video ready (clean_rush.py), the pixels come from it (entries tagged "clean": its key), so
what is drawn from a matte matches the cleaned video. Ranges already covered by an existing matte of the same kind and
source are not computed again. The rush is only read.

Usage: python gpu_matte.py <project_dir> [<theme.json>]
"""
import hashlib
import json
import subprocess
import sys
import urllib.request
from pathlib import Path

import numpy as np
import torch

from accel import require_accelerator, torch_device
from clean_rush import clean_key, grade_of
from common import app_dir, progress, read_json, result, write_json

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "ai" / "rvm"))
from model import MattingNetwork  # noqa: E402

WEIGHTS_URL = "https://github.com/PeterL1n/RobustVideoMatting/releases/download/v1.0.0/rvm_mobilenetv3.pth"
WEIGHTS = REPO / "ai" / "models" / "rvm_mobilenetv3.pth"
MARGIN_S = 0.5
MAX_HEIGHT = 1920  # never more than the output canvas needs (short: 1920 px high)
BATCH = 8
# A keyframe every 30 frames: after a cut the browser decodes at most that many frames to show the cutout. With the
# encoder default (128) the preview stalled about a second at every cut. Older cutouts (no "gop") are made again.
GOP = 30


def concepts_behind_head(plan: dict, theme: dict) -> bool:
    """theme.concepts.behindHead, the video's own (themeOverrides) first: concepts not marked go behind the head."""
    own = ((plan.get("themeOverrides") or {}).get("concepts") or {}).get("behindHead")
    return bool(own if own is not None else (theme.get("concepts") or {}).get("behindHead"))


def behind_events(plan: dict, theme: dict | None = None) -> list[dict]:
    """What the speaker passes in front of: bg cut-ins, logos marked behind, concepts marked behind (or, unmarked,
    when the theme puts concepts behind the head). Same rule as effectiveBehind in app/src/edl/buildEdl.ts."""
    default = concepts_behind_head(plan, theme or {})
    return ([c for c in plan.get("cutIns", []) if c.get("mode") == "bg"]
            + [e for e in plan.get("logos", []) if e.get("behind")]
            + [e for e in plan.get("concepts", []) if (e.get("behind") if e.get("behind") is not None else default)])


def background_active(grade: dict) -> bool:
    """Same rule as backgroundActive in app/src/composition/grade.tsx."""
    b = grade.get("background") or {}
    return bool(b.get("on")) and any(abs(b.get(k) or 0) > 0.001 for k in ("darken", "desaturate", "temperature", "blur"))


def background_ranges(plan: dict, duration: float) -> list[tuple[float, float]]:
    """Every kept span of the rush, with margins, merged: the background treatment covers the whole video."""
    return merge([(e["start"], e["end"]) for e in plan.get("spans", []) if e.get("keep")], duration)


def needed_ranges(plan: dict, duration: float, theme: dict | None = None) -> list[tuple[float, float]]:
    """Rush ranges of everything behind the head (the plan is in rush time), with margins, merged. With concepts behind
    the head by default, every kept span: a concept added or moved later is behind the head at once."""
    spans = [(e["start"], e["end"]) for e in behind_events(plan, theme)]
    if concepts_behind_head(plan, theme or {}):
        spans += [(e["start"], e["end"]) for e in plan.get("spans", []) if e.get("keep")]
    return merge(spans, duration)


def merge(spans: list[tuple[float, float]], duration: float) -> list[tuple[float, float]]:
    ranges = sorted((max(0.0, a - MARGIN_S), min(duration, b + MARGIN_S)) for a, b in spans)
    merged: list[list[float]] = []
    for a, b in ranges:
        if merged and a <= merged[-1][1]:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b])
    return [(round(a, 3), round(b, 3)) for a, b in merged]


def covered(index: list[dict], a: float, b: float, kind: str | None = None, clean: str | None = None) -> bool:
    return any(m.get("kind") == kind and m.get("clean") == clean and m.get("gop") == GOP and m["start"] <= a + 1e-3 and m["end"] >= b - 1e-3
               for m in index)


def clean_source(video: Path, plan: dict, theme: dict) -> tuple[str | None, Path | None]:
    """(key, file) of the cleaned video of the current settings when it is computed, else (None, None)."""
    key = clean_key(grade_of(plan, theme).get("clean"))
    folder = app_dir(video) / "cache" / "clean"
    entry = next((e for e in read_json(folder / "index.json") or [] if e.get("key") == key), None) if key else None
    file = video / entry["file"] if entry else None
    return (key, file) if file and file.exists() else (None, None)


def load_model() -> MattingNetwork:
    if not WEIGHTS.exists():
        WEIGHTS.parent.mkdir(parents=True, exist_ok=True)
        print(f"downloading the matting weights (once): {WEIGHTS_URL}", flush=True)
        partial = WEIGHTS.with_suffix(".part")
        urllib.request.urlretrieve(WEIGHTS_URL, partial)
        partial.replace(WEIGHTS)
    model = MattingNetwork("mobilenetv3").eval()
    model.load_state_dict(torch.load(WEIGHTS, map_location="cpu"))
    return model.to(torch_device())


def max_height(plan: dict, probe: dict) -> float:
    """Source height the canvas actually shows: 1920 for a short (legacy), for a 16:9 video the 1080 px canvas over
    the crop window, scaled back to the full source height."""
    if (plan.get("output") or {}).get("format") != "landscape":
        return MAX_HEIGHT
    crop_h = (plan.get("source") or {}).get("crop", {}).get("height") or probe["height"]
    return 1080 * probe["height"] / crop_h


def matte_range(model: MattingNetwork, rush: Path, probe: dict, a: float, b: float, outs: list[tuple[Path, bool]],
                report=lambda f: None, limit: float = MAX_HEIGHT) -> None:
    """One pass of the model, one file per (out, invert): invert = the alpha of the background (1 - speaker) instead
    of the speaker's (the speaker cutout and the background over the same range are made together)."""
    fps = probe["fps"]
    scale = min(1.0, limit / probe["height"])
    w = int(round(probe["width"] * scale / 2)) * 2
    h = int(round(probe["height"] * scale / 2)) * 2
    frames = max(1, int(round((b - a) * fps)))
    decoder = subprocess.Popen(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-ss", f"{a:.3f}", "-i", str(rush), "-frames:v", str(frames),
         "-vf", f"scale={w}:{h}", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"],
        stdout=subprocess.PIPE)
    def encoder(partial: Path) -> subprocess.Popen:
        return subprocess.Popen(
            ["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{w}x{h}",
             "-r", f"{fps}", "-i", "-", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-auto-alt-ref", "0", "-g", str(GOP),
             "-crf", "24", "-b:v", "0", "-deadline", "realtime", "-cpu-used", "8", "-row-mt", "1", "-an", str(partial)],
            stdin=subprocess.PIPE)
    partials = [out.with_name(out.stem + ".part.webm") for out, _ in outs]
    encoders = [encoder(partial) for partial in partials]
    ratio = min(512 / max(h, w), 1)
    device = next(model.parameters()).device
    rec = [None] * 4
    size = w * h * 3
    done = 0
    with torch.no_grad():
        while True:
            batch = []
            while len(batch) < BATCH:
                raw = decoder.stdout.read(size)
                if len(raw) < size:
                    break
                batch.append(np.frombuffer(raw, np.uint8).reshape(h, w, 3))
            if not batch:
                break
            rgb = np.stack(batch)
            src = torch.from_numpy(rgb).to(device).permute(0, 3, 1, 2).float().div(255).unsqueeze(0)  # [1, T, 3, H, W]
            _, pha, *rec = model(src, *rec, ratio)
            matte = pha[0, :, 0]
            for (_, invert), enc in zip(outs, encoders):
                alpha = (1 - matte if invert else matte).mul(255).round().byte().cpu().numpy()  # [T, H, W]
                enc.stdin.write(np.concatenate([rgb, alpha[..., None]], axis=-1).tobytes())
            done += len(batch)
            report(done / frames)
    decoder.wait()
    for enc in encoders:
        enc.stdin.close()
    if any([enc.wait() != 0 for enc in encoders]) or done == 0:
        for partial in partials:
            partial.unlink(missing_ok=True)
        raise SystemExit(f"matting failed on {a:.2f}-{b:.2f} s")
    for partial, (out, _) in zip(partials, outs):
        partial.replace(out)


def main() -> None:
    video = Path(sys.argv[1])
    app = app_dir(video)
    plan = read_json(app / "plan.json") or {}
    probe = read_json(app / "cache" / "probe.json")
    if not probe:
        raise SystemExit("import the rush first")
    folder = app / "cache" / "matte"
    folder.mkdir(parents=True, exist_ok=True)
    index = [m for m in (read_json(folder / "index.json") or []) if (folder / Path(m["file"]).name).exists()]
    # Cutouts of a cleaned video that no longer exists (clean_rush.py keeps its last results only) are deleted.
    kept = {e.get("key") for e in read_json(app / "cache" / "clean" / "index.json") or []}
    for m in [m for m in index if m.get("clean") and m["clean"] not in kept]:
        (folder / Path(m["file"]).name).unlink(missing_ok=True)
    index = [m for m in index if not m.get("clean") or m["clean"] in kept]
    # Files no entry uses any more (replaced while the preview held them open, interrupted runs).
    used = {Path(m["file"]).name for m in index}
    for f in folder.glob("*.webm"):
        if f.name not in used:
            try:
                f.unlink()
            except OSError:
                pass
    theme = (read_json(Path(sys.argv[2])) if len(sys.argv) > 2 else None) or {}
    clean, cleaned = clean_source(video, plan, theme)
    todo = [(a, b, None) for a, b in needed_ranges(plan, probe["duration"], theme) if not covered(index, a, b, None, clean)]
    if background_active(grade_of(plan, theme)):
        todo += [(a, b, "background") for a, b in background_ranges(plan, probe["duration"])
                 if not covered(index, a, b, "background", clean)]
    if not todo:
        print("every cutout needed is already computed")
        write_json(folder / "index.json", index)
        return
    require_accelerator("the matting")
    model = load_model()
    rush = cleaned or video / probe["rush"]
    total = sum(b - a for a, b in {(a, b) for a, b, _ in todo})
    elapsed = 0.0
    # The speaker cutout and the background over the same range: one pass of the model for both.
    groups: dict[tuple[float, float], list[str | None]] = {}
    for a, b, kind in todo:
        groups.setdefault((a, b), []).append(kind)
    for (a, b), kinds in groups.items():
        tag = f"_{hashlib.sha1(clean.encode()).hexdigest()[:6]}" if clean else ""
        outs = []
        for kind in kinds:
            stem = f"{int(a * 1000):07d}_{int(b * 1000):07d}{'_bg' if kind else ''}{tag}"
            # Never over an existing file: the preview may be playing it (Windows refuses to replace an open file).
            outs.append(next(folder / f"{stem}{f'_{n}' if n else ''}.webm" for n in range(100)
                             if not (folder / f"{stem}{f'_{n}' if n else ''}.webm").exists()))
        what = " + ".join("background" if kind else "speaker" for kind in kinds)
        print(f"matting ({what}) {a:.2f}-{b:.2f} s -> {', '.join(o.name for o in outs)}", flush=True)
        matte_range(model, rush, probe, a, b, [(out, kind == "background") for out, kind in zip(outs, kinds)],
                    lambda f, a=a, b=b, base=elapsed, what=what: progress((base + f * (b - a)) / total, f"{what} cutout {a:.1f}-{b:.1f} s"),
                    max_height(plan, probe))
        elapsed += b - a
        for out, kind in zip(outs, kinds):
            replaced = [m for m in index if m.get("kind") == kind and m.get("clean") == clean and a <= m["start"] and m["end"] <= b]
            index = [m for m in index if m not in replaced]
            for m in replaced:
                try:
                    (folder / Path(m["file"]).name).unlink(missing_ok=True)
                except OSError:
                    pass  # still open in the preview: an unused file, nothing reads it any more
            index.append({"file": f"data/cache/matte/{out.name}", "start": a, "end": b, "gop": GOP, **({"kind": kind} if kind else {}),
                          **({"clean": clean} if clean else {})})
        write_json(folder / "index.json", sorted(index, key=lambda m: m["start"]))
    result("mattes", len(index))


if __name__ == "__main__":
    main()
