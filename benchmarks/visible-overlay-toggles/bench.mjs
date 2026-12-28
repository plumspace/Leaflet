import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {launch, openMap, scenarios, verify, fixture} from './lab.mjs';

const [base, patch, file, engine = 'chromium', pairs = '16'] = process.argv.slice(2);
if (!file || !Number.isInteger(+pairs) || +pairs < 2 || +pairs % 2) {
	throw new Error('Usage: node bench.mjs base-checkout patch-checkout result.json [chromium|firefox|webkit] [even pair count]');
}
assert.equal(fixture(base), fixture(patch));
const {browser, environment} = await launch(base, engine);
const roots = {base, patch};
const report = {environment, scenarios, checks: {}, trials: [], retained: []};

async function withMap(side, callback) {
	const {page, context, errors} = await openMap(browser, roots[side]);
	try {
		const result = await callback(page);
		assert.deepEqual(errors, []);
		return result;
	} finally {
		await context.close();
	}
}

async function checkAll(page) {
	const checks = {};
	for (const spec of scenarios) checks[spec.id] = await verify(page, spec);
	return checks;
}

async function measure(page, offset) {
	const values = {};
	for (let i = 0; i < scenarios.length; i++) {
		const spec = scenarios[(offset + i) % scenarios.length];
		values[spec.id] = await page.evaluate(spec => {
			const {setup, time} = window.run;
			setup(spec);
			time(Math.max(3, Math.ceil(spec.reps / 2)));
			// New map and overlays, same code and browser process. setup only times the
			// control constructor, addTo and layout. Warm the actual group before sampling.
			const setupMs = setup(spec);
			time(2);
			const cycleMs = time(spec.reps);
			return {setupMs, cycleMs};
		}, spec);
	}
	return values;
}

async function retained(page) {
	const session = await page.context().newCDPSession(page);
	async function snapshot() {
		await session.send('HeapProfiler.collectGarbage');
		const {nodes, jsEventListeners} = await session.send('Memory.getDOMCounters');
		const {usedSize} = await session.send('Runtime.getHeapUsage');
		return {nodes, jsEventListeners, usedSize};
	}
	const spec = scenarios.find(s => s.id === 'group-52');
	await page.evaluate(spec => { window.run.setup(spec); window.run.time(4); }, spec);
	const before = await snapshot();
	await page.evaluate(() => window.run.time(24));
	return {before, after: await snapshot()};
}

try {
	for (const side of ['base', 'patch']) report.checks[side] = await withMap(side, checkAll);
	for (const {id} of scenarios) {
		assert.equal(report.checks.base[id].outputSHA256, report.checks.patch[id].outputSHA256, id);
	}
	for (let i = 0; i < +pairs; i++) {
		const order = i % 2 === 0 ? ['base', 'patch'] : ['patch', 'base'];
		const row = {pair: i + 1, order, offset: i % scenarios.length};
		for (const side of order) row[side] = await withMap(side, page => measure(page, row.offset));
		report.trials.push(row);
		console.log('pair', i + 1, order.join('/'), 'group-52 ms', ...['base','patch'].map(s => row[s]['group-52'].cycleMs.toFixed(2)));
	}
	if (engine === 'chromium') {
		for (let i = 0; i < 6; i++) {
			const row = {};
			for (const side of i % 2 ? ['patch', 'base'] : ['base', 'patch']) row[side] = await withMap(side, retained);
			report.retained.push(row);
		}
	}
	writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
} finally {
	await browser.close();
}
