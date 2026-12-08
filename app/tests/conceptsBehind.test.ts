// Concepts behind the head (theme concepts.behindHead): which ones, their size and their place over the head; and the
// network of a short (subscribe / follow reminder).
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {defaultTheme} from '../src/model/loadTheme';
import {buildEdl, effectiveBehind} from '../src/edl/buildEdl';
import {HEAD_ABOVE_FACE, headOver} from '../src/composition/headAnchor';
import {networkOf, parsePlan, type Plan} from '../src/model/plan';
import {resolveTheme, type Theme} from '../src/model/theme';
import {cutoutCovers} from '../src/composition/Main';
import * as ops from '../src/ui/ops';

const plan = parsePlan(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures/sample/plan.json'), 'utf-8')));
const behindTheme = (on: boolean | undefined): Theme => ({...defaultTheme, concepts: {...defaultTheme.concepts, behindHead: on, behindScale: 1.2}});

describe('concepts behind the head', () => {
	it('follow the theme unless marked', () => {
		expect(effectiveBehind({}, behindTheme(true))).toBe(true);
		expect(effectiveBehind({behind: false}, behindTheme(true))).toBe(false);
		expect(effectiveBehind({}, behindTheme(undefined))).toBe(false);
		expect(effectiveBehind({behind: true}, behindTheme(false))).toBe(true);
	});

	it('are placed over the head, unless placed by hand (their size stays the style one, scaled when drawn)', () => {
		const theme = behindTheme(true);
		const at = plan.spans.find((x) => x.keep)!.start;
		const [a, b, c] = ['un', 'deux', 'trois'].map((text, i) => ({id: `c${i}`, text, start: at + i * 0.5, end: at + i * 0.5 + 0.4}));
		const edited = {...plan, concepts: [a, {...b, behind: false}, {...c, style: {y: 300, size: 90}}]};
		const [ea, eb, ec] = buildEdl(edited, theme).concepts;
		expect(ea).toMatchObject({behind: true, overHead: true});
		expect(ea.style.size).toBe(theme.textStyles.concept.size);
		expect(eb.behind).toBeUndefined();
		expect(eb.style.size).toBe(theme.textStyles.concept.size);
		expect(ec).toMatchObject({behind: true});
		expect(ec.overHead).toBeUndefined();
		expect(ec.style.size).toBe(90);
	});

	it('sit on the top of the head, zoom included', () => {
		const crop = {x: 0, y: 0, width: 1080, height: 1920, sourceWidth: 1080};
		const face = {samples: Array.from({length: 40}, (_, i) => ({t: i * 0.1, box: [440, 600, 200, 300] as [number, number, number, number]}))};
		const segments = [{id: 's', srcStart: 0, outStart: 0, outEnd: 4, zoom: false}] as never;
		const canvas = {width: 1080, height: 1920};
		const zoom = {originY: 600, scale: 1.5};
		const head = headOver({segments, crop}, face as never, {start: 1, end: 2}, canvas, zoom)!;
		expect(head.x).toBeCloseTo(540);
		expect(head.top).toBeCloseTo(600 - HEAD_ABOVE_FACE * 300);
		const zoomed = headOver({segments: [{id: 's', srcStart: 0, outStart: 0, outEnd: 4, zoom: true}] as never, crop}, face as never, {start: 1, end: 2}, canvas, zoom)!;
		expect(zoomed.top).toBeCloseTo(600 - HEAD_ABOVE_FACE * 450);
		expect(headOver({segments, crop}, {samples: []} as never, {start: 1, end: 2}, canvas, zoom)).toBeNull();
	});
});

describe('apply a concept look to all', () => {
	it('keeps the place of the concept moved by hand when concepts go over the head', () => {
		const at = plan.spans.find((x) => x.keep)!.start;
		const withConcepts = {...plan, concepts: [{id: 'a', text: 'un', start: at, end: at + 1, style: {color: '#FF0000', y: 300, size: 150}}, {id: 'b', text: 'deux', start: at + 2, end: at + 3}]};
		const kept = ops.applyConceptStyleToAll(withConcepts, 'a', true);
		expect(kept.concepts.map((c) => c.style)).toEqual([{y: 300}, undefined]);
		const look = resolveTheme(behindTheme(true), kept.themeOverrides).textStyles.concept;
		expect([look.color, look.size]).toEqual(['#FF0000', 150]);
		const moved = ops.applyConceptStyleToAll(withConcepts, 'a');
		expect(moved.concepts.every((c) => !c.style)).toBe(true);
		expect(resolveTheme(defaultTheme, moved.themeOverrides).textStyles.concept.y).toBe(300);
	});
});

describe('cutout coverage', () => {
	it('needs a speaker cutout over every kept segment of the range', () => {
		const segments = [{id: 's1', srcStart: 10, outStart: 0, outEnd: 2}, {id: 's2', srcStart: 20, outStart: 2, outEnd: 4}] as never;
		expect(cutoutCovers({segments}, [{file: 'a', start: 9.5, end: 12.5}], 0.5, 1.5)).toBe(true);
		expect(cutoutCovers({segments}, [{file: 'a', start: 9.5, end: 12.5}], 1.5, 2.5)).toBe(false);
		expect(cutoutCovers({segments}, [{file: 'a', start: 9.5, end: 12.5, kind: 'background'}], 0.5, 1.5)).toBe(false);
	});
});

describe('network of a short', () => {
	it('is YouTube by default and always for long videos', () => {
		expect(networkOf({output: undefined} as never)).toBe('youtube');
		expect(networkOf({output: {network: 'tiktok'}} as never)).toBe('tiktok');
		expect(networkOf({output: {format: 'landscape', network: 'instagram'}} as never)).toBe('youtube');
	});
});

describe('stacked pictures', () => {
	it('stay until the last one added ends, and pile up', () => {
		const at = plan.spans.find((x) => x.keep)!.start;
		const assets = [{id: 'p1', file: 'assets/a.png', kind: 'image' as const, width: 800, height: 600}, {id: 'p2', file: 'assets/b.png', kind: 'image' as const, width: 800, height: 600}];
		let p: Plan = {...plan, assets, cutIns: []};
		p = ops.addCutIn(p, 'p1', 'screen', at, at + 2);
		p = ops.addCutIn(p, 'p2', 'screen', at + 1, at + 3);
		expect(p.cutIns.map((c) => c.end)).toEqual([at + 3, at + 3]);
		const [first, second] = buildEdl(p, defaultTheme).assets;
		expect(first.x).toBeUndefined();
		expect(second.rotate).toBeTruthy();
		expect(second.y).toBeGreaterThan(defaultTheme.screen.centerY);
		expect(second.width).toBeLessThan(defaultTheme.screen.maxWidth);
	});

	it('get timeline lanes of their own', async () => {
		const {lanesOf} = await import('../src/ui/Timeline');
		const lanes = lanesOf([{start: 0, end: 3}, {start: 1, end: 3}, {start: 3, end: 4}, {start: 2, end: 2.5}]);
		expect(lanes.map((l) => l.length)).toEqual([2, 1, 1]);
	});
});
