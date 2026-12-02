<!--
  Barra de navegación rápida por secciones musicales de la partitura.
  Destaca la sección en curso y permite saltar directamente al compás inicial de cada una.
-->
<script setup lang="ts">
	import type { SectionModel } from '@/types/music';

	interface Props {
		sections: SectionModel[];
		currentSectionName: string;
	}

	defineProps<Props>();

	const emit = defineEmits<{
		selectSection: [startBar: number];
	}>();
</script>

<template>
	<nav
		aria-label="Navegación por secciones"
		class="flex [scrollbar-width:thin] items-center gap-1.5 overflow-x-auto pb-1"
	>
		<button
			v-for="sec in sections"
			:key="`${sec.name}-${sec.startBar}`"
			type="button"
			class="shrink-0 cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors"
			:class="
				sec.name === currentSectionName
					? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-text)]'
					: 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]'
			"
			@click="emit('selectSection', sec.startBar)"
		>
			{{ sec.name }}
			<span class="tabular-nums opacity-75">({{ sec.startBar }}–{{ sec.endBar }})</span>
		</button>
	</nav>
</template>
