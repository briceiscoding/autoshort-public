// Concepts behind the head (theme concepts.behindHead): which ones, their size and their place over the head; and the
// network of a short (subscribe / follow reminder).
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {defaultTheme} from '../src/model/loadTheme';
import {buildEdl, effectiveBehind} from '../src/edl/buildEdl';
import {HEAD_ABOVE_FACE, headOver} from '../src/composition/headAnchor';
import {networkOf, parsePlan} from '../src/model/plan';
import type {Theme} from '../src/model/theme';

const plan = parsePlan(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures/sample/plan.json'), 'utf-8')));
const behindTheme = (on: boolean | undefined): Theme => ({...defaultTheme, concepts: {...defaultTheme.concepts, behindHead: on, behindScale: 1.2}});

describe('concepts behind the head', () => {
	it('follow the theme unless marked', () => {
		expect(effectiveBehind({}, behindTheme(true))).toBe(true);
		expect(effectiveBehind({behind: false}, behindTheme(true))).toBe(false);
		expect(effectiveBehind({}, behindTheme(undefined))).toBe(false);
		expect(effectiveBehind({behind: true}, behindTheme(false))).toBe(true);
	});

	it('are drawn larger and placed over the head, unless placed or sized by hand', () => {
		const theme = behindTheme(true);
		const at = plan.spans.find((x) => x.keep)!.start;
		const [a, b, c] = ['un', 'deux', 'trois'].map((text, i) => ({id: `c${i}`, text, start: at + i * 0.5, end: at + i * 0.5 + 0.4}));
		const edited = {...plan, concepts: [a, {...b, behind: false}, {...c, style: {y: 300, size: 90}}]};
		const [ea, eb, ec] = buildEdl(edited, theme).concepts;
		expect(ea).toMatchObject({behind: true, overHead: true});
		expect(ea.style.size).toBe(Math.round(theme.textStyles.concept.size * 1.2));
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

describe('network of a short', () => {
	it('is YouTube by default and always for long videos', () => {
		expect(networkOf({output: undefined} as never)).toBe('youtube');
		expect(networkOf({output: {network: 'tiktok'}} as never)).toBe('tiktok');
		expect(networkOf({output: {format: 'landscape', network: 'instagram'}} as never)).toBe('youtube');
	});
});
