<!--
  Panel de calibración manual de sincronización audio <-> partitura.
  Permite ajustar desplazamiento inicial (segundos), BPM real de referencia y
  grabar marcadores manuales sobre la marcha para corregir variaciones de interpretación.
-->
<script setup lang="ts">
	import { ref, watch } from 'vue';
	import type { SyncAnchor, SyncConfiguration } from '@/types/music';

	interface Props {
		syncConfig: SyncConfiguration;
		writtenBpm: number;
		totalMeasures: number;
		currentMeasure: number;
		currentAudioTime: number;
		hasAudio: boolean;
		confidence: 'anchored' | 'tempo-map';
	}

	const props = defineProps<Props>();

	const emit = defineEmits<{
		updateOffset: [seconds: number];
		updateReferenceBpm: [bpm: number];
		addAnchor: [measureNumber: number, beat: number, label?: string];
		removeAnchor: [anchorId: string];
		seekTime: [seconds: number];
	}>();

	const targetMeasureInput = ref<number>(props.currentMeasure);
	const customLabel = ref('');

	watch(
		() => props.currentMeasure,
		(next) => {
			targetMeasureInput.value = next;
		}
	);

	function adjustOffset(delta: number): void {
		const next = Number((props.syncConfig.initialOffsetSeconds + delta).toFixed(2));
		emit('updateOffset', next);
	}

	function handleCaptureAnchor(): void {
		const m = Math.max(1, Math.min(props.totalMeasures, Math.round(targetMeasureInput.value || 1)));
		emit('addAnchor', m, 1, customLabel.value.trim() || undefined);
		customLabel.value = '';
	}

	function formatSec(sec: number): string {
		return `${sec.toFixed(2)} s`;
	}

	function describeAnchor(a: SyncAnchor): string {
		return `Compás ${a.measureNumber} → ${formatSec(a.audioTimeSeconds)}`;
	}
</script>

<template>
	<section
		aria-label="Calibración manual de sincronización"
		class="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4"
	>
		<div class="flex flex-wrap items-start justify-between gap-2 border-b border-[var(--border)] pb-3">
			<div>
				<h2 class="text-sm font-bold text-[var(--text)]">Calibración de sincronización audio ↔ partitura</h2>
				<p class="mt-0.5 text-xs text-[var(--text-muted)]">
					{{
						confidence === 'anchored'
							? 'Modo preciso: interpolando entre tus marcadores manuales.'
							: hasAudio
								? 'Modo estimado por tempo y desplazamiento: agregá marcadores si la grabación varía el pulso.'
								: 'Sin pista de audio real cargada: la calibración se aplicará en cuanto cargues la grabación.'
					}}
				</p>
			</div>

			<span
				class="rounded-full border px-2.5 py-0.5 text-[0.72rem] font-semibold"
				:class="
					confidence === 'anchored'
						? 'border-[var(--accent)] bg-[var(--bar-active-bg)] text-[var(--accent)]'
						: 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text-muted)]'
				"
			>
				{{ confidence === 'anchored' ? `${syncConfig.anchors.length} marcadores activos` : 'Mapa por BPM' }}
			</span>
		</div>

		<div class="mt-3 grid gap-4 md:grid-cols-3">
			<!-- Desplazamiento inicial -->
			<div class="flex flex-col gap-1.5">
				<label for="sync-offset-input" class="text-xs font-semibold text-[var(--text)]">
					Desplazamiento inicial (compás 1 en segundos)
				</label>
				<div class="flex items-center gap-1.5">
					<button type="button" class="toolbar-btn !min-h-8 !px-2 !text-xs" @click="adjustOffset(-0.1)">
						−0.1s
					</button>
					<input
						id="sync-offset-input"
						type="number"
						min="-30"
						max="120"
						step="0.05"
						:value="syncConfig.initialOffsetSeconds"
						class="w-24 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-sm text-[var(--text)] tabular-nums"
						@input="
							emit(
								'updateOffset',
								Number.isFinite(Number(($event.target as HTMLInputElement).value))
									? Number(($event.target as HTMLInputElement).value)
									: 0
							)
						"
					/>
					<button type="button" class="toolbar-btn !min-h-8 !px-2 !text-xs" @click="adjustOffset(0.1)">
						+0.1s
					</button>
				</div>
			</div>

			<!-- Tempo real de referencia -->
			<div class="flex flex-col gap-1.5">
				<label for="sync-ref-bpm-input" class="text-xs font-semibold text-[var(--text)]">
					BPM real de la grabación (escrito: {{ writtenBpm }} BPM)
				</label>
				<div class="flex items-center gap-1.5">
					<input
						id="sync-ref-bpm-input"
						type="number"
						min="20"
						max="300"
						step="0.5"
						:value="syncConfig.referenceBpm"
						class="w-24 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-1 text-sm text-[var(--text)] tabular-nums"
						@input="
							emit(
								'updateReferenceBpm',
								Math.max(20, Number(($event.target as HTMLInputElement).value) || writtenBpm)
							)
						"
					/>
					<button
						type="button"
						class="toolbar-btn !min-h-8 !px-2.5 !text-xs"
						@click="emit('updateReferenceBpm', writtenBpm)"
					>
						Igualar ({{ writtenBpm }})
					</button>
				</div>
			</div>

			<!-- Captura de marcador al vuelo -->
			<div class="flex flex-col gap-1.5">
				<label for="sync-anchor-measure-input" class="text-xs font-semibold text-[var(--text)]">
					Fijar marcador en tiempo actual ({{ formatSec(currentAudioTime) }})
				</label>
				<div class="flex flex-wrap items-center gap-1.5">
					<input
						id="sync-anchor-measure-input"
						v-model.number="targetMeasureInput"
						type="number"
						min="1"
						:max="totalMeasures"
						aria-label="Número de compás para el marcador"
						class="w-16 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-sm text-[var(--text)] tabular-nums"
					/>
					<input
						v-model="customLabel"
						type="text"
						placeholder="Etiqueta (opcional)"
						aria-label="Etiqueta del marcador"
						class="w-32 rounded-md border border-[var(--border)] bg-[var(--surface-subtle)] px-2 py-1 text-xs text-[var(--text)]"
					/>
					<button
						type="button"
						class="toolbar-btn is-primary !min-h-8 !px-2.5 !text-xs"
						@click="handleCaptureAnchor"
					>
						Fijar compás
					</button>
				</div>
			</div>
		</div>

		<div v-if="syncConfig.anchors.length > 0" class="mt-3 border-t border-[var(--border)] pt-3">
			<p class="mb-1.5 text-xs font-semibold text-[var(--text-muted)]">Marcadores guardados (clic para ir):</p>
			<div class="flex flex-wrap gap-1.5">
				<div
					v-for="anchor in syncConfig.anchors"
					:key="anchor.id"
					class="inline-flex items-center gap-1 rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] py-0.5 pr-1 pl-2.5 text-xs"
				>
					<button
						type="button"
						class="cursor-pointer font-semibold text-[var(--text)] tabular-nums hover:text-[var(--accent)]"
						@click="emit('seekTime', anchor.audioTimeSeconds)"
					>
						{{ anchor.label ? `${anchor.label} · ` : '' }}{{ describeAnchor(anchor) }}
					</button>
					<button
						type="button"
						:aria-label="`Eliminar marcador del compás ${anchor.measureNumber}`"
						class="cursor-pointer rounded-full px-1.5 py-0.5 text-[var(--text-muted)] hover:text-red-600"
						@click="emit('removeAnchor', anchor.id)"
					>
						✕
					</button>
				</div>
			</div>
		</div>
	</section>
</template>
