// Differential checks are separate from the timed runs.
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {launch, openMap, digest} from './lab.mjs';

const [base, patch, file] = process.argv.slice(2);
if (!file) throw new Error('Usage: node compare.mjs base-checkout patch-checkout comparison.json');
const output = {};

async function exercise() {
	const {LeafletMap, LayersControl, LayerGroup, Util} = await import('/src/Leaflet.js');
	const container = document.querySelector('#map');
	const map = new LeafletMap(container, {attributionControl: false, zoomControl: false}).setView([0, 0], 6);
	const [a, b, x, y, z] = Array.from({length: 5}, () => new LayerGroup());
	const all = [a, b, x, y, z];
	const group = new LayerGroup([x, y]);
	const control = new LayersControl({A: a, B: b, C: a}, {'<b>X</b>': x, Y: y, Z: z, X2: x},
		{sortLayers: true}).addTo(map).expand();
	function state() {
		const open = control.getContainer().classList.contains('leaflet-control-layers-expanded');
		const list = Array.from(control.getContainer().querySelectorAll('.leaflet-control-layers-selector'), el =>
			[el.type, el.closest('label').textContent.trim(), el.checked, el.defaultChecked, el.disabled]);
		return [open, list, all.map(l => map.hasLayer(l))];
	}
	const trace = [];
	map.on('overlayadd overlayremove baselayerchange', e => trace.push([e.type, e.name, all.indexOf(e.layer), state()]));
	const toggle = l => map.hasLayer(l) ? map.removeLayer(l) : map.addLayer(l);
	const click = (n) => {
		control.expand();
		const els = control.getContainer().querySelectorAll('.leaflet-control-layers-selector');
		els[n % els.length].click();
	};
	// Deterministic, with the same sequence on both checkouts. Repeated A and X,
	// sorted entries, zoom gates, group changes, clicks, map and list mutations.
	let seed = 63;
	for (let step = 0; step < 512; step++) {
		seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
		const action = (seed >>> 16) % 16;
		if (action < 5) toggle(all[action]);
		else if (action < 8) click(seed);
		else if (action === 8) toggle(group);
		else if (action === 9) control.collapse();
		else if (action === 10) control.expand();
		else if (action === 11) {
			z.options.minZoom = (seed % 2) ? 7 : 3;
			toggle(y);
		} else if (action === 12) {
			map.setZoom(seed % 2 ? 8 : 5, {animate: false});
		} else if (action === 13) {
			control.removeLayer(z);
			control.addOverlay(z, 'Z');
		} else if (action === 14) {
			control.remove().addTo(map).expand();
		} else {
			map.once('overlayadd', () => map.removeLayer(x));
			map.removeLayer(y);
			map.addLayer(y);
		}
		trace.push([step, action, state()]);
	}
	control.remove();
	const single = new LayersControl({A: a}, {X: x}, {collapsed: false}).addTo(map);
	const display = () => [single._baseLayersList.style.display, single._separator.style.display];
	for (const hideSingleBase of [true, false, true]) {
		Util.setOptions(single, {hideSingleBase});
		toggle(x);
		trace.push(['hideSingleBase', hideSingleBase, display()]);
	}
	map.remove();
	return trace;
}

async function keyboard(page) {
	await page.evaluate(async () => {
		const {LeafletMap, LayersControl, LayerGroup} = await import('/src/Leaflet.js');
		const map = new LeafletMap(document.querySelector('#map')).setView([0, 0], 5);
		const a = new LayerGroup(), b = new LayerGroup();
		const control = new LayersControl({}, {A: a, B: b}, {collapsed: false}).addTo(map);
		const field = control.getContainer().querySelector('input');
		field.focus();
		if (field !== document.activeElement) throw new Error('Starting focus missing');
		b.addTo(map);
		window.observe = () => ({
			focused: document.activeElement === field, a: map.hasLayer(a), b: map.hasLayer(b)
		});
	});
	const beforeSpace = await page.evaluate(() => window.observe());
	await page.keyboard.press('Space');
	const afterSpace = await page.evaluate(() => window.observe());
	return {beforeSpace, afterSpace};
}

for (const engine of ['chromium', 'firefox', 'webkit']) {
	const {browser, environment} = await launch(base, engine);
	try {
		let previous;
		const results = output[engine] = {version: environment.version};
		for (const [side, root] of Object.entries({base, patch})) {
			const {page, context, errors} = await openMap(browser, root);
			const trace = await page.evaluate(exercise);
			if (previous) {
				assert.equal(trace.length, previous.length);
				trace.forEach((v, i) => assert.deepEqual(v, previous[i], 'trace entry ' + i));
			}
			previous = trace;
			const focus = await keyboard(page);
			assert.deepEqual(focus.beforeSpace, {focused: side === 'patch', a: false, b: true});
			assert.equal(focus.afterSpace.a, side === 'patch');
			assert.equal(focus.afterSpace.b, true);
			assert.deepEqual(errors, []);
			results[side] = {actions: 512, traceLength: trace.length, digest: digest(JSON.stringify(trace)), focus};
			await context.close();
		}
		console.log(engine, results.patch.traceLength, 'matching records. Focus and Space checked.');
	} finally {
		await browser.close();
	}
}
writeFileSync(file, JSON.stringify(output, null, 2) + '\n');
