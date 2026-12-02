<!--
  Pantalla de biblioteca local de partituras.
  Permite buscar, filtrar, ordenar, organizar en favoritos/colecciones/etiquetas,
  importar por lote o drag-and-drop, editar metadatos, asociar audio y operar por lote.
-->
<script setup lang="ts">
	import { computed, onMounted, ref, watch } from 'vue';
	import { useRouter } from 'vue-router';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import { useViewerStore } from '@/app/stores/useViewerStore';
	import SongImportDialog from '@/components/library/SongImportDialog.vue';
	import SongMetadataDialog from '@/components/library/SongMetadataDialog.vue';
	import ScoreSourceEditorDialog from '@/components/score/ScoreSourceEditorDialog.vue';
	import ConfirmDialog from '@/components/ui/ConfirmDialog.vue';
	import {
		DEFAULT_LIBRARY_FILTERS,
		filterAndSortSongs,
		type LibraryAudioFilter,
		type LibrarySortDirection,
		type LibrarySortField,
	} from '@/domain/library/libraryFilters';
	import {
		collectFilesFromDataTransfer,
		fetchPublicScoresManifest,
		importAllPublicScores,
		importPublicScoreEntry,
		importScoreBatch,
		isCatalogEntryImported,
		type BatchImportProgress,
		type BatchImportResult,
		type PublicScoreManifestEntry,
	} from '@/services/import/batchImportService';
	import { exportLibraryBackupZip, importBackupZip, triggerBlobDownload } from '@/services/persistence/backupService';
	import type { SongSummary } from '@/types/music';

	const PAGE_STEP = 50;

	const router = useRouter();
	const editingSourceSongId = ref<string | null>(null);
	const libraryStore = useLibraryStore();
	const viewerStore = useViewerStore();

	const searchQuery = ref(DEFAULT_LIBRARY_FILTERS.query);
	const selectedInstrument = ref(DEFAULT_LIBRARY_FILTERS.instrument);
	const audioFilter = ref<LibraryAudioFilter>(DEFAULT_LIBRARY_FILTERS.audioFilter);
	const onlyFavorites = ref(DEFAULT_LIBRARY_FILTERS.onlyFavorites);
	const selectedCollectionId = ref(DEFAULT_LIBRARY_FILTERS.collectionId);
	const selectedTag = ref(DEFAULT_LIBRARY_FILTERS.tag);
	const sortBy = ref<LibrarySortField>(DEFAULT_LIBRARY_FILTERS.sortBy);
	const sortDir = ref<LibrarySortDirection>(DEFAULT_LIBRARY_FILTERS.sortDir);

	const visibleLimit = ref(PAGE_STEP);
	const selectedSongIds = ref<Set<string>>(new Set());
	const newCollectionName = ref('');
	const batchCollectionTarget = ref('');

	const feedbackMessage = ref<string | null>(null);
	const errorMessage = ref<string | null>(null);
	const isDropActive = ref(false);
	const batchProgress = ref<BatchImportProgress | null>(null);
	const lastBatchResult = ref<BatchImportResult | null>(null);
	const catalogEntries = ref<PublicScoreManifestEntry[]>([]);
	const importingCatalogId = ref<string | null>(null);
	const isImportingAllCatalog = ref(false);

	const pendingCatalogCount = computed(
		() => catalogEntries.value.filter((entry) => !isCatalogEntryImported(entry, libraryStore.songs)).length
	);

	const importDialogRef = ref<InstanceType<typeof SongImportDialog> | null>(null);
	const metadataDialogRef = ref<InstanceType<typeof SongMetadataDialog> | null>(null);
	const confirmDialogRef = ref<InstanceType<typeof ConfirmDialog> | null>(null);
	const batchDeleteDialogRef = ref<InstanceType<typeof ConfirmDialog> | null>(null);
	const audioInputRef = ref<HTMLInputElement | null>(null);
	const backupInputRef = ref<HTMLInputElement | null>(null);
	const isBackupBusy = ref(false);

	const songPendingDelete = ref<SongSummary | null>(null);
	const songPendingAudioId = ref<string | null>(null);

	const storageBadgeLabel = computed(() => {
		const estimate = libraryStore.storageEstimate;
		if (estimate.persisted === 'unknown') {
			return 'Almacenamiento local: sin verificar';
		}
		const formatSize = (bytes: number) => {
			if (bytes <= 0) return '0 KB';
			if (bytes >= 1024 * 1024 * 1024) {
				return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
			}
			if (bytes >= 1024 * 1024) {
				return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
			}
			return `${Math.max(1, Math.round(bytes / 1024))} KB`;
		};
		if (
			typeof estimate.dbBytes === 'number' &&
			typeof estimate.audioBytes === 'number' &&
			typeof estimate.freeDiskBytes === 'number'
		) {
			return `DB ${formatSize(estimate.dbBytes)} · Audio ${formatSize(estimate.audioBytes)} · Libre ${formatSize(estimate.freeDiskBytes)}`;
		}
		if (!estimate.quotaBytes) return '';
		return `Usando ${formatSize(estimate.usageBytes)} de ${formatSize(estimate.quotaBytes)}`;
	});

	const availableInstruments = computed(() => {
		const set = new Set<string>();
		for (const song of libraryStore.songs) {
			if (song.instrument) set.add(song.instrument);
		}
		return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
	});

	const availableTags = computed(() => {
		const set = new Set<string>();
		for (const song of libraryStore.songs) {
			for (const tag of song.tags) {
				set.add(tag);
			}
		}
		return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
	});

	const filteredSongs = computed(() =>
		filterAndSortSongs(libraryStore.songs, {
			query: searchQuery.value,
			instrument: selectedInstrument.value,
			audioFilter: audioFilter.value,
			onlyFavorites: onlyFavorites.value,
			collectionId: selectedCollectionId.value,
			tag: selectedTag.value,
			sortBy: sortBy.value,
			sortDir: sortDir.value,
		})
	);

	const visibleSongs = computed(() => filteredSongs.value.slice(0, visibleLimit.value));
	const remainingCount = computed(() => Math.max(0, filteredSongs.value.length - visibleSongs.value.length));
	const selectedCount = computed(() => selectedSongIds.value.size);

	watch([searchQuery, selectedInstrument, audioFilter, onlyFavorites, selectedCollectionId, selectedTag], () => {
		visibleLimit.value = PAGE_STEP;
	});

	onMounted(async () => {
		await libraryStore.initialize();
		catalogEntries.value = await fetchPublicScoresManifest();
	});

	async function runLibraryBatchImport(files: File[]): Promise<void> {
		errorMessage.value = null;
		feedbackMessage.value = null;
		batchProgress.value = null;
		lastBatchResult.value = null;
		try {
			const result = await importScoreBatch(files, (progress) => {
				batchProgress.value = progress;
			});
			handleBatchCompleted(result);
		} catch (error) {
			errorMessage.value =
				error instanceof Error ? error.message : 'No pudimos importar los archivos arrastrados.';
		} finally {
			batchProgress.value = null;
		}
	}

	async function handleLibraryDrop(event: DragEvent): Promise<void> {
		isDropActive.value = false;
		const files = await collectFilesFromDataTransfer(event.dataTransfer);
		if (files.length === 0) return;
		await runLibraryBatchImport(files);
	}

	async function retryLastBatchFailed(): Promise<void> {
		const failed = lastBatchResult.value?.failedFiles ?? [];
		if (failed.length === 0) return;
		await runLibraryBatchImport(failed);
	}

	async function handleImportCatalogEntry(entry: PublicScoreManifestEntry): Promise<void> {
		importingCatalogId.value = entry.id;
		errorMessage.value = null;
		feedbackMessage.value = null;
		try {
			const song = await importPublicScoreEntry(entry);
			feedbackMessage.value = `Partitura "${song.title}" agregada desde el catálogo incluido.`;
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos importar del catálogo.';
		} finally {
			importingCatalogId.value = null;
		}
	}

	async function handleImportAllCatalog(): Promise<void> {
		if (pendingCatalogCount.value === 0 || isImportingAllCatalog.value) return;
		isImportingAllCatalog.value = true;
		errorMessage.value = null;
		feedbackMessage.value = null;
		batchProgress.value = null;
		lastBatchResult.value = null;
		try {
			const result = await importAllPublicScores(catalogEntries.value, libraryStore.songs, (progress) => {
				batchProgress.value = progress;
			});
			handleBatchCompleted(result);
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos importar todo el catálogo.';
		} finally {
			batchProgress.value = null;
			isImportingAllCatalog.value = false;
		}
	}

	function handleBatchCompleted(result: BatchImportResult): void {
		lastBatchResult.value = result;
		const parts = [
			`${result.imported.length} importadas`,
			`${result.duplicates.length} duplicadas`,
			`${result.errors.length} con error`,
		];
		feedbackMessage.value = `Importación por lote finalizada: ${parts.join(' · ')}.`;
		if (result.errors.length > 0 && result.imported.length === 0) {
			errorMessage.value = result.errors[0]?.message ?? 'Falló la importación del lote.';
		}
	}

	function openSongInViewer(song: SongSummary): void {
		viewerStore.setActiveSongId(song.id);
		void router.push(`/visor/${song.id}`);
	}

	function triggerAudioPicker(songId: string): void {
		songPendingAudioId.value = songId;
		if (audioInputRef.value) {
			audioInputRef.value.value = '';
			audioInputRef.value.click();
		}
	}

	async function handleAudioFileSelected(event: Event): Promise<void> {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		const targetId = songPendingAudioId.value;
		if (!file || !targetId) return;

		errorMessage.value = null;
		feedbackMessage.value = null;
		try {
			await libraryStore.attachAudioFile(targetId, file, 0);
			feedbackMessage.value = `Grabación "${file.name}" asociada y guardada localmente.`;
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No se pudo guardar el audio.';
		}
	}

	function requestDeleteSong(song: SongSummary): void {
		songPendingDelete.value = song;
		confirmDialogRef.value?.open();
	}

	async function confirmDeleteSong(): Promise<void> {
		const target = songPendingDelete.value;
		songPendingDelete.value = null;
		if (!target) return;

		await libraryStore.deleteSong(target.id);
		selectedSongIds.value.delete(target.id);
		if (viewerStore.activeSongId === target.id && libraryStore.sortedSongs[0]) {
			viewerStore.setActiveSongId(libraryStore.sortedSongs[0].id);
		}
		feedbackMessage.value = `"${target.title}" se eliminó de la biblioteca.`;
	}

	function toggleSongSelected(songId: string): void {
		const next = new Set(selectedSongIds.value);
		if (next.has(songId)) next.delete(songId);
		else next.add(songId);
		selectedSongIds.value = next;
	}

	function clearSelection(): void {
		selectedSongIds.value = new Set();
	}

	async function handleCreateCollection(): Promise<void> {
		errorMessage.value = null;
		try {
			const created = await libraryStore.createCollection(newCollectionName.value);
			newCollectionName.value = '';
			batchCollectionTarget.value = created.id;
			feedbackMessage.value = `Colección "${created.name}" creada.`;
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos crear la colección.';
		}
	}

	async function handleDeleteActiveCollection(): Promise<void> {
		if (selectedCollectionId.value === 'all') return;
		const targetId = selectedCollectionId.value;
		await libraryStore.deleteCollection(targetId);
		selectedCollectionId.value = 'all';
		feedbackMessage.value = 'Colección eliminada.';
	}

	async function handleBatchAssignCollection(assign: boolean): Promise<void> {
		if (!batchCollectionTarget.value || selectedSongIds.value.size === 0) return;
		await libraryStore.assignCollectionToSongs(
			Array.from(selectedSongIds.value),
			batchCollectionTarget.value,
			assign
		);
		feedbackMessage.value = assign ? 'Obras agregadas a la colección.' : 'Obras quitadas de la colección.';
	}

	async function confirmBatchDelete(): Promise<void> {
		const ids = Array.from(selectedSongIds.value);
		if (ids.length === 0) return;
		await libraryStore.batchDeleteSongs(ids);
		selectedSongIds.value = new Set();
		feedbackMessage.value = `${ids.length} obras eliminadas de la biblioteca.`;
	}

	function handleImported(song: SongSummary): void {
		feedbackMessage.value = `Partitura "${song.title}" guardada en tu biblioteca.`;
	}

	function handleMetadataSaved(song: SongSummary): void {
		feedbackMessage.value = `Metadatos actualizados para "${song.title}".`;
	}

	async function handleExportBackup(songIds?: string[]): Promise<void> {
		isBackupBusy.value = true;
		errorMessage.value = null;
		feedbackMessage.value = null;
		try {
			const blob = await exportLibraryBackupZip({ songIds, includeAudio: true });
			const dateStamp = new Date().toISOString().slice(0, 10);
			const fileName =
				songIds && songIds.length > 0
					? `carpincho-seleccion-${dateStamp}.zip`
					: `carpincho-biblioteca-${dateStamp}.zip`;
			triggerBlobDownload(blob, fileName);
			feedbackMessage.value = `Respaldo "${fileName}" generado correctamente.`;
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos exportar el respaldo.';
		} finally {
			isBackupBusy.value = false;
		}
	}

	function triggerRestoreBackupPicker(): void {
		if (backupInputRef.value) {
			backupInputRef.value.value = '';
			backupInputRef.value.click();
		}
	}

	async function handleRestoreBackupSelected(event: Event): Promise<void> {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (!file) return;

		isBackupBusy.value = true;
		errorMessage.value = null;
		feedbackMessage.value = null;
		try {
			const result = await importBackupZip(file);
			await libraryStore.initialize(true);
			feedbackMessage.value = `Respaldo restaurado: ${result.restoredSongs} obras agregadas · ${result.skippedDuplicates} ya existentes · ${result.restoredCollections} colecciones.`;
			if (result.errors.length > 0) {
				errorMessage.value = result.errors[0] ?? 'Hubo errores al restaurar algunas obras.';
			}
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos restaurar el respaldo.';
		} finally {
			isBackupBusy.value = false;
		}
	}
</script>

<template>
	<main
		class="relative mx-auto flex w-full max-w-6xl flex-1 flex-col gap-5 px-3 py-6 sm:px-6"
		@dragover.prevent="isDropActive = true"
		@dragleave.self="isDropActive = false"
		@drop.prevent="handleLibraryDrop"
	>
		<div
			v-if="isDropActive"
			class="pointer-events-none fixed inset-0 z-40 flex items-center justify-center bg-[var(--bg)]/80 backdrop-blur-xs"
		>
			<div
				class="rounded-2xl border-2 border-dashed border-[var(--accent)] bg-[var(--surface)] px-8 py-6 text-center shadow-lg"
			>
				<p class="text-base font-bold text-[var(--text)]">Soltá tus archivos, carpetas o .zip acá</p>
				<p class="mt-1 text-xs text-[var(--text-muted)]">
					Se importarán todas las partituras .musicxml, .xml, .mxl, .json (Terr), .ly (LilyPond) y .zip
				</p>
			</div>
		</div>

		<div class="flex flex-wrap items-end justify-between gap-4 border-b border-[var(--border)] pb-4">
			<div>
				<h1 class="text-xl font-bold tracking-tight text-[var(--text)] sm:text-2xl">
					Biblioteca de partituras
				</h1>
				<p class="mt-1 text-sm text-[var(--text-muted)]">
					Tus partituras, rutas de audio y calibraciones persisten en SQLite (
					<code>DB/partituras.db</code>
					) sin salir de tu computadora.
				</p>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<button
					type="button"
					class="toolbar-btn"
					:disabled="isBackupBusy || libraryStore.songs.length === 0"
					@click="handleExportBackup()"
				>
					Exportar respaldo
				</button>
				<button type="button" class="toolbar-btn" :disabled="isBackupBusy" @click="triggerRestoreBackupPicker">
					Restaurar respaldo
				</button>
				<button type="button" class="toolbar-btn is-primary" @click="importDialogRef?.openForImport()">
					+ Importar partitura
				</button>
			</div>
		</div>

		<!-- Búsqueda, ordenamiento y filtros rápidos -->
		<div class="flex flex-wrap items-center gap-2.5">
			<label for="library-search" class="sr-only">Buscar canciones en la biblioteca</label>
			<input
				id="library-search"
				v-model="searchQuery"
				type="search"
				placeholder="Buscar por título, artista, instrumento o etiqueta..."
				class="min-w-[14rem] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm text-[var(--text)]"
			/>

			<select
				v-model="selectedInstrument"
				aria-label="Filtrar por instrumento"
				class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs text-[var(--text)]"
			>
				<option value="all">Todos los instrumentos</option>
				<option v-for="inst in availableInstruments" :key="inst" :value="inst">{{ inst }}</option>
			</select>

			<select
				v-model="audioFilter"
				aria-label="Filtrar por audio"
				class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs text-[var(--text)]"
			>
				<option value="all">Todas (audio)</option>
				<option value="with-audio">Con audio real</option>
				<option value="without-audio">Sin audio</option>
			</select>

			<select
				v-if="availableTags.length > 0"
				v-model="selectedTag"
				aria-label="Filtrar por etiqueta"
				class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs text-[var(--text)]"
			>
				<option value="all">Todas las etiquetas</option>
				<option v-for="tag in availableTags" :key="tag" :value="tag">#{{ tag }}</option>
			</select>

			<button
				type="button"
				class="toolbar-btn text-xs"
				:class="{ 'is-primary': onlyFavorites }"
				@click="onlyFavorites = !onlyFavorites"
			>
				★ Favoritas
			</button>

			<select
				v-model="sortBy"
				aria-label="Ordenar biblioteca"
				class="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs text-[var(--text)]"
			>
				<option value="updatedAt">Recientes</option>
				<option value="lastOpenedAt">Últimas abiertas</option>
				<option value="title">Título</option>
				<option value="artist">Artista</option>
				<option value="baseBpm">BPM</option>
			</select>

			<button
				type="button"
				class="toolbar-btn text-xs"
				:aria-label="sortDir === 'asc' ? 'Orden ascendente' : 'Orden descendente'"
				@click="sortDir = sortDir === 'asc' ? 'desc' : 'asc'"
			>
				{{ sortDir === 'asc' ? '↑' : '↓' }}
			</button>

			<span class="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
				{{ filteredSongs.length }} {{ filteredSongs.length === 1 ? 'obra' : 'obras' }}
			</span>
			<span
				v-if="storageBadgeLabel"
				class="rounded-md border border-[var(--border)] bg-[var(--surface-soft)] px-2.5 py-1 text-xs text-[var(--text-muted)] tabular-nums"
			>
				{{ storageBadgeLabel }}
			</span>
		</div>

		<!-- Colecciones / Setlists -->
		<div
			class="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5"
		>
			<span class="text-xs font-semibold text-[var(--text-muted)]">Colecciones:</span>
			<button
				type="button"
				class="toolbar-btn text-xs"
				:class="{ 'is-primary': selectedCollectionId === 'all' }"
				@click="selectedCollectionId = 'all'"
			>
				Todas
			</button>
			<button
				v-for="col in libraryStore.collections"
				:key="col.id"
				type="button"
				class="toolbar-btn text-xs"
				:class="{ 'is-primary': selectedCollectionId === col.id }"
				@click="selectedCollectionId = col.id"
			>
				{{ col.name }}
			</button>
			<button
				v-if="selectedCollectionId !== 'all'"
				type="button"
				class="toolbar-btn text-xs text-red-700 dark:text-red-400"
				@click="handleDeleteActiveCollection"
			>
				Borrar colección
			</button>

			<form class="ml-auto flex items-center gap-1.5" @submit.prevent="handleCreateCollection">
				<input
					v-model="newCollectionName"
					type="text"
					placeholder="Nueva colección..."
					aria-label="Nombre de nueva colección"
					class="w-36 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-xs text-[var(--text)]"
				/>
				<button type="submit" class="toolbar-btn text-xs">+ Crear</button>
			</form>
		</div>

		<!-- Barra de acciones por lote -->
		<div
			v-if="selectedCount > 0"
			class="flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--accent)]/50 bg-[var(--bar-active-bg)] px-4 py-2.5 text-xs"
		>
			<span class="font-bold text-[var(--text)]">{{ selectedCount }} seleccionadas</span>

			<template v-if="libraryStore.collections.length > 0">
				<select
					v-model="batchCollectionTarget"
					aria-label="Elegir colección para lote"
					class="rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-xs text-[var(--text)]"
				>
					<option value="">Elegir colección...</option>
					<option v-for="col in libraryStore.collections" :key="col.id" :value="col.id">
						{{ col.name }}
					</option>
				</select>
				<button
					type="button"
					class="toolbar-btn text-xs"
					:disabled="!batchCollectionTarget"
					@click="handleBatchAssignCollection(true)"
				>
					Agregar a colección
				</button>
				<button
					type="button"
					class="toolbar-btn text-xs"
					:disabled="!batchCollectionTarget"
					@click="handleBatchAssignCollection(false)"
				>
					Quitar de colección
				</button>
			</template>

			<button
				type="button"
				class="toolbar-btn ml-auto text-xs"
				:disabled="isBackupBusy"
				@click="handleExportBackup(Array.from(selectedSongIds))"
			>
				Exportar .zip
			</button>
			<button
				type="button"
				class="toolbar-btn text-xs text-red-700 dark:text-red-400"
				@click="batchDeleteDialogRef?.open()"
			>
				Eliminar seleccionadas
			</button>
			<button type="button" class="toolbar-btn text-xs" @click="clearSelection">Deseleccionar</button>
		</div>

		<div
			v-if="batchProgress"
			class="flex flex-col gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-3.5 py-2.5 text-sm text-[var(--text)]"
		>
			<p role="status" aria-live="polite">
				Importando {{ batchProgress.processed }} de {{ batchProgress.total }}:
				<span class="font-medium">{{ batchProgress.currentFileName }}</span>
			</p>
			<progress
				class="carpincho-progress"
				:value="batchProgress.processed"
				:max="Math.max(1, batchProgress.total)"
				aria-label="Progreso de importación masiva"
			/>
		</div>

		<section
			v-if="lastBatchResult && lastBatchResult.items.length > 0"
			aria-label="Resumen de importación reciente"
			class="flex flex-col gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 text-xs"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<p class="font-semibold text-[var(--text)]">
					Último lote: {{ lastBatchResult.imported.length }} importadas ·
					{{ lastBatchResult.duplicates.length }} duplicadas · {{ lastBatchResult.errors.length }} con error
					<span v-if="lastBatchResult.ignoredCount > 0">
						· {{ lastBatchResult.ignoredCount }} ignoradas por formato
					</span>
				</p>
				<div class="flex items-center gap-2">
					<button
						v-if="lastBatchResult.failedFiles.length > 0"
						type="button"
						class="toolbar-btn is-primary text-xs"
						@click="retryLastBatchFailed"
					>
						Reintentar fallidas ({{ lastBatchResult.failedFiles.length }})
					</button>
					<button type="button" class="toolbar-btn text-xs" @click="lastBatchResult = null">Cerrar</button>
				</div>
			</div>
			<ul class="flex max-h-40 flex-col gap-1 overflow-y-auto pr-1">
				<li
					v-for="(item, index) in lastBatchResult.items"
					:key="`${item.fileName}-${index}`"
					class="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--border)]/60 bg-[var(--surface-subtle)] px-2.5 py-1"
				>
					<span class="truncate font-medium text-[var(--text)]">{{ item.fileName }}</span>
					<span
						v-if="item.status === 'imported'"
						class="font-semibold text-emerald-700 dark:text-emerald-300"
					>
						Importada
					</span>
					<span
						v-else-if="item.status === 'duplicate'"
						class="font-semibold text-amber-700 dark:text-amber-300"
					>
						Duplicada{{ item.existingTitle ? ` (${item.existingTitle})` : '' }}
					</span>
					<span v-else class="font-semibold text-red-700 dark:text-red-300">Error: {{ item.message }}</span>
				</li>
			</ul>
		</section>

		<section
			v-if="catalogEntries.length > 0"
			aria-label="Catálogo incluido"
			class="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
		>
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h2 class="text-sm font-bold text-[var(--text)]">Catálogo incluido</h2>
				<button
					v-if="pendingCatalogCount > 0"
					type="button"
					class="toolbar-btn is-primary text-xs"
					:disabled="isImportingAllCatalog || importingCatalogId !== null"
					@click="handleImportAllCatalog"
				>
					{{
						isImportingAllCatalog
							? 'Importando catálogo...'
							: `Importar todo el catálogo (${pendingCatalogCount})`
					}}
				</button>
			</div>
			<div class="mt-2.5 flex flex-wrap gap-2">
				<button
					v-for="entry in catalogEntries"
					:key="entry.id"
					type="button"
					class="toolbar-btn text-xs"
					:disabled="
						importingCatalogId === entry.id ||
						isImportingAllCatalog ||
						isCatalogEntryImported(entry, libraryStore.songs)
					"
					@click="handleImportCatalogEntry(entry)"
				>
					{{
						isCatalogEntryImported(entry, libraryStore.songs)
							? `✓ En biblioteca · ${entry.artist} — ${entry.title}`
							: importingCatalogId === entry.id
								? 'Importando...'
								: `+ ${entry.artist} — ${entry.title}`
					}}
				</button>
			</div>
		</section>

		<p
			v-if="feedbackMessage"
			role="status"
			class="rounded-lg border border-[var(--accent)]/40 bg-[var(--bar-active-bg)] px-3.5 py-2 text-sm font-medium text-[var(--text)]"
		>
			{{ feedbackMessage }}
		</p>

		<p
			v-if="errorMessage"
			role="alert"
			class="rounded-lg border border-red-400/50 bg-red-500/10 px-3.5 py-2 text-sm font-medium text-red-600 dark:text-red-300"
		>
			{{ errorMessage }}
		</p>

		<div
			v-if="libraryStore.isLoading"
			class="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]"
		>
			Cargando biblioteca local...
		</div>

		<div
			v-else-if="filteredSongs.length === 0"
			class="rounded-xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center"
		>
			<p class="text-sm font-semibold text-[var(--text)]">No hay partituras que coincidan con los filtros.</p>
			<p class="mt-1 text-xs text-[var(--text-muted)]">
				Probá limpiar los filtros o importá archivos .musicxml, .xml, .mxl, .json, .ly o .zip desde tu
				computadora.
			</p>
		</div>

		<ul v-else class="flex flex-col gap-3" aria-label="Lista de canciones">
			<li
				v-for="song in visibleSongs"
				:key="song.id"
				class="flex flex-col justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-xs sm:flex-row sm:items-center"
			>
				<div class="flex min-w-0 items-start gap-3">
					<input
						type="checkbox"
						:checked="selectedSongIds.has(song.id)"
						:aria-label="`Seleccionar ${song.title}`"
						class="mt-1 h-4 w-4 cursor-pointer accent-[var(--accent)]"
						@change="toggleSongSelected(song.id)"
					/>

					<button
						type="button"
						class="mt-0.5 text-base leading-none transition-transform hover:scale-110"
						:class="song.favorite ? 'text-amber-500' : 'text-[var(--text-muted)]'"
						:aria-label="
							song.favorite ? `Quitar ${song.title} de favoritas` : `Marcar ${song.title} como favorita`
						"
						@click="libraryStore.toggleFavorite(song.id)"
					>
						{{ song.favorite ? '★' : '☆' }}
					</button>

					<div class="min-w-0 flex-1">
						<div class="flex flex-wrap items-center gap-2">
							<h2 class="truncate text-base font-bold text-[var(--text)]">{{ song.title }}</h2>
							<button
								v-for="tag in song.tags"
								:key="tag"
								type="button"
								class="rounded-full border border-[var(--border)] bg-[var(--surface-soft)] px-2 py-0.5 text-[0.7rem] text-[var(--text-muted)] hover:text-[var(--text)]"
								@click="selectedTag = selectedTag === tag ? 'all' : tag"
							>
								#{{ tag }}
							</button>
						</div>

						<p class="mt-0.5 text-sm text-[var(--text-muted)]">
							{{ song.artist }} · {{ song.instrument }} ·
							<span class="tabular-nums">{{ song.totalMeasures }} compases</span>
							·
							<span class="tabular-nums">
								{{ song.timeSignature.beats }}/{{ song.timeSignature.beatType }}
							</span>
							·
							<span class="tabular-nums">{{ song.baseBpm }} BPM</span>
						</p>

						<p class="mt-1 text-xs text-[var(--text-muted)]">
							<span v-if="song.hasAudio" class="font-semibold text-[var(--accent)]">
								Audio real: {{ song.audioFileName }}
							</span>
							<span v-else>Sin grabación asociada (modo metrónomo / guía)</span>
						</p>
					</div>
				</div>

				<div class="flex flex-wrap items-center gap-2">
					<button type="button" class="toolbar-btn is-primary" @click="openSongInViewer(song)">
						Abrir en visor
					</button>
					<button type="button" class="toolbar-btn" @click="triggerAudioPicker(song.id)">
						{{ song.hasAudio ? 'Cambiar audio' : 'Asociar audio' }}
					</button>
					<button type="button" class="toolbar-btn" @click="importDialogRef?.openForReplace(song)">
						Reemplazar partitura
					</button>
					<button type="button" class="toolbar-btn" @click="editingSourceSongId = song.id">
						Editar XML / JSON
					</button>
					<button type="button" class="toolbar-btn" @click="metadataDialogRef?.openForSong(song)">
						Editar
					</button>
					<button
						type="button"
						class="toolbar-btn text-red-700 dark:text-red-400"
						@click="requestDeleteSong(song)"
					>
						Eliminar
					</button>
				</div>
			</li>
		</ul>

		<div v-if="remainingCount > 0" class="flex justify-center pt-1">
			<button type="button" class="toolbar-btn" @click="visibleLimit += PAGE_STEP">
				Mostrar {{ Math.min(PAGE_STEP, remainingCount) }} más ({{ remainingCount }} restantes)
			</button>
		</div>

		<input
			ref="audioInputRef"
			type="file"
			accept="audio/*"
			class="hidden"
			aria-label="Seleccionar archivo de audio real"
			@change="handleAudioFileSelected"
		/>

		<input
			ref="backupInputRef"
			type="file"
			accept=".zip,application/zip"
			class="hidden"
			aria-label="Seleccionar archivo de respaldo zip"
			@change="handleRestoreBackupSelected"
		/>

		<SongImportDialog ref="importDialogRef" @imported="handleImported" @batch-completed="handleBatchCompleted" />
		<SongMetadataDialog ref="metadataDialogRef" @saved="handleMetadataSaved" />
		<ScoreSourceEditorDialog
			:open="editingSourceSongId !== null"
			:song-id="editingSourceSongId"
			@close="editingSourceSongId = null"
			@saved="() => (feedbackMessage = 'Partitura actualizada en SQLite.')"
		/>
		<ConfirmDialog
			ref="confirmDialogRef"
			title="Eliminar canción de la biblioteca"
			:message="`¿Seguro querés eliminar '${songPendingDelete?.title ?? ''}' junto con su archivo de audio asociado? Esta acción no se puede deshacer.`"
			confirm-label="Sí, eliminar"
			cancel-label="Cancelar"
			@confirm="confirmDeleteSong"
		/>
		<ConfirmDialog
			ref="batchDeleteDialogRef"
			title="Eliminar obras seleccionadas"
			:message="`¿Seguro querés eliminar las ${selectedCount} obras seleccionadas junto con sus audios? Esta acción no se puede deshacer.`"
			confirm-label="Sí, eliminar lote"
			cancel-label="Cancelar"
			@confirm="confirmBatchDelete"
		/>
	</main>
</template>
