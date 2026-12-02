/**
 * Pruebas TDD de robustez del producto (Fase 4):
 * timeout y clasificación de errores de red, estado offline con recuperación vía /api/health,
 * estimación honesta de almacenamiento, detección de audio faltante, carreras y scrollIntoView acotado.
 */
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { usePlaybackCoordinator } from '@/composables/usePlaybackCoordinator';
import { OsmdScoreRenderer } from '@/services/notation/osmdRenderer';
import {
	ApiHttpError,
	ApiNetworkError,
	apiFetch,
	checkServerHealth,
	resetDatabaseForTests,
} from '@/services/persistence/db';
import { requestPersistentStorageAndEstimate, songRepository } from '@/services/persistence/songRepository';
import type { MusicalScoreModel, SongRecord } from '@/types/music';

function makeDummyScoreModel(title: string, totalMeasures = 4): MusicalScoreModel {
	return {
		title,
		subtitle: '',
		artist: 'Carpincho',
		instrument: 'Batería',
		isPercussion: true,
		staffCount: 1,
		baseBpm: 120,
		timeSignature: { beats: 4, beatType: 4 },
		totalMeasures,
		playbackOrder: Array.from({ length: totalMeasures }, (_, i) => i + 1),
		sections: [{ name: 'Intro', startBar: 1, endBar: totalMeasures }],
		tempoChanges: [{ measureNumber: 1, beat: 1, bpm: 120 }],
		rendererWarnings: [],
		measures: Array.from({ length: totalMeasures }, (_, idx) => ({
			number: idx + 1,
			xmlMeasureNumber: String(idx + 1),
			bpm: 120,
			timeSignature: { beats: 4, beatType: 4 },
			isRest: false,
			events: [],
		})),
	};
}

function makeDummySongRecord(id: string, title: string, totalMeasures: number): SongRecord {
	const now = Date.now();
	return {
		id,
		title,
		subtitle: '',
		artist: 'Carpincho',
		instrument: 'Batería',
		isPercussion: true,
		totalMeasures,
		baseBpm: 120,
		timeSignature: { beats: 4, beatType: 4 },
		sourceFormat: 'musicxml',
		originalFileName: `${id}.musicxml`,
		contentHash: `hash-${id}`,
		syncConfig: {
			initialOffsetSeconds: 0,
			referenceBpm: 120,
			playbackRate: 1,
			anchors: [],
		},
		hasAudio: false,
		favorite: false,
		tags: [],
		collectionIds: [],
		createdAt: now,
		updatedAt: now,
		xmlContent: '<score-partwise/>',
		scoreModel: makeDummyScoreModel(title, totalMeasures),
	};
}

describe('Robustez del producto (Fase 4)', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('clasifica errores de red/timeout como ApiNetworkError y respuestas 4xx/5xx como ApiHttpError', async () => {
		const originalFetch = globalThis.fetch;
		try {
			// Error 5xx -> ApiHttpError(kind='server')
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'Fallo SQLite' }), { status: 500 }))
			);
			await expect(apiFetch('/api/songs')).rejects.toMatchObject({
				name: 'ApiHttpError',
				status: 500,
				kind: 'server',
			});
			await expect(apiFetch('/api/songs')).rejects.toBeInstanceOf(ApiHttpError);

			// Error 4xx -> ApiHttpError(kind='client')
			vi.stubGlobal(
				'fetch',
				vi.fn().mockResolvedValue(new Response(JSON.stringify({ detail: 'No existe' }), { status: 404 }))
			);
			await expect(apiFetch('/api/songs/no-existe')).rejects.toMatchObject({
				name: 'ApiHttpError',
				status: 404,
				kind: 'client',
			});

			// Corte por timeout vía AbortController -> ApiNetworkError
			vi.stubGlobal(
				'fetch',
				vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
					return new Promise<Response>((_resolve, reject) => {
						init?.signal?.addEventListener('abort', () => {
							reject(new DOMException('The operation was aborted', 'AbortError'));
						});
					});
				})
			);
			await expect(apiFetch('/api/songs', { timeoutMs: 20 })).rejects.toBeInstanceOf(ApiNetworkError);
		} finally {
			vi.stubGlobal('fetch', originalFetch);
		}
	});

	it('marca servidor caído en useLibraryStore cuando falla /api/health y se recupera al volver', async () => {
		const originalFetch = globalThis.fetch;
		try {
			vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
			const store = useLibraryStore();
			await store.initialize(true);

			expect(await checkServerHealth(50)).toBe(false);
			expect(store.isServerOffline).toBe(true);
			expect(store.errorMessage).toContain('python server.py');

			// El servidor vuelve a responder
			vi.stubGlobal('fetch', originalFetch);
			const recovered = await store.checkHealthAndRecover();
			expect(recovered).toBe(true);
			expect(store.isServerOffline).toBe(false);
			expect(store.isInitialized).toBe(true);
		} finally {
			vi.stubGlobal('fetch', originalFetch);
		}
	});

	it('devuelve persisted="unknown" si falla /api/storage-info y conserva dbBytes/audioBytes/freeDiskBytes cuando responde', async () => {
		const originalFetch = globalThis.fetch;
		try {
			const okEstimate = await requestPersistentStorageAndEstimate();
			expect(okEstimate.persisted).toBe(true);
			expect(okEstimate.dbBytes).toBeGreaterThan(0);
			expect(okEstimate.freeDiskBytes).toBeGreaterThan(0);

			vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Network down')));
			const failedEstimate = await requestPersistentStorageAndEstimate();
			expect(failedEstimate.persisted).toBe('unknown');
			expect(failedEstimate.usageBytes).toBe(0);
			expect(failedEstimate.quotaBytes).toBe(0);
		} finally {
			vi.stubGlobal('fetch', originalFetch);
		}
	});

	it('detecta archivo de audio faltante en disco cuando /audio responde 404', async () => {
		const originalFetch = globalThis.fetch;
		try {
			vi.stubGlobal(
				'fetch',
				vi
					.fn()
					.mockResolvedValue(
						new Response(
							JSON.stringify({ detail: 'El archivo de audio no existe en disco: /musica/perdido.mp3' }),
							{ status: 404, headers: { 'Content-Type': 'application/json' } }
						)
					)
			);

			const status = await songRepository.checkAudioAvailability('song-1', '/musica/perdido.mp3');
			expect(status.available).toBe(false);
			expect(status.missingPath).toBe('/musica/perdido.mp3');
			expect(status.message).toBe('Archivo no encontrado: /musica/perdido.mp3');
		} finally {
			vi.stubGlobal('fetch', originalFetch);
		}
	});

	it('evita calcular sobre la canción vieja y descarta cargas obsoletas en usePlaybackCoordinator.loadSong', async () => {
		const songA = makeDummySongRecord('song-a', 'Obra A', 8);
		const songB = makeDummySongRecord('song-b', 'Obra B', 3);

		const coordinator = usePlaybackCoordinator({
			onSyncConfigPersist: async () => undefined,
		});

		await coordinator.loadSong(songA);
		coordinator.jumpToMeasure(4);
		expect(coordinator.currentMeasureNumber.value).toBe(4);
		expect(coordinator.totalMeasures.value).toBe(8);

		// Disparamos primero songA y sin esperar disparamos songB; songB debe prevalecer aunque demore menos
		const pSlow = coordinator.loadSong(songA, new Blob(['slow'], { type: 'audio/mpeg' }));
		const pFast = coordinator.loadSong(songB);
		await Promise.all([pSlow, pFast]);

		expect(coordinator.currentSong.value?.id).toBe('song-b');
		expect(coordinator.playbackMode.value).toBe('synth');
		expect(coordinator.currentMeasureNumber.value).toBe(1);
		expect(coordinator.totalMeasures.value).toBe(3);
	});

	it('solo llama scrollIntoView cuando el compás activo sale del viewport', async () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>16</duration><type>whole</type></note></measure>
    <measure number="2"><note><pitch><step>D</step><octave>5</octave></pitch><duration>16</duration><type>whole</type></note></measure>
  </part>
</score-partwise>`;

		const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
			const base: Record<string, unknown> = {
				font: '12px sans-serif',
				measureText: (text: string) => ({ width: Math.max(8, text.length * 7) }),
				getImageData: (_x: number, _y: number, w: number, h: number) => ({
					data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4),
				}),
				createImageData: (w: number, h: number) => ({
					data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4),
				}),
			};
			return new Proxy(base, {
				get(target, prop) {
					if (prop in target) return target[prop as string];
					return () => undefined;
				},
			}) as unknown as CanvasRenderingContext2D;
		});

		const host = document.createElement('div');
		Object.defineProperty(host, 'clientWidth', { value: 1000, configurable: true });
		document.body.appendChild(host);

		const renderer = new OsmdScoreRenderer(host);
		try {
			await renderer.loadXml(xml);
			const hit1 = host.querySelector('.carpincho-measure-hit[data-measure-number="1"]') as SVGRectElement;
			const hit2 = host.querySelector('.carpincho-measure-hit[data-measure-number="2"]') as SVGRectElement;
			const scroll1 = vi.fn();
			const scroll2 = vi.fn();
			hit1.scrollIntoView = scroll1;
			hit2.scrollIntoView = scroll2;

			// Simulamos viewport 800px y compás 1 visible adentro
			Object.defineProperty(window, 'innerHeight', { value: 800, configurable: true });
			Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
			hit1.getBoundingClientRect = () =>
				({ top: 150, bottom: 280, left: 40, right: 320, width: 280, height: 130 }) as DOMRect;
			renderer.updateCursor(1, 0, true);
			expect(scroll1).not.toHaveBeenCalled();

			// Compás 2 fuera del viewport por debajo
			hit2.getBoundingClientRect = () =>
				({ top: 920, bottom: 1060, left: 40, right: 320, width: 280, height: 140 }) as DOMRect;
			renderer.updateCursor(2, 0, true);
			expect(scroll2).toHaveBeenCalledTimes(1);
			expect(scroll2).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start', inline: 'nearest' });
		} finally {
			renderer.dispose();
			host.remove();
			getContextSpy.mockRestore();
		}
	});
});
