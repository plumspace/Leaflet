import { chromium } from 'playwright';
import { openMap } from './pages.mjs';
import assert from 'node:assert/strict';

// V8 instrumentation affects timing. These pages are used for call counts only.
const browser = await chromium.launch();
try {
  const results = {};
  for (const [key, root] of [
    ['base', process.argv[2]],
    ['patch', process.argv[3]],
  ]) {
    const { page, check } = await openMap(browser, root);
    const session = await page.context().newCDPSession(page);
    await session.send('Profiler.enable');
    results[key] = {};
    for (const zoom of [0, 1]) {
      await session.send('Profiler.startPreciseCoverage', { callCount: true, detailed: false });
      const n = await page.evaluate((z) => {
        window.fixture.init({ zoom: z });
        return window.example.line._rings[0].length;
      }, zoom);
      // Exclude initialization and the first render.
      await session.send('Profiler.takePreciseCoverage');
      await page.evaluate(() => {
        for (let i = 0; i < 20; i++) window.example.pan();
      });
      const { result } = await session.send('Profiler.takePreciseCoverage');
      await session.send('Profiler.stopPreciseCoverage');
      const count = (file, fn) =>
        result
          .find((x) => x.url.endsWith('/' + file + '.js'))
          ?.functions.find((f) => f.functionName === fn)?.ranges[0].count ?? 0;
      const pans = count('Polyline', '_clipPoints');
      const clips = count('LineUtil', 'clipSegment');
      assert.equal(pans, 20);
      assert.equal(clips, key === 'patch' && zoom === 0 ? 0 : 20 * (n - 1));
      results[key][zoom === 0 ? 'fit' : 'partial'] = {
        vertices: n,
        updates: pans,
        clipSegment: clips,
      };
    }
    check();
    await session.detach();
    await page.close();
  }
  console.log(JSON.stringify(results, null, 2));
} finally {
  await browser.close();
}
