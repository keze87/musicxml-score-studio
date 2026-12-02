/**
 * Store Pinia de la biblioteca de partituras (capa delgada sobre songRepository).
 * Mantiene en memoria un índice liviano (shallowRef<Map>) de SongSummary sin cargar
 * xmlContent ni compases hasta que el visor lo solicite explícitamente.
 */
import { computed, ref, shallowRef, triggerRef } from 'vue';
import { defineStore } from 'pinia';
import { ApiNetworkError, checkServerHealth } from '@/services/persistence/db';
import {
	requestPersistentStorageAndEstimate,
	songRepository,
	type SongMetadataPatch,
} from '@/services/persistence/songRepository';
import type {
	CollectionRecord,
	SongAudioRecord,
	SongRecord,
	SongSummary,
	StorageQuotaEstimate,
	SyncConfiguration,
} from '@/types/music';

export type { SongMetadataPatch };

export const useLibraryStore = defineStore('library', () => {
	const songsMap = shallowRef<Map<string, SongSummary>>(new Map());
	const collections = ref<CollectionRecord[]>([]);
	const isLoading = ref(false);
	const isInitialized = ref(false);
	const isServerOffline = ref(false);
	const errorMessage = ref('');
	const storageEstimate = ref<StorageQuotaEstimate>({
		usageBytes: 0,
		quotaBytes: 0,
		persisted: 'unknown',
	});

	const songs = computed(() => Array.from(songsMap.value.values()));
	const sortedSongs = computed(() => [...songs.value].sort((a, b) => b.updatedAt - a.updatedAt));

	function upsertSummaryInMemory(summary: SongSummary): void {
		songsMap.value.set(summary.id, summary);
		triggerRef(songsMap);
	}

	function removeSummaryInMemory(songId: string): void {
		if (songsMap.value.delete(songId)) {
			triggerRef(songsMap);
		}
	}

	async function refreshStorageEstimate(): Promise<void> {
		storageEstimate.value = await requestPersistentStorageAndEstimate();
	}

	async function initialize(force = false): Promise<void> {
		if (isInitialized.value && !force) return;
		isLoading.value = true;
		errorMessage.value = '';
		try {
			const healthy = await checkServerHealth(3000);
			if (!healthy) {
				isServerOffline.value = true;
				errorMessage.value = 'No pudimos conectar con el servidor local. ¿Está corriendo `python server.py`?';
				return;
			}

			const [loaded, loadedCollections] = await Promise.all([
				songRepository.listSummaries(),
				songRepository.listCollections(),
			]);
			songsMap.value = new Map(loaded.map((song) => [song.id, song]));
			collections.value = loadedCollections;
			triggerRef(songsMap);
			isServerOffline.value = false;
			isInitialized.value = true;
			void refreshStorageEstimate();
		} catch (error) {
			if (error instanceof ApiNetworkError) {
				isServerOffline.value = true;
			}
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos cargar tu biblioteca local.';
		} finally {
			isLoading.value = false;
		}
	}

	async function checkHealthAndRecover(): Promise<boolean> {
		const healthy = await checkServerHealth(3000);
		if (!healthy) {
			isServerOffline.value = true;
			return false;
		}
		if (isServerOffline.value || !isInitialized.value) {
			await initialize(true);
		}
		return !isServerOffline.value;
	}

	function getSongById(songId: string): SongSummary | undefined {
		return songsMap.value.get(songId);
	}

	async function loadFullSong(songId: string): Promise<SongRecord | undefined> {
		return songRepository.loadFullSong(songId);
	}

	async function importSongFile(
		file: File,
		metadataOverrides?: Partial<Pick<SongSummary, 'title' | 'artist' | 'subtitle' | 'instrument'>>
	): Promise<SongSummary> {
		const summary = await songRepository.importFromFile(file, metadataOverrides);
		upsertSummaryInMemory(summary);
		void refreshStorageEstimate();
		return summary;
	}

	async function replaceSongScore(songId: string, file: File): Promise<SongSummary> {
		const updated = await songRepository.replaceScore(songId, file);
		upsertSummaryInMemory(updated);
		void refreshStorageEstimate();
		return updated;
	}

	async function updateScoreSource(
		songId: string,
		editedContent: string,
		format: 'xml' | 'terr' | 'lilypond'
	): Promise<SongSummary> {
		const updated = await songRepository.updateScoreSource(songId, editedContent, format);
		upsertSummaryInMemory(updated);
		void refreshStorageEstimate();
		return updated;
	}

	async function updateSongMetadata(songId: string, patch: SongMetadataPatch): Promise<SongSummary> {
		const updated = await songRepository.updateMetadata(songId, patch);
		upsertSummaryInMemory(updated);
		return updated;
	}

	async function saveSyncConfig(songId: string, syncConfig: SyncConfiguration): Promise<void> {
		const updated = await songRepository.saveSyncConfig(songId, syncConfig);
		if (updated) {
			upsertSummaryInMemory(updated);
		}
	}

	async function markLastOpened(songId: string): Promise<void> {
		const updated = await songRepository.markLastOpened(songId);
		if (updated) {
			upsertSummaryInMemory(updated);
		}
	}

	async function attachAudioFile(songId: string, file: File, knownDurationSeconds = 0): Promise<void> {
		const updated = await songRepository.attachAudioFile(songId, file, knownDurationSeconds);
		upsertSummaryInMemory(updated);
		void refreshStorageEstimate();
	}

	async function updateAudioDuration(songId: string, durationSeconds: number): Promise<void> {
		const updated = await songRepository.updateAudioDuration(songId, durationSeconds);
		if (updated) {
			upsertSummaryInMemory(updated);
		}
	}

	async function removeAudioFromSong(songId: string): Promise<void> {
		const updated = await songRepository.removeAudioFromSong(songId);
		if (updated) {
			upsertSummaryInMemory(updated);
			void refreshStorageEstimate();
		}
	}

	async function attachAudioPath(songId: string, filePath: string, knownDurationSeconds = 0): Promise<void> {
		const updated = await songRepository.attachAudioPath(songId, filePath, knownDurationSeconds);
		upsertSummaryInMemory(updated);
	}

	function getAudioUrlForSong(songId: string): string {
		return songRepository.getAudioUrlForSong(songId);
	}

	async function getAudioBlobForSong(songId: string): Promise<{ record: SongAudioRecord; blob: Blob } | undefined> {
		return songRepository.getAudioBlobForSong(songId);
	}

	async function getAudioForSong(songId: string): Promise<SongAudioRecord | undefined> {
		return songRepository.getAudioForSong(songId);
	}

	async function attachTerrLyrics(songId: string, vocalTrackJson: string): Promise<SongSummary> {
		const updated = await songRepository.attachTerrLyrics(songId, vocalTrackJson);
		upsertSummaryInMemory(updated);
		return updated;
	}

	async function deleteSong(songId: string): Promise<void> {
		await songRepository.deleteSong(songId);
		removeSummaryInMemory(songId);
		void refreshStorageEstimate();
	}

	async function batchDeleteSongs(songIds: string[]): Promise<void> {
		await songRepository.batchDeleteSongs(songIds);
		for (const id of songIds) {
			songsMap.value.delete(id);
		}
		triggerRef(songsMap);
		void refreshStorageEstimate();
	}

	async function toggleFavorite(songId: string): Promise<void> {
		const updated = await songRepository.toggleFavorite(songId);
		if (updated) upsertSummaryInMemory(updated);
	}

	async function updateSongTags(songId: string, tags: string[]): Promise<void> {
		const updated = await songRepository.updateTags(songId, tags);
		if (updated) upsertSummaryInMemory(updated);
	}

	async function createCollection(name: string): Promise<CollectionRecord> {
		const created = await songRepository.createCollection(name);
		collections.value = [...collections.value, created];
		return created;
	}

	async function deleteCollection(collectionId: string): Promise<void> {
		const updatedSongs = await songRepository.deleteCollection(collectionId);
		collections.value = collections.value.filter((c) => c.id !== collectionId);
		for (const song of updatedSongs) {
			songsMap.value.set(song.id, song);
		}
		if (updatedSongs.length > 0) triggerRef(songsMap);
	}

	async function assignCollectionToSongs(songIds: string[], collectionId: string, assign: boolean): Promise<void> {
		const updatedSongs = await songRepository.assignCollectionToSongs(songIds, collectionId, assign);
		for (const song of updatedSongs) {
			songsMap.value.set(song.id, song);
		}
		if (updatedSongs.length > 0) triggerRef(songsMap);
	}

	return {
		songs,
		sortedSongs,
		collections,
		storageEstimate,
		isLoading,
		isInitialized,
		isServerOffline,
		errorMessage,
		initialize,
		checkHealthAndRecover,
		refreshStorageEstimate,
		getSongById,
		loadFullSong,
		importSongFile,
		replaceSongScore,
		updateScoreSource,
		attachTerrLyrics,
		updateSongMetadata,
		saveSyncConfig,
		markLastOpened,
		attachAudioFile,
		attachAudioPath,
		updateAudioDuration,
		removeAudioFromSong,
		getAudioForSong,
		getAudioUrlForSong,
		getAudioBlobForSong,
		deleteSong,
		batchDeleteSongs,
		toggleFavorite,
		updateSongTags,
		createCollection,
		deleteCollection,
		assignCollectionToSongs,
	};
});
