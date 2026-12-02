/**
 * Pruebas unitarias de importación masiva en cola (éxitos, duplicados, errores y progreso)
 * y lectura del catálogo estático public/scores/manifest.json.
 */
import JSZip from 'jszip';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DuplicateSongError, resetDatabaseForTests } from '@/services/persistence/db';
import { songRepository } from '@/services/persistence/songRepository';
import {
	fetchPublicScoresManifest,
	importAllPublicScores,
	importScoreBatch,
	isCatalogEntryImported,
} from '@/services/import/batchImportService';

const makeXml = (title: string) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>${title}</work-title></work>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><rest measure="yes"/><duration>16</duration><voice>1</voice></note></measure></part>
</score-partwise>`;

describe('Importación masiva en cola y catálogo público', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('procesa una cola mixta devolviendo éxitos, duplicados y errores con progreso', async () => {
		const files = [
			new File([makeXml('Obra Uno')], 'obra-1.musicxml', { type: 'application/xml' }),
			new File([makeXml('Obra Uno')], 'obra-1-copia.musicxml', { type: 'application/xml' }),
			new File(['esto no es xml'], 'roto.xml', { type: 'application/xml' }),
			new File(['ignorado'], 'notas.txt', { type: 'text/plain' }),
			new File([makeXml('Obra Dos')], 'obra-2.musicxml', { type: 'application/xml' }),
		];

		const progressCalls: Array<{ processed: number; total: number }> = [];
		const summary = await importScoreBatch(files, (progress) => {
			progressCalls.push({ processed: progress.processed, total: progress.total });
		});

		expect(summary.imported).toHaveLength(2);
		expect(summary.duplicates).toHaveLength(1);
		expect(summary.errors).toHaveLength(1);
		expect(summary.ignoredCount).toBe(1);
		expect(progressCalls.at(-1)).toEqual({ processed: 4, total: 4 });
	});

	it('parsea public/scores/manifest.json y tolera catálogo vacío o inexistente', async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce({
				ok: true,
				json: async () => ({
					scores: [
						{
							id: 'demo-1',
							title: 'Zamba Demo',
							artist: 'Carpincho',
							instrument: 'Batería',
							file: 'zamba-demo.musicxml',
						},
					],
				}),
			})
			.mockResolvedValueOnce({ ok: false, status: 404 });

		vi.stubGlobal('fetch', fetchMock);
		try {
			const items = await fetchPublicScoresManifest();
			expect(items).toHaveLength(1);
			expect(items[0]?.title).toBe('Zamba Demo');

			const empty = await fetchPublicScoresManifest();
			expect(empty).toEqual([]);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('descomprime archivos .zip ignorando manifest.json y devuelve estado por ítem y failedFiles', async () => {
		const zip = new JSZip();
		zip.file('carpeta/tema-zip-1.musicxml', makeXml('Tema Zip Uno'));
		zip.file('carpeta/tema-zip-2.musicxml', makeXml('Tema Zip Dos'));
		zip.file('manifest.json', JSON.stringify({ scores: [] }));
		zip.file('notas.txt', 'solo texto');
		zip.file('__MACOSX/._tema-zip-1.musicxml', 'basura mac');
		const zipBytes = await zip.generateAsync({ type: 'uint8array' });
		const zipBuffer = new ArrayBuffer(zipBytes.byteLength);
		new Uint8Array(zipBuffer).set(zipBytes);
		const zipFile = new File([zipBuffer], 'lote.zip', { type: 'application/zip' });
		const brokenFile = new File(['roto'], 'fallida.xml', { type: 'application/xml' });

		const summary = await importScoreBatch([zipFile, brokenFile]);

		expect(summary.imported.map((s) => s.title).sort()).toEqual(['Tema Zip Dos', 'Tema Zip Uno']);
		expect(summary.errors).toHaveLength(1);
		expect(summary.errors[0]?.fileName).toBe('fallida.xml');
		expect(summary.failedFiles).toHaveLength(1);
		expect(summary.failedFiles[0]?.name).toBe('fallida.xml');
		expect(summary.ignoredCount).toBe(2);
		expect(summary.items).toHaveLength(3);
		expect(summary.items.filter((i) => i.status === 'imported')).toHaveLength(2);
		expect(summary.items.filter((i) => i.status === 'error')).toHaveLength(1);
	});

	it('evita listSummaries O(n²) al importar lote, usa 409 DuplicateSongError y endpoints summary/by-hash', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const f1 = new File([makeXml('Obra Directa')], 'directa.musicxml', { type: 'application/xml' });
		const f2 = new File([makeXml('Obra Directa')], 'directa-dup.musicxml', { type: 'application/xml' });

		const summary = await importScoreBatch([f1, f2]);
		expect(summary.imported).toHaveLength(1);
		expect(summary.duplicates).toHaveLength(1);

		const getListCalls = fetchSpy.mock.calls.filter(
			([url, init]) => String(url) === '/api/songs' && (!init?.method || init.method.toUpperCase() === 'GET')
		);
		expect(getListCalls).toHaveLength(0);

		const created = summary.imported[0]!;
		await expect(songRepository.importFromFile(f2)).rejects.toBeInstanceOf(DuplicateSongError);

		const oneSummary = await songRepository.getSummaryById(created.id);
		expect(oneSummary?.id).toBe(created.id);
		const byHash = await songRepository.findByHash(created.contentHash);
		expect(byHash?.id).toBe(created.id);

		const summaryCalls = fetchSpy.mock.calls.filter(([url]) =>
			String(url).includes(`/api/songs/${created.id}/summary`)
		);
		const byHashCalls = fetchSpy.mock.calls.filter(([url]) =>
			String(url).includes(`/api/songs/by-hash/${created.contentHash}`)
		);
		expect(summaryCalls).toHaveLength(1);
		expect(byHashCalls).toHaveLength(1);
		fetchSpy.mockRestore();
	});

	it('detecta entradas del catálogo ya importadas y permite importar todo el catálogo faltante', async () => {
		const imported = await songRepository.importFromFile(
			new File([makeXml('Chacarera Demo')], 'chacarera-demo.musicxml', { type: 'application/xml' })
		);

		const entries = [
			{
				id: 'cat-1',
				title: 'Chacarera Demo',
				artist: 'Carpincho',
				instrument: 'Batería',
				file: 'chacarera-demo.musicxml',
				contentHash: imported.contentHash,
			},
			{
				id: 'cat-2',
				title: 'Zamba Nueva',
				artist: 'Carpincho',
				instrument: 'Batería',
				file: 'zamba-nueva.musicxml',
			},
		];

		expect(isCatalogEntryImported(entries[0]!, [imported])).toBe(true);
		expect(isCatalogEntryImported(entries[1]!, [imported])).toBe(false);

		const realFetch = globalThis.fetch;
		const fetchStub = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
			const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
			if (url === '/scores/zamba-nueva.musicxml') {
				return Promise.resolve(
					new Response(makeXml('Zamba Nueva'), {
						status: 200,
						headers: { 'Content-Type': 'application/xml' },
					})
				);
			}
			return realFetch(input, init);
		});
		vi.stubGlobal('fetch', fetchStub);
		try {
			const batch = await importAllPublicScores(entries, [imported]);
			expect(batch.imported.map((s) => s.title)).toEqual(['Zamba Nueva']);
			expect(batch.duplicates).toHaveLength(0);
			expect(batch.errors).toHaveLength(0);
		} finally {
			vi.unstubAllGlobals();
		}
	});

	it('mide importación por lote de 100 partituras con yield al hilo principal', async () => {
		const files = Array.from({ length: 100 }, (_, index) => {
			const num = String(index + 1).padStart(3, '0');
			return new File([makeXml(`Partitura Lote ${num}`)], `lote-${num}.musicxml`, {
				type: 'application/xml',
			});
		});

		const t0 = performance.now();
		const summary = await importScoreBatch(files);
		const elapsedMs = performance.now() - t0;

		console.info(`[BENCHMARK FRONT] import_100=${elapsedMs.toFixed(1)}ms`);
		expect(summary.imported).toHaveLength(100);
		expect(summary.errors).toHaveLength(0);
	});
});
