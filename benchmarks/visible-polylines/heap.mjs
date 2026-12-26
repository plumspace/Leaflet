import { chromium } from 'playwright';
import { openMap } from './pages.mjs';

// Compare retained JS heap after the same number of pans. GC is forced outside the timed trials.
const browser = await chromium.launch();
try {
  const report = {};
  for (const [key, root] of [
    ['base', process.argv[2]],
    ['patch', process.argv[3]],
  ]) {
    const { page, check } = await openMap(browser, root);
    const session = await page.context().newCDPSession(page);
    await page.evaluate(() => window.fixture.init());
    const readings = [];
    for (let i = 0; i <= 5; i++) {
      await page.evaluate(
        (n) => {
          for (let k = 0; k < n; k++) window.example.pan();
        },
        i === 0 ? 20 : 100,
      );
      await session.send('HeapProfiler.collectGarbage');
      readings.push((await session.send('Runtime.getHeapUsage')).usedSize);
    }
    check();
    report[key] = readings;
    await session.detach();
    await page.close();
  }
  console.log(
    JSON.stringify(
      {
        engine: 'Chromium',
        version: browser.version(),
        units: 'bytes',
        pans: [20, 120, 220, 320, 420, 520],
        retained: report,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
}
