<!--
  Editor integrado de código fuente (MusicXML o JSON de Terr) para modificar cualquier partitura
  directamente desde el visor o la biblioteca y guardar los cambios en SQLite (`DB/partituras.db`).
-->
<script setup lang="ts">
	import { computed, ref, watch } from 'vue';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import type { SongRecord } from '@/types/music';

	const props = defineProps<{
		open: boolean;
		songId: string | null;
	}>();

	const emit = defineEmits<{
		(e: 'close'): void;
		(e: 'saved', songId: string): void;
	}>();

	const libraryStore = useLibraryStore();
	const dialogRef = ref<HTMLDialogElement | null>(null);

	const isLoading = ref(false);
	const isSaving = ref(false);
	const copied = ref(false);
	const errorMessage = ref<string | null>(null);
	const loadedSong = ref<SongRecord | null>(null);
	const editFormat = ref<'xml' | 'terr' | 'lilypond'>('xml');
	const draftContent = ref('');

	const hasTerrSource = computed(
		() => loadedSong.value?.sourceFormat === 'terr' && Boolean(loadedSong.value?.sourceContent)
	);
	const hasLilypondSource = computed(
		() => loadedSong.value?.sourceFormat === 'lilypond' && Boolean(loadedSong.value?.sourceContent)
	);

	function formatJsonPretty(raw: string): string {
		try {
			return JSON.stringify(JSON.parse(raw), null, 2);
		} catch {
			return raw;
		}
	}

	async function loadSongIntoEditor(id: string): Promise<void> {
		isLoading.value = true;
		errorMessage.value = null;
		loadedSong.value = null;
		try {
			const full = await libraryStore.loadFullSong(id);
			if (!full) {
				errorMessage.value = 'No pudimos cargar el archivo fuente de esta partitura.';
				return;
			}
			loadedSong.value = full;
			if (full.sourceFormat === 'terr' && full.sourceContent) {
				editFormat.value = 'terr';
				draftContent.value = formatJsonPretty(full.sourceContent);
			} else if (full.sourceFormat === 'lilypond' && full.sourceContent) {
				editFormat.value = 'lilypond';
				draftContent.value = full.sourceContent;
			} else {
				editFormat.value = 'xml';
				draftContent.value = full.xmlContent;
			}
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'Error al abrir el editor.';
		} finally {
			isLoading.value = false;
		}
	}

	watch(
		() => props.open,
		(isOpen) => {
			const dialog = dialogRef.value;
			if (!dialog) return;
			if (isOpen) {
				if (!dialog.open) dialog.showModal();
				if (props.songId) {
					void loadSongIntoEditor(props.songId);
				}
			} else if (dialog.open) {
				dialog.close();
			}
		},
		{ flush: 'post' }
	);

	function switchFormat(next: 'xml' | 'terr' | 'lilypond'): void {
		if (!loadedSong.value || next === editFormat.value) return;
		errorMessage.value = null;
		editFormat.value = next;
		if (next === 'terr' && loadedSong.value.sourceContent) {
			draftContent.value = formatJsonPretty(loadedSong.value.sourceContent);
		} else if (next === 'lilypond' && loadedSong.value.sourceContent) {
			draftContent.value = loadedSong.value.sourceContent;
		} else {
			draftContent.value = loadedSong.value.xmlContent;
		}
	}

	function handleFormat(): void {
		errorMessage.value = null;
		if (editFormat.value === 'terr') {
			try {
				draftContent.value = JSON.stringify(JSON.parse(draftContent.value), null, 2);
			} catch {
				errorMessage.value = 'El JSON tiene un error de sintaxis y no se pudo formatear.';
			}
		}
	}

	async function handleCopy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(draftContent.value);
			copied.value = true;
			setTimeout(() => {
				copied.value = false;
			}, 1500);
		} catch {
			// Ignoramos si el navegador bloquea el portapapeles.
		}
	}

	function handleDownload(): void {
		if (!loadedSong.value) return;
		const ext = editFormat.value === 'terr' ? 'json' : editFormat.value === 'lilypond' ? 'ly' : 'musicxml';
		const mime =
			editFormat.value === 'terr'
				? 'application/json'
				: editFormat.value === 'lilypond'
					? 'text/plain'
					: 'application/xml';
		const blob = new Blob([draftContent.value], { type: mime });
		const url = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = url;
		a.download = `${loadedSong.value.title || 'partitura'}.${ext}`;
		a.click();
		URL.revokeObjectURL(url);
	}

	async function handleSave(): Promise<void> {
		if (!loadedSong.value || isSaving.value) return;
		isSaving.value = true;
		errorMessage.value = null;
		try {
			await libraryStore.updateScoreSource(loadedSong.value.id, draftContent.value, editFormat.value);
			emit('saved', loadedSong.value.id);
			dialogRef.value?.close('saved');
		} catch (error) {
			errorMessage.value =
				error instanceof Error ? error.message : 'No pudimos validar o guardar la partitura editada.';
		} finally {
			isSaving.value = false;
		}
	}

	function handleClose(): void {
		errorMessage.value = null;
		emit('close');
	}
</script>

<template>
	<dialog
		ref="dialogRef"
		aria-labelledby="source-editor-title"
		closedby="closerequest"
		class="w-[min(94vw,58rem)] max-w-none"
		@close="handleClose"
	>
		<div class="flex max-h-[88vh] flex-col gap-3 p-5">
			<div class="flex flex-wrap items-start justify-between gap-3">
				<div>
					<h2 id="source-editor-title" class="text-base font-bold text-[var(--text)]">
						Editar partitura: {{ loadedSong?.title ?? 'Cargando...' }}
					</h2>
					<p class="mt-0.5 text-xs text-[var(--text-muted)]">
						Editá el código fuente y guardalo directo en
						<code>DB/partituras.db</code>
						. Si tiene errores de sintaxis, se avisa antes de sobrescribir.
					</p>
				</div>
				<button type="button" class="toolbar-btn" aria-label="Cerrar" @click="dialogRef?.close('cancel')">
					✕
				</button>
			</div>

			<div class="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
				<div class="flex items-center gap-1.5">
					<button
						v-if="hasTerrSource"
						type="button"
						class="toolbar-btn text-xs"
						:class="editFormat === 'terr' ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : ''"
						@click="switchFormat('terr')"
					>
						JSON (Terr)
					</button>
					<button
						v-if="hasLilypondSource"
						type="button"
						class="toolbar-btn text-xs"
						:class="editFormat === 'lilypond' ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : ''"
						@click="switchFormat('lilypond')"
					>
						LilyPond (.ly)
					</button>
					<button
						type="button"
						class="toolbar-btn text-xs"
						:class="editFormat === 'xml' ? 'border-[var(--accent)] bg-[var(--accent)] text-white' : ''"
						@click="switchFormat('xml')"
					>
						MusicXML
					</button>
				</div>

				<div class="flex items-center gap-1.5">
					<button
						v-if="editFormat === 'terr'"
						type="button"
						class="toolbar-btn text-xs"
						@click="handleFormat"
					>
						Formatear JSON
					</button>
					<button type="button" class="toolbar-btn text-xs" @click="handleCopy">
						{{ copied ? '¡Copiado!' : 'Copiar' }}
					</button>
					<button type="button" class="toolbar-btn text-xs" @click="handleDownload">Descargar</button>
				</div>
			</div>

			<div v-if="isLoading" class="py-12 text-center text-sm text-[var(--text-muted)]">
				Cargando fuente de la partitura...
			</div>

			<textarea
				v-else
				v-model="draftContent"
				spellcheck="false"
				aria-label="Código fuente de la partitura"
				class="min-h-[48vh] w-full flex-1 resize-y rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-xs leading-relaxed text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
			></textarea>

			<p
				v-if="errorMessage"
				role="alert"
				class="rounded-md border border-red-400/50 bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300"
			>
				{{ errorMessage }}
			</p>

			<div class="flex items-center justify-end gap-2 pt-1">
				<button type="button" class="toolbar-btn" @click="dialogRef?.close('cancel')">Cancelar</button>
				<button
					type="button"
					class="toolbar-btn-primary"
					:disabled="isLoading || isSaving || !draftContent.trim()"
					@click="handleSave"
				>
					{{ isSaving ? 'Guardando...' : 'Guardar y recargar' }}
				</button>
			</div>
		</div>
	</dialog>
</template>
