# Keeping focus in an open Leaflet layers control

Focus a checkbox, add a different overlay from JavaScript, then press Space. On the [baseline](https://github.com/Leaflet/Leaflet/commit/40be704e48e0ff4f7db35abd0dddfdeca4967b94) the control replaced the focused input, so Space left the first overlay off. With the [patch](https://github.com/plumspace/Leaflet/commit/2f47e094d26295fbf719e8e8b85776aa416486a3) that input kept focus and Space selected it. The same change also avoids rebuilding every row for every child when an app shows or clears a group of overlays.

[Issue #10266](https://github.com/Leaflet/Leaflet/issues/10266) describes registering hundreds of overlays. [#10585](https://github.com/Leaflet/Leaflet/pull/10585) deferred rebuilding a collapsed control. I investigated a separate case while reading that code for this AI-assisted study. The entries here are already registered. A [select-all or clear-all action](https://stackoverflow.com/questions/54523862/select-all-deselect-all-option-leaflet-for-r-overlay) motivates the group test. The benchmark uses Leaflet's JavaScript API directly.

## Measurements

A cycle adds a group of 52 GeoJSON layers to a map and removes it again. Each operation includes a synchronous layout read. Times are milliseconds per cycle, shown as median ± median absolute deviation across 16 paired trials per engine. The last column counts pairs in which the patch took less time.

| Open control | Baseline | Patch | Faster pairs |
| --- | ---: | ---: | ---: |
| [Chromium 161.0.8219.4](chromium.json) | 20.825 ± 2.000 | 1.850 ± 0.100 | 16/16 |
| [Firefox 162.0.1](firefox.json) | 40.250 ± 1.250 | 2.750 ± 0.250 | 16/16 |
| [WebKit 27.2](webkit.json) | 35.250 ± 2.250 | 2.000 ± 0.000 | 16/16 |

The [52 features](https://github.com/Leaflet/Leaflet/blob/40be704e48e0ff4f7db35abd0dddfdeca4967b94/docs/examples/choropleth/us-states.js) come from Leaflet's choropleth example. Each has its own checkbox. The map is 960 × 600 at zoom 4, with SVG paths and no remote tiles. A group wraps the registered layers for one action. No group entry is added to the control.

| Other cases, median ms per on/off cycle | Chromium | Firefox | WebKit |
| --- | ---: | ---: | ---: |
| One feature, one checkbox | 0.140 → 0.028 | 0.333 → 0.100 | 0.433 → 0.083 |
| Group of four | 0.550 → 0.267 | 1.033 → 0.400 | 1.067 → 0.333 |
| One feature in a list of 52 | 1.347 → 0.033 | 1.833 → 0.100 | 3.200 → 0.067 |
| Group of 52, plus a selected base radio | 21.525 → 1.825 | 41.500 → 2.750 | 34.500 → 2.000 |
| Group of 52, control collapsed | 1.460 → 1.230 | 2.000 → 2.000 | 1.600 → 1.400 |
| 100 empty layers, synthetic stress case | 64.150 → 1.200 | 142.000 → 2.000 | 110.000 → 1.000 |

## What changed

- Before the patch, adding 52 children built 2,704 selectors. Removing them built another 2,704. The patch built zero in those two operations. Counts come from a separate check of `_addItem` calls. The [baseline](profile-base.json) and [patched](profile-new.json) Chromium sample profiles also locate this work. Profiling was off during the paired timings.
- The control reads map membership for every input and syncs both the checked and default state. That handles duplicate entries, previously clicked inputs and radio groups. It still checks zoom limits and forwards the layer event synchronously. Registering or unregistering entries keeps the existing rebuild path. A change to `hideSingleBase` also takes that path.
- [Differential checks](comparison.json) matched 823 records per browser, including state during event dispatch, 512 seeded operations and additional option changes. Each benchmark case also compares map membership, labels, checked/default/disabled flags, event order and SVG path data. The keyboard test verifies the intended difference separately.

## Limits and costs

These timings cover synchronous JavaScript and layout in headless browsers on one Windows x64 machine (build 26300, Ryzen 5 7600, 12 logical CPUs, Node 24.24.0, npm 11.6.2, Playwright 1.66.1). They exclude painting, networking and initial registration. The fixture uses source modules. No inference about frame rate or a particular deployed site follows from these numbers.

- Each child event still scans the list. Toggling all entries remains quadratic in the number of selectors. The absolute saving with a single checkbox was small.
- The collapsed control already deferred work. The patch was slower in 5 of 16 Chromium pairs, 6 Firefox pairs and 3 WebKit pairs for that case. Initial setup varied too. For example, Firefox's median setup in the one-of-52 case went from 1 to 2 ms. Several small samples hit the timer resolution. There is no consistent setup or collapsed-mode speedup.
- Chromium's separate retention probe used six fresh contexts per side, forced GC after four warm-up cycles and again after 24 more cycles. Median changes in node and listener counts were zero for both builds. Median JS heap deltas were +364,060 and +89,612 bytes. This short probe includes engine effects and does not establish steady-state memory use or peak allocation.
- Leaflet's build checks reported +67 bytes for gzipped JS locally and one extra internal field (`_lastHideSingleBase`) in the generated declarations. No public method signature changed.

## Reproduction

The scripts read the fixture from the two checkouts. All page requests are intercepted and either served from local files or aborted. A fresh browser context is used for each side of a pair, within one browser process per engine. The order alternates AB/BA and the first scenario rotates. Each case warms up for at least three cycles, creates a fresh map, records control setup, then warms that map for two cycles before timing. The per-trial repetition count is in [lab.mjs](lab.mjs). The JSON files retain every pair, including unfavorable ones.

Run from a fresh directory with Node 24 and Git. The commands below use a POSIX shell.

```sh
git clone -b bench/visible-overlay-toggles https://github.com/plumspace/Leaflet.git study
git -C study worktree add --detach ../before 40be704e48e0ff4f7db35abd0dddfdeca4967b94
git -C study worktree add --detach ../after 2f47e094d26295fbf719e8e8b85776aa416486a3
(cd before && npm ci --ignore-scripts && node node_modules/playwright/cli.js install chromium firefox webkit)
(cd after && npm ci --ignore-scripts)
lab=study/benchmarks/visible-overlay-toggles
node "$lab/compare.mjs" before after check.json
node "$lab/profile.mjs" before before-profile.json
node "$lab/profile.mjs" after after-profile.json
for engine in chromium firefox webkit
do
  node "$lab/bench.mjs" before after "$engine.json" "$engine" 16
done
node "$lab/summarize.mjs" chromium.json firefox.json webkit.json
```

To summarize the archived trials directly, run `node summarize.mjs chromium.json firefox.json webkit.json` from this folder. See [map.mjs](map.mjs) for the public map operations and [compare.mjs](compare.mjs) for the mixed interactions and Space key check.

## Tests

The patched [LayersControl spec](https://github.com/plumspace/Leaflet/blob/2f47e094d26295fbf719e8e8b85776aa416486a3/spec/suites/control/LayersControlSpec.js) had 55 passes and two expected failures when run against the unmodified source. It passed all 57 tests with the patch. The full suite passed 1,607 tests in 54 files in each engine, both from source and from the built bundle. Lint, documentation lint, type checks, build, SSR, tree shaking and distribution checks passed locally.

```sh
cd after
npm run lint && npm run lint:docs && npm run typecheck
npm run build && npm run test:types
node spec/ssr.js && node spec/tree_shaking.js && node spec/dist.js
for engine in chromium firefox webkit
do
  TEST_BROWSER="$engine" npm test
  TEST_BROWSER="$engine" TEST_DIST=1 npm test
done
```

OpenAI Codex carried out the code investigation, implementation, browser tests, measurements and write-up for @plumspace.
