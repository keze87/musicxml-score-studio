<!--
  Modal nativo para editar los metadatos de una canción de la biblioteca
  (título, artista, subtítulo e instrumento).
-->
<script setup lang="ts">
	import { ref } from 'vue';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import type { SongSummary } from '@/types/music';

	const emit = defineEmits<{
		saved: [song: SongSummary];
	}>();

	const libraryStore = useLibraryStore();
	const dialogRef = ref<HTMLDialogElement | null>(null);
	const editingSongId = ref<string | null>(null);
	const title = ref('');
	const artist = ref('');
	const subtitle = ref('');
	const instrument = ref('');
	const tagsText = ref('');
	const isSaving = ref(false);

	function openForSong(song: SongSummary): void {
		editingSongId.value = song.id;
		title.value = song.title;
		artist.value = song.artist;
		subtitle.value = song.subtitle;
		instrument.value = song.instrument;
		tagsText.value = song.tags.join(', ');
		dialogRef.value?.showModal();
	}

	async function handleSubmit(): Promise<void> {
		if (!editingSongId.value) return;
		isSaving.value = true;
		try {
			await libraryStore.updateSongMetadata(editingSongId.value, {
				title: title.value,
				artist: artist.value,
				subtitle: subtitle.value,
				instrument: instrument.value,
			});
			const parsedTags = tagsText.value
				.split(',')
				.map((t) => t.trim())
				.filter(Boolean);
			await libraryStore.updateSongTags(editingSongId.value, parsedTags);
			const refreshed = libraryStore.getSongById(editingSongId.value);
			dialogRef.value?.close('saved');
			if (refreshed) emit('saved', refreshed);
		} finally {
			isSaving.value = false;
		}
	}

	function handleClose(): void {
		if (dialogRef.value) dialogRef.value.returnValue = '';
	}

	defineExpose({ openForSong });
</script>

<template>
	<dialog ref="dialogRef" aria-labelledby="metadata-dialog-title" closedby="closerequest" @close="handleClose">
		<div class="flex flex-col gap-4 p-5">
			<div class="flex items-center justify-between gap-2">
				<h2 id="metadata-dialog-title" class="text-base font-bold text-[var(--text)]">
					Editar metadatos de la canción
				</h2>
				<button type="button" class="toolbar-btn" aria-label="Cerrar" @click="dialogRef?.close('cancel')">
					✕
				</button>
			</div>

			<form class="flex flex-col gap-3" @submit.prevent="handleSubmit">
				<label class="flex flex-col gap-1 text-xs font-semibold text-[var(--text-muted)]">
					<span>Título</span>
					<input
						v-model="title"
						type="text"
						required
						autofocus
						class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-sm text-[var(--text)]"
					/>
				</label>

				<label class="flex flex-col gap-1 text-xs font-semibold text-[var(--text-muted)]">
					<span>Artista / Compositor</span>
					<input
						v-model="artist"
						type="text"
						class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-sm text-[var(--text)]"
					/>
				</label>

				<label class="flex flex-col gap-1 text-xs font-semibold text-[var(--text-muted)]">
					<span>Instrumento</span>
					<input
						v-model="instrument"
						type="text"
						class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-sm text-[var(--text)]"
					/>
				</label>

				<label class="flex flex-col gap-1 text-xs font-semibold text-[var(--text-muted)]">
					<span>Subtítulo o nota de estudio</span>
					<input
						v-model="subtitle"
						type="text"
						class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-sm text-[var(--text)]"
					/>
				</label>

				<label class="flex flex-col gap-1 text-xs font-semibold text-[var(--text-muted)]">
					<span>Etiquetas (separadas por coma)</span>
					<input
						v-model="tagsText"
						type="text"
						placeholder="ensayo, folklore, intro rápida"
						class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-1.5 text-sm text-[var(--text)]"
					/>
				</label>

				<div class="flex justify-end gap-2 pt-2">
					<button type="button" class="toolbar-btn" @click="dialogRef?.close('cancel')">Cancelar</button>
					<button type="submit" class="toolbar-btn is-primary" :disabled="isSaving">
						{{ isSaving ? 'Guardando...' : 'Guardar cambios' }}
					</button>
				</div>
			</form>
		</div>
	</dialog>
</template>
