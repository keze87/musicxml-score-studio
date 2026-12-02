/**
 * Pruebas TDD para la edición directa del código fuente (MusicXML o JSON de Terr) de una partitura.
 */
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { resetDatabaseForTests } from '@/services/persistence/db';
import { songRepository } from '@/services/persistence/songRepository';

const INITIAL_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Zamba del Carpincho</work-title></work>
  <identification><creator type="composer">Carpincho Ensemble</creator></identification>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>percussion</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="100"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

const TERR_JSON = {
	name: 'electronic drum kit',
	instrumentId: 1024,
	instrument: 'Drums',
	automations: { tempo: [{ measure: 0, position: 0, bpm: 95 }] },
	measures: [
		{
			signature: [4, 4],
			voices: [
				{
					beats: [{ type: 4, notes: [{ fret: 36 }] }],
				},
			],
		},
	],
};

describe('Edición de código fuente de partituras (XML / Terr JSON)', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('permite editar el MusicXML de una partitura y recalcula modelo y BPM', async () => {
		const store = useLibraryStore();
		await store.initialize();

		const file = new File([INITIAL_XML], 'zamba.musicxml', { type: 'application/xml' });
		const imported = await store.importSongFile(file);

		const editedXml = INITIAL_XML.replace('tempo="100"', 'tempo="128"');
		const updated = await store.updateScoreSource(imported.id, editedXml, 'xml');

		expect(updated.baseBpm).toBe(128);
		const reloaded = await store.loadFullSong(imported.id);
		expect(reloaded?.xmlContent).toContain('tempo="128"');
		expect(reloaded?.scoreModel.baseBpm).toBe(128);
	});

	it('conserva y permite editar el JSON original de Terr y regenera el MusicXML', async () => {
		const store = useLibraryStore();
		await store.initialize();

		const file = new File([JSON.stringify(TERR_JSON)], 'P!nk - Test.json', { type: 'application/json' });
		const imported = await store.importSongFile(file);

		const fullBefore = await store.loadFullSong(imported.id);
		expect(fullBefore?.sourceContent).toContain('"bpm":95');

		const modifiedJson = JSON.stringify({
			...TERR_JSON,
			automations: { tempo: [{ measure: 0, position: 0, bpm: 132 }] },
		});
		const updated = await store.updateScoreSource(imported.id, modifiedJson, 'terr');
		expect(updated.baseBpm).toBe(132);

		const fullAfter = await store.loadFullSong(imported.id);
		expect(fullAfter?.sourceContent).toContain('132');
		expect(fullAfter?.xmlContent).toContain('tempo="132"');
	});

	it('rechaza XML o JSON inválido sin sobrescribir la partitura guardada', async () => {
		const store = useLibraryStore();
		await store.initialize();

		const file = new File([INITIAL_XML], 'zamba.musicxml', { type: 'application/xml' });
		const imported = await store.importSongFile(file);

		await expect(songRepository.updateScoreSource(imported.id, '<roto', 'xml')).rejects.toThrow();

		const stillValid = await store.loadFullSong(imported.id);
		expect(stillValid?.baseBpm).toBe(100);
	});
});
