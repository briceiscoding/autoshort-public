// Colour grade of the filmed video (the speaker, cutout included; pictures and texts keep their colours): a preset
// look (curves per channel, saturation, vignette) mixed by intensity, plus a brightness that keeps black and white.
// Drawn with an SVG filter, so the editor preview and the Remotion export (same Chrome engine) look the same.
import React from 'react';
import type {Theme} from '../model/theme';

export type Grade = NonNullable<Theme['grade']>;

// Curves: output level at input 0, 0.25, 0.5, 0.75 and 1, per channel (linear in between).
type Curve = [number, number, number, number, number];
export type GradePreset = {label: string; hint: string; r: Curve; g: Curve; b: Curve; saturation: number; vignette: number};

const ID: Curve = [0, 0.25, 0.5, 0.75, 1];

export const GRADE_PRESETS: Record<string, GradePreset> = {
	none: {label: 'None', hint: 'The video as filmed.', r: ID, g: ID, b: ID, saturation: 1, vignette: 0},
	cinematic: {
		label: 'Cinematic',
		hint: 'Teal shadows, warm skin, a bit of contrast: the film look.',
		r: [0.02, 0.23, 0.52, 0.8, 1],
		g: [0.03, 0.24, 0.5, 0.76, 0.97],
		b: [0.09, 0.29, 0.48, 0.7, 0.9],
		saturation: 1.08,
		vignette: 0.3,
	},
	warm: {
		label: 'Warm film',
		hint: 'Golden, soft and friendly, like late afternoon light.',
		r: [0.04, 0.29, 0.55, 0.79, 1],
		g: [0.03, 0.26, 0.51, 0.76, 0.98],
		b: [0.01, 0.21, 0.44, 0.69, 0.9],
		saturation: 1.05,
		vignette: 0.2,
	},
	cool: {
		label: 'Cool tech',
		hint: 'Clean bluish whites, calm: suits screens and tech topics.',
		r: [0, 0.22, 0.47, 0.73, 0.97],
		g: [0.01, 0.25, 0.5, 0.76, 0.99],
		b: [0.04, 0.3, 0.55, 0.8, 1],
		saturation: 0.95,
		vignette: 0.15,
	},
	punchy: {
		label: 'Punchy',
		hint: 'More contrast and colour: pops on a phone screen.',
		r: [0, 0.2, 0.5, 0.81, 1],
		g: [0, 0.2, 0.5, 0.81, 1],
		b: [0, 0.2, 0.5, 0.81, 1],
		saturation: 1.22,
		vignette: 0.1,
	},
	faded: {
		label: 'Faded matte',
		hint: 'Lifted blacks, soft colours: a vintage film print.',
		r: [0.1, 0.3, 0.52, 0.74, 0.95],
		g: [0.09, 0.29, 0.5, 0.72, 0.93],
		b: [0.11, 0.29, 0.48, 0.7, 0.9],
		saturation: 0.82,
		vignette: 0.2,
	},
	moody: {
		label: 'Moody',
		hint: 'Dark, deep and desaturated, with cold shadows: serious topics.',
		r: [0, 0.17, 0.43, 0.72, 0.95],
		g: [0, 0.18, 0.44, 0.72, 0.95],
		b: [0.03, 0.22, 0.46, 0.72, 0.94],
		saturation: 0.78,
		vignette: 0.4,
	},
	bw: {
		label: 'Black & white',
		hint: 'Contrasted black and white.',
		r: [0, 0.2, 0.5, 0.8, 1],
		g: [0, 0.2, 0.5, 0.8, 1],
		b: [0, 0.2, 0.5, 0.8, 1],
		saturation: 0,
		vignette: 0.3,
	},
};

export const DEFAULT_GRADE: Grade = {preset: 'none', intensity: 1, brightness: 0};

const presetOf = (grade?: Grade | null): GradePreset => GRADE_PRESETS[grade?.preset ?? 'none'] ?? GRADE_PRESETS.none;

// False when the grade changes nothing (no filter at all: the cheapest preview).
export const gradeActive = (grade?: Grade | null): boolean =>
	Boolean(grade) && ((presetOf(grade) !== GRADE_PRESETS.none && grade!.intensity > 0) || Math.abs(grade!.brightness) > 0.001);

const mix = (curve: Curve, k: number) => curve.map((v, i) => +(ID[i] + (v - ID[i]) * k).toFixed(4)).join(' ');

// Saturation as a colour matrix (Rec. 709 weights); unlike feColorMatrix "saturate" it also accepts more than 1.
const saturationMatrix = (s: number): string => {
	const [lr, lg, lb] = [0.2126, 0.7152, 0.0722];
	const rows = [
		[lr * (1 - s) + s, lg * (1 - s), lb * (1 - s)],
		[lr * (1 - s), lg * (1 - s) + s, lb * (1 - s)],
		[lr * (1 - s), lg * (1 - s), lb * (1 - s) + s],
	];
	return [...rows.map((r) => [...r.map((v) => v.toFixed(4)), 0, 0].join(' ')), '0 0 0 1 0'].join(' ');
};

// The SVG filter of a grade, to reference with gradeFilter(id). Render it once next to what it filters.
export const GradeDefs: React.FC<{id: string; grade: Grade; preset?: GradePreset}> = ({id, grade, preset}) => {
	const p = preset ?? presetOf(grade);
	const k = grade.intensity;
	const saturation = 1 + (p.saturation - 1) * k;
	// Brightness as a gamma: black and white stay, the mid tones move (+0.5 = much brighter).
	const exponent = (1 - grade.brightness * 0.8).toFixed(3);
	return (
		<svg width="0" height="0" style={{position: 'absolute'}} aria-hidden>
			<filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
				<feComponentTransfer>
					<feFuncR type="table" tableValues={mix(p.r, k)} />
					<feFuncG type="table" tableValues={mix(p.g, k)} />
					<feFuncB type="table" tableValues={mix(p.b, k)} />
				</feComponentTransfer>
				<feColorMatrix type="matrix" values={saturationMatrix(saturation)} />
				<feComponentTransfer>
					<feFuncR type="gamma" amplitude="1" exponent={exponent} offset="0" />
					<feFuncG type="gamma" amplitude="1" exponent={exponent} offset="0" />
					<feFuncB type="gamma" amplitude="1" exponent={exponent} offset="0" />
				</feComponentTransfer>
			</filter>
		</svg>
	);
};

export const gradeFilter = (id: string): string => `url(#${id})`;

// Darkened corners of the look, over the filmed video only.
export const Vignette: React.FC<{grade: Grade; preset?: GradePreset}> = ({grade, preset}) => {
	const strength = (preset ?? presetOf(grade)).vignette * grade.intensity;
	if (strength <= 0.001) return null;
	return (
		<div
			style={{
				position: 'absolute',
				inset: 0,
				pointerEvents: 'none',
				background: `radial-gradient(ellipse 75% 70% at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,${strength.toFixed(3)}) 100%)`,
			}}
		/>
	);
};
