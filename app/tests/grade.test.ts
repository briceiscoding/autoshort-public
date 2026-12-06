// Caption limits that follow the caption size, and the colour grade of a video.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {defaultTheme} from '../src/model/loadTheme';
import {PlanSchema, parsePlan} from '../src/model/plan';
import {captionLimits, resolveTheme, type Theme} from '../src/model/theme';
import {GRADE_PRESETS, gradeActive} from '../src/composition/grade';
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
