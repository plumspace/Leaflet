import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';

function median(xs) {
	const s = [...xs].sort((a, b) => a - b);
	return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2;
}
const describe = xs => {
	const m = median(xs);
	const mad = median(xs.map(x => Math.abs(x - m)));
	return `${m.toFixed(3)} ± ${mad.toFixed(3)}`;
};

for (const path of process.argv.slice(2)) {
	const {environment, trials, scenarios, retained, checks} = JSON.parse(readFileSync(path));
	const n = trials.length;
	assert(n % 2 === 0 && n >= 2);
	assert(trials.every(({order}, i) => order.join() === (i % 2 ? 'patch,base' : 'base,patch')));
	console.log(`\n${environment.engine} ${environment.version} · ${n} pairs · median ± MAD, ms`);
	for (const metric of ['cycleMs', 'setupMs']) {
		console.log(`${metric.padEnd(16)}  base             patch            paired Δ         faster / tie / slower`);
		for (const {id} of scenarios) {
			assert.equal(checks.base[id].outputSHA256, checks.patch[id].outputSHA256);
			const base = trials.map(t => t.base[id][metric]);
			const patch = trials.map(t => t.patch[id][metric]);
			const diff = patch.map((x, i) => x - base[i]);
			assert(diff.every(Number.isFinite));
			const wins = [-1, 0, 1].map(sign => diff.filter(d => Math.sign(d) === sign).length);
			console.log([id, ...[base, patch, diff].map(describe)].map(t => t.padEnd(16)).join(' '), wins.join('/'));
		}
	}
	if (retained.length) {
		console.log(`After GC, delta over 24 cycles (${retained.length} fresh contexts per side)`);
		for (const metric of ['nodes', 'jsEventListeners', 'usedSize']) {
			console.log(metric, ...['base', 'patch'].map(s => describe(retained.map(r => r[s].after[metric] - r[s].before[metric]))));
		}
	}
}
