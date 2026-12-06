"""Cleaned video of the colour grade: the settings key shared with the app, the ffmpeg graph, and the job rule."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "jobs"))

from clean_rush import clean_key, filter_graph, grade_of  # noqa: E402

from autoshort_server.pipelines import clean_active  # noqa: E402


def test_key_matches_the_app_format():
    # Same string as cleanKey in app/src/model/theme.ts (tests/grade.test.ts checks the same values).
    assert clean_key({"on": True, "denoise": 0.5, "sharpen": 0.29, "lut": "luts/teal-orange.cube", "lutStrength": 0.7}) == \
        "denoise=0.50;sharpen=0.29;lut=luts/teal-orange.cube;lutStrength=0.70"
    assert clean_key({"on": True, "denoise": 0.2, "sharpen": 0, "lut": "luts/x.cube", "lutStrength": 0}) == \
        "denoise=0.20;sharpen=0.00;lut=;lutStrength=0.00"


def test_nothing_to_compute():
    assert clean_key(None) is None
    assert clean_key({"on": False, "denoise": 1, "sharpen": 1, "lutStrength": 1}) is None
    assert clean_key({"on": True, "denoise": 0, "sharpen": 0, "lutStrength": 1}) is None


def test_graph_without_lut_stays_in_yuv():
    graph = filter_graph({"denoise": 0.5, "sharpen": 0.5, "lutStrength": 1}, None)
    assert "gbrp" not in graph and "hqdn3d" in graph and "cas=" in graph and graph.endswith("[v]")


def test_graph_mixes_the_lut_by_its_strength():
    full = filter_graph({"denoise": 0, "sharpen": 0, "lutStrength": 1}, "a.cube")
    assert "lut3d=file=a.cube" in full and "blend" not in full and "accurate_rnd" in full
    half = filter_graph({"denoise": 0, "sharpen": 0, "lutStrength": 0.5}, "a.cube")
    assert "all_opacity=0.500" in half


def test_video_grade_merges_into_the_theme():
    theme = {"grade": {"clean": {"on": True, "denoise": 0.4, "sharpen": 0, "lutStrength": 1}}}
    plan = {"themeOverrides": {"grade": {"clean": {"sharpen": 0.3}}}}
    assert grade_of(plan, theme)["clean"] == {"on": True, "denoise": 0.4, "sharpen": 0.3, "lutStrength": 1}


def test_the_job_step_follows_the_same_rule(tmp_path):
    path = tmp_path / "theme.json"
    path.write_text(json.dumps({}), encoding="utf-8")
    assert not clean_active({}, path)
    assert clean_active({"themeOverrides": {"grade": {"clean": {"on": True, "denoise": 0.3, "sharpen": 0, "lutStrength": 1}}}}, path)
    assert not clean_active({"themeOverrides": {"grade": {"clean": {"on": True, "denoise": 0, "sharpen": 0, "lut": "luts/a.cube", "lutStrength": 0}}}}, path)
