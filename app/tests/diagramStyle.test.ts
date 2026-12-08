// Diagrams tab of Styles: look, font and sounds of one video, as theme overrides.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {buildEdl} from '../src/edl/buildEdl';
import {parsePlan} from '../src/model/plan';
import {resolveTheme} from '../src/model/theme';
import {clearVideoDiagram, hasVideoDiagram, setVideoDiagram} from '../src/ui/ops';
import {defaultTheme} from './referenceTheme';

const plan = parsePlan(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures/short-c/plan.json'), 'utf-8')));
const sounds = (p: typeof plan) => buildEdl(p, resolveTheme(defaultTheme, p.themeOverrides)).sfx.filter((s) => s.reason.startsWith('schema'));

describe('diagram style of one video', () => {
	it('changes the look, the font and the sounds, and goes back to the default', () => {
		const set = setVideoDiagram(
			setVideoDiagram(plan, {diagrams: {grid: 240, style: 'sketch'}, font: {family: 'AS_x', file: 'fonts/x.ttf'}}),
			{sfx: {diagramOpen: null, diagramElement: 'pop.mp3'}},
		);
		const theme = resolveTheme(defaultTheme, set.themeOverrides);
		expect(theme.diagrams.grid).toBe(240);
		expect(theme.diagrams.style).toBe('sketch');
		expect(theme.diagrams.strokeWidth).toBe(defaultTheme.diagrams.strokeWidth);
		expect(theme.fonts.diagram?.file).toBe('fonts/x.ttf');
		expect(theme.fonts.caption).toEqual(defaultTheme.fonts.caption);
		expect(hasVideoDiagram(set)).toBe(true);

		const placed = sounds(set);
		expect(placed.length).toBeGreaterThan(0);
		expect(placed.some((s) => s.reason.includes('opens'))).toBe(false);
		expect(placed.every((s) => s.file === 'pop.mp3')).toBe(true);

		const cleared = clearVideoDiagram(set);
		expect(hasVideoDiagram(cleared)).toBe(false);
		expect(cleared.themeOverrides).toEqual(plan.themeOverrides);
		// The video's own older rule for the opening sound was replaced by the choice made here.
		expect(cleared.sfxRules?.diagramOpen).toBeUndefined();
		expect(cleared.sfxRules?.zoom).toBe('whoosh.wav');
	});

	it('keeps the other overrides of the video', () => {
		const withGrade = {...plan, themeOverrides: {grade: {preset: 'warm'}, sfx: {zoom: null}}};
		const cleared = clearVideoDiagram(setVideoDiagram(withGrade, {sfx: {diagramElement: null}}));
		expect(cleared.themeOverrides).toEqual({grade: {preset: 'warm'}, sfx: {zoom: null}});
	});
});
