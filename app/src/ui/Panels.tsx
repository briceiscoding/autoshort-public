import React, {useContext, useEffect, useMemo, useRef, useState} from 'react';
import {TEMPLATE_INFO} from '../composition/diagrams/templates';
import {outputToRush, rushToOutput, segmentOfWord} from '../edl/time';
import type {LintWarning} from '../lint/lint';
import {networkOf, parsePlan, type Diagram, type Network} from '../model/plan';
import {api, type HistoryItem, type JobInfo} from './api';
import {DerivedContext, fmtTime, player, useDerived} from './context';
import {editor, useEditor, type Selection} from './editorStore';
import * as ops from './ops';
import {FileDrop} from './FileDrop';
import {BrandIcon, Icon, type IconName} from './icons';
import {FreeLinks} from './links';
import {DeleteSound} from './DeleteSound';
import {listenSfx} from './listen';
import {HelpLink} from './Help';
import {ResplitButton} from './Styles';

/* ---------------- checks ---------------- */

const selectionOf = (w: LintWarning): Selection => {
	if (!w.ref) return null;
	if (w.ref.kind === 'word' || w.ref.kind === 'caption') return {kind: 'word', id: w.ref.id};
	if (['concept', 'logo', 'cutIn', 'gauge', 'diagram', 'sfx'].includes(w.ref.kind)) return {kind: w.ref.kind as 'logo', id: w.ref.id};
	return null;
};

// Re-transcription asked from a check: it rebuilds the plan, so no autosave until the new one is loaded.
const retranscribe = async (slug: string, reloadPlan: () => Promise<void>) => {
	editor.set({locked: true, saveStatus: 'saved'});
	try {
		const job = await api.startJob(slug, 'import', {bursts: true, reimport: true});
		for (;;) {
			await new Promise((r) => window.setTimeout(r, 1000));
			const j = await api.job(job.id);
			if (j.status !== 'running' && j.status !== 'queued') break;
		}
	} finally {
		await reloadPlan();
	}
};

export const LintPanel: React.FC = () => {
	const {warnings, slug, reloadPlan} = useDerived();
	const [hideInfo, setHideInfo] = useState(false);
	const shown = warnings.filter((w) => !hideInfo || w.severity !== 'info');
	return (
		<div className="lint">
			<div className="row">
				<label className="check"><input type="checkbox" checked={hideInfo} onChange={(e) => setHideInfo(e.target.checked)} /> Hide info</label>
				<span className="muted small">Checks are advice, never a gate. Click one to jump to it.</span>
			</div>
			{shown.length === 0 ? <p className="ok">All checks pass.</p> : null}
			<ul>
				{shown.map((w) => (
					<li
						key={w.id}
						className={`lint-item ${w.severity}`}
						onClick={() => {
							player.seek(w.time);
							const sel = selectionOf(w);
							if (sel) editor.select(sel);
						}}
					>
						<span className="mono small">{fmtTime(w.time)}</span>
						<span className="rule">{w.rule}</span>
						<span>{w.message}</span>
						{w.action ? (
							<button
								className="small"
								onClick={async (e) => {
									e.stopPropagation();
									await retranscribe(slug, reloadPlan);
								}}
							>
								{w.action.label}
							</button>
						) : null}
					</li>
				))}
			</ul>
		</div>
	);
};

/* ---------------- transcript ---------------- */

export const TranscriptPanel: React.FC = () => {
	const plan = useEditor((s) => s.plan)!;
	const selection = useEditor((s) => s.selection);
	const time = useEditor((s) => s.time);
	const {segments, theme} = useDerived();
	const [anchor, setAnchor] = useState<string | null>(null);
	const words = useMemo(() => [...plan.words].sort((a, b) => a.start - b.start), [plan.words]);
	const rushNow = outputToRush(segments, time);
	const selectedRange = useMemo(() => {
		if (selection?.kind !== 'word') return new Set<string>();
		const i = words.findIndex((w) => w.id === selection.id);
		const j = selection.lastId ? words.findIndex((w) => w.id === selection.lastId) : i;
		const [a, b] = i <= j ? [i, j] : [j, i];
		return new Set(words.slice(a, b + 1).map((w) => w.id));
	}, [selection, words]);
	const range = selection?.kind === 'word' && selection.lastId ? selection : null;

	return (
		<div className="transcript">
			<p className="muted small">
				Click a word to edit it (text, highlight, block start). Shift+click selects a range to cut, delete from the captions or turn into a concept. Struck words are cut; faded
				dotted words are deleted from the captions (still heard).{' '}
				<HelpLink to="soustitres" />
			</p>
			<div className="row">
				<ResplitButton theme={theme} />
			</div>
			{range ? (
				<div className="row sticky">
					<strong className="small">{selectedRange.size} words</strong>
					<button onClick={() => editor.apply((p) => ops.cutWords(p, range.id, range.lastId!))}>Cut selection</button>
					<button title="Removes these words from the captions; the speech is kept" onClick={() => editor.apply((p) => ops.setCaptionsHidden(p, selectedRange, true))}>
						Delete captions
					</button>
					<button onClick={() => editor.apply((p) => ops.setCaptionsHidden(p, selectedRange, false))}>Show captions</button>
					<button
						onClick={() => {
							const sel = words.filter((w) => selectedRange.has(w.id));
							editor.apply((p) => ops.restoreRange(p, sel[0].start, sel[sel.length - 1].end));
						}}
					>
						Restore selection
					</button>
					<button
						onClick={() => {
							const sel = words.filter((w) => selectedRange.has(w.id));
							editor.apply((p) => ops.addConcept(p, sel.map((w) => w.text).join(' ').replace(/[.,!?;:]+$/, ''), sel[0].start, sel[sel.length - 1].end));
						}}
					>
						Make concept
					</button>
				</div>
			) : null}
			<div className="words">
				{words.map((w) => {
					const kept = Boolean(segmentOfWord(segments, w));
					const lowConf = w.score != null && w.score < 0.5;
					const active = rushNow >= w.start && rushNow < w.end;
					return (
						<React.Fragment key={w.id}>
							{w.blockStart ? <span className="block-break" /> : null}
							<span
								className={`word ${kept ? '' : 'cut'} ${w.highlight ? 'hl' : ''} ${w.keyword ? 'kw' : ''} ${w.hidden ? 'nocap' : ''} ${lowConf ? 'low' : ''} ${selectedRange.has(w.id) ? 'selected' : ''} ${active ? 'active' : ''} ${w.original ? 'corrected' : ''}`}
								title={`${w.start.toFixed(2)}-${w.end.toFixed(2)} s${w.score != null ? ` · ${Math.round(w.score * 100)} %` : ''}${w.original ? ` · was "${w.original}"` : ''}`}
								onClick={(e) => {
									if (e.shiftKey && anchor) editor.select({kind: 'word', id: anchor, lastId: w.id});
									else {
										setAnchor(w.id);
										editor.select({kind: 'word', id: w.id});
										player.seek(rushToOutput(segments, w.start));
									}
								}}
								onDoubleClick={() => editor.apply((p) => ops.updateWord(p, w.id, {highlight: !w.highlight || undefined}))}
							>
								{w.text}
							</span>{' '}
						</React.Fragment>
					);
				})}
			</div>
		</div>
	);
};

/* ---------------- catalog ---------------- */

export const SFX_ACCEPT = '.wav,.mp3,.ogg,.m4a,.flac,audio/*';

export const CatalogPanel: React.FC = () => {
	const plan = useEditor((s) => s.plan)!;
	const {segments, sfxFiles, reloadSfx, slug, edl} = useDerived();
	const [preview, setPreview] = useState<string | null>(null);
	const [sfxBusy, setSfxBusy] = useState(false);
	const [sfxError, setSfxError] = useState('');
	const sfxInput = useRef<HTMLInputElement>(null);
	// New sounds go to library/sfx (shared by every video); they are then listed here to be placed.
	const addSounds = async (files: File[]) => {
		setSfxError('');
		setSfxBusy(true);
		try {
			for (const f of files) await api.uploadSfx(f);
		} catch (e) {
			setSfxError(e instanceof Error ? e.message : String(e));
		} finally {
			await reloadSfx();
			setSfxBusy(false);
		}
	};
	const at = () => editor.get().time;
	const span = (seconds: number) => {
		const t = at();
		return [outputToRush(segments, t), outputToRush(segments, Math.min(edl.durationAfter, t + seconds))] as const;
	};
	return (
		<div className="catalog">
			<h4>Assets of this short <HelpLink to="images" /> <span className="muted small">(added at the playhead)</span></h4>
			<FileDrop
				slug={slug}
				kind="assets"
				label="Add pictures, videos, music"
				onAdded={(added) =>
					editor.apply((p) => {
						const fresh = added.map((a) => a.asset).filter((a): a is NonNullable<typeof a> => Boolean(a) && !p.assets.some((x) => x.id === a!.id));
						return fresh.length ? {...p, assets: [...p.assets, ...fresh]} : p;
					})
				}
			/>
			<div className="free-list">
				<FreeLinks kind="pictures" label="Free pictures" />
				<FreeLinks kind="broll" label="B-roll" />
			</div>
			<ul className="asset-list">
				{plan.assets.map((a) => (
					<li key={a.id}>
						<span className={`tag kind-${a.kind}`}>{a.kind}</span>
						<span className="grow" onMouseEnter={() => setPreview(a.kind === 'image' ? a.file : null)} onMouseLeave={() => setPreview(null)}>
							{a.file.replace(/^assets\//, '')}
							<span className="muted small"> {a.width ? `${a.width}x${a.height}` : ''}{a.duration ? ` ${a.duration.toFixed(1)} s` : ''}</span>
						</span>
						{a.kind === 'image' ? <button className="small" onClick={() => editor.apply((p) => ops.addLogo(p, a.id, ...span(2)))}>logo</button> : null}
						{a.kind === 'image' ? (
							<button className="small" title="Behind the head" onClick={() => editor.apply((p) => ops.addCutIn(p, a.id, 'bg', ...span(3)))}>
								bg
							</button>
						) : null}
						{a.kind !== 'audio' ? (
							<>
								<button className="small" onClick={() => editor.apply((p) => ops.addCutIn(p, a.id, 'screen', ...span(2)))}>screen</button>
								<button className="small" onClick={() => editor.apply((p) => ops.addCutIn(p, a.id, 'full', ...span(1.5)))}>full</button>
							</>
						) : (
							<button className="small" onClick={() => editor.apply((p) => ({...p, music: {asset: a.id, underVoiceDb: 22}}))}>music</button>
						)}
					</li>
				))}
			</ul>
			{preview ? <img className="asset-preview" src={`/media/${encodeURIComponent(slug)}/${preview.split('/').map(encodeURIComponent).join('/')}`} /> : null}
			<h4>Diagram at playhead <HelpLink to="schemas" /></h4>
			<div className="row wrap">
				{(Object.keys(TEMPLATE_INFO) as Diagram['template'][]).filter((t) => t !== 'custom').map((t) => (
					<button key={t} className="small" onClick={() => editor.apply((p) => ops.addDiagram(p, t, ...span(3.5)))}>{TEMPLATE_INFO[t].label}</button>
				))}
			</div>
			<h4>Concept at playhead <HelpLink to="concepts" /></h4>
			<button className="small" onClick={() => editor.apply((p) => ops.addConcept(p, 'Concept', ...span(2)))}>+ Concept</button>
			<h4>
				SFX (library/sfx) at playhead{' '}
				<a className="small" href="#/~brand-kit" style={{fontWeight: 400}}>
					Manage sounds
				</a>
			</h4>
			<div className="row">
				<button className="small" disabled={sfxBusy} onClick={() => sfxInput.current?.click()}>
					{sfxBusy ? 'Adding…' : '+ Add sounds'}
				</button>
				<span className="muted small">saved in library/sfx, for every video</span>
				<input
					ref={sfxInput}
					type="file"
					accept={SFX_ACCEPT}
					multiple
					hidden
					onChange={(e) => {
						const files = [...(e.target.files ?? [])];
						e.target.value = '';
						if (files.length) addSounds(files);
					}}
				/>
			</div>
			{sfxError ? <p className="error small">{sfxError}</p> : null}
			{sfxFiles.length ? null : <p className="muted small">No sound yet: add yours with + Add sounds.</p>}
			<ul className="asset-list">
				{sfxFiles.map((f) => (
					<li key={f}>
						<button className="small" title="Listen" onClick={() => listenSfx(f)}>▶</button>
						<span className="grow">{f}</span>
						<button className="small" onClick={() => editor.apply((p) => ops.addSfx(p, f, outputToRush(segments, at())))}>add</button>
						{/* The plan in memory may not be saved yet: a sound placed in this video is checked here too. */}
						{plan.sfx.some((x) => x.file === f) ? null : <DeleteSound
							file={f}
							onDone={() => {
								setSfxError('');
								reloadSfx();
							}}
						/>}
					</li>
				))}
			</ul>
		</div>
	);
};

/* ---------------- jobs ---------------- */

// Actions of the Jobs tab: a short title, a one-line hint, the full description in the tooltip.
const JOB_INFO: Record<string, {label: string; hint: string; details: string; icon: IconName}> = {
	export: {
		label: 'Export the video',
		hint: 'Render the final MP4 and its subtitles',
		details: 'EDL from the same code as the preview, exact audio (2 pass loudnorm, music ducking), Remotion render, limiter, loudness check, exports/<name>_vN.mp4 + .srt (never overwritten), control frames in data/control/.',
		icon: 'download',
	},
	propose: {
		label: 'Plan proposal (Claude)',
		hint: 'Concepts, highlights, diagrams, pictures placed',
		details: 'Claude Code reads the charter, notes.md, your assets and the transcript, and proposes the edit as a draft to accept or discard.',
		icon: 'sparkles',
	},
	reset: {
		label: 'Reset to the default edit',
		hint: 'Start again from the basic captions, in a few seconds',
		details: 'Rebuilds the default edit (basic captions, zooms, named pictures) from the transcription already made. It replaces the current edit and deletes its history: your edits, Claude’s proposal and transcript corrections are gone. Exports stay.',
		icon: 'reset',
	},
	import: {
		label: 'Launch the video',
		hint: 'Transcription, face tracking and first edit',
		details: 'Probe, WhisperX large-v3 + Silero VAD, burst fallback when speech is skipped, face track, media typing, first plan (caption blocks, assets named mode__trigger, segments and zooms). On a video already launched it re-transcribes and replaces the edit.',
		icon: 'clapper',
	},
	preview: {
		label: 'Prepare media',
		hint: 'Subscribe overlay, logo and speaker cutouts',
		details: 'Keyed subscribe overlay, logo cutouts, speaker cutout behind bg pictures (GPU). The export does it anyway when needed.',
		icon: 'media',
	},
};
// What the jobs do on a rough cut.
const ROUGH_JOB_INFO: Record<string, (typeof JOB_INFO)[string]> = {
	export: {
		label: 'Export the video',
		hint: 'The rush without its cuts, in its own size',
		details: 'ffmpeg cuts the rush at the kept segments (short audio fades at each cut), same size and frame rate, H.264 + AAC: exports/<name>_vN.mp4 (never overwritten). No render, no captions.',
		icon: 'download',
	},
	reset: {
		label: 'Cut again from scratch',
		hint: 'Every silence cut again, your changes lost',
		details: 'Rebuilds the cuts from the transcription already made, with the options you choose (hesitations, repeated takes, shortest silence, margin around speech). Your restored or added cuts are lost. Exports stay.',
		icon: 'reset',
	},
	import: {
		label: 'Launch the video',
		hint: 'Transcription, then the silences are cut (options)',
		details: 'Probe, WhisperX large-v3 + Silero VAD, then the silences and the start / end without speech are cut, with the hesitations and repeated takes if you choose so. On a video already launched it re-transcribes and replaces the cuts.',
		icon: 'clapper',
	},
};
const JOB_LABELS: Record<string, string> = Object.fromEntries(Object.entries(JOB_INFO).map(([k, v]) => [k, v.label]));

// Where an export is copied: remembered in this browser (empty = only the project's exports folder).
const EXPORT_DIR_KEY = 'autoshort.exportDir';
const EXPORT_SRT_KEY = 'autoshort.exportSrt';
const readSetting = (key: string): string | null => {
	try {
		return window.localStorage.getItem(key);
	} catch {
		return null;
	}
};
const writeSetting = (key: string, value: string) => {
	try {
		window.localStorage.setItem(key, value);
	} catch {
		/* private window: not remembered */
	}
};

const ExportTarget: React.FC<{slug: string; value: ExportParams; onChange: (v: ExportParams) => void; rough?: boolean}> = ({slug, value, onChange, rough}) => {
	const [picking, setPicking] = useState(false);
	const [error, setError] = useState('');
	const set = (patch: Partial<ExportParams>) => {
		const next = {...value, ...patch};
		if (patch.dest !== undefined) writeSetting(EXPORT_DIR_KEY, next.dest);
		if (patch.srt !== undefined) writeSetting(EXPORT_SRT_KEY, next.srt ? '1' : '0');
		onChange(next);
	};
	const browse = async () => {
		setError('');
		setPicking(true);
		try {
			const {path} = await api.pickFolder(value.dest);
			if (path) set({dest: path});
		} catch (e) {
			setError(String(e));
		} finally {
			setPicking(false);
		}
	};
	return (
		<div className="export-target card">
			{rough ? null : <ExportNetwork />}
			<div className="row">
				<span className="small">Export to</span>
				<input className="grow mono small" value={value.dest} placeholder={`projects/${slug}/exports only`} onChange={(e) => set({dest: e.target.value})} />
				<button className="small" disabled={picking} onClick={browse}>{picking ? 'Choose in the window…' : 'Browse…'}</button>
				{value.dest ? <button className="small" title="Keep the export in the project folder only" onClick={() => set({dest: ''})}>✕</button> : null}
			</div>
			{value.dest ? (
				<div className="row">
					<span className="small">File name</span>
					<input className="grow small" value={value.name} placeholder={slug} onChange={(e) => set({name: e.target.value})} />
					<span className="muted small">.mp4</span>
					{rough ? null : <label className="check small"><input type="checkbox" checked={value.srt} onChange={(e) => set({srt: e.target.checked})} /> .srt too</label>}
				</div>
			) : null}
			<p className="muted small">
				{value.dest
					? 'A copy goes to this folder (never overwritten: _v2, _v3… if the name is taken); the project keeps its own copy.'
					: 'Pick a folder to also get the video there.'}
			</p>
			{error ? <p className="error small">{error}</p> : null}
		</div>
	);
};

type ExportParams = {dest: string; name: string; srt: boolean};

const NETWORK_CHOICES: {id: Network; label: string; hint: string}[] = [
	{id: 'youtube', label: 'YouTube', hint: 'Shorts: subscribe'},
	{id: 'instagram', label: 'Instagram', hint: 'Reels: follow'},
	{id: 'tiktok', label: 'TikTok', hint: 'follow'},
];

// Network of the short being exported: its subscribe / follow reminder and the file name (<name>_<network>_vN.mp4).
// Same setting as Inspector → Network; the export saves it with the plan.
const ExportNetwork: React.FC = () => {
	const plan = useEditor((s) => s.plan);
	const derived = useContext(DerivedContext);
	if (!plan || plan.output?.format === 'landscape') return null;
	const current = networkOf(plan);
	const sub = derived?.theme.subscribe;
	const hasAnimation = (n: Network) => (n === 'youtube' ? Boolean(sub?.file) : Boolean(sub?.networks?.[n]?.file));
	return (
		<div className="export-network">
			<span className="small">Export for</span>
			<div className="segmented">
				{NETWORK_CHOICES.map((n) => (
					<button
						key={n.id}
						className={`small ${current === n.id ? 'primary' : ''}`}
						title={n.hint}
						onClick={() => editor.apply((p) => ({...p, output: {...p.output, network: n.id === 'youtube' ? undefined : n.id}}))}
					>
						<BrandIcon brand={n.id} size={14} /> {n.label}
					</button>
				))}
			</div>
			<span className="muted small">
				{!plan.subscribe
					? 'no subscribe / follow reminder in this video'
					: hasAnimation(current)
						? `${NETWORK_CHOICES.find((n) => n.id === current)!.hint} reminder · file …_${current}_vN.mp4`
						: 'no animation for this network in the Brand kit: no reminder'}
			</span>
		</div>
	);
};

// Jobs that build the plan ask first whether the rush is already edited or raw (to cut).
const ASKS_CUTS = new Set(['import', 'reset']);

const CutsDialog: React.FC<{current: boolean | null; replaces: boolean; onChoose: (cuts: 'edited' | 'raw') => void; onCancel: () => void}> = ({current, replaces, onChoose, onCancel}) => (
	<div className="modal-backdrop" onClick={onCancel}>
		<div className="modal card" onClick={(e) => e.stopPropagation()}>
			<h3>How was this video filmed?</h3>
			{replaces ? <p className="error small">The current edit of this video is replaced and its history deleted: there is no way back.</p> : null}
			<button className={`choice ${current !== true ? 'primary' : ''}`} onClick={() => onChoose('edited')}>
				<strong>Already edited</strong>
				<span className="small">Nothing is cut: captions, zooms and pictures are added on the video as it is.</span>
			</button>
			<button className={`choice ${current === true ? 'primary' : ''}`} onClick={() => onChoose('raw')}>
				<strong>Raw, edit it from scratch</strong>
				<span className="small">Silences, hesitations (euh…), repeated takes and the start / end are cut. Every cut can be restored.</span>
			</button>
			<div className="row">
				<span className="grow muted small">This choice is kept for this video (Claude proposal, reset).</span>
				<button className="small" onClick={onCancel}>Cancel</button>
			</div>
		</div>
	</div>
);

// Options of a rough cut, chosen at launch (same defaults and limits as server/jobs/initial_plan.py).
export type RoughCutOptions = {hesitations: boolean; repetitions: boolean; margin: number; silence: number};
export const ROUGH_DEFAULTS: RoughCutOptions = {hesitations: false, repetitions: false, margin: 0.08, silence: 0.4};
export const ROUGH_LIMITS = {margin: [0, 0.5], silence: [0.2, 3]} as const;
const clampTo = (value: number, [lo, hi]: readonly [number, number]) => Math.min(Math.max(Number.isFinite(value) ? value : lo, lo), hi);
export const cleanRoughOptions = (o: RoughCutOptions): RoughCutOptions => {
	const margin = Math.round(clampTo(o.margin, ROUGH_LIMITS.margin) * 1000) / 1000;
	return {...o, margin, silence: Math.round(clampTo(Math.max(o.silence, 2 * margin + 0.1), ROUGH_LIMITS.silence) * 1000) / 1000};
};

const RoughCutDialog: React.FC<{current: RoughCutOptions; replaces: boolean; onChoose: (o: RoughCutOptions) => void; onCancel: () => void}> = ({current, replaces, onChoose, onCancel}) => {
	const [o, setO] = useState<RoughCutOptions>(current);
	const clean = cleanRoughOptions(o);
	return (
		<div className="modal-backdrop" onClick={onCancel}>
			<div className="modal card" onClick={(e) => e.stopPropagation()}>
				<h3>What to cut</h3>
				{replaces ? <p className="error small">The current cuts of this video are replaced and its history deleted: there is no way back.</p> : null}
				<p className="small">The silences are always cut, and the start / end without speech. Every cut can be restored afterwards.</p>
				<label className="check"><input type="checkbox" checked={o.hesitations} onChange={(e) => setO({...o, hesitations: e.target.checked})} /> Also cut the hesitations (euh, hum…)</label>
				<label className="check"><input type="checkbox" checked={o.repetitions} onChange={(e) => setO({...o, repetitions: e.target.checked})} /> Also cut the repeated takes (the last one is kept)</label>
				<label className="small">
					Cut a silence from (seconds, {ROUGH_LIMITS.silence[0]} to {ROUGH_LIMITS.silence[1]})
					<input type="number" min={ROUGH_LIMITS.silence[0]} max={ROUGH_LIMITS.silence[1]} step={0.05} value={o.silence} onChange={(e) => setO({...o, silence: e.target.valueAsNumber})} />
				</label>
				<label className="small">
					Margin kept around speech at each cut (seconds, {ROUGH_LIMITS.margin[0]} to {ROUGH_LIMITS.margin[1]})
					<input type="number" min={ROUGH_LIMITS.margin[0]} max={ROUGH_LIMITS.margin[1]} step={0.01} value={o.margin} onChange={(e) => setO({...o, margin: e.target.valueAsNumber})} />
				</label>
				<p className="muted small">
					Will cut silences longer than {clean.silence.toFixed(2)} s, keeping {clean.margin.toFixed(2)} s before and after each word
					{clean.silence !== o.silence || clean.margin !== o.margin ? ' (adjusted to the limits: a silence cut is at least twice the margin + 0.1 s)' : ''}.
				</p>
				<div className="row">
					<button className="small" onClick={() => setO(ROUGH_DEFAULTS)}>Defaults</button>
					<span className="grow" />
					<button className="small" onClick={onCancel}>Cancel</button>
					<button className="primary" onClick={() => onChoose(clean)}>Cut</button>
				</div>
			</div>
		</div>
	);
};

// Jobs read the plan from disk: pending edits are saved first (with a History snapshot).
export const saveThenStart = async (slug: string, type: string, params: Record<string, unknown> = {}) => {
	if (editor.get().saveStatus !== 'saved' && editor.get().plan) await api.savePlan(slug, editor.get().plan!, true);
	return api.startJob(slug, type, params);
};

export const JobsPanel: React.FC<{
	standalone?: boolean;
	startType?: string;
	startParams?: Record<string, unknown>;
	onFinished?: () => void;
	// Only list these job types, without the action buttons (a panel that starts its own jobs).
	listOnly?: string[];
	// A rough cut: no Claude proposal, no media to prepare; its own options at launch (RoughCutDialog).
	rough?: boolean;
}> = ({standalone, startType, startParams, onFinished, listOnly, rough}) => {
	const derived = useContext(DerivedContext);
	const slug = derived?.slug ?? decodeURIComponent(window.location.hash.replace(/^#\/?/, ''));
	const [jobs, setJobs] = useState<JobInfo[]>([]);
	const [open, setOpen] = useState<string | null>(null);
	const [detail, setDetail] = useState<JobInfo | null>(null);
	const [error, setError] = useState('');
	const finished = useRef(new Set<string>());
	const [asking, setAsking] = useState<{type: string; params: Record<string, unknown>} | null>(null);
	const savedCuts = editor.get().plan?.themeOverrides?.editing as {autoCuts?: boolean} | undefined;
	const [exportParams, setExportParams] = useState<ExportParams>(() => ({dest: readSetting(EXPORT_DIR_KEY) ?? '', name: '', srt: readSetting(EXPORT_SRT_KEY) !== '0'}));

	useEffect(() => {
		let alive = true;
		const tick = async () => {
			try {
				const list = (await api.jobs(slug)).filter((j) => !listOnly || listOnly.includes(j.type));
				if (!alive) return;
				setJobs(list);
				for (const j of list) {
					if (j.status !== 'running' && j.status !== 'queued' && !finished.current.has(j.id)) {
						finished.current.add(j.id);
						if (Date.now() / 1000 - (j.finished ?? 0) < 10) {
							onFinished?.();
							// An import or a reset replaced the plan on disk: load it (the old one is gone).
							if (ASKS_CUTS.has(j.type)) derived?.reloadPlan();
							else derived?.reload();
						}
					}
				}
				if (open) setDetail(await api.job(open));
			} catch {
				/* backend restarting */
			}
		};
		tick();
		const id = window.setInterval(tick, 1000);
		return () => {
			alive = false;
			window.clearInterval(id);
		};
	}, [slug, open]);

	const start = async (type: string, params: Record<string, unknown> = {}) => {
		setError('');
		try {
			// Jobs read the plan from disk: save pending edits first. An import or a reset replaces the plan: stop saving it.
			if (ASKS_CUTS.has(type)) editor.set({locked: true, saveStatus: 'saved'});
			const job = ASKS_CUTS.has(type) ? await api.startJob(slug, type, params) : await saveThenStart(slug, type, params);
			setOpen(job.id);
		} catch (e) {
			if (ASKS_CUTS.has(type)) editor.set({locked: false});
			setError(String(e));
		}
	};

	const types = startType ? [startType] : rough ? ['export', 'reset', 'import'] : ['export', 'propose', 'reset', 'import', 'preview'];
	const running = jobs.some((j) => j.status === 'running' || j.status === 'queued');

	return (
		<div className="jobs">
			{types.includes('export') && !listOnly ? <ExportTarget slug={slug} value={exportParams} onChange={setExportParams} rough={rough} /> : null}
			{listOnly ? null : (
			<div className="actions">
				{types.map((t) => {
					const info = (rough && ROUGH_JOB_INFO[t]) || JOB_INFO[t];
					return (
						<button
							key={t}
							className={`action ${t === 'export' || startType ? 'primary' : ''}`}
							disabled={running}
							title={info?.details}
							onClick={() => {
								const params = t === startType ? startParams : t === 'export' ? {dest: exportParams.dest.trim(), name: exportParams.name.trim(), srt: exportParams.srt} : {};
								if (ASKS_CUTS.has(t)) setAsking({type: t, params: params ?? {}});
								else start(t, params);
							}}
						>
							<span className="icon-wrap">
								<Icon name={info?.icon ?? 'wand'} size={18} />
							</span>
							<span className="action-title">{info?.label ?? t}</span>
							<span className="action-hint">{info?.hint ?? ''}</span>
						</button>
					);
				})}
			</div>
			)}
			{asking && rough ? (
				<RoughCutDialog
					current={{...ROUGH_DEFAULTS, ...((savedCuts as {roughCut?: RoughCutOptions} | undefined)?.roughCut ?? {})}}
					replaces={Boolean(editor.get().plan)}
					onCancel={() => setAsking(null)}
					onChoose={(options) => {
						start(asking.type, {...asking.params, rough: options});
						setAsking(null);
					}}
				/>
			) : asking ? (
				<CutsDialog
					current={savedCuts?.autoCuts ?? null}
					replaces={Boolean(editor.get().plan)}
					onCancel={() => setAsking(null)}
					onChoose={(cuts) => {
						start(asking.type, {...asking.params, cuts});
						setAsking(null);
					}}
				/>
			) : null}
			{error ? <p className="error small">{error}</p> : null}
			<ul className="job-list">
				{jobs.map((j) => (
					<li key={j.id} className={`job ${j.status}`}>
						<div className="row" onClick={() => setOpen(open === j.id ? null : j.id)}>
							<strong>{JOB_LABELS[j.type] ?? j.type}</strong>
							<span className={`tag ${j.status === 'done' ? 'ok' : j.status === 'failed' ? 'err' : ''}`}>{j.status}</span>
							<span className="small grow">{j.message}</span>
							{j.status === 'running' ? <button className="small" onClick={(e) => { e.stopPropagation(); api.cancelJob(j.id); }}>Cancel</button> : null}
						</div>
						<div className="progress"><div style={{width: `${Math.round(j.progress * 100)}%`}} /></div>
						{j.result?.output ? <p className="small ok">→ exports/{j.result.output} · {j.result.lufs} LUFS · TP {j.result.truePeak} dBTP</p> : null}
						{j.result?.copiedTo ? <p className="small ok">→ {j.result.copiedTo}</p> : null}
						{open === j.id && detail ? (
							<>
								<ol className="steps small">
									{detail.steps.map((s, i) => (
										<li key={s} className={i < detail.stepIndex || detail.status === 'done' ? 'done' : i === detail.stepIndex ? 'current' : ''}>{s}</li>
									))}
								</ol>
								<pre className="log">{detail.logs.join('\n')}</pre>
							</>
						) : null}
					</li>
				))}
			</ul>
		</div>
	);
};

/* ---------------- history ---------------- */

export const HistoryPanel: React.FC = () => {
	const {slug} = useDerived();
	const [items, setItems] = useState<HistoryItem[]>([]);
	useEffect(() => {
		api.history(slug).then(setItems).catch(() => {});
	}, [slug]);
	return (
		<div className="history">
			<p className="muted small">The plan autosaves; a snapshot is kept at most once a minute, before exporting, and before accepting a Claude draft when you choose to keep the current version. Restoring is undoable.</p>
			<button onClick={async () => { await api.savePlan(slug, editor.get().plan!, true); setItems(await api.history(slug)); }}>Snapshot now</button>
			<ul>
				{items.map((h) => (
					<li key={h.name} className="row">
						<span className="grow small">
							<span className="mono">{h.at.replace('T', ' ')}</span>
							{h.label ? <span className="history-label" title={h.label}>{h.label}</span> : null}
						</span>
						<button className="small" onClick={async () => {
							const plan = parsePlan(await api.historyItem(slug, h.name));
							editor.apply(() => plan);
						}}>Restore</button>
					</li>
				))}
			</ul>
		</div>
	);
};
