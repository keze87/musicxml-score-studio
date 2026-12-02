/**
 * Servicio de importación masiva en cola (múltiples archivos, .zip, carpetas y drag-and-drop)
 * con concurrencia acotada, yield cooperativo al hilo principal y lectura del catálogo local en public/scores/manifest.json.
 */
import JSZip from 'jszip';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { DuplicateSongError } from '@/services/persistence/db';
import type { SongSummary } from '@/types/music';

export interface BatchImportProgress {
	processed: number;
	total: number;
	currentFileName: string;
}

export interface BatchImportIssue {
	fileName: string;
	message: string;
}

export type BatchImportItemStatus = 'imported' | 'duplicate' | 'error';

export interface BatchImportItemResult {
	fileName: string;
	status: BatchImportItemStatus;
	message?: string;
	existingTitle?: string;
	songId?: string;
}

export interface BatchImportResult {
	imported: SongSummary[];
	duplicates: BatchImportIssue[];
	errors: BatchImportIssue[];
	ignoredCount: number;
	items: BatchImportItemResult[];
	failedFiles: File[];
}

export interface PublicScoreManifestEntry {
	id: string;
	title: string;
	artist: string;
	instrument: string;
	file: string;
	contentHash?: string;
}

const SCORE_FILE_PATTERN = /\.(musicxml|xml|mxl|json|ly)$/i;
const ZIP_FILE_PATTERN = /\.zip$/i;
const BATCH_IMPORT_CONCURRENCY = 3;
const YIELD_BUDGET_MS = 50;

type SchedulerWithYield = {
	yield?: () => Promise<void>;
};

async function yieldToMainThread(): Promise<void> {
	const globalWithScheduler = globalThis as typeof globalThis & { scheduler?: SchedulerWithYield };
	if (typeof globalWithScheduler.scheduler?.yield === 'function') {
		await globalWithScheduler.scheduler.yield();
		return;
	}
	await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function isMacOsMetadataPath(path: string): boolean {
	const normalized = path.replaceAll('\\', '/');
	const segments = normalized.split('/');
	const baseName = segments.at(-1) ?? normalized;
	return segments.includes('__MACOSX') || baseName.startsWith('._');
}

function isManifestMetadataFile(fileName: string): boolean {
	const baseName = fileName.replaceAll('\\', '/').split('/').pop() ?? fileName;
	return baseName.toLowerCase() === 'manifest.json';
}

export function isSupportedScoreFileName(fileName: string): boolean {
	const trimmed = fileName.trim();
	if (!trimmed || isManifestMetadataFile(trimmed)) return false;
	return SCORE_FILE_PATTERN.test(trimmed);
}

interface ExpandedBatchInput {
	supportedFiles: File[];
	ignoredCount: number;
	archiveErrors: Array<{ file: File; message: string }>;
}

async function expandBatchInputFiles(files: Iterable<File>): Promise<ExpandedBatchInput> {
	const supportedFiles: File[] = [];
	const archiveErrors: Array<{ file: File; message: string }> = [];
	let ignoredCount = 0;

	for (const file of files) {
		if (isMacOsMetadataPath(file.name)) {
			continue;
		}
		if (ZIP_FILE_PATTERN.test(file.name.trim())) {
			try {
				const zip = await JSZip.loadAsync(await file.arrayBuffer());
				for (const entry of Object.values(zip.files)) {
					if (entry.dir || isMacOsMetadataPath(entry.name)) continue;
					const baseName = entry.name.split('/').pop() ?? entry.name;
					if (isManifestMetadataFile(baseName) || !isSupportedScoreFileName(baseName)) {
						ignoredCount += 1;
						continue;
					}
					const bytes = await entry.async('uint8array');
					const buffer = new ArrayBuffer(bytes.byteLength);
					new Uint8Array(buffer).set(bytes);
					supportedFiles.push(new File([buffer], baseName));
				}
			} catch (error) {
				const message =
					error instanceof Error ? error.message : `No se pudo abrir el archivo .zip "${file.name}".`;
				archiveErrors.push({ file, message });
			}
			continue;
		}

		if (isSupportedScoreFileName(file.name)) {
			supportedFiles.push(file);
		} else {
			ignoredCount += 1;
		}
	}

	return { supportedFiles, ignoredCount, archiveErrors };
}

async function readEntryRecursively(entry: FileSystemEntry): Promise<File[]> {
	if (entry.isFile) {
		return new Promise<File[]>((resolve) => {
			(entry as FileSystemFileEntry).file(
				(file) => resolve([file]),
				() => resolve([])
			);
		});
	}

	if (entry.isDirectory) {
		const reader = (entry as FileSystemDirectoryEntry).createReader();
		const entries: FileSystemEntry[] = [];
		const readChunk = (): Promise<FileSystemEntry[]> =>
			new Promise((resolve) => {
				reader.readEntries(
					(batch) => resolve(batch),
					() => resolve([])
				);
			});

		while (true) {
			const batch = await readChunk();
			if (batch.length === 0) break;
			entries.push(...batch);
		}

		const nested = await Promise.all(entries.map((child) => readEntryRecursively(child)));
		return nested.flat();
	}

	return [];
}

/**
 * Extrae todos los archivos desde un evento drag-and-drop, soportando carpetas vía webkitGetAsEntry.
 */
export async function collectFilesFromDataTransfer(dataTransfer: DataTransfer | null): Promise<File[]> {
	if (!dataTransfer) return [];
	const items = Array.from(dataTransfer.items ?? []);
	const hasEntries = items.some((item) => typeof item.webkitGetAsEntry === 'function');

	if (hasEntries) {
		const collected: File[] = [];
		for (const item of items) {
			const entry = item.webkitGetAsEntry?.();
			if (entry) {
				collected.push(...(await readEntryRecursively(entry)));
			} else {
				const fallbackFile = item.getAsFile();
				if (fallbackFile) collected.push(fallbackFile);
			}
		}
		if (collected.length > 0) return collected;
	}

	return Array.from(dataTransfer.files ?? []);
}

function classifyImportFailure(
	file: File,
	error: unknown
): { item: BatchImportItemResult; isDuplicate: boolean; message: string } {
	const message = error instanceof Error ? error.message : 'Error al importar la partitura.';
	if (error instanceof DuplicateSongError) {
		return {
			isDuplicate: true,
			message,
			item: {
				fileName: file.name,
				status: 'duplicate',
				message,
				...(error.existing?.title ? { existingTitle: error.existing.title } : {}),
			},
		};
	}
	return {
		isDuplicate: false,
		message,
		item: {
			fileName: file.name,
			status: 'error',
			message,
		},
	};
}

/**
 * Importa una lista de archivos o .zip en cola con concurrencia acotada y yield al hilo principal.
 */
export async function importScoreBatch(
	files: Iterable<File>,
	onProgress?: (progress: BatchImportProgress) => void
): Promise<BatchImportResult> {
	const store = useLibraryStore();
	const { supportedFiles, ignoredCount, archiveErrors } = await expandBatchInputFiles(files);

	const imported: SongSummary[] = [];
	const duplicates: BatchImportIssue[] = [];
	const errors: BatchImportIssue[] = [];
	const failedFiles: File[] = [];
	const orderedItems = new Array<BatchImportItemResult | undefined>(supportedFiles.length);

	for (const archiveError of archiveErrors) {
		errors.push({ fileName: archiveError.file.name, message: archiveError.message });
		failedFiles.push(archiveError.file);
	}

	if (supportedFiles.length > 0) {
		onProgress?.({
			processed: 0,
			total: supportedFiles.length,
			currentFileName: supportedFiles[0]!.name,
		});
	}

	let nextIndex = 0;
	let processedCount = 0;
	let nextYieldDeadline = performance.now() + YIELD_BUDGET_MS;

	const runWorker = async () => {
		while (nextIndex < supportedFiles.length) {
			const currentIndex = nextIndex;
			nextIndex += 1;
			const file = supportedFiles[currentIndex]!;

			try {
				const song = await store.importSongFile(file);
				imported.push(song);
				orderedItems[currentIndex] = {
					fileName: file.name,
					status: 'imported',
					songId: song.id,
				};
			} catch (error) {
				const classified = classifyImportFailure(file, error);
				orderedItems[currentIndex] = classified.item;
				if (classified.isDuplicate) {
					duplicates.push({ fileName: file.name, message: classified.message });
				} else {
					errors.push({ fileName: file.name, message: classified.message });
					failedFiles.push(file);
				}
			}

			processedCount += 1;
			onProgress?.({
				processed: processedCount,
				total: supportedFiles.length,
				currentFileName: file.name,
			});

			if (performance.now() >= nextYieldDeadline) {
				await yieldToMainThread();
				nextYieldDeadline = performance.now() + YIELD_BUDGET_MS;
			}
		}
	};

	const workerCount = Math.min(BATCH_IMPORT_CONCURRENCY, supportedFiles.length);
	await Promise.all(Array.from({ length: workerCount }, () => runWorker()));

	const archiveErrorItems: BatchImportItemResult[] = archiveErrors.map((err) => ({
		fileName: err.file.name,
		status: 'error',
		message: err.message,
	}));
	const items = [
		...archiveErrorItems,
		...orderedItems.filter((item): item is BatchImportItemResult => Boolean(item)),
	];

	return { imported, duplicates, errors, ignoredCount, items, failedFiles };
}

/**
 * Lee el manifiesto opcional de partituras estáticas en public/scores/manifest.json.
 */
export async function fetchPublicScoresManifest(): Promise<PublicScoreManifestEntry[]> {
	try {
		const response = await fetch('/scores/manifest.json');
		if (!response.ok) return [];
		const payload = (await response.json()) as { scores?: unknown };
		if (!Array.isArray(payload.scores)) return [];
		return payload.scores.filter(
			(item): item is PublicScoreManifestEntry =>
				Boolean(item) &&
				typeof item === 'object' &&
				typeof (item as PublicScoreManifestEntry).id === 'string' &&
				typeof (item as PublicScoreManifestEntry).title === 'string' &&
				typeof (item as PublicScoreManifestEntry).file === 'string'
		);
	} catch {
		return [];
	}
}

/**
 * Determina si una entrada del catálogo público ya existe en la biblioteca cargada.
 */
export function isCatalogEntryImported(
	entry: PublicScoreManifestEntry,
	existingSongs: readonly SongSummary[]
): boolean {
	const normalizedFile = entry.file.replace(/^\/+/, '').split('/').pop()?.toLowerCase() ?? '';
	const normalizedTitle = entry.title.trim().toLowerCase();
	const normalizedArtist = entry.artist.trim().toLowerCase();

	return existingSongs.some((song) => {
		if (entry.contentHash && song.contentHash === entry.contentHash) {
			return true;
		}
		if (normalizedFile && song.originalFileName.trim().toLowerCase() === normalizedFile) {
			return true;
		}
		return (
			Boolean(normalizedTitle) &&
			song.title.trim().toLowerCase() === normalizedTitle &&
			song.artist.trim().toLowerCase() === normalizedArtist
		);
	});
}

async function fetchCatalogFile(entry: PublicScoreManifestEntry): Promise<File> {
	const safePath = entry.file.replace(/^\/+/, '');
	const response = await fetch(`/scores/${safePath}`);
	if (!response.ok) {
		throw new Error(`No pudimos cargar "${entry.title}" desde el catálogo local.`);
	}
	const buffer = await response.arrayBuffer();
	const fileName = safePath.split('/').pop() || `${entry.id}.musicxml`;
	return new File([buffer], fileName, { type: 'application/vnd.recordare.musicxml' });
}

/**
 * Descarga una partitura del catálogo local estático y la guarda en SQLite vía la API local.
 */
export async function importPublicScoreEntry(entry: PublicScoreManifestEntry): Promise<SongSummary> {
	const file = await fetchCatalogFile(entry);
	const store = useLibraryStore();
	return store.importSongFile(file, {
		title: entry.title,
		artist: entry.artist,
		instrument: entry.instrument,
	});
}

/**
 * Importa todas las entradas faltantes del catálogo estático sin duplicar las ya existentes.
 */
export async function importAllPublicScores(
	entries: readonly PublicScoreManifestEntry[],
	existingSongs: readonly SongSummary[],
	onProgress?: (progress: BatchImportProgress) => void
): Promise<BatchImportResult> {
	const pending = entries.filter((entry) => !isCatalogEntryImported(entry, existingSongs));
	const imported: SongSummary[] = [];
	const duplicates: BatchImportIssue[] = [];
	const errors: BatchImportIssue[] = [];
	const items: BatchImportItemResult[] = [];
	const failedFiles: File[] = [];

	if (pending.length === 0) {
		return { imported, duplicates, errors, ignoredCount: 0, items, failedFiles };
	}

	onProgress?.({
		processed: 0,
		total: pending.length,
		currentFileName: pending[0]!.title,
	});

	for (let index = 0; index < pending.length; index += 1) {
		const entry = pending[index]!;
		let fetchedFile: File | null = null;
		try {
			fetchedFile = await fetchCatalogFile(entry);
			const store = useLibraryStore();
			const song = await store.importSongFile(fetchedFile, {
				title: entry.title,
				artist: entry.artist,
				instrument: entry.instrument,
			});
			imported.push(song);
			items.push({ fileName: fetchedFile.name, status: 'imported', songId: song.id });
		} catch (error) {
			const message = error instanceof Error ? error.message : 'Error al importar desde el catálogo.';
			const fileLabel = fetchedFile?.name ?? entry.file;
			if (error instanceof DuplicateSongError) {
				duplicates.push({ fileName: fileLabel, message });
				items.push({
					fileName: fileLabel,
					status: 'duplicate',
					message,
					...(error.existing?.title ? { existingTitle: error.existing.title } : {}),
				});
			} else {
				errors.push({ fileName: fileLabel, message });
				items.push({ fileName: fileLabel, status: 'error', message });
				if (fetchedFile) failedFiles.push(fetchedFile);
			}
		}

		onProgress?.({
			processed: index + 1,
			total: pending.length,
			currentFileName: entry.title,
		});
		await yieldToMainThread();
	}

	return { imported, duplicates, errors, ignoredCount: 0, items, failedFiles };
}
