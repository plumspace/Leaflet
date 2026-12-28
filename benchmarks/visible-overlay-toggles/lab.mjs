import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import os from 'node:os';

export const scenarios = [
	{id: 'one', count: 1, single: true, reps: 30},
	{id: 'group-4', count: 4, reps: 15},
	{id: 'one-of-52', count: 52, selected: 1, single: true, reps: 15},
	{id: 'group-52', count: 52, reps: 2},
	{id: 'with-base-52', count: 52, base: true, reps: 2},
	{id: 'collapsed-52', count: 52, hidden: true, reps: 5},
	{id: 'empty-100', count: 100, empty: true, reps: 1}
];

const origin = 'http://map.invalid';
export const digest = data => createHash('sha256').update(data).digest('hex');
const source = (root, path) => readFileSync(resolve(root, path), 'utf8');
export const fixture = root => source(root, 'docs/examples/choropleth/us-states.js');
const html = '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/src/leaflet.css">' +
	'<div id="map" style="width:960px;height:600px"></div><script type="module" src="/map.mjs"></script>';

export async function launch(root, engine = 'chromium') {
	const require = createRequire(resolve(root, 'package.json'));
	const browser = await require('playwright')[engine].launch({headless: true});
	const environment = {
		os: os.platform(), release: os.release(), arch: os.arch(), cpu: os.cpus()[0].model.trim(),
		logicalCpus: os.cpus().length, ramGiB: Math.round(os.totalmem() / 2 ** 30), node: process.version,
		playwright: require('playwright/package.json').version, engine, version: browser.version(),
		leaflet: require('./package.json').version, fixtureSHA256: digest(fixture(root))
	};
	return {browser, environment};
}

export async function openMap(browser, root) {
	const context = await browser.newContext({
		// Firefox checks offline status before interception. All routes below are fulfilled locally or aborted.
		viewport: {width: 1280, height: 720}, serviceWorkers: 'block', offline: browser.browserType().name() !== 'firefox'
	});
	await context.route('**/*', route => {
		const {origin: host, pathname: path} = new URL(route.request().url());
		if (host !== origin) return route.abort();
		if (path === '/') return route.fulfill({contentType: 'text/html', body: html});
		if (path === '/states.json') {
			const json = fixture(root).replace(/^const statesData\s*=\s*/, '').replace(/;\s*$/, '');
			return route.fulfill({json: JSON.parse(json).features});
		}
		if (path === '/map.mjs') {
			return route.fulfill({contentType: 'text/javascript', body: readFileSync(new URL('./map.mjs', import.meta.url))});
		}
		if (/^\/src\/(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(js|css)$/.test(path)) {
			const contentType = path.endsWith('.js') ? 'text/javascript' : 'text/css';
			return route.fulfill({contentType, body: source(root, path.slice(1))});
		}
		return route.abort();
	});
	const page = await context.newPage();
	const errors = [];
	page.on('pageerror', e => errors.push(e.message));
	page.on('requestfailed', req => errors.push(new URL(req.url()).pathname + ' ' + req.failure().errorText));
	await page.goto(origin);
	await page.waitForFunction(() => !!window.run, null, {timeout: 5000}).catch(() => {
		throw new Error('Fixture did not load. ' + errors.join(', '));
	});
	return {page, context, errors};
}

export async function verify(page, spec) {
	const {added, removed, total, output} = await page.evaluate(spec => {
		window.run.setup(spec);
		return window.run.check();
	}, spec);
	return {
		inputsBuiltOnAdd: added, inputsBuiltOnRemove: removed, inputsBuiltIncludingExpand: total,
		eventCount: output.events.length, visiblePaths: output.visible.paths.length,
		outputSHA256: digest(JSON.stringify(output))
	};
}
