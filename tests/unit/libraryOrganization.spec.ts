/**
 * Pruebas unitarias y de integración para organización de biblioteca:
 * filtros, ordenamientos, favoritos, etiquetas, colecciones/setlists y acciones por lote.
 */
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { filterAndSortSongs } from '@/domain/library/libraryFilters';
import { resetDatabaseForTests } from '@/services/persistence/db';
import type { SongSummary } from '@/types/music';

function makeSongSummary(overrides: Partial<SongSummary> & { id: string; title: string }): SongSummary {
	return {
		artist: 'Artista',
		subtitle: '',
		instrument: 'Batería',
		isPercussion: true,
		totalMeasures: 16,
		baseBpm: 100,
		timeSignature: { beats: 4, beatType: 4 },
		sourceFormat: 'musicxml',
		originalFileName: `${overrides.id}.musicxml`,
		contentHash: `hash-${overrides.id}`,
		syncConfig: { initialOffsetSeconds: 0, referenceBpm: 100, playbackRate: 1, anchors: [] },
		hasAudio: false,
		favorite: false,
		tags: [],
		collectionIds: [],
		createdAt: 1000,
		updatedAt: 1000,
		...overrides,
	};
}

const makeXml = (title: string) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>${title}</work-title></work>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><rest measure="yes"/><duration>16</duration><voice>1</voice></note></measure></part>
</score-partwise>`;

describe('Organización de biblioteca (filtros, favoritos, colecciones, tags y lotes)', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('filtra por texto, tags, instrumento, audio, favoritos y ordena por múltiples criterios', () => {
		const list: SongSummary[] = [
			makeSongSummary({
				id: '1',
				title: 'Zamba',
				artist: 'Los Chalchaleros',
				instrument: 'Batería',
				baseBpm: 90,
				hasAudio: true,
				favorite: true,
				tags: ['folklore', 'vivo'],
				collectionIds: ['col-1'],
				updatedAt: 2000,
			}),
			makeSongSummary({
				id: '2',
				title: 'Aprender a Volar',
				artist: 'Patricia Sosa',
				instrument: 'Piano',
				baseBpm: 120,
				hasAudio: false,
				favorite: false,
				tags: ['balada'],
				collectionIds: [],
				updatedAt: 3000,
				lastOpenedAt: 5000,
			}),
		];

		expect(
			filterAndSortSongs(list, {
				query: 'folklore',
				instrument: 'all',
				audioFilter: 'all',
				onlyFavorites: false,
				collectionId: 'all',
				tag: 'all',
				sortBy: 'updatedAt',
				sortDir: 'desc',
			}).map((s) => s.id)
		).toEqual(['1']);

		expect(
			filterAndSortSongs(list, {
				query: '',
				instrument: 'all',
				audioFilter: 'all',
				onlyFavorites: false,
				collectionId: 'all',
				tag: 'all',
				sortBy: 'title',
				sortDir: 'asc',
			}).map((s) => s.id)
		).toEqual(['2', '1']);

		expect(
			filterAndSortSongs(list, {
				query: '',
				instrument: 'all',
				audioFilter: 'with-audio',
				onlyFavorites: true,
				collectionId: 'col-1',
				tag: 'vivo',
				sortBy: 'baseBpm',
				sortDir: 'asc',
			}).map((s) => s.id)
		).toEqual(['1']);
	});

	it('persiste favoritos, etiquetas, colecciones y eliminación por lote en IndexedDB', async () => {
		const store = useLibraryStore();
		await store.initialize();

		const songA = await store.importSongFile(
			new File([makeXml('Tema A')], 'a.musicxml', { type: 'application/xml' })
		);
		const songB = await store.importSongFile(
			new File([makeXml('Tema B')], 'b.musicxml', { type: 'application/xml' })
		);

		await store.toggleFavorite(songA.id);
		expect(store.getSongById(songA.id)?.favorite).toBe(true);

		await store.updateSongTags(songA.id, ['ensayo', ' rock ', 'ensayo']);
		expect(store.getSongById(songA.id)?.tags).toEqual(['ensayo', 'rock']);

		const col = await store.createCollection('Show Sábado');
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		await store.assignCollectionToSongs([songA.id, songB.id], col.id, true);
		const bulkCalls = fetchSpy.mock.calls.filter(([url]) => String(url) === '/api/songs/bulk-organization');
		const fullListCalls = fetchSpy.mock.calls.filter(
			([url, init]) => String(url) === '/api/songs' && (!init?.method || init.method.toUpperCase() === 'GET')
		);
		const perSongPatchCalls = fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/organization'));
		fetchSpy.mockRestore();

		expect(bulkCalls).toHaveLength(1);
		expect(fullListCalls).toHaveLength(0);
		expect(perSongPatchCalls).toHaveLength(0);
		expect(store.getSongById(songA.id)?.collectionIds).toContain(col.id);
		expect(store.getSongById(songB.id)?.collectionIds).toContain(col.id);

		await store.deleteCollection(col.id);
		expect(store.collections).toHaveLength(0);
		expect(store.getSongById(songA.id)?.collectionIds).toEqual([]);

		await store.batchDeleteSongs([songA.id, songB.id]);
		expect(store.getSongById(songA.id)).toBeUndefined();
		expect(store.getSongById(songB.id)).toBeUndefined();
	});
});
