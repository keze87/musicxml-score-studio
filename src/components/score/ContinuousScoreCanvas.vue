<!--
  Lienzo principal de partitura continua mediante OpenSheetMusicDisplay (OSMD).
  Representa los compases en sistemas musicales continuos con saltos automáticos,
  permite hacer clic en cualquier compás, soporta zoom y muestra alertas del motor si corresponden.
-->
<script setup lang="ts">
	import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
	import type { ScoreGridLayout } from '@/app/stores/useViewerStore';
	import { getNotationProfileById } from '@/domain/notation/notationProfiles';
	import { OsmdScoreRenderer, type OsmdThemeColors } from '@/services/notation/osmdRenderer';
	import type { MusicalScoreModel } from '@/types/music';

	interface Props {
		xmlContent: string;
		scoreModel: MusicalScoreModel;
		zoom: number;
		gridLayout: ScoreGridLayout;
		themeColors: OsmdThemeColors;
	}

	const props = defineProps<Props>();

	const emit = defineEmits<{
		measureSelect: [measureNumber: number];
		rendererReady: [renderer: OsmdScoreRenderer | null];
	}>();

	const containerRef = ref<HTMLElement | null>(null);
	const isRendering = ref(true);
	const renderError = ref<string | null>(null);

	const activeProfile = computed(() =>
		getNotationProfileById(props.scoreModel.notationProfileId, {
			instrument: props.scoreModel.instrument,
			isPercussion: props.scoreModel.isPercussion,
		})
	);

	const legendItems = computed(
		() =>
			activeProfile.value.getLegendItems?.({
				instrument: props.scoreModel.instrument,
				staffCount: props.scoreModel.staffCount,
				isPercussion: props.scoreModel.isPercussion,
			}) ?? []
	);

	const shortcutHint = computed(
		() =>
			activeProfile.value.shortcutHints ??
			'Hacé clic sobre cualquier compás para saltar ahí, o usá Espacio para reproducir/pausar.'
	);

	let renderer: OsmdScoreRenderer | null = null;
	let loadGeneration = 0;

	async function initAndLoadScore(): Promise<void> {
		const generation = ++loadGeneration;
		const host = containerRef.value;
		if (!host) return;

		isRendering.value = true;
		renderError.value = null;

		renderer?.dispose();
		const nextRenderer = new OsmdScoreRenderer(
			host,
			{
				onMeasureClick: (measureNumber) => emit('measureSelect', measureNumber),
				onRenderError: (msg) => {
					if (generation === loadGeneration) {
						renderError.value = msg;
					}
				},
			},
			props.themeColors
		);
		renderer = nextRenderer;

		try {
			await nextRenderer.loadXml(props.xmlContent);
			if (generation !== loadGeneration || renderer !== nextRenderer) {
				nextRenderer.dispose();
				return;
			}
			nextRenderer.setGridLayout(props.gridLayout);
			nextRenderer.setZoom(props.zoom);
			emit('rendererReady', nextRenderer);
		} catch (error) {
			if (generation !== loadGeneration || renderer !== nextRenderer) {
				nextRenderer.dispose();
				return;
			}
			renderError.value =
				error instanceof Error ? error.message : 'Ocurrió un problema al dibujar la partitura con OSMD.';
			emit('rendererReady', null);
		} finally {
			if (generation === loadGeneration) {
				isRendering.value = false;
			}
		}
	}

	onMounted(() => {
		void initAndLoadScore();
	});

	watch(
		() => props.xmlContent,
		() => {
			void initAndLoadScore();
		}
	);

	watch(
		() => props.zoom,
		(nextZoom) => {
			renderer?.setZoom(nextZoom);
		}
	);

	watch(
		() => props.gridLayout,
		(nextLayout) => {
			renderer?.setGridLayout(nextLayout);
		},
		{ deep: true }
	);

	watch(
		() => props.themeColors,
		(nextColors) => {
			renderer?.setThemeColors(nextColors);
		},
		{ deep: true }
	);

	onUnmounted(() => {
		loadGeneration += 1;
		emit('rendererReady', null);
		renderer?.dispose();
		renderer = null;
	});
</script>

<template>
	<section id="continuous-score-region" aria-label="Partitura musical continua" class="flex flex-1 flex-col gap-3">
		<!-- Leyenda de lectura e instrucciones rápidas desde el NotationProfile -->
		<div
			class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-xs text-[var(--text-muted)]"
		>
			<div
				id="score-notation-legend"
				aria-label="Leyenda de notación"
				class="flex flex-wrap items-center gap-x-4 gap-y-1"
			>
				<span v-for="item in legendItems" :key="`${item.symbol}-${item.label}`">
					<strong class="text-[var(--text)]">{{ item.symbol }}:</strong>
					{{ item.label }}
				</span>
			</div>
			<span id="score-shortcut-hint">
				<strong class="text-[var(--text)]">Tip:</strong>
				{{ shortcutHint }}
			</span>
		</div>

		<!-- Avisos si la partitura tiene elementos complejos -->
		<div
			v-if="scoreModel.rendererWarnings.length > 0"
			role="note"
			class="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2 text-xs text-[var(--text)]"
		>
			<p class="font-bold">Notas sobre la partitura importada:</p>
			<ul class="mt-1 list-disc pl-5">
				<li v-for="warn in scoreModel.rendererWarnings" :key="warn">{{ warn }}</li>
			</ul>
		</div>

		<p
			v-if="renderError"
			role="alert"
			class="rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm font-medium text-red-600 dark:text-red-300"
		>
			{{ renderError }}
		</p>

		<div
			class="relative min-h-[34rem] flex-1 overflow-x-auto rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2 sm:p-3"
		>
			<div
				v-if="isRendering"
				class="flex items-center justify-center py-12 text-sm font-medium text-[var(--text-muted)]"
			>
				Renderizando sistemas musicales...
			</div>
			<div
				ref="containerRef"
				class="osmd-score-container mx-auto w-full"
				aria-label="Sistemas musicales de la partitura"
			></div>
		</div>
	</section>
</template>
