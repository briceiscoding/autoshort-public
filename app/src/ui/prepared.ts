// Which prepared media match the current grade: the cleaned video of its settings, and the speaker cutouts computed
// from the same source (the cleaned video when it is ready, else the rush), so every layer shows the same pixels.
import {usableMattes, type MatteClip} from '../composition/Main';
import {cleanKey, type Grade} from '../model/theme';

type Prepared = {mattes: MatteClip[]; clean?: {file: string; key: string}[]};

export const activeClean = (prepared: Prepared, grade?: Grade | null): {file: string; key: string} | null =>
	prepared.clean?.find((c) => c.key === cleanKey(grade?.clean)) ?? null;

export const activeMattes = (prepared: Prepared, grade?: Grade | null): MatteClip[] =>
	usableMattes(prepared.mattes, activeClean(prepared, grade)?.key ?? null);
