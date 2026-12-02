/**
 * Registro extensible de perfiles de notación por instrumento y tabla declarativa
 * de mapeo de percusión MusicXML (unpitched) para desacoplar reglas instrumentales del parser.
 */
import type { DrumInstrumentCode } from '@/types/music';

export interface InstrumentProfileContext {
	instrument: string;
	isPercussion: boolean;
}

export interface LegendItem {
	symbol: string;
	label: string;
}

export interface LegendContext {
	instrument: string;
	staffCount: number;
	isPercussion: boolean;
}

export interface NotationProfile {
	id: string;
	label: string;
	defaultSubdivisionsPerBeat: number;
	supportsSynth?: boolean;
	synthDisabledReason?: string;
	shortcutHints?: string;
	getLegendItems?: (ctx: LegendContext) => LegendItem[];
	matchInstrument: (ctx: InstrumentProfileContext) => boolean;
}

export interface PercussionStaffPosition {
	step: string;
	octave: string;
	noteheads?: string[];
}

export interface PercussionMappingRule {
	code: DrumInstrumentCode;
	label?: string;
	legendSymbol?: string;
	midiNumbers?: number[];
	instrumentKeywords?: string[];
	positions?: PercussionStaffPosition[];
	steps: string[];
	octaves?: string[];
	noteheads?: string[];
}

export interface PercussionLookupOptions {
	midiUnpitched?: number;
	notehead?: string;
}

export const DEFAULT_PERCUSSION_RULES: PercussionMappingRule[] = [
	{
		code: 'bd',
		label: 'Bombo',
		legendSymbol: '● (1.er espacio)',
		midiNumbers: [35, 36],
		instrumentKeywords: ['bass drum', 'kick', 'bombo'],
		positions: [
			{ step: 'F', octave: '4', noteheads: [''] },
			{ step: 'E', octave: '4', noteheads: [''] },
		],
		steps: ['F', 'E'],
		octaves: ['4'],
	},
	{
		code: 'hh-pedal',
		label: 'Hi-Hat pedal',
		legendSymbol: '× (debajo del pentagrama)',
		midiNumbers: [44],
		instrumentKeywords: ['pedal hi-hat', 'pedal hihat', 'hi-hat pedal', 'hihat pedal', 'hh-pedal'],
		positions: [{ step: 'D', octave: '4', noteheads: ['x', ''] }],
		steps: ['D'],
		octaves: ['4'],
	},
	{
		code: 'hh-open',
		label: 'Hi-Hat abierto',
		legendSymbol: '⊗ (arriba)',
		midiNumbers: [46, 92],
		instrumentKeywords: ['open hi-hat', 'open hihat', 'hi-hat open', 'hihat open', 'hh-open'],
		positions: [
			{ step: 'G', octave: '5', noteheads: ['circle-x'] },
			{ step: 'A', octave: '5', noteheads: ['circle-x'] },
		],
		steps: ['G', 'A'],
		octaves: ['5'],
		noteheads: ['circle-x'],
	},
	{
		code: 'hh',
		label: 'Hi-Hat cerrado',
		legendSymbol: '× (arriba)',
		midiNumbers: [42, 93],
		instrumentKeywords: ['closed hi-hat', 'closed hihat', 'hi-hat', 'hihat', 'charles'],
		positions: [{ step: 'G', octave: '5', noteheads: ['x', ''] }],
		steps: ['G'],
		octaves: ['5'],
		noteheads: ['x', ''],
	},
	{
		code: 'crash',
		label: 'Crash',
		legendSymbol: '× (línea adicional sup.)',
		midiNumbers: [49, 52, 55, 57],
		instrumentKeywords: ['crash', 'china cymbal', 'splash'],
		positions: [
			{ step: 'A', octave: '5', noteheads: ['x'] },
			{ step: 'B', octave: '5', noteheads: ['x'] },
			{ step: 'C', octave: '6', noteheads: ['x'] },
		],
		steps: ['A', 'B'],
		octaves: ['5'],
		noteheads: ['x'],
	},
	{
		code: 'ride',
		label: 'Ride',
		legendSymbol: '× (5.ª línea)',
		midiNumbers: [51, 53, 59],
		instrumentKeywords: ['ride'],
		positions: [{ step: 'F', octave: '5', noteheads: ['x', 'circle-x', 'diamond'] }],
		steps: ['F'],
		octaves: ['5'],
		noteheads: ['x', 'circle-x', 'diamond'],
	},
	{
		code: 'sn',
		label: 'Redoblante',
		legendSymbol: '● (3.er espacio)',
		midiNumbers: [37, 38, 39, 40],
		instrumentKeywords: ['snare', 'caja', 'redoblante', 'side stick', 'sidestick', 'rimshot'],
		positions: [{ step: 'C', octave: '5', noteheads: ['x', ''] }],
		steps: ['C'],
		octaves: ['5'],
	},
	{
		code: 'tom-hi',
		label: 'Tom agudo',
		legendSymbol: '● (4.º espacio)',
		midiNumbers: [48, 50],
		instrumentKeywords: ['high tom', 'hi tom', 'hi-mid tom', 'high-mid tom', 'tom agudo'],
		positions: [{ step: 'E', octave: '5', noteheads: [''] }],
		steps: ['E'],
		octaves: ['5'],
	},
	{
		code: 'tom-mid',
		label: 'Tom medio',
		legendSymbol: '● (4.ª línea / B4)',
		midiNumbers: [45, 47],
		instrumentKeywords: ['low-mid tom', 'low mid tom', 'mid tom', 'low tom', 'tom medio'],
		positions: [
			{ step: 'D', octave: '5', noteheads: [''] },
			{ step: 'B', octave: '4', noteheads: [''] },
		],
		steps: ['D', 'B'],
		octaves: ['5', '4'],
	},
	{
		code: 'tom-lo',
		label: 'Tom de piso',
		legendSymbol: '● (2.º espacio / 2.ª línea)',
		midiNumbers: [41, 43],
		instrumentKeywords: ['floor tom', 'tom de piso', 'tom grave'],
		positions: [
			{ step: 'A', octave: '4', noteheads: [''] },
			{ step: 'G', octave: '4', noteheads: [''] },
		],
		steps: ['A', 'G'],
		octaves: ['4'],
	},
];

function extractGmMidiFromInstrumentId(hint: string): number | undefined {
	const match = /(?:^|[\s_-])(?:P\d+-)?I(\d{2})(?=$|[\s_-])/i.exec(hint);
	if (!match?.[1]) return undefined;
	const num = Number(match[1]);
	return Number.isFinite(num) && num >= 35 && num <= 99 ? num : undefined;
}

export function mapUnpitchedDrumFromTable(
	step: string,
	octave: string,
	instrumentIdHint: string,
	options: PercussionLookupOptions = {}
): DrumInstrumentCode | null {
	// 1. Prioridad máxima: número MIDI explícito o codificado en ID estilo GM (P1-I45, I49)
	const midiNumber = options.midiUnpitched ?? extractGmMidiFromInstrumentId(instrumentIdHint);
	if (midiNumber !== undefined) {
		for (const rule of DEFAULT_PERCUSSION_RULES) {
			if (rule.midiNumbers?.includes(midiNumber)) {
				return rule.code;
			}
		}
	}

	// 2. Segunda prioridad: palabras clave en ID / nombre del instrumento
	const hint = instrumentIdHint.toLowerCase();
	if (hint) {
		for (const rule of DEFAULT_PERCUSSION_RULES) {
			if (rule.instrumentKeywords?.some((kw) => hint.includes(kw))) {
				return rule.code;
			}
		}
	}

	// 3. Tercera prioridad: posición visual en el pentagrama + cabeza de nota
	const normStep = step.toUpperCase().trim();
	const normOctave = octave.trim();
	const normNotehead = (options.notehead ?? '').toLowerCase().trim();

	for (const rule of DEFAULT_PERCUSSION_RULES) {
		if (rule.positions) {
			const posMatch = rule.positions.some((pos) => {
				if (pos.step !== normStep || pos.octave !== normOctave) return false;
				if (!pos.noteheads) return true;
				return pos.noteheads.includes(normNotehead);
			});
			if (posMatch) return rule.code;
			continue;
		}

		// Soporte para reglas simplificadas agregadas en tiempo de ejecución
		const stepMatches = rule.steps.includes(normStep);
		const octaveMatches = !rule.octaves || rule.octaves.includes(normOctave);
		const noteheadMatches = !rule.noteheads || rule.noteheads.includes(normNotehead);
		if (stepMatches && octaveMatches && noteheadMatches) {
			return rule.code;
		}
	}

	return null;
}

const customProfiles: NotationProfile[] = [];

const BUILTIN_PROFILES: NotationProfile[] = [
	{
		id: 'drums-standard',
		label: 'Batería / Percusión estándar',
		defaultSubdivisionsPerBeat: 4,
		supportsSynth: true,
		shortcutHints:
			'Hacé clic sobre cualquier compás para saltar ahí, o usá Espacio para reproducir/pausar y M para el metrónomo.',
		getLegendItems: () =>
			DEFAULT_PERCUSSION_RULES.filter((rule) => rule.label && rule.legendSymbol).map((rule) => ({
				symbol: rule.legendSymbol!,
				label: rule.label!,
			})),
		matchInstrument: (ctx) => ctx.isPercussion || /bater[ií]a|drum|percus/i.test(ctx.instrument),
	},
	{
		id: 'melodic-standard',
		label: 'Instrumento melódico / armónico',
		defaultSubdivisionsPerBeat: 4,
		supportsSynth: false,
		synthDisabledReason: 'La síntesis de ensayo solo está disponible para perfiles de percusión.',
		shortcutHints: 'Hacé clic sobre cualquier compás para saltar ahí, o usá Espacio para reproducir/pausar.',
		getLegendItems: (ctx) => [
			{
				symbol: `${ctx.staffCount} pentagrama(s)`,
				label: ctx.instrument || 'Instrumento melódico',
			},
		],
		matchInstrument: () => true,
	},
];

export function registerNotationProfile(profile: NotationProfile): void {
	const idx = customProfiles.findIndex((p) => p.id === profile.id);
	if (idx !== -1) {
		customProfiles[idx] = profile;
	} else {
		customProfiles.unshift(profile);
	}
}

export function resolveNotationProfile(ctx: InstrumentProfileContext): NotationProfile {
	for (const profile of customProfiles) {
		if (profile.matchInstrument(ctx)) return profile;
	}
	for (const profile of BUILTIN_PROFILES) {
		if (profile.matchInstrument(ctx)) return profile;
	}
	return BUILTIN_PROFILES[BUILTIN_PROFILES.length - 1]!;
}

export function getNotationProfileById(id: string | undefined, fallbackCtx: InstrumentProfileContext): NotationProfile {
	if (id) {
		const foundCustom = customProfiles.find((p) => p.id === id);
		if (foundCustom) return foundCustom;
		const foundBuiltin = BUILTIN_PROFILES.find((p) => p.id === id);
		if (foundBuiltin) return foundBuiltin;
	}
	return resolveNotationProfile(fallbackCtx);
}
