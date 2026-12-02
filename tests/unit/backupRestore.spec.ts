/**
 * Pruebas de integración para exportación y restauración de respaldos .zip
 * (biblioteca completa, obra individual, preservación de audio/calibración e idempotencia).
 */
import JSZip from 'jszip';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { exportLibraryBackupZip, importBackupZip } from '@/services/persistence/backupService';
import { resetDatabaseForTests } from '@/services/persistence/db';

const makeXml = (title: string, bpm = 112) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>${title}</work-title></work>
  <identification><creator type="composer">Carpincho Backup</creator></identification>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><direction><sound tempo="${bpm}"/></direction><note><rest measure="yes"/><duration>16</duration><voice>1</voice></note></measure></part>
</score-partwise>`;

describe('Respaldo y restauración .zip de biblioteca', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('realiza round-trip completo preservando audio, calibración, favoritos, tags y colecciones', async () => {
		const store = useLibraryStore();
		await store.initialize();

		const song = await store.importSongFile(new File([makeXml('Obra Respaldo')], 'respaldo.musicxml'));
		await store.toggleFavorite(song.id);
		await store.updateSongTags(song.id, ['ensayo', 'acústico']);
		const col = await store.createCollection('Repertorio 2026');
		await store.assignCollectionToSongs([song.id], col.id, true);
		await store.saveSyncConfig(song.id, {
			initialOffsetSeconds: 1.4,
			referenceBpm: 118,
			playbackRate: 0.85,
			anchors: [{ id: 'a1', measureNumber: 1, beat: 1, audioTimeSeconds: 1.4 }],
		});
		await store.attachAudioFile(
			song.id,
			new File([new Uint8Array([82, 73, 70, 70, 9, 8, 7])], 'pista.wav', { type: 'audio/wav' }),
			42.5
		);

		const zipBlob = await exportLibraryBackupZip();
		expect(zipBlob.size).toBeGreaterThan(100);

		// Limpiamos la base local por completo y restauramos desde el zip
		await resetDatabaseForTests();
		setActivePinia(createPinia());
		const restoredStore = useLibraryStore();
		await restoredStore.initialize();

		const zipFile = new File([await zipBlob.arrayBuffer()], 'carpincho-backup.zip', {
			type: 'application/zip',
		});
		const result = await importBackupZip(zipFile);
		expect(result.restoredSongs).toBeGreaterThanOrEqual(1);

		await restoredStore.initialize(true);
		const restoredSong = restoredStore.songs.find((s) => s.title === 'Obra Respaldo');
		expect(restoredSong).toBeDefined();
		expect(restoredSong?.favorite).toBe(true);
		expect(restoredSong?.tags).toEqual(['ensayo', 'acústico']);
		expect(restoredSong?.syncConfig.initialOffsetSeconds).toBe(1.4);
		expect(restoredSong?.syncConfig.playbackRate).toBe(0.85);
		expect(restoredSong?.hasAudio).toBe(true);
		expect(restoredStore.collections.some((c) => c.name === 'Repertorio 2026')).toBe(true);

		const audio = await restoredStore.getAudioForSong(restoredSong!.id);
		expect(audio?.fileName).toBe('pista.wav');
		expect(audio?.durationSeconds).toBeCloseTo(42.5, 2);

		// Segunda restauración del mismo backup omite duplicados sin romper
		const secondPass = await importBackupZip(zipFile);
		expect(secondPass.restoredSongs).toBe(0);
		expect(secondPass.skippedDuplicates).toBeGreaterThanOrEqual(1);
	});

	it('exporta una sola canción por id y rechaza zips inválidos sin manifest.json', async () => {
		const store = useLibraryStore();
		await store.initialize();
		const target = await store.importSongFile(new File([makeXml('Solo Esta')], 'solo.musicxml'));
		await store.importSongFile(new File([makeXml('Otra Obra')], 'otra.musicxml'));

		const singleBlob = await exportLibraryBackupZip({ songIds: [target.id] });
		const parsedZip = await JSZip.loadAsync(await singleBlob.arrayBuffer());
		const manifest = JSON.parse(await parsedZip.file('manifest.json')!.async('string')) as {
			songs: Array<{ summary: { id: string } }>;
		};
		expect(manifest.songs).toHaveLength(1);
		expect(manifest.songs[0]?.summary.id).toBe(target.id);

		const badZip = new JSZip();
		badZip.file('nada.txt', 'hola');
		const badFile = new File([await badZip.generateAsync({ type: 'arraybuffer' })], 'malo.zip', {
			type: 'application/zip',
		});
		await expect(importBackupZip(badFile)).rejects.toThrow(/manifest/i);
	});
});
