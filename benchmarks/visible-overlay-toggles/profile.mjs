import {writeFileSync} from 'node:fs';
import {launch, openMap, scenarios, verify} from './lab.mjs';

const [root, file] = process.argv.slice(2);
if (!file) throw new Error('Usage: node profile.mjs checkout output.json');
const {browser, environment} = await launch(root);
const results = {environment, checks: {}, samples: {}};

try {
	const {page, context, errors} = await openMap(browser, root);
	for (const spec of scenarios) {
		results.checks[spec.id] = await verify(page, spec);
		console.log(spec.id, results.checks[spec.id].inputsBuiltOnAdd, results.checks[spec.id].visiblePaths);
	}
	const spec = scenarios.find(s => s.id === 'group-52');
	await page.evaluate(spec => { window.run.setup(spec); window.run.time(3); }, spec);
	const session = await context.newCDPSession(page);
	await session.send('Profiler.enable');
	await session.send('Profiler.setSamplingInterval', {interval: 500});
	await session.send('Profiler.start');
	const cycles = 40;
	const ms = await page.evaluate(n => window.run.time(n), cycles);
	const {profile} = await session.send('Profiler.stop');
	const callers = new Map();
	for (const n of profile.nodes) for (const c of n.children || []) callers.set(c, n.id);
	const names = new Map(profile.nodes.map(({id, callFrame: f}) => [id,
		(f.url.endsWith('/src/control/LayersControl.js') ? 'LayersControl.' : '') + (f.functionName || '(anonymous)')]));
	const inFrame = name => profile.samples.filter(id => {
		for (let i = id; i; i = callers.get(i)) if (names.get(i) === name) return true;
		return false;
	}).length;
	results.samples = {
		scenario: spec.id, cycles, msPerCycleInstrumented: ms, intervalUs: 500,
		total: profile.samples.length,
		inclusive: Object.fromEntries(['LayersControl._onLayerChange', 'LayersControl._update',
			'LayersControl._addItem', 'LayersControl._checkDisabledLayers', 'flush',
			'(garbage collector)'].map(fn => [fn, inFrame(fn)])),
		topSelf: Object.entries(profile.samples.reduce((counts, id) => {
			const label = names.get(id);
			counts[label] = (counts[label] || 0) + 1;
			return counts;
		}, Object.create(null))).sort((a, b) => b[1] - a[1]).slice(0, 12)
	};
	console.log(results.samples);
	if (errors.length) throw new Error(errors.join(', '));
	await context.close();
	writeFileSync(file, JSON.stringify(results, null, 2) + '\n');
} finally {
	await browser.close();
}
