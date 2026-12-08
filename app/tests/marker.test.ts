// Marker style of the diagrams: the waving grid, rounded boxes and curved arrows.
import {describe, expect, it} from 'vitest';
import {curvedArrowPath, gridWave, roundedRectPath, wavyGrid} from '../src/composition/diagrams/primitives';

describe('marker diagrams', () => {
	it('waves the grid a few px, slowly', () => {
		for (const [x, y] of [[0, 0], [300, 700], [1080, 1920]]) {
			const [dx, dy] = gridWave(x, y, 3.2);
			expect(Math.abs(dx)).toBeLessThanOrEqual(13.5);
			expect(Math.abs(dy)).toBeLessThanOrEqual(13.5);
			// One frame later (30 fps) the grid has moved less than half a pixel: a sway, not a shake.
			const [ex, ey] = gridWave(x, y, 3.2 + 1 / 30);
			expect(Math.hypot(ex - dx, ey - dy)).toBeLessThan(0.5);
		}
	});

	it('draws one path per grid line, past the edges', () => {
		const paths = wavyGrid(1080, 1920, 96, 0);
		expect(paths.length).toBe(Math.floor(1080 / 96) + 1 + Math.floor(1920 / 96) + 1);
		expect(paths.every((d) => d.startsWith('M'))).toBe(true);
	});

	it('rounds the corners, never past half the box', () => {
		expect(roundedRectPath(0, 0, 100, 40, 30)).toContain('Q100 0 100 20');
		expect(roundedRectPath(10, 10, 200, 100, 20)).toMatch(/^M30 10 L190 10 Q210 10 210 30/);
	});

	it('bends the arrow and ends it on its tip', () => {
		const d = curvedArrowPath([0, 0], [0, 100], 26);
		expect(d).toMatch(/^M0 0 Q-12 50 0 100/);
		expect(d.match(/M/g)?.length).toBe(2);
		expect(curvedArrowPath([0, 0], [100, 0], 26, true).match(/M/g)?.length).toBe(3);
	});
});
