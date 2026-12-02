/**
 * Repositorio de persistencia local-first sobre SQLite (`DB/partituras.db`) vía API REST local.
 * Encapsula llamadas HTTP al backend FastAPI, prevención de duplicados, hidratación bajo demanda
 * y gestión de rutas de audio sin guardar BLOBs ni usar IndexedDB/localStorage.
 */
import { toRaw } from 'vue';
import { normalizeTags } from '@/domain/library/libraryFilters';
import { importScoreFile, importScoreFromXmlString } from '@/services/import/musicXmlImporter';
import { convertLilypondToMusicXml } from '@/services/import/lilypondImporter';
import { convertTerrJsonToMusicXml, injectTerrLyricsIntoXml } from '@/services/import/terrJsonImporter';
import { apiFetch } from '@/services/persistence/db';
import type {
	CollectionRecord,
	SongAudioRecord,
	SongRecord,
	SongSummary,
	StorageQuotaEstimate,
	SyncConfiguration,
} from '@/types/music';

export interface SongMetadataPatch {
	title: string;
	artist: string;
	subtitle: string;
	instrument: string;
}

export interface ListSongsQuery {
	q?: string;
	instrument?: string;
	favorite?: boolean;
	sort?: 'updatedAt' | 'lastOpenedAt' | 'title' | 'artist' | 'baseBpm' | 'totalMeasures';
	dir?: 'asc' | 'desc';
	limit?: number;
	offset?: number;
}

function toPlainClone<T>(value: T): T {
	const raw = toRaw(value);
	if (typeof structuredClone === 'function') {
		return structuredClone(raw);
	}
	return JSON.parse(JSON.stringify(raw)) as T;
}

export async function requestPersistentStorageAndEstimate(): Promise<StorageQuotaEstimate> {
	try {
		return await apiFetch<StorageQuotaEstimate>('/api/storage-info');
	} catch {
		return { usageBytes: 0, quotaBytes: 0, persisted: 'unknown' };
	}
}

export interface AudioAvailabilityResult {
	available: boolean;
	missingPath?: string;
	message?: string;
}

export const songRepository = {
	async listSummaries(query?: ListSongsQuery): Promise<SongSummary[]> {
		if (!query) {
			return apiFetch<SongSummary[]>('/api/songs');
		}
		const params = new URLSearchParams();
		if (query.q?.trim()) params.set('q', query.q.trim());
		if (query.instrument && query.instrument !== 'all') params.set('instrument', query.instrument);
		if (typeof query.favorite === 'boolean') params.set('favorite', String(query.favorite));
		if (query.sort) params.set('sort', query.sort);
		if (query.dir) params.set('dir', query.dir);
		if (typeof query.limit === 'number') params.set('limit', String(query.limit));
		if (typeof query.offset === 'number') params.set('offset', String(query.offset));
		const qs = params.toString();
		return apiFetch<SongSummary[]>(qs ? `/api/songs?${qs}` : '/api/songs');
	},

	async getSummaryById(songId: string): Promise<SongSummary | undefined> {
		try {
			return await apiFetch<SongSummary>(`/api/songs/${encodeURIComponent(songId)}/summary`);
		} catch {
			return undefined;
		}
	},

	async findByHash(contentHash: string): Promise<SongSummary | undefined> {
		try {
			return await apiFetch<SongSummary>(`/api/songs/by-hash/${encodeURIComponent(contentHash)}`);
		} catch {
			return undefined;
		}
	},

	async loadFullSong(songId: string): Promise<SongRecord | undefined> {
		try {
			return await apiFetch<SongRecord>(`/api/songs/${encodeURIComponent(songId)}`);
		} catch {
			return undefined;
		}
	},

	async saveFullSongRecord(record: SongRecord): Promise<SongSummary> {
		return apiFetch<SongSummary>('/api/songs', {
			method: 'POST',
			body: JSON.stringify(toPlainClone(record)),
		});
	},

	/**
	 * Parsea e importa una partitura nueva.
	 * Nota de diseño intencional: no guardamos `originalFileBytes` como BLOB en SQLite;
	 * `score_files` almacena el `xmlContent` normalizado y `sourceContent` textual cuando aplica,
	 * manteniendo `DB/partituras.db` liviana y compatible con diffs línea por línea de `carpincho_backup.py`.
	 * La unicidad por `contentHash` se valida directo en el servidor (HTTP 409 -> DuplicateSongError).
	 */
	async importFromFile(
		file: File,
		metadataOverrides?: Partial<Pick<SongSummary, 'title' | 'artist' | 'subtitle' | 'instrument'>>
	): Promise<SongSummary> {
		const imported = await importScoreFile(file);

		const now = Date.now();
		const id = crypto.randomUUID();
		const fullRecord: SongRecord = {
			id,
			title: metadataOverrides?.title?.trim() || imported.scoreModel.title,
			subtitle: metadataOverrides?.subtitle?.trim() ?? imported.scoreModel.subtitle,
			artist: metadataOverrides?.artist?.trim() || imported.scoreModel.artist,
			instrument: metadataOverrides?.instrument?.trim() || imported.scoreModel.instrument,
			isPercussion: imported.scoreModel.isPercussion,
			totalMeasures: imported.scoreModel.totalMeasures,
			baseBpm: imported.scoreModel.baseBpm,
			timeSignature: imported.scoreModel.timeSignature,
			sourceFormat: imported.sourceFormat,
			xmlContent: imported.xmlContent,
			...(imported.sourceContent !== undefined ? { sourceContent: imported.sourceContent } : {}),
			originalFileName: file.name,
			contentHash: imported.contentHash,
			scoreModel: toPlainClone(imported.scoreModel),
			syncConfig: {
				initialOffsetSeconds: 0,
				referenceBpm: imported.scoreModel.baseBpm,
				playbackRate: 1,
				anchors: [],
			},
			hasAudio: false,
			favorite: false,
			tags: [],
			collectionIds: [],
			createdAt: now,
			updatedAt: now,
		};

		return this.saveFullSongRecord(fullRecord);
	},

	async replaceScore(songId: string, file: File): Promise<SongSummary> {
		const current = await this.loadFullSong(songId);
		if (!current) {
			throw new Error('No se encontró la canción para reemplazar la partitura.');
		}

		const imported = await importScoreFile(file);

		const now = Date.now();
		const updatedRecord: SongRecord = {
			...current,
			sourceFormat: imported.sourceFormat,
			originalFileName: file.name,
			contentHash: imported.contentHash,
			isPercussion: imported.scoreModel.isPercussion,
			totalMeasures: imported.scoreModel.totalMeasures,
			baseBpm: imported.scoreModel.baseBpm,
			timeSignature: imported.scoreModel.timeSignature,
			subtitle: imported.scoreModel.subtitle || current.subtitle,
			xmlContent: imported.xmlContent,
			...(imported.sourceContent !== undefined ? { sourceContent: imported.sourceContent } : {}),
			scoreModel: toPlainClone(imported.scoreModel),
			updatedAt: now,
		};

		return this.saveFullSongRecord(updatedRecord);
	},

	async updateScoreSource(
		songId: string,
		editedContent: string,
		format: 'xml' | 'terr' | 'lilypond'
	): Promise<SongSummary> {
		const current = await this.loadFullSong(songId);
		if (!current) {
			throw new Error('No se encontró la partitura para editar.');
		}

		let xmlContent: string;
		let sourceContent: string | undefined;
		let nextFormat = current.sourceFormat;

		if (format === 'terr') {
			xmlContent = convertTerrJsonToMusicXml(editedContent, current.originalFileName);
			sourceContent = editedContent;
			nextFormat = 'terr';
		} else if (format === 'lilypond') {
			xmlContent = convertLilypondToMusicXml(editedContent, current.originalFileName);
			sourceContent = editedContent;
			nextFormat = 'lilypond';
		} else {
			xmlContent = editedContent;
			sourceContent = editedContent;
			if (nextFormat === 'terr' || nextFormat === 'lilypond') {
				nextFormat = 'musicxml';
			}
		}

		const imported = await importScoreFromXmlString(xmlContent, current.originalFileName, nextFormat);
		const updatedRecord: SongRecord = {
			...current,
			sourceFormat: imported.sourceFormat,
			contentHash: imported.contentHash,
			isPercussion: imported.scoreModel.isPercussion,
			totalMeasures: imported.scoreModel.totalMeasures,
			baseBpm: imported.scoreModel.baseBpm,
			timeSignature: imported.scoreModel.timeSignature,
			xmlContent: imported.xmlContent,
			...(sourceContent !== undefined ? { sourceContent } : {}),
			scoreModel: toPlainClone(imported.scoreModel),
			updatedAt: Date.now(),
		};

		return this.saveFullSongRecord(updatedRecord);
	},

	async attachTerrLyrics(songId: string, vocalTrackJson: string): Promise<SongSummary> {
		const current = await this.loadFullSong(songId);
		if (!current) {
			throw new Error('No se encontró la partitura para adjuntar la letra.');
		}

		const xmlWithLyrics = injectTerrLyricsIntoXml(current.xmlContent, vocalTrackJson);
		const imported = await importScoreFromXmlString(xmlWithLyrics, current.originalFileName, current.sourceFormat);
		const updatedRecord: SongRecord = {
			...current,
			contentHash: imported.contentHash,
			isPercussion: imported.scoreModel.isPercussion,
			totalMeasures: imported.scoreModel.totalMeasures,
			baseBpm: imported.scoreModel.baseBpm,
			timeSignature: imported.scoreModel.timeSignature,
			xmlContent: imported.xmlContent,
			sourceContent: current.sourceFormat === 'terr' ? current.sourceContent : imported.xmlContent,
			scoreModel: toPlainClone(imported.scoreModel),
			updatedAt: Date.now(),
		};

		return this.saveFullSongRecord(updatedRecord);
	},

	async updateMetadata(songId: string, patch: SongMetadataPatch): Promise<SongSummary> {
		return apiFetch<SongSummary>(`/api/songs/${encodeURIComponent(songId)}/metadata`, {
			method: 'PATCH',
			body: JSON.stringify(patch),
		});
	},

	async saveSyncConfig(songId: string, syncConfig: SyncConfiguration): Promise<SongSummary | undefined> {
		try {
			return await apiFetch<SongSummary>(`/api/songs/${encodeURIComponent(songId)}/sync`, {
				method: 'PUT',
				body: JSON.stringify(toPlainClone(syncConfig)),
			});
		} catch {
			return undefined;
		}
	},

	async markLastOpened(songId: string): Promise<SongSummary | undefined> {
		try {
			const updated = await apiFetch<SongSummary>(`/api/songs/${encodeURIComponent(songId)}/organization`, {
				method: 'PATCH',
				body: JSON.stringify({ lastOpenedAt: Date.now(), touchUpdatedAt: false }),
			});
			void apiFetch('/api/meta/lastOpenedSongId', {
				method: 'PUT',
				body: JSON.stringify({ value: songId }),
			});
			return updated;
		} catch {
			return undefined;
		}
	},

	async attachAudioPath(songId: string, filePath: string, knownDurationSeconds = 0): Promise<SongSummary> {
		await apiFetch<SongAudioRecord>(`/api/songs/${encodeURIComponent(songId)}/audio`, {
			method: 'PUT',
			body: JSON.stringify({ filePath, durationSeconds: knownDurationSeconds }),
		});
		const updated = await this.getSummaryById(songId);
		if (!updated) throw new Error('No se encontró la canción para asociar el audio.');
		return updated;
	},

	async attachAudioFile(songId: string, file: File, knownDurationSeconds = 0): Promise<SongSummary> {
		const nativePath = (file as File & { path?: string }).path;
		if (nativePath) {
			return this.attachAudioPath(songId, nativePath, knownDurationSeconds);
		}

		const formData = new FormData();
		formData.append('file', file);
		formData.append('durationSeconds', String(knownDurationSeconds));
		await apiFetch<SongAudioRecord>(`/api/songs/${encodeURIComponent(songId)}/audio/upload`, {
			method: 'POST',
			body: formData,
		});
		const updated = await this.getSummaryById(songId);
		if (!updated) throw new Error('No se encontró la canción para asociar el audio.');
		return updated;
	},

	async updateAudioDuration(songId: string, durationSeconds: number): Promise<SongSummary | undefined> {
		if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) return undefined;
		await apiFetch(`/api/songs/${encodeURIComponent(songId)}/audio/duration`, {
			method: 'PATCH',
			body: JSON.stringify({ durationSeconds }),
		});
		return this.getSummaryById(songId);
	},

	async removeAudioFromSong(songId: string): Promise<SongSummary | undefined> {
		await apiFetch(`/api/songs/${encodeURIComponent(songId)}/audio`, { method: 'DELETE' });
		return this.getSummaryById(songId);
	},

	getAudioUrlForSong(songId: string): string {
		return `/api/songs/${encodeURIComponent(songId)}/audio`;
	},

	async checkAudioAvailability(songId: string, fallbackPath?: string): Promise<AudioAvailabilityResult> {
		const controller = new AbortController();
		const timerId = globalThis.setTimeout(() => controller.abort(), 4000);
		try {
			const res = await fetch(this.getAudioUrlForSong(songId), {
				method: 'GET',
				headers: { Range: 'bytes=0-0' },
				signal: controller.signal,
			});
			if (res.ok) {
				return { available: true };
			}
			let detail = '';
			try {
				const data = (await res.json()) as { detail?: string };
				if (data?.detail) detail = data.detail;
			} catch {
				// Ignoramos si el 404 no trae JSON.
			}
			const match = detail.match(/en disco:\s*(.+)$/i);
			const missingPath = (match?.[1] ?? fallbackPath ?? 'ruta desconocida').trim();
			return {
				available: false,
				missingPath,
				message: `Archivo no encontrado: ${missingPath}`,
			};
		} catch {
			return {
				available: false,
				...(fallbackPath ? { missingPath: fallbackPath } : {}),
				message: fallbackPath
					? `No pudimos acceder al audio: ${fallbackPath}`
					: 'No pudimos verificar el archivo de audio en el servidor local.',
			};
		} finally {
			globalThis.clearTimeout(timerId);
		}
	},

	async getLastOpenedSongId(): Promise<string | null> {
		try {
			const res = await apiFetch<{ value?: unknown }>('/api/meta/lastOpenedSongId');
			return typeof res?.value === 'string' && res.value.length > 0 ? res.value : null;
		} catch {
			return null;
		}
	},

	async getAudioForSong(songId: string): Promise<SongAudioRecord | undefined> {
		const summary = await this.getSummaryById(songId);
		if (!summary?.hasAudio) return undefined;
		return {
			songId,
			filePath: summary.audioFilePath,
			fileName: summary.audioFileName ?? `${songId}.mp3`,
			mimeType: 'audio/mpeg',
			durationSeconds: summary.audioDurationSeconds ?? 0,
			updatedAt: summary.updatedAt,
		};
	},

	async getAudioBlobForSong(songId: string): Promise<{ record: SongAudioRecord; blob: Blob } | undefined> {
		const meta = await this.getAudioForSong(songId);
		if (!meta) return undefined;
		const res = await fetch(this.getAudioUrlForSong(songId));
		if (!res.ok) return undefined;
		const blob = await res.blob();
		return {
			record: { ...meta, mimeType: blob.type || meta.mimeType },
			blob,
		};
	},

	async deleteSong(songId: string): Promise<void> {
		await apiFetch(`/api/songs/${encodeURIComponent(songId)}`, { method: 'DELETE' });
	},

	async batchDeleteSongs(songIds: string[]): Promise<void> {
		if (songIds.length === 0) return;
		await apiFetch('/api/songs/bulk-delete', {
			method: 'POST',
			body: JSON.stringify({ songIds }),
		});
	},

	async toggleFavorite(songId: string): Promise<SongSummary | undefined> {
		const current = await this.getSummaryById(songId);
		if (!current) return undefined;
		return apiFetch<SongSummary>(`/api/songs/${encodeURIComponent(songId)}/organization`, {
			method: 'PATCH',
			body: JSON.stringify({ favorite: !current.favorite }),
		});
	},

	async updateTags(songId: string, tags: string[]): Promise<SongSummary | undefined> {
		return apiFetch<SongSummary>(`/api/songs/${encodeURIComponent(songId)}/organization`, {
			method: 'PATCH',
			body: JSON.stringify({ tags: normalizeTags(tags) }),
		});
	},

	async listCollections(): Promise<CollectionRecord[]> {
		return apiFetch<CollectionRecord[]>('/api/collections');
	},

	async saveCollectionRecord(collection: CollectionRecord): Promise<CollectionRecord> {
		return apiFetch<CollectionRecord>('/api/collections', {
			method: 'POST',
			body: JSON.stringify(collection),
		});
	},

	async createCollection(name: string): Promise<CollectionRecord> {
		const cleanName = name.trim();
		if (!cleanName) {
			throw new Error('Escribí un nombre para la colección.');
		}
		const existing = await this.listCollections();
		const record: CollectionRecord = {
			id: crypto.randomUUID(),
			name: cleanName,
			order: existing.length,
			createdAt: Date.now(),
		};
		return this.saveCollectionRecord(record);
	},

	async deleteCollection(collectionId: string): Promise<SongSummary[]> {
		await apiFetch(`/api/collections/${encodeURIComponent(collectionId)}`, { method: 'DELETE' });
		return this.listSummaries();
	},

	async assignCollectionToSongs(songIds: string[], collectionId: string, assign: boolean): Promise<SongSummary[]> {
		if (songIds.length === 0) return [];
		return apiFetch<SongSummary[]>('/api/songs/bulk-organization', {
			method: 'POST',
			body: JSON.stringify({ songIds, collectionId, assign }),
		});
	},
};
