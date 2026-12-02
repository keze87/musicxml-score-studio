/**
 * Pruebas de contrato cliente <-> servidor real (`server.py` + `db.py` en SQLite).
 * Levanta una instancia aislada en un puerto libre con base/carpeta temporales y verifica que el
 * cliente real (fetch, Pydantic 422, índice UNIQUE 409, organizaciones en lote y audio 404) coincida.
 */
import { type ChildProcess, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	ApiHttpError,
	apiFetch,
	checkServerHealth,
	DuplicateSongError,
	resetDatabaseForTests,
} from '@/services/persistence/db';
import { requestPersistentStorageAndEstimate, songRepository } from '@/services/persistence/songRepository';
import { nativeFetch } from '../setup';

async function allocateFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.unref();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const addr = srv.address();
			if (!addr || typeof addr === 'string') {
				srv.close();
				reject(new Error('No pudimos reservar un puerto libre en 127.0.0.1'));
				return;
			}
			const { port } = addr;
			srv.close((closeErr) => {
				if (closeErr) reject(closeErr);
				else resolve(port);
			});
		});
	});
}

async function canConnectTcp(port: number): Promise<boolean> {
	return new Promise((resolve) => {
		const socket = net.createConnection({ port, host: '127.0.0.1' }, () => {
			socket.destroy();
			resolve(true);
		});
		socket.once('error', () => {
			socket.destroy();
			resolve(false);
		});
	});
}

async function waitForServerReady(port: number, proc: ChildProcess, stderrBuffer: string[]): Promise<void> {
	const deadline = Date.now() + 15000;
	while (Date.now() < deadline) {
		if (proc.exitCode !== null) {
			throw new Error(`server.py terminó antes de arrancar (${proc.exitCode}): ${stderrBuffer.join('')}`);
		}
		if (await canConnectTcp(port)) {
			try {
				const res = await nativeFetch(`http://127.0.0.1:${port}/api/health`);
				if (res.ok) return;
			} catch {
				// Aún iniciando uvicorn
			}
		}
		await new Promise((r) => setTimeout(r, 80));
	}
	throw new Error(`Timeout esperando /api/health en puerto ${port}. Stderr: ${stderrBuffer.join('')}`);
}

const SAMPLE_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Contrato Carpincho</work-title></work>
  <identification><creator type="composer">Carpincho Ensemble</creator></identification>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign><line>2</line></clef></attributes>
      <direction><sound tempo="120"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

describe('Contrato API cliente <-> server.py real', () => {
	let port = 0;
	let tmpDir = '';
	let serverProcess: ChildProcess | null = null;
	let previousFetch: typeof globalThis.fetch;

	beforeAll(async () => {
		port = await allocateFreePort();
		tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partituras-contract-'));
		const stderrChunks: string[] = [];

		serverProcess = spawn('python3', ['server.py'], {
			cwd: process.cwd(),
			env: {
				...process.env,
				PARTITURAS_PORT: String(port),
				PARTITURAS_DB_PATH: path.join(tmpDir, 'contract.db'),
				PARTITURAS_AUDIO_DIR: path.join(tmpDir, 'partituras_audio'),
				PARTITURAS_ENABLE_TEST_ROUTES: '1',
			},
			stdio: ['ignore', 'ignore', 'pipe'],
		});
		serverProcess.stderr?.on('data', (chunk: Buffer) => stderrChunks.push(chunk.toString('utf8')));

		await waitForServerReady(port, serverProcess, stderrChunks);

		previousFetch = globalThis.fetch;
		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
			const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
			if (rawUrl.startsWith('/api/')) {
				return nativeFetch(`http://127.0.0.1:${port}${rawUrl}`, init);
			}
			return nativeFetch(input, init);
		}) as typeof fetch;
	});

	beforeEach(async () => {
		await resetDatabaseForTests();
	});

	afterAll(async () => {
		if (previousFetch) {
			globalThis.fetch = previousFetch;
		}
		if (serverProcess && serverProcess.exitCode === null) {
			const exited = new Promise<void>((resolve) => {
				serverProcess?.once('exit', () => resolve());
				setTimeout(() => {
					serverProcess?.kill('SIGKILL');
					resolve();
				}, 2500);
			});
			serverProcess.kill('SIGTERM');
			await exited;
		}
		if (tmpDir) {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it('responde /api/health y métricas reales de disco en /api/storage-info', async () => {
		expect(await checkServerHealth(2500)).toBe(true);
		const storage = await requestPersistentStorageAndEstimate();
		expect(storage.persisted).toBe(true);
		expect(storage.dbBytes).toBeGreaterThan(0);
		expect(storage.freeDiskBytes).toBeGreaterThan(0);
		expect(storage.quotaBytes).toBeGreaterThan(0);
	});

	it('persiste, consulta por ID/hash y rechaza duplicados por contentHash con HTTP 409', async () => {
		const file = new File([SAMPLE_XML], 'contrato.musicxml', { type: 'application/xml' });
		const created = await songRepository.importFromFile(file);

		expect(created.title).toBe('Contrato Carpincho');
		const summaries = await songRepository.listSummaries();
		expect(summaries.map((s) => s.id)).toEqual([created.id]);

		const fetchedSummary = await songRepository.getSummaryById(created.id);
		expect(fetchedSummary?.contentHash).toBe(created.contentHash);

		const foundByHash = await songRepository.findByHash(created.contentHash);
		expect(foundByHash?.id).toBe(created.id);

		const full = await songRepository.loadFullSong(created.id);
		expect(full?.xmlContent).toContain('<work-title>Contrato Carpincho</work-title>');

		const duplicateAttempt = { ...full!, id: 'otro-id-duplicado' };
		await expect(songRepository.saveFullSongRecord(duplicateAttempt)).rejects.toBeInstanceOf(DuplicateSongError);
	});

	it('rechaza payloads inválidos en POST /api/songs con HTTP 422 Pydantic real', async () => {
		await expect(
			apiFetch('/api/songs', {
				method: 'POST',
				body: JSON.stringify({ id: 'incompleto' }),
			})
		).rejects.toMatchObject({
			name: 'ApiHttpError',
			status: 422,
			kind: 'client',
		});

		try {
			await apiFetch('/api/songs', {
				method: 'POST',
				body: JSON.stringify({ id: 'incompleto' }),
			});
		} catch (error) {
			expect(error).toBeInstanceOf(ApiHttpError);
		}
	});

	it('actualiza favoritos, etiquetas, colecciones y asignaciones en lote en SQLite real', async () => {
		const f1 = new File([SAMPLE_XML], 'uno.musicxml', { type: 'application/xml' });
		const f2 = new File([SAMPLE_XML.replace('Contrato Carpincho', 'Contrato Dos')], 'dos.musicxml', {
			type: 'application/xml',
		});
		const s1 = await songRepository.importFromFile(f1);
		const s2 = await songRepository.importFromFile(f2);

		const fav = await songRepository.toggleFavorite(s1.id);
		expect(fav?.favorite).toBe(true);

		const tagged = await songRepository.updateTags(s1.id, ['Ensayo', 'Batería', 'ensayo']);
		expect(tagged?.tags).toEqual(['Ensayo', 'Batería']);

		const col = await songRepository.createCollection('Setlist Vivo');
		const assigned = await songRepository.assignCollectionToSongs([s1.id, s2.id], col.id, true);
		expect(assigned).toHaveLength(2);
		for (const item of assigned) {
			expect(item.collectionIds).toContain(col.id);
		}
	});

	it('detecta disponibilidad real del audio y devuelve available=false cuando falta en disco', async () => {
		const file = new File([SAMPLE_XML], 'audio-test.musicxml', { type: 'application/xml' });
		const song = await songRepository.importFromFile(file);

		const audioPath = path.join(tmpDir, 'pista-contrato.mp3');
		fs.writeFileSync(audioPath, Buffer.from('ID3-CONTRACT-DATA'));
		await songRepository.attachAudioPath(song.id, audioPath, 32);

		expect(await songRepository.checkAudioAvailability(song.id, audioPath)).toEqual({ available: true });

		fs.unlinkSync(audioPath);
		const missing = await songRepository.checkAudioAvailability(song.id, audioPath);
		expect(missing.available).toBe(false);
		expect(missing.missingPath).toBe(audioPath);
		expect(missing.message).toBe(`Archivo no encontrado: ${audioPath}`);
	});
});
