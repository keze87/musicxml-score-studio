<!--
  Barra de herramientas de transporte y control accesible (`role="toolbar"`).
  Implementa `focusgroup="toolbar wrap"` con fallback `roving-tabindex` cuando no existe soporte nativo,
  botones toggle con `aria-pressed` y región `role="status"` externa para lectores de pantalla.
-->
<script setup lang="ts">
	import { computed, onMounted, onUnmounted, ref } from 'vue';
	import type { PlaybackSourceMode, PlaybackStatus } from '@/types/music';

	interface Props {
		status: PlaybackStatus;
		playbackMode: PlaybackSourceMode;
		hasRealAudio: boolean;
		supportsSynth?: boolean;
		synthDisabledReason?: string;
		metronomeEnabled: boolean;
		autoScrollEnabled: boolean;
		playbackRate: number;
		zoom: number;
		gridCols: number | null;
		gridRows: number | null;
		calibrationOpen: boolean;
		statusAnnouncement: string;
	}

	const props = withDefaults(defineProps<Props>(), {
		supportsSynth: true,
		synthDisabledReason: undefined,
	});

	const emit = defineEmits<{
		togglePlay: [];
		stop: [];
		toggleMetronome: [];
		toggleAutoScroll: [];
		speedChange: [rate: number];
		zoomChange: [zoom: number];
		gridColsChange: [cols: number | null];
		gridRowsChange: [rows: number | null];
		modeChange: [mode: PlaybackSourceMode];
		toggleCalibration: [];
	}>();

	function parseGridSelect(value: string): number | null {
		if (value === 'auto') return null;
		const parsed = Number(value);
		return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
	}

	const toolbarRef = ref<HTMLElement | null>(null);
	const isPlaying = computed(() => props.status === 'playing');
	const speedPercent = computed(() => Math.round(props.playbackRate * 100));
	const isMinZoom = computed(() => props.zoom <= 0.61);
	const isMaxZoom = computed(() => props.zoom >= 1.79);

	let cleanupRoving: (() => void) | null = null;

	onMounted(() => {
		const bar = toolbarRef.value;
		if (!bar || 'focusGroup' in HTMLElement.prototype) return;

		// Fallback de roving-tabindex exclusivamente cuando el navegador no soporta focusgroup nativo.
		const getButtons = (): HTMLButtonElement[] => Array.from(bar.querySelectorAll('button'));
		const syncInitialTabIndex = (): void => {
			const items = getButtons();
			items.forEach((b, i) => {
				b.tabIndex = i === 0 ? 0 : -1;
			});
		};
		syncInitialTabIndex();

		const onFocusIn = (e: FocusEvent): void => {
			const items = getButtons();
			const target = e.target as HTMLButtonElement;
			if (items.includes(target)) {
				items.forEach((b) => {
					b.tabIndex = b === target ? 0 : -1;
				});
			}
		};

		const onKeyDown = (e: KeyboardEvent): void => {
			const items = getButtons();
			const idx = items.indexOf(document.activeElement as HTMLButtonElement);
			if (idx === -1) return;

			const rtl = getComputedStyle(bar).direction === 'rtl';
			const steps: Record<string, number> = {
				ArrowRight: rtl ? -1 : 1,
				ArrowLeft: rtl ? 1 : -1,
			};

			let nextIdx: number | null = null;
			if (e.key in steps) {
				nextIdx = (idx + (steps[e.key] ?? 0) + items.length) % items.length;
			} else if (e.key === 'Home') {
				nextIdx = 0;
			} else if (e.key === 'End') {
				nextIdx = items.length - 1;
			}

			if (nextIdx !== null) {
				e.preventDefault();
				items[nextIdx]?.focus();
			}
		};

		bar.addEventListener('focusin', onFocusIn);
		bar.addEventListener('keydown', onKeyDown);
		cleanupRoving = () => {
			bar.removeEventListener('focusin', onFocusIn);
			bar.removeEventListener('keydown', onKeyDown);
		};
	});

	onUnmounted(() => {
		cleanupRoving?.();
	});
</script>

<template>
	<div class="flex flex-wrap items-center justify-between gap-2.5">
		<div
			ref="toolbarRef"
			role="toolbar"
			focusgroup="toolbar wrap"
			aria-label="Controles de reproducción"
			aria-controls="continuous-score-region"
			class="flex flex-wrap items-center gap-1.5"
		>
			<div role="group" aria-label="Transporte" class="flex items-center gap-1.5">
				<button
					type="button"
					class="toolbar-btn is-primary"
					:aria-label="isPlaying ? 'Pausar' : 'Reproducir'"
					@click="emit('togglePlay')"
				>
					<svg aria-hidden="true" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="currentColor">
						<path v-if="isPlaying" d="M6 5h4v14H6zm8 0h4v14h-4z" />
						<path v-else d="M8 5v14l11-7z" />
					</svg>
					<span>{{ isPlaying ? 'Pausar' : 'Reproducir' }}</span>
				</button>

				<button
					type="button"
					class="toolbar-btn"
					aria-label="Detener y volver al inicio"
					title="Detener y volver al compás 1"
					@click="emit('stop')"
				>
					<svg aria-hidden="true" class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="currentColor">
						<rect x="6" y="6" width="12" height="12" rx="1.5" />
					</svg>
					<span>Inicio</span>
				</button>
			</div>

			<span role="separator" aria-orientation="vertical"></span>

			<div role="group" aria-label="Opciones de estudio" class="flex flex-wrap items-center gap-1.5">
				<button
					type="button"
					class="toolbar-btn"
					:aria-pressed="metronomeEnabled ? 'true' : 'false'"
					aria-label="Metrónomo"
					title="Activar o desactivar metrónomo (M)"
					@click="emit('toggleMetronome')"
				>
					<span>Metrónomo</span>
				</button>

				<button
					type="button"
					class="toolbar-btn"
					:aria-pressed="autoScrollEnabled ? 'true' : 'false'"
					aria-label="Auto-scroll"
					title="Seguir sistema actual automáticamente"
					@click="emit('toggleAutoScroll')"
				>
					<span>Auto-scroll</span>
				</button>

				<button
					type="button"
					class="toolbar-btn"
					:aria-pressed="calibrationOpen ? 'true' : 'false'"
					aria-label="Calibrar sincronización"
					title="Ajustar desplazamiento, BPM real y marcadores de sincronización"
					@click="emit('toggleCalibration')"
				>
					<span>Sincronización</span>
				</button>
			</div>

			<span role="separator" aria-orientation="vertical"></span>

			<div role="group" aria-label="Zoom de partitura" class="flex items-center gap-1">
				<button
					type="button"
					class="toolbar-btn !px-2.5"
					aria-label="Reducir zoom de partitura"
					:aria-disabled="isMinZoom ? 'true' : undefined"
					title="Alejar partitura"
					@click="!isMinZoom && emit('zoomChange', zoom - 0.1)"
				>
					−
				</button>
				<button
					type="button"
					class="toolbar-btn !px-2.5 tabular-nums"
					aria-label="Restablecer zoom al 100%"
					title="Volver al 100%"
					@click="emit('zoomChange', 1.0)"
				>
					{{ Math.round(zoom * 100) }}%
				</button>
				<button
					type="button"
					class="toolbar-btn !px-2.5"
					aria-label="Aumentar zoom de partitura"
					:aria-disabled="isMaxZoom ? 'true' : undefined"
					title="Acercar partitura"
					@click="!isMaxZoom && emit('zoomChange', zoom + 0.1)"
				>
					+
				</button>
			</div>

			<template v-if="hasRealAudio">
				<span role="separator" aria-orientation="vertical"></span>
				<div role="group" aria-label="Fuente de reproducción" class="flex items-center gap-1">
					<button
						type="button"
						class="toolbar-btn !text-xs"
						:aria-pressed="playbackMode === 'audio' ? 'true' : 'false'"
						@click="emit('modeChange', 'audio')"
					>
						Audio real
					</button>
					<button
						type="button"
						class="toolbar-btn !text-xs"
						:class="supportsSynth === false ? 'cursor-not-allowed opacity-50' : ''"
						:aria-pressed="playbackMode === 'synth' ? 'true' : 'false'"
						:aria-disabled="supportsSynth === false ? 'true' : undefined"
						:title="
							supportsSynth === false
								? synthDisabledReason ||
									'La síntesis de ensayo no está disponible para este perfil de notación.'
								: 'Modo secundario sin pista real'
						"
						@click="supportsSynth !== false && emit('modeChange', 'synth')"
					>
						Síntesis ensayo
					</button>
				</div>
			</template>
			<span
				v-else-if="supportsSynth === false"
				id="synth-disabled-notice"
				class="rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-xs text-[var(--text-muted)]"
				:title="synthDisabledReason"
			>
				{{ synthDisabledReason || 'Sin síntesis de ensayo para este perfil (solo metrónomo / audio real).' }}
			</span>
		</div>

		<div class="flex flex-wrap items-center gap-3">
			<div class="flex items-center gap-1.5 text-xs font-semibold text-[var(--text)]">
				<label for="score-cols-select" class="flex items-center gap-1">
					<span>Cols:</span>
					<select
						id="score-cols-select"
						:value="gridCols === null ? 'auto' : String(gridCols)"
						aria-label="Columnas de compases por fila"
						class="cursor-pointer rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-1 text-xs font-semibold text-[var(--text)]"
						@change="emit('gridColsChange', parseGridSelect(($event.target as HTMLSelectElement).value))"
					>
						<option value="auto">Auto</option>
						<option value="1">1</option>
						<option value="2">2</option>
						<option value="3">3</option>
						<option value="4">4</option>
						<option value="5">5</option>
						<option value="6">6</option>
						<option value="8">8</option>
					</select>
				</label>

				<span aria-hidden="true" class="text-[var(--text-muted)]">×</span>

				<label for="score-rows-select" class="flex items-center gap-1">
					<span>Filas:</span>
					<select
						id="score-rows-select"
						:value="gridRows === null ? 'auto' : String(gridRows)"
						aria-label="Filas de sistemas por pantalla"
						class="cursor-pointer rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-1.5 py-1 text-xs font-semibold text-[var(--text)]"
						@change="emit('gridRowsChange', parseGridSelect(($event.target as HTMLSelectElement).value))"
					>
						<option value="auto">Auto</option>
						<option value="1">1</option>
						<option value="2">2</option>
						<option value="3">3</option>
						<option value="4">4</option>
						<option value="5">5</option>
						<option value="6">6</option>
					</select>
				</label>
			</div>

			<label for="playback-speed-slider" class="flex items-center gap-2 text-xs font-semibold text-[var(--text)]">
				<span>Velocidad:</span>
				<input
					id="playback-speed-slider"
					type="range"
					min="50"
					max="125"
					step="5"
					:value="speedPercent"
					class="w-24 cursor-pointer sm:w-28"
					@input="emit('speedChange', Number(($event.target as HTMLInputElement).value) / 100)"
				/>
				<span class="w-10 text-right tabular-nums">{{ speedPercent }}%</span>
			</label>
		</div>

		<!-- Región viva externa al toolbar para anuncios de accesibilidad -->
		<p class="sr-only" role="status">{{ statusAnnouncement }}</p>
	</div>
</template>
