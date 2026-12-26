import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

// Only local modules and a checked-in fixture. No tile server or map keys.
export async function openMap(browser, dir) {
  const root = resolve(dir);
  const page = await browser.newPage({
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 1,
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(1);
    if (url.origin === 'https://leaflet.test') {
      if (path === '') {
        return route.fulfill({
          contentType: 'text/html',
          body:
            '<!doctype html><meta charset=utf-8><link rel=stylesheet href="/src/leaflet.css">' +
            '<style>body{margin:0}#map{width:960px;height:640px}</style><div id="map"></div>',
        });
      }
      if (
        /^src\/[a-zA-Z0-9_/.-]+\.js$/.test(path) ||
        path === 'debug/vector/route.js' ||
        path === 'src/leaflet.css'
      ) {
        const contentType = path.endsWith('.css') ? 'text/css' : 'text/javascript';
        return route.fulfill({ contentType, body: await readFile(resolve(root, path)) });
      }
    }
    return route.abort();
  });
  await page.goto('https://leaflet.test/');
  await page.evaluate(async () => {
    const L = await import('/src/Leaflet.js');
    const { default: route } = await import('/debug/vector/route.js');
    const latlngs = route.map((p) => new L.LatLng(p[0], p[1]));
    const bounds = new L.LatLngBounds(latlngs);
    const init = ({
      renderer = 'SVG',
      zoom = 0,
      data = latlngs,
      noClip = false,
      smoothFactor = 0.5,
      offset = 0,
    } = {}) => {
      if (window.example) window.example.map.remove();
      const r = new L[renderer]();
      const map = new L.LeafletMap('map', {
        renderer: r,
        attributionControl: false,
        zoomControl: false,
        zoomAnimation: false,
        fadeAnimation: false,
        inertia: false,
      });
      map.fitBounds(bounds, { animate: false });
      if (zoom) map.setZoom(map.getZoom() + zoom, { animate: false });
      if (offset) map.panBy([offset, 0], { animate: false });
      const line = new L.Polyline(data, { renderer: r, noClip, smoothFactor }).addTo(map);
      let sign = 1;
      function pan() {
        map.panBy([16 * sign, 0], { animate: false });
        sign *= -1;
      }
      window.example = { map, line, r, pan };
    };
    window.fixture = { L, latlngs, bounds, init };
  });
  assert.deepEqual(errors, []);
  return { page, check: () => assert.deepEqual(errors, []) };
}
