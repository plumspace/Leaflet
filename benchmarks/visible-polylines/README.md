# What if the whole route is already on the map?

[Leaflet's vector example](https://github.com/Leaflet/Leaflet/blob/462326d476a68b498a706c3567e362d3d96766d0/debug/vector/vector.html) fits a route with 52,778 vertices on screen. A small pan keeps every point inside the renderer. The original code still checks all 52,777 segments and builds a fresh array of points on each move. [The patch](https://github.com/plumspace/Leaflet/commit/bdcf3b71d20573ed15a5be4fb24d7722624790e8) checks the projected bounds once. If they fit, a separate list of rings with at least two points goes to simplification. That preserves the original vertices for the next pan.

On my machine, a 16-pixel pan with the full route visible took 0.731 → 0.174 ms in Chromium with SVG and 0.689 → 0.169 ms with Canvas. In all six combinations of renderer and browser, every one of the 36 paired samples was faster with the patch. These are synchronous calls on an otherwise empty map. They do not measure display refresh rate, asynchronous painting or tile downloads.

## Where the time went

[Separate instrumentation](calls.json) counted calls to `LineUtil.clipSegment` in Chromium over 20 non-animated pans. Both implementations still run `_clipPoints` on every pan.

| Route | Base | Patch |
| --- | ---: | ---: |
| Fully inside | 1,055,540 | 0 |
| Partially visible | 1,055,540 | 1,055,540 |

In [an instrumented base run](profile-base.json) the clipping step took 40.2 ms out of 60.5 ms for 100 pans with SVG. [Patched profile](profile-patch.json). Profiler and probe runs are separate from the measurements below.

## What was measured

* The [baseline](https://github.com/Leaflet/Leaflet/commit/462326d476a68b498a706c3567e362d3d96766d0) and the patch each import their own local source in a fresh browser context. All page requests are intercepted locally. No tiles or external services are used. The map is 960 × 640 CSS pixels at device scale 1, with default smoothing (0.5) and no animation. The route is loaded from each checkout's [debug/vector/route.js](https://github.com/Leaflet/Leaflet/blob/462326d476a68b498a706c3567e362d3d96766d0/debug/vector/route.js). Route exported by CloudMade, map data © OpenStreetMap contributors 2010, [ODbL and attribution](https://www.openstreetmap.org/copyright). No route data or map images are bundled in this benchmark directory.
* `svg_fit` and `canvas_fit` start at `fitBounds` (zoom 3). Each sample alternates `panBy` by +16 and −16 pixels and divides the elapsed time by the number of pans. The simplified path has 209 points. The two `partial` cases zoom in once. The route now crosses the edge, three fragments before the pan and two afterward.
* `redraw` calls the public polyline redraw method, including projection. `small_route` and `two_points` take the first 1,000 and two vertices at the same zoom. `offscreen` pans the route out of the renderer before timing. `no_clip` uses the existing opt-out.
* [Additional controls](extras.json) compare 512 two-point paths as separate SVG layers or as one multiline. `attach` constructs a polyline for the full route, adds it to the existing map and removes it. These three cases are timed by [short.mjs](short.mjs).
* Windows x64, AMD Ryzen 5 7600, Node.js 24.24.0, Playwright 1.66.1. The main trials have three warmup pairs followed by 18 measured pairs in each of two runs. Both the workload order and initial version are reversed in the second run. The additional controls have six warmup pairs and 36 measured pairs in one run. Within each workload the version going first alternates every pair. The JSON files contain all timed samples, including outliers.

Values are median ± median absolute deviation in milliseconds per call. Percentage change compares pooled medians. A negative value means less elapsed time. The last column compares medians within each run. Separate layers showed little benefit. In WebKit 512 separate layers took 0.036 ms longer (+6.1%), less than the 0.125 ms median absolute deviation on either side. The partial, offscreen and `noClip` paths retain the old segment loop or already skip it. Their results vary across engines and runs.

### Chromium 161.0.8219.4

| Workload | Base ms | Patch ms | Change | Faster pairs | Each run |
| --- | ---: | ---: | ---: | ---: | ---: |
| svg_fit | 0.73125 ± 0.06146 | 0.17396 ± 0.01042 | -76.2% | 36/36 | -70.1%, -77.2% |
| canvas_fit | 0.68854 ± 0.08542 | 0.16875 ± 0.00521 | -75.5% | 36/36 | -71.0%, -76.5% |
| svg_partial | 0.82857 ± 0.02143 | 0.83571 ± 0.01964 | +0.9% | 17/36 | -2.7%, +4.0% |
| canvas_partial | 0.79821 ± 0.02321 | 0.79464 ± 0.01250 | -0.4% | 21/36 | -2.4%, +1.1% |
| redraw | 4.70000 ± 0.10000 | 4.20000 ± 0.08333 | -10.6% | 34/36 | -11.9%, -7.5% |
| small_route | 0.01650 ± 0.00350 | 0.00656 ± 0.00044 | -60.2% | 36/36 | -65.5%, -50.5% |
| two_points | 0.00450 ± 0.00035 | 0.00465 ± 0.00052 | +3.4% | 13/36 | +5.9%, +4.0% |
| offscreen | 0.00405 ± 0.00034 | 0.00398 ± 0.00030 | -1.8% | 17/36 | +1.7%, -4.1% |
| no_clip | 0.02679 ± 0.00152 | 0.02812 ± 0.00223 | +5.0% | 13/36 | +5.9%, +3.1% |
| separate_lines | 0.37143 ± 0.01429 | 0.37500 ± 0.02143 | +1.0% | 17/36 | +1.0% |
| one_multiline | 0.13042 ± 0.00792 | 0.12208 ± 0.00958 | -6.4% | 28/36 | -6.4% |
| attach | 4.70000 ± 0.02500 | 4.37500 ± 0.05000 | -6.9% | 35/36 | -6.9% |

### Firefox 162.0.1

| Workload | Base ms | Patch ms | Change | Faster pairs | Each run |
| --- | ---: | ---: | ---: | ---: | ---: |
| svg_fit | 1.51042 ± 0.07292 | 0.45833 ± 0.02083 | -69.7% | 36/36 | -68.6%, -70.0% |
| canvas_fit | 1.84375 ± 0.06250 | 0.73958 ± 0.03125 | -59.9% | 36/36 | -61.4%, -59.4% |
| svg_partial | 1.73214 ± 0.08929 | 1.69643 ± 0.08929 | -2.1% | 16/36 | +13.8%, -1.1% |
| canvas_partial | 2.51786 ± 0.33929 | 2.51786 ± 0.28571 | +0.0% | 18/36 | +5.4%, -7.9% |
| redraw | 6.41667 ± 0.58333 | 5.25000 ± 0.25000 | -18.2% | 35/36 | -13.9%, -21.7% |
| small_route | 0.03000 ± 0.00125 | 0.01125 ± 0.00125 | -62.5% | 36/36 | -64.8%, -62.5% |
| two_points | 0.00731 ± 0.00038 | 0.00731 ± 0.00038 | +0.0% | 13/36 | +2.2%, +2.8% |
| offscreen | 0.00679 ± 0.00036 | 0.00679 ± 0.00036 | +0.0% | 10/36 | +0.0%, +0.0% |
| no_clip | 0.04821 ± 0.00179 | 0.04911 ± 0.00089 | +1.9% | 5/36 | +0.0%, +0.0% |
| separate_lines | 0.39286 ± 0.03571 | 0.39286 ± 0.03571 | +0.0% | 18/36 | +0.0% |
| one_multiline | 0.18333 ± 0.01667 | 0.16667 ± 0.01667 | -9.1% | 22/36 | -9.1% |
| attach | 7.50000 ± 0.25000 | 6.00000 ± 0.37500 | -20.0% | 33/36 | -20.0% |

### WebKit 27.2

| Workload | Base ms | Patch ms | Change | Faster pairs | Each run |
| --- | ---: | ---: | ---: | ---: | ---: |
| svg_fit | 0.96875 ± 0.09375 | 0.25000 ± 0.02083 | -74.2% | 36/36 | -70.7%, -76.2% |
| canvas_fit | 1.16667 ± 0.08333 | 0.37500 ± 0.02083 | -67.9% | 36/36 | -65.4%, -71.2% |
| svg_partial | 1.57143 ± 0.48214 | 1.23214 ± 0.19643 | -21.6% | 32/36 | -29.1%, -3.3% |
| canvas_partial | 1.50000 ± 0.21429 | 1.25000 ± 0.03571 | -16.7% | 34/36 | -23.5%, -5.6% |
| redraw | 4.33333 ± 0.41667 | 3.41667 ± 0.16667 | -21.2% | 36/36 | -22.2%, -17.4% |
| small_route | 0.03375 ± 0.00875 | 0.01250 ± 0.00125 | -63.0% | 36/36 | -63.6%, -50.0% |
| two_points | 0.00923 ± 0.00058 | 0.00942 ± 0.00096 | +2.1% | 17/36 | -2.0%, +4.2% |
| offscreen | 0.00857 ± 0.00036 | 0.00857 ± 0.00036 | +0.0% | 15/36 | +2.0%, +0.0% |
| no_clip | 0.04107 ± 0.00536 | 0.04286 ± 0.00714 | +4.3% | 17/36 | +2.3%, +1.7% |
| separate_lines | 0.58929 ± 0.12500 | 0.62500 ± 0.12500 | +6.1% | 15/36 | +6.1% |
| one_multiline | 0.25417 ± 0.03750 | 0.22083 ± 0.03750 | -13.1% | 21/36 | -13.1% |
| attach | 5.62500 ± 0.62500 | 5.37500 ± 0.87500 | -4.4% | 23/36 | -4.4% |

## Verification

* [Direct comparisons](matches.json) cover 1,500 shapes at three smoothing levels in each engine, including empty, one-point and repeated vertices, mixed rings, boundaries, partially visible segments, offscreen geometry and `noClip`. Coordinates before and after simplification and the retained source rings match.
* The same comparison checks eight states for each combination of SVG, Canvas and browser. Paths, projected point counts, picking, nearest-point queries and 48 rendered PNGs matched the original within each engine. The report stores hashes rather than screen captures.
* In a separate [retained JS heap check](heap.json), Chromium reported 11.41 MB on both versions after 520 pans and a forced collection. This does not measure peak allocation or graphics memory.
* On the patch, 1,604 tests in 54 files passed per engine. Lint, type checking, the build and type tests passed. Browser tests used the repository's Vitest configuration with a local proxy setting to block external traffic.
* The extra source files in this directory are for reproduction only. The upstream change is confined to Polyline and a regression test. The investigation, code and tests used OpenAI Codex.

## Reproduce

From the root of this evidence branch, use the existing lockfile to install Playwright. The table generator uses Python 3.11+ and only its standard library. Choose an empty output directory. Timings vary by computer and browser.

```sh
npm ci --ignore-scripts
npx playwright install chromium firefox webkit
git worktree add --detach ../line-base 462326d476a68b498a706c3567e362d3d96766d0
git worktree add --detach ../line-patch bdcf3b71d20573ed15a5be4fb24d7722624790e8
bench=benchmarks/visible-polylines
mkdir -p local-results
for engine in chromium firefox webkit
do
    for order in forward reverse
    do
        node "$bench/run.mjs" ../line-base ../line-patch "$engine" "local-results/$engine-$order.json" "$order" 18
    done
done
node "$bench/short.mjs" ../line-base ../line-patch local-results/extras.json
python3 "$bench/summary.py" local-results
node "$bench/verify.mjs" ../line-base ../line-patch local-results/matches.json
node "$bench/counts.mjs" ../line-base ../line-patch
node "$bench/heap.mjs" ../line-base ../line-patch
node "$bench/profile.mjs" ../line-base
node "$bench/profile.mjs" ../line-patch
```

To regenerate just the published tables, run `python3 benchmarks/visible-polylines/summary.py`. The local browser checks need no map key.
