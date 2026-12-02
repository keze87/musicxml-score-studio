/**
 * Contratos de tipos del dominio musical, persistencia y sincronización de
 * Las Partituras del Carpincho.
 * Importar desde `@/types/music` en servicios, stores y componentes Vue.
 */

export type DrumInstrumentCode =
	'hh' | 'hh-open' | 'hh-pedal' | 'sn' | 'bd' | 'ride' | 'crash' | 'tom-hi' | 'tom-mid' | 'tom-lo';

export const TICKS_PER_QUARTER = 240;

export type ScoreSourceFormat = 'musicxml' | 'xml' | 'mxl' | 'terr' | 'lilypond';

export type PlaybackSourceMode = 'audio' | 'synth';

export type PlaybackStatus = 'stopped' | 'playing' | 'paused' | 'finished';

export type ThemePreference = 'system' | 'light' | 'dark';

export interface TimeSignature {
	beats: number;
	beatType: number;
}

export interface SubdivisionEvent {
	/** Posición en ticks de alta resolución (240 por negra) relativos al inicio del compás. */
	tick: number;
	/** Duración en ticks (240 = negra, 120 = corchea, 80 = tresillo de corchea, 60 = semicorchea). */
	durationTicks: number;
	/** Instrumentos de manos (plica hacia arriba) que suenan en este tick. */
	hands: DrumInstrumentCode[];
	/** Instrumentos de pies (plica hacia abajo) que suenan en este tick. */
	feet: DrumInstrumentCode[];
	/** Conteo rítmico opcional debajo del pentagrama (ej: "|1", "&", "a"). */
	lyric?: string;
}

export interface MeasureModel {
	/** Número de compás interno secuencial basado en 1 (incluye anacrusa como compás 1). */
	number: number;
	/** Atributo number original del XML (por ejemplo "0" para anacrusa o numeración desplazada). */
	xmlMeasureNumber?: string;
	timeSignature: TimeSignature;
	/** Tempo nominal vigente al inicio de este compás. */
	bpm: number;
	/** Nombre de la sección musical a la que pertenece el compás. */
	sectionName?: string;
	/** Marca de ensayo visible al comienzo del compás (ej: "Intro (×4)", "Estribillo"). */
	rehearsalMark?: string;
	/** Indica si el compás completo es silencio. */
	isRest: boolean;
	/** Indica si es un compás de anacrusa (implicit="yes"). */
	isPickup?: boolean;
	/** Duración real en negras cuando difiere de la métrica (por ejemplo en anacrusa). */
	durationQuarters?: number;
	/** Marca de inicio de repetición (<repeat direction="forward"/>). */
	repeatForward?: boolean;
	/** Cantidad de repeticiones al cerrar (<repeat direction="backward"/>). */
	repeatBackwardCount?: number;
	/** Números de casilla de repetición (<ending number="1,2"/>). */
	endingNumbers?: number[];
	/** Señal de salto Da Capo (<sound dacapo="yes"/> o texto D.C.). */
	daCapo?: boolean;
	/** Señal de salto Dal Segno (<sound dalsegno="..."/> o texto D.S.). */
	dalSegno?: boolean;
	/** Marca de Segno destino (<segno/> o <sound segno="..."/>). */
	segno?: boolean;
	/** Marca de Coda destino (<coda/> o <sound coda="..."/>). */
	coda?: boolean;
	/** Indicación de salto hacia la Coda tras el D.C./D.S. (<sound tocoda="..."/> o "To Coda"). */
	toCoda?: boolean;
	/** Marca de fin tras D.C./D.S. (<sound fine="yes"/> o "Fine"). */
	fine?: boolean;
	/** Indica si lleva barra final de obra. */
	isFinal?: boolean;
	/** Eventos rítmicos de percusión (cuando la partitura tiene información de batería). */
	events: SubdivisionEvent[];
	/** Grupos de unión de plicas superiores (en ticks). */
	beamsUp?: number[][];
	/** Grupos de unión de plicas inferiores (en ticks). */
	beamsDown?: number[][];
}

export interface SectionModel {
	name: string;
	startBar: number;
	endBar: number;
}

export interface TempoChangeModel {
	measureNumber: number;
	beat: number;
	bpm: number;
}

export interface MusicalScoreModel {
	title: string;
	subtitle: string;
	artist: string;
	instrument: string;
	totalMeasures: number;
	baseBpm: number;
	timeSignature: TimeSignature;
	staffCount: number;
	isPercussion: boolean;
	sections: SectionModel[];
	tempoChanges: TempoChangeModel[];
	measures: MeasureModel[];
	/** Orden expandido de reproducción (1-based) respetando repeticiones y casillas. */
	playbackOrder?: number[];
	/** Perfil de notación resuelto para el instrumento principal. */
	notationProfileId?: string;
	/** Indica si la partitura traía un tempo explícito; si es false, baseBpm es por defecto. */
	hasExplicitTempo?: boolean;
	/** Resolución rítmica usada en SubdivisionEvent.tick (por defecto TICKS_PER_QUARTER = 240). */
	ticksPerQuarter?: number;
	/** Advertencias sobre elementos MusicXML que podrían tener soporte parcial en el renderizador. */
	rendererWarnings: string[];
}

export interface SyncAnchor {
	id: string;
	/** Compás basado en 1. */
	measureNumber: number;
	/** Pulso dentro del compás basado en 1 (ej: 1 para el comienzo del compás). */
	beat: number;
	/** Instante real en segundos dentro de la grabación de audio. */
	audioTimeSeconds: number;
	label?: string;
}

export interface SyncConfiguration {
	/** Desplazamiento inicial en segundos antes de que arranque el compás 1 en la grabación. */
	initialOffsetSeconds: number;
	/** BPM real de referencia de la grabación (cuando difiere del tempo escrito). */
	referenceBpm: number;
	/** Factor de velocidad de reproducción (0.5 a 1.25). */
	playbackRate: number;
	/** Marcadores manuales para corregir variaciones de interpretación o cambios graduales. */
	anchors: SyncAnchor[];
}

export interface SongSummary {
	id: string;
	title: string;
	subtitle: string;
	artist: string;
	instrument: string;
	isPercussion: boolean;
	totalMeasures: number;
	baseBpm: number;
	timeSignature: TimeSignature;
	sourceFormat: ScoreSourceFormat;
	originalFileName: string;
	contentHash: string;
	syncConfig: SyncConfiguration;
	hasAudio: boolean;
	audioFileName?: string;
	audioFilePath?: string;
	audioDurationSeconds?: number;
	favorite: boolean;
	lastOpenedAt?: number;
	tags: string[];
	collectionIds: string[];
	createdAt: number;
	updatedAt: number;
}

export interface SongScoreFileRecord {
	songId: string;
	xmlContent: string;
	sourceContent?: string;
	originalFileBytes?: ArrayBuffer;
	updatedAt: number;
}

export interface SongScoreModelRecord {
	songId: string;
	model: MusicalScoreModel;
	updatedAt: number;
}

export interface SongRecord extends SongSummary {
	xmlContent: string;
	sourceContent?: string;
	originalFileBytes?: ArrayBuffer;
	scoreModel: MusicalScoreModel;
}

export interface CollectionRecord {
	id: string;
	name: string;
	order: number;
	createdAt: number;
}

export interface MetaRecord {
	key: string;
	value: unknown;
}

export interface StorageQuotaEstimate {
	usageBytes: number;
	quotaBytes: number;
	persisted: boolean | 'unknown';
	dbPath?: string;
	dbBytes?: number;
	audioBytes?: number;
	freeDiskBytes?: number;
}

export interface SongAudioRecord {
	songId: string;
	filePath?: string;
	fileName: string;
	mimeType: string;
	sizeBytes?: number;
	durationSeconds: number;
	audioBytes?: ArrayBuffer;
	updatedAt: number;
}

export interface MeasureTimeWindow {
	measureNumber: number;
	startSeconds: number;
	endSeconds: number;
	durationSeconds: number;
	bpm: number;
	beats: number;
	beatType: number;
}

export interface MusicalCursorPosition {
	measureNumber: number;
	/** Fracción normalizada [0..1) dentro del compás actual. */
	fractionInMeasure: number;
	/** Pulso basado en 1 dentro del compás (1..beats). */
	beat: number;
	/** Etiqueta legible del pulso y subdivisión (ej: "1", "1 &", "2 a"). */
	beatLabel: string;
	/** Subdivisión en ticks relativos al inicio del compás actual. */
	tickInMeasure: number;
	/** Sección musical actual. */
	sectionName: string;
	/** Tempo efectivo considerando referenceBpm y playbackRate. */
	effectiveBpm: number;
	/** Pasada actual sobre el compás visual (1..totalPasses) cuando hay repeticiones. */
	currentPass?: number;
	/** Cantidad total de veces que se ejecuta el compás actual en la obra. */
	totalPasses?: number;
	/** True cuando el audio aún está en el silencio/intro previo al initialOffsetSeconds. */
	isPreRoll: boolean;
	/** Indica si la posición está interpolada entre dos marcadores manuales o calculada linealmente. */
	confidence: 'anchored' | 'tempo-map';
}

export interface ImportedScoreResult {
	sourceFormat: ScoreSourceFormat;
	xmlContent: string;
	sourceContent?: string;
	originalFileName: string;
	originalFileBytes: ArrayBuffer;
	contentHash: string;
	scoreModel: MusicalScoreModel;
}
