// Colour grade of the filmed video (the speaker, cutout included; pictures and texts keep their colours):
// 1. correction (white balance, exposure, contrast, highlights, shadows, saturation), filled by Auto Enhance;
// 2. a preset look (curves per channel, saturation, vignette) mixed by intensity;
// 3. a brightness that keeps black and white.
// Drawn with an SVG filter, so the editor preview and the Remotion export (same Chrome engine) look the same.
import React from 'react';
import type {Grade, GradeCorrection} from '../model/theme';

export type {Grade, GradeCorrection};

// Curves: output level at input 0, 0.25, 0.5, 0.75 and 1, per channel (linear in between).
type Curve = [number, number, number, number, number];
export type GradePreset = {label: string; hint: string; r: Curve; g: Curve; b: Curve; saturation: number; vignette: number};

const ID: Curve = [0, 0.25, 0.5, 0.75, 1];

export const GRADE_PRESETS: Record<string, GradePreset> = {
	none: {label: 'None', hint: 'No look: only the correction, if any.', r: ID, g: ID, b: ID, saturation: 1, vignette: 0},
	natural: {
		label: 'Natural clean',
		hint: 'A light touch: a little contrast and clarity, colours kept natural.',
		r: [0.01, 0.24, 0.5, 0.77, 1],
		g: [0.01, 0.24, 0.5, 0.77, 1],
		b: [0.01, 0.24, 0.5, 0.76, 0.99],
		saturation: 1.04,
		vignette: 0.08,
	},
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
	podcast: {
		label: 'Warm podcast',
		hint: 'Warm and soft, gentle contrast and open shadows: a cosy talk.',
		r: [0.05, 0.3, 0.55, 0.78, 0.98],
		g: [0.04, 0.28, 0.52, 0.76, 0.97],
		b: [0.03, 0.24, 0.47, 0.71, 0.93],
		saturation: 0.98,
		vignette: 0.15,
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

export const NEUTRAL_CORRECTION: GradeCorrection = {on: true, exposure: 0, contrast: 0, highlights: 0, shadows: 0, temperature: 0, tint: 0, saturation: 1};
export const DEFAULT_GRADE: Grade = {preset: 'none', intensity: 1, brightness: 0};

export const presetOf = (grade?: Grade | null): GradePreset => GRADE_PRESETS[grade?.preset ?? 'none'] ?? GRADE_PRESETS.none;

const lookOn = (grade: Grade) => grade.lookOn !== false && presetOf(grade) !== GRADE_PRESETS.none && grade.intensity > 0;

const correctionOn = (c?: GradeCorrection): c is GradeCorrection =>
	Boolean(c?.on) &&
	(Object.keys(NEUTRAL_CORRECTION) as (keyof GradeCorrection)[]).some((k) => k !== 'on' && Math.abs((c![k] as number) - (NEUTRAL_CORRECTION[k] as number)) > 0.001);

// False when the grade changes nothing (no filter at all: the cheapest preview).
export const gradeActive = (grade?: Grade | null): boolean =>
	Boolean(grade) && (lookOn(grade!) || correctionOn(grade!.correction) || Math.abs(grade!.brightness) > 0.001);

/* ---------------- correction maths (pure, shared with Auto Enhance and the tests) ---------------- */

// Channel gains of the white balance and exposure (exposure in stops, applied to the sRGB values).
export const correctionGains = (c: GradeCorrection): [number, number, number] => {
	const e = 2 ** c.exposure;
	const side = 1 + 0.05 * c.tint;
	return [(1 + 0.15 * c.temperature) * side * e, (1 - 0.1 * c.tint) * e, (1 - 0.15 * c.temperature) * side * e];
};

// Temperature and tint that bring a measured neutral colour (relative gains wanted on red and blue, green = 1) back
// to grey: the inverse of correctionGains, clamped to the slider range.
export const balanceFromGains = (kR: number, kB: number): {temperature: number; tint: number} => {
	const clamp1 = (v: number) => Math.max(-1, Math.min(1, v));
	return {temperature: +clamp1((kR - kB) / 0.3).toFixed(2), tint: +clamp1(((kR + kB) / 2 - 1) / 0.15).toFixed(2)};
};

// Tone curve of the correction: shadows and highlights lift or lower their part of the range, contrast is an S curve
// around the middle; 0 and 1 stay in place (no clipping added by the curve itself).
export const toneCurve = (c: Pick<GradeCorrection, 'contrast' | 'highlights' | 'shadows'>, x: number): number => {
	let y = x;
	y += c.shadows * 0.25 * 4 * y * (1 - y) ** 2;
	y += c.highlights * 0.25 * 4 * y ** 2 * (1 - y);
	y -= c.contrast * 0.08 * Math.sin(2 * Math.PI * y);
	return Math.max(0, Math.min(1, y));
};

const TONE_POINTS = 33;
const toneTable = (c: GradeCorrection) =>
	Array.from({length: TONE_POINTS}, (_, i) => toneCurve(c, i / (TONE_POINTS - 1)).toFixed(4)).join(' ');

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

const gainMatrix = ([r, g, b]: [number, number, number]) => `${r.toFixed(4)} 0 0 0 0 0 ${g.toFixed(4)} 0 0 0 0 0 ${b.toFixed(4)} 0 0 0 0 0 1 0`;

/* ---------------- SVG filter and vignette ---------------- */

// The SVG filter of a grade, to reference with gradeFilter(id). Render it once next to what it filters.
// split (0..1, fraction of the filtered element's width): before / after comparison, the grade only right of it.
export const GradeDefs: React.FC<{id: string; grade: Grade; preset?: GradePreset; split?: number}> = ({id, grade, preset, split}) => {
	const p = preset ?? presetOf(grade);
	const look = grade.lookOn !== false && p !== GRADE_PRESETS.none;
	const k = look ? grade.intensity : 0;
	const c = correctionOn(grade.correction) ? grade.correction : null;
	const saturation = (1 + (p.saturation - 1) * k) * (c ? c.saturation : 1);
	// Brightness as a gamma: black and white stay, the mid tones move (+0.5 = much brighter).
	const exponent = (1 - grade.brightness * 0.8).toFixed(3);
	const splitting = split !== undefined && split > 0 && split < 1;
	return (
		<svg width="0" height="0" style={{position: 'absolute'}} aria-hidden>
			<filter
				id={id}
				colorInterpolationFilters="sRGB"
				x="0"
				y="0"
				width="1"
				height="1"
				filterUnits="objectBoundingBox"
				primitiveUnits={splitting ? 'objectBoundingBox' : 'userSpaceOnUse'}
			>
				{c ? <feColorMatrix type="matrix" values={gainMatrix(correctionGains(c))} /> : null}
				{c ? (
					<feComponentTransfer>
						<feFuncR type="table" tableValues={toneTable(c)} />
						<feFuncG type="table" tableValues={toneTable(c)} />
						<feFuncB type="table" tableValues={toneTable(c)} />
					</feComponentTransfer>
				) : null}
				{k > 0 ? (
					<feComponentTransfer>
						<feFuncR type="table" tableValues={mix(p.r, k)} />
						<feFuncG type="table" tableValues={mix(p.g, k)} />
						<feFuncB type="table" tableValues={mix(p.b, k)} />
					</feComponentTransfer>
				) : null}
				<feColorMatrix type="matrix" values={saturationMatrix(saturation)} />
				<feComponentTransfer result="graded">
					<feFuncR type="gamma" amplitude="1" exponent={exponent} offset="0" />
					<feFuncG type="gamma" amplitude="1" exponent={exponent} offset="0" />
					<feFuncB type="gamma" amplitude="1" exponent={exponent} offset="0" />
				</feComponentTransfer>
				{splitting ? (
					<>
						<feOffset in="graded" dx="0" dy="0" x={split} y="0" width={1 - split} height="1" result="after" />
						<feMerge>
							<feMergeNode in="SourceGraphic" />
							<feMergeNode in="after" />
						</feMerge>
					</>
				) : null}
			</filter>
		</svg>
	);
};

export const gradeFilter = (id: string): string => `url(#${id})`;

// Darkened corners of the look, over the filmed video only. split (0..1 of the canvas width): only right of it.
export const Vignette: React.FC<{grade: Grade; preset?: GradePreset; split?: number}> = ({grade, preset, split}) => {
	const look = grade.lookOn !== false && grade.vignetteOn !== false;
	const strength = look ? (preset ?? presetOf(grade)).vignette * grade.intensity : 0;
	if (strength <= 0.001) return null;
	return (
		<div
			style={{
				position: 'absolute',
				inset: 0,
				pointerEvents: 'none',
				clipPath: split !== undefined && split > 0 ? `inset(0 0 0 ${(split * 100).toFixed(2)}%)` : undefined,
				background: `radial-gradient(ellipse 75% 70% at 50% 45%, rgba(0,0,0,0) 55%, rgba(0,0,0,${strength.toFixed(3)}) 100%)`,
			}}
		/>
	);
};
