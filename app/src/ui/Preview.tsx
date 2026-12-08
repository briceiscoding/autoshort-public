// Remotion Player with the theme applied, overlays, and direct manipulation of the selected logo or card.
import {gradeActive} from '../composition/grade';
import {Player, type PlayerRef} from '@remotion/player';
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {activeBlock, layoutBlock} from '../composition/Captions';
import {conceptSize, overHeadPlacement} from '../composition/ConceptText';
import {headOver} from '../composition/headAnchor';
import {bgRect, subscribeRect, captionRect, conceptRect, fullRect, logoRect, screenRect, snapToCenter, type Rect} from '../composition/geometry';
import {Main, peakAudioTags, type MainProps} from '../composition/Main';
import {round3} from '../edl/time';
import type {CutIn, Logo, Plan} from '../model/plan';
import {activeClean, activeMattes} from './prepared';
import {player, useDerived} from './context';
import {editor, useEditor} from './editorStore';
import {setConceptStyle, setVideoStyle, updateEvent} from './ops';

export const Preview: React.FC = () => {
	const {edl, theme, slug, video, analysis} = useDerived();
	const ref = useRef<PlayerRef>(null);
	const overlays = useEditor((s) => s.overlays);
	const [muted, setMuted] = useState(false);
	const box = useRef<HTMLDivElement>(null);
	const [width, setWidth] = useState(360);
	// Bumped to remount the player after it crashed (Remotion keeps showing its error until remounted).
	const [playerKey, setPlayerKey] = useState(0);
	const durationRef = useRef(1);
	// Enough shared audio tags for the busiest moment; a change remounts the player (the prop is read once).
	const audioTags = Math.max(16, peakAudioTags(edl.sfx) + 4);

	useEffect(() => {
		const el = box.current;
		if (!el) return;
		const ro = new ResizeObserver(() => {
			const h = el.clientHeight - 8;
			setWidth(Math.max(90, Math.min(el.clientWidth - 8, (h * edl.width) / edl.height)));
		});
		ro.observe(el);
		return () => ro.disconnect();
	}, [edl.width, edl.height]);

	// The Remotion player moves the focus to its play button by itself (on load, on play/pause), which makes the
	// browser draw a focus ring on it. Keep that focus only when the user reached the button with Tab.
	useEffect(() => {
		const el = box.current;
		if (!el) return;
		let tabbing = false;
		const onKey = (e: KeyboardEvent) => (tabbing = e.key === 'Tab');
		const onPointer = () => (tabbing = false);
		const onFocus = (e: FocusEvent) => {
			if (!tabbing && e.target instanceof HTMLButtonElement) e.target.blur();
		};
		window.addEventListener('keydown', onKey, true);
		window.addEventListener('pointerdown', onPointer, true);
		el.addEventListener('focusin', onFocus);
		if (!tabbing && document.activeElement instanceof HTMLButtonElement && el.contains(document.activeElement)) document.activeElement.blur();
		return () => {
			window.removeEventListener('keydown', onKey, true);
			window.removeEventListener('pointerdown', onPointer, true);
			el.removeEventListener('focusin', onFocus);
		};
	}, []);

	useEffect(() => {
		const p = ref.current;
		if (!p) return;
		const onFrame = (e: {detail: {frame: number}}) => editor.set({time: e.detail.frame / edl.fps});
		p.addEventListener('frameupdate', onFrame);
		p.addEventListener('seeked', onFrame);
		player.seek = (t) => p.seekTo(Math.max(0, Math.min(durationRef.current - 1, Math.round(t * edl.fps))));
		player.toggle = () => p.toggle();
		player.isPlaying = () => p.isPlaying();
		player.duration = () => Math.max(0, (durationRef.current - 1) / edl.fps);
		return () => {
			p.removeEventListener('frameupdate', onFrame);
			p.removeEventListener('seeked', onFrame);
		};
	}, [edl.fps, playerKey, audioTags]);

	const inputProps: MainProps = useMemo(
		() => ({
			edl,
			theme,
			media: {videoBase: `/media/${encodeURIComponent(slug)}`, libraryBase: '/library'},
			audio: {mode: 'preview'},
			subscribeFile: video.prepared.subscribe,
			mattes: activeMattes(video.prepared, theme.grade),
			rushFile: activeClean(video.prepared, theme.grade)?.file ?? null,
			face: analysis?.face ?? null,
			overlays: {safeZone: overlays.safeZone, face: overlays.face, analysis, compare: overlays.compare},
			muted,
		}),
		[edl, theme, slug, video.prepared.subscribe, video.prepared.mattes, video.prepared.clean, overlays, analysis, muted],
	);

	const durationInFrames = Math.max(1, Math.round(edl.durationAfter * edl.fps));
	durationRef.current = durationInFrames;
	const height = (width * edl.height) / edl.width;

	return (
		<div className="preview">
			<div className="preview-toolbar">
				{edl.format === 'rough' ? null : (
					<>
						<label><input type="checkbox" checked={overlays.safeZone} onChange={(e) => editor.set({overlays: {...overlays, safeZone: e.target.checked}})} /> Safe zone</label>
						<label><input type="checkbox" checked={overlays.face} onChange={(e) => editor.set({overlays: {...overlays, face: e.target.checked}})} /> Face box</label>
						{gradeActive(theme.grade) ? (
							<label title="Splits the preview: the video as filmed on the left, with its colour grade on the right">
								<input type="checkbox" checked={overlays.compare != null} onChange={(e) => editor.set({overlays: {...overlays, compare: e.target.checked ? 0.5 : null}})} /> Before / after
							</label>
						) : null}
					</>
				)}
				<label><input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} /> Mute</label>
				{edl.overlaySubscribe && !video.prepared.subscribe ? <span className="muted small">subscribe overlay not prepared (Jobs → Preview media)</span> : null}
				<span className="muted small">preview audio is approximate</span>
			</div>
			<div className="player-box" ref={box}>
				<div className="player-frame" style={{width, height}}>
					<Player
						key={`${playerKey}-${audioTags}`}
						ref={ref}
						initialFrame={Math.min(durationInFrames - 1, Math.round(editor.get().time * edl.fps))}
						errorFallback={({error}) => <PlayerError error={error} onRetry={() => setPlayerKey((k) => k + 1)} />}
						component={Main as unknown as React.FC<Record<string, unknown>>}
						inputProps={inputProps as unknown as Record<string, unknown>}
						durationInFrames={durationInFrames}
						fps={edl.fps}
						compositionWidth={edl.width}
						compositionHeight={edl.height}
						style={{width, height}}
						controls
						clickToPlay={false}
						doubleClickToFullscreen
						acknowledgeRemotionLicense
						// Diagram elements, logos and concepts stack several SFX at once (Remotion's default limit: 5).
						numberOfSharedAudioTags={audioTags}
					/>
					<DragHandles scale={width / edl.width} />
				</div>
			</div>
		</div>
	);
};

// What can be dragged on the preview: the selected logo, picture (any mode) or concept, or a whole type of text (Styles tab).
type Draggable = {
	rect: Rect;
	text: boolean;
	// Plan change for a move (dx, dy) or a resize (dx, dy) from the gesture start, in canvas px.
	patch: (mode: 'move' | 'resize', dx: number, dy: number) => (plan: Plan) => Plan;
	// Pictures and logos turn: current angle (degrees) and the plan change for a new one.
	rotation?: {angle: number; patch: (angle: number) => (plan: Plan) => Plan};
};

// Angle written to the plan: within -180..180, snapped to the right angles nearby (to 15 degree steps with Shift).
const snapAngle = (deg: number, fine: boolean): number => {
	let a = ((((deg + 180) % 360) + 360) % 360) - 180;
	if (fine) a = Math.round(a / 15) * 15;
	else {
		const right = Math.round(a / 90) * 90;
		if (Math.abs(a - right) < 4) a = right;
	}
	return a === -180 ? 180 : Math.round(a * 10) / 10;
};

const useDraggable = (): Draggable | null => {
	const {edl, theme, analysis} = useDerived();
	const selection = useEditor((s) => s.selection);
	const time = useEditor((s) => s.time);
	const plan = useEditor((s) => s.plan)!;
	const visible = (e: {start: number; end: number}) => time >= e.start - 0.01 && time < e.end;
	const center = (r: Rect) => ({cx: r.x + r.w / 2, cy: r.y + r.h / 2});

	if (selection?.kind === 'logo') {
		const logo = edl.logos.find((l) => l.id === selection.id);
		if (!logo || !visible(logo) || !plan.logos.some((l) => l.id === logo.id)) return null;
		const rect = logoRect(logo, theme);
		const {cx, cy} = center(rect);
		return {
			rect,
			text: false,
			patch: (mode, dx, dy) => (p) =>
				updateEvent<Logo>(p, 'logo', logo.id, mode === 'move' ? {x: round3(cx + dx), y: round3(cy + dy)} : {size: Math.max(40, Math.round(rect.h + dy * 2))}),
			rotation: {angle: logo.rotate ?? 0, patch: (angle) => (p) => updateEvent<Logo>(p, 'logo', logo.id, {rotate: angle || undefined})},
		};
	}
	if (selection?.kind === 'cutIn') {
		const asset = edl.assets.find((a) => a.id === selection.id);
		if (!asset || !visible(asset)) return null;
		if (asset.mode === 'full') {
			// Full frame picture: move its centre, resize = zoom (from its bottom edge).
			const rect = fullRect(asset, edl.width, edl.height);
			const x0 = asset.x ?? edl.width / 2;
			const y0 = asset.y ?? edl.height / 2;
			const z0 = asset.zoom ?? 1;
			return {
				rect,
				text: false,
				patch: (mode, dx, dy) => (p) =>
					updateEvent<CutIn>(
						p,
						'cutIn',
						asset.id,
						mode === 'move' ? {x: round3(x0 + dx), y: round3(y0 + dy)} : {zoom: round3(Math.min(4, Math.max(0.3, (z0 * (rect.w + dx * 2)) / rect.w)))},
					),
				rotation: {angle: asset.rotate ?? 0, patch: (angle) => (p) => updateEvent<CutIn>(p, 'cutIn', asset.id, {rotate: angle || undefined})},
			};
		}
		const rect = asset.mode === 'bg' ? bgRect(asset, theme) : screenRect(asset, theme);
		const {cx, cy} = center(rect);
		return {
			rect,
			text: false,
			patch: (mode, dx, dy) => (p) =>
				updateEvent<CutIn>(p, 'cutIn', asset.id, mode === 'move' ? {x: round3(cx + dx), y: round3(cy + dy)} : {width: Math.max(120, Math.round(rect.w + dx * 2))}),
			rotation: {angle: asset.rotate ?? 0, patch: (angle) => (p) => updateEvent<CutIn>(p, 'cutIn', asset.id, {rotate: angle || undefined})},
		};
	}
	if (selection?.kind === 'subscribe' && plan.subscribe && edl.overlaySubscribe) {
		const o = edl.overlaySubscribe;
		if (time < o.start - 0.01) return null;
		const rect = subscribeRect(o);
		const {cx, cy} = center(rect);
		const setSub = (p: Plan, patch: Partial<NonNullable<Plan['subscribe']>>): Plan => (p.subscribe ? {...p, subscribe: {...p.subscribe, ...patch}} : p);
		return {
			rect,
			text: false,
			patch: (mode, dx, dy) => (p) => {
				if (mode === 'move') return setSub(p, {x: Math.round(o.x + dx), y: Math.round(o.y + dy)});
				// Resize around the centre.
				const scale = Math.min(1.5, Math.max(0.08, (o.scale * (rect.w + dx * 2)) / rect.w));
				const box = subscribeRect({x: 0, y: 0, scale});
				return setSub(p, {scale: round3(scale), x: Math.round(cx - box.w / 2), y: Math.round(cy - box.h / 2)});
			},
			rotation: {angle: o.rotate ?? 0, patch: (angle) => (p) => setSub(p, {rotate: angle || undefined})},
		};
	}
	if (selection?.kind === 'concept') {
		const concept = edl.concepts.find((c) => c.id === selection.id);
		if (!concept || !visible(concept)) return null;
		const {style} = concept;
		let rect = conceptRect(concept.text, style, theme);
		// Over the head: where it is drawn (its first move or resize places it by hand, it then stays there).
		const head = concept.overHead ? headOver(edl, analysis?.face, concept, {width: edl.width, height: edl.height}, theme.zoom) : null;
		if (head) {
			const size = conceptSize(concept.text, style, theme.concepts.longAfterChars, theme.concepts.longScale);
			const {fontSize, bottom} = overHeadPlacement(concept.text, style, size * (theme.concepts.behindScale ?? 1), head, edl.width);
			rect = conceptRect(concept.text, {...style, size: (style.size * fontSize) / size}, theme);
			rect = {...rect, y: bottom - rect.h};
		}
		const y = rect.y + rect.h / 2;
		return {
			rect,
			text: true,
			patch: (mode, dx, dy) => (p) =>
				setConceptStyle(
					p,
					concept.id,
					mode === 'move' ? {x: Math.round(style.x + dx), y: Math.round(y + dy)} : {size: Math.max(20, Math.round((style.size * (rect.h + dy * 2)) / rect.h))},
				),
		};
	}
	if (selection?.kind === 'textStyle' && (selection.target === 'caption' || selection.target === 'highlight')) {
		const block = activeBlock(edl.captions, time, edl.hideCaptionsDuringConcepts ? edl.concepts : [], theme.concepts.fadeS);
		const rect = captionRect(block ? layoutBlock(block.words, theme).lines.length : 1, theme);
		const style = theme.textStyles.caption;
		return {
			rect,
			text: true,
			patch: (mode, dx, dy) => (p) =>
				setVideoStyle(p, 'caption', mode === 'move' ? {x: Math.round(style.x + dx), y: Math.round(style.y + dy)} : {maxWidth: Math.max(200, Math.round(style.maxWidth + dx * 2))}),
		};
	}
	if (selection?.kind === 'textStyle' && selection.target === 'concept') {
		// The concept style of the video, at its own position (a concept with its own look may sit elsewhere).
		const shown = edl.concepts.find(visible);
		const style = theme.textStyles.concept;
		const rect = conceptRect(shown?.text ?? 'CONCEPT', style, theme);
		return {
			rect,
			text: true,
			patch: (mode, dx, dy) => (p) =>
				setVideoStyle(
					p,
					'concept',
					mode === 'move' ? {x: Math.round(style.x + dx), y: Math.round(style.y + dy)} : {size: Math.max(20, Math.round((style.size * (rect.h + dy * 2)) / rect.h))},
				),
		};
	}
	return null;
};

// Move / resize the selected item directly on the preview (one undo step per gesture).
// Screen pixels within which a moved item sticks to the vertical / horizontal centre line of the canvas.
const SNAP_SCREEN_PX = 8;

const DragHandles: React.FC<{scale: number}> = ({scale}) => {
	const {edl} = useDerived();
	const draggable = useDraggable();
	const drag = useRef<{mode: 'move' | 'resize' | 'rotate'; x: number; y: number; target: Draggable; cx: number; cy: number} | null>(null);
	// Mouse wheel over the selected item resizes it; one undo step per burst of wheel ticks.
	const wheel = useRef<{target: Draggable; dx: number; timer: number} | null>(null);
	// Native listener: React's wheel listener is passive and could not stop the page from scrolling.
	const box = useRef<HTMLDivElement | null>(null);
	const onWheelRef = useRef<(e: WheelEvent) => void>(() => {});
	const hasTarget = Boolean(draggable);
	useEffect(() => {
		const el = box.current;
		if (!el) return;
		const listener = (e: WheelEvent) => onWheelRef.current(e);
		el.addEventListener('wheel', listener, {passive: false});
		return () => el.removeEventListener('wheel', listener);
	}, [hasTarget]);
	const [guides, setGuides] = useState({vertical: false, horizontal: false});
	if (!draggable) return null;
	const {rect} = draggable;
	const canvas = {width: edl.width, height: edl.height};

	const onDown = (mode: 'move' | 'resize' | 'rotate') => (e: React.PointerEvent) => {
		e.stopPropagation();
		(e.target as HTMLElement).setPointerCapture(e.pointerId);
		// Rotation turns around the centre of the item (a rotated box keeps its centre on screen).
		const r = box.current?.getBoundingClientRect();
		drag.current = {mode, x: e.clientX, y: e.clientY, target: draggable, cx: r ? r.left + r.width / 2 : 0, cy: r ? r.top + r.height / 2 : 0};
		editor.beginGesture();
	};
	const onMove = (e: React.PointerEvent) => {
		const d = drag.current;
		if (!d) return;
		if (d.mode === 'rotate') {
			const deg = (Math.atan2(e.clientY - d.cy, e.clientX - d.cx) * 180) / Math.PI + 90;
			if (d.target.rotation) editor.applyLive(d.target.rotation.patch(snapAngle(deg, e.shiftKey)));
			return;
		}
		let dx = (e.clientX - d.x) / scale;
		let dy = (e.clientY - d.y) / scale;
		if (d.mode === 'move') {
			const snap = snapToCenter(d.target.rect, dx, dy, canvas, SNAP_SCREEN_PX / scale);
			({dx, dy} = snap);
			if (snap.vertical !== guides.vertical || snap.horizontal !== guides.horizontal) setGuides({vertical: snap.vertical, horizontal: snap.horizontal});
		}
		editor.applyLive(d.target.patch(d.mode, dx, dy));
	};
	const onUp = () => {
		drag.current = null;
		setGuides({vertical: false, horizontal: false});
	};
	onWheelRef.current = (e: WheelEvent) => {
		e.preventDefault();
		e.stopPropagation();
		if (!wheel.current) {
			editor.beginGesture();
			wheel.current = {target: draggable, dx: 0, timer: 0};
		}
		const w = wheel.current;
		window.clearTimeout(w.timer);
		w.timer = window.setTimeout(() => (wheel.current = null), 400);
		// About 4 % of the item's width per tick, in either direction.
		w.dx += (-Math.sign(e.deltaY) * w.target.rect.w * 0.04) / 2;
		editor.applyLive(w.target.patch('resize', w.dx, (w.dx * w.target.rect.h) / w.target.rect.w));
	};

	return (
		<>
			{guides.vertical ? <div className="snap-guide vertical" style={{left: (canvas.width / 2) * scale}} /> : null}
			{guides.horizontal ? <div className="snap-guide horizontal" style={{top: (canvas.height / 2) * scale}} /> : null}
			<div
				className={`drag-box${draggable.text ? ' text' : ''}`}
				style={{
					left: rect.x * scale,
					top: rect.y * scale,
					width: rect.w * scale,
					height: rect.h * scale,
					transform: draggable.rotation?.angle ? `rotate(${draggable.rotation.angle}deg)` : undefined,
				}}
				onPointerDown={onDown('move')}
				onPointerMove={onMove}
				onPointerUp={onUp}
				ref={box}
				title="Drag to move (sticks to the centre lines), wheel or corner to resize"
			>
				<div className="drag-resize" onPointerDown={onDown('resize')} onPointerMove={onMove} onPointerUp={onUp} title="Drag to resize" />
				{draggable.rotation ? (
					<div
						className="drag-rotate"
						onPointerDown={onDown('rotate')}
						onPointerMove={onMove}
						onPointerUp={onUp}
						title={`Drag to turn (${draggable.rotation.angle}°): sticks to right angles, Shift = 15° steps`}
					/>
				) : null}
			</div>
		</>
	);
};

// Shown in place of the video when the player crashed: the real message, and a way back without restarting the app.
const PlayerError: React.FC<{error: Error; onRetry: () => void}> = ({error, onRetry}) => {
	useEffect(() => {
		console.error('[AutoShort] preview player error', error);
	}, [error]);
	return (
		<div className="player-error">
			<strong>The preview stopped</strong>
			<span className="small">{error.message || String(error)}</span>
			<button className="small" onClick={onRetry}>Reload the preview</button>
			<span className="small muted">Your edit is not affected. If this comes back, send this message with what you were doing.</span>
		</div>
	);
};
