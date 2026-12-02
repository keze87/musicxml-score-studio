/**
 * Servicio de importación y validación de partituras MusicXML (.musicxml, .xml y .mxl).
 * Lee archivos reales del usuario, descomprime contenedores .mxl mediante JSZip,
 * valida la estructura XML y construye un MusicalScoreModel normalizado para la aplicación.
 */
import type JSZip from 'jszip';
import { mapUnpitchedDrumFromTable, resolveNotationProfile } from '@/domain/notation/notationProfiles';
import { convertLilypondToMusicXml } from '@/services/import/lilypondImporter';
import { convertTerrJsonToMusicXml } from '@/services/import/terrJsonImporter';
import {
	TICKS_PER_QUARTER,
	type DrumInstrumentCode,
	type ImportedScoreResult,
	type MeasureModel,
	type MusicalScoreModel,
	type ScoreSourceFormat,
	type SectionModel,
	type SubdivisionEvent,
	type TempoChangeModel,
	type TimeSignature,
} from '@/types/music';

const VALID_EXTENSIONS: Record<string, ScoreSourceFormat> = {
	musicxml: 'musicxml',
	xml: 'xml',
	mxl: 'mxl',
	json: 'terr',
	ly: 'lilypond',
};

/**
 * Calcula un hash determinístico de 64 bits (FNV-1a doble) en hexadecimal para detectar duplicados
 * sin depender de crypto.subtle en entornos no seguros (http local o tests).
 */
export function computeContentHash(content: string): string {
	let h1 = 0x811c9dc5;
	let h2 = 0x811c9dc5;
	for (let i = 0; i < content.length; i++) {
		const code = content.charCodeAt(i);
		h1 ^= code;
		h1 = Math.imul(h1, 0x01000193);
		h2 ^= code + (i & 0xff);
		h2 = Math.imul(h2, 0x01000193);
	}
	return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function getExtension(fileName: string): string {
	const parts = fileName.toLowerCase().trim().split('.');
	return parts.length > 1 ? (parts.pop() ?? '') : '';
}

function stripExtension(fileName: string): string {
	return fileName.replace(/\.[^.]+$/, '');
}

function getDirectChildrenByTag(parent: Element, tagName: string): Element[] {
	const result: Element[] = [];
	for (let i = 0; i < parent.children.length; i++) {
		const child = parent.children.item(i);
		if (child && child.tagName === tagName) {
			result.push(child);
		}
	}
	return result;
}

function getFirstDirectChildText(parent: Element, tagName: string): string | null {
	const match = getDirectChildrenByTag(parent, tagName)[0];
	return match?.textContent?.trim() ?? null;
}

interface PartInstrumentInfo {
	name: string;
	midiUnpitched?: number;
}

function parsePartInstruments(doc: Document, targetPartId: string | null): Map<string, PartInstrumentInfo> {
	const map = new Map<string, PartInstrumentInfo>();
	const scoreParts = Array.from(doc.querySelectorAll('part-list > score-part'));

	const readScorePart = (scorePart: Element) => {
		for (const si of scorePart.querySelectorAll('score-instrument')) {
			const id = si.getAttribute('id')?.trim();
			if (!id) continue;
			const name = si.querySelector('instrument-name')?.textContent?.trim() ?? '';
			const prev = map.get(id);
			map.set(id, { name: name || prev?.name || '', midiUnpitched: prev?.midiUnpitched });
		}
		for (const mi of scorePart.querySelectorAll('midi-instrument')) {
			const id = mi.getAttribute('id')?.trim();
			if (!id) continue;
			const midiRaw = Number(mi.querySelector('midi-unpitched')?.textContent?.trim() ?? '0');
			const midiUnpitched = Number.isFinite(midiRaw) && midiRaw > 0 ? midiRaw : undefined;
			const prev = map.get(id);
			map.set(id, { name: prev?.name ?? '', midiUnpitched: midiUnpitched ?? prev?.midiUnpitched });
		}
	};

	for (const sp of scoreParts) {
		if (!targetPartId || sp.getAttribute('id') !== targetPartId) {
			readScorePart(sp);
		}
	}
	if (targetPartId) {
		const target = scoreParts.find((sp) => sp.getAttribute('id') === targetPartId);
		if (target) readScorePart(target);
	}

	return map;
}

function mapUnpitchedNoteToDrum(
	noteEl: Element,
	instrumentsById: Map<string, PartInstrumentInfo>
): DrumInstrumentCode | null {
	const unpitched = noteEl.querySelector('unpitched');
	if (!unpitched) return null;

	const step = unpitched.querySelector('display-step')?.textContent?.trim().toUpperCase() ?? '';
	const octave = unpitched.querySelector('display-octave')?.textContent?.trim() ?? '0';
	const notehead = noteEl.querySelector('notehead')?.textContent?.trim().toLowerCase() ?? '';
	const instrumentId = noteEl.querySelector('instrument')?.getAttribute('id')?.trim() ?? '';
	const instInfo = instrumentId ? instrumentsById.get(instrumentId) : undefined;
	const instrumentHint = [instrumentId, instInfo?.name].filter(Boolean).join(' ');

	return mapUnpitchedDrumFromTable(step, octave, instrumentHint, {
		midiUnpitched: instInfo?.midiUnpitched,
		notehead,
	});
}

interface PlaybackExpansionResult {
	order?: number[];
	truncated: boolean;
}

/**
 * Expande el orden real de reproducción (1-based) respetando <repeat>, casillas <ending>
 * de uno o varios compases, y saltos D.C. / D.S. / To Coda / Fine.
 * Devuelve order = undefined si la obra es completamente lineal.
 */
function expandPlaybackOrder(measures: MeasureModel[]): PlaybackExpansionResult {
	const hasRepeatsOrJumps = measures.some(
		(m) =>
			m.repeatForward ||
			m.repeatBackwardCount ||
			(m.endingNumbers && m.endingNumbers.length > 0) ||
			m.daCapo ||
			m.dalSegno
	);
	if (!hasRepeatsOrJumps) {
		return { order: undefined, truncated: false };
	}

	const order: number[] = [];
	let idx = 0;
	let repeatStartIdx = 0;
	const passCounterByBar = new Map<number, number>();
	const maxSteps = Math.max(512, measures.length * 32);

	const segnoIdx = measures.findIndex((m) => m.segno);
	const codaIdx = measures.findIndex((m) => m.coda);
	let didJump = false;
	let inAfterJump = false;

	while (idx < measures.length && order.length < maxSteps) {
		const measure = measures[idx]!;
		if (measure.repeatForward && !inAfterJump) {
			repeatStartIdx = idx;
		}

		const currentPass = (passCounterByBar.get(repeatStartIdx) ?? 0) + 1;
		if (measure.endingNumbers && measure.endingNumbers.length > 0 && !measure.endingNumbers.includes(currentPass)) {
			// Saltamos esta casilla completa porque no corresponde a la pasada actual
			idx += 1;
			continue;
		}

		order.push(measure.number);

		if (inAfterJump && measure.fine) {
			return { order, truncated: false };
		}

		if (inAfterJump && measure.toCoda && codaIdx !== -1) {
			idx = codaIdx;
			inAfterJump = false;
			continue;
		}

		if (!inAfterJump && measure.repeatBackwardCount && measure.repeatBackwardCount > 1) {
			if (currentPass < measure.repeatBackwardCount) {
				passCounterByBar.set(repeatStartIdx, currentPass);
				idx = repeatStartIdx;
				continue;
			}
		}

		if (!didJump && measure.daCapo) {
			didJump = true;
			inAfterJump = true;
			passCounterByBar.clear();
			idx = 0;
			continue;
		}

		if (!didJump && measure.dalSegno && segnoIdx !== -1) {
			didJump = true;
			inAfterJump = true;
			passCounterByBar.clear();
			idx = segnoIdx;
			continue;
		}

		idx += 1;
	}

	const truncated = idx < measures.length && order.length >= maxSteps;
	return { order, truncated };
}

function parseCarphSectionsMetadata(doc: Document): SectionModel[] | null {
	const fields = doc.querySelectorAll('identification > miscellaneous > miscellaneous-field');
	for (const field of fields) {
		if (field.getAttribute('name') === 'carpincho-sections' && field.textContent) {
			try {
				const parsed = JSON.parse(field.textContent) as unknown;
				if (Array.isArray(parsed)) {
					return parsed.filter(
						(item): item is SectionModel =>
							typeof item === 'object' &&
							item !== null &&
							typeof (item as SectionModel).name === 'string' &&
							typeof (item as SectionModel).startBar === 'number' &&
							typeof (item as SectionModel).endBar === 'number'
					);
				}
			} catch {
				return null;
			}
		}
	}
	return null;
}

function detectRendererWarnings(doc: Document): string[] {
	const warnings = new Set<string>();
	if (doc.querySelector('grace')) {
		warnings.add('La partitura contiene notas de adorno (grace notes) cuya alineación temporal es aproximada.');
	}
	if (doc.querySelector('time-modification')) {
		warnings.add('La partitura incluye tresillos o grupos irregulares; verificá la calibración temporal.');
	}
	if (doc.querySelector('transpose')) {
		warnings.add('La partitura posee transposición de instrumento.');
	}
	if (doc.querySelector('score-timewise')) {
		warnings.add('El formato score-timewise tiene soporte limitado frente a score-partwise.');
	}
	return Array.from(warnings);
}

/**
 * Decodifica bytes XML detectando BOM UTF-8, UTF-16 LE, UTF-16 BE o heurística UTF-16 sin BOM.
 */
export function decodeXmlBytes(buffer: ArrayBuffer): string {
	const bytes = new Uint8Array(buffer);
	let encoding: 'utf-8' | 'utf-16le' | 'utf-16be' = 'utf-8';
	let offset = 0;

	if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
		encoding = 'utf-16le';
		offset = 2;
	} else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
		encoding = 'utf-16be';
		offset = 2;
	} else if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		encoding = 'utf-8';
		offset = 3;
	} else if (bytes.length >= 4) {
		// Heurística simple para UTF-16 sin BOM: presencia de bytes nulos en posiciones pares o impares
		let evenNulls = 0;
		let oddNulls = 0;
		const limit = Math.min(bytes.length, 64);
		for (let i = 0; i < limit; i++) {
			if (bytes[i] === 0) {
				if (i % 2 === 0) evenNulls += 1;
				else oddNulls += 1;
			}
		}
		if (oddNulls > evenNulls * 2 && oddNulls > 4) encoding = 'utf-16le';
		else if (evenNulls > oddNulls * 2 && evenNulls > 4) encoding = 'utf-16be';
	}

	const slice = offset > 0 ? bytes.subarray(offset) : bytes;
	const decoded = new TextDecoder(encoding).decode(slice);
	return decoded.replace(/^\uFEFF/, '');
}

/**
 * Extrae el contenido XML desde un contenedor .mxl comprimido siguiendo META-INF/container.xml.
 */
async function extractXmlFromMxl(buffer: ArrayBuffer): Promise<string> {
	const { default: JSZip } = await import('jszip');
	let zip: JSZip;
	try {
		zip = await JSZip.loadAsync(buffer);
	} catch {
		throw new Error('El archivo .mxl está corrupto o no es un paquete ZIP válido.');
	}

	let targetPath: string | null = null;
	const containerEntry = zip.file('META-INF/container.xml');
	if (containerEntry) {
		const containerBytes = await containerEntry.async('arraybuffer');
		const containerXml = decodeXmlBytes(containerBytes);
		const containerDoc = new DOMParser().parseFromString(containerXml, 'application/xml');
		const rootFiles = Array.from(containerDoc.querySelectorAll('rootfile'));

		const validCandidates = rootFiles
			.map((el) => ({
				path: el.getAttribute('full-path')?.trim() ?? '',
				mediaType: el.getAttribute('media-type')?.toLowerCase() ?? '',
			}))
			.filter((item) => item.path.length > 0 && Boolean(zip.file(item.path)));

		const preferred =
			validCandidates.find((c) => c.mediaType.includes('musicxml')) ??
			validCandidates.find((c) => c.path.toLowerCase().endsWith('.musicxml')) ??
			validCandidates.find((c) => c.path.toLowerCase().endsWith('.xml')) ??
			validCandidates.find((c) => c.mediaType.includes('xml'));

		targetPath = preferred?.path ?? null;
	}

	if (!targetPath || !zip.file(targetPath)) {
		const candidate = Object.keys(zip.files).find(
			(name) => !name.startsWith('META-INF/') && (name.endsWith('.musicxml') || name.endsWith('.xml'))
		);
		targetPath = candidate ?? null;
	}

	if (!targetPath || !zip.file(targetPath)) {
		throw new Error('El paquete .mxl no contiene ninguna partitura MusicXML reconocible.');
	}

	const scoreBytes = await zip.file(targetPath)!.async('arraybuffer');
	return decodeXmlBytes(scoreBytes);
}

interface MeasureJumpFlags {
	daCapo: boolean;
	dalSegno: boolean;
	segno: boolean;
	coda: boolean;
	toCoda: boolean;
	fine: boolean;
}

function applyDirectionJumpMarkers(el: Element, flags: MeasureJumpFlags): void {
	const sounds = el.tagName === 'sound' ? [el] : Array.from(el.querySelectorAll('sound'));
	for (const sound of sounds) {
		const dacapoAttr = sound.getAttribute('dacapo');
		if (dacapoAttr !== null && dacapoAttr.toLowerCase() !== 'no') flags.daCapo = true;
		if (sound.getAttribute('dalsegno')?.trim()) flags.dalSegno = true;
		if (sound.getAttribute('segno')?.trim()) flags.segno = true;
		if (sound.getAttribute('coda')?.trim()) flags.coda = true;
		if (sound.getAttribute('tocoda')?.trim()) flags.toCoda = true;
		const fineAttr = sound.getAttribute('fine');
		if (fineAttr !== null && fineAttr.toLowerCase() !== 'no') flags.fine = true;
	}

	if (el.querySelector('direction-type segno')) flags.segno = true;
	if (el.querySelector('direction-type coda')) flags.coda = true;

	for (const wordsEl of el.querySelectorAll('direction-type words')) {
		const text = wordsEl.textContent?.trim() ?? '';
		if (!text) continue;
		const isDc = /\b(?:d\.?\s*c\.?|da\s+capo)\b/i.test(text);
		const isDs = /\b(?:d\.?\s*s\.?|dal\s+segno)\b/i.test(text);
		if (isDc) flags.daCapo = true;
		if (isDs) flags.dalSegno = true;
		if (!isDc && !isDs) {
			if (/^\s*fine\s*[.!:]?\s*$/i.test(text)) flags.fine = true;
			else if (/^\s*(?:to|al)\s+coda\s*$/i.test(text)) flags.toCoda = true;
			else if (/^\s*coda\s*$/i.test(text)) flags.coda = true;
			else if (/^\s*segno\s*$/i.test(text)) flags.segno = true;
		}
	}
}

export interface ImportScoreOptions {
	partIndex?: number;
}

/**
 * Parsea una cadena MusicXML y construye el modelo musical de dominio junto con las advertencias.
 */
export async function importScoreFromXmlString(
	xmlContent: string,
	originalFileName: string,
	sourceFormat: ScoreSourceFormat,
	originalBytes?: ArrayBuffer,
	options: ImportScoreOptions = {}
): Promise<ImportedScoreResult> {
	const trimmed = xmlContent.trim();
	if (!trimmed.startsWith('<')) {
		throw new Error('El archivo seleccionado no contiene XML válido.');
	}

	const parser = new DOMParser();
	const doc = parser.parseFromString(trimmed, 'application/xml');
	const parserError = doc.querySelector('parsererror');
	if (parserError) {
		throw new Error('El archivo XML está malformado o corrupto.');
	}

	const root = doc.documentElement;
	if (!root || (root.nodeName !== 'score-partwise' && root.nodeName !== 'score-timewise')) {
		throw new Error('El XML no corresponde a una partitura MusicXML (<score-partwise>).');
	}

	// Validación estructural adicional: verificamos que los cierres básicos existan incluso en parsers permisivos.
	if (root.nodeName === 'score-partwise' && !trimmed.includes('</score-partwise>')) {
		throw new Error('El archivo XML está incompleto o corrupto (falta el cierre </score-partwise>).');
	}

	const parts = getDirectChildrenByTag(root, 'part');
	if (parts.length === 0) {
		throw new Error('La partitura MusicXML no contiene partes musicales (<part>).');
	}

	const selectedPartIndex =
		typeof options.partIndex === 'number' && options.partIndex >= 0 && options.partIndex < parts.length
			? options.partIndex
			: 0;
	const primaryPart = parts[selectedPartIndex]!;
	const measureEls = getDirectChildrenByTag(primaryPart, 'measure');
	if (measureEls.length === 0) {
		throw new Error('La partitura MusicXML no contiene compases.');
	}

	const instrumentsById = parsePartInstruments(doc, primaryPart.getAttribute('id'));

	// Metadatos generales (priorizando creator[type="composer"] y cayendo a "Artista - Título" del archivo)
	const baseFileName = stripExtension(originalFileName);
	const dashIdx = baseFileName.indexOf(' - ');
	const inferredFromName =
		dashIdx > 0
			? {
					artist: baseFileName.slice(0, dashIdx).trim(),
					title: baseFileName.slice(dashIdx + 3).trim(),
				}
			: { artist: undefined, title: baseFileName };

	const workTitle = doc.querySelector('work > work-title')?.textContent?.trim();
	const movementTitle = doc.querySelector('movement-title')?.textContent?.trim();
	const title = workTitle || movementTitle || inferredFromName.title || baseFileName;

	const creators = Array.from(doc.querySelectorAll('identification > creator'));
	const findCreator = (type?: string) =>
		creators
			.find((el) => (type ? el.getAttribute('type')?.toLowerCase() === type : !el.getAttribute('type')))
			?.textContent?.trim();

	const creator =
		findCreator('composer') ||
		findCreator('arranger') ||
		findCreator('lyricist') ||
		findCreator() ||
		creators[0]?.textContent?.trim();
	const artist = creator || inferredFromName.artist || 'Artista desconocido';

	const partNames = Array.from(doc.querySelectorAll('part-list > score-part > part-name'))
		.map((el) => el.textContent?.trim())
		.filter((name): name is string => Boolean(name));
	const instrument = partNames.length > 0 ? partNames.join(' · ') : 'Instrumento';

	const rendererWarnings = detectRendererWarnings(doc);
	if (parts.length > 1) {
		rendererWarnings.push(
			selectedPartIndex === 0
				? 'La partitura tiene múltiples partes; los eventos de sincronización rítmica se extraen de la primera parte.'
				: `La partitura tiene múltiples partes; se seleccionó la parte ${selectedPartIndex + 1} para eventos rítmicos.`
		);
	}

	let currentDivisions = 4;
	let currentTimeSignature: TimeSignature = { beats: 4, beatType: 4 };
	let currentBpm = 95;
	let foundInitialTempo = false;
	let isPercussion = false;
	let maxStavesInPrimary = 1;
	let unrecognizedPercussionCount = 0;
	let activeEndingNumbers: number[] | undefined;

	const tempoChanges: TempoChangeModel[] = [];
	const rehearsalTransitions: Array<{ name: string; startBar: number }> = [];
	const measures: MeasureModel[] = [];

	for (let idx = 0; idx < measureEls.length; idx++) {
		const measureEl = measureEls[idx]!;
		const measureNumber = idx + 1;
		const xmlMeasureNumber = measureEl.getAttribute('number')?.trim() || String(measureNumber);

		// Atributos musicales (compás, divisiones, claves, cantidad de pentagramas)
		const attributesEl = getDirectChildrenByTag(measureEl, 'attributes')[0];
		if (attributesEl) {
			const divText = getFirstDirectChildText(attributesEl, 'divisions');
			if (divText && Number(divText) > 0) {
				currentDivisions = Number(divText);
			}

			const stavesText = getFirstDirectChildText(attributesEl, 'staves');
			if (stavesText && Number(stavesText) > maxStavesInPrimary) {
				maxStavesInPrimary = Number(stavesText);
			}

			const timeEl = getDirectChildrenByTag(attributesEl, 'time')[0];
			if (timeEl) {
				const beats = Number(getFirstDirectChildText(timeEl, 'beats') ?? currentTimeSignature.beats);
				const beatType = Number(getFirstDirectChildText(timeEl, 'beat-type') ?? currentTimeSignature.beatType);
				if (beats > 0 && beatType > 0) {
					currentTimeSignature = { beats, beatType };
				}
			}

			const clefs = getDirectChildrenByTag(attributesEl, 'clef');
			for (const clef of clefs) {
				if (getFirstDirectChildText(clef, 'sign')?.toLowerCase() === 'percussion') {
					isPercussion = true;
				}
			}
		}

		// Direcciones de tempo, marcas de ensayo y saltos D.C. / D.S. / Coda / Fine
		let rehearsalMark: string | undefined;
		const jumpFlags: MeasureJumpFlags = {
			daCapo: false,
			dalSegno: false,
			segno: false,
			coda: false,
			toCoda: false,
			fine: false,
		};

		const directions = getDirectChildrenByTag(measureEl, 'direction');
		for (const dir of directions) {
			const reh = dir.querySelector('rehearsal')?.textContent?.trim();
			if (reh) {
				rehearsalMark = reh;
				rehearsalTransitions.push({ name: reh, startBar: measureNumber });
			}

			applyDirectionJumpMarkers(dir, jumpFlags);

			const soundTempo = Number(dir.querySelector('sound')?.getAttribute('tempo') ?? '0');
			const metronomeTempo = Number(dir.querySelector('metronome > per-minute')?.textContent?.trim() ?? '0');
			const detectedTempo = soundTempo > 0 ? soundTempo : metronomeTempo;
			if (detectedTempo > 0) {
				if (!foundInitialTempo || detectedTempo !== currentBpm) {
					tempoChanges.push({ measureNumber, beat: 1, bpm: detectedTempo });
					foundInitialTempo = true;
				}
				currentBpm = detectedTempo;
			}
		}

		for (const directSound of getDirectChildrenByTag(measureEl, 'sound')) {
			applyDirectionJumpMarkers(directSound, jumpFlags);
		}

		// Barra final, repeticiones (<repeat>) y casillas (<ending>) de uno o varios compases
		const isPickup = measureEl.getAttribute('implicit') === 'yes';
		const barlines = getDirectChildrenByTag(measureEl, 'barline');
		const isFinal = barlines.some(
			(bl) =>
				bl.getAttribute('location') === 'right' &&
				getFirstDirectChildText(bl, 'bar-style')?.includes('light-heavy')
		);

		let repeatForward = false;
		let repeatBackwardCount: number | undefined;
		let stopEndingAfterMeasure = false;

		for (const bl of barlines) {
			for (const rep of getDirectChildrenByTag(bl, 'repeat')) {
				const dir = rep.getAttribute('direction')?.toLowerCase();
				if (dir === 'forward') repeatForward = true;
				if (dir === 'backward') {
					const times = Number(rep.getAttribute('times') ?? '2');
					repeatBackwardCount = Number.isFinite(times) && times > 1 ? times : 2;
					stopEndingAfterMeasure = true;
				}
			}
			for (const end of getDirectChildrenByTag(bl, 'ending')) {
				const endType = end.getAttribute('type')?.toLowerCase();
				if (endType === 'start') {
					const rawNum = end.getAttribute('number') ?? '';
					const started = rawNum
						.split(',')
						.map((p) => Number(p.trim()))
						.filter((n) => Number.isFinite(n) && n > 0)
						.sort((a, b) => a - b);
					activeEndingNumbers = started.length > 0 ? started : undefined;
				} else if (endType === 'stop' || endType === 'discontinue') {
					stopEndingAfterMeasure = true;
				}
			}
		}

		const endingNumbers = activeEndingNumbers ? [...activeEndingNumbers] : undefined;
		if (stopEndingAfterMeasure) {
			activeEndingNumbers = undefined;
		}

		// Notas y eventos rítmicos dentro del compás con alta resolución (TICKS_PER_QUARTER = 240)
		const divScale = currentDivisions > 0 ? TICKS_PER_QUARTER / currentDivisions : 1;
		const eventsByTick = new Map<number, SubdivisionEvent>();
		let cursorDivisions = 0;
		let maxDivisionsInMeasure = 0;
		let lastStartDivisions = 0;
		let hasSoundingNotes = false;

		for (let cIdx = 0; cIdx < measureEl.children.length; cIdx++) {
			const child = measureEl.children.item(cIdx);
			if (!child) continue;

			if (child.tagName === 'backup') {
				const dur = Number(getFirstDirectChildText(child, 'duration') ?? '0');
				cursorDivisions = Math.max(0, cursorDivisions - dur);
				continue;
			}

			if (child.tagName === 'forward') {
				const dur = Number(getFirstDirectChildText(child, 'duration') ?? '0');
				cursorDivisions += dur;
				continue;
			}

			if (child.tagName !== 'note') continue;

			const isChord = Boolean(getDirectChildrenByTag(child, 'chord')[0]);
			const isRestNode = Boolean(getDirectChildrenByTag(child, 'rest')[0]);
			const isGrace = Boolean(getDirectChildrenByTag(child, 'grace')[0]);
			const dur = isGrace ? 0 : Number(getFirstDirectChildText(child, 'duration') ?? '0');

			const noteStartDivisions = isChord ? lastStartDivisions : cursorDivisions;
			if (!isChord) {
				lastStartDivisions = cursorDivisions;
				cursorDivisions += dur;
				if (cursorDivisions > maxDivisionsInMeasure) {
					maxDivisionsInMeasure = cursorDivisions;
				}
			}

			if (isRestNode) continue;

			hasSoundingNotes = true;
			if (child.querySelector('unpitched')) {
				isPercussion = true;
				const unpitchedDrum = mapUnpitchedNoteToDrum(child, instrumentsById);
				if (!unpitchedDrum) {
					unrecognizedPercussionCount += 1;
					continue;
				}

				const tick = Math.round(noteStartDivisions * divScale);
				const durationTicks = Math.max(1, Math.round(dur * divScale));
				const lyricText = child.querySelector('lyric > text')?.textContent?.trim();

				let event = eventsByTick.get(tick);
				if (!event) {
					event = {
						tick,
						durationTicks,
						hands: [],
						feet: [],
						lyric: lyricText,
					};
					eventsByTick.set(tick, event);
				}

				if (unpitchedDrum === 'bd' || unpitchedDrum === 'hh-pedal') {
					if (!event.feet.includes(unpitchedDrum)) event.feet.push(unpitchedDrum);
				} else if (!event.hands.includes(unpitchedDrum)) {
					event.hands.push(unpitchedDrum);
				}

				if (!event.lyric && lyricText) {
					event.lyric = lyricText;
				}
			}
		}

		// Verificamos si alguna otra parte (ej: part 2 en partituras multi-parte) tiene notas en este compás
		if (!hasSoundingNotes && parts.length > 1) {
			for (let p = 0; p < parts.length; p++) {
				if (p === selectedPartIndex) continue;
				const otherMeasure = getDirectChildrenByTag(parts[p]!, 'measure')[idx];
				if (otherMeasure) {
					const hasNotes = Array.from(otherMeasure.querySelectorAll('note')).some(
						(n) => !n.querySelector('rest')
					);
					if (hasNotes) {
						hasSoundingNotes = true;
						break;
					}
				}
			}
		}

		const sortedEvents = Array.from(eventsByTick.values()).sort((a, b) => a.tick - b.tick);

		const durationQuarters =
			isPickup && currentDivisions > 0 && maxDivisionsInMeasure > 0
				? maxDivisionsInMeasure / currentDivisions
				: undefined;

		measures.push({
			number: measureNumber,
			xmlMeasureNumber,
			timeSignature: { ...currentTimeSignature },
			bpm: currentBpm,
			rehearsalMark,
			isRest: !hasSoundingNotes,
			...(isPickup ? { isPickup: true } : {}),
			...(durationQuarters !== undefined ? { durationQuarters } : {}),
			...(repeatForward ? { repeatForward: true } : {}),
			...(repeatBackwardCount !== undefined ? { repeatBackwardCount } : {}),
			...(endingNumbers ? { endingNumbers } : {}),
			...(jumpFlags.daCapo ? { daCapo: true } : {}),
			...(jumpFlags.dalSegno ? { dalSegno: true } : {}),
			...(jumpFlags.segno ? { segno: true } : {}),
			...(jumpFlags.coda ? { coda: true } : {}),
			...(jumpFlags.toCoda ? { toCoda: true } : {}),
			...(jumpFlags.fine ? { fine: true } : {}),
			isFinal: isFinal || undefined,
			events: sortedEvents,
		});
	}

	if (!foundInitialTempo) {
		rendererWarnings.push('Tempo no indicado en la partitura (usando 95 BPM por defecto).');
	}
	if (unrecognizedPercussionCount > 0) {
		rendererWarnings.push(`${unrecognizedPercussionCount} notas de percusión no reconocidas.`);
	}

	if (tempoChanges.length === 0) {
		tempoChanges.push({ measureNumber: 1, beat: 1, bpm: currentBpm });
	}

	// Reconstrucción de secciones desde metadatos explícitos o desde marcas de ensayo
	const explicitSections = parseCarphSectionsMetadata(doc);
	let sections: SectionModel[];

	if (explicitSections && explicitSections.length > 0) {
		sections = explicitSections;
	} else if (rehearsalTransitions.length > 0) {
		sections = rehearsalTransitions.map((entry, idx) => {
			const nextStart = rehearsalTransitions[idx + 1]?.startBar ?? measures.length + 1;
			return {
				name: entry.name,
				startBar: entry.startBar,
				endBar: nextStart - 1,
			};
		});
		if (sections[0]!.startBar > 1) {
			sections.unshift({ name: 'Inicio', startBar: 1, endBar: sections[0]!.startBar - 1 });
		}
	} else {
		sections = [{ name: 'Partitura completa', startBar: 1, endBar: measures.length }];
	}

	// Asignamos el nombre de sección a cada compás para telemetría directa
	for (const measure of measures) {
		const sec = sections.find((s) => measure.number >= s.startBar && measure.number <= s.endBar);
		measure.sectionName = sec?.name ?? sections[0]?.name ?? 'Partitura';
	}

	// Contamos el total real de pentagramas entre todas las partes de la obra
	let totalStaves = maxStavesInPrimary;
	if (parts.length > 1) {
		totalStaves = parts.reduce((acc, part) => {
			const partStaves = Number(
				getDirectChildrenByTag(part, 'measure')[0]?.querySelector('attributes > staves')?.textContent ?? '1'
			);
			return acc + Math.max(1, partStaves);
		}, 0);
	}

	const baseBpm = tempoChanges[0]?.bpm ?? currentBpm;
	const firstTs = measures[0]?.timeSignature ?? { beats: 4, beatType: 4 };
	const expansion = expandPlaybackOrder(measures);
	if (expansion.truncated) {
		rendererWarnings.push(
			'El orden de reproducción con repeticiones superó el límite de seguridad y fue truncado.'
		);
	}
	const profile = resolveNotationProfile({ instrument, isPercussion });

	const scoreModel: MusicalScoreModel = {
		title,
		subtitle: `${instrument} · ${firstTs.beats}/${firstTs.beatType} · ${measures.length} compases`,
		artist,
		instrument,
		totalMeasures: measures.length,
		baseBpm,
		hasExplicitTempo: foundInitialTempo,
		ticksPerQuarter: TICKS_PER_QUARTER,
		timeSignature: firstTs,
		staffCount: totalStaves,
		isPercussion,
		sections,
		tempoChanges,
		measures,
		...(expansion.order ? { playbackOrder: expansion.order } : {}),
		notationProfileId: profile.id,
		rendererWarnings,
	};

	const rawBytes = originalBytes ?? new TextEncoder().encode(xmlContent).buffer;

	return {
		sourceFormat,
		xmlContent,
		originalFileName,
		originalFileBytes: rawBytes,
		contentHash: computeContentHash(trimmed),
		scoreModel,
	};
}

/**
 * Importa y valida un File seleccionado por el usuario (.musicxml, .xml, .mxl o .json de Terr).
 */
export async function importScoreFile(file: File): Promise<ImportedScoreResult> {
	const ext = getExtension(file.name);
	const sourceFormat = VALID_EXTENSIONS[ext];
	if (!sourceFormat) {
		throw new Error(
			`Formato no soportado (".${ext || 'desconocido'}"). Seleccioná un archivo .musicxml, .xml, .mxl, .json o .ly.`
		);
	}

	const buffer = await file.arrayBuffer();
	let xmlContent: string;
	let sourceContent: string | undefined;
	if (sourceFormat === 'mxl') {
		xmlContent = await extractXmlFromMxl(buffer);
	} else if (sourceFormat === 'terr') {
		const rawJson = decodeXmlBytes(buffer);
		sourceContent = rawJson;
		xmlContent = convertTerrJsonToMusicXml(rawJson, file.name);
	} else if (sourceFormat === 'lilypond') {
		const rawLy = decodeXmlBytes(buffer);
		sourceContent = rawLy;
		xmlContent = convertLilypondToMusicXml(rawLy, file.name);
	} else {
		xmlContent = decodeXmlBytes(buffer);
	}

	const result = await importScoreFromXmlString(xmlContent, file.name, sourceFormat, buffer);
	return sourceContent !== undefined ? { ...result, sourceContent } : result;
}
