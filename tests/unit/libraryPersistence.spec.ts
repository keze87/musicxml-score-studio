/**
 * Pruebas de integración para la biblioteca y persistencia local-first con Dexie sobre IndexedDB.
 * Verifican sembrado inicial, importación múltiple, metadatos, audio real, eliminación y persistencia.
 */
import JSZip from 'jszip';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { DEFAULT_LIBRARY_FILTERS, filterAndSortSongs } from '@/domain/library/libraryFilters';
import { resetDatabaseForTests } from '@/services/persistence/db';
import { songRepository } from '@/services/persistence/songRepository';
import type { SongRecord } from '@/types/music';

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Chacarera del Carpincho</work-title></work>
  <identification><creator type="composer">Carpincho Ensemble</creator></identification>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>percussion</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="104"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

describe('Biblioteca y persistencia SQLite', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('inicia limpia sin partituras embebidas y persiste partituras importadas al recargar', async () => {
		const store = useLibraryStore();
		await store.initialize();
		expect(store.songs).toHaveLength(0);

		const file = new File([SAMPLE_XML], 'chacarera.musicxml', { type: 'application/xml' });
		const imported = await store.importSongFile(file);
		expect('xmlContent' in imported).toBe(false);
		expect('scoreModel' in imported).toBe(false);

		const full = await store.loadFullSong(imported.id);
		expect(full?.xmlContent).toContain('Chacarera del Carpincho');

		// Simulamos recarga completa del store en Pinia verificando persistencia en SQLite
		setActivePinia(createPinia());
		const reloadedStore = useLibraryStore();
		await reloadedStore.initialize();
		expect(reloadedStore.songs).toHaveLength(1);
		expect(reloadedStore.songs[0]?.id).toBe(imported.id);
	});

	it('permite importar MusicXML/MXL, prevenir duplicados, editar metadatos, asociar audio y eliminar', async () => {
		const store = useLibraryStore();
		await store.initialize();

		// Importación desde .mxl
		const zip = new JSZip();
		zip.file('chacarera.musicxml', SAMPLE_XML);
		const mxlBytes = await zip.generateAsync({ type: 'arraybuffer' });
		const mxlFile = new File([mxlBytes], 'chacarera.mxl', { type: 'application/vnd.recordare.musicxml' });

		const imported = await store.importSongFile(mxlFile);
		expect(imported.title).toBe('Chacarera del Carpincho');
		expect(store.songs).toHaveLength(1);

		// Protección contra importaciones duplicadas del mismo contenido
		const duplicateFile = new File([SAMPLE_XML], 'chacarera-copia.musicxml', { type: 'application/xml' });
		await expect(store.importSongFile(duplicateFile)).rejects.toThrow(/duplicada|ya existe/i);

		// Edición de metadatos (incluyendo limpiar subtítulo vacío)
		await store.updateSongMetadata(imported.id, {
			title: 'Chacarera Remasterizada',
			artist: 'Los Carpinchos',
			subtitle: 'Ensayo en vivo',
			instrument: 'Percusión',
		});
		expect(store.getSongById(imported.id)?.title).toBe('Chacarera Remasterizada');
		expect(store.getSongById(imported.id)?.subtitle).toBe('Ensayo en vivo');

		await store.updateSongMetadata(imported.id, {
			title: 'Chacarera Remasterizada',
			artist: 'Los Carpinchos',
			subtitle: '',
			instrument: 'Percusión',
		});
		expect(store.getSongById(imported.id)?.subtitle).toBe('');

		// Asociación y reemplazo de audio real
		const audio1 = new File([new Uint8Array([82, 73, 70, 70])], 'toma1.wav', { type: 'audio/wav' });
		await store.attachAudioFile(imported.id, audio1, 125.4);
		let audioRecord = await store.getAudioForSong(imported.id);
		expect(audioRecord?.fileName).toBe('toma1.wav');
		expect(audioRecord?.durationSeconds).toBeCloseTo(125.4, 2);

		const audio2 = new File([new Uint8Array([82, 73, 70, 70, 0, 1])], 'toma2.mp3', { type: 'audio/mpeg' });
		await store.attachAudioFile(imported.id, audio2, 130.0);
		audioRecord = await store.getAudioForSong(imported.id);
		expect(audioRecord?.fileName).toBe('toma2.mp3');
		expect(store.getSongById(imported.id)?.hasAudio).toBe(true);

		// Reemplazo de partitura rechazando hash duplicado de otra canción
		const otherXml = SAMPLE_XML.replace('Chacarera del Carpincho', 'Zamba del Carpincho');
		const otherFile = new File([otherXml], 'zamba.musicxml', { type: 'application/xml' });
		const otherSong = await store.importSongFile(otherFile);
		await expect(store.replaceSongScore(imported.id, otherFile)).rejects.toThrow(/duplicada|ya existe/i);

		// Reemplazo de partitura manteniendo la canción y actualizando resumen
		const updatedXml = SAMPLE_XML.replace('tempo="104"', 'tempo="120"');
		const replacementFile = new File([updatedXml], 'chacarera-v2.musicxml', { type: 'application/xml' });
		await store.replaceSongScore(imported.id, replacementFile);
		expect(store.getSongById(imported.id)?.baseBpm).toBe(120);

		// Eliminación borrando canción y audio asociado
		await store.deleteSong(imported.id);
		await store.deleteSong(otherSong.id);
		expect(store.getSongById(imported.id)).toBeUndefined();
		expect(await store.getAudioForSong(imported.id)).toBeUndefined();
		expect(await store.loadFullSong(imported.id)).toBeUndefined();
	});

	it('carga 500 partituras en memoria como resúmenes livianos sin xmlContent ni compases', async () => {
		const now = Date.now();
		for (let index = 0; index < 500; index += 1) {
			const id = `bulk-song-${index}`;
			const record: SongRecord = {
				id,
				title: `Partitura ${index}`,
				artist: `Artista ${index % 20}`,
				subtitle: '',
				instrument: 'Batería',
				isPercussion: true,
				totalMeasures: 32,
				baseBpm: 110,
				timeSignature: { beats: 4, beatType: 4 },
				sourceFormat: 'musicxml',
				originalFileName: `partitura-${index}.musicxml`,
				contentHash: `bulk-hash-${index}`,
				createdAt: now,
				updatedAt: now,
				hasAudio: false,
				favorite: false,
				tags: [],
				collectionIds: [],
				syncConfig: {
					initialOffsetSeconds: 0,
					referenceBpm: 110,
					playbackRate: 1,
					anchors: [],
				},
				xmlContent: SAMPLE_XML,
				scoreModel: {
					title: `Partitura ${index}`,
					subtitle: '',
					artist: `Artista ${index % 20}`,
					instrument: 'Batería',
					isPercussion: true,
					staffCount: 1,
					baseBpm: 110,
					timeSignature: { beats: 4, beatType: 4 },
					totalMeasures: 32,
					sections: [],
					tempoChanges: [],
					rendererWarnings: [],
					measures: [],
				},
			};
			await songRepository.saveFullSongRecord(record);
		}

		const store = useLibraryStore();
		const tInit0 = performance.now();
		await store.initialize();
		const initMs = performance.now() - tInit0;

		const tFilter0 = performance.now();
		const filtered = filterAndSortSongs(store.songs, {
			...DEFAULT_LIBRARY_FILTERS,
			query: 'Artista 7',
			sortBy: 'title',
			sortDir: 'asc',
		});
		const filterMs = performance.now() - tFilter0;

		expect(store.songs.length).toBeGreaterThanOrEqual(500);
		expect(filtered.length).toBe(25);
		const sample = store.songs.find((s) => s.id === 'bulk-song-250');
		expect(sample).toBeDefined();
		expect(sample?.totalMeasures).toBe(32);
		expect('xmlContent' in (sample as unknown as Record<string, unknown>)).toBe(false);
		expect('scoreModel' in (sample as unknown as Record<string, unknown>)).toBe(false);

		const tLoad0 = performance.now();
		const loaded = await store.loadFullSong('bulk-song-250');
		const loadOneMs = performance.now() - tLoad0;
		expect(loaded?.xmlContent).toContain('Chacarera del Carpincho');
		console.info(
			`[BENCHMARK FRONT 500] init_500=${initMs.toFixed(1)}ms filter_sort_500=${filterMs.toFixed(1)}ms load_one=${loadOneMs.toFixed(1)}ms`
		);
	});
});
