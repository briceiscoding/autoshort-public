// Styles tab: the look of each type of text (captions, highlighted words, concepts) for this video, saved as the
// default of every video on demand, plus the fonts of the library (upload a file or import a Google Fonts family).
// One concept can also get its own look (Inspector), then hand it to every concept ("apply to all").
import React, {useEffect, useRef, useState} from 'react';
import type {Concept, CutIn, Plan} from '../model/plan';
import {captionLimits, cleanKey, fontFamilyOf, type GradeClean, type Theme, type FrameStyle, type FrameStyleKind, type FrameStylePatch, type TextStyle, type TextStyleKind, type TextStylePatch} from '../model/theme';
import {
	DEFAULT_GRADE,
	GRADE_PRESETS,
	GradeDefs,
	NEUTRAL_BACKGROUND,
	NEUTRAL_CORRECTION,
	SCENES,
	Vignette,
	applyScene,
	backgroundActive,
	gradeFilter,
	type Grade,
	type GradeBackground,
	type GradeCorrection,
} from '../composition/grade';
import {backgroundPieces} from '../composition/Main';
import {JobsPanel} from './Panels';
import {activeMattes} from './prepared';
import {estimateCorrection, sampleFrames} from './autoEnhance';
import {mediaUrl} from '../composition/context';
import {api} from './api';
import {useDerived} from './context';
import {editor, useEditor} from './editorStore';
import * as ops from './ops';
import {HelpLink} from './Help';
import {Icon} from './icons';
import {listenSfx} from './listen';

const apply = editor.apply.bind(editor);

type Target = TextStyleKind | FrameStyleKind | 'grade' | 'diagram';
const isFrame = (t: Exclude<Target, 'grade' | 'diagram'>): t is FrameStyleKind => t === 'screen' || t === 'bg';

const LABELS: Record<Target, {title: string; hint: string}> = {
	caption: {title: 'Captions', hint: 'Every caption block. Drag the block on the preview to move all captions.'},
	highlight: {title: 'Highlighted words', hint: 'Important words inside the captions: their background box, its corners and border (Transcript tab: select a word, Highlight).'},
	concept: {title: 'Concepts', hint: 'Big words at the top. Drag one on the preview to move every concept.'},
	keyword: {title: 'CTA word', hint: 'The word viewers must comment (e.g. MONTAGE): its own look inside the captions, quotes included (Transcript tab: select the word, CTA word).'},
	screen: {title: 'Screen pictures', hint: 'Pictures and videos in "screen" mode (card over the blurred video): corners, border, shadow.'},
	bg: {title: 'Behind-head pictures', hint: 'Pictures in "bg" mode (behind your head): corners, border, shadow.'},
	diagram: {title: 'Diagrams', hint: 'Animated diagrams: drawing style, grid, line, font of the labels and their sounds.'},
	grade: {title: 'Colour', hint: 'Colour grade of the filmed video (you, not the pictures or texts): pick a look, then its intensity and the brightness. Preview and export look the same.'},
};

/* ---------------- fonts ---------------- */

let fontCache: string[] | null = null;
const fontListeners = new Set<(fonts: string[]) => void>();

const refreshFonts = async () => {
	fontCache = await api.fonts();
	fontListeners.forEach((l) => l(fontCache!));
};

const useFonts = (): string[] => {
	const [fonts, setFonts] = useState<string[]>(fontCache ?? []);
	useEffect(() => {
		fontListeners.add(setFonts);
		if (!fontCache) refreshFonts().catch(() => {});
		return () => {
			fontListeners.delete(setFonts);
		};
	}, []);
	return fonts;
};

// Loads a library font in the editor page, for the sample next to the font list.
const loadedSamples = new Set<string>();
const useFontSample = (file: string) => {
	useEffect(() => {
		if (loadedSamples.has(file)) return;
		loadedSamples.add(file);
		new FontFace(fontFamilyOf(file), `url('/library/${file.split('/').map(encodeURIComponent).join('/')}')`)
			.load()
			.then((face) => document.fonts.add(face))
			.catch(() => loadedSamples.delete(file));
	}, [file]);
};

const fontLabel = (file: string) => file.replace(/^fonts\//, '').replace(/\.(ttf|otf|woff2?)$/i, '');

export const FontPicker: React.FC<{value: string; onChange: (file: string) => void}> = ({value, onChange}) => {
	const fonts = useFonts();
	const [google, setGoogle] = useState('');
	const [busy, setBusy] = useState('');
	const [error, setError] = useState('');
	useFontSample(value);

	const run = async (label: string, job: () => Promise<string[]>) => {
		setBusy(label);
		setError('');
		try {
			const added = await job();
			await refreshFonts();
			if (added[0]) onChange(added.find((f) => /Regular|Bold/.test(f)) ?? added[0]);
		} catch (e) {
			setError(String(e instanceof Error ? e.message : e));
		} finally {
			setBusy('');
		}
	};

	return (
		<div className="font-picker">
			<label className="field">
				<span>Font</span>
				<select value={value} onChange={(e) => onChange(e.target.value)}>
					{!fonts.includes(value) ? <option value={value}>{fontLabel(value)}</option> : null}
					{fonts.map((f) => (
						<option key={f} value={f}>
							{fontLabel(f)}
						</option>
					))}
				</select>
			</label>
			<div className="font-sample" style={{fontFamily: fontFamilyOf(value)}}>
				Aa Bb Éé 123 — Sous-titre
			</div>
			<div className="row">
				<input
					className="grow"
					value={google}
					placeholder="Google Fonts family, e.g. Bebas Neue"
					onChange={(e) => setGoogle(e.target.value)}
					onKeyDown={(e) => e.key === 'Enter' && google.trim() && run('google', async () => (await api.importGoogleFont(google)).files)}
				/>
				<button className="small" disabled={!google.trim() || Boolean(busy)} onClick={() => run('google', async () => (await api.importGoogleFont(google)).files)}>
					{busy === 'google' ? 'Importing…' : 'Import'}
				</button>
				<label className="button small">
					{busy === 'file' ? 'Adding…' : 'Add a font file'}
					<input
						type="file"
						accept=".ttf,.otf,.woff,.woff2"
						multiple
						hidden
						onChange={(e) => {
							const files = [...(e.target.files ?? [])];
							e.target.value = '';
							if (files.length) run('file', async () => Promise.all(files.map(async (f) => (await api.uploadFont(f)).file)));
						}}
					/>
				</label>
			</div>
			{error ? <p className="error small">{error}</p> : null}
			<p className="muted small">Fonts go to library/fonts and are available in every video. Pick a Bold file for a real bold.</p>
		</div>
	);
};

/* ---------------- style editor ---------------- */

const Slider: React.FC<{label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void}> = ({
	label,
	value,
	min,
	max,
	step = 1,
	unit = '',
	onChange,
}) => (
	<label className="field slider">
		<span>
			{label}
			<input type="number" className="num" value={value} step={step} onChange={(e) => e.target.value !== '' && onChange(Number(e.target.value))} />
			{unit}
		</span>
		<input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
	</label>
);

const ColorField: React.FC<{label: string; value: string; onChange: (v: string) => void}> = ({label, value, onChange}) => (
	<label className="field color">
		<span>{label}</span>
		<input type="color" value={value} onChange={(e) => onChange(e.target.value.toUpperCase())} />
	</label>
);

const Toggle: React.FC<{label: string; value: boolean; onChange: (v: boolean) => void}> = ({label, value, onChange}) => (
	<label className="check">
		<input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} /> {label}
	</label>
);

const DEFAULT_STROKE = {width: 4, color: '#000000'};
const DEFAULT_SHADOW = {x: 0, y: 6, blur: 14, color: '#000000', opacity: 0.5};
const DEFAULT_BACKGROUND = {color: '#000000', opacity: 1, radius: 14, padX: 14, padY: 6};
const DEFAULT_BORDER = {width: 6, color: '#FFFFFF', opacity: 1};

// canvas: size of the video (format width x height) for the position sliders.
export const StyleEditor: React.FC<{style: TextStyle; onChange: (patch: TextStylePatch) => void; position?: boolean; quotes?: boolean; canvas?: {width: number; height: number}}> = ({
	style,
	onChange,
	position = true,
	quotes = false,
	canvas = {width: 1080, height: 1920},
}) => {
	const {stroke, shadow, background} = style;
	return (
		<div className="style-editor">
			<FontPicker value={style.font} onChange={(font) => onChange({font})} />
			<Slider label="Size" value={style.size} min={20} max={300} unit="px" onChange={(size) => onChange({size})} />
			<div className="row">
				<Toggle label="Bold" value={style.bold} onChange={(bold) => onChange({bold})} />
				<Toggle label="Italic" value={style.italic} onChange={(italic) => onChange({italic})} />
				<Toggle label="UPPERCASE" value={style.uppercase} onChange={(uppercase) => onChange({uppercase})} />
				<ColorField label="Colour" value={style.color} onChange={(color) => onChange({color})} />
			</div>
			{quotes ? (
				<label className="field">
					<span>Quotes</span>
					<select value={style.quotes ?? ''} onChange={(e) => onChange({quotes: (e.target.value || undefined) as TextStyle['quotes']})}>
						<option value="">None</option>
						<option value="french">« MONTAGE »</option>
						<option value="english">“MONTAGE”</option>
					</select>
				</label>
			) : null}
			<div className="row">
				<Slider label="Letter spacing" value={style.letterSpacing} min={-10} max={40} unit="px" onChange={(letterSpacing) => onChange({letterSpacing})} />
				<Slider label="Line height" value={style.lineHeight} min={0.7} max={2} step={0.05} onChange={(lineHeight) => onChange({lineHeight})} />
			</div>

			<fieldset>
				<legend>
					<Toggle label="Outline" value={Boolean(stroke)} onChange={(on) => onChange({stroke: on ? DEFAULT_STROKE : null})} />
				</legend>
				{stroke ? (
					<div className="row">
						<Slider label="Width" value={stroke.width} min={0} max={30} unit="px" onChange={(width) => onChange({stroke: {...stroke, width}})} />
						<ColorField label="Colour" value={stroke.color} onChange={(color) => onChange({stroke: {...stroke, color}})} />
					</div>
				) : null}
			</fieldset>

			<fieldset>
				<legend>
					<Toggle label="Shadow" value={Boolean(shadow)} onChange={(on) => onChange({shadow: on ? DEFAULT_SHADOW : null})} />
				</legend>
				{shadow ? (
					<>
						<div className="row">
							<Slider label="X" value={shadow.x} min={-40} max={40} unit="px" onChange={(x) => onChange({shadow: {...shadow, x}})} />
							<Slider label="Y" value={shadow.y} min={-40} max={40} unit="px" onChange={(y) => onChange({shadow: {...shadow, y}})} />
						</div>
						<div className="row">
							<Slider label="Blur" value={shadow.blur} min={0} max={80} unit="px" onChange={(blur) => onChange({shadow: {...shadow, blur}})} />
							<Slider label="Opacity" value={shadow.opacity} min={0} max={1} step={0.05} onChange={(opacity) => onChange({shadow: {...shadow, opacity}})} />
							<ColorField label="Colour" value={shadow.color} onChange={(color) => onChange({shadow: {...shadow, color}})} />
						</div>
					</>
				) : null}
			</fieldset>

			<fieldset>
				<legend>
					<Toggle label="Background box" value={Boolean(background)} onChange={(on) => onChange({background: on ? DEFAULT_BACKGROUND : null})} />
				</legend>
				{background ? (
					<>
						<div className="row">
							<ColorField label="Colour" value={background.color} onChange={(color) => onChange({background: {...background, color}})} />
							<Slider label="Opacity" value={background.opacity} min={0} max={1} step={0.05} onChange={(opacity) => onChange({background: {...background, opacity}})} />
							<Slider label="Corners" value={background.radius} min={0} max={80} unit="px" onChange={(radius) => onChange({background: {...background, radius}})} />
						</div>
						<div className="row">
							<Slider label="Padding x" value={background.padX} min={0} max={80} unit="px" onChange={(padX) => onChange({background: {...background, padX}})} />
							<Slider label="Padding y" value={background.padY} min={0} max={60} unit="px" onChange={(padY) => onChange({background: {...background, padY}})} />
						</div>
						<div className="row">
							<Slider
								label="Border"
								value={background.borderWidth ?? 0}
								min={0}
								max={20}
								unit="px"
								onChange={(borderWidth) => onChange({background: {...background, borderWidth, borderColor: background.borderColor ?? '#FFFFFF'}})}
							/>
							<ColorField
								label="Border colour"
								value={background.borderColor ?? '#FFFFFF'}
								onChange={(borderColor) => onChange({background: {...background, borderColor}})}
							/>
						</div>
					</>
				) : null}
			</fieldset>

			{position ? (
				<fieldset>
					<legend>Position (or drag it on the preview)</legend>
					<div className="row">
						<Slider label="Centre x" value={style.x} min={0} max={canvas.width} onChange={(x) => onChange({x})} />
						<Slider label="Centre y" value={style.y} min={0} max={canvas.height} onChange={(y) => onChange({y})} />
					</div>
					<Slider label="Max width" value={style.maxWidth} min={200} max={canvas.width} unit="px" onChange={(maxWidth) => onChange({maxWidth})} />
				</fieldset>
			) : null}
		</div>
	);
};

/* ---------------- picture frames ---------------- */

export const FrameEditor: React.FC<{frame: FrameStyle; onChange: (patch: FrameStylePatch) => void}> = ({frame, onChange}) => {
	const {border, shadow} = frame;
	return (
		<div className="style-editor">
			<Slider label="Rounded corners" value={frame.radius} min={0} max={200} unit="px" onChange={(radius) => onChange({radius})} />
			<fieldset>
				<legend>
					<Toggle label="Border" value={Boolean(border)} onChange={(on) => onChange({border: on ? DEFAULT_BORDER : null})} />
				</legend>
				{border ? (
					<div className="row">
						<Slider label="Thickness" value={border.width} min={0} max={60} unit="px" onChange={(width) => onChange({border: {...border, width}})} />
						<Slider label="Opacity" value={border.opacity} min={0} max={1} step={0.05} onChange={(opacity) => onChange({border: {...border, opacity}})} />
						<ColorField label="Colour" value={border.color} onChange={(color) => onChange({border: {...border, color}})} />
					</div>
				) : null}
			</fieldset>
			<fieldset>
				<legend>
					<Toggle label="Shadow" value={Boolean(shadow)} onChange={(on) => onChange({shadow: on ? DEFAULT_SHADOW : null})} />
				</legend>
				{shadow ? (
					<>
						<div className="row">
							<Slider label="X" value={shadow.x} min={-60} max={60} unit="px" onChange={(x) => onChange({shadow: {...shadow, x}})} />
							<Slider label="Y" value={shadow.y} min={-60} max={60} unit="px" onChange={(y) => onChange({shadow: {...shadow, y}})} />
						</div>
						<div className="row">
							<Slider label="Blur" value={shadow.blur} min={0} max={120} unit="px" onChange={(blur) => onChange({shadow: {...shadow, blur}})} />
							<Slider label="Opacity" value={shadow.opacity} min={0} max={1} step={0.05} onChange={(opacity) => onChange({shadow: {...shadow, opacity}})} />
							<ColorField label="Colour" value={shadow.color} onChange={(color) => onChange({shadow: {...shadow, color}})} />
						</div>
					</>
				) : null}
			</fieldset>
		</div>
	);
};

// Inspector section of one screen / bg picture: its own frame, or the frame of its kind in this video.
export const CutInFrameSection: React.FC<{cutIn: CutIn}> = ({cutIn}) => {
	const {edl} = useDerived();
	const resolved = edl.assets.find((a) => a.id === cutIn.id)?.frame;
	const [open, setOpen] = useState(Boolean(cutIn.frame));
	if (!resolved || cutIn.mode === 'full') return null;
	const kind = ops.frameKindOf(cutIn.mode);
	return (
		<fieldset>
			<legend>Frame (corners, border, shadow)</legend>
			<div className="row">
				<span className={`tag ${cutIn.frame ? 'warn' : 'ok'}`}>{cutIn.frame ? 'own frame' : `${kind} pictures frame`}</span>
				<button className="small" onClick={() => setOpen((o) => !o)}>
					{open ? 'Hide' : 'Edit this picture only'}
				</button>
				{cutIn.frame ? (
					<>
						<button className="small primary" onClick={() => apply((p) => ops.applyFrameToAll(p, cutIn.id))} title={`Every ${kind} picture of this video takes this frame`}>
							Apply to all {kind} pictures
						</button>
						<button className="small" onClick={() => apply((p) => ops.clearCutInFrame(p, cutIn.id))}>
							Back to the common frame
						</button>
					</>
				) : null}
				<button className="small" onClick={() => editor.select({kind: 'textStyle', target: kind})}>
					Edit all {kind} pictures…
				</button>
			</div>
			{open ? <FrameEditor frame={resolved} onChange={(patch) => apply((p) => ops.setCutInFrame(p, cutIn.id, patch))} /> : null}
		</fieldset>
	);
};

/* ---------------- colour grade ---------------- */

// One still of the video at the playhead (rush frame, framed like the output), to show each look on.
const useStill = (): string | null => {
	const {slug, edl} = useDerived();
	const time = useEditor((s) => s.time);
	const [still, setStill] = useState<string | null>(null);
	const segment = edl.segments.find((s) => time >= s.outStart && time < s.outEnd) ?? edl.segments[0];
	// Half a second steps: scrubbing does not decode a frame on every move.
	const rushTime = segment ? Math.round((segment.srcStart + Math.max(0, time - segment.outStart)) * 2) / 2 : 0;
	const {crop, width, height, source} = edl;
	useEffect(() => {
		let alive = true;
		const v = document.createElement('video');
		v.muted = true;
		v.preload = 'auto';
		v.addEventListener('loadedmetadata', () => (v.currentTime = Math.min(rushTime, Math.max(0, v.duration - 0.1))), {once: true});
		v.addEventListener(
			'seeked',
			() => {
				const h = 320;
				const w = Math.round((h * width) / height);
				const canvas = document.createElement('canvas');
				canvas.width = w;
				canvas.height = h;
				canvas.getContext('2d')!.drawImage(v, crop.x, crop.y, crop.width, crop.height, 0, 0, w, h);
				if (alive) setStill(canvas.toDataURL('image/jpeg', 0.85));
			},
			{once: true},
		);
		v.src = mediaUrl(`/media/${encodeURIComponent(slug)}`, source);
		return () => {
			alive = false;
			v.removeAttribute('src');
			v.load();
		};
	}, [slug, source, rushTime, crop.x, crop.y, crop.width, crop.height, width, height]);
	return still;
};

const SIGNED = (v: number) => (v > 0 ? `+${v}` : `${v}`);

// A slider with a button that puts its default value back (shown only when the value differs).
const ResetSlider: React.FC<{label: string; value: number; neutral: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void}> = ({
	neutral,
	...props
}) => (
	<div className="row grade-slider">
		<Slider {...props} />
		{Math.abs(props.value - neutral) > 1e-6 ? (
			<button className="small icon-only" title="Back to the default value" onClick={() => props.onChange(neutral)}>
				↺
			</button>
		) : null}
	</div>
);

type CorrectionKey = Exclude<keyof GradeCorrection, 'on'>;
// Slider of each correction value: shown in percent (exposure in stops).
const CORRECTION_SLIDERS: {key: CorrectionKey; label: string; scale: number; min: number; max: number; step: number; unit?: string}[] = [
	{key: 'exposure', label: 'Exposure', scale: 1, min: -1, max: 1, step: 0.05, unit: 'EV'},
	{key: 'contrast', label: 'Contrast', scale: 100, min: -100, max: 100, step: 1},
	{key: 'highlights', label: 'Highlights', scale: 100, min: -100, max: 100, step: 1},
	{key: 'shadows', label: 'Shadows', scale: 100, min: -100, max: 100, step: 1},
	{key: 'temperature', label: 'Temperature (+ warmer)', scale: 100, min: -100, max: 100, step: 1},
	{key: 'tint', label: 'Tint (+ magenta, - green)', scale: 100, min: -100, max: 100, step: 1},
	{key: 'saturation', label: 'Saturation', scale: 100, min: 0, max: 200, step: 1, unit: '%'},
];

type BackgroundKey = Exclude<keyof GradeBackground, 'on'>;
const BACKGROUND_SLIDERS: {key: BackgroundKey; label: string; min: number}[] = [
	{key: 'darken', label: 'Darker', min: 0},
	{key: 'desaturate', label: 'Less colour', min: 0},
	{key: 'temperature', label: 'Temperature (+ warmer, - cooler)', min: -100},
	{key: 'blur', label: 'Blur (keep it light: strong blur haloes the hair)', min: 0},
];

// Is the speaker cutout ready for the background treatment: kept segments covered by a background matte.
const BackgroundCutoutStatus: React.FC = () => {
	const {edl, video, theme} = useDerived();
	const covered = backgroundPieces(edl, activeMattes(video.prepared, theme.grade)).length;
	const total = edl.segments.length;
	if (total && covered === total) return <p className="small muted">Speaker cutout ready over the whole video.</p>;
	return (
		<div className="note warn">
			<span className="small">
				The background treatment needs the speaker cutout over the whole video ({covered} of {total} parts ready): until then those parts keep the
				plain colour. Compute it now (GPU, about a second per second of video), or let the export do it.
			</span>
			<JobsPanel standalone startType="preview" />
		</div>
	);
};

const NO_CLEAN: GradeClean = {on: false, denoise: 0, sharpen: 0, lutStrength: 1};
const lutLabel = (file: string) => file.replace(/^luts\//, '').replace(/\.cube$/i, '');

// Cleaned video: settings, LUT of the library (or a new .cube), and whether it is computed for these settings.
const CleanSection: React.FC<{grade: Grade; onChange: (grade: Grade) => void}> = ({grade, onChange}) => {
	const {video} = useDerived();
	const [luts, setLuts] = useState<string[]>([]);
	const input = useRef<HTMLInputElement>(null);
	const [message, setMessage] = useState('');
	const clean = grade.clean ?? NO_CLEAN;
	const set = (patch: Partial<GradeClean>) => onChange({...grade, clean: {...clean, ...patch}});
	const key = cleanKey(grade.clean);
	const ready = key !== null && Boolean(video.prepared.clean?.some((c) => c.key === key));
	useEffect(() => {
		api.luts().then(setLuts, () => setLuts([]));
	}, []);
	const upload = async (file: File) => {
		setMessage('');
		try {
			const {file: saved} = await api.uploadLut(file);
			setLuts(await api.luts());
			set({on: true, lut: saved, lutStrength: clean.lut ? clean.lutStrength : 1});
			setMessage(`${lutLabel(saved)} added to the library.`);
		} catch (e) {
			setMessage(String(e instanceof Error ? e.message : e));
		}
	};
	return (
		<fieldset>
			<legend>
				<Toggle label="Clean video (computed)" value={clean.on} onChange={(on) => set({on})} />
			</legend>
			<ResetSlider label="Noise reduction" value={Math.round(clean.denoise * 100)} neutral={0} min={0} max={100} unit="%" onChange={(v) => set({denoise: v / 100})} />
			<ResetSlider label="Sharpness" value={Math.round(clean.sharpen * 100)} neutral={0} min={0} max={100} unit="%" onChange={(v) => set({sharpen: v / 100})} />
			<label className="field">
				<span>LUT (.cube)</span>
				<select value={clean.lut ?? ''} onChange={(e) => set({lut: e.target.value || undefined})}>
					<option value="">None</option>
					{luts.map((l) => (
						<option key={l} value={l}>
							{lutLabel(l)}
						</option>
					))}
				</select>
			</label>
			{clean.lut ? (
				<ResetSlider label="LUT strength" value={Math.round(clean.lutStrength * 100)} neutral={100} min={0} max={100} unit="%" onChange={(v) => set({lutStrength: v / 100})} />
			) : null}
			<div className="row">
				<button className="small" onClick={() => input.current?.click()} title="A 3D LUT exported from DaVinci Resolve, Premiere, Photoshop… (.cube)">
					Add a .cube…
				</button>
				<input
					ref={input}
					type="file"
					accept=".cube"
					hidden
					onChange={(e) => {
						if (e.target.files?.[0]) upload(e.target.files[0]);
						e.target.value = '';
					}}
				/>
			</div>
			{message ? <p className="small muted">{message}</p> : null}
			{key === null ? (
				<p className="muted small">
					Computed once from your video, then played in the preview and the export: real noise reduction, sharpness and LUTs. Your filmed
					file is never changed.
				</p>
			) : ready ? (
				<p className="small muted">Cleaned video ready for these settings: the preview and the export play it.</p>
			) : (
				<div className="note warn">
					<span className="small">
						Not computed for these settings yet: the preview shows the video as filmed. Compute it now (GPU encoder, about a third of the video's
						length), or let the export do it.
					</span>
					<JobsPanel standalone startType="preview" />
				</div>
			)}
		</fieldset>
	);
};

const GradeEditor: React.FC<{grade: Grade; onChange: (grade: Grade) => void}> = ({grade, onChange}) => {
	const still = useStill();
	const {edl, slug, analysis, theme, reload} = useDerived();
	const background = grade.background ?? {...NEUTRAL_BACKGROUND, on: false};
	const setBackground = (patch: Partial<GradeBackground>) => onChange({...grade, background: {...background, ...patch}});
	const plan = useEditor((s) => s.plan)!;
	const overlays = useEditor((s) => s.overlays);
	const format = plan.output?.format ?? 'short';
	const [busy, setBusy] = useState('');
	const [message, setMessage] = useState('');
	const [presetName, setPresetName] = useState('');
	const current = GRADE_PRESETS[grade.preset] ? grade.preset : 'none';
	const correction = grade.correction ?? NEUTRAL_CORRECTION;
	const lookOn = grade.lookOn !== false;
	const setCorrection = (patch: Partial<GradeCorrection>) => onChange({...grade, correction: {...correction, ...patch}});
	const myPresets = theme.gradePresets ?? [];

	const autoEnhance = async () => {
		setBusy('auto');
		setMessage('');
		try {
			const frames = await sampleFrames(slug, edl, analysis);
			if (!frames.length) throw new Error('no kept segment to analyse');
			const auto = estimateCorrection(frames);
			onChange({...grade, correction: auto});
			setMessage(
				`Auto Enhance read ${frames.length} frames: exposure ${SIGNED(auto.exposure)} EV, temperature ${SIGNED(Math.round(auto.temperature * 100))}, contrast ${SIGNED(Math.round(auto.contrast * 100))}. Adjust any slider if needed.`,
			);
		} catch (e) {
			setMessage(`Auto Enhance failed: ${e instanceof Error ? e.message : String(e)}`);
		} finally {
			setBusy('');
		}
	};

	const savePresets = async (list: {name: string; grade: Grade}[], done: string) => {
		setBusy('presets');
		setMessage('');
		try {
			await api.patchTheme({gradePresets: list}, format);
			await reload();
			setMessage(done);
		} catch (e) {
			setMessage(String(e instanceof Error ? e.message : e));
		} finally {
			setBusy('');
		}
	};

	return (
		<div className="style-editor">
			<div className="row">
				<button className="primary" disabled={busy === 'auto'} onClick={autoEnhance} title="Reads 8 frames of the video and sets the correction: white balance, exposure, contrast, highlights, shadows, saturation">
					{busy === 'auto' ? 'Analysing…' : 'Auto Enhance'}
				</button>
				<label className="check" title="The video as filmed on the left of the preview, graded on the right">
					<input type="checkbox" checked={overlays.compare != null} onChange={(e) => editor.set({overlays: {...overlays, compare: e.target.checked ? 0.5 : null}})} /> Before / after
				</label>
				<button className="small" onClick={() => onChange({...DEFAULT_GRADE, skinProtect: 0, faceLight: 0, background: {...NEUTRAL_BACKGROUND, on: false}, clean: NO_CLEAN})} title="Removes the correction, the look, the brightness, the face light and the background treatment">
					Reset all
				</button>
			</div>
			{overlays.compare != null ? (
				<Slider label="Split" value={Math.round(overlays.compare * 100)} min={5} max={95} unit="%" onChange={(v) => editor.set({overlays: {...overlays, compare: v / 100}})} />
			) : null}
			{message ? <p className="small muted">{message}</p> : null}

			<fieldset>
				<legend>Studio looks</legend>
				<div className="row wrap">
					{Object.entries(SCENES).map(([key, scene]) => (
						<button key={key} className="small" title={scene.hint} onClick={() => onChange(applyScene(grade, scene))}>
							{scene.label}
						</button>
					))}
				</div>
				<p className="muted small">A look, a light on the face, protected skin and a treated background in one click. Your correction (Auto Enhance) is kept.</p>
			</fieldset>

			<fieldset>
				<legend>
					<Toggle label="Correction" value={correction.on} onChange={(on) => setCorrection({on})} />
				</legend>
				{CORRECTION_SLIDERS.map((s) => (
					<ResetSlider
						key={s.key}
						label={s.label}
						value={+(correction[s.key] * s.scale).toFixed(2)}
						neutral={NEUTRAL_CORRECTION[s.key] * s.scale}
						min={s.min}
						max={s.max}
						step={s.step}
						unit={s.unit}
						onChange={(v) => setCorrection({[s.key]: v / s.scale})}
					/>
				))}
			</fieldset>

			<fieldset>
				<legend>
					<Toggle label="Look" value={lookOn} onChange={(on) => onChange({...grade, lookOn: on})} />
				</legend>
				<div className="grade-grid" style={{['--grade-ratio' as string]: `${edl.width} / ${edl.height}`}}>
					{Object.entries(GRADE_PRESETS).map(([key, preset]) => {
						// Each look shown as it would be picked: with this video's correction, at the current intensity.
						const shown: Grade = {...grade, preset: key, lookOn: true, intensity: current === 'none' || grade.intensity === 0 ? 1 : grade.intensity};
						return (
							<button
								key={key}
								className={`grade-card ${key === current ? 'active' : ''}`}
								title={preset.hint}
								onClick={() => onChange({...grade, preset: key, lookOn: true, intensity: shown.intensity})}
							>
								<GradeDefs id={`as-grade-card-${key}`} grade={shown} />
								<span className="grade-still">
									{still ? <img src={still} alt="" style={{filter: gradeFilter(`as-grade-card-${key}`)}} /> : null}
									<Vignette grade={shown} />
								</span>
								<span className="grade-name">{preset.label}</span>
							</button>
						);
					})}
				</div>
				<p className="muted small">{GRADE_PRESETS[current].hint} The pictures show the frame at the playhead: move it to try another shot.</p>
				<ResetSlider label="Intensity" value={Math.round(grade.intensity * 100)} neutral={100} min={0} max={100} unit="%" onChange={(v) => onChange({...grade, intensity: Math.max(0, Math.min(1, v / 100))})} />
				<Toggle label="Vignette (darker corners)" value={grade.vignetteOn !== false} onChange={(on) => onChange({...grade, vignetteOn: on})} />
				<ResetSlider
					label="Skin protection (faces keep their natural colour)"
					value={Math.round((grade.skinProtect ?? 0) * 100)}
					neutral={0}
					min={0}
					max={100}
					unit="%"
					onChange={(v) => onChange({...grade, skinProtect: v / 100 || undefined})}
				/>
			</fieldset>

			<fieldset>
				<legend>Face light</legend>
				<ResetSlider
					label="Soft light on the face"
					value={Math.round((grade.faceLight ?? 0) * 100)}
					neutral={0}
					min={0}
					max={100}
					unit="%"
					onChange={(v) => onChange({...grade, faceLight: v / 100 || undefined})}
				/>
				<p className="muted small">
					{analysis?.face?.samples?.length
						? 'Follows your face, smoothed over time (no flicker).'
						: 'No face track for this video (import it again): the light does not show.'}
				</p>
			</fieldset>

			<fieldset>
				<legend>
					<Toggle label="Background (behind you)" value={background.on} onChange={(on) => setBackground({on})} />
				</legend>
				{BACKGROUND_SLIDERS.map((s) => (
					<ResetSlider
						key={s.key}
						label={s.label}
						value={Math.round(background[s.key] * 100)}
						neutral={0}
						min={s.min}
						max={100}
						onChange={(v) => setBackground({[s.key]: v / 100})}
					/>
				))}
				{backgroundActive(grade) ? <BackgroundCutoutStatus /> : <p className="muted small">Darker, calmer or blurred behind you, you stay as filmed: it uses the speaker cutout.</p>}
			</fieldset>

			<CleanSection grade={grade} onChange={onChange} />

			<ResetSlider label="Brightness (mid tones)" value={Math.round(grade.brightness * 100)} neutral={0} min={-50} max={50} onChange={(v) => onChange({...grade, brightness: Math.max(-0.5, Math.min(0.5, v / 100))})} />

			<fieldset>
				<legend>My presets</legend>
				{myPresets.length ? (
					<div className="my-presets">
						{myPresets.map((p, i) => (
							<div key={`${p.name}-${i}`} className="row">
								<span className="grow">{p.name}</span>
								<button className="small" onClick={() => onChange(p.grade)} title="Correction, look and brightness of this preset">
									Apply
								</button>
								<button className="small" disabled={busy === 'presets'} onClick={() => savePresets(myPresets.filter((_, j) => j !== i), `Preset "${p.name}" deleted.`)}>
									Delete
								</button>
							</div>
						))}
					</div>
				) : (
					<p className="muted small">Save this video's colour (correction, look, brightness) to reuse it on your other videos.</p>
				)}
				<div className="row">
					<input className="grow" value={presetName} placeholder="Preset name, e.g. Office morning" onChange={(e) => setPresetName(e.target.value)} />
					<button
						className="small"
						disabled={!presetName.trim() || busy === 'presets'}
						onClick={() => {
							const name = presetName.trim();
							savePresets([...myPresets.filter((p) => p.name !== name), {name, grade}], `Preset "${name}" saved.`);
							setPresetName('');
						}}
					>
						Save current
					</button>
				</div>
			</fieldset>
		</div>
	);
};

/* ---------------- caption blocks ---------------- */

// Re-splits every caption block with the limits of the current caption size (captionLimits).
/* ---------------- diagrams ---------------- */

// A sound of library/sfx, or none.
const SfxSelect: React.FC<{label: string; value: string | null; files: string[]; onChange: (file: string | null) => void}> = ({label, value, files, onChange}) => (
	<label className="field">
		<span>{label}</span>
		<span className="row">
			<select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
				<option value="">No sound</option>
				{value && !files.includes(value) ? <option value={value}>{value} (missing)</option> : null}
				{files.map((f) => (
					<option key={f} value={f}>
						{f}
					</option>
				))}
			</select>
			{value ? (
				<button className="icon-btn" title="Listen" aria-label="Listen" onClick={() => listenSfx(value)}>
					<Icon name="play" />
				</button>
			) : null}
		</span>
	</label>
);

const DiagramEditor: React.FC<{theme: Theme; onChange: (patch: ops.DiagramPatch) => void}> = ({theme, onChange}) => {
	const [files, setFiles] = useState<string[]>([]);
	useEffect(() => {
		api.sfx().then(setFiles).catch(() => setFiles([]));
	}, []);
	const d = theme.diagrams;
	const font = theme.fonts.diagram ?? theme.fonts.display;
	return (
		<div className="style-editor">
			<fieldset>
				<legend>Drawing</legend>
				<label className="field">
					<span>Style</span>
					<select value={d.style ?? 'marker'} onChange={(e) => onChange({diagrams: {style: e.target.value as 'marker' | 'sketch'}})}>
						<option value="marker">Marker: steady line, rounded, waving grid</option>
						<option value="sketch">Sketch: pencil line that trembles</option>
					</select>
				</label>
				<Slider label="Grid squares" value={d.grid} min={48} max={384} step={8} unit="px" onChange={(grid) => onChange({diagrams: {grid}})} />
				<Slider label="Line thickness" value={d.strokeWidth} min={3} max={30} step={0.5} unit="px" onChange={(strokeWidth) => onChange({diagrams: {strokeWidth}})} />
			</fieldset>
			<fieldset>
				<legend>Font of the labels</legend>
				<FontPicker value={font.file} onChange={(file) => onChange({font: {family: fontFamilyOf(file), file}})} />
			</fieldset>
			<fieldset>
				<legend>Sounds</legend>
				<SfxSelect label="When a diagram opens" value={theme.sfx.diagramOpen} files={files} onChange={(diagramOpen) => onChange({sfx: {diagramOpen}})} />
				<SfxSelect label="Each element drawn" value={theme.sfx.diagramElement} files={files} onChange={(diagramElement) => onChange({sfx: {diagramElement}})} />
				<p className="muted small">To silence one diagram only: select it, then untick its sounds in the Inspector.</p>
			</fieldset>
		</div>
	);
};

export const ResplitButton: React.FC<{theme: Theme}> = ({theme}) => {
	const {maxWords, maxChars} = captionLimits(theme);
	return (
		<button
			className="small"
			title={`Blocks of ${maxWords} words / ${maxChars} characters at most at this caption size; your manual block starts are replaced`}
			onClick={() => apply((p) => ({...p, words: ops.autoBlocks([...p.words].sort((a, b) => a.start - b.start), maxWords, maxChars)}))}
		>
			Re-split captions
		</button>
	);
};

// Under the caption style: how many words fit per block at this size, and the button that re-splits with it.
const CaptionBlocksNote: React.FC<{theme: Theme}> = ({theme}) => {
	const {maxWords, maxChars} = captionLimits(theme);
	return (
		<div className="row note">
			<span className="small">
				At {theme.textStyles.caption.size} px: up to {maxWords} words / {maxChars} characters per block
				{theme.captions.baseSize ? ' (a smaller font fits more)' : ''}. Existing blocks change only when you re-split.
			</span>
			<ResplitButton theme={theme} />
		</div>
	);
};

/* ---------------- Styles tab ---------------- */

export const StylesPanel: React.FC = () => {
	const selection = useEditor((s) => s.selection);
	const plan = useEditor((s) => s.plan)!;
	const {theme, reload} = useDerived();
	// The defaults are per format: theme.json for the shorts, theme.landscape.json for YouTube 16:9.
	const format = plan.output?.format ?? 'short';
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState('');
	const target: Target = selection?.kind === 'textStyle' ? selection.target : 'caption';

	useEffect(() => {
		if (selection?.kind !== 'textStyle') editor.select({kind: 'textStyle', target});
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	const overridden =
		target === 'grade'
			? Boolean(plan.themeOverrides?.grade)
			: target === 'diagram'
				? ops.hasVideoDiagram(plan)
				: Boolean((plan.themeOverrides?.[isFrame(target) ? 'frameStyles' : 'textStyles'] as Record<string, unknown> | undefined)?.[target]);
	const ownLooks =
		target === 'grade' || target === 'diagram'
			? 0
			: isFrame(target)
				? plan.cutIns.filter((c) => c.frame && ops.frameKindOf(c.mode) === target).length
				: plan.concepts.filter((c) => c.style).length;
	const clear = (p: Plan) =>
		target === 'grade' ? ops.setVideoGrade(p, undefined) : target === 'diagram' ? ops.clearVideoDiagram(p) : isFrame(target) ? ops.clearVideoFrame(p, target) : ops.clearVideoStyle(p, target);
	const dropOwn = (p: Plan): Plan =>
		target !== 'grade' && target !== 'diagram' && isFrame(target)
			? {...p, cutIns: p.cutIns.map(({frame, ...c}) => (ops.frameKindOf(c.mode) === target ? c : {...c, ...(frame ? {frame} : {})}))}
			: {...p, concepts: p.concepts.map(({style: _s, ...c}) => c)};
	const defaultPatch = (): Record<string, unknown> =>
		target === 'grade'
			? {grade: theme.grade ?? DEFAULT_GRADE}
			: target === 'diagram'
				? {
						diagrams: {style: theme.diagrams.style ?? 'marker', grid: theme.diagrams.grid, strokeWidth: theme.diagrams.strokeWidth},
						fonts: {diagram: theme.fonts.diagram ?? theme.fonts.display},
						sfx: {diagramOpen: theme.sfx.diagramOpen, diagramElement: theme.sfx.diagramElement},
					}
				: isFrame(target)
				? {frameStyles: {[target]: theme.frameStyles[target]}}
				: {textStyles: {[target]: theme.textStyles[target]}};

	const saveAsDefault = async () => {
		setSaving(true);
		setMessage('');
		try {
			await api.patchTheme(defaultPatch(), format);
			await reload();
			apply(clear);
			setMessage(format === 'landscape' ? 'Saved as the default of every YouTube 16:9 video.' : 'Saved as the default of every short.');
		} catch (e) {
			setMessage(String(e instanceof Error ? e.message : e));
		} finally {
			setSaving(false);
		}
	};

	return (
		<div className="inspector styles">
			<nav className="subtabs">
				{(Object.keys(LABELS) as Target[]).map((k) => (
					<button key={k} className={k === target ? 'active' : ''} onClick={() => editor.select({kind: 'textStyle', target: k})}>
						{LABELS[k].title}
					</button>
				))}
				<HelpLink to="styles" />
			</nav>
			<p className="muted small">{LABELS[target].hint}</p>
			<div className="row">
				<span className={`tag ${overridden ? 'warn' : 'ok'}`}>{overridden ? 'changed for this video' : 'default style'}</span>
				{overridden ? (
					<button className="small" onClick={() => apply(clear)}>
						Back to the default
					</button>
				) : null}
				<button className="small primary" disabled={!overridden || saving} onClick={saveAsDefault} title={format === 'landscape' ? 'Write this style in theme/theme.landscape.json' : 'Write this style in theme/theme.json'}>
					{saving ? 'Saving…' : format === 'landscape' ? 'Save as default for all 16:9 videos' : 'Save as default for all shorts'}
				</button>
			</div>
			{message ? <p className="small muted">{message}</p> : null}
			{target !== 'grade' && target !== 'diagram' && ownLooks ? (
				<div className="row note warn">
					<span className="small">
						{ownLooks} {target !== 'concept' ? 'picture(s) have their own frame' : 'concept(s) have their own look'} and ignore part of this style.
					</span>
					<button className="small" onClick={() => apply(dropOwn)}>
						Remove them
					</button>
				</div>
			) : null}
			{target === 'grade' ? (
				<GradeEditor grade={theme.grade ?? DEFAULT_GRADE} onChange={(grade) => apply((p) => ops.setVideoGrade(p, grade))} />
			) : target === 'diagram' ? (
				<DiagramEditor theme={theme} onChange={(patch) => apply((p) => ops.setVideoDiagram(p, patch))} />
			) : isFrame(target) ? (
				<FrameEditor frame={theme.frameStyles[target]} onChange={(patch) => apply((p) => ops.setVideoFrame(p, target, patch))} />
			) : (
				<StyleEditor style={theme.textStyles[target]} position={target !== 'highlight' && target !== 'keyword'} quotes={target === 'keyword'} canvas={theme.format} onChange={(patch) => apply((p) => ops.setVideoStyle(p, target, patch))} />
			)}
			{target === 'caption' ? <CaptionBlocksNote theme={theme} /> : null}
		</div>
	);
};

// Inspector section of one concept: its own look, or the concept style of the video.
export const ConceptStyleSection: React.FC<{concept: Concept}> = ({concept}) => {
	const {edl, theme} = useDerived();
	const resolved = edl.concepts.find((c) => c.id === concept.id)?.style;
	const [open, setOpen] = useState(Boolean(concept.style));
	if (!resolved) return null;
	return (
		<fieldset>
			<legend>Look</legend>
			<div className="row">
				<span className={`tag ${concept.style ? 'warn' : 'ok'}`}>{concept.style ? 'own look' : 'concepts style'}</span>
				<button className="small" onClick={() => setOpen((o) => !o)}>
					{open ? 'Hide' : 'Edit this concept only'}
				</button>
				{concept.style ? (
					<>
						<button className="small primary" onClick={() => apply((p) => ops.applyConceptStyleToAll(p, concept.id, theme.concepts.behindHead ?? false))} title="Every concept of this video takes this look">
							Apply to all concepts
						</button>
						<button className="small" onClick={() => apply((p) => ops.clearConceptStyle(p, concept.id))}>
							Back to the concepts style
						</button>
					</>
				) : null}
				<button className="small" onClick={() => editor.select({kind: 'textStyle', target: 'concept'})}>
					Edit all concepts…
				</button>
			</div>
			{open ? <StyleEditor style={resolved} canvas={theme.format} onChange={(patch) => apply((p) => ops.setConceptStyle(p, concept.id, patch))} /> : null}
			<p className="muted small">Drag the concept on the preview to move it, drag its corner to resize it.</p>
		</fieldset>
	);
};
