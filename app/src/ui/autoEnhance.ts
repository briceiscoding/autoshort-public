// Auto Enhance: reads a few frames of the filmed video and proposes ONE correction for the whole video (white balance,
// exposure, contrast, highlights, shadows, saturation). One set of values, never per frame: no flicker.
// measureFrame / estimateCorrection are pure (tested); sampleFrames needs a browser.
import {balanceFromGains, NEUTRAL_CORRECTION} from '../composition/grade';
import type {Edl} from '../edl/types';
import {faceAt, type Analysis} from '../model/analysis';
import type {GradeCorrection} from '../model/theme';
import {mediaUrl} from '../composition/context';

export type FrameMeasure = {
	// Luminance histogram (64 bins, 0..1) of the whole frame.
	hist: number[];
	// Sums over near-neutral pixels outside the face (white balance), and over the face.
	neutral: {r: number; g: number; b: number; n: number};
	all: {r: number; g: number; b: number; n: number};
	face: {y: number; n: number};
	// Sum of the chroma (max - min) of every pixel.
	chroma: number;
	pixels: number;
};

const BINS = 64;
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// face: box in the frame's pixels, or null when no face was tracked.
export const measureFrame = (data: Uint8ClampedArray, width: number, height: number, face: [number, number, number, number] | null): FrameMeasure => {
	const m: FrameMeasure = {hist: new Array(BINS).fill(0), neutral: {r: 0, g: 0, b: 0, n: 0}, all: {r: 0, g: 0, b: 0, n: 0}, face: {y: 0, n: 0}, chroma: 0, pixels: 0};
	// The centre of the face box: skin, not hair or background.
	const fx0 = face ? face[0] + face[2] * 0.25 : -1;
	const fx1 = face ? face[0] + face[2] * 0.75 : -1;
	const fy0 = face ? face[1] + face[3] * 0.3 : -1;
	const fy1 = face ? face[1] + face[3] * 0.75 : -1;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const i = (y * width + x) * 4;
			const r = data[i] / 255;
			const g = data[i + 1] / 255;
			const b = data[i + 2] / 255;
			const l = luma(r, g, b);
			const chroma = Math.max(r, g, b) - Math.min(r, g, b);
			m.hist[Math.min(BINS - 1, Math.floor(l * BINS))]++;
			m.chroma += chroma;
			m.pixels++;
			const inFace = x >= fx0 && x < fx1 && y >= fy0 && y < fy1;
			if (inFace) {
				m.face.y += l;
				m.face.n++;
				continue;
			}
			m.all.r += r;
			m.all.g += g;
			m.all.b += b;
			m.all.n++;
			// Greys and whites (walls, shirts, paper): what should have no colour.
			if (chroma < 0.1 && l > 0.15 && l < 0.95) {
				m.neutral.r += r;
				m.neutral.g += g;
				m.neutral.b += b;
				m.neutral.n++;
			}
		}
	}
	return m;
};

const percentile = (hist: number[], total: number, p: number): number => {
	let acc = 0;
	for (let i = 0; i < hist.length; i++) {
		acc += hist[i];
		if (acc >= total * p) return (i + 0.5) / hist.length;
	}
	return 1;
};

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r2 = (v: number) => Math.round(v * 100) / 100;

// One correction from the frames measured. Deliberately moderate: it corrects, it does not restyle (the look does).
export const estimateCorrection = (frames: FrameMeasure[]): GradeCorrection => {
	if (!frames.length) return {...NEUTRAL_CORRECTION};
	const hist = new Array(BINS).fill(0);
	const sum = (pick: (m: FrameMeasure) => {r: number; g: number; b: number; n: number}) =>
		frames.reduce((a, m) => ({r: a.r + pick(m).r, g: a.g + pick(m).g, b: a.b + pick(m).b, n: a.n + pick(m).n}), {r: 0, g: 0, b: 0, n: 0});
	for (const m of frames) m.hist.forEach((v, i) => (hist[i] += v));
	const pixels = frames.reduce((a, m) => a + m.pixels, 0);
	const neutral = sum((m) => m.neutral);
	const all = sum((m) => m.all);
	const faceN = frames.reduce((a, m) => a + m.face.n, 0);
	const faceY = faceN ? frames.reduce((a, m) => a + m.face.y, 0) / faceN : null;

	// White balance: from the greys when there are enough of them, else half of a grey world (a coloured room is not a
	// colour cast). 70 % of the measured cast only: a bit of the room's ambience stays.
	const useNeutral = neutral.n > pixels * 0.03;
	const src = useNeutral ? neutral : all;
	const strength = useNeutral ? 0.7 : 0.35;
	const kR = 1 + ((src.g / Math.max(src.r, 1e-6)) - 1) * strength;
	const kB = 1 + ((src.g / Math.max(src.b, 1e-6)) - 1) * strength;
	const {temperature, tint} = balanceFromGains(kR, kB);

	// Exposure: skin around 0.55 when a face is tracked, else the median of the frame around 0.42. 70 % of the way.
	const median = percentile(hist, pixels, 0.5);
	const target = faceY !== null ? 0.55 : 0.42;
	const level = faceY ?? median;
	const exposure = clamp(Math.log2(target / Math.max(level, 0.02)) * 0.7, -0.8, 0.8);

	// After the exposure gain: bring back highlights that would clip, open shadows that are crushed.
	const gain = 2 ** exposure;
	const p98 = percentile(hist, pixels, 0.98) * gain;
	const p05 = percentile(hist, pixels, 0.05) * gain;
	const highlights = p98 > 0.93 ? clamp(-(p98 - 0.93) * 6, -0.8, 0) : 0;
	const shadows = p05 < 0.04 ? clamp((0.04 - p05) * 12, 0, 0.5) : 0;

	// Contrast: a flat picture (narrow spread between the 5 % and 95 % levels) gets some, a hard one loses some.
	const spread = (percentile(hist, pixels, 0.95) - percentile(hist, pixels, 0.05)) * gain;
	const contrast = clamp((0.7 - spread) * 1.2, -0.3, 0.5);

	// Saturation: dull footage gets a little more, very colourful footage a little less.
	const chroma = frames.reduce((a, m) => a + m.chroma, 0) / Math.max(pixels, 1);
	const saturation = chroma < 0.1 ? 1.12 : chroma > 0.28 ? 0.94 : 1.04;

	return {
		on: true,
		exposure: r2(exposure),
		contrast: r2(contrast),
		highlights: r2(highlights),
		shadows: r2(shadows),
		temperature,
		tint,
		saturation: r2(saturation),
	};
};

/* ---------------- browser: frames of the rush ---------------- */

const SAMPLE_H = 384;

// count frames spread over the kept segments, framed like the output, measured at a small size.
export const sampleFrames = async (slug: string, edl: Edl, analysis: Analysis | null, count = 8): Promise<FrameMeasure[]> => {
	const total = edl.segments.reduce((a, s) => a + (s.outEnd - s.outStart), 0);
	if (!edl.segments.length || total <= 0) return [];
	const times = Array.from({length: count}, (_, i) => ((i + 0.5) / count) * total).map((t) => {
		let left = t;
		for (const s of edl.segments) {
			const d = s.outEnd - s.outStart;
			if (left <= d) return s.srcStart + left;
			left -= d;
		}
		return edl.segments[0].srcStart;
	});
	const video = document.createElement('video');
	video.muted = true;
	video.preload = 'auto';
	video.src = mediaUrl(`/media/${encodeURIComponent(slug)}`, edl.source);
	await new Promise<void>((resolve, reject) => {
		video.addEventListener('loadedmetadata', () => resolve(), {once: true});
		video.addEventListener('error', () => reject(new Error('the video could not be read')), {once: true});
	});
	const {crop} = edl;
	const h = SAMPLE_H;
	const w = Math.round((h * edl.width) / edl.height);
	const canvas = document.createElement('canvas');
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d', {willReadFrequently: true})!;
	const out: FrameMeasure[] = [];
	try {
		for (const t of times) {
			await new Promise<void>((resolve) => {
				video.addEventListener('seeked', () => resolve(), {once: true});
				video.currentTime = Math.min(t, Math.max(0, video.duration - 0.1));
			});
			ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
			// Face box in canvas px of the output, scaled to this small frame.
			const box = faceAt(analysis, t, crop, edl.height);
			const k = h / edl.height;
			out.push(measureFrame(ctx.getImageData(0, 0, w, h).data, w, h, box ? [box[0] * k, box[1] * k, box[2] * k, box[3] * k] : null));
		}
	} finally {
		video.removeAttribute('src');
		video.load();
	}
	return out;
};
