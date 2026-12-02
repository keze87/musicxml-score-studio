/**
 * Cliente de persistencia local-first sobre SQLite (`DB/partituras.db`) vía el servidor FastAPI local.
 * Reemplaza IndexedDB/Dexie para que todas las partituras, calibraciones, colecciones y preferencias
 * queden respaldadas por `carpincho_backup.py`.
 */
import type { SongRecord, SongSummary } from '@/types/music';

/**
 * Error tipado cuando el backend SQLite detecta una partitura duplicada por contentHash (HTTP 409).
 */
export class DuplicateSongError extends Error {
	readonly code = 'duplicate' as const;
	readonly existing?: SongSummary;

	constructor(message: string, existing?: SongSummary) {
		super(message);
		this.name = 'DuplicateSongError';
		this.existing = existing;
	}
}

/**
 * Error tipado cuando el servidor local no responde o expira el timeout de red.
 */
export class ApiNetworkError extends Error {
	constructor(message = 'No pudimos conectar con el servidor local. ¿Está corriendo python server.py?') {
		super(message);
		this.name = 'ApiNetworkError';
	}
}

/**
 * Error tipado cuando el servidor local responde un código HTTP 4xx o 5xx.
 */
export class ApiHttpError extends Error {
	readonly status: number;
	readonly kind: 'client' | 'server';

	constructor(status: number, message: string) {
		super(message);
		this.name = 'ApiHttpError';
		this.status = status;
		this.kind = status >= 500 ? 'server' : 'client';
	}
}

export interface ApiFetchOptions extends RequestInit {
	timeoutMs?: number;
}

const DEFAULT_API_TIMEOUT_MS = 10000;

export async function apiFetch<T>(path: string, init?: ApiFetchOptions): Promise<T> {
	const { timeoutMs = DEFAULT_API_TIMEOUT_MS, ...requestInit } = init ?? {};
	const headers = new Headers(requestInit.headers);
	if (requestInit.body && !(requestInit.body instanceof FormData) && !headers.has('Content-Type')) {
		headers.set('Content-Type', 'application/json');
	}

	const controller = new AbortController();
	let timedOut = false;
	const callerSignal = requestInit.signal;
	const forwardAbort = () => controller.abort();
	if (callerSignal) {
		if (callerSignal.aborted) {
			controller.abort();
		} else {
			callerSignal.addEventListener('abort', forwardAbort, { once: true });
		}
	}

	const timerId = globalThis.setTimeout(() => {
		timedOut = true;
		controller.abort();
	}, timeoutMs);

	let response: Response;
	try {
		response = await fetch(path, {
			...requestInit,
			headers,
			signal: controller.signal,
		});
	} catch (error) {
		if (callerSignal?.aborted && !timedOut) {
			throw error;
		}
		throw new ApiNetworkError();
	} finally {
		globalThis.clearTimeout(timerId);
		callerSignal?.removeEventListener('abort', forwardAbort);
	}

	if (!response.ok) {
		let detail =
			response.status >= 500
				? `Error interno del servidor local (HTTP ${response.status}).`
				: `Error HTTP ${response.status}`;
		let code: string | undefined;
		let existing: SongSummary | undefined;
		try {
			const data = (await response.json()) as {
				detail?: string;
				code?: string;
				existing?: SongSummary;
			};
			if (data?.detail) detail = data.detail;
			code = data?.code;
			existing = data?.existing;
		} catch {
			// Ignoramos si la respuesta no trae cuerpo JSON.
		}
		if (response.status === 409 && code === 'duplicate') {
			throw new DuplicateSongError(detail, existing);
		}
		throw new ApiHttpError(response.status, detail);
	}

	return (await response.json()) as T;
}

/**
 * Consulta liviana a `/api/health` para saber si el servidor FastAPI local está activo.
 */
export async function checkServerHealth(timeoutMs = 3000): Promise<boolean> {
	try {
		const res = await apiFetch<{ status?: string }>('/api/health', { timeoutMs });
		return res?.status === 'ok';
	} catch {
		return false;
	}
}

/**
 * Extrae la vista liviana de resumen a partir de un SongRecord completo.
 */
export function extractSongSummary(record: SongRecord): SongSummary {
	return {
		id: record.id,
		title: record.title,
		subtitle: record.subtitle,
		artist: record.artist,
		instrument: record.instrument,
		isPercussion: record.isPercussion,
		totalMeasures: record.totalMeasures,
		baseBpm: record.baseBpm,
		timeSignature: record.timeSignature,
		sourceFormat: record.sourceFormat,
		originalFileName: record.originalFileName,
		contentHash: record.contentHash,
		syncConfig: record.syncConfig,
		hasAudio: record.hasAudio,
		...(record.audioFileName !== undefined ? { audioFileName: record.audioFileName } : {}),
		...(record.audioDurationSeconds !== undefined ? { audioDurationSeconds: record.audioDurationSeconds } : {}),
		favorite: record.favorite,
		...(record.lastOpenedAt !== undefined ? { lastOpenedAt: record.lastOpenedAt } : {}),
		tags: [...record.tags],
		collectionIds: [...record.collectionIds],
		createdAt: record.createdAt,
		updatedAt: record.updatedAt,
	};
}

/**
 * Limpia todas las tablas de la base (exclusivo para pruebas unitarias y de integración).
 */
export async function resetDatabaseForTests(): Promise<void> {
	await apiFetch('/api/reset', { method: 'POST' });
}
