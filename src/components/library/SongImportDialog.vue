<!--
  Modal nativo para importar una o múltiples partituras MusicXML (.musicxml, .xml, .mxl),
  carpetas completas o archivos arrastrados, o reemplazar la partitura de una canción existente.
-->
<script setup lang="ts">
	import { ref } from 'vue';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import {
		collectFilesFromDataTransfer,
		importScoreBatch,
		type BatchImportProgress,
		type BatchImportResult,
	} from '@/services/import/batchImportService';
	import type { SongSummary } from '@/types/music';

	const emit = defineEmits<{
		imported: [song: SongSummary];
		batchCompleted: [result: BatchImportResult];
	}>();

	const libraryStore = useLibraryStore();
	const dialogRef = ref<HTMLDialogElement | null>(null);
	const fileInputRef = ref<HTMLInputElement | null>(null);
	const folderInputRef = ref<HTMLInputElement | null>(null);
	const lyricsFileInputRef = ref<HTMLInputElement | null>(null);
	const replaceSongId = ref<string | null>(null);
	const replaceSongTitle = ref<string>('');
	const isImporting = ref(false);
	const isDragActive = ref(false);
	const errorMessage = ref<string | null>(null);
	const selectedFiles = ref<File[]>([]);
	const selectedLyricsFile = ref<File | null>(null);
	const batchProgress = ref<BatchImportProgress | null>(null);
	const batchResult = ref<BatchImportResult | null>(null);

	function resetSelectionState(): void {
		selectedFiles.value = [];
		selectedLyricsFile.value = null;
		errorMessage.value = null;
		batchProgress.value = null;
		batchResult.value = null;
		isDragActive.value = false;
		if (fileInputRef.value) fileInputRef.value.value = '';
		if (folderInputRef.value) folderInputRef.value.value = '';
		if (lyricsFileInputRef.value) lyricsFileInputRef.value.value = '';
	}

	function openForImport(): void {
		replaceSongId.value = null;
		replaceSongTitle.value = '';
		resetSelectionState();
		dialogRef.value?.showModal();
	}

	function openForReplace(song: SongSummary): void {
		replaceSongId.value = song.id;
		replaceSongTitle.value = song.title;
		resetSelectionState();
		dialogRef.value?.showModal();
	}

	function handleFileChange(event: Event): void {
		const input = event.target as HTMLInputElement;
		selectedFiles.value = Array.from(input.files ?? []);
		errorMessage.value = null;
		batchResult.value = null;
	}

	function handleLyricsFileChange(event: Event): void {
		const input = event.target as HTMLInputElement;
		selectedLyricsFile.value = input.files?.[0] ?? null;
		errorMessage.value = null;
	}

	async function handleDrop(event: DragEvent): Promise<void> {
		isDragActive.value = false;
		const files = await collectFilesFromDataTransfer(event.dataTransfer);
		if (files.length === 0) return;
		selectedFiles.value = replaceSongId.value ? files.slice(0, 1) : files;
		errorMessage.value = null;
		batchResult.value = null;
	}

	async function runBatchFiles(files: File[]): Promise<void> {
		const result = await importScoreBatch(files, (progress) => {
			batchProgress.value = progress;
		});
		batchProgress.value = null;
		batchResult.value = result;
		emit('batchCompleted', result);
	}

	async function handleSubmit(): Promise<void> {
		if (selectedFiles.value.length === 0) {
			errorMessage.value =
				'Elegí primero uno o más archivos .musicxml, .xml, .mxl, .json, .ly o .zip desde tu computadora.';
			return;
		}

		isImporting.value = true;
		errorMessage.value = null;
		batchProgress.value = null;
		batchResult.value = null;

		try {
			if (replaceSongId.value) {
				let song = await libraryStore.replaceSongScore(replaceSongId.value, selectedFiles.value[0]!);
				if (selectedLyricsFile.value) {
					song = await libraryStore.attachTerrLyrics(song.id, await selectedLyricsFile.value.text());
				}
				dialogRef.value?.close('imported');
				emit('imported', song);
				return;
			}

			const singleFile = selectedFiles.value.length === 1 ? selectedFiles.value[0] : undefined;
			const isSingleZip = singleFile ? /\.zip$/i.test(singleFile.name.trim()) : false;

			if (singleFile && !isSingleZip) {
				let song = await libraryStore.importSongFile(singleFile);
				if (selectedLyricsFile.value) {
					song = await libraryStore.attachTerrLyrics(song.id, await selectedLyricsFile.value.text());
				}
				dialogRef.value?.close('imported');
				emit('imported', song);
				return;
			}

			await runBatchFiles(selectedFiles.value);
		} catch (error) {
			errorMessage.value =
				error instanceof Error ? error.message : 'No pudimos procesar el archivo de partitura.';
		} finally {
			isImporting.value = false;
		}
	}

	async function retryFailedBatchFiles(): Promise<void> {
		const failed = batchResult.value?.failedFiles ?? [];
		if (failed.length === 0 || isImporting.value) return;
		selectedFiles.value = [...failed];
		isImporting.value = true;
		errorMessage.value = null;
		batchProgress.value = null;
		batchResult.value = null;
		try {
			await runBatchFiles(selectedFiles.value);
		} catch (error) {
			errorMessage.value =
				error instanceof Error ? error.message : 'No pudimos reintentar las partituras fallidas.';
		} finally {
			isImporting.value = false;
		}
	}

	function handleClose(): void {
		const dialog = dialogRef.value;
		if (dialog) dialog.returnValue = '';
	}

	function openFolderPicker(): void {
		const input = folderInputRef.value;
		if (!input) return;
		input.setAttribute('webkitdirectory', '');
		input.setAttribute('directory', '');
		input.click();
	}

	defineExpose({ openForImport, openForReplace });
</script>

<template>
	<dialog ref="dialogRef" aria-labelledby="import-dialog-title" closedby="closerequest" @close="handleClose">
		<div class="flex flex-col gap-4 p-5">
			<div class="flex items-start justify-between gap-3">
				<div>
					<h2 id="import-dialog-title" class="text-base font-bold text-[var(--text)]">
						{{ replaceSongId ? `Reemplazar partitura de "${replaceSongTitle}"` : 'Importar partituras' }}
					</h2>
					<p class="mt-0.5 text-xs text-[var(--text-muted)]">
						Formatos compatibles:
						<code>.musicxml</code>
						,
						<code>.xml</code>
						,
						<code>.mxl</code>
						,
						<code>.json</code>
						(Terr),
						<code>.ly</code>
						(LilyPond) y
						<code>.zip</code>
						(lote de partituras). Todo queda guardado localmente en SQLite.
					</p>
				</div>
				<button type="button" class="toolbar-btn" aria-label="Cerrar" @click="dialogRef?.close('cancel')">
					✕
				</button>
			</div>

			<form class="flex flex-col gap-4" @submit.prevent="handleSubmit">
				<div
					class="flex flex-col gap-3 rounded-lg border border-dashed p-4 text-sm transition-colors"
					:class="
						isDragActive
							? 'border-[var(--accent)] bg-[var(--bar-active-bg)]'
							: 'border-[var(--border)] bg-[var(--surface-subtle)]'
					"
					@dragover.prevent="isDragActive = true"
					@dragleave.prevent="isDragActive = false"
					@drop.prevent="handleDrop"
				>
					<label for="score-file-input" class="flex cursor-pointer flex-col gap-1.5">
						<span class="font-semibold text-[var(--text)]">
							{{
								replaceSongId
									? 'Seleccionar archivo de partitura'
									: 'Seleccionar uno o varios archivos (o arrastralos acá)'
							}}
						</span>
						<input
							id="score-file-input"
							ref="fileInputRef"
							type="file"
							:multiple="!replaceSongId"
							:accept="
								replaceSongId
									? '.musicxml,.xml,.mxl,.json,.ly,application/xml,text/xml,application/json,text/plain'
									: '.musicxml,.xml,.mxl,.json,.ly,.zip,application/xml,text/xml,application/json,application/zip,text/plain'
							"
							autofocus
							class="text-xs text-[var(--text-muted)] file:mr-3 file:cursor-pointer file:rounded file:border file:border-[var(--border)] file:bg-[var(--surface)] file:px-2.5 file:py-1 file:text-xs file:font-semibold"
							@change="handleFileChange"
						/>
					</label>

					<div
						v-if="!replaceSongId"
						class="flex flex-wrap items-center gap-2 border-t border-[var(--border)]/60 pt-2.5"
					>
						<input ref="folderInputRef" type="file" multiple class="hidden" @change="handleFileChange" />
						<button type="button" class="toolbar-btn text-xs" @click="openFolderPicker">
							Elegir carpeta completa
						</button>
						<span class="text-xs text-[var(--text-muted)]">
							Se importan automáticamente .musicxml, .xml, .mxl, .json, .ly y .zip con varias obras.
						</span>
					</div>

					<span v-if="selectedFiles.length === 1" class="text-xs font-medium text-[var(--accent)]">
						Archivo listo: {{ selectedFiles[0]?.name }}
					</span>
					<span v-else-if="selectedFiles.length > 1" class="text-xs font-medium text-[var(--accent)]">
						{{ selectedFiles.length }} archivos seleccionados listos para procesar.
					</span>
				</div>

				<label
					v-if="selectedFiles.length <= 1"
					class="flex flex-col gap-1 text-xs font-medium text-[var(--text-muted)]"
				>
					Letra separada opcional (JSON de pista vocal de Terr)
					<input
						ref="lyricsFileInputRef"
						type="file"
						accept=".json,application/json"
						class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-xs text-[var(--text)]"
						@change="handleLyricsFileChange"
					/>
					<span v-if="selectedLyricsFile" class="text-[var(--accent)]">
						Letra lista: {{ selectedLyricsFile.name }}
					</span>
				</label>

				<div
					v-if="batchProgress"
					class="flex flex-col gap-1.5 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2.5 text-xs text-[var(--text)]"
				>
					<p role="status" aria-live="polite">
						Procesando {{ batchProgress.processed }} de {{ batchProgress.total }}:
						<span class="font-medium">{{ batchProgress.currentFileName }}</span>
					</p>
					<progress
						class="carpincho-progress"
						:value="batchProgress.processed"
						:max="Math.max(1, batchProgress.total)"
						aria-label="Progreso de importación"
					/>
				</div>

				<div
					v-if="batchResult"
					role="status"
					aria-live="polite"
					class="flex flex-col gap-2 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs"
				>
					<p class="font-semibold text-[var(--text)]">
						Resumen del lote: {{ batchResult.imported.length }} importadas ·
						{{ batchResult.duplicates.length }} duplicadas · {{ batchResult.errors.length }} con error
						<span v-if="batchResult.ignoredCount > 0">
							· {{ batchResult.ignoredCount }} ignoradas por formato
						</span>
					</p>
					<ul v-if="batchResult.items.length > 0" class="flex max-h-48 flex-col gap-1 overflow-y-auto pr-1">
						<li
							v-for="(item, index) in batchResult.items"
							:key="`${item.fileName}-${index}`"
							class="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border)]/60 bg-[var(--surface)] px-2 py-1"
						>
							<span class="truncate font-medium text-[var(--text)]">{{ item.fileName }}</span>
							<span
								v-if="item.status === 'imported'"
								class="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300"
							>
								Importada
							</span>
							<span
								v-else-if="item.status === 'duplicate'"
								class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
							>
								Duplicada{{ item.existingTitle ? ` (${item.existingTitle})` : '' }}
							</span>
							<span
								v-else
								class="rounded bg-red-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-red-700 dark:text-red-300"
								:title="item.message"
							>
								Error: {{ item.message }}
							</span>
						</li>
					</ul>
					<div v-if="batchResult.failedFiles.length > 0" class="flex justify-end pt-1">
						<button
							type="button"
							class="toolbar-btn is-primary text-xs"
							:disabled="isImporting"
							@click="retryFailedBatchFiles"
						>
							Reintentar fallidas ({{ batchResult.failedFiles.length }})
						</button>
					</div>
				</div>

				<p
					v-if="errorMessage"
					role="alert"
					class="rounded-md border border-red-400/50 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-300"
				>
					{{ errorMessage }}
				</p>

				<div class="flex justify-end gap-2">
					<button type="button" class="toolbar-btn" @click="dialogRef?.close('cancel')">
						{{ batchResult ? 'Cerrar' : 'Cancelar' }}
					</button>
					<button v-if="!batchResult" type="submit" class="toolbar-btn is-primary" :disabled="isImporting">
						{{
							isImporting
								? 'Procesando...'
								: replaceSongId
									? 'Reemplazar'
									: selectedFiles.length > 1
										? `Importar (${selectedFiles.length})`
										: 'Importar'
						}}
					</button>
				</div>
			</form>
		</div>
	</dialog>
</template>
