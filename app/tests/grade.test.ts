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

describe('face and background (phase 2)', () => {
	it('protects skin tones, not greys, blues or saturated reds', async () => {
		const {skinMask} = await import('../src/composition/grade');
		expect(skinMask(0.85, 0.65, 0.55)).toBeGreaterThan(0.9); // light skin
		expect(skinMask(0.45, 0.3, 0.22)).toBeGreaterThan(0.9); // dark skin
		expect(skinMask(0.5, 0.5, 0.5)).toBe(0); // grey wall
		expect(skinMask(0.2, 0.3, 0.6)).toBe(0); // blue
		expect(skinMask(0.9, 0.1, 0.1)).toBeLessThan(0.05); // saturated red
	});

	it('a studio look keeps the correction and turns the background on', async () => {
		const {SCENES, applyScene, backgroundActive} = await import('../src/composition/grade');
		const correction = {...NEUTRAL_CORRECTION, exposure: 0.2};
		const grade = applyScene({...DEFAULT_GRADE, correction}, SCENES.darktech);
		expect(grade.correction).toEqual(correction);
		expect(backgroundActive(grade)).toBe(true);
		expect(backgroundActive({...grade, background: {...grade.background!, on: false}})).toBe(false);
		expect(GradeSchemaParse(grade)).toBe(true);
	});

	it('smooths the face track and fades where the face is lost', async () => {
		const {smoothFaceAt} = await import('../src/model/analysis');
		const samples = [0, 0.5, 1, 1.5, 2].map((t) => ({t, box: [t === 1 ? 140 : 100, 100, 200, 200] as [number, number, number, number]}));
		const crop = {x: 0, y: 0, height: 1920};
		const at1 = smoothFaceAt({interval: 0.5, samples}, 1, crop, 1920)!;
		expect(at1.box[0]).toBeGreaterThan(100);
		expect(at1.box[0]).toBeLessThan(130); // a 40 px jump is smoothed
		expect(at1.presence).toBe(1);
		const lost = smoothFaceAt({interval: 0.5, samples: samples.map((s) => (s.t >= 1 ? {...s, box: null} : s))}, 1.2, crop, 1920)!;
		expect(lost.presence).toBeLessThan(0.5);
		expect(smoothFaceAt({interval: 0.5, samples}, 9, crop, 1920)).toBeNull();
	});

	it('treats the background only on segments a background cutout covers whole', async () => {
		const {backgroundPieces} = await import('../src/composition/Main');
		const edl = {
			segments: [
				{id: 's1', srcStart: 0, outStart: 0, outEnd: 2},
				{id: 's2', srcStart: 5, outStart: 2, outEnd: 4},
			],
		} as unknown as Parameters<typeof backgroundPieces>[0];
		const mattes = [
			{file: 'a.webm', start: 0, end: 2.5, kind: 'background' as const},
			{file: 'b.webm', start: 5, end: 6, kind: 'background' as const},
			{file: 'c.webm', start: 4.5, end: 8},
		];
		expect(backgroundPieces(edl, mattes).map((p) => [p.segment.id, p.matte.file, p.offset])).toEqual([['s1', 'a.webm', 0]]);
	});
});

const GradeSchemaParse = (grade: unknown): boolean => {
	const theme = resolveTheme(defaultTheme, {grade});
	return theme.grade !== undefined;
};

describe('cleaned video (phase 3)', () => {
	it('names its settings like the job (server/tests/test_clean_rush.py)', async () => {
		const {cleanKey} = await import('../src/model/theme');
		expect(cleanKey({on: true, denoise: 0.5, sharpen: 0.29, lut: 'luts/teal-orange.cube', lutStrength: 0.7})).toBe(
			'denoise=0.50;sharpen=0.29;lut=luts/teal-orange.cube;lutStrength=0.70',
		);
		expect(cleanKey({on: true, denoise: 0.2, sharpen: 0, lut: 'luts/x.cube', lutStrength: 0})).toBe('denoise=0.20;sharpen=0.00;lut=;lutStrength=0.00');
		expect(cleanKey({on: false, denoise: 1, sharpen: 1, lutStrength: 1})).toBeNull();
		expect(cleanKey({on: true, denoise: 0, sharpen: 0, lutStrength: 1})).toBeNull();
		expect(cleanKey(undefined)).toBeNull();
	});

	it('plays the cleaned video of the current settings and the cutouts made from it', async () => {
		const {activeClean, activeMattes} = await import('../src/ui/prepared');
		const clean = {on: true, denoise: 0.5, sharpen: 0, lutStrength: 1};
		const key = 'denoise=0.50;sharpen=0.00;lut=;lutStrength=0.00';
		const prepared = {
			clean: [{file: 'data/cache/clean/a.mp4', key}],
			mattes: [
				{file: 'raw.webm', start: 0, end: 5},
				{file: 'cleaned.webm', start: 0, end: 5, clean: key},
			],
		};
		const grade = {...DEFAULT_GRADE, clean};
		expect(activeClean(prepared, grade)?.file).toBe('data/cache/clean/a.mp4');
		expect(activeMattes(prepared, grade).map((m) => m.file)).toEqual(['cleaned.webm']);
		// Other settings: not computed yet, the rush and its own cutouts.
		const other = {...DEFAULT_GRADE, clean: {...clean, denoise: 0.8}};
		expect(activeClean(prepared, other)).toBeNull();
		expect(activeMattes(prepared, other).map((m) => m.file)).toEqual(['raw.webm']);
	});
});
