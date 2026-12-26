import { chromium, firefox, webkit } from 'playwright';
import { openMap } from './pages.mjs';
import { writeFile } from 'node:fs/promises';
import { platform, arch } from 'node:os';
import assert from 'node:assert/strict';

const [original, patch, engine, output, order = 'forward', pairs = '16'] = process.argv.slice(2);
const reverse = order === 'reverse';
const rounds = Number(pairs);
assert.ok(rounds > 0 && rounds % 2 === 0 && ['forward', 'reverse'].includes(order));

const workloads = [
  ['svg_fit', 48, {}],
  ['canvas_fit', 48, { renderer: 'Canvas' }],
  ['svg_partial', 28, { zoom: 1 }],
  ['canvas_partial', 28, { renderer: 'Canvas', zoom: 1 }],
  ['redraw', 6, { redraw: true }],
  ['small_route', 800, { take: 1000 }],
  ['two_points', 2600, { take: 2 }],
  ['offscreen', 2800, { offset: 1300 }],
  ['no_clip', 560, { noClip: true }],
];

function median(values) {
  const a = [...values].sort((x, y) => x - y);
  const i = a.length >> 1;
  return a.length % 2 ? a[i] : (a[i - 1] + a[i]) / 2;
}

async function prepare(page, options) {
  return page.evaluate(async (opts) => {
    const { latlngs, init } = window.fixture;
    const data = opts.take ? latlngs.slice(0, opts.take) : latlngs;
    init({ ...opts, data });
    const { line, map, r, pan } = window.example;
    const sample = () => ({
      inside: r._bounds.contains(line._rawPxBounds),
      intersects: r._bounds.intersects(line._rawPxBounds),
      rings: line._rings.map((r) => r.length),
      parts: line._parts.map((r) => r.length),
    });
    const start = sample();
    pan();
    const shifted = sample();
    pan();
    const action = opts.redraw ? () => line.redraw() : pan;
    window.batch = (count) => {
      const t0 = performance.now();
      for (let i = 0; i < count; i++) action();
      return (performance.now() - t0) / count;
    };
    return { input: data.length, zoom: map.getZoom(), start, shifted, settled: sample() };
  }, options);
}

const browser = await { chromium, firefox, webkit }[engine].launch();
try {
  const workers = {};
  const env = {
    engine,
    version: browser.version(),
    node: process.version,
    os: platform(),
    arch: arch(),
  };
  const record = { environment: env, order, warmup: 3, rounds, workloads: {}, ms: {} };
  const keys = reverse ? ['patch', 'base'] : ['base', 'patch'];
  for (const key of keys) workers[key] = await openMap(browser, key === 'base' ? original : patch);
  if (reverse) workloads.reverse();
  for (const [name, n, opts] of workloads) {
    assert.equal(n % 2, 0);
    const state = await prepare(workers.base.page, opts);
    assert.deepStrictEqual(await prepare(workers.patch.page, opts), state);
    if (name.endsWith('_fit')) assert.ok(state.start.inside && state.shifted.inside);
    if (name.endsWith('_partial')) assert.ok(!state.start.inside && state.start.parts.length > 1);
    record.workloads[name] = { calls: n, ...state };
    const samples = (record.ms[name] = { base: [], patch: [] });
    for (let i = -record.warmup; i < rounds; i++) {
      const sequence = i % 2 === 0 ? keys : [...keys].reverse();
      for (const k of sequence) {
        const value = await workers[k].page.evaluate((c) => window.batch(c), n);
        assert.ok(value > 0 && Number.isFinite(value));
        if (i >= 0) samples[k].push(value);
      }
    }
    const a = median(samples.base),
      b = median(samples.patch);
    console.log(
      engine,
      order,
      name,
      a.toFixed(5),
      b.toFixed(5),
      ((b / a - 1) * 100).toFixed(1) + '%',
    );
    for (const k of keys) workers[k].check();
  }
  await writeFile(output, JSON.stringify(record, null, 2) + '\n');
} finally {
  await browser.close();
}
