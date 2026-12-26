"""Summarize paired elapsed times without rounding the samples first."""

from pathlib import Path
from statistics import median
import json
import sys

root = (
    Path(sys.argv[1]).resolve()
    if len(sys.argv) > 1
    else Path(__file__).resolve().parent
)


def load(engine, order):
    file = root / f"{engine}-{order}.json"
    data = json.loads(file.read_text(encoding="utf-8"))
    assert data["order"] == order and data["environment"]["engine"] == engine
    return data


def spread(xs):
    m = median(xs)
    return f"{m:.5f} ± {median(abs(x - m) for x in xs):.5f}"


def table(engine):
    runs = [load(engine, order) for order in ("forward", "reverse")]
    assert runs[0]["environment"] == runs[1]["environment"]
    assert runs[0]["workloads"] == runs[1]["workloads"]
    version = runs[0]["environment"]["version"]
    print(f"### {engine.capitalize().replace('Webkit', 'WebKit')} {version}\n")
    print("| Workload | Base ms | Patch ms | Change | Faster pairs | Each run |")
    print("| --- | ---: | ---: | ---: | ---: | ---: |")
    extra = json.loads((root / "extras.json").read_text(encoding="utf-8"))[engine]
    assert extra["version"] == version
    extra["rounds"] = 36
    for name in [*runs[0]["ms"], *extra["ms"]]:
        a, b, changes = [], [], []
        for run in ([extra] if name in extra["ms"] else runs):
            before = run["ms"][name]["base"]
            after = run["ms"][name]["patch"]
            assert len(before) == len(after) == run["rounds"]
            changes.append(f"{(median(after)/median(before)-1)*100:+.1f}%")
            a.extend(before)
            b.extend(after)
        wins = sum(x > y for x, y in zip(a, b, strict=True))
        pct = (median(b) / median(a) - 1) * 100
        if abs(pct) < 0.05:
            pct = 0.0
        print(
            f"| {name} | {spread(a)} | {spread(b)} | {pct:+.1f}% | "
            f"{wins}/{len(a)} | {', '.join(changes)} |"
        )
    print()


for browser in ["chromium", "firefox", "webkit"]:
    table(browser)
