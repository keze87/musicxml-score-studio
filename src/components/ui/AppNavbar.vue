<!--
  Barra de navegación superior de Las Partituras del Carpincho.
  Permite alternar entre el visor de partituras y la biblioteca local de canciones.
-->
<script setup lang="ts">
	import { computed } from 'vue';
	import { RouterLink, useRoute } from 'vue-router';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import { useViewerStore } from '@/app/stores/useViewerStore';
	import ThemeToggle from '@/components/ui/ThemeToggle.vue';

	const route = useRoute();
	const libraryStore = useLibraryStore();
	const viewerStore = useViewerStore();

	const viewerTarget = computed(() => {
		const activeId = viewerStore.activeSongId;
		if (activeId && libraryStore.getSongById(activeId)) {
			return `/visor/${activeId}`;
		}
		const fallbackId = libraryStore.sortedSongs[0]?.id;
		return fallbackId ? `/visor/${fallbackId}` : '/visor';
	});
	const isViewerActive = computed(() => route.name === 'viewer-default' || route.name === 'viewer-song');
	const isLibraryActive = computed(() => route.name === 'library');
</script>

<template>
	<header class="border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 sm:px-4">
		<div class="mx-auto flex w-full flex-wrap items-center justify-between gap-2">
			<div class="flex items-center gap-2.5">
				<span
					aria-hidden="true"
					class="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent)] text-sm font-bold text-[var(--accent-text)]"
				>
					𝄞
				</span>
				<div>
					<p class="text-sm font-bold tracking-tight text-[var(--text)] sm:text-base">
						Las Partituras del Carpincho
					</p>
					<p class="hidden text-xs text-[var(--text-muted)] sm:block">
						Estudio digital local-first de partituras y audio real
					</p>
				</div>
			</div>

			<nav aria-label="Navegación principal" class="flex items-center gap-2">
				<RouterLink
					:to="viewerTarget"
					class="toolbar-btn no-underline"
					:class="{ 'is-primary': isViewerActive }"
				>
					Visor
				</RouterLink>
				<RouterLink
					to="/biblioteca"
					class="toolbar-btn no-underline"
					:class="{ 'is-primary': isLibraryActive }"
				>
					Biblioteca
					<span
						class="rounded-full border border-current/25 px-1.5 py-0.5 text-[0.7rem] leading-none font-bold tabular-nums"
					>
						{{ libraryStore.songs.length }}
					</span>
				</RouterLink>
				<ThemeToggle />
			</nav>
		</div>
	</header>
</template>
