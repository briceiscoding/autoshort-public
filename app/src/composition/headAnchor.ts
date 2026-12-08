// Where the top of the speaker's head is during a concept, from the face track (data/analysis.json): the concepts
// behind the head (EdlConcept.overHead) sit on it, the bottom of their last line passing under it.
import {smoothFaceAt} from '../model/analysis';
import type {Analysis} from '../model/analysis';
import type {Edl, EdlConcept} from '../edl/types';

// The face box (Haar) starts at the brow: the top of the head (hair) is about 0.22 box height above it.
export const HEAD_ABOVE_FACE = 0.22;
// Part of the last line's height that passes behind the head.
export const UNDER_HEAD = 0.35;

const median = (values: number[]) => {
	const sorted = [...values].sort((a, b) => a - b);
	return sorted[Math.floor(sorted.length / 2)];
};

// Centre x and top of the head in canvas px (zoom included), steady over the concept (median of its samples), or null
// when the face is not seen for most of it.
export const headOver = (
	edl: Pick<Edl, 'segments' | 'crop'>,
	face: Analysis['face'] | null | undefined,
	concept: Pick<EdlConcept, 'start' | 'end'>,
	canvas: {width: number; height: number},
	zoom: {originY: number; scale: number},
): {x: number; top: number} | null => {
	if (!face?.samples?.length) return null;
	const xs: number[] = [];
	const tops: number[] = [];
	let count = 0;
	for (let t = concept.start; t <= concept.end + 1e-6; t += 0.2) {
		count++;
		const segment = edl.segments.find((s) => t >= s.outStart && t < s.outEnd);
		if (!segment) continue;
		const found = smoothFaceAt(face, segment.srcStart + (t - segment.outStart), edl.crop, canvas.height);
		if (!found || found.presence < 0.5) continue;
		let [x, y, w, h] = found.box;
		if (segment.zoom) {
			const cx = canvas.width / 2;
			[x, y, w, h] = [cx + (x - cx) * zoom.scale, zoom.originY + (y - zoom.originY) * zoom.scale, w * zoom.scale, h * zoom.scale];
		}
		xs.push(x + w / 2);
		tops.push(y - HEAD_ABOVE_FACE * h);
	}
	if (!count || xs.length * 2 < count) return null;
	return {x: median(xs), top: median(tops)};
};
