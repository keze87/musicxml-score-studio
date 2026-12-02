/**
 * Archivo de inicialización global para Vitest.
 * Simula la API REST local de SQLite (`/api/*`) en memoria para pruebas unitarias e integración.
 */
import { beforeEach, vi } from 'vitest';
import type { CollectionRecord, SongRecord, SongSummary } from '@/types/music';

// Conservamos el fetch original previo al mock para pruebas de contrato contra server.py real.
export const nativeFetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis);

// En happy-dom `scrollIntoView` puede no estar implementado en todos los prototipos SVG/HTML.
if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
	Element.prototype.scrollIntoView = vi.fn();
}

interface StoredAudio {
	filePath: string;
	fileName: string;
	mimeType: string;
	bytes: Uint8Array;
	durationSeconds: number;
}

const songsMap = new Map<string, SongRecord>();
const audioMap = new Map<string, StoredAudio>();
const collectionsMap = new Map<string, CollectionRecord>();
const metaMap = new Map<string, unknown>();

function toSummary(record: SongRecord): SongSummary {
	const { xmlContent: _xml, originalFileBytes: _bytes, scoreModel: _model, ...summary } = record;
	return {
		...summary,
		tags: [...summary.tags],
		collectionIds: [...summary.collectionIds],
		timeSignature: { ...summary.timeSignature },
		syncConfig: {
			...summary.syncConfig,
			anchors: summary.syncConfig.anchors.map((a) => ({ ...a })),
		},
	};
}

function jsonResponse(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'Content-Type': 'application/json' },
	});
}

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
	const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
	const cleanUrl = rawUrl.replace(/^https?:\/\/[^/]+/, '');
	const [url, rawQuery = ''] = cleanUrl.split('?') as [string, string?];
	const queryParams = new URLSearchParams(rawQuery);
	const method = (init?.method ?? 'GET').toUpperCase();

	if (url === '/api/health') {
		return jsonResponse({ status: 'ok' });
	}
	if (url === '/api/storage-info') {
		return jsonResponse({
			dbPath: 'DB/partituras.db',
			dbBytes: 4096,
			audioBytes: 2048,
			freeDiskBytes: 10 * 1024 * 1024 * 1024,
			usageBytes: 6144,
			quotaBytes: 20 * 1024 * 1024 * 1024,
			persisted: true,
		});
	}
	if (url === '/api/reset' && method === 'POST') {
		songsMap.clear();
		audioMap.clear();
		collectionsMap.clear();
		metaMap.clear();
		return jsonResponse({ reset: true });
	}

	if (url === '/api/songs' && method === 'GET') {
		let list = Array.from(songsMap.values()).map(toSummary);
		const q = queryParams.get('q')?.trim().toLowerCase();
		if (q) {
			list = list.filter(
				(s) =>
					s.title.toLowerCase().includes(q) ||
					s.artist.toLowerCase().includes(q) ||
					s.subtitle.toLowerCase().includes(q)
			);
		}
		const instrument = queryParams.get('instrument')?.trim();
		if (instrument && instrument !== 'all') {
			list = list.filter((s) => s.instrument === instrument);
		}
		const favParam = queryParams.get('favorite');
		if (favParam === 'true' || favParam === 'false') {
			const wantFav = favParam === 'true';
			list = list.filter((s) => s.favorite === wantFav);
		}
		const sortBy = queryParams.get('sort') ?? 'updatedAt';
		const dir = queryParams.get('dir') === 'asc' ? 1 : -1;
		list.sort((a, b) => {
			let cmp = 0;
			if (sortBy === 'title' || sortBy === 'artist') {
				cmp = a[sortBy].localeCompare(b[sortBy], undefined, { sensitivity: 'base' });
			} else if (sortBy === 'baseBpm' || sortBy === 'totalMeasures' || sortBy === 'updatedAt') {
				cmp = a[sortBy] - b[sortBy];
			} else if (sortBy === 'lastOpenedAt') {
				cmp = (a.lastOpenedAt ?? 0) - (b.lastOpenedAt ?? 0);
			}
			return cmp !== 0 ? cmp * dir : b.updatedAt - a.updatedAt;
		});
		const offset = Number(queryParams.get('offset') ?? 0) || 0;
		const limitRaw = queryParams.get('limit');
		if (limitRaw !== null) {
			list = list.slice(offset, offset + Number(limitRaw));
		} else if (offset > 0) {
			list = list.slice(offset);
		}
		return jsonResponse(list);
	}
	if (url === '/api/songs' && method === 'POST') {
		const payload = JSON.parse(String(init?.body ?? '{}')) as SongRecord;
		const existing = Array.from(songsMap.values()).find(
			(s) => s.contentHash === payload.contentHash && s.id !== payload.id
		);
		if (existing) {
			return jsonResponse(
				{
					detail: `Esta partitura ya existe en tu biblioteca como "${existing.title}".`,
					code: 'duplicate',
					existing: toSummary(existing),
				},
				409
			);
		}
		songsMap.set(payload.id, payload);
		return jsonResponse(toSummary(payload));
	}
	if (url.startsWith('/api/songs/by-hash/') && method === 'GET') {
		const hash = decodeURIComponent(url.slice('/api/songs/by-hash/'.length));
		const found = Array.from(songsMap.values()).find((s) => s.contentHash === hash);
		return found ? jsonResponse(toSummary(found)) : jsonResponse({ detail: 'No encontrado' }, 404);
	}
	if (url === '/api/songs/bulk-organization' && method === 'POST') {
		const payload = JSON.parse(String(init?.body ?? '{}')) as {
			songIds: string[];
			collectionId: string;
			assign: boolean;
			touchUpdatedAt?: boolean;
		};
		const now = Date.now();
		const updatedList: SongSummary[] = [];
		for (const id of new Set(payload.songIds)) {
			const song = songsMap.get(id);
			if (!song) continue;
			const nextIds = payload.assign
				? Array.from(new Set([...song.collectionIds, payload.collectionId])).sort()
				: song.collectionIds.filter((c) => c !== payload.collectionId);
			const updated: SongRecord = {
				...song,
				collectionIds: nextIds,
				updatedAt: payload.touchUpdatedAt === false ? song.updatedAt : now,
			};
			songsMap.set(id, updated);
			updatedList.push(toSummary(updated));
		}
		return jsonResponse(updatedList);
	}
	if (url === '/api/songs/bulk-delete' && method === 'POST') {
		const { songIds } = JSON.parse(String(init?.body ?? '{}')) as { songIds: string[] };
		for (const id of songIds) {
			songsMap.delete(id);
			audioMap.delete(id);
		}
		return jsonResponse({ deletedCount: songIds.length });
	}

	const songMatch = url.match(/^\/api\/songs\/([^/]+)(?:\/(.+))?$/);
	if (songMatch) {
		const songId = decodeURIComponent(songMatch[1] ?? '');
		const subPath = songMatch[2] ?? '';

		if (subPath === 'summary' && method === 'GET') {
			const song = songsMap.get(songId);
			return song ? jsonResponse(toSummary(song)) : jsonResponse({ detail: 'No encontrado' }, 404);
		}
		if (!subPath && method === 'GET') {
			const song = songsMap.get(songId);
			return song ? jsonResponse(song) : jsonResponse({ detail: 'No encontrado' }, 404);
		}
		if (!subPath && method === 'DELETE') {
			const deleted = songsMap.delete(songId);
			audioMap.delete(songId);
			return deleted ? jsonResponse({ deleted: true }) : jsonResponse({ detail: 'No encontrado' }, 404);
		}
		if (subPath === 'metadata' && method === 'PATCH') {
			const song = songsMap.get(songId);
			if (!song) return jsonResponse({ detail: 'No encontrado' }, 404);
			const patch = JSON.parse(String(init?.body ?? '{}')) as Partial<SongSummary>;
			const updated: SongRecord = {
				...song,
				title: patch.title?.trim() || song.title,
				artist: patch.artist?.trim() || song.artist,
				subtitle: typeof patch.subtitle === 'string' ? patch.subtitle.trim() : song.subtitle,
				instrument: patch.instrument?.trim() || song.instrument,
				updatedAt: Date.now(),
			};
			songsMap.set(songId, updated);
			return jsonResponse(toSummary(updated));
		}
		if (subPath === 'sync' && method === 'PUT') {
			const song = songsMap.get(songId);
			if (!song) return jsonResponse({ detail: 'No encontrado' }, 404);
			const syncConfig = JSON.parse(String(init?.body ?? '{}')) as SongRecord['syncConfig'];
			const updated: SongRecord = { ...song, syncConfig, updatedAt: Date.now() };
			songsMap.set(songId, updated);
			return jsonResponse(toSummary(updated));
		}
		if (subPath === 'organization' && method === 'PATCH') {
			const song = songsMap.get(songId);
			if (!song) return jsonResponse({ detail: 'No encontrado' }, 404);
			const patch = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
			const updated: SongRecord = {
				...song,
				favorite: typeof patch.favorite === 'boolean' ? patch.favorite : song.favorite,
				tags: Array.isArray(patch.tags) ? (patch.tags as string[]) : song.tags,
				collectionIds: Array.isArray(patch.collectionIds)
					? (patch.collectionIds as string[])
					: song.collectionIds,
				lastOpenedAt: typeof patch.lastOpenedAt === 'number' ? patch.lastOpenedAt : song.lastOpenedAt,
				updatedAt: patch.touchUpdatedAt === false ? song.updatedAt : Date.now(),
			};
			songsMap.set(songId, updated);
			return jsonResponse(toSummary(updated));
		}
		if (subPath === 'audio' && method === 'PUT') {
			const song = songsMap.get(songId);
			if (!song) return jsonResponse({ detail: 'No encontrado' }, 404);
			const payload = JSON.parse(String(init?.body ?? '{}')) as {
				filePath: string;
				fileName?: string;
				mimeType?: string;
				durationSeconds?: number;
			};
			const fileName = payload.fileName ?? payload.filePath.split('/').pop() ?? 'audio.mp3';
			const record: StoredAudio = {
				filePath: payload.filePath,
				fileName,
				mimeType: payload.mimeType ?? 'audio/mpeg',
				bytes: new Uint8Array([1, 2, 3]),
				durationSeconds: payload.durationSeconds ?? 0,
			};
			audioMap.set(songId, record);
			songsMap.set(songId, {
				...song,
				hasAudio: true,
				audioFileName: fileName,
				audioFilePath: payload.filePath,
				audioDurationSeconds: record.durationSeconds,
				updatedAt: Date.now(),
			});
			return jsonResponse({ songId, ...record, updatedAt: Date.now() });
		}
		if (subPath === 'audio/upload' && method === 'POST') {
			const song = songsMap.get(songId);
			if (!song) return jsonResponse({ detail: 'No encontrado' }, 404);
			const form = init?.body as FormData;
			const file = form.get('file') as File;
			const durationSeconds = Number(form.get('durationSeconds') ?? 0);
			const bytes = new Uint8Array(await file.arrayBuffer());
			const filePath = `/tmp/partituras_audio/${songId}_${file.name}`;
			const record: StoredAudio = {
				filePath,
				fileName: file.name,
				mimeType: file.type || 'audio/mpeg',
				bytes,
				durationSeconds,
			};
			audioMap.set(songId, record);
			songsMap.set(songId, {
				...song,
				hasAudio: true,
				audioFileName: file.name,
				audioFilePath: filePath,
				audioDurationSeconds: durationSeconds,
				updatedAt: Date.now(),
			});
			return jsonResponse({ songId, ...record, updatedAt: Date.now() });
		}
		if (subPath === 'audio' && method === 'GET') {
			const audio = audioMap.get(songId);
			if (!audio) return jsonResponse({ detail: 'Sin audio' }, 404);
			return new Response(new Blob([new Uint8Array(audio.bytes)], { type: audio.mimeType }), {
				status: 200,
				headers: { 'Content-Type': audio.mimeType },
			});
		}
		if (subPath === 'audio/duration' && method === 'PATCH') {
			const { durationSeconds } = JSON.parse(String(init?.body ?? '{}')) as { durationSeconds: number };
			const song = songsMap.get(songId);
			if (song) songsMap.set(songId, { ...song, audioDurationSeconds: durationSeconds });
			const audio = audioMap.get(songId);
			if (audio) audio.durationSeconds = durationSeconds;
			return jsonResponse({ updated: true });
		}
		if (subPath === 'audio' && method === 'DELETE') {
			audioMap.delete(songId);
			const song = songsMap.get(songId);
			if (song) {
				songsMap.set(songId, {
					...song,
					hasAudio: false,
					audioFileName: undefined,
					audioFilePath: undefined,
					audioDurationSeconds: undefined,
					updatedAt: Date.now(),
				});
			}
			return jsonResponse({ deleted: true });
		}
	}

	if (url === '/api/collections' && method === 'GET') {
		return jsonResponse(Array.from(collectionsMap.values()).sort((a, b) => a.order - b.order));
	}
	if (url === '/api/collections' && method === 'POST') {
		const col = JSON.parse(String(init?.body ?? '{}')) as CollectionRecord;
		collectionsMap.set(col.id, col);
		return jsonResponse(col);
	}
	const colMatch = url.match(/^\/api\/collections\/([^/]+)$/);
	if (colMatch && method === 'DELETE') {
		const cid = decodeURIComponent(colMatch[1] ?? '');
		collectionsMap.delete(cid);
		for (const [sid, song] of songsMap.entries()) {
			if (song.collectionIds.includes(cid)) {
				songsMap.set(sid, { ...song, collectionIds: song.collectionIds.filter((x) => x !== cid) });
			}
		}
		return jsonResponse({ deleted: true });
	}

	const metaMatch = url.match(/^\/api\/meta\/([^/]+)$/);
	if (metaMatch) {
		const key = decodeURIComponent(metaMatch[1] ?? '');
		if (method === 'GET') return jsonResponse({ key, value: metaMap.get(key) ?? null });
		if (method === 'PUT') {
			const { value } = JSON.parse(String(init?.body ?? '{}')) as { value: unknown };
			metaMap.set(key, value);
			return jsonResponse({ key, value });
		}
		if (method === 'DELETE') {
			metaMap.delete(key);
			return jsonResponse({ deleted: true });
		}
	}

	return jsonResponse({ detail: `Ruta no simulada: ${method} ${url}` }, 404);
}) as typeof fetch;

beforeEach(() => {
	songsMap.clear();
	audioMap.clear();
	collectionsMap.clear();
	metaMap.clear();
});
