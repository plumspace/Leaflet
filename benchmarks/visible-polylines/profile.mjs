import { chromium } from 'playwright';
import { openMap } from './pages.mjs';

const browser = await chromium.launch();
try {
  const { page, check } = await openMap(browser, process.argv[2]);
  const data = await page.evaluate(() => {
    const { init, latlngs } = window.fixture;
    const cases = [];
    for (const renderer of ['SVG', 'Canvas']) {
      for (const zoom of [0, 1]) {
        init({ renderer, zoom });
        const { map, line, r, pan } = window.example;
        let visits = 0;
        const counts = {};
        // Observe only, without modifying the module or the benchmark workers.
        for (const key of ['_clipPoints', '_simplifyPoints', '_updatePath', '_update']) {
          const original = line[key];
          counts[key] = { ms: 0, calls: 0 };
          line[key] = function (...args) {
            if (key === '_clipPoints' && r._bounds.contains(this._rawPxBounds)) visits++;
            const t = performance.now();
            const result = original.apply(this, args);
            counts[key].ms += performance.now() - t;
            counts[key].calls++;
            return result;
          };
        }
        for (let i = 0; i < 16; i++) pan();
        visits = 0;
        for (const k in counts) counts[k] = { ms: 0, calls: 0 };
        const t = performance.now();
        for (let i = 0; i < 100; i++) pan();
        const total = performance.now() - t;
        cases.push({
          renderer,
          zoom: map.getZoom(),
          total,
          visits,
          counts,
          parts: line._parts.length,
          points: line._parts.reduce((s, p) => s + p.length, 0),
          ringLengths: line._rings.map((p) => p.length),
        });
      }
    }
    return { points: latlngs.length, cases };
  });
  check();
  console.log(JSON.stringify({ browser: browser.version(), ...data }, null, 2));
} finally {
  await browser.close();
}
