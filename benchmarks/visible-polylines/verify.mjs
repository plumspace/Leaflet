import { chromium, firefox, webkit } from 'playwright';
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { openMap } from './pages.mjs';

const [original, patch, file] = process.argv.slice(2);
const sha = (buffer) => createHash('sha256').update(buffer).digest('hex');

async function checkRings(page) {
  return page.evaluate(async () => {
    const { L } = window.fixture;
    let seed = 105;
    function next(n) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      return Math.floor((seed / 4294967296) * n);
    }
    const b = new L.Bounds(new L.Point(0, 0), new L.Point(100, 100));
    const fixed = [
      [],
      [[0, 0]],
      [
        [0, 0],
        [0, 0],
      ],
      [
        [0, 0],
        [100, 100],
      ],
      [
        [20, 20],
        [100, 100],
        [100, 80],
      ],
      [
        [-10, 0],
        [10, 0],
        [110, 0],
      ],
      [
        [-10, 40],
        [110, 40],
      ],
      [
        [15, 100],
        [100, 90],
        [45, 30],
      ],
      [
        [200, 150],
        [205, 170],
      ],
      [
        [-20, -10],
        [0, 0],
        [150, 190],
      ],
    ];
    const rows = [];
    const counts = { inside: 0, crossingBounds: 0, outside: 0, empty: 0, noClip: 0 };
    for (let i = 0; i < 1500; i++) {
      const rings = [];
      if (i < fixed.length * fixed.length) {
        rings.push(fixed[i % fixed.length], fixed[Math.floor(i / fixed.length)]);
      } else {
        const scale = i % 3;
        const width = [100, 160, 50][scale],
          shift = [0, -30, 150][scale];
        for (let j = 0, n = next(4) + 1; j < n; j++) {
          rings.push(
            Array.from({ length: next(13) }, () => [
              shift + next(4 * width) / 4,
              shift + next(4 * width) / 4,
            ]),
          );
        }
      }
      const pts = rings.map((r) => r.map((p) => new L.Point(p)));
      const raw = new L.Bounds(pts.flat());
      if (!raw.isValid()) counts.empty++;
      else if (b.contains(raw)) counts.inside++;
      else if (b.intersects(raw)) counts.crossingBounds++;
      else counts.outside++;
      for (const smoothFactor of [0, 0.5, 12]) {
        const noClip = i % 37 === 0;
        const path = new L.Polyline([], { smoothFactor, noClip });
        if (noClip) counts.noClip++;
        path._renderer = { _bounds: b, options: { tolerance: i % 4 } };
        path._rings = pts.map((r) => r.slice());
        if (raw.isValid()) {
          path._rawPxBounds = raw;
          path._updateBounds();
        }
        path._clipPoints();
        const before = JSON.stringify(path._parts);
        path._simplifyPoints();
        rows.push([before, path._parts, path._rings]);
      }
    }
    const digest = new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(rows))),
    );
    return {
      shapes: 1500,
      counts,
      checks: rows.length,
      sha256: Array.from(digest, (x) => x.toString(16).padStart(2, '0')).join(''),
    };
  });
}

async function example(page, renderer) {
  await page.evaluate((renderer) => window.fixture.init({ renderer }), renderer);
  const rows = [];
  for (const op of ['fit', 'pan', 'edge', 'back', 'zoom', 'reset', 'redraw', 'away']) {
    const data = await page.evaluate(async (op) => {
      const { map, line, r, pan } = window.example;
      if (op === 'pan') pan();
      if (op === 'edge') map.panBy([320, 0], { animate: false });
      if (op === 'back') map.panBy([-336, 0], { animate: false });
      if (op === 'zoom') map.setZoom(map.getZoom() + 1, { animate: false });
      if (op === 'reset') map.fitBounds(window.fixture.bounds, { animate: false });
      if (op === 'redraw') line.redraw();
      if (op === 'away') map.panBy([1300, 0], { animate: false });
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const p = map.containerPointToLayerPoint([480, 320]);
      const closest = line.closestLayerPoint(p);
      return {
        inside: r._bounds.contains(line._rawPxBounds),
        hits: [line._containsPoint(p), closest && [closest.x, closest.y, closest.distance]],
        geometry: line._parts.map((part) => part.map((p) => [p.x, p.y])),
        source: line._rings.map((r) => r.length),
        d: line._path?.getAttribute('d') ?? null,
      };
    }, op);
    const png = await page.screenshot({ clip: { x: 0, y: 0, width: 960, height: 640 } });
    rows.push({
      op,
      inside: data.inside,
      rings: data.source,
      lengths: data.geometry.map((r) => r.length),
      geometryAndPicking: sha(JSON.stringify(data)),
      png: sha(png),
    });
  }
  assert.equal(rows[0].inside, true);
  assert.equal(rows[2].inside, false);
  assert.ok(rows[2].lengths.length > 0);
  assert.equal(rows.at(-1).lengths.length, 0);
  assert.notEqual(rows[0].png, rows.at(-1).png);
  return rows;
}

const report = {};
for (const [engine, launcher] of Object.entries({ chromium, firefox, webkit })) {
  const browser = await launcher.launch();
  try {
    const results = [];
    for (const dir of [original, patch]) {
      const { page, check } = await openMap(browser, dir);
      const result = { version: browser.version(), edges: await checkRings(page) };
      for (const renderer of ['SVG', 'Canvas']) result[renderer] = await example(page, renderer);
      check();
      results.push(result);
      await page.close();
    }
    assert.deepStrictEqual(results[1], results[0], engine + ' differences');
    report[engine] = results[0];
    console.log(
      engine,
      report[engine].version,
      report[engine].edges.checks,
      'ring cases and 16 renders match',
    );
  } finally {
    await browser.close();
  }
}
await writeFile(file, JSON.stringify(report, null, 2) + '\n');
