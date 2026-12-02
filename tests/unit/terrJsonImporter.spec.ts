/**
 * Pruebas unitarias para el importador de archivos JSON de Terr:
 * batería (percusión con fret MIDI, marcadores, silencios, automations.tempo, puntillos),
 * instrumento melódico con tuning, inferencia de nombre de archivo y rechazo de JSON inválido.
 */
import { describe, expect, it } from 'vitest';
import { importScoreFile } from '@/services/import/musicXmlImporter';
import { convertTerrJsonToMusicXml, MAX_TERR_JSON_BYTES } from '@/services/import/terrJsonImporter';

const SAMPLE_TERR_DRUMS = {
	name: 'electronic drum kit',
	instrument: 'Drums',
	instrumentId: 1024,
	measures: [
		{
			signature: [4, 4],
			marker: { text: 'Intro', width: 38 },
			rest: true,
			voices: [
				{
					rest: true,
					beats: [{ notes: [{ rest: true }], type: 1, rest: true, duration: [1, 1] }],
				},
			],
		},
		{
			marker: { text: 'Chorus', width: 52 },
			voices: [
				{
					beats: [
						{
							notes: [
								{ fret: 42, string: 0 },
								{ fret: 36, string: 1 },
							],
							type: 8,
							duration: [1, 8],
						},
						{ notes: [{ fret: 42, string: 0 }], type: 16, duration: [1, 16] },
						{ notes: [{ fret: 42, string: 0 }], type: 16, duration: [1, 16] },
						{
							notes: [
								{ fret: 42, string: 0 },
								{ fret: 38, string: 1 },
								{ fret: 39, string: 2 },
							],
							type: 8,
							duration: [1, 8],
						},
						{
							notes: [
								{ fret: 42, string: 0 },
								{ fret: 36, string: 1 },
							],
							type: 4,
							dotted: true,
							dots: 1,
							duration: [3, 8],
						},
						{ notes: [{ fret: 38, string: 1 }], type: 4, duration: [1, 4] },
					],
				},
			],
		},
	],
	automations: {
		tempo: [
			{ measure: 0, position: 0, bpm: 95 },
			{ measure: 1, position: 0, bpm: 110 },
		],
	},
	songId: 383833,
	partId: 6,
};

describe('Importador JSON de Terr', () => {
	it('convierte un JSON de batería de Terr a MusicXML válido con secciones, tempos y eventos de batería', async () => {
		const file = new File([JSON.stringify(SAMPLE_TERR_DRUMS)], 'P!nk - Just Give Me A Reason.json', {
			type: 'application/json',
		});

		const imported = await importScoreFile(file);
		expect(imported.sourceFormat).toBe('terr');
		expect(imported.scoreModel.artist).toBe('P!nk');
		expect(imported.scoreModel.title).toBe('Just Give Me A Reason');
		expect(imported.scoreModel.isPercussion).toBe(true);
		expect(imported.scoreModel.totalMeasures).toBe(2);
		expect(imported.scoreModel.baseBpm).toBe(95);
		expect(imported.scoreModel.tempoChanges).toEqual([
			{ measureNumber: 1, beat: 1, bpm: 95 },
			{ measureNumber: 2, beat: 1, bpm: 110 },
		]);
		expect(imported.scoreModel.sections).toEqual([
			{ name: 'Intro', startBar: 1, endBar: 1 },
			{ name: 'Chorus', startBar: 2, endBar: 2 },
		]);
		expect(imported.scoreModel.measures[0]?.isRest).toBe(true);
		expect(imported.scoreModel.measures[1]?.isRest).toBe(false);
		expect(imported.scoreModel.measures[1]?.events.length).toBeGreaterThanOrEqual(5);
		expect(imported.xmlContent).toContain('<sign>percussion</sign>');
		expect(imported.xmlContent).toContain('<notehead>x</notehead>');
	});

	it('convierte un JSON melódico de Terr con tuning a notas con pitch real', async () => {
		const guitarTrack = {
			name: 'Clean Guitar',
			instrument: 'Electric Guitar (clean)',
			tuning: [64, 59, 55, 50, 45, 40],
			measures: [
				{
					signature: [4, 4],
					voices: [
						{
							beats: [
								{ notes: [{ fret: 0, string: 0 }], type: 4, duration: [1, 4] },
								{ notes: [{ fret: 1, string: 1 }], type: 4, duration: [1, 4] },
								{ notes: [{ rest: true }], type: 2, rest: true, duration: [1, 2] },
							],
						},
					],
				},
			],
			automations: { tempo: [{ measure: 0, position: 0, bpm: 120 }] },
		};

		const file = new File([JSON.stringify(guitarTrack)], 'Arpegio.json', { type: 'application/json' });
		const imported = await importScoreFile(file);
		expect(imported.sourceFormat).toBe('terr');
		expect(imported.scoreModel.isPercussion).toBe(false);
		expect(imported.scoreModel.baseBpm).toBe(120);
		expect(imported.xmlContent).toContain('<step>E</step>');
		expect(imported.xmlContent).toContain('<octave>4</octave>');
	});

	it('rechaza archivos .json que no correspondan al formato de Terr', async () => {
		const invalidJson = new File([JSON.stringify({ hello: 'world' })], 'cualquiera.json', {
			type: 'application/json',
		});
		await expect(importScoreFile(invalidJson)).rejects.toThrow(/terr|measures/i);
	});

	it('rechaza entradas vacías, JSON malformado y archivos que excedan MAX_TERR_JSON_BYTES', () => {
		expect(() => convertTerrJsonToMusicXml('', 'vacio.json')).toThrow(/vací|JSON/i);
		expect(() => convertTerrJsonToMusicXml('   ', 'espacios.json')).toThrow(/vací|JSON/i);
		expect(() => convertTerrJsonToMusicXml('{ medidas: roto', 'malformado.json')).toThrow(/válido|dañado/i);

		const oversized = `${JSON.stringify(SAMPLE_TERR_DRUMS)}${' '.repeat(MAX_TERR_JSON_BYTES + 100)}`;
		expect(() => convertTerrJsonToMusicXml(oversized, 'enorme.json')).toThrow(/límite|tamaño|MB/i);
	});

	it('escapa caracteres XML especiales en título, artista, parte, marcador, texto y letra', () => {
		const payload = {
			title: 'Track & <One>',
			artist: 'Los "Carpinchos" & <Cía>',
			name: "Batería 'Pro' & <Kit>",
			instrument: 'Drums',
			instrumentId: 1024,
			measures: [
				{
					signature: [4, 4],
					marker: { text: 'Coro & <Final>' },
					voices: [
						{
							beats: [
								{
									text: { text: 'Nota & <Fuerte>' },
									notes: [
										{ fret: 36, string: 0 },
										{ fret: 42, string: 2 },
									],
									type: 4,
									duration: [1, 4],
								},
								{ notes: [{ fret: 38, string: 1 }], type: 4, duration: [1, 4] },
								{ notes: [{ fret: 42, string: 2 }], type: 4, duration: [1, 4] },
								{ notes: [{ fret: 46, string: 3 }], type: 4, duration: [1, 4] },
							],
						},
					],
				},
			],
			newLyrics: [{ line: 1, offset: 0, text: 'Sol-&-Mar <2>' }],
			automations: { tempo: [{ measure: 0, position: 0, bpm: 120 }] },
		};

		const xml = convertTerrJsonToMusicXml(JSON.stringify(payload), 'special.json');
		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		expect(doc.querySelector('parsererror')).toBeNull();
		expect(doc.querySelector('work-title')?.textContent).toBe('Track & <One>');
		expect(doc.querySelector('creator[type="composer"]')?.textContent).toBe('Los "Carpinchos" & <Cía>');
		expect(doc.querySelector('part-name')?.textContent).toBe("Batería 'Pro' & <Kit>");
		expect(doc.querySelector('rehearsal')?.textContent).toBe('Coro & <Final>');
		expect(doc.querySelector('words')?.textContent).toBe('Nota & <Fuerte>');
		const lyrics = Array.from(doc.querySelectorAll('lyric text')).map((el) => el.textContent);
		expect(lyrics).toEqual(['Sol', '&', 'Mar', '<2>']);
	});
});
