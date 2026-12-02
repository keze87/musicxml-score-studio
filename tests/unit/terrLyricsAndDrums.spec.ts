/**
 * Pruebas TDD para fidelidad de batería de Terr (flams, textos, plicas, pedal HH)
 * e integración de letras separadas (`newLyrics`) sobre partituras instrumentales.
 */
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import {
	convertTerrJsonToMusicXml,
	extractTerrLyricsByMeasure,
	injectTerrLyricsIntoXml,
} from '@/services/import/terrJsonImporter';
import { resetDatabaseForTests } from '@/services/persistence/db';

const DRUMS_WITH_FLAM_AND_TEXT = {
	name: 'Phil Rudd | Drums',
	instrumentId: 1024,
	instrument: 'Drums',
	automations: { tempo: [{ measure: 0, position: 0, bpm: 94 }] },
	measures: [
		{
			signature: [4, 4],
			voices: [
				{
					beats: [
						{
							notes: [{ fret: 57 }, { fret: 36 }],
							text: { text: 'tight hi hat' },
							type: 8,
							duration: [1, 8],
							beamStart: true,
						},
						{ notes: [{ fret: 42 }], type: 8, duration: [1, 8], beamStop: true },
						{ notes: [{ fret: 38 }], graceNote: 'onBeat', type: 64, duration: [1, 64] },
						{ notes: [{ fret: 38 }], text: { text: 'flam' }, type: 4, duration: [1, 4] },
						{ notes: [{ fret: 44 }], type: 4, duration: [1, 4] },
						{
							notes: [{ fret: 46 }, { fret: 92 }, { fret: 93 }],
							text: { text: 'R' },
							type: 4,
							duration: [1, 4],
						},
					],
				},
			],
		},
	],
};

const VOCAL_TRACK_JSON = {
	name: 'Brian Johnson | Lead Vocals',
	instrumentId: 71,
	instrument: 'Clarinet',
	tuning: [64, 59, 55, 50, 45, 40],
	newLyrics: [
		{
			line: 1,
			offset: 1,
			text: "Back in black I hit the sack hang-in' a-round",
		},
	],
	measures: [
		{ rest: true, signature: [4, 4], voices: [{ rest: true, beats: [{ rest: true, type: 1, duration: [1, 1] }] }] },
		{
			voices: [
				{
					beats: [
						{ type: 16, duration: [1, 16], notes: [{ fret: 12, string: 0 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 12, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 12, string: 0 }] },
						{ type: 4, duration: [1, 4], notes: [{ fret: 12, string: 0, tie: true }] },
						{ type: 16, rest: true, duration: [1, 16], notes: [{ rest: true }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
						{ type: 16, duration: [1, 16], notes: [{ fret: 10, string: 0 }] },
					],
				},
			],
		},
	],
};

const DRUMS_TWO_MEASURES = {
	name: 'Phil Rudd | Drums',
	instrumentId: 1024,
	instrument: 'Drums',
	measures: [
		{
			signature: [4, 4],
			voices: [{ beats: [{ type: 4, duration: [1, 4], notes: [{ fret: 42 }] }] }],
		},
		{
			voices: [
				{
					beats: [
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }, { fret: 36 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }, { fret: 38 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }, { fret: 36 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }, { fret: 38 }] },
						{ type: 8, duration: [1, 8], notes: [{ fret: 42 }] },
					],
				},
			],
		},
	],
};

describe('Fidelidad de batería y letras separadas de Terr', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('emite grace notes sin duración, textos sobre notas, plicas abajo y pedal HH en D4', () => {
		const xml = convertTerrJsonToMusicXml(JSON.stringify(DRUMS_WITH_FLAM_AND_TEXT), 'Back in Black.json');

		expect(xml).toContain('<grace slash="yes"/>');
		expect(xml).toContain('<words>tight hi hat</words>');
		expect(xml).toContain('<words>flam</words>');
		expect(xml).toContain('<words>R</words>');
		expect(xml).toContain('<stem>up</stem>');
		expect(xml).toContain('<stem>down</stem>');
		expect(xml).toContain('<beam number="1">begin</beam>');
		expect(xml).toContain('<beam number="1">end</beam>');
		expect(xml).toContain('<backup>');
		expect(xml).toContain('<display-step>D</display-step>');
		expect(xml).toContain('<display-octave>4</display-octave>');
		expect(xml).toContain('<display-step>F</display-step>');

		// La grace note no debe tener <duration>
		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		const graceNote = Array.from(doc.querySelectorAll('note')).find((n) => n.querySelector('grace') !== null);
		expect(graceNote).toBeTruthy();
		expect(graceNote?.querySelector('duration')).toBeNull();
	});

	it('extrae sílabas de newLyrics alineadas por compás saltando silencios y notas ligadas', () => {
		const byMeasure = extractTerrLyricsByMeasure(JSON.stringify(VOCAL_TRACK_JSON));
		expect(byMeasure.has(1)).toBe(false);
		const m2 = byMeasure.get(2);
		expect(m2).toBeDefined();
		expect(m2?.map((t) => t.text)).toEqual([
			'Back',
			'in',
			'black',
			'I',
			'hit',
			'the',
			'sack',
			'hang',
			"in'",
			'a',
			'round',
		]);
		expect(m2?.find((t) => t.text === 'hang')?.syllabic).toBe('begin');
		expect(m2?.find((t) => t.text === "in'")?.syllabic).toBe('end');
	});

	it('inyecta la letra vocal sobre la partitura de batería y persiste en el store', async () => {
		const drumsXml = convertTerrJsonToMusicXml(JSON.stringify(DRUMS_TWO_MEASURES), 'Drums.json');
		const withLyricsXml = injectTerrLyricsIntoXml(drumsXml, JSON.stringify(VOCAL_TRACK_JSON));

		const doc = new DOMParser().parseFromString(withLyricsXml, 'application/xml');
		const measures = doc.querySelectorAll('measure');
		expect(measures[0]?.querySelectorAll('lyric').length).toBe(0);
		expect(measures[1]?.textContent).toContain('Back');
		expect(measures[1]?.textContent).toContain('sack');

		const store = useLibraryStore();
		await store.initialize();
		const drumsFile = new File([JSON.stringify(DRUMS_TWO_MEASURES)], 'ACDC - Back in Black.json', {
			type: 'application/json',
		});
		const saved = await store.importSongFile(drumsFile);
		await store.attachTerrLyrics(saved.id, JSON.stringify(VOCAL_TRACK_JSON));

		const reloaded = await store.loadFullSong(saved.id);
		expect(reloaded?.xmlContent).toContain('<lyric');
		expect(reloaded?.xmlContent).toContain('Back');
	});
});
