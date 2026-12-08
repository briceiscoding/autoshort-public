// Port of engine/src/ConceptText.tsx: typewriter with blinking cursor. Look and position: theme.textStyles.concept,
// overridden per concept (plan.concepts[].style), resolved in the EDL.
import React from 'react';
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion';
import {backgroundCss, textCss, type TextStyle} from '../model/theme';
import {useTheme} from './context';
import {UNDER_HEAD} from './headAnchor';

const CURSOR_LINGER_S = 0.2;
const CURSOR_BLINK_S = 0.3;
// Width of a capital in em, generous (wide display fonts), and the margin kept to the frame edges: to fit the longest
// word of a concept drawn over the head.
const CHAR_EM = 0.7;
const FRAME_MARGIN = 40;

// Font size of a concept: long texts are drawn smaller (theme.concepts.longAfterChars / longScale).
export const conceptSize = (text: string, style: TextStyle, longAfterChars: number, longScale: number): number =>
	text.length > longAfterChars ? Math.round(style.size * longScale) : style.size;

// A concept over the head (headOver): its font size, its longest word kept inside the frame (it is drawn larger), and
// the y of its bottom, the last line partly under the top of the head. Also used to drag it on the preview.
export const overHeadPlacement = (text: string, style: TextStyle, size: number, head: {top: number}, canvasWidth: number) => {
	const longest = Math.max(...text.split(' ').map((w) => w.length));
	const fontSize = Math.min(size, Math.round((canvasWidth - 2 * FRAME_MARGIN) / (longest * CHAR_EM)));
	return {fontSize, bottom: Math.max(fontSize * style.lineHeight, head.top + UNDER_HEAD * fontSize * style.lineHeight)};
};

// head: top of the speaker's head (headOver): the text sits on it, the bottom of its last line under the top of the head,
// at style.x, theme.concepts.behindScale x larger, its longest word kept inside the frame. Without it, style.x / style.y.
export const ConceptText: React.FC<{text: string; duration: number; style: TextStyle; head?: {x: number; top: number} | null}> = ({text, duration, style, head}) => {
	const theme = useTheme();
	const frame = useCurrentFrame();
	const {fps, width} = useVideoConfig();
	const time = frame / fps;
	const {letterS, fadeS, longAfterChars, longScale} = theme.concepts;

	const typed = Math.min(text.length, Math.floor(time / letterS) + 1);
	const typingEnd = text.length * letterS;
	const showCursor = time < typingEnd + CURSOR_LINGER_S && Math.floor(time / CURSOR_BLINK_S) % 2 === 0;
	const opacity = interpolate(time, [duration - fadeS, duration], [1, 0], {extrapolateLeft: 'clamp', extrapolateRight: 'clamp'});

	const size = conceptSize(text, style, longAfterChars, longScale);
	const over = head ? overHeadPlacement(text, style, size * (theme.concepts.behindScale ?? 1), head, width) : null;
	const fontSize = over ? over.fontSize : size;
	const place = over ? {top: over.bottom, transform: 'translateY(-100%)'} : {top: style.y, transform: 'translateY(-50%)'};

	// Words stay unbreakable and untyped letters keep their space, so nothing reflows.
	let letterIndex = 0;
	const words = text.split(' ').map((word, wordIndex, all) => {
		const letters = word.split('').map((letter) => {
			const index = letterIndex++;
			return (
				<React.Fragment key={index}>
					<span style={{opacity: index < typed ? 1 : 0}}>{letter}</span>
					{index === typed - 1 && showCursor ? (
						<span style={{display: 'inline-block', width: 0, position: 'relative'}}>
							<span style={{position: 'absolute', left: 4, bottom: '-0.45em', width: 6, height: '0.9em', backgroundColor: style.color}} />
						</span>
					) : null}
				</React.Fragment>
			);
		});
		if (wordIndex < all.length - 1) letterIndex++;
		return (
			<span key={wordIndex} style={{display: 'inline-block', whiteSpace: 'pre'}}>
				{letters}
			</span>
		);
	});

	return (
		<div
			style={{
				position: 'absolute',
				left: style.x - style.maxWidth / 2,
				width: style.maxWidth,
				...place,
				display: 'flex',
				justifyContent: 'center',
				opacity,
			}}
		>
			<div
				style={{
					display: 'flex',
					flexWrap: 'wrap',
					justifyContent: 'center',
					columnGap: '0.28em',
					...textCss(style),
					fontSize,
					textAlign: 'center',
					...backgroundCss(style),
				}}
			>
				{words}
			</div>
		</div>
	);
};
