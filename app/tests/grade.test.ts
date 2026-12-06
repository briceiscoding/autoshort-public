// Caption limits that follow the caption size, and the colour grade of a video.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {defaultTheme} from '../src/model/loadTheme';
import {PlanSchema, parsePlan} from '../src/model/plan';
import {captionLimits, resolveTheme, type Theme} from '../src/model/theme';
import {DEFAULT_GRADE, GRADE_PRESETS, NEUTRAL_CORRECTION, balanceFromGains, correctionGains, gradeActive, toneCurve} from '../src/composition/grade';
import {estimateCorrection, measureFrame} from '../src/ui/autoEnhance';
import * as ops from '../src/ui/ops';

const plan = parsePlan(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures/sample/plan.json'), 'utf-8')));
const withCaption = (size: number, baseSize?: number): Theme => ({
	...defaultTheme,
	captions: {...defaultTheme.captions, maxWords: 3, maxLineChars: 18, baseSize},
	textStyles: {...defaultTheme.textStyles, caption: {...defaultTheme.textStyles.caption, size}},
});

describe('caption limits', () => {
	it('stay as given without a base size', () => {
		expect(captionLimits(withCaption(40))).toEqual({maxWords: 3, maxChars: 18});
	});
	it('grow when the font shrinks and shrink when it grows', () => {
		expect(captionLimits(withCaption(66, 66))).toEqual({maxWords: 3, maxChars: 18});
		expect(captionLimits(withCaption(50, 66))).toEqual({maxWords: 4, maxChars: 24});
		expect(captionLimits(withCaption(33, 66))).toEqual({maxWords: 6, maxChars: 36});
		expect(captionLimits(withCaption(99, 66))).toEqual({maxWords: 2, maxChars: 12});
	});
	it('never go under the minimum of words', () => {
		expect(captionLimits(withCaption(300, 66)).maxWords).toBeGreaterThanOrEqual(defaultTheme.captions.minWords);
	});
});

describe('colour grade', () => {
	it('is stored per video and goes back to the default', () => {
		const graded = ops.setVideoGrade(plan, {preset: 'cinematic', intensity: 0.7, brightness: 0.1});
		expect(PlanSchema.safeParse(graded).success).toBe(true);
		expect(resolveTheme(defaultTheme, graded.themeOverrides).grade).toEqual({preset: 'cinematic', intensity: 0.7, brightness: 0.1});
		const back = ops.setVideoGrade(graded, undefined);
		expect(back.themeOverrides?.grade).toBeUndefined();
	});
	it('applies a filter only when it changes something', () => {
		expect(gradeActive(undefined)).toBe(false);
		expect(gradeActive({preset: 'none', intensity: 1, brightness: 0})).toBe(false);
		expect(gradeActive({preset: 'cinematic', intensity: 0, brightness: 0})).toBe(false);
		expect(gradeActive({preset: 'cinematic', intensity: 0.5, brightness: 0})).toBe(true);
		expect(gradeActive({preset: 'none', intensity: 1, brightness: 0.2})).toBe(true);
	});
	it('presets keep curves in 0..1 and start with "none"', () => {
		expect(Object.keys(GRADE_PRESETS)[0]).toBe('none');
		for (const p of Object.values(GRADE_PRESETS)) for (const v of [...p.r, ...p.g, ...p.b]) expect(v >= 0 && v <= 1).toBe(true);
	});
});

describe('correction', () => {
	const frame = (r: number, g: number, b: number, w = 40, h = 40, face?: {r: number; g: number; b: number}) => {
		const data = new Uint8ClampedArray(w * h * 4);
		for (let y = 0; y < h; y++)
			for (let x = 0; x < w; x++) {
				const i = (y * w + x) * 4;
				const inFace = face && x >= 10 && x < 30 && y >= 10 && y < 30;
				const c = inFace ? face! : {r, g, b};
				[data[i], data[i + 1], data[i + 2], data[i + 3]] = [c.r, c.g, c.b, 255];
			}
		return measureFrame(data, w, h, face ? [10, 10, 20, 20] : null);
	};

	it('keeps black and white in place and lifts or lowers the right part of the range', () => {
		const c = {contrast: 0.5, highlights: -0.5, shadows: 0.5};
		expect(toneCurve(c, 0)).toBe(0);
		expect(toneCurve(c, 1)).toBe(1);
		expect(toneCurve({contrast: 0, highlights: 0, shadows: 0.5}, 0.25)).toBeGreaterThan(0.25);
		expect(toneCurve({contrast: 0, highlights: -0.5, shadows: 0}, 0.8)).toBeLessThan(0.8);
		expect(toneCurve({contrast: 0.5, highlights: 0, shadows: 0}, 0.25)).toBeLessThan(0.25);
	});

	it('white balance gains come back from temperature and tint', () => {
		const {temperature, tint} = balanceFromGains(1.06, 0.94);
		expect(temperature).toBeGreaterThan(0);
		const [r, g, b] = correctionGains({...NEUTRAL_CORRECTION, temperature, tint});
		expect(r / g).toBeCloseTo(1.06, 1);
		expect(b / g).toBeCloseTo(0.94, 1);
	});

	it('a bluish grey room gets warmer, a neutral one is left alone', () => {
		expect(estimateCorrection([frame(150, 160, 185)]).temperature).toBeGreaterThan(0.2);
		const neutral = estimateCorrection([frame(150, 150, 150)]);
		expect(neutral.temperature).toBe(0);
		expect(neutral.tint).toBe(0);
	});

	it('a dark face gets more exposure, a bright one less', () => {
		const dark = estimateCorrection([frame(90, 90, 90, 40, 40, {r: 90, g: 70, b: 60})]);
		const bright = estimateCorrection([frame(200, 200, 200, 40, 40, {r: 235, g: 210, b: 195})]);
		expect(dark.exposure).toBeGreaterThan(0.3);
		expect(bright.exposure).toBeLessThan(0);
		expect(bright.exposure).toBeGreaterThanOrEqual(-0.8);
	});

	it('a grade with only a neutral correction applies no filter', () => {
		expect(gradeActive({...DEFAULT_GRADE, correction: NEUTRAL_CORRECTION})).toBe(false);
		expect(gradeActive({...DEFAULT_GRADE, correction: {...NEUTRAL_CORRECTION, exposure: 0.2}})).toBe(true);
		expect(gradeActive({...DEFAULT_GRADE, correction: {...NEUTRAL_CORRECTION, exposure: 0.2, on: false}})).toBe(false);
	});
});

describe('behind the head', () => {
	it('merges what is behind the head into ranges for the speaker cutout', async () => {
		const {behindRanges} = await import('../src/composition/Main');
		const base = {segments: [], assets: [], logos: [], concepts: []} as unknown as Parameters<typeof behindRanges>[0];
		const edl = {
			...base,
			assets: [{id: 'a', mode: 'bg', start: 1, end: 3}, {id: 'b', mode: 'screen', start: 10, end: 12}],
			logos: [{id: 'l', behind: true, start: 2.5, end: 4}],
			concepts: [{id: 'c', behind: true, start: 6, end: 7}, {id: 'd', start: 8, end: 9}],
		} as unknown as Parameters<typeof behindRanges>[0];
		expect(behindRanges(edl)).toEqual([{start: 1, end: 4}, {start: 6, end: 7}]);
	});
});
