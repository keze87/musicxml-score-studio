/**
 * Motor puro de mapeo temporal entre el reloj real de audio (segundos) y la posición musical
 * (compás, pulso, subdivisión, sección, pasada).
 * Soporta playbackOrder expandido (repeticiones, casillas, D.C./D.S.), desplazamiento inicial,
 * tempo de referencia distinto del escrito, cambios de tempo, compases con distinta métrica
 * e interpolación lineal por tramos entre marcadores manuales, con caché por (scoreModel, syncConfig).
 */
import type {
	MeasureModel,
	MeasureTimeWindow,
	MusicalCursorPosition,
	MusicalScoreModel,
	SyncAnchor,
	SyncConfiguration,
} from '@/types/music';

const SUBDIVISION_LABELS = ['', ' e', ' &', ' a'] as const;

interface CalibratedSegment {
	nominalStart: number;
	nominalEnd: number;
	audioStart: number;
	audioEnd: number;
}

interface PassInfo {
	currentPass: number;
	totalPasses: number;
}

interface CachedTimeMapData {
	signature: string;
	sequence: MeasureModel[];
	nominalCumulative: number[];
	segments: CalibratedSegment[] | null;
	passInfoByStep: PassInfo[];
	firstStepByMeasure: Map<number, number>;
}

const timeMapCache = new WeakMap<MusicalScoreModel, CachedTimeMapData>();

function clamp(val: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, val));
}

function getExecutedMeasures(score: MusicalScoreModel): MeasureModel[] {
	if (!score.playbackOrder || score.playbackOrder.length === 0) {
		return score.measures;
	}

	const byNumber = new Map<number, MeasureModel>();
	for (const m of score.measures) {
		byNumber.set(m.number, m);
	}

	const expanded: MeasureModel[] = [];
	for (const num of score.playbackOrder) {
		const found = score.measures[num - 1]?.number === num ? score.measures[num - 1] : byNumber.get(num);
		if (found) expanded.push(found);
	}

	return expanded.length > 0 ? expanded : score.measures;
}

function getSectionForMeasure(
	score: MusicalScoreModel,
	measure: MeasureModel | undefined,
	measureNumber: number
): string {
	if (measure?.sectionName) return measure.sectionName;
	const byIndex = score.measures[measureNumber - 1];
	if (byIndex?.sectionName) return byIndex.sectionName;
	const sec = score.sections.find((s) => measureNumber >= s.startBar && measureNumber <= s.endBar);
	return sec?.name ?? score.sections[0]?.name ?? 'Partitura';
}

function buildConfigAndScoreSignature(score: MusicalScoreModel, config: SyncConfiguration): string {
	const anchorsKey = (config.anchors ?? [])
		.map((a) => `${a.id}:${a.measureNumber}:${a.beat}:${a.audioTimeSeconds}`)
		.join(',');
	const orderKey = score.playbackOrder
		? `${score.playbackOrder.length}:${score.playbackOrder[0] ?? ''}:${score.playbackOrder[score.playbackOrder.length - 1] ?? ''}`
		: 'lin';
	const measuresKey = score.measures
		.map(
			(m) =>
				`${m.number}/${m.bpm}/${m.timeSignature.beats}x${m.timeSignature.beatType}/${m.durationQuarters ?? ''}`
		)
		.join('|');
	return `${score.baseBpm}|${config.referenceBpm}|${config.initialOffsetSeconds}|${orderKey}|${anchorsKey}|${measuresKey}`;
}

/**
 * Calcula la duración nominal acumulada (en segundos) de la secuencia ejecutada de compases.
 */
export function buildNominalCumulativeSeconds(score: MusicalScoreModel, config: SyncConfiguration): number[] {
	return getOrBuildTimeMap(score, config).nominalCumulative;
}

function computeNominalCumulativeForSequence(
	sequence: MeasureModel[],
	score: MusicalScoreModel,
	config: SyncConfiguration
): number[] {
	const baseBpm = Math.max(1, score.baseBpm || 95);
	const referenceBpm = Math.max(1, config.referenceBpm || baseBpm);
	const tempoScale = baseBpm / referenceBpm;

	const cumulative: number[] = [0];
	let acc = 0;

	for (const measure of sequence) {
		const effectiveMeasureBpm = Math.max(1, measure.bpm || baseBpm) / tempoScale;
		// Ajustamos la duración de la negra según la figura del denominador (ej. 4 = negra, 8 = corchea).
		// Si es una anacrusa (isPickup), respetamos su duración real en negras (durationQuarters).
		const quarterDurationSeconds = 60 / effectiveMeasureBpm;
		const beatDurationSeconds = quarterDurationSeconds * (4 / Math.max(1, measure.timeSignature.beatType));
		const measureDuration =
			measure.isPickup && measure.durationQuarters && measure.durationQuarters > 0
				? quarterDurationSeconds * measure.durationQuarters
				: beatDurationSeconds * Math.max(1, measure.timeSignature.beats);

		acc += measureDuration;
		cumulative.push(acc);
	}

	return cumulative;
}

function nominalAtNormalizedPosition(normalizedPos: number, nominalCumulative: number[]): number {
	const totalBars = Math.max(1, nominalCumulative.length - 1);
	const clamped = clamp(normalizedPos, 0, totalBars);
	const idx = Math.min(totalBars - 1, Math.floor(clamped));
	const frac = clamped - idx;
	const start = nominalCumulative[idx] ?? 0;
	const end = nominalCumulative[idx + 1] ?? start;
	return start + frac * (end - start);
}

function normalizedPositionFromNominal(nominalSeconds: number, nominalCumulative: number[]): number {
	const totalBars = Math.max(1, nominalCumulative.length - 1);
	const maxNominal = nominalCumulative[totalBars] ?? 0;
	if (nominalSeconds <= 0) return 0;
	if (nominalSeconds >= maxNominal) return totalBars;

	// Búsqueda binaria sobre la tabla acumulativa creciente
	let lo = 0;
	let hi = totalBars - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		const s = nominalCumulative[mid] ?? 0;
		const e = nominalCumulative[mid + 1] ?? s;
		if (nominalSeconds >= s && nominalSeconds <= e) {
			const span = Math.max(1e-9, e - s);
			return mid + (nominalSeconds - s) / span;
		}
		if (nominalSeconds < s) {
			hi = mid - 1;
		} else {
			lo = mid + 1;
		}
	}

	return 0;
}

function buildAnchoredSegments(
	sequence: MeasureModel[],
	firstStepByMeasure: Map<number, number>,
	config: SyncConfiguration,
	nominalCumulative: number[]
): CalibratedSegment[] | null {
	if (!config.anchors || config.anchors.length < 2 || sequence.length === 0) {
		return null;
	}

	// Opción 2: SyncAnchor queda atado al compás visual (su primera aparición en playbackOrder)
	const sortedAnchors: Array<{ anchor: SyncAnchor; nominal: number }> = config.anchors
		.map((anchor) => {
			const stepIdx =
				firstStepByMeasure.get(anchor.measureNumber) ?? clamp(anchor.measureNumber - 1, 0, sequence.length - 1);
			const measure = sequence[stepIdx];
			const beats = measure?.timeSignature.beats ?? 4;
			const fraction = clamp((anchor.beat - 1) / Math.max(1, beats), 0, 0.9999);
			return {
				anchor,
				nominal: nominalAtNormalizedPosition(stepIdx + fraction, nominalCumulative),
			};
		})
		.sort((a, b) => a.nominal - b.nominal);

	const monotonic: Array<{ audio: number; nominal: number }> = [];
	for (const entry of sortedAnchors) {
		const prev = monotonic[monotonic.length - 1];
		if (!prev || (entry.nominal > prev.nominal + 1e-6 && entry.anchor.audioTimeSeconds > prev.audio + 1e-6)) {
			monotonic.push({ audio: entry.anchor.audioTimeSeconds, nominal: entry.nominal });
		}
	}

	if (monotonic.length < 2) {
		return null;
	}

	const segments: CalibratedSegment[] = [];
	for (let i = 0; i < monotonic.length - 1; i++) {
		const a = monotonic[i]!;
		const b = monotonic[i + 1]!;
		segments.push({
			nominalStart: a.nominal,
			nominalEnd: b.nominal,
			audioStart: a.audio,
			audioEnd: b.audio,
		});
	}

	return segments;
}

function getOrBuildTimeMap(score: MusicalScoreModel, config: SyncConfiguration): CachedTimeMapData {
	const signature = buildConfigAndScoreSignature(score, config);
	const cached = timeMapCache.get(score);
	if (cached && cached.signature === signature) {
		return cached;
	}

	const sequence = getExecutedMeasures(score);
	const totalOccurrences = new Map<number, number>();
	for (const m of sequence) {
		totalOccurrences.set(m.number, (totalOccurrences.get(m.number) ?? 0) + 1);
	}

	const seenCount = new Map<number, number>();
	const passInfoByStep: PassInfo[] = [];
	const firstStepByMeasure = new Map<number, number>();

	for (let i = 0; i < sequence.length; i++) {
		const m = sequence[i]!;
		if (!firstStepByMeasure.has(m.number)) {
			firstStepByMeasure.set(m.number, i);
		}
		const pass = (seenCount.get(m.number) ?? 0) + 1;
		seenCount.set(m.number, pass);
		passInfoByStep.push({
			currentPass: pass,
			totalPasses: totalOccurrences.get(m.number) ?? 1,
		});
	}

	const nominalCumulative = computeNominalCumulativeForSequence(sequence, score, config);
	const segments = buildAnchoredSegments(sequence, firstStepByMeasure, config, nominalCumulative);

	const built: CachedTimeMapData = {
		signature,
		sequence,
		nominalCumulative,
		segments,
		passInfoByStep,
		firstStepByMeasure,
	};
	timeMapCache.set(score, built);
	return built;
}

function nominalToAudioSeconds(
	targetNominal: number,
	config: SyncConfiguration,
	segments: CalibratedSegment[] | null
): number {
	if (!segments) {
		return Math.max(0, config.initialOffsetSeconds + targetNominal);
	}

	const firstSeg = segments[0]!;
	if (targetNominal <= firstSeg.nominalStart) {
		const slope =
			(firstSeg.audioEnd - firstSeg.audioStart) / Math.max(1e-9, firstSeg.nominalEnd - firstSeg.nominalStart);
		return Math.max(0, firstSeg.audioStart - (firstSeg.nominalStart - targetNominal) * slope);
	}

	for (const seg of segments) {
		if (targetNominal <= seg.nominalEnd) {
			const ratio = (targetNominal - seg.nominalStart) / Math.max(1e-9, seg.nominalEnd - seg.nominalStart);
			return seg.audioStart + ratio * (seg.audioEnd - seg.audioStart);
		}
	}

	const lastSeg = segments[segments.length - 1]!;
	const tailSlope =
		(lastSeg.audioEnd - lastSeg.audioStart) / Math.max(1e-9, lastSeg.nominalEnd - lastSeg.nominalStart);
	return Math.max(0, lastSeg.audioEnd + (targetNominal - lastSeg.nominalEnd) * tailSlope);
}

/**
 * Genera la tabla de ventanas temporales [startSeconds, endSeconds] siguiendo el orden ejecutado de la obra.
 */
export function buildMeasureTimeTable(score: MusicalScoreModel, config: SyncConfiguration): MeasureTimeWindow[] {
	const mapData = getOrBuildTimeMap(score, config);
	const windows: MeasureTimeWindow[] = [];

	for (let i = 0; i < mapData.sequence.length; i++) {
		const measure = mapData.sequence[i]!;
		const startNominal = mapData.nominalCumulative[i] ?? 0;
		const endNominal = mapData.nominalCumulative[i + 1] ?? startNominal;
		const startSeconds = nominalToAudioSeconds(startNominal, config, mapData.segments);
		const endSeconds = nominalToAudioSeconds(endNominal, config, mapData.segments);

		windows.push({
			measureNumber: measure.number,
			startSeconds,
			endSeconds,
			durationSeconds: Math.max(0.01, endSeconds - startSeconds),
			bpm: measure.bpm,
			beats: measure.timeSignature.beats,
			beatType: measure.timeSignature.beatType,
		});
	}

	return windows;
}

/**
 * Convierte una posición musical (compás visual 1..N y fracción [0..1] dentro del compás)
 * al instante exacto en segundos del archivo de audio real.
 * Si se solicita el final del último compás (fractionInMeasure >= 1), devuelve la duración ejecutada total.
 */
export function musicalPositionToAudioTime(
	measureNumber: number,
	fractionInMeasure: number,
	score: MusicalScoreModel,
	config: SyncConfiguration
): number {
	const mapData = getOrBuildTimeMap(score, config);
	if (mapData.sequence.length === 0) return Math.max(0, config.initialOffsetSeconds);

	const clampedFrac = clamp(fractionInMeasure, 0, 1);
	let targetNormalized: number;

	if (measureNumber >= score.totalMeasures && clampedFrac >= 1) {
		targetNormalized = mapData.sequence.length;
	} else {
		const clampedMeasure = clamp(measureNumber, 1, Math.max(1, score.measures.length));
		const stepIdx =
			mapData.firstStepByMeasure.get(clampedMeasure) ?? clamp(clampedMeasure - 1, 0, mapData.sequence.length - 1);
		targetNormalized = stepIdx + clampedFrac;
	}

	const targetNominal = nominalAtNormalizedPosition(targetNormalized, mapData.nominalCumulative);
	return nominalToAudioSeconds(targetNominal, config, mapData.segments);
}

/**
 * Convierte el instante actual de reproducción del audio (en segundos)
 * a la posición musical exacta (incluyendo compás visual y pasada actual) para el cursor y la telemetría.
 */
export function audioTimeToMusicalPosition(
	audioSeconds: number,
	score: MusicalScoreModel,
	config: SyncConfiguration
): MusicalCursorPosition {
	const mapData = getOrBuildTimeMap(score, config);
	if (mapData.sequence.length === 0) {
		return {
			measureNumber: 1,
			fractionInMeasure: 0,
			beat: 1,
			beatLabel: '1',
			tickInMeasure: 0,
			sectionName: 'Partitura',
			effectiveBpm: Math.round((config.referenceBpm || 95) * config.playbackRate),
			currentPass: 1,
			totalPasses: 1,
			isPreRoll: false,
			confidence: 'tempo-map',
		};
	}

	const { nominalCumulative, segments, sequence, passInfoByStep } = mapData;
	const firstAnchorAudio = segments ? segments[0]!.audioStart : config.initialOffsetSeconds;
	const isPreRoll = audioSeconds < firstAnchorAudio - 1e-4 && (!segments || segments[0]!.nominalStart === 0);

	let nominalSeconds: number;
	let confidence: 'anchored' | 'tempo-map' = 'tempo-map';

	if (!segments) {
		nominalSeconds = Math.max(0, audioSeconds - config.initialOffsetSeconds);
	} else {
		confidence = 'anchored';
		const firstSeg = segments[0]!;
		const lastSeg = segments[segments.length - 1]!;

		if (audioSeconds <= firstSeg.audioStart) {
			const invSlope =
				(firstSeg.nominalEnd - firstSeg.nominalStart) / Math.max(1e-9, firstSeg.audioEnd - firstSeg.audioStart);
			nominalSeconds = Math.max(0, firstSeg.nominalStart - (firstSeg.audioStart - audioSeconds) * invSlope);
		} else if (audioSeconds >= lastSeg.audioEnd) {
			const invSlope =
				(lastSeg.nominalEnd - lastSeg.nominalStart) / Math.max(1e-9, lastSeg.audioEnd - lastSeg.audioStart);
			nominalSeconds = lastSeg.nominalEnd + (audioSeconds - lastSeg.audioEnd) * invSlope;
		} else {
			const matchingSeg =
				segments.find((seg) => audioSeconds >= seg.audioStart && audioSeconds <= seg.audioEnd) ?? lastSeg;
			const ratio =
				(audioSeconds - matchingSeg.audioStart) / Math.max(1e-9, matchingSeg.audioEnd - matchingSeg.audioStart);
			nominalSeconds = matchingSeg.nominalStart + ratio * (matchingSeg.nominalEnd - matchingSeg.nominalStart);
		}
	}

	const maxNominal = nominalCumulative[nominalCumulative.length - 1] ?? 0;
	const clampedNominal = clamp(nominalSeconds, 0, Math.max(0, maxNominal - 1e-6));
	const normalizedPos = normalizedPositionFromNominal(clampedNominal, nominalCumulative);

	const stepIndex = clamp(Math.floor(normalizedPos), 0, sequence.length - 1);
	const measure = sequence[stepIndex]!;
	const passInfo = passInfoByStep[stepIndex] ?? { currentPass: 1, totalPasses: 1 };
	const fractionInMeasure = clamp(normalizedPos - stepIndex, 0, 0.9999);

	const beats = Math.max(1, measure.timeSignature.beats);
	const beatType = Math.max(1, measure.timeSignature.beatType);
	const ticksPerQuarter = score.ticksPerQuarter ?? 4;
	const ticksPerBeat = Math.max(1, Math.round(ticksPerQuarter * (4 / beatType)));
	const totalQuartersInMeasure =
		measure.isPickup && measure.durationQuarters && measure.durationQuarters > 0
			? measure.durationQuarters
			: beats * (4 / beatType);
	const ticksPerMeasure = Math.max(1, Math.round(totalQuartersInMeasure * ticksPerQuarter));

	const rawTick = clamp(Math.floor(fractionInMeasure * ticksPerMeasure + 1e-6), 0, ticksPerMeasure - 1);
	const beat = clamp(Math.floor(rawTick / ticksPerBeat) + 1, 1, beats);
	const subIndex = clamp(Math.floor(((rawTick % ticksPerBeat) / ticksPerBeat) * 4), 0, 3);
	const subLabel = SUBDIVISION_LABELS[subIndex] ?? '';
	const beatLabel = `${beat}${subLabel}`;

	const baseBpm = Math.max(1, score.baseBpm || 95);
	const refBpm = Math.max(1, config.referenceBpm || baseBpm);
	const measureScaledBpm = (measure.bpm / baseBpm) * refBpm;
	const effectiveBpm = Math.round(measureScaledBpm * config.playbackRate);

	return {
		measureNumber: measure.number,
		fractionInMeasure,
		beat,
		beatLabel,
		tickInMeasure: rawTick,
		sectionName: getSectionForMeasure(score, measure, measure.number),
		effectiveBpm,
		currentPass: passInfo.currentPass,
		totalPasses: passInfo.totalPasses,
		isPreRoll,
		confidence,
	};
}
