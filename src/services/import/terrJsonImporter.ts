/**
 * Conversor de pistas JSON de Terr a MusicXML 4.0.
 *
 * Uso:
 *   import { convertTerrJsonToMusicXml } from './terrJsonImporter';
 *   const xml = convertTerrJsonToMusicXml(jsonText, 'P!nk - Just Give Me A Reason.json');
 *
 * Permite reutilizar todo el pipeline de importación, renderizado con OSMD,
 * sincronización y respaldo en IndexedDB sin duplicar el motor de partituras.
 */

interface TerrNote {
	rest?: boolean;
	fret?: number;
	string?: number;
	tie?: boolean;
}

interface TerrBeatText {
	text?: string;
	width?: number;
}

interface TerrBeat {
	rest?: boolean;
	type?: number;
	duration?: [number, number];
	dotted?: boolean;
	dots?: number;
	tuplet?: number;
	graceNote?: string;
	beamStart?: boolean;
	beamStop?: boolean;
	text?: TerrBeatText;
	notes?: TerrNote[];
}

const FOOT_DRUM_FRETS = new Set([35, 36, 44]);

interface TerrLyricLine {
	line?: number;
	offset?: number;
	text?: string;
}

export interface TerrAlignedSyllable {
	fractionInMeasure: number;
	text: string;
	syllabic: 'single' | 'begin' | 'middle' | 'end';
}

interface TerrVoice {
	rest?: boolean;
	beats?: TerrBeat[];
}

interface TerrMarker {
	text?: string;
}

interface TerrMeasure {
	signature?: [number, number];
	marker?: TerrMarker;
	rest?: boolean;
	repeatStart?: boolean;
	repeat?: number;
	alternateEnding?: number[];
	voices?: TerrVoice[];
}

interface TerrTempoAutomation {
	measure?: number;
	position?: number;
	bpm?: number;
}

interface TerrTrackJson {
	name?: string;
	instrument?: string;
	instrumentId?: number;
	title?: string;
	artist?: string;
	tuning?: number[];
	measures?: TerrMeasure[];
	newLyrics?: TerrLyricLine[];
	automations?: {
		tempo?: TerrTempoAutomation[];
	};
}

interface DrumDisplaySpec {
	step: string;
	octave: number;
	notehead?: 'x' | 'circle-x';
}

const DIVISIONS_PER_QUARTER = 24;
export const MAX_TERR_JSON_BYTES = 15 * 1024 * 1024;
const DEFAULT_GUITAR_TUNING = [64, 59, 55, 50, 45, 40];

const TYPE_NAME_BY_VALUE: Record<number, string> = {
	1: 'whole',
	2: 'half',
	4: 'quarter',
	8: 'eighth',
	16: '16th',
	32: '32nd',
	64: '64th',
};

const PITCH_NAMES: ReadonlyArray<{ step: string; alter: number }> = [
	{ step: 'C', alter: 0 },
	{ step: 'C', alter: 1 },
	{ step: 'D', alter: 0 },
	{ step: 'D', alter: 1 },
	{ step: 'E', alter: 0 },
	{ step: 'F', alter: 0 },
	{ step: 'F', alter: 1 },
	{ step: 'G', alter: 0 },
	{ step: 'G', alter: 1 },
	{ step: 'A', alter: 0 },
	{ step: 'A', alter: 1 },
	{ step: 'B', alter: 0 },
];

const GM_DRUM_DISPLAY_MAP: Record<number, DrumDisplaySpec> = {
	35: { step: 'F', octave: 4 },
	36: { step: 'F', octave: 4 },
	37: { step: 'C', octave: 5, notehead: 'x' },
	38: { step: 'C', octave: 5 },
	39: { step: 'C', octave: 5 },
	40: { step: 'C', octave: 5 },
	41: { step: 'A', octave: 4 },
	42: { step: 'G', octave: 5, notehead: 'x' },
	43: { step: 'A', octave: 4 },
	44: { step: 'D', octave: 4, notehead: 'x' },
	45: { step: 'D', octave: 5 },
	46: { step: 'G', octave: 5, notehead: 'circle-x' },
	47: { step: 'D', octave: 5 },
	48: { step: 'E', octave: 5 },
	49: { step: 'A', octave: 5, notehead: 'x' },
	50: { step: 'E', octave: 5 },
	51: { step: 'F', octave: 5, notehead: 'x' },
	52: { step: 'A', octave: 5, notehead: 'x' },
	53: { step: 'F', octave: 5, notehead: 'x' },
	55: { step: 'A', octave: 5, notehead: 'x' },
	57: { step: 'A', octave: 5, notehead: 'x' },
	59: { step: 'F', octave: 5, notehead: 'x' },
	92: { step: 'G', octave: 5, notehead: 'circle-x' },
	93: { step: 'F', octave: 5, notehead: 'x' },
};

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function inferTitleFromFileName(fileName: string): { title: string; artist: string } {
	const baseName = fileName.replace(/\.[^/.]+$/, '').trim();
	const separatorIndex = baseName.indexOf(' - ');
	if (separatorIndex > 0) {
		const artist = baseName.slice(0, separatorIndex).trim();
		const title = baseName.slice(separatorIndex + 3).trim();
		if (artist && title) {
			return { title, artist };
		}
	}
	return { title: baseName || 'Sin título', artist: '' };
}

function midiToPitch(midi: number): { step: string; alter: number; octave: number } {
	const clamped = Math.max(0, Math.min(127, Math.round(midi)));
	const octave = Math.floor(clamped / 12) - 1;
	const pitchClass = PITCH_NAMES[clamped % 12] ?? { step: 'C', alter: 0 };
	return { step: pitchClass.step, alter: pitchClass.alter, octave };
}

function resolveBeatDuration(beat: TerrBeat): number {
	if (Array.isArray(beat.duration) && beat.duration.length === 2) {
		const [num, den] = beat.duration;
		if (typeof num === 'number' && typeof den === 'number' && den > 0 && num > 0) {
			return Math.max(1, Math.round((num / den) * 4 * DIVISIONS_PER_QUARTER));
		}
	}

	const noteType = typeof beat.type === 'number' && beat.type > 0 ? beat.type : 4;
	const baseDuration = (4 / noteType) * DIVISIONS_PER_QUARTER;
	const dotCount = typeof beat.dots === 'number' ? beat.dots : beat.dotted ? 1 : 0;
	let total = baseDuration;
	let added = baseDuration;
	for (let i = 0; i < dotCount; i++) {
		added /= 2;
		total += added;
	}
	if (typeof beat.tuplet === 'number' && beat.tuplet > 1) {
		const normal = beat.tuplet === 3 ? 2 : beat.tuplet - 1;
		total = (total * normal) / beat.tuplet;
	}
	return Math.max(1, Math.round(total));
}

function resolveBeatTypeName(beat: TerrBeat, duration: number): string {
	if (typeof beat.type === 'number' && TYPE_NAME_BY_VALUE[beat.type]) {
		return TYPE_NAME_BY_VALUE[beat.type] ?? 'quarter';
	}
	if (duration >= DIVISIONS_PER_QUARTER * 4) return 'whole';
	if (duration >= DIVISIONS_PER_QUARTER * 2) return 'half';
	if (duration >= DIVISIONS_PER_QUARTER) return 'quarter';
	if (duration >= DIVISIONS_PER_QUARTER / 2) return 'eighth';
	if (duration >= DIVISIONS_PER_QUARTER / 4) return '16th';
	return '32nd';
}

function buildLyricXmlLines(lyric: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' }): string[] {
	return [
		'\t\t\t\t<lyric number="1">',
		`\t\t\t\t\t<syllabic>${lyric.syllabic}</syllabic>`,
		`\t\t\t\t\t<text>${escapeXml(lyric.text)}</text>`,
		'\t\t\t\t</lyric>',
	];
}

function buildDrumNoteXml(
	fret: number,
	duration: number,
	voiceNumber: number,
	typeName: string,
	dotCount: number,
	tuplet: number | undefined,
	isChord: boolean,
	graceNote?: string,
	lyric?: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' },
	stemDirection: 'up' | 'down' = 'down',
	beamState?: 'begin' | 'continue' | 'end' | null
): string {
	const spec = GM_DRUM_DISPLAY_MAP[fret] ?? { step: 'C', octave: 5 };
	const lines: string[] = ['\t\t\t<note>'];
	if (graceNote) lines.push('\t\t\t\t<grace slash="yes"/>');
	if (isChord) lines.push('\t\t\t\t<chord/>');
	lines.push('\t\t\t\t<unpitched>');
	lines.push(`\t\t\t\t\t<display-step>${spec.step}</display-step>`);
	lines.push(`\t\t\t\t\t<display-octave>${spec.octave}</display-octave>`);
	lines.push('\t\t\t\t</unpitched>');
	if (!graceNote) {
		lines.push(`\t\t\t\t<duration>${duration}</duration>`);
	}
	lines.push(`\t\t\t\t<voice>${voiceNumber}</voice>`);
	lines.push(`\t\t\t\t<type>${typeName}</type>`);
	for (let d = 0; d < dotCount; d++) lines.push('\t\t\t\t<dot/>');
	if (tuplet && tuplet > 1) {
		const normal = tuplet === 3 ? 2 : tuplet - 1;
		lines.push(
			`\t\t\t\t<time-modification><actual-notes>${tuplet}</actual-notes><normal-notes>${normal}</normal-notes></time-modification>`
		);
	}
	lines.push(`\t\t\t\t<stem>${stemDirection}</stem>`);
	if (spec.notehead) {
		lines.push(`\t\t\t\t<notehead>${spec.notehead}</notehead>`);
	}
	if (!isChord && !graceNote && beamState) {
		lines.push(`\t\t\t\t<beam number="1">${beamState}</beam>`);
	}
	if (lyric) {
		lines.push(...buildLyricXmlLines(lyric));
	}
	lines.push('\t\t\t</note>');
	return lines.join('\n');
}

function buildMelodicNoteXml(
	note: TerrNote,
	tuning: number[],
	duration: number,
	voiceNumber: number,
	typeName: string,
	dotCount: number,
	tuplet: number | undefined,
	isChord: boolean,
	graceNote?: string,
	lyric?: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' },
	beamState?: 'begin' | 'continue' | 'end' | null
): string {
	const stringIndex = typeof note.string === 'number' && note.string >= 0 ? note.string : 0;
	const fret = typeof note.fret === 'number' ? note.fret : 0;
	const openStringMidi = tuning[stringIndex] ?? tuning[0] ?? 64;
	const pitch = midiToPitch(openStringMidi + fret);

	const lines: string[] = ['\t\t\t<note>'];
	if (graceNote) lines.push('\t\t\t\t<grace slash="yes"/>');
	if (isChord) lines.push('\t\t\t\t<chord/>');
	lines.push('\t\t\t\t<pitch>');
	lines.push(`\t\t\t\t\t<step>${pitch.step}</step>`);
	if (pitch.alter !== 0) {
		lines.push(`\t\t\t\t\t<alter>${pitch.alter}</alter>`);
	}
	lines.push(`\t\t\t\t\t<octave>${pitch.octave}</octave>`);
	lines.push('\t\t\t\t</pitch>');
	if (!graceNote) {
		lines.push(`\t\t\t\t<duration>${duration}</duration>`);
	}
	lines.push(`\t\t\t\t<voice>${voiceNumber}</voice>`);
	lines.push(`\t\t\t\t<type>${typeName}</type>`);
	for (let d = 0; d < dotCount; d++) lines.push('\t\t\t\t<dot/>');
	if (tuplet && tuplet > 1) {
		const normal = tuplet === 3 ? 2 : tuplet - 1;
		lines.push(
			`\t\t\t\t<time-modification><actual-notes>${tuplet}</actual-notes><normal-notes>${normal}</normal-notes></time-modification>`
		);
	}
	if (!isChord && !graceNote && beamState) {
		lines.push(`\t\t\t\t<beam number="1">${beamState}</beam>`);
	}
	if (typeof note.fret === 'number') {
		lines.push('\t\t\t\t<notations>');
		lines.push('\t\t\t\t\t<technical>');
		lines.push(`\t\t\t\t\t\t<string>${stringIndex + 1}</string>`);
		lines.push(`\t\t\t\t\t\t<fret>${fret}</fret>`);
		lines.push('\t\t\t\t\t</technical>');
		lines.push('\t\t\t\t</notations>');
	}
	if (lyric) {
		lines.push(...buildLyricXmlLines(lyric));
	}
	lines.push('\t\t\t</note>');
	return lines.join('\n');
}

function buildForwardXml(duration: number, voiceNumber: number): string {
	return [
		'\t\t\t<forward>',
		`\t\t\t\t<duration>${duration}</duration>`,
		`\t\t\t\t<voice>${voiceNumber}</voice>`,
		'\t\t\t</forward>',
	].join('\n');
}

const BEAMABLE_NOTE_TYPES = new Set(['eighth', '16th', '32nd', '64th']);

function computeBeamStates(
	beats: TerrBeat[],
	isActiveBeat: (beat: TerrBeat) => boolean
): Array<'begin' | 'continue' | 'end' | null> {
	const states: Array<'begin' | 'continue' | 'end' | null> = beats.map(() => null);
	const groups: number[][] = [];
	let currentGroup: number[] = [];
	let inExplicitGroup = false;
	let currentQuarterBucket = -1;
	let cursor = 0;

	const flushGroup = (): void => {
		if (currentGroup.length >= 2) {
			groups.push(currentGroup);
		}
		currentGroup = [];
		inExplicitGroup = false;
		currentQuarterBucket = -1;
	};

	for (let i = 0; i < beats.length; i++) {
		const beat = beats[i];
		if (!beat) continue;

		const duration = resolveBeatDuration(beat);
		const typeName = resolveBeatTypeName(beat, duration);
		const isBeamable = !beat.rest && !beat.graceNote && isActiveBeat(beat) && BEAMABLE_NOTE_TYPES.has(typeName);
		const quarterBucket = Math.floor(cursor / DIVISIONS_PER_QUARTER);

		if (!beat.graceNote) {
			cursor += duration;
		}

		if (!isBeamable) {
			flushGroup();
			continue;
		}

		if (beat.beamStart) {
			flushGroup();
			currentGroup = [i];
			inExplicitGroup = true;
			currentQuarterBucket = quarterBucket;
			if (beat.beamStop) {
				flushGroup();
			}
			continue;
		}

		if (inExplicitGroup) {
			currentGroup.push(i);
			if (beat.beamStop) {
				flushGroup();
			}
			continue;
		}

		if (currentGroup.length > 0 && quarterBucket === currentQuarterBucket) {
			currentGroup.push(i);
		} else {
			flushGroup();
			currentGroup = [i];
			currentQuarterBucket = quarterBucket;
		}

		if (beat.beamStop) {
			flushGroup();
		}
	}

	flushGroup();

	for (const group of groups) {
		for (let j = 0; j < group.length; j++) {
			const idx = group[j];
			if (idx === undefined) continue;
			states[idx] = j === 0 ? 'begin' : j === group.length - 1 ? 'end' : 'continue';
		}
	}

	return states;
}

function buildRestXml(
	duration: number,
	voiceNumber: number,
	typeName: string | null,
	dotCount: number,
	measureRest: boolean
): string {
	const lines: string[] = ['\t\t\t<note>'];
	lines.push(measureRest ? '\t\t\t\t<rest measure="yes"/>' : '\t\t\t\t<rest/>');
	lines.push(`\t\t\t\t<duration>${duration}</duration>`);
	lines.push(`\t\t\t\t<voice>${voiceNumber}</voice>`);
	if (typeName) {
		lines.push(`\t\t\t\t<type>${typeName}</type>`);
	}
	for (let d = 0; d < dotCount; d++) lines.push('\t\t\t\t<dot/>');
	lines.push('\t\t\t</note>');
	return lines.join('\n');
}

/**
 * Convierte el texto de un archivo JSON exportado desde Terr a un documento MusicXML 4.0 válido.
 */
export function convertTerrJsonToMusicXml(rawJson: string, originalFileName: string): string {
	const track = parseTerrTrackJson(rawJson);
	const measures = track.measures ?? [];
	if (measures.length === 0) {
		throw new Error('La pista de Terr no contiene compases ("measures" está vacío).');
	}

	const lyricsByMeasure = extractLyricsFromTrack(track);

	const isPercussion =
		track.instrumentId === 1024 || /drum|percus/i.test(`${track.instrument ?? ''} ${track.name ?? ''}`);

	const inferred = inferTitleFromFileName(originalFileName);
	const title = track.title?.trim() || inferred.title;
	const artist = track.artist?.trim() || inferred.artist;
	const partName = track.name?.trim() || track.instrument?.trim() || (isPercussion ? 'Drums' : 'Instrument');
	const tuning = Array.isArray(track.tuning) && track.tuning.length > 0 ? track.tuning : DEFAULT_GUITAR_TUNING;

	// Agrupamos los cambios de tempo por índice de compás (0-based en Terr).
	const tempoByMeasure = new Map<number, number>();
	for (const automation of track.automations?.tempo ?? []) {
		if (
			typeof automation.measure === 'number' &&
			typeof automation.bpm === 'number' &&
			Number.isFinite(automation.bpm) &&
			automation.bpm > 0 &&
			!tempoByMeasure.has(automation.measure)
		) {
			tempoByMeasure.set(automation.measure, Math.round(automation.bpm));
		}
	}

	const xmlParts: string[] = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
		'<score-partwise version="4.0">',
		'\t<work>',
		`\t\t<work-title>${escapeXml(title)}</work-title>`,
		'\t</work>',
		'\t<identification>',
	];

	if (artist) {
		xmlParts.push(`\t\t<creator type="composer">${escapeXml(artist)}</creator>`);
	}
	xmlParts.push('\t\t<encoding>');
	xmlParts.push('\t\t\t<software>Las Partituras del Carpincho (Terr JSON Importer)</software>');
	xmlParts.push('\t\t</encoding>');
	xmlParts.push('\t</identification>');
	xmlParts.push('\t<part-list>');
	xmlParts.push('\t\t<score-part id="P1">');
	xmlParts.push(`\t\t\t<part-name>${escapeXml(partName)}</part-name>`);
	xmlParts.push('\t\t</score-part>');
	xmlParts.push('\t</part-list>');
	xmlParts.push('\t<part id="P1">');

	let currentBeats = 4;
	let currentBeatType = 4;

	for (let measureIdx = 0; measureIdx < measures.length; measureIdx++) {
		const measure = measures[measureIdx];
		if (!measure) continue;

		const measureNumber = measureIdx + 1;
		xmlParts.push(`\t\t<measure number="${measureNumber}">`);

		let nextBeats = currentBeats;
		let nextBeatType = currentBeatType;
		let signatureChanged = false;
		if (Array.isArray(measure.signature) && measure.signature.length === 2) {
			const [b, bt] = measure.signature;
			if (typeof b === 'number' && typeof bt === 'number' && b > 0 && bt > 0) {
				if (b !== currentBeats || bt !== currentBeatType) {
					signatureChanged = true;
				}
				nextBeats = b;
				nextBeatType = bt;
			}
		}
		currentBeats = nextBeats;
		currentBeatType = nextBeatType;

		if (measureIdx === 0 || signatureChanged) {
			xmlParts.push('\t\t\t<attributes>');
			if (measureIdx === 0) {
				xmlParts.push(`\t\t\t\t<divisions>${DIVISIONS_PER_QUARTER}</divisions>`);
				xmlParts.push('\t\t\t\t<key><fifths>0</fifths></key>');
			}
			xmlParts.push('\t\t\t\t<time>');
			xmlParts.push(`\t\t\t\t\t<beats>${currentBeats}</beats>`);
			xmlParts.push(`\t\t\t\t\t<beat-type>${currentBeatType}</beat-type>`);
			xmlParts.push('\t\t\t\t</time>');
			if (measureIdx === 0) {
				if (isPercussion) {
					xmlParts.push('\t\t\t\t<clef><sign>percussion</sign><line>2</line></clef>');
				} else {
					xmlParts.push('\t\t\t\t<clef><sign>G</sign><line>2</line></clef>');
				}
			}
			xmlParts.push('\t\t\t</attributes>');
		}

		// Barras de repetición o casillas de inicio al comienzo del compás.
		if (measure.repeatStart || (Array.isArray(measure.alternateEnding) && measure.alternateEnding.length > 0)) {
			xmlParts.push('\t\t\t<barline location="left">');
			if (measure.repeatStart) {
				xmlParts.push('\t\t\t\t<bar-style>heavy-light</bar-style>');
				xmlParts.push('\t\t\t\t<repeat direction="forward"/>');
			}
			if (Array.isArray(measure.alternateEnding) && measure.alternateEnding.length > 0) {
				const endings = measure.alternateEnding.join(', ');
				xmlParts.push(`\t\t\t\t<ending number="${escapeXml(endings)}" type="start"/>`);
			}
			xmlParts.push('\t\t\t</barline>');
		}

		// Marcador de sección (ej: Intro, Verse, Chorus).
		const markerText = measure.marker?.text?.trim();
		if (markerText) {
			xmlParts.push('\t\t\t<direction placement="above">');
			xmlParts.push('\t\t\t\t<direction-type>');
			xmlParts.push(`\t\t\t\t\t<rehearsal>${escapeXml(markerText)}</rehearsal>`);
			xmlParts.push('\t\t\t\t</direction-type>');
			xmlParts.push('\t\t\t</direction>');
		}

		// Cambio de tempo en este compás (si no hay en el compás 0, ponemos 120 por defecto en el primer compás).
		const bpm = tempoByMeasure.get(measureIdx) ?? (measureIdx === 0 ? 120 : undefined);
		if (bpm !== undefined) {
			xmlParts.push('\t\t\t<direction placement="above">');
			xmlParts.push('\t\t\t\t<direction-type>');
			xmlParts.push('\t\t\t\t\t<metronome>');
			xmlParts.push('\t\t\t\t\t\t<beat-unit>quarter</beat-unit>');
			xmlParts.push(`\t\t\t\t\t\t<per-minute>${bpm}</per-minute>`);
			xmlParts.push('\t\t\t\t\t</metronome>');
			xmlParts.push('\t\t\t\t</direction-type>');
			xmlParts.push(`\t\t\t\t<sound tempo="${bpm}"/>`);
			xmlParts.push('\t\t\t</direction>');
		}

		const measureDuration = Math.max(1, Math.round((currentBeats / currentBeatType) * 4 * DIVISIONS_PER_QUARTER));
		const voices = Array.isArray(measure.voices) && measure.voices.length > 0 ? measure.voices : [];

		if (measure.rest || voices.length === 0) {
			xmlParts.push(buildRestXml(measureDuration, 1, null, 0, true));
		} else {
			let hasSplitPercussionVoice = false;
			for (let voiceIdx = 0; voiceIdx < voices.length; voiceIdx++) {
				const voice = voices[voiceIdx];
				if (!voice) continue;
				const voiceNumber = hasSplitPercussionVoice && voiceIdx > 0 ? voiceIdx + 2 : voiceIdx + 1;

				if (voiceIdx > 0) {
					xmlParts.push(`\t\t\t<backup><duration>${measureDuration}</duration></backup>`);
				}

				const beats = Array.isArray(voice.beats) ? voice.beats : [];
				if (voice.rest || beats.length === 0) {
					xmlParts.push(buildRestXml(measureDuration, voiceNumber, null, 0, true));
					continue;
				}

				const measureLyrics = voiceIdx === 0 ? lyricsByMeasure.get(measureNumber) : undefined;
				let lyricIdx = 0;

				const isFootDrumNote = (n: TerrNote): boolean =>
					typeof n.fret === 'number' && FOOT_DRUM_FRETS.has(n.fret);

				const hasFootNotes =
					isPercussion &&
					voiceIdx === 0 &&
					beats.some(
						(b) => !b.rest && Array.isArray(b.notes) && b.notes.some((n) => !n.rest && isFootDrumNote(n))
					);

				if (hasFootNotes) {
					hasSplitPercussionVoice = true;
					const hasHandNotes = beats.some(
						(b) => !b.rest && Array.isArray(b.notes) && b.notes.some((n) => !n.rest && !isFootDrumNote(n))
					);

					const handBeamStates = computeBeamStates(beats, (b) =>
						Array.isArray(b.notes) ? b.notes.some((n) => !n.rest && !isFootDrumNote(n)) : false
					);
					const footBeamStates = computeBeamStates(beats, (b) =>
						Array.isArray(b.notes) ? b.notes.some((n) => !n.rest && isFootDrumNote(n)) : false
					);

					// Voz 1: platillos, redoblante y toms (plicas hacia arriba).
					for (let beatIdx = 0; beatIdx < beats.length; beatIdx++) {
						const beat = beats[beatIdx];
						if (!beat) continue;
						const duration = resolveBeatDuration(beat);
						const typeName = resolveBeatTypeName(beat, duration);
						const dotCount = typeof beat.dots === 'number' ? beat.dots : beat.dotted ? 1 : 0;
						const notes = Array.isArray(beat.notes) ? beat.notes.filter((n) => !n.rest) : [];
						const handNotes = notes.filter((n) => !isFootDrumNote(n));
						const beatText = beat.text?.text?.trim();

						if (beatText) {
							xmlParts.push('\t\t\t<direction placement="above">');
							xmlParts.push('\t\t\t\t<direction-type>');
							xmlParts.push(`\t\t\t\t\t<words>${escapeXml(beatText)}</words>`);
							xmlParts.push('\t\t\t\t</direction-type>');
							xmlParts.push('\t\t\t</direction>');
						}

						if (beat.rest || notes.length === 0) {
							xmlParts.push(buildRestXml(duration, 1, typeName, dotCount, false));
							continue;
						}

						if (handNotes.length === 0) {
							if (!beat.graceNote) {
								xmlParts.push(buildForwardXml(duration, 1));
							}
							continue;
						}

						let beatLyric: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' } | undefined;
						if (measureLyrics && !beat.graceNote && handNotes.some((n) => !n.tie)) {
							const candidate = measureLyrics[lyricIdx];
							if (candidate) {
								beatLyric = { text: candidate.text, syllabic: candidate.syllabic };
								lyricIdx += 1;
							}
						}

						for (let noteIdx = 0; noteIdx < handNotes.length; noteIdx++) {
							const note = handNotes[noteIdx];
							if (!note) continue;
							const fret = typeof note.fret === 'number' ? note.fret : 38;
							xmlParts.push(
								buildDrumNoteXml(
									fret,
									duration,
									1,
									typeName,
									dotCount,
									beat.tuplet,
									noteIdx > 0,
									beat.graceNote,
									noteIdx === 0 ? beatLyric : undefined,
									'up',
									handBeamStates[beatIdx] ?? null
								)
							);
						}
					}

					xmlParts.push(`\t\t\t<backup><duration>${measureDuration}</duration></backup>`);

					// Voz 2: bombo y pedal de hi-hat (plicas hacia abajo).
					for (let beatIdx = 0; beatIdx < beats.length; beatIdx++) {
						const beat = beats[beatIdx];
						if (!beat) continue;
						const duration = resolveBeatDuration(beat);
						const typeName = resolveBeatTypeName(beat, duration);
						const dotCount = typeof beat.dots === 'number' ? beat.dots : beat.dotted ? 1 : 0;
						const notes = Array.isArray(beat.notes) ? beat.notes.filter((n) => !n.rest) : [];
						const footNotes = notes.filter((n) => isFootDrumNote(n));

						if (beat.rest || footNotes.length === 0) {
							if (!beat.graceNote) {
								xmlParts.push(buildForwardXml(duration, 2));
							}
							continue;
						}

						let beatLyric: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' } | undefined;
						if (!hasHandNotes && measureLyrics && !beat.graceNote && footNotes.some((n) => !n.tie)) {
							const candidate = measureLyrics[lyricIdx];
							if (candidate) {
								beatLyric = { text: candidate.text, syllabic: candidate.syllabic };
								lyricIdx += 1;
							}
						}

						for (let noteIdx = 0; noteIdx < footNotes.length; noteIdx++) {
							const note = footNotes[noteIdx];
							if (!note) continue;
							const fret = typeof note.fret === 'number' ? note.fret : 36;
							xmlParts.push(
								buildDrumNoteXml(
									fret,
									duration,
									2,
									typeName,
									dotCount,
									beat.tuplet,
									noteIdx > 0,
									beat.graceNote,
									noteIdx === 0 ? beatLyric : undefined,
									'down',
									footBeamStates[beatIdx] ?? null
								)
							);
						}
					}
					continue;
				}

				const voiceBeamStates = computeBeamStates(beats, (b) =>
					Array.isArray(b.notes) ? b.notes.some((n) => !n.rest) : false
				);

				for (let beatIdx = 0; beatIdx < beats.length; beatIdx++) {
					const beat = beats[beatIdx];
					if (!beat) continue;
					const duration = resolveBeatDuration(beat);
					const typeName = resolveBeatTypeName(beat, duration);
					const dotCount = typeof beat.dots === 'number' ? beat.dots : beat.dotted ? 1 : 0;
					const notes = Array.isArray(beat.notes) ? beat.notes.filter((n) => !n.rest) : [];
					const beatText = beat.text?.text?.trim();
					const beamState = voiceBeamStates[beatIdx] ?? null;

					if (beatText) {
						xmlParts.push('\t\t\t<direction placement="above">');
						xmlParts.push('\t\t\t\t<direction-type>');
						xmlParts.push(`\t\t\t\t\t<words>${escapeXml(beatText)}</words>`);
						xmlParts.push('\t\t\t\t</direction-type>');
						xmlParts.push('\t\t\t</direction>');
					}

					if (beat.rest || notes.length === 0) {
						xmlParts.push(buildRestXml(duration, voiceNumber, typeName, dotCount, false));
						continue;
					}

					let beatLyric: { text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' } | undefined;
					if (measureLyrics && !beat.graceNote && notes.some((n) => !n.tie)) {
						const candidate = measureLyrics[lyricIdx];
						if (candidate) {
							beatLyric = { text: candidate.text, syllabic: candidate.syllabic };
							lyricIdx += 1;
						}
					}

					for (let noteIdx = 0; noteIdx < notes.length; noteIdx++) {
						const note = notes[noteIdx];
						if (!note) continue;
						const isChord = noteIdx > 0;
						const noteLyric = noteIdx === 0 ? beatLyric : undefined;
						if (isPercussion) {
							const fret = typeof note.fret === 'number' ? note.fret : 38;
							xmlParts.push(
								buildDrumNoteXml(
									fret,
									duration,
									voiceNumber,
									typeName,
									dotCount,
									beat.tuplet,
									isChord,
									beat.graceNote,
									noteLyric,
									'up',
									beamState
								)
							);
						} else {
							xmlParts.push(
								buildMelodicNoteXml(
									note,
									tuning,
									duration,
									voiceNumber,
									typeName,
									dotCount,
									beat.tuplet,
									isChord,
									beat.graceNote,
									noteLyric,
									beamState
								)
							);
						}
					}
				}
			}
		}

		// Cierre de repetición al final del compás.
		if (typeof measure.repeat === 'number' && Number.isFinite(measure.repeat) && measure.repeat > 0) {
			const repeatTimes = Math.max(1, Math.round(measure.repeat));
			xmlParts.push('\t\t\t<barline location="right">');
			xmlParts.push('\t\t\t\t<bar-style>light-heavy</bar-style>');
			xmlParts.push(`\t\t\t\t<repeat direction="backward" times="${repeatTimes}"/>`);
			xmlParts.push('\t\t\t</barline>');
		}

		xmlParts.push('\t\t</measure>');
	}

	xmlParts.push('\t</part>');
	xmlParts.push('</score-partwise>');

	return xmlParts.join('\n');
}

function tokenizeTerrLyrics(rawText: string): Array<{ text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' }> {
	const words = rawText
		.trim()
		.split(/\s+/)
		.filter((w) => w.length > 0);
	const tokens: Array<{ text: string; syllabic: 'single' | 'begin' | 'middle' | 'end' }> = [];

	for (const word of words) {
		if (!word.includes('-')) {
			tokens.push({ text: word, syllabic: 'single' });
			continue;
		}
		const parts = word.split('-').filter((p) => p.length > 0);
		if (parts.length <= 1) {
			const clean = parts[0] ?? word.replace(/-/g, '');
			if (clean) tokens.push({ text: clean, syllabic: 'single' });
			continue;
		}
		for (let i = 0; i < parts.length; i++) {
			const part = parts[i];
			if (!part) continue;
			const syllabic = i === 0 ? 'begin' : i === parts.length - 1 ? 'end' : 'middle';
			tokens.push({ text: part, syllabic });
		}
	}

	return tokens;
}

function parseTerrTrackJson(rawJson: string): TerrTrackJson {
	if (!rawJson || !rawJson.trim()) {
		throw new Error('El archivo JSON de Terr está vacío.');
	}
	if (
		rawJson.length > MAX_TERR_JSON_BYTES ||
		(rawJson.length > MAX_TERR_JSON_BYTES / 4 && new TextEncoder().encode(rawJson).length > MAX_TERR_JSON_BYTES)
	) {
		throw new Error('El archivo JSON de Terr supera el límite de tamaño permitido (15 MB).');
	}

	let parsed: unknown;
	try {
		parsed = JSON.parse(rawJson);
	} catch {
		throw new Error('El archivo JSON de Terr está dañado o no es un JSON válido.');
	}
	if (typeof parsed !== 'object' || parsed === null || !Array.isArray((parsed as TerrTrackJson).measures)) {
		throw new Error('El archivo .json no corresponde a una pista válida de Terr (falta el arreglo "measures").');
	}
	return parsed as TerrTrackJson;
}

function extractLyricsFromTrack(track: TerrTrackJson): Map<number, TerrAlignedSyllable[]> {
	const result = new Map<number, TerrAlignedSyllable[]>();
	const lyricLines = Array.isArray(track.newLyrics) ? track.newLyrics : [];
	const primaryLine =
		lyricLines.find(
			(entry) => entry.line === 1 && typeof entry.text === 'string' && entry.text.trim().length > 0
		) ?? lyricLines.find((entry) => typeof entry.text === 'string' && entry.text.trim().length > 0);

	if (!primaryLine?.text) {
		return result;
	}

	const tokens = tokenizeTerrLyrics(primaryLine.text);
	if (tokens.length === 0) {
		return result;
	}

	const measures = track.measures ?? [];
	const startMeasureIdx = Math.max(0, Math.floor(primaryLine.offset ?? 0));
	let tokenIdx = 0;
	let currentBeats = 4;
	let currentBeatType = 4;

	for (let measureIdx = 0; measureIdx < measures.length; measureIdx++) {
		const measure = measures[measureIdx];
		if (!measure) continue;

		if (Array.isArray(measure.signature) && measure.signature.length === 2) {
			const [b, bt] = measure.signature;
			if (typeof b === 'number' && typeof bt === 'number' && b > 0 && bt > 0) {
				currentBeats = b;
				currentBeatType = bt;
			}
		}

		if (measureIdx < startMeasureIdx || tokenIdx >= tokens.length) {
			continue;
		}

		const voice = measure.voices?.[0];
		if (measure.rest || !voice || voice.rest || !Array.isArray(voice.beats)) {
			continue;
		}

		const measureDuration = Math.max(1, Math.round((currentBeats / currentBeatType) * 4 * DIVISIONS_PER_QUARTER));
		let cursor = 0;
		const aligned: TerrAlignedSyllable[] = [];

		for (const beat of voice.beats) {
			const beatDuration = resolveBeatDuration(beat);
			if (!beat.rest && !beat.graceNote) {
				const notes = Array.isArray(beat.notes) ? beat.notes : [];
				const hasSungNote = notes.some((n) => !n.rest && !n.tie);
				if (hasSungNote && tokenIdx < tokens.length) {
					const token = tokens[tokenIdx];
					if (token) {
						aligned.push({
							fractionInMeasure: Math.min(0.9999, Math.max(0, cursor / measureDuration)),
							text: token.text,
							syllabic: token.syllabic,
						});
					}
					tokenIdx += 1;
				}
			}
			if (!beat.graceNote) {
				cursor += beatDuration;
			}
		}

		if (aligned.length > 0) {
			result.set(measureIdx + 1, aligned);
		}
	}

	return result;
}

/**
 * Extrae las sílabas de `newLyrics` de una pista vocal de Terr agrupadas por número de compás (1-based).
 */
export function extractTerrLyricsByMeasure(vocalTrackJson: string): Map<number, TerrAlignedSyllable[]> {
	const track = parseTerrTrackJson(vocalTrackJson);
	return extractLyricsFromTrack(track);
}

/**
 * Inyecta la letra (`newLyrics`) de una pista vocal JSON de Terr dentro de un documento MusicXML existente,
 * alineando cada sílaba al compás y fracción rítmica más cercana de la voz principal.
 */
export function injectTerrLyricsIntoXml(targetXml: string, vocalTrackJson: string): string {
	const lyricsByMeasure = extractTerrLyricsByMeasure(vocalTrackJson);
	if (lyricsByMeasure.size === 0) {
		throw new Error('El archivo JSON vocal de Terr no contiene letra ("newLyrics" está vacío).');
	}

	const parser = new DOMParser();
	const doc = parser.parseFromString(targetXml, 'application/xml');
	if (doc.querySelector('parsererror')) {
		throw new Error('La partitura MusicXML actual no pudo parsearse para adjuntar la letra.');
	}

	const ns = doc.documentElement.namespaceURI;
	const createEl = (tag: string): Element => (ns ? doc.createElementNS(ns, tag) : doc.createElement(tag));

	const measureElements = Array.from(doc.querySelectorAll('part > measure'));
	const fallbackMeasures = measureElements.length > 0 ? measureElements : Array.from(doc.querySelectorAll('measure'));

	let currentDivisions = DIVISIONS_PER_QUARTER;
	let currentBeats = 4;
	let currentBeatType = 4;

	for (let idx = 0; idx < fallbackMeasures.length; idx++) {
		const measureEl = fallbackMeasures[idx];
		if (!measureEl) continue;

		const divisionsText = measureEl.querySelector('attributes > divisions')?.textContent?.trim();
		if (divisionsText) {
			const parsedDiv = Number(divisionsText);
			if (Number.isFinite(parsedDiv) && parsedDiv > 0) currentDivisions = parsedDiv;
		}
		const beatsText = measureEl.querySelector('attributes > time > beats')?.textContent?.trim();
		const beatTypeText = measureEl.querySelector('attributes > time > beat-type')?.textContent?.trim();
		if (beatsText && beatTypeText) {
			const b = Number(beatsText);
			const bt = Number(beatTypeText);
			if (Number.isFinite(b) && b > 0 && Number.isFinite(bt) && bt > 0) {
				currentBeats = b;
				currentBeatType = bt;
			}
		}

		const measureNumberAttr = Number(measureEl.getAttribute('number'));
		const measureNumber = Number.isFinite(measureNumberAttr) && measureNumberAttr > 0 ? measureNumberAttr : idx + 1;
		const syllables = lyricsByMeasure.get(measureNumber);

		// Limpiamos letras previas en el compás antes de reinyectar.
		for (const oldLyric of Array.from(measureEl.querySelectorAll('note > lyric'))) {
			oldLyric.parentNode?.removeChild(oldLyric);
		}

		if (!syllables || syllables.length === 0) continue;

		const measureDuration = Math.max(1, Math.round((currentBeats / currentBeatType) * 4 * currentDivisions));
		const primaryCandidates: Array<{ noteEl: Element; fraction: number; attached: TerrAlignedSyllable[] }> = [];
		const fallbackCandidates: Array<{ noteEl: Element; fraction: number; attached: TerrAlignedSyllable[] }> = [];
		let cursor = 0;

		for (const child of Array.from(measureEl.children)) {
			const tag = child.localName || child.tagName;
			if (tag === 'backup') {
				const dur = Number(child.querySelector('duration')?.textContent?.trim() ?? 0);
				if (Number.isFinite(dur)) cursor = Math.max(0, cursor - dur);
				continue;
			}
			if (tag === 'forward') {
				const dur = Number(child.querySelector('duration')?.textContent?.trim() ?? 0);
				if (Number.isFinite(dur)) cursor += dur;
				continue;
			}
			if (tag !== 'note') continue;

			const isGrace = child.querySelector('grace') !== null;
			const isChord = child.querySelector('chord') !== null;
			const isRest = child.querySelector('rest') !== null;
			const voiceText = child.querySelector('voice')?.textContent?.trim();
			const isPrimaryVoice = !voiceText || voiceText === '1';
			const dur = isGrace ? 0 : Number(child.querySelector('duration')?.textContent?.trim() ?? 0);

			if (!isGrace && !isChord && !isRest) {
				const entry = {
					noteEl: child,
					fraction: Math.min(0.9999, Math.max(0, cursor / measureDuration)),
					attached: [],
				};
				if (isPrimaryVoice) {
					primaryCandidates.push(entry);
				} else {
					fallbackCandidates.push(entry);
				}
			}

			if (!isGrace && !isChord && Number.isFinite(dur)) {
				cursor += dur;
			}
		}

		const candidates = primaryCandidates.length > 0 ? primaryCandidates : fallbackCandidates;
		if (candidates.length === 0) continue;

		for (const syllable of syllables) {
			let bestCandidate = candidates[0];
			let bestDist = Infinity;
			for (const candidate of candidates) {
				const dist = Math.abs(candidate.fraction - syllable.fractionInMeasure);
				if (dist < bestDist) {
					bestDist = dist;
					bestCandidate = candidate;
				}
			}
			bestCandidate?.attached.push(syllable);
		}

		for (const candidate of candidates) {
			if (candidate.attached.length === 0) continue;
			const combinedText = candidate.attached.map((s) => s.text).join(' ');
			const firstSyllabic = candidate.attached.length === 1 ? candidate.attached[0]!.syllabic : 'single';

			const lyricEl = createEl('lyric');
			lyricEl.setAttribute('number', '1');
			const syllabicEl = createEl('syllabic');
			syllabicEl.textContent = firstSyllabic;
			const textEl = createEl('text');
			textEl.textContent = combinedText;
			lyricEl.appendChild(syllabicEl);
			lyricEl.appendChild(textEl);
			candidate.noteEl.appendChild(lyricEl);
		}
	}

	const serialized = new XMLSerializer().serializeToString(doc);
	if (serialized.startsWith('<?xml')) {
		return serialized;
	}
	return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`;
}
