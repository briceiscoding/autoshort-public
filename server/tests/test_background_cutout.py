"""Background treatment of the colour grade: the speaker cutout job runs when the video's grade (its own merged into
the theme's, like resolveTheme) treats the background."""
import json

from autoshort_server.pipelines import background_active

BG = {"on": True, "darken": 0.4, "desaturate": 0, "temperature": 0, "blur": 0}


def theme(tmp_path, grade=None):
    path = tmp_path / "theme.json"
    path.write_text(json.dumps({"grade": grade} if grade else {}), encoding="utf-8")
    return path


def test_off_without_a_background(tmp_path):
    assert not background_active({}, theme(tmp_path))
    assert not background_active({}, theme(tmp_path, {"preset": "none", "intensity": 1, "brightness": 0}))


def test_from_the_theme_or_the_video(tmp_path):
    assert background_active({}, theme(tmp_path, {"preset": "none", "intensity": 1, "brightness": 0, "background": BG}))
    assert background_active({"themeOverrides": {"grade": {"background": BG}}}, theme(tmp_path))


def test_the_video_switches_off_the_theme_background(tmp_path):
    plan = {"themeOverrides": {"grade": {"background": {"on": False}}}}
    assert not background_active(plan, theme(tmp_path, {"preset": "none", "intensity": 1, "brightness": 0, "background": BG}))


def test_neutral_values_do_nothing(tmp_path):
    neutral = {**BG, "darken": 0}
    assert not background_active({"themeOverrides": {"grade": {"background": neutral}}}, theme(tmp_path))
