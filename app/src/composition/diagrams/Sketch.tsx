// Port of engine/src/schema/Sketch.tsx: rough.js strokes drawn progressively, with boil.
import React, {useMemo} from 'react';
import rough from 'roughjs';
import type {Options} from 'roughjs/bin/core';
import type {RoughGenerator} from 'roughjs/bin/generator';
import {Easing, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Theme} from '../../model/theme';
import {useTheme} from '../context';

const generator = rough.generator();
const SVG_NS = 'http://www.w3.org/2000/svg';
const BOIL_FRAMES = 4;
const BOIL_SEEDS = 7;
const FILL_FADE_S = 0.12;
const STICKER_OFFSET = 10;

export const STROKE_WIDTH = 7;

// Marker style (theme.diagrams.style, the default): one steady stroke per shape (no boil), a slight hand-drawn bow,
// thicker, drawn with an ease-out; a sticker is stacked on a copy of itself (like a closed laptop) instead of an accent
// shadow.
export const isMarker = (theme: Theme): boolean => (theme.diagrams.style ?? 'marker') === 'marker';
export const MARKER_ROUGHNESS = 0.45;
const MARKER_BOWING = 0.35;
const MARKER_WIDTH = 1.4;
export const STACK_OFFSET = 14;
// Share of the drawing during which the fill comes in: once the outline is half drawn, solid before it closes.
const MARKER_FILL_IN: [number, number] = [0.5, 0.9];

export type Shape = (g: RoughGenerator, options: Options) => ReturnType<RoughGenerator['line']>;

const lengthCache = new Map<string, number>();

const measure = (d: string): number => {
	const cached = lengthCache.get(d);
	if (cached !== undefined) return cached;
	const path = document.createElementNS(SVG_NS, 'path');
	path.setAttribute('d', d);
	const length = path.getTotalLength();
	if (lengthCache.size > 20000) lengthCache.clear();
	lengthCache.set(d, length);
	return length;
};

// Rough.js chains several subpaths in one `d`; SVG restarts dashes on each of them,
// so they are split and revealed one after the other to draw a single continuous line.
const toSubpaths = (d: string): {d: string; length: number}[] =>
	d
		.split(/(?=M)/)
		.map((part) => part.trim())
		.filter(Boolean)
		.map((part) => ({d: part, length: measure(part)}));

export const useSeed = (base: number, drawnAt: number): number => {
	const frame = useCurrentFrame();
	if (frame < drawnAt) return base;
	return base + (Math.floor(frame / BOIL_FRAMES) % BOIL_SEEDS);
};

// Times are seconds relative to the diagram's start. Nothing renders before `start`.
export const Sketch: React.FC<{
	shape: Shape;
	start: number;
	draw: number;
	seed: number;
	stroke?: string;
	fill?: string;
	sticker?: boolean;
	strokeWidth?: number;
	roughness?: number;
}> = ({shape, start, draw, seed, stroke, fill, sticker = false, strokeWidth, roughness}) => {
	const theme = useTheme();
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const marker = isMarker(theme);
	const strokeColor = stroke ?? theme.colors.cream;
	const width = (strokeWidth ?? theme.diagrams.strokeWidth) * (marker ? MARKER_WIDTH : 1);
	const startFrame = Math.round(start * fps);
	const drawFrames = Math.max(1, Math.round(draw * fps));
	const drawnAt = startFrame + drawFrames;
	const boiled = useSeed(seed, drawnAt);
	const currentSeed = marker ? seed : boiled;

	const {outlines, fills} = useMemo(() => {
		const options: Options = {
			seed: currentSeed,
			roughness: marker ? Math.min(roughness ?? MARKER_ROUGHNESS, MARKER_ROUGHNESS) : (roughness ?? theme.diagrams.roughness),
			bowing: marker ? MARKER_BOWING : 1,
			strokeWidth: width,
			stroke: strokeColor,
			disableMultiStroke: true,
			preserveVertices: false,
		};
		const outline = generator.toPaths(shape(generator, options));
		const solid = fill ? generator.toPaths(shape(generator, {...options, fill, fillStyle: 'solid', stroke: 'none'})) : [];
		return {
			outlines: outline.flatMap((p) => toSubpaths(p.d)),
			fills: solid.filter((p) => p.fill && p.fill !== 'none').map((p) => p.d),
		};
	}, [currentSeed, fill, shape, strokeColor, width, roughness, theme.diagrams.roughness, marker]);

	if (frame < startFrame) return null;

	const clamp = {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'} as const;
	const progress = interpolate(frame, [startFrame, drawnAt], [0, 1], {...clamp, easing: marker ? Easing.out(Easing.cubic) : undefined});
	// Marker: the shape turns solid while its outline closes, the grid no longer shows through it.
	const fillOpacity = marker
		? interpolate(frame, [startFrame + drawFrames * MARKER_FILL_IN[0], startFrame + drawFrames * MARKER_FILL_IN[1] + 0.001], [0, 1], clamp)
		: interpolate(frame, [drawnAt, drawnAt + FILL_FADE_S * fps], [0, 1], clamp);

	const total = outlines.reduce((sum, p) => sum + p.length, 0);
	const strokes = (key: string) => {
		let remaining = progress * total;
		return outlines.map((part, i) => {
			const shown = Math.min(part.length, remaining);
			remaining -= shown;
			if (shown <= 0) return null;
			return (
				<path
					key={`${key}-${i}`}
					d={part.d}
					fill="none"
					stroke={strokeColor}
					strokeWidth={width}
					strokeLinecap="round"
					strokeLinejoin="round"
					strokeDasharray={`${shown} ${part.length + 1}`}
				/>
			);
		});
	};
	const solids = (key: string, color: string | undefined) => fills.map((d, i) => <path key={`${key}-${i}`} d={d} fill={color} opacity={fillOpacity} />);

	if (sticker && marker) {
		return (
			<g>
				<g transform={`translate(0 ${STACK_OFFSET})`}>
					{solids('stack-fill', fill)}
					{strokes('stack')}
				</g>
				{solids('fill', fill)}
				{strokes('line')}
			</g>
		);
	}
	return (
		<g>
			{sticker
				? fills.map((d, i) => (
						<path
							key={`shadow-${i}`}
							d={d}
							fill={theme.colors.accent}
							opacity={fillOpacity}
							transform={`translate(${STICKER_OFFSET} ${STICKER_OFFSET})`}
						/>
					))
				: null}
			{solids('fill', fill)}
			{strokes('line')}
		</g>
	);
};
