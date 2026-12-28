// Executed inside a browser against Leaflet's unbundled ES modules.
import {GeoJSON, LayerGroup, LayersControl, LeafletMap} from '/src/Leaflet.js';

const states = await (await fetch('/states.json')).json();
if (states.length !== 52) throw new Error('Expected all 52 features from the choropleth example');

let map, control, overlays, group, scenario;
const container = document.querySelector('#map');
const flush = () => container.querySelector('.leaflet-control-layers').offsetHeight;

function setup(spec) {
	if (map) map.remove();
	scenario = spec;
	map = new LeafletMap(container, {zoomControl: false, attributionControl: false}).setView([38, -96], 4);
	overlays = spec.empty
		? Object.fromEntries(Array.from({length: spec.count}, (_, i) => [`Overlay ${i + 1}`, new LayerGroup()]))
		: Object.fromEntries(states.slice(0, spec.count).map(f => [f.properties.name, new GeoJSON(f)]));
	const selected = Object.values(overlays).slice(0, spec.selected ?? spec.count);
	group = spec.single ? selected[0] : new LayerGroup(selected);
	const bases = spec.base ? {Base: new LayerGroup().addTo(map)} : {};
	const start = performance.now();
	control = new LayersControl(bases, overlays, {collapsed: !!spec.hidden}).addTo(map);
	flush();
	return performance.now() - start;
}

function show() {
	group.addTo(map);
	flush();
}

function hide() {
	group.remove();
	flush();
}

// A cycle is two distinct API operations, each with a forced layout. No wait for paint.
function time(reps) {
	const start = performance.now();
	for (let i = 0; i < reps; i++) {
		show();
		hide();
	}
	return (performance.now() - start) / reps;
}

function check() {
	const names = Object.keys(overlays);
	const events = [];
	map.on('overlayadd overlayremove', e => events.push([e.type, e.name, overlays[e.name] === e.layer]));
	let built = 0;
	const original = control._addItem;
	control._addItem = function (entry) {
		built++;
		return original.call(this, entry);
	};
	function snapshot(on) {
		const expected = names.map((name, i) => [name, on && i < (scenario.selected ?? names.length)]);
		const membership = names.map(name => [name, map.hasLayer(overlays[name])]);
		const boxes = Array.from(container.querySelectorAll('.leaflet-control-layers-overlays input'), el =>
			[el.closest('label').textContent.trim(), el.checked, el.defaultChecked, el.disabled]);
		if (JSON.stringify(expected) !== JSON.stringify(membership)) throw new Error('Map membership');
		if (JSON.stringify(expected.map(([n, v]) => [n, v, v, false])) !== JSON.stringify(boxes)) {
			throw new Error('Label order, checked state, default or disabled flag');
		}
		const paths = [...container.querySelectorAll('.leaflet-overlay-pane path')].map(el => el.getAttribute('d'));
		const radios = Array.from(container.querySelectorAll('.leaflet-control-layers-base input'), el =>
			[el.checked, el.defaultChecked, el.disabled]);
		if (JSON.stringify(radios) !== JSON.stringify(scenario.base ? [[true, true, false]] : [])) {
			throw new Error('Base radio state');
		}
		return {membership, boxes, radios, paths};
	}
	show();
	const added = built;
	if (scenario.hidden) control.expand();
	const visible = snapshot(true);
	if (scenario.hidden) control.collapse();
	const beforeHide = built;
	hide();
	const removed = built - beforeHide;
	if (scenario.hidden) control.expand();
	const cleared = snapshot(false);
	const expectedEvents = ['overlayadd', 'overlayremove'].flatMap(type =>
		names.slice(0, scenario.selected ?? names.length).map(n => [type, n, true]));
	if (JSON.stringify(events) !== JSON.stringify(expectedEvents)) throw new Error('Wrong event sequence');
	return {added, removed, total: built, output: {events, visible, cleared}};
}

window.run = {setup, time, check};
