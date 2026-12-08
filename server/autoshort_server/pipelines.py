"""Job definitions: which steps each job runs, with which interpreter.

- App venv (server/.venv): probing, face track, plan building, audio prep, export finishing.
- AI venv (ai/.venv): WhisperX, faster-whisper, rembg, Robust Video Matting (CUDA on Windows, CPU / Apple MPS on macOS).
- Node (app/): EDL derivation and the Remotion render, sharing the TS code of the preview.
"""
import json
import shutil
import sys
import time
from pathlib import Path

from .config import APP, APP_DIR_NAME, SCHEMA_DIR, SERVER, load_config
from .formats import ROUGH, project_format, theme_file
from .jobs import Step
from .settings import claude_env
from .store import read_json, video_dir

JOBS_DIR = SERVER / "jobs"
NODE = shutil.which("node") or "node"


def tsx(script: str, *args: str) -> list[str]:
    return [NODE, str(APP / "node_modules" / "tsx" / "dist" / "cli.mjs"), str(APP / "scripts" / script), *args]


def app_py(script: str, *args: str) -> list[str]:
    return [str(load_config().app_python if load_config().app_python.exists() else Path(sys.executable)),
            str(JOBS_DIR / script), *args]


def gpu_py(script: Path | str, *args: str) -> list[str]:
    python = load_config().ai_python
    if not python.exists():
        raise RuntimeError(f"the AI environment is not installed ({python}): run start.bat (Windows) or start.sh (macOS) once")
    return [str(python), str(script), *args]


def base_urls(slug: str) -> tuple[str, str]:
    port = load_config().backend_port
    return f"http://127.0.0.1:{port}/media/{slug}", f"http://127.0.0.1:{port}/library"


def find_rush(video: Path) -> Path:
    rushes = [f for f in (video / "rush").glob("*") if f.is_file() and not f.name.startswith("._")] if (video / "rush").is_dir() else []
    if not rushes:
        raise RuntimeError("no rush yet: add the video you filmed to the project first")
    if len(rushes) > 1:
        raise RuntimeError(f"several rushes, only one per short is supported for now: {[r.name for r in rushes]}")
    return rushes[0]


def import_steps(slug: str, params: dict) -> list[Step]:
    cfg = load_config()
    video = video_dir(slug)
    rush = find_rush(video)
    cache = video / APP_DIR_NAME / "cache"
    cache.mkdir(parents=True, exist_ok=True)
    prompt = params.get("prompt") or ""
    return [
        Step("Probe rush and type assets", app_py("import_probe.py", str(video), str(rush)), weight=0.5),
        Step("Transcribe (WhisperX large-v3 + Silero VAD)",
             gpu_py(JOBS_DIR / "gpu_transcribe.py", str(rush), str(cache / "transcript_raw.json"), str(cache / "vad.json"),
                    *(["--prompt", prompt] if prompt else [])), weight=6),
        Step("Voice bursts fallback (faster-whisper on energy bursts)",
             gpu_py(JOBS_DIR / "gpu_voice_bursts.py", str(rush), str(cache / "bursts.json")),
             skip_if=lambda job: not params.get("bursts") and not _has_gaps(cache), weight=3),
        Step("Face track", app_py("face_track.py", str(rush), str(cache / "face.json")), weight=1.5,
             skip_if=lambda job: is_rough(video)),
        Step("Build plan (cuts, captions, assets)", app_py("initial_plan.py", str(video), str(theme_file(video)), *cut_arg(params)),
             weight=0.5),
        Step("Prepare preview media", app_py("preview_prep.py", str(video), str(cfg.library_root), str(theme_file(video))), weight=1,
             skip_if=lambda job: is_rough(video)),
        cutout_step(video),
    ]


def is_rough(video: Path) -> bool:
    """A rough cut: the silences are cut and nothing else, so no face track, no preview media, an ffmpeg export."""
    return project_format(video) == ROUGH


def cut_arg(params: dict) -> list[str]:
    """The rush asked at import / reset: "raw" (cut silences, hesitations, repetitions) or "edited" (cut nothing); for a
    rough cut, its options (hesitations, repetitions, margin, silence: checked again by initial_plan.py)."""
    choice = params.get("cuts")
    out = [choice] if choice in ("raw", "edited") else []
    rough = params.get("rough")
    if isinstance(rough, dict):
        keys = ("hesitations", "repetitions", "margin", "silence")
        out += ["--rough", json.dumps({k: rough[k] for k in keys if k in rough})]
    return out


def reset_steps(slug: str, params: dict) -> list[Step]:
    """Rebuild the default edit (caption blocks, segments and zooms, named pictures, subscribe overlay) from the
    transcription already made: no GPU, a few seconds. It replaces the current plan and deletes its history and draft:
    manual edits, Claude's proposal and transcript corrections are gone. Exports stay."""
    cfg = load_config()
    video = video_dir(slug)
    rush = find_rush(video)
    cache = video / APP_DIR_NAME / "cache"
    if not (cache / "transcript_raw.json").exists():
        raise RuntimeError("nothing to reset: import the video first")
    return [
        Step("Probe rush and type assets", app_py("import_probe.py", str(video), str(rush)), weight=0.5),
        Step("Build the default plan (replaces the current one)", app_py("initial_plan.py", str(video), str(theme_file(video)), *cut_arg(params)),
             weight=0.5),
        Step("Prepare preview media", app_py("preview_prep.py", str(video), str(cfg.library_root), str(theme_file(video))), weight=1,
             skip_if=lambda job: is_rough(video)),
        cutout_step(video),
    ]


def speech_gaps(regions: list[dict], words: list[tuple[float, float]], minimum: float = 1.5) -> list[tuple[float, float]]:
    """Stretches inside speech regions without any transcribed word (same rule as the UI linter)."""
    words = sorted(words)
    gaps = []
    for region in regions:
        cursor = region["start"]
        for s, e in words:
            if e <= region["start"] or s >= region["end"]:
                continue
            if s - cursor > minimum:
                gaps.append((cursor, s))
            cursor = max(cursor, e)
        if region["end"] - cursor > minimum:
            gaps.append((cursor, region["end"]))
    return gaps


def _has_gaps(cache: Path) -> bool:
    """True when VAD found speech that the transcription did not cover (Whisper skipped speech)."""
    vad = read_json(cache / "vad.json") or []
    raw = read_json(cache / "transcript_raw.json") or {}
    words = [(w["start"], w["end"]) for w in raw.get("words", []) if w.get("start") is not None]
    return bool(speech_gaps(vad, words))


def preview_steps(slug: str, params: dict) -> list[Step]:
    cfg = load_config()
    video = video_dir(slug)
    steps = [Step("Prepare preview media", app_py("preview_prep.py", str(video), str(cfg.library_root), str(theme_file(video))))]
    plan = read_json(video / APP_DIR_NAME / "plan.json") or {}
    if any(l.get("process") == "rembg" for l in plan.get("logos", [])):
        steps.append(Step("Background removal (rembg)", gpu_py(JOBS_DIR / "gpu_rembg.py", str(video))))
    behind = behind_needed(plan, theme_file(video))
    background = background_active(plan, theme_file(video))
    if clean_active(plan, theme_file(video)):
        steps.append(Step("Cleaned video: noise reduction, sharpness, LUT (ffmpeg, NVENC)",
                          app_py("clean_rush.py", str(video), str(theme_file(video)), str(cfg.library_root)), weight=6))
    if behind or background:
        steps.append(Step("Speaker cutout (Robust Video Matting)" if background else
                          "Speaker cutout for what is behind the head (Robust Video Matting)",
                          gpu_py(JOBS_DIR / "gpu_matte.py", str(video), str(theme_file(video))), weight=8 if background else 4))
    return steps


def behind_needed(plan: dict, theme: Path) -> bool:
    """Something is behind the head, or concepts go there by default (the speaker cutout then covers the whole video).
    Same rule as behind_events / needed_ranges in jobs/gpu_matte.py (not imported: it loads torch)."""
    own = ((plan.get("themeOverrides") or {}).get("concepts") or {}).get("behindHead")
    default = bool(own if own is not None else ((read_json(theme) or {}).get("concepts") or {}).get("behindHead"))
    return (default
            or any(c.get("mode") == "bg" for c in plan.get("cutIns", []))
            or any(e.get("behind") for kind in ("concepts", "logos") for e in plan.get(kind, [])))


def cutout_step(video: Path) -> Step:
    """Concepts behind the head by default (or a background treatment): the cutout is ready when the editor opens."""
    def skip(job) -> bool:
        plan = read_json(video / APP_DIR_NAME / "plan.json") or {}
        return is_rough(video) or not (behind_needed(plan, theme_file(video)) or background_active(plan, theme_file(video)))
    try:
        command = gpu_py(JOBS_DIR / "gpu_matte.py", str(video), str(theme_file(video)))
    except RuntimeError:  # no AI environment: Prepare media or the export says so when a cutout is needed
        return Step("Speaker cutout (Robust Video Matting)", [], weight=0, skip_if=lambda job: True)
    return Step("Speaker cutout (Robust Video Matting)", command, weight=6, skip_if=skip)


def video_grade(plan: dict, theme: Path) -> dict:
    """The video's grade: its own (themeOverrides.grade) merged into the theme's, like resolveTheme."""
    grade = dict((read_json(theme) or {}).get("grade") or {})
    own = (plan.get("themeOverrides") or {}).get("grade") or {}
    grade.update({k: ({**(grade.get(k) or {}), **v} if isinstance(v, dict) else v) for k, v in own.items()})
    return grade


def clean_active(plan: dict, theme: Path) -> bool:
    """A cleaned video is asked (same rule as clean_key in jobs/clean_rush.py and cleanKey in the app)."""
    c = video_grade(plan, theme).get("clean") or {}
    lut = bool(c.get("lut")) and (c.get("lutStrength") or 0) > 0.001
    return bool(c.get("on")) and ((c.get("denoise") or 0) > 0.001 or (c.get("sharpen") or 0) > 0.001 or lut)


def background_active(plan: dict, theme: Path) -> bool:
    """The colour grade treats the background (same rule as background_active in jobs/gpu_matte.py)."""
    b = video_grade(plan, theme).get("background") or {}
    return bool(b.get("on")) and any(abs(b.get(k) or 0) > 0.001 for k in ("darken", "desaturate", "temperature", "blur"))


def propose_steps(slug: str, params: dict) -> list[Step]:
    """A Claude proposal, from scratch or, with params feedback, a revision of the current edit following the
    author's feedback. The request is kept in data/cache/draft_request.json (it names the History snapshot)."""
    video = video_dir(slug)
    feedback = str(params.get("feedback") or "").strip()[:4000]
    request = video / APP_DIR_NAME / "cache" / "draft_request.json"
    request.parent.mkdir(parents=True, exist_ok=True)
    request.write_text(json.dumps({"feedback": feedback or None, "at": time.time()}, ensure_ascii=False), encoding="utf-8")
    return [Step("Revision from your feedback (Claude headless)" if feedback else "Plan proposal (Claude headless)",
                 app_py("propose_plan.py", str(video), str(theme_file(video)), str(SCHEMA_DIR), load_config().claude_command,
                        *(["--feedback-file", str(request)] if feedback else [])),
                 env=claude_env())]


def export_steps(slug: str, params: dict) -> list[Step]:
    cfg = load_config()
    video = video_dir(slug)
    if is_rough(video):
        # The rush cut at the kept segments by ffmpeg, in its own size and quality: no render, no audio processing.
        return [Step("Cut the rush (ffmpeg)", app_py("rough_export.py", str(video)), weight=4),
                *copy_step(video, {**params, "srt": False})]
    render = video / APP_DIR_NAME / "render"
    render.mkdir(parents=True, exist_ok=True)
    video_base, library_base = base_urls(slug)
    edl = render / "edl.json"
    copy = copy_step(video, params)
    return [
        Step("Derive EDL (TS, same code as the preview)",
             tsx("edl-cli.ts", str(video / APP_DIR_NAME / "plan.json"), str(theme_file(video)), str(edl)), weight=0.2),
        *preview_steps(slug, params),
        Step("Audio prep (voice loudnorm 2 pass, music ducking, SFX gains)",
             app_py("prepare_audio.py", str(video), str(edl), str(cfg.library_root), str(theme_file(video))), weight=1.5),
        Step("Render (Remotion)",
             tsx("render.ts", "--video", str(video), "--edl", str(edl), "--theme", str(theme_file(video)),
                 "--video-base", video_base, "--library-base", library_base, "--out", str(render / "render.mp4"),
                 *(["--frames", params["frames"]] if params.get("frames") else [])),
             cwd=APP, weight=8),
        Step("Limiter, loudness, versioned output, SRT, control frames",
             app_py("finalize_export.py", str(video), str(edl), str(theme_file(video))), weight=1),
        *copy,
    ]


def copy_step(video: Path, params: dict) -> list[Step]:
    """Optional copy of the export to a folder chosen in the app (params dest, name, srt); none for the project's
    own exports folder. Checked before the render so a wrong folder fails at once."""
    dest = str(params.get("dest") or "").strip()
    if not dest:
        return []
    folder = Path(dest).expanduser()
    if not folder.is_absolute() or not folder.is_dir():
        raise RuntimeError(f"export folder not found: {dest}")
    if folder.resolve() == (video / "exports").resolve():
        return []
    name = str(params.get("name") or "").strip() or video.name
    return [Step(f"Copy to {folder}", app_py("copy_export.py", str(video), str(folder), name, "1" if params.get("srt", True) else "0"),
                 weight=0.3)]


STYLE_JOB_SLUG = "~style"  # jobs of the YouTube 16:9 style (one at a time), apart from the projects' jobs
STYLE_MODES = ("create", "revise", "sheet")


def style_steps(mode: str, params: dict) -> list[Step]:
    """The YouTube 16:9 style from the references (create), a revision from the author's feedback (revise), or only
    the control sheet of the current style (sheet). See server/jobs/style_job.py."""
    if mode not in STYLE_MODES:
        raise RuntimeError(f"unknown style job {mode}")
    feedback = str(params.get("feedback") or "").strip()[:4000]
    if mode == "revise" and not feedback:
        raise RuntimeError("write what to change in the style first")
    args = [mode]
    if feedback:
        request = load_config().projects_root / ".style-sheet" / "data" / "cache" / "style_request.json"
        request.parent.mkdir(parents=True, exist_ok=True)
        request.write_text(json.dumps({"feedback": feedback, "at": time.time()}, ensure_ascii=False), encoding="utf-8")
        args += ["--feedback-file", str(request)]
    names = {"create": "YouTube style from the references (Claude headless)",
             "revise": "YouTube style revision from your feedback (Claude headless)",
             "sheet": "Control sheet of the YouTube style"}
    return [Step(names[mode], app_py("style_job.py", *args), cwd=APP, env=claude_env() if mode != "sheet" else None)]


JOB_TYPES = {
    "import": import_steps,
    "reset": reset_steps,
    "preview": preview_steps,
    "propose": propose_steps,
    "export": export_steps,
}


def describe() -> str:
    return json.dumps(sorted(JOB_TYPES))
