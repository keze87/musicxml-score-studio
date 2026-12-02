<!--
  Modal para adjuntar una letra separada desde una pista vocal JSON de Terr (`newLyrics`)
  sobre la partitura actual (por ejemplo batería o guitarra) y guardarla en SQLite.
-->
<script setup lang="ts">
	import { ref, watch } from 'vue';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';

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
	const fileInputRef = ref<HTMLInputElement | null>(null);

	const vocalJsonText = ref('');
	const selectedFileName = ref('');
	const isSaving = ref(false);
	const errorMessage = ref<string | null>(null);

	watch(
		() => props.open,
		(isOpen) => {
			const dialog = dialogRef.value;
			if (!dialog) return;
			if (isOpen) {
				vocalJsonText.value = '';
				selectedFileName.value = '';
				errorMessage.value = null;
				if (fileInputRef.value) fileInputRef.value.value = '';
				if (!dialog.open) dialog.showModal();
			} else if (dialog.open) {
				dialog.close();
			}
		}
	);

	async function handleFileSelect(event: Event): Promise<void> {
		const input = event.target as HTMLInputElement | null;
		const file = input?.files?.[0];
		if (!file) return;
		errorMessage.value = null;
		selectedFileName.value = file.name;
		try {
			vocalJsonText.value = await file.text();
		} catch (error) {
			errorMessage.value = error instanceof Error ? error.message : 'No pudimos leer el archivo JSON vocal.';
		}
	}

	async function handleSave(): Promise<void> {
		if (!props.songId) return;
		if (!vocalJsonText.value.trim()) {
			errorMessage.value = 'Cargá un archivo .json de pista vocal de Terr o pegá su contenido.';
			return;
		}
		isSaving.value = true;
		errorMessage.value = null;
		try {
			await libraryStore.attachTerrLyrics(props.songId, vocalJsonText.value);
			emit('saved', props.songId);
			emit('close');
		} catch (error) {
			errorMessage.value =
				error instanceof Error ? error.message : 'No pudimos adjuntar la letra a la partitura.';
		} finally {
			isSaving.value = false;
		}
	}
</script>

<template>
	<dialog
		ref="dialogRef"
		aria-labelledby="attach-lyrics-title"
		class="m-auto w-[min(92vw,42rem)] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--text)] shadow-xl backdrop:bg-black/55"
		@close="emit('close')"
	>
		<div class="flex flex-col gap-4 p-5">
			<header class="flex items-start justify-between gap-3">
				<div>
					<h2 id="attach-lyrics-title" class="text-base font-bold">Adjuntar letra de Terr</h2>
					<p class="mt-0.5 text-xs text-[var(--text-muted)]">
						Seleccioná la pista vocal (.json con
						<code>newLyrics</code>
						) para alinear las sílabas por compás sobre esta partitura.
					</p>
				</div>
				<button type="button" class="toolbar-btn text-xs" @click="emit('close')">Cerrar</button>
			</header>

			<label class="flex flex-col gap-1.5 text-xs font-medium text-[var(--text-muted)]">
				Archivo JSON de pista vocal (Terr)
				<input
					ref="fileInputRef"
					type="file"
					accept=".json,application/json"
					class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-3 py-2 text-xs text-[var(--text)]"
					@change="handleFileSelect"
				/>
				<span v-if="selectedFileName" class="text-[var(--accent)]">
					Archivo cargado: {{ selectedFileName }}
				</span>
			</label>

			<label class="flex flex-col gap-1.5 text-xs font-medium text-[var(--text-muted)]">
				O pegá el JSON de la pista vocal acá
				<textarea
					v-model="vocalJsonText"
					rows="8"
					spellcheck="false"
					placeholder='{"name":"Lead Vocals","newLyrics":[{"line":1,"offset":1,"text":"..."}],"measures":[...]}'
					class="w-full resize-y rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] p-3 font-mono text-xs text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
				/>
			</label>

			<p
				v-if="errorMessage"
				role="alert"
				class="rounded-md border border-red-400/50 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-300"
			>
				{{ errorMessage }}
			</p>

			<footer class="flex justify-end gap-2">
				<button type="button" class="toolbar-btn" @click="emit('close')">Cancelar</button>
				<button type="button" class="toolbar-btn is-primary" :disabled="isSaving" @click="handleSave">
					{{ isSaving ? 'Adjuntando...' : 'Adjuntar letra y guardar' }}
				</button>
			</footer>
		</div>
	</dialog>
</template>
