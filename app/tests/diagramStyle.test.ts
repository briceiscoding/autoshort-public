// Diagrams tab of Styles: look, font and sounds of one video, as theme overrides.
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import {defaultTheme} from '../src/model/loadTheme';
import {parsePlan} from '../src/model/plan';
import {resolveTheme} from '../src/model/theme';
import {clearVideoDiagram, hasVideoDiagram, setVideoDiagram} from '../src/ui/ops';

const plan = parsePlan(JSON.parse(readFileSync(resolve(import.meta.dirname, '../../fixtures/sample/plan.json'), 'utf-8')));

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
		expect(theme.sfx.diagramOpen).toBeNull();
		expect(theme.sfx.diagramElement).toBe('pop.mp3');
		expect(hasVideoDiagram(set)).toBe(true);

		const cleared = clearVideoDiagram(set);
		expect(hasVideoDiagram(cleared)).toBe(false);
		expect(cleared.themeOverrides).toEqual(plan.themeOverrides);
	});

	it('replaces the older per-video rule and keeps the other overrides', () => {
		const older = {...plan, sfxRules: {diagramOpen: 'whoosh.wav', zoom: 'whoosh.wav'}, themeOverrides: {grade: {preset: 'warm'}, sfx: {zoom: null}}};
		const cleared = clearVideoDiagram(setVideoDiagram(older, {sfx: {diagramOpen: null}}));
		expect(cleared.sfxRules).toEqual({zoom: 'whoosh.wav'});
		expect(cleared.themeOverrides).toEqual({grade: {preset: 'warm'}, sfx: {zoom: null}});
	});
});
