<!--
  Barra de reproducción de audio real integrada con WaveSurfer.js.
  Muestra la forma de onda navegable, tiempos transcurrido/total, volumen,
  indicadores de marcadores de sincronización y selector rápido de archivo de audio.
-->
<script setup lang="ts">
	import { computed, onMounted, ref, watch } from 'vue';
	import type { SyncAnchor } from '@/types/music';

	interface Props {
		hasAudio: boolean;
		audioFileName?: string;
		currentTime: number;
		duration: number;
		volume: number;
		initialOffsetSeconds: number;
		anchors: SyncAnchor[];
		isDark: boolean;
	}

	const props = defineProps<Props>();

	const emit = defineEmits<{
		mountWaveform: [container: HTMLElement | null, colors: { waveColor: string; progressColor: string }];
		themeUpdate: [colors: { waveColor: string; progressColor: string }];
		uploadAudio: [file: File];
		removeAudio: [];
		volumeChange: [volume: number];
		seekTime: [seconds: number];
		updateOffset: [seconds: number];
	}>();

	function adjustStartOffset(delta: number): void {
		emit('updateOffset', Number((props.initialOffsetSeconds + delta).toFixed(2)));
	}

	function snapStartOffsetToCurrentTime(): void {
		emit('updateOffset', Number(props.currentTime.toFixed(2)));
	}

	const waveformHostRef = ref<HTMLElement | null>(null);
	const audioPickerRef = ref<HTMLInputElement | null>(null);

	function formatTime(seconds: number): string {
		if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
		const mins = Math.floor(seconds / 60);
		const secs = Math.floor(seconds % 60);
		return `${mins}:${secs.toString().padStart(2, '0')}`;
	}

	function getColors(): { waveColor: string; progressColor: string } {
		return props.isDark
			? { waveColor: '#70655a', progressColor: '#e08a58' }
			: { waveColor: '#b5a899', progressColor: '#a64b2a' };
	}

	const anchorMarkers = computed(() => {
		if (props.duration <= 0) return [];
		return props.anchors.map((a) => ({
			...a,
			leftPercent: Math.max(0, Math.min(100, (a.audioTimeSeconds / props.duration) * 100)),
		}));
	});

	onMounted(() => {
		emit('mountWaveform', waveformHostRef.value, getColors());
	});

	watch(
		() => props.isDark,
		() => {
			emit('themeUpdate', getColors());
		}
	);

	function openAudioPicker(): void {
		if (audioPickerRef.value) {
			audioPickerRef.value.value = '';
			audioPickerRef.value.click();
		}
	}

	function handleFileSelected(event: Event): void {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		if (file) emit('uploadAudio', file);
	}
</script>

<template>
	<section
		aria-label="Reproductor de audio y forma de onda"
		class="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5"
	>
		<div class="flex flex-wrap items-center justify-between gap-2 text-xs">
			<div class="flex flex-wrap items-center gap-2">
				<span class="font-bold text-[var(--text)]">
					{{ hasAudio ? `Audio real: ${audioFileName}` : 'Sin grabación cargada' }}
				</span>
				<span
					v-if="hasAudio"
					class="rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 font-semibold text-[var(--text-muted)] tabular-nums"
				>
					{{ formatTime(currentTime) }} / {{ formatTime(duration) }}
				</span>
				<span v-else class="text-[var(--text-muted)]">
					Cargá una pista real para sincronizar la partitura, o ensayá con el metrónomo / síntesis opcional.
				</span>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<div
					v-if="hasAudio"
					class="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-0.5"
					title="Instante del audio en segundos donde arranca el compás 1"
				>
					<span class="font-semibold text-[var(--text)]">Offset inicio:</span>
					<button
						type="button"
						class="toolbar-btn !min-h-6 !min-w-6 !px-1.5 !py-0 !text-[0.7rem]"
						aria-label="Restar 0.1 segundos al offset de inicio"
						@click="adjustStartOffset(-0.1)"
					>
						−0.1s
					</button>
					<input
						id="audio-bar-offset-input"
						type="number"
						min="-30"
						max="120"
						step="0.05"
						:value="initialOffsetSeconds"
						aria-label="Offset de inicio de la canción en segundos"
						class="w-16 rounded border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-center text-xs font-semibold text-[var(--text)] tabular-nums"
						@input="
							emit(
								'updateOffset',
								Number(
									(Number.isFinite(Number(($event.target as HTMLInputElement).value))
										? Number(($event.target as HTMLInputElement).value)
										: 0
									).toFixed(2)
								)
							)
						"
					/>
					<button
						type="button"
						class="toolbar-btn !min-h-6 !min-w-6 !px-1.5 !py-0 !text-[0.7rem]"
						aria-label="Sumar 0.1 segundos al offset de inicio"
						@click="adjustStartOffset(0.1)"
					>
						+0.1s
					</button>
					<button
						type="button"
						class="toolbar-btn !min-h-6 !px-1.5 !py-0 !text-[0.7rem]"
						title="Definir el instante actual del audio como inicio del compás 1"
						@click="snapStartOffsetToCurrentTime"
					>
						Fijar aquí
					</button>
				</div>

				<label v-if="hasAudio" class="flex items-center gap-1.5 text-[var(--text-muted)]">
					<span class="font-semibold">Volumen</span>
					<input
						type="range"
						min="0"
						max="1"
						step="0.05"
						:value="volume"
						aria-label="Volumen del audio"
						class="w-20 cursor-pointer"
						@input="emit('volumeChange', Number(($event.target as HTMLInputElement).value))"
					/>
				</label>

				<button type="button" class="toolbar-btn !min-h-8 !px-2.5 !py-1 !text-xs" @click="openAudioPicker">
					{{ hasAudio ? 'Reemplazar audio' : 'Cargar audio real' }}
				</button>

				<button
					v-if="hasAudio"
					type="button"
					class="toolbar-btn !min-h-8 !px-2.5 !py-1 !text-xs"
					title="Quitar audio asociado"
					@click="emit('removeAudio')"
				>
					Quitar
				</button>
			</div>
		</div>

		<div v-show="hasAudio" class="relative mt-2">
			<div
				ref="waveformHostRef"
				class="w-full overflow-hidden rounded-md bg-[var(--surface-subtle)] px-1"
				aria-label="Forma de onda interactiva del audio"
			></div>

			<button
				v-for="marker in anchorMarkers"
				:key="marker.id"
				type="button"
				:title="`${marker.label || 'Marcador'} · Compás ${marker.measureNumber} (${marker.audioTimeSeconds.toFixed(2)}s)`"
				:style="{ left: `${marker.leftPercent}%` }"
				class="absolute top-0 bottom-0 z-10 w-0.5 -translate-x-1/2 cursor-pointer bg-[var(--note-active)]"
				@click="emit('seekTime', marker.audioTimeSeconds)"
			>
				<span
					class="absolute -top-1 left-1/2 -translate-x-1/2 rounded bg-[var(--note-active)] px-1 text-[9px] font-bold text-white"
				>
					{{ marker.measureNumber }}
				</span>
			</button>
		</div>

		<input
			ref="audioPickerRef"
			type="file"
			accept="audio/*"
			class="hidden"
			aria-label="Seleccionar archivo de audio"
			@change="handleFileSelected"
		/>
	</section>
</template>
