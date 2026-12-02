/**
 * Servicio de exportación y restauración local de respaldos .zip (biblioteca completa o por obras).
 * Empaqueta metadatos, colecciones, partituras originales, modelos musicales y audio real
 * mediante JSZip cargado bajo demanda.
 */
import type JSZip from 'jszip';
import { importScoreFromXmlString } from '@/services/import/musicXmlImporter';
import { songRepository } from '@/services/persistence/songRepository';
import type { CollectionRecord, MusicalScoreModel, SongRecord, SongSummary } from '@/types/music';

interface BackupSongEntry {
	summary: SongSummary;
	scoreXmlPath: string;
	originalBytesPath?: string;
	modelPath?: string;
	audioPath?: string;
	audioMeta?: {
		fileName: string;
		mimeType: string;
		durationSeconds: number;
	};
}

interface BackupManifest {
	version: 1;
	exportedAt: string;
	collections: CollectionRecord[];
	songs: BackupSongEntry[];
}

export interface ExportBackupOptions {
	songIds?: string[];
	includeAudio?: boolean;
}

export interface BackupRestoreResult {
	restoredSongs: number;
	skippedDuplicates: number;
	restoredCollections: number;
	errors: string[];
}

export async function exportLibraryBackupZip(options: ExportBackupOptions = {}): Promise<Blob> {
	const { default: JSZip } = await import('jszip');
	const zip = new JSZip();
	const includeAudio = options.includeAudio ?? true;

	const allSummaries = await songRepository.listSummaries();
	const targetSummaries =
		options.songIds && options.songIds.length > 0
			? allSummaries.filter((song) => options.songIds!.includes(song.id))
			: allSummaries;

	const collections = await songRepository.listCollections();
	const entries: BackupSongEntry[] = [];

	for (const summary of targetSummaries) {
		const [fullSong, audioData] = await Promise.all([
			songRepository.loadFullSong(summary.id),
			includeAudio && summary.hasAudio
				? songRepository.getAudioBlobForSong(summary.id)
				: Promise.resolve(undefined),
		]);
		if (!fullSong) continue;

		const baseDir = `songs/${summary.id}`;
		const scoreXmlPath = `${baseDir}/score.musicxml`;
		zip.file(scoreXmlPath, fullSong.xmlContent);

		let originalBytesPath: string | undefined;
		if (fullSong.originalFileBytes) {
			originalBytesPath = `${baseDir}/original.bin`;
			zip.file(originalBytesPath, fullSong.originalFileBytes);
		}

		const modelPath = `${baseDir}/model.json`;
		zip.file(modelPath, JSON.stringify(fullSong.scoreModel));

		let audioPath: string | undefined;
		let audioMeta: BackupSongEntry['audioMeta'];
		if (audioData) {
			audioPath = `${baseDir}/audio.bin`;
			zip.file(audioPath, await audioData.blob.arrayBuffer());
			audioMeta = {
				fileName: audioData.record.fileName,
				mimeType: audioData.record.mimeType,
				durationSeconds: audioData.record.durationSeconds,
			};
		}

		entries.push({
			summary,
			scoreXmlPath,
			...(originalBytesPath ? { originalBytesPath } : {}),
			...(modelPath ? { modelPath } : {}),
			...(audioPath ? { audioPath } : {}),
			...(audioMeta ? { audioMeta } : {}),
		});
	}

	const manifest: BackupManifest = {
		version: 1,
		exportedAt: new Date().toISOString(),
		collections,
		songs: entries,
	};

	zip.file('manifest.json', JSON.stringify(manifest, null, 2));
	return zip.generateAsync({ type: 'blob' });
}

export async function importBackupZip(file: File): Promise<BackupRestoreResult> {
	const { default: JSZip } = await import('jszip');
	let zip: JSZip;
	try {
		zip = await JSZip.loadAsync(await file.arrayBuffer());
	} catch (error) {
		throw new Error('El archivo seleccionado no es un respaldo .zip válido.', { cause: error });
	}

	const manifestEntry = zip.file('manifest.json');
	if (!manifestEntry) {
		throw new Error('El respaldo .zip no contiene el archivo manifest.json.');
	}

	const manifest = JSON.parse(await manifestEntry.async('string')) as BackupManifest;
	if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.songs)) {
		throw new Error('El formato de manifest.json no es compatible con esta versión.');
	}

	const existingCollections = await songRepository.listCollections();
	const existingCollectionIds = new Set(existingCollections.map((c) => c.id));
	let restoredCollections = 0;

	for (const col of manifest.collections ?? []) {
		if (!existingCollectionIds.has(col.id)) {
			await songRepository.saveCollectionRecord(col);
			existingCollectionIds.add(col.id);
			restoredCollections += 1;
		}
	}

	const existingSongs = await songRepository.listSummaries();
	const existingByHash = new Set(existingSongs.map((s) => s.contentHash));
	const existingIds = new Set(existingSongs.map((s) => s.id));

	let restoredSongs = 0;
	let skippedDuplicates = 0;
	const errors: string[] = [];

	for (const entry of manifest.songs) {
		try {
			if (existingByHash.has(entry.summary.contentHash)) {
				skippedDuplicates += 1;
				continue;
			}

			const xmlEntry = zip.file(entry.scoreXmlPath);
			if (!xmlEntry) {
				errors.push(`Falta la partitura de "${entry.summary.title}".`);
				continue;
			}
			const xmlContent = await xmlEntry.async('string');

			const originalFileBytes = entry.originalBytesPath
				? await zip.file(entry.originalBytesPath)?.async('arraybuffer')
				: undefined;

			let model: MusicalScoreModel | undefined;
			if (entry.modelPath && zip.file(entry.modelPath)) {
				model = JSON.parse(await zip.file(entry.modelPath)!.async('string')) as MusicalScoreModel;
			} else {
				const parsed = await importScoreFromXmlString(
					xmlContent,
					entry.summary.originalFileName,
					entry.summary.sourceFormat,
					originalFileBytes
				);
				model = parsed.scoreModel;
			}

			const audioBytes =
				entry.audioPath && zip.file(entry.audioPath)
					? await zip.file(entry.audioPath)!.async('arraybuffer')
					: undefined;

			const targetId = existingIds.has(entry.summary.id) ? crypto.randomUUID() : entry.summary.id;
			existingIds.add(targetId);
			existingByHash.add(entry.summary.contentHash);

			const fullRecord: SongRecord = {
				...entry.summary,
				id: targetId,
				hasAudio: false,
				xmlContent,
				scoreModel: model,
			};
			await songRepository.saveFullSongRecord(fullRecord);

			if (audioBytes && entry.audioMeta) {
				const audioFile = new File([audioBytes], entry.audioMeta.fileName, {
					type: entry.audioMeta.mimeType || 'audio/mpeg',
				});
				await songRepository.attachAudioFile(targetId, audioFile, entry.audioMeta.durationSeconds);
			}

			restoredSongs += 1;
		} catch (error) {
			errors.push(
				`Error al restaurar "${entry.summary.title}": ${error instanceof Error ? error.message : 'desconocido'}`
			);
		}
	}

	return { restoredSongs, skippedDuplicates, restoredCollections, errors };
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement('a');
	link.href = url;
	link.download = fileName;
	document.body.appendChild(link);
	link.click();
	link.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
