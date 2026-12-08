// Main composition, shared by the in-app Player (preview) and the export render.
// Port of engine/src/Main.tsx; layer order from the charte (section 4).
import React, {useEffect, useRef, useState} from 'react';
import {AbsoluteFill, Audio, OffthreadVideo, Sequence, continueRender, delayRender, interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import type {Edl, EdlSegment, EdlSfx} from '../edl/types';
import type {Analysis} from '../model/analysis';
import {faceAt, smoothFaceAt} from '../model/analysis';
import {headOver} from './headAnchor';
import {fontFamilyOf, themeFontFiles, type Theme} from '../model/theme';
import {BackgroundDefs, GradeDefs, Vignette, backgroundActive, faceLightOf, gradeActive, gradeFilter} from './grade';
import {CompositionProvider, mediaUrl, useLibraryUrl, useTheme, useVideoUrl, type MediaConfig} from './context';
import {findCustomDiagram} from './custom/registry';
import type {TemplateProps} from './diagrams/templates';
import {layersOf} from './formats';

export type AudioConfig = {
	// preview: rush audio + raw SFX/music at approximate volumes; export: prepared voice/music + measured SFX gains.
	mode: 'preview' | 'export';
	voice?: string | null;
	music?: string | null;
	sfxGains?: Record<string, number>;
};

// kind 'background': the rush with the background opaque and the speaker transparent (background treatment);
// absent: the speaker opaque, the rest transparent (what is behind the head).
// clean: key of the cleaned video its pixels come from (absent: the rush).
export type MatteClip = {file: string; start: number; end: number; kind?: 'background'; clean?: string};

// The cutouts computed from the video being played (the cleaned video of that key, or the rush for null).
export const usableMattes = (mattes: MatteClip[], clean: string | null): MatteClip[] => mattes.filter((m) => (m.clean ?? null) === clean);

export type MainProps = {
	edl: Edl;
	theme: Theme;
	media: MediaConfig;
	audio: AudioConfig;
	// Keyed subscribe overlay (VP9 with alpha), relative to the video folder.
	subscribeFile?: string | null;
	// Speaker cutouts for bg pictures: rush pixels + alpha (VP9 with alpha), each over a rush time range.
	mattes?: MatteClip[] | null;
	// Cleaned video of the grade (noise reduction, sharpness, LUT), played instead of the rush when it is ready.
	rushFile?: string | null;
	// Face track of the import (data/analysis.json), for the face light of the grade.
	face?: Analysis['face'] | null;
	// compare (preview only, 0..1 of the width): before / after split of the colour grade, graded right of it.
	overlays?: {safeZone?: boolean; face?: boolean; analysis?: Analysis | null; compare?: number | null};
	muted?: boolean;
};

const fontsLoaded = new Set<string>();

// Captions are measured with a canvas: nothing renders until the fonts are loaded. Diagram fonts keep their theme
// family name (@kit/theme); text style fonts are registered under fontFamilyOf(file).
const useFonts = (theme: Theme, edl: Edl, libraryBase: string): boolean => {
	const [handle] = useState(() => delayRender('Loading fonts'));
	const [ready, setReady] = useState(false);
	const continued = useRef(false);
	const files = [...new Set([...themeFontFiles(theme), ...edl.concepts.map((c) => c.style.font)])];
	const key = files.join('|');
	useEffect(() => {
		const faces = [
			theme.fonts.caption,
			theme.fonts.display,
			...(theme.fonts.diagram ? [theme.fonts.diagram] : []),
			...files.map((file) => ({family: fontFamilyOf(file), file})),
		];
		Promise.all(
			faces.map(async ({family, file}) => {
				const src = mediaUrl(libraryBase, file);
				const key = `${family}|${src}`;
				if (fontsLoaded.has(key)) return;
				const face = new FontFace(family, `url('${src}')`);
				await face.load();
				document.fonts.add(face);
				fontsLoaded.add(key);
			}),
		)
			.catch((err) => console.error('font load failed', err))
			.finally(() => {
				setReady(true);
				if (!continued.current) continueRender(handle);
				continued.current = true;
			});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [handle, libraryBase, theme.fonts.caption, theme.fonts.display, theme.fonts.diagram, key]);
	return ready;
};

const GRADE_ID = 'as-grade';
const BACKGROUND_ID = 'as-background';

// Line of the before / after comparison (preview only).
const CompareLine: React.FC<{x: number}> = ({x}) => {
	const tag: React.CSSProperties = {position: 'absolute', top: 40, padding: '8px 18px', borderRadius: 999, background: 'rgba(0,0,0,0.65)', color: '#fff', font: '700 34px sans-serif', letterSpacing: 2};
	return (
		<AbsoluteFill style={{pointerEvents: 'none'}}>
			<div style={{position: 'absolute', left: x - 2, top: 0, bottom: 0, width: 4, background: 'rgba(255,255,255,0.9)', boxShadow: '0 0 12px rgba(0,0,0,0.6)'}} />
			<div style={{...tag, left: x - 24, transform: 'translateX(-100%)'}}>BEFORE</div>
			<div style={{...tag, left: x + 24}}>AFTER</div>
		</AbsoluteFill>
	);
};

// One kept segment of the rush, framed like the output. Also used for the speaker cutout (transparent, offset).
const SegmentVideo: React.FC<{
	segment: EdlSegment;
	src: string;
	crop: Edl['crop'];
	muted: boolean;
	srcOffset?: number;
	transparent?: boolean;
	background?: boolean;
}> = ({segment, src, crop, muted, srcOffset, transparent, background}) => {
	const theme = useTheme();
	const {fps, width, height} = useVideoConfig();
	// Cover the canvas from the full source height, then shift to the crop window.
	const scale = height / crop.height;
	const sourceWidth = crop.sourceWidth * scale;
	// The colour grade of the theme, on the rush and on the speaker cutout alike.
	// The background layer adds its own treatment after the grade.
	const filters = [gradeActive(theme.grade) ? gradeFilter(GRADE_ID) : '', background ? gradeFilter(BACKGROUND_ID) : ''].filter(Boolean);
	const filter = filters.length ? filters.join(' ') : undefined;
	return (
		<AbsoluteFill style={{transform: segment.zoom ? `scale(${theme.zoom.scale})` : undefined, transformOrigin: `${width / 2}px ${theme.zoom.originY}px`}}>
			<OffthreadVideo
				src={src}
				muted={muted}
				transparent={transparent}
				// Preview: a cutout must match the rush under it. By default the player lets a video drift up to 0.65 s
				// (after a cut, while decoding the big VP9 alpha file): the darkened background then showed the
				// speaker's outline in the wrong place. Kept within 0.1 s, the player waits for it.
				acceptableTimeShiftInSeconds={transparent ? 0.1 : undefined}
				pauseWhenBuffering={transparent ? true : undefined}
				trimBefore={Math.max(0, Math.round((srcOffset ?? segment.srcStart) * fps))}
				style={{position: 'absolute', left: -crop.x * scale, top: -crop.y * scale, width: sourceWidth, height, maxWidth: 'none', filter}}
			/>
		</AbsoluteFill>
	);
};

// A sound effect without a set duration plays at most this long. Without a bound its audio tag stayed mounted until the
// end of the video: past 16 of them the preview player crashed ("Tried to simultaneously mount 17 <Html5Audio /> tags").
export const SFX_MAX_S = 6;

// Peak number of sound effects playing at once (+ voice and music), for the player's shared audio tags.
export const peakAudioTags = (sfx: {time: number; duration?: number}[]): number => {
	const edges = sfx.flatMap((s) => [
		{t: s.time, d: 1},
		{t: s.time + (s.duration ?? SFX_MAX_S), d: -1},
	]);
	edges.sort((a, b) => a.t - b.t || a.d - b.d);
	let now = 0;
	let peak = 0;
	for (const e of edges) peak = Math.max(peak, (now += e.d));
	return peak + 2;
};

// Pencil and keyboard sources are long loops: each use starts further in, so repeats differ.
const sfxOffsetSeconds = (file: string, index: number): number => {
	if (file.startsWith('pencil')) return 2 + (index % 8) * 3;
	if (file.startsWith('keyboard')) return 1 + (index % 8) * 5;
	return 0;
};

const SfxClip: React.FC<{sfx: EdlSfx; gain: number; index: number}> = ({sfx, gain, index}) => {
	const frame = useCurrentFrame();
	const library = useLibraryUrl();
	const {fps} = useVideoConfig();
	return (
		<Audio
			src={library(`sfx/${sfx.file}`)}
			trimBefore={Math.round(sfxOffsetSeconds(sfx.file, index) * fps)}
			volume={() => {
				if (!sfx.duration || !sfx.fadeOut) return gain;
				return gain * interpolate(frame / fps, [sfx.duration - sfx.fadeOut, sfx.duration], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});
			}}
		/>
	);
};

const DiagramLayer: React.FC<{diagram: Edl['diagrams'][number]; slug: string; templates: Record<string, React.FC<TemplateProps>>}> = ({
	diagram,
	slug,
	templates,
}) => {
	const elements = diagram.elements.map((e) => ({...e, start: e.start - diagram.start}));
	if (diagram.template === 'custom') {
		const Scene = diagram.component ? findCustomDiagram(slug, diagram.component) : undefined;
		if (!Scene) return <MissingDiagram name={diagram.component ?? diagram.id} />;
		return <Scene elements={elements.map((e) => ({label: e.label, kind: e.kind ?? '', trigger: e.trigger ?? '', start: e.start, draw: e.draw}))} />;
	}
	const Template = templates[diagram.template];
	if (!Template) return <MissingDiagram name={diagram.template} />;
	return <Template elements={elements} id={`d-${diagram.id}`} />;
};

const MissingDiagram: React.FC<{name: string}> = ({name}) => (
	<AbsoluteFill style={{backgroundColor: '#1A1A1D', color: '#FFFFFF', fontSize: 60, alignItems: 'center', justifyContent: 'center', fontFamily: 'sans-serif'}}>
		Missing diagram: {name}
	</AbsoluteFill>
);

const Overlays: React.FC<{edl: Edl; safeZone: boolean; face: boolean; analysis?: Analysis | null}> = ({edl, safeZone, face, analysis}) => {
	const theme = useTheme();
	const frame = useCurrentFrame();
	const {fps, width, height} = useVideoConfig();
	const t = frame / fps;
	const segment = edl.segments.find((s) => t >= s.outStart && t < s.outEnd);
	const rush = segment ? segment.srcStart + (t - segment.outStart) : null;
	let box = face && rush !== null ? faceAt(analysis, rush, edl.crop, height) : null;
	if (box && segment?.zoom) {
		const [cx, cy, s] = [width / 2, theme.zoom.originY, theme.zoom.scale];
		box = [cx + (box[0] - cx) * s, cy + (box[1] - cy) * s, box[2] * s, box[3] * s];
	}
	const {x0, x1, y0, y1} = theme.safeZone;
	return (
		<AbsoluteFill style={{pointerEvents: 'none'}}>
			{safeZone ? (
				<>
					<div style={{position: 'absolute', left: x0, top: y0, width: x1 - x0, height: y1 - y0, border: '4px dashed rgba(255,230,0,0.9)'}} />
					<div style={{position: 'absolute', left: 0, top: 0, right: 0, height: y0, background: 'rgba(255,230,0,0.12)'}} />
					<div style={{position: 'absolute', left: 0, top: y1, right: 0, bottom: 0, background: 'rgba(255,230,0,0.12)'}} />
				</>
			) : null}
			{box ? (
				<div style={{position: 'absolute', left: box[0], top: box[1], width: box[2], height: box[3], border: '5px solid rgba(0,200,255,0.9)', borderRadius: 12}} />
			) : null}
		</AbsoluteFill>
	);
};

// Output time ranges where something is behind the head (bg pictures and videos, texts and logos marked behind),
// overlapping ones merged: the cutout is drawn once over them.
export const behindRanges = (edl: Edl): {start: number; end: number}[] => {
	const ranges = [
		...edl.assets.filter((a) => a.mode === 'bg'),
		...edl.logos.filter((l) => l.behind),
		...edl.concepts.filter((c) => c.behind),
	]
		.map((e) => ({start: e.start, end: e.end}))
		.sort((a, b) => a.start - b.start);
	const merged: {start: number; end: number}[] = [];
	for (const r of ranges) {
		const last = merged[merged.length - 1];
		if (last && r.start <= last.end + 0.001) last.end = Math.max(last.end, r.end);
		else merged.push({...r});
	}
	return merged;
};

// The speaker cutout covers this output range (every kept segment it spans).
export const cutoutCovers = (edl: Pick<Edl, 'segments'>, mattes: MatteClip[], start: number, end: number): boolean =>
	edl.segments.every((segment) => {
		const from = Math.max(start, segment.outStart);
		const to = Math.min(end, segment.outEnd);
		if (to - from <= 0.001) return true;
		const rushFrom = segment.srcStart + (from - segment.outStart);
		const rushTo = segment.srcStart + (to - segment.outStart);
		return mattes.some((m) => !m.kind && m.start <= rushFrom + 0.01 && m.end >= rushTo - 0.01);
	});

// Pieces of speaker cutout over what is behind the head: for every kept segment a range spans, the matte that covers
// that rush range, framed exactly like the rush (zoom included) so the speaker passes in front.
const cutoutPieces = (edl: Edl, mattes: MatteClip[]) => {
	const pieces: {key: string; from: number; to: number; segment: EdlSegment; matte: MatteClip; offset: number}[] = [];
	for (const range of behindRanges(edl)) {
		for (const segment of edl.segments) {
			const from = Math.max(range.start, segment.outStart);
			const to = Math.min(range.end, segment.outEnd);
			if (to - from <= 0.001) continue;
			const rushFrom = segment.srcStart + (from - segment.outStart);
			const rushTo = segment.srcStart + (to - segment.outStart);
			const matte = mattes.find((m) => !m.kind && m.start <= rushFrom + 0.01 && m.end >= rushTo - 0.01);
			if (matte) pieces.push({key: `${range.start}-${segment.id}`, from, to, segment, matte, offset: rushFrom - matte.start});
		}
	}
	return pieces;
};

// Background layer of each kept segment that a background matte covers whole (the treatment shows only there: a
// segment without its cutout keeps the plain grade rather than treating the speaker as background).
export const backgroundPieces = (edl: Edl, mattes: MatteClip[]) =>
	edl.segments.flatMap((segment) => {
		const end = segment.srcStart + (segment.outEnd - segment.outStart);
		const matte = mattes.find((m) => m.kind === 'background' && m.start <= segment.srcStart + 0.01 && m.end >= end - 0.01);
		return matte ? [{segment, matte, offset: segment.srcStart - matte.start}] : [];
	});

// Soft light on the face: a warm radial glow in soft light blending, at the smoothed face position (zoom included).
// from: output time of the enclosing Sequence (its frames count from there).
const FaceLight: React.FC<{edl: Edl; face: Analysis['face']; strength: number; split?: number; from?: number}> = ({edl, face, strength, split, from = 0}) => {
	const theme = useTheme();
	const frame = useCurrentFrame();
	const {fps, width, height} = useVideoConfig();
	const t = from + frame / fps;
	const segment = edl.segments.find((s) => t >= s.outStart && t < s.outEnd);
	if (!segment) return null;
	const found = smoothFaceAt(face, segment.srcStart + (t - segment.outStart), edl.crop, height);
	if (!found) return null;
	let [x, y, w, h] = found.box;
	if (segment.zoom) {
		const [cx, cy, s] = [width / 2, theme.zoom.originY, theme.zoom.scale];
		[x, y, w, h] = [cx + (x - cx) * s, cy + (y - cy) * s, w * s, h * s];
	}
	const alpha = (0.55 * strength * found.presence).toFixed(3);
	return (
		<AbsoluteFill
			style={{
				pointerEvents: 'none',
				mixBlendMode: 'soft-light',
				clipPath: split !== undefined && split > 0 ? `inset(0 0 0 ${(split * 100).toFixed(2)}%)` : undefined,
				background: `radial-gradient(ellipse ${(w * 1.1).toFixed(0)}px ${(h * 1.25).toFixed(0)}px at ${(x + w / 2).toFixed(0)}px ${(y + h * 0.55).toFixed(0)}px, rgba(255,240,222,${alpha}) 0%, rgba(255,240,222,0) 100%)`,
			}}
		/>
	);
};

const Layers: React.FC<MainProps> = ({edl, audio, subscribeFile, mattes, rushFile, face, overlays, muted}) => {
	const theme = useTheme();
	const video = useVideoUrl();
	const {fps, width, height} = useVideoConfig();
	// Before / after: the split in canvas px, then as a fraction of the filmed video element (wider than the canvas).
	const compare = overlays?.compare ?? undefined;
	const scale = height / edl.crop.height;
	const split = compare === undefined ? undefined : (edl.crop.x * scale + compare * width) / (edl.crop.sourceWidth * scale);
	const toFrame = (seconds: number) => Math.round(seconds * fps);
	const span = (start: number, end: number) => ({from: toFrame(start), durationInFrames: Math.max(1, toFrame(end) - toFrame(start))});
	const preview = audio.mode === 'preview';
	const rush = video(rushFile ?? edl.source);
	// The layers of the video's format (short 9:16 or YouTube 16:9).
	const {CutIn, Logo, Concept, Captions, Gauge, Subscribe, diagrams} = layersOf(edl.format);
	const background = backgroundActive(theme.grade) ? backgroundPieces(edl, mattes ?? []) : [];
	const faceLight = faceLightOf(theme.grade);
	// A concept behind the head whose cutout is not computed yet (preview) stays in front, at its usual place.
	const behindConcepts = edl.concepts.filter((c) => c.behind && cutoutCovers(edl, mattes ?? [], c.start, c.end));

	return (
		<AbsoluteFill style={{backgroundColor: '#000'}}>
			{gradeActive(theme.grade) ? <GradeDefs id={GRADE_ID} grade={theme.grade!} split={split} /> : null}
			{edl.segments.map((segment) => (
				<Sequence key={segment.id} {...span(segment.outStart, segment.outEnd)} layout="none">
					<SegmentVideo segment={segment} src={rush} crop={edl.crop} muted={!preview || Boolean(muted)} />
				</Sequence>
			))}
			{/* The background without the speaker, treated, over the rush: the speaker stays the rush itself. */}
			{background.length ? (
				<BackgroundDefs id={BACKGROUND_ID} background={theme.grade!.background!} split={split} size={{width: edl.crop.sourceWidth * scale, height}} />
			) : null}
			{background.map((piece) => (
				<Sequence key={`bg-${piece.segment.id}`} {...span(piece.segment.outStart, piece.segment.outEnd)} premountFor={Math.round(fps * 0.5)}>
					<SegmentVideo segment={piece.segment} src={video(piece.matte.file)} crop={edl.crop} muted srcOffset={piece.offset} transparent background />
				</Sequence>
			))}
			{faceLight > 0 && face ? <FaceLight edl={edl} face={face} strength={faceLight} split={compare} /> : null}
			{theme.grade ? <Vignette grade={theme.grade} split={compare} /> : null}

			{edl.assets.map((asset) => (
				<Sequence key={asset.id} {...span(asset.start, asset.end)} premountFor={Math.round(fps * 0.5)}>
					<CutIn asset={asset} />
				</Sequence>
			))}

			{/* Texts and logos behind the head: under the speaker cutout. */}
			{edl.logos
				.filter((logo) => logo.behind)
				.map((logo) => (
					<Sequence key={logo.id} {...span(logo.start, logo.end)}>
						<Logo logo={logo} />
					</Sequence>
				))}
			{behindConcepts.map((concept) => (
					<Sequence key={concept.id} {...span(concept.start, concept.end)}>
						<Concept
							text={concept.text}
							duration={concept.end - concept.start}
							style={concept.style}
							head={concept.overHead ? headOver(edl, face, concept, {width, height}, theme.zoom) : null}
						/>
					</Sequence>
				))}

			{cutoutPieces(edl, mattes ?? []).map((piece) => (
				<Sequence key={piece.key} {...span(piece.from, piece.to)} premountFor={Math.round(fps * 0.5)}>
					<SegmentVideo segment={piece.segment} src={video(piece.matte.file)} crop={edl.crop} muted srcOffset={piece.offset} transparent />
					{/* The cutout covers the face: its light again on top. */}
					{faceLight > 0 && face ? <FaceLight edl={edl} face={face} strength={faceLight} split={compare} from={piece.from} /> : null}
				</Sequence>
			))}

			{edl.gauges.map((gauge) => (
				<Sequence key={gauge.id} {...span(gauge.start, gauge.end)}>
					<Gauge gauge={gauge} />
				</Sequence>
			))}

			{edl.diagrams.map((diagram) => (
				<Sequence key={diagram.id} {...span(diagram.start, diagram.end)}>
					<DiagramLayer diagram={diagram} slug={edl.slug} templates={diagrams} />
				</Sequence>
			))}

			{edl.logos
				.filter((logo) => !logo.behind)
				.map((logo) => (
					<Sequence key={logo.id} {...span(logo.start, logo.end)}>
						<Logo logo={logo} />
					</Sequence>
				))}

			{edl.concepts.filter((concept) => !behindConcepts.includes(concept)).map((concept) => (
				<Sequence key={concept.id} {...span(concept.start, concept.end)}>
					<Concept text={concept.text} duration={concept.end - concept.start} style={concept.style} />
				</Sequence>
			))}

			<Captions blocks={edl.captions} hiddenDuring={edl.hideCaptionsDuringConcepts ? edl.concepts : []} />

			{edl.overlaySubscribe && subscribeFile ? (
				<Sequence {...span(edl.overlaySubscribe.start, edl.overlaySubscribe.end)}>
					<Subscribe overlay={edl.overlaySubscribe} src={video(subscribeFile)} />
				</Sequence>
			) : null}

			{!muted && !preview && audio.voice ? <Audio src={video(audio.voice)} /> : null}
			{!muted && !preview && audio.music ? <Audio src={video(audio.music)} /> : null}
			{!muted && preview && edl.music ? <Audio src={video(edl.music.file)} volume={theme.audio.previewMusicGain} loop /> : null}
			{!muted
				? edl.sfx.map((sfx, index) => (
						<Sequence
							key={`${sfx.time}-${sfx.file}-${sfx.reason}-${index}`}
							from={toFrame(sfx.time)}
							durationInFrames={Math.max(1, toFrame(sfx.duration ?? SFX_MAX_S))}
							layout="none"
						>
							<SfxClip
								sfx={sfx}
								index={index}
								gain={preview ? theme.audio.previewSfxGain * (sfx.gain ?? 1) : (audio.sfxGains?.[sfx.file] ?? 0.3) * (sfx.gain ?? 1)}
							/>
						</Sequence>
					))
				: null}

			{compare !== undefined ? <CompareLine x={compare * width} /> : null}
			{overlays?.safeZone || overlays?.face ? (
				<Overlays edl={edl} safeZone={Boolean(overlays.safeZone)} face={Boolean(overlays.face)} analysis={overlays.analysis} />
			) : null}
		</AbsoluteFill>
	);
};

export const Main: React.FC<MainProps> = (props) => {
	const ready = useFonts(props.theme, props.edl, props.media.libraryBase);
	return (
		<CompositionProvider theme={props.theme} media={props.media}>
			{ready ? <Layers {...props} /> : <AbsoluteFill style={{backgroundColor: '#000'}} />}
		</CompositionProvider>
	);
};
