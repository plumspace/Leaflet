import { chromium, firefox, webkit } from 'playwright';
import { openMap } from './pages.mjs';
import { writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const [original, patch, file, engines = 'chromium,firefox,webkit'] = process.argv.slice(2);
const data = {};
const sources = { base: original, patch };
const names = Object.keys(sources);

function median(a) {
  const v = [...a].sort((x, y) => x - y);
  return (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
}

for (const engine of engines.split(',')) {
  const browser = await { chromium, firefox, webkit }[engine].launch();
  try {
    const workers = {};
    for (const name of names) workers[name] = await openMap(browser, sources[name]);
    const result = (data[engine] = { version: browser.version(), ms: {} });
    for (const label of ['separate_lines', 'one_multiline', 'attach']) {
      const n = { one_multiline: 120, separate_lines: 28, attach: 4 }[label];
      const samples = (result.ms[label] = {});
      let reference;
      for (const name of names) {
        samples[name] = [];
        const output = await workers[name].page.evaluate((workload) => {
          const { init, L, latlngs } = window.fixture;
          if (workload === 'attach') {
            init();
            const { line, map, r } = window.example;
            const d = line._path.getAttribute('d');
            line.remove();
            window.batch = (n) => {
              const start = performance.now();
              for (let i = 0; i < n; i++)
                new L.Polyline(latlngs, { renderer: r }).addTo(map).remove();
              return (performance.now() - start) / n;
            };
            return d;
          }
          const grouped = workload === 'one_multiline';
          const pairs = Array.from({ length: 512 }, (_, i) => [
            latlngs[100 * i],
            latlngs[100 * i + 50],
          ]);
          init({ data: grouped ? pairs : pairs[0] });
          const { line, map, r, pan } = window.example;
          const paths = [line];
          if (!grouped)
            for (const pair of pairs.slice(1))
              paths.push(new L.Polyline(pair, { renderer: r }).addTo(map));
          pan();
          pan();
          window.batch = (n) => {
            const start = performance.now();
            for (let i = 0; i < n; i++) pan();
            return (performance.now() - start) / n;
          };
          return paths.map((p) => p._path.getAttribute('d'));
        }, label);
        if (reference === undefined) reference = output;
        else assert.deepStrictEqual(output, reference);
      }
      for (let i = -6; i < 36; i++) {
        const offset = (i + 6) % names.length;
        for (const key of names.slice(offset).concat(names.slice(0, offset))) {
          const v = await workers[key].page.evaluate((count) => window.batch(count), n);
          assert(v > 0);
          if (i >= 0) samples[key].push(v);
        }
      }
      const changes = Object.values(samples).map(
        (s) => (median(s) / median(samples.base) - 1) * 100,
      );
      console.log(engine, label, ...changes.map((v) => v.toFixed(1) + '%'));
    }
    for (const k of names) workers[k].check();
  } finally {
    await browser.close();
  }
}
await writeFile(file, JSON.stringify(data, null, 2) + '\n');
