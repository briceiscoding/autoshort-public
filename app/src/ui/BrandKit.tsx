// Brand kit: what every short uses from the library (subscribe reminder, sound effects, fonts), with a guided import
// for each, so a new user can make the app their own.
import React, {useEffect, useRef, useState} from 'react';
import {api, type BrandKit} from './api';
import {ColorModeToggle} from './colorMode';
import {Icon} from './icons';
import {FreeLinks, HomeFooter} from './links';
import {DeleteSound} from './DeleteSound';
import {listenSfx} from './listen';

const MOMENTS: Record<string, {label: string; hint: string}> = {
	cutIn: {label: 'A picture appears', hint: 'screen, full and bg pictures'},
	logo: {label: 'A logo appears', hint: 'short pop'},
	zoom: {label: 'Zoom in', hint: 'every zoomed sentence'},
	conceptTyping: {label: 'Concept word typed', hint: 'keyboard, cut at the last letter'},
	diagramOpen: {label: 'Diagram opens', hint: ''},
	diagramElement: {label: 'Diagram element drawn', hint: 'one per element'},
	gauge: {label: 'Gauge appears', hint: ''},
	gaugeLanding: {label: 'Gauge lands', hint: ''},
};

const NETWORK_LABELS = {youtube: 'YouTube (subscribe)', instagram: 'Instagram (follow)', tiktok: 'TikTok (follow)'};

// A hidden file input opened by a button.
const PickFile: React.FC<{accept: string; label: string; busy: boolean; onPick: (file: File) => void; primary?: boolean}> = ({accept, label, busy, onPick, primary}) => {
	const input = useRef<HTMLInputElement>(null);
	return (
		<>
			<button className={`small ${primary ? 'primary' : ''}`} disabled={busy} onClick={() => input.current?.click()}>
				<Icon name="upload" size={14} />
				{busy ? 'Importing…' : label}
			</button>
			<input
				ref={input}
				type="file"
				accept={accept}
				hidden
				onChange={(e) => {
					const file = e.target.files?.[0];
					e.target.value = '';
					if (file) onPick(file);
				}}
			/>
		</>
	);
};

// Several files at once (sounds added to the library without a moment).
const PickFiles: React.FC<{accept: string; label: string; busy: boolean; onPick: (files: File[]) => void}> = ({accept, label, busy, onPick}) => {
	const input = useRef<HTMLInputElement>(null);
	return (
		<>
			<button className="small" disabled={busy} onClick={() => input.current?.click()}>
				<Icon name="upload" size={14} />
				{busy ? 'Importing…' : label}
			</button>
			<input
				ref={input}
				type="file"
				accept={accept}
				multiple
				hidden
				onChange={(e) => {
					const files = [...(e.target.files ?? [])];
					e.target.value = '';
					if (files.length) onPick(files);
				}}
			/>
		</>
	);
};

const Status: React.FC<{ok: boolean; okText?: string; missingText?: string}> = ({ok, okText = 'Ready', missingText = 'Missing'}) => (
	<span className={`status ${ok ? 'ok' : 'missing'}`}>
		<Icon name={ok ? 'check' : 'alert'} size={14} />
		{ok ? okText : missingText}
	</span>
);

export const BrandKitPage: React.FC = () => {
	const [kit, setKit] = useState<BrandKit | null>(null);
	const [busy, setBusy] = useState<string | null>(null);
	const [error, setError] = useState('');
	const [done, setDone] = useState('');
	const reload = () => api.brandKit().then(setKit).catch((e) => setError(String(e)));
	useEffect(() => {
		reload();
	}, []);
	const run = async (key: string, task: () => Promise<{file: string}>, message: string) => {
		setError('');
		setDone('');
		setBusy(key);
		try {
			const {file} = await task();
			setDone(`${message}: ${file}`);
			await reload();
		} catch (e) {
			setError(e instanceof Error ? e.message : String(e));
		} finally {
			setBusy(null);
		}
	};
	const missing = kit ? Number(!kit.subscribe.exists) + kit.sfx.filter((s) => !s.exists).length : 0;

	return (
		<div className="home brand-kit">
			<a href="#/" className="back-link">
				<Icon name="back" />
				All shorts
			</a>
			<header className="home-header">
				<h1>Brand kit</h1>
				<span className="spacer" />
				<ColorModeToggle />
			</header>
			<p className="muted lead">
				What every short uses from your library. Import your own files to make AutoShort yours: they apply to all your videos.
				{kit ? (missing ? ` ${missing} item(s) to set up.` : ' Everything is set up.') : null}
			</p>
			{error ? <p className="error">{error}</p> : null}
			{done ? <p className="ok">{done}</p> : null}
			{!kit ? <p>Loading…</p> : null}

			{kit ? (
				<div className="kit-grid">
					<section className="card kit-section">
						<div className="kit-head">
							<span className="kit-icon"><Icon name="bell" size={18} /></span>
							<h3 className="grow">Subscribe / follow reminder</h3>
							<Status ok={kit.subscribe.exists} missingText="Not set: no reminder shown" />
						</div>
						<p className="muted small">
							A short animation on a green background (the green is removed at export), one per network: the short uses the one of its
							network (Inspector, nothing selected), a 16:9 video always YouTube. It appears when you say a call to action such as
							“abonne-toi” or “suis-moi”. Use your own, or one you have the right to use.
						</p>
						<div className="reminders">
							{(kit.reminders ?? [{network: 'youtube' as const, ...kit.subscribe}]).map((r) => (
								<div key={r.network} className="reminder">
									<strong>{NETWORK_LABELS[r.network]}</strong>
									{r.exists && r.file ? (
										<video className="kit-preview" src={`/library/${r.file}`} muted loop autoPlay playsInline />
									) : (
										<span className="muted small">{r.file ? `missing: ${r.file}` : 'none: no reminder on this network'}</span>
									)}
									<PickFile
										accept=".mp4,.mov,.webm,.mkv,video/*"
										label={r.exists ? 'Replace' : 'Import'}
										primary={!r.exists && r.network === 'youtube'}
										busy={busy === `subscribe-${r.network}`}
										onPick={(f) => run(`subscribe-${r.network}`, () => api.uploadSubscribe(f, r.network), `${NETWORK_LABELS[r.network]} animation imported`)}
									/>
								</div>
							))}
						</div>
						<div className="row">
							<span className="grow" />
							<FreeLinks kind="subscribe" label="Find one" />
						</div>
					</section>

					<section className="card kit-section">
						<div className="kit-head">
							<span className="kit-icon"><Icon name="music" size={18} /></span>
							<h3 className="grow">Sound effects</h3>
							<Status ok={kit.sfx.every((s) => s.exists)} missingText={kit.sfx.some((s) => s.exists) ? 'Some moments have no sound' : 'No sound yet'} />
						</div>
						<p className="muted small">
							AutoShort ships without sounds: add yours below (Add sounds), then choose one for each moment of the edit in its list (a moment without a
							sound stays silent). They play under your voice; short sounds (under a second) work best.
						</p>
						<ul className="sfx-list">
							{kit.sfx.map((s) => (
								<li key={s.rule}>
									<div className="grow">
										<strong>{MOMENTS[s.rule]?.label ?? s.rule}</strong>
										<span className="muted small">
											{s.exists ? s.file : s.file ? `missing: ${s.file}` : 'no sound'}
											{MOMENTS[s.rule]?.hint ? ` · ${MOMENTS[s.rule].hint}` : ''}
										</span>
									</div>
									{s.exists && s.file ? (
										<button className="icon-btn" title="Listen" aria-label="Listen" onClick={() => listenSfx(s.file!)}>
											<Icon name="play" />
										</button>
									) : null}
									{/* Chosen among your sounds (All your sounds below, where new ones are added); none = silent. */}
									<select
										className={s.file && !s.exists ? 'missing' : ''}
										aria-label={`Sound for ${MOMENTS[s.rule]?.label ?? s.rule}`}
										disabled={busy === s.rule}
										value={s.exists && s.file ? s.file : ''}
										onChange={(e) => {
											const file = e.target.value || null;
											run(s.rule, async () => {
												await api.patchTheme({sfx: {[s.rule]: file}});
												return {file: file ?? 'no sound'};
											}, `${MOMENTS[s.rule]?.label ?? s.rule}`);
										}}
									>
										<option value="">No sound</option>
										{kit.sfxFiles.map((f) => (
											<option key={f} value={f}>
												{f}
											</option>
										))}
									</select>
								</li>
							))}
						</ul>
						<h4>All your sounds</h4>
						<p className="muted small">
							Every sound of library/sfx, shared by all your videos: in a video, Catalog tab, place any of them at the playhead. A deleted sound goes to the recycle bin; one still used (by a moment above or in a video) cannot be deleted: replace it or remove it there first.
						</p>
						<ul className="sfx-list">
							{kit.sfxFiles.map((f) => (
								<li key={f}>
									<div className="grow">
										<span>{f}</span>
										<span className="muted small">{kit.sfxUses[f]?.length ? `Used for: ${kit.sfxUses[f].join(', ')}` : 'Not used'}</span>
									</div>
									<button className="icon-btn" title="Listen" aria-label="Listen" onClick={() => listenSfx(f)}>
										<Icon name="play" />
									</button>
									<DeleteSound
										file={f}
										usedBy={kit.sfxUses[f]}
										onDone={() => {
											setError('');
											setDone(`Sound sent to the recycle bin: ${f}`);
											reload();
										}}
									/>
								</li>
							))}
						</ul>
						<div className="row">
							<PickFiles
								accept=".wav,.mp3,.ogg,.m4a,.flac,audio/*"
								label="Add sounds"
								busy={busy === 'sfx-add'}
								onPick={(files) => run('sfx-add', async () => {
									const added: string[] = [];
									for (const f of files) added.push((await api.uploadSfx(f)).file);
									return {file: added.join(', ')};
								}, files.length > 1 ? 'Sounds added' : 'Sound added')}
							/>
							<span className="grow" />
							<FreeLinks kind="sfx" label="Free sounds" />
						</div>
					</section>

					<section className="card kit-section">
						<div className="kit-head">
							<span className="kit-icon"><Icon name="sparkles" size={18} /></span>
							<h3 className="grow">YouTube 16:9 style</h3>
						</div>
						<p className="muted small">
							Your long format videos have their own style, made by Claude from screenshots of edits you like: fonts, colours, captions, cards and
							animations. Your shorts keep theirs.
						</p>
						<div className="row">
							<a className="button small primary" href="#/~youtube-style">
								Open the YouTube style
							</a>
						</div>
					</section>

					<section className="card kit-section">
						<div className="kit-head">
							<span className="kit-icon"><Icon name="type" size={18} /></span>
							<h3 className="grow">Fonts and colours</h3>
						</div>
						<p className="muted small">
							Open any short, then the <strong>Styles</strong> tab: import a Google Fonts family by name or a font file, change colours, outline and
							shadow, then “Save as default for all videos”.
						</p>
						<div className="row">
							<FreeLinks kind="fonts" label="Fonts" />
						</div>
					</section>

					<section className="card kit-section">
						<div className="kit-head">
							<span className="kit-icon"><Icon name="palette" size={18} /></span>
							<h3 className="grow">Pictures, b-roll and music</h3>
						</div>
						<p className="muted small">
							Add them to each short (Assets). Name a picture <code>mode__word.png</code> to show it when you say that word, e.g.{' '}
							<code>logo__docker.png</code>, <code>screen__dashboard.png</code>, <code>bg__server.jpg</code>.
						</p>
						<div className="free-list">
							<FreeLinks kind="pictures" label="Pictures" />
							<FreeLinks kind="broll" label="B-roll videos" />
							<FreeLinks kind="logos" label="Logos" />
							<FreeLinks kind="music" label="Music" />
						</div>
					</section>
				</div>
			) : null}
			<p className="muted small">Check the licence of every file you download before publishing your videos.</p>
			<HomeFooter />
		</div>
	);
};
