<!--
  Componente raíz de Las Partituras del Carpincho.
  Inicializa la biblioteca persistente al arrancar y aloja el navegador y la vista activa.
-->
<script setup lang="ts">
	import { onMounted, onUnmounted } from 'vue';
	import { RouterView } from 'vue-router';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import AppNavbar from '@/components/ui/AppNavbar.vue';

	const libraryStore = useLibraryStore();
	let healthPollTimer: ReturnType<typeof globalThis.setInterval> | null = null;

	onMounted(() => {
		void libraryStore.initialize();
		healthPollTimer = globalThis.setInterval(() => {
			void libraryStore.checkHealthAndRecover();
		}, 15_000);
	});

	onUnmounted(() => {
		if (healthPollTimer !== null) {
			globalThis.clearInterval(healthPollTimer);
			healthPollTimer = null;
		}
	});
</script>

<template>
	<div class="flex min-h-dvh flex-col bg-[var(--bg)] text-[var(--text)]">
		<AppNavbar />
		<div
			v-if="libraryStore.isServerOffline"
			id="server-offline-banner"
			role="alert"
			class="flex flex-wrap items-center justify-between gap-3 border-b border-red-400/50 bg-red-500/15 px-4 py-2.5 text-sm text-red-700 dark:text-red-200"
		>
			<p class="font-medium">
				No pudimos conectar con el servidor local. ¿Está corriendo
				<code class="rounded bg-red-500/20 px-1.5 py-0.5 font-mono text-xs">python server.py</code>
				?
			</p>
			<button
				type="button"
				:disabled="libraryStore.isLoading"
				class="rounded-md border border-red-400/60 bg-red-500/20 px-3 py-1 text-xs font-semibold hover:bg-red-500/30 disabled:opacity-50"
				@click="void libraryStore.initialize(true)"
			>
				Reintentar
			</button>
		</div>
		<RouterView />
	</div>
</template>
