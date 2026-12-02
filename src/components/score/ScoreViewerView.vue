<!--
  Vista principal del visor y reproductor digital de partituras.
  Prioriza la jerarquía musical: identificación y telemetría, barra de transporte,
  forma de onda de audio real, navegación por secciones, calibración opcional y partitura continua.
-->
<script setup lang="ts">
	import { computed, onMounted, ref, watch } from 'vue';
	import { useRoute } from 'vue-router';
	import { useLibraryStore } from '@/app/stores/useLibraryStore';
	import { useViewerStore } from '@/app/stores/useViewerStore';
	import WaveformPlayerBar from '@/components/audio/WaveformPlayerBar.vue';
	import AttachLyricsDialog from '@/components/score/AttachLyricsDialog.vue';
	import ContinuousScoreCanvas from '@/components/score/ContinuousScoreCanvas.vue';
	import ScoreSourceEditorDialog from '@/components/score/ScoreSourceEditorDialog.vue';
	import SectionsNavBar from '@/components/score/SectionsNavBar.vue';
	import SyncCalibrationDrawer from '@/components/score/SyncCalibrationDrawer.vue';
	import TransportToolbar from '@/components/score/TransportToolbar.vue';
	import { useKeyboardShortcuts } from '@/composables/useKeyboardShortcuts';
	import { usePlaybackCoordinator } from '@/composables/usePlaybackCoordinator';
	import { useThemeScheme } from '@/composables/useThemeScheme';
	import { getNotationProfileById } from '@/domain/notation/notationProfiles';
	import type { OsmdScoreRenderer } from '@/services/notation/osmdRenderer';
	import { songRepository } from '@/services/persistence/songRepository';
	import type { SongRecord, SongSummary } from '@/types/music';

	const route = useRoute();
	const libraryStore = useLibraryStore();
	const viewerStore = useViewerStore();
	const { isDark, osmdColors } = useThemeScheme();

	const uploadError = ref<string | null>(null);
	const missingAudioNotice = ref<string | null>(null);
	const relinkAudioInputRef = ref<HTMLInputElement | null>(null);
	const isLoadingSong = ref(false);
	const sourceEditorOpen = ref(false);
	const attachLyricsOpen = ref(false);
	const activeSong = ref<SongRecord | undefined>(undefined);
	let loadRequestToken = 0;

	const coordinator = usePlaybackCoordinator({
		onSyncConfigPersist: async (songId, nextSync) => {
			await libraryStore.saveSyncConfig(songId, nextSync);
		},
		onAudioDurationDetected: async (songId, dur) => {
			await libraryStore.updateAudioDuration(songId, dur);
		},
	});

	const routeSongId = computed<string | undefined>(() =>
		typeof route.params.id === 'string' && route.params.id.length > 0 ? route.params.id : undefined
	);

	const isMissingRouteSong = computed(
		() => libraryStore.isInitialized && Boolean(routeSongId.value) && !libraryStore.getSongById(routeSongId.value!)
	);

	const activeSummary = computed<SongSummary | undefined>(() => {
		if (routeSongId.value) {
			return libraryStore.getSongById(routeSongId.value);
		}
		return libraryStore.getSongById(viewerStore.activeSongId) ?? libraryStore.sortedSongs[0];
	});

	const statusText = computed(() => {
		if (coordinator.status.value === 'playing') {
			return coordinator.isPreRoll.value ? 'Intro audio...' : 'Reproduciendo';
		}
		if (coordinator.status.value === 'paused') return 'Pausado';
		if (coordinator.status.value === 'finished') return 'Finalizado';
		return 'Detenido';
	});

	const activeProfile = computed(() => {
		const song = activeSong.value;
		return getNotationProfileById(song?.scoreModel.notationProfileId, {
			instrument: song?.scoreModel.instrument ?? song?.instrument ?? '',
			isPercussion: song?.scoreModel.isPercussion ?? song?.isPercussion ?? false,
		});
	});

	const currentXmlMeasureNumber = computed(() => {
		const idx = coordinator.currentMeasureNumber.value - 1;
		return activeSong.value?.scoreModel.measures[idx]?.xmlMeasureNumber;
	});

	async function loadActiveSongIntoCoordinator(): Promise<void> {
		const requestToken = ++loadRequestToken;
		missingAudioNotice.value = null;
		const summary = activeSummary.value;
		if (!summary) {
			activeSong.value = undefined;
			isLoadingSong.value = false;
			return;
		}

		isLoadingSong.value = true;
		try {
			const fullSong = await libraryStore.loadFullSong(summary.id);
			if (requestToken !== loadRequestToken) return;
			if (!fullSong) {
				activeSong.value = undefined;
				return;
			}

			activeSong.value = fullSong;
			viewerStore.setActiveSongId(fullSong.id);
			void libraryStore.markLastOpened(fullSong.id);

			let audioUrl: string | undefined;
			if (fullSong.hasAudio) {
				const audioStatus = await songRepository.checkAudioAvailability(
					fullSong.id,
					fullSong.audioFilePath ?? fullSong.audioFileName
				);
				if (requestToken !== loadRequestToken) return;
				if (audioStatus.available) {
					audioUrl = libraryStore.getAudioUrlForSong(fullSong.id);
				} else {
					missingAudioNotice.value =
						audioStatus.message ??
						`Archivo no encontrado: ${fullSong.audioFilePath ?? fullSong.audioFileName ?? 'audio vinculado'}`;
				}
			}

			if (requestToken !== loadRequestToken) return;
			await coordinator.loadSong(fullSong, audioUrl);
		} finally {
			if (requestToken === loadRequestToken) {
				isLoadingSong.value = false;
			}
		}
	}

	onMounted(async () => {
		await libraryStore.initialize();
		if (!routeSongId.value && !libraryStore.getSongById(viewerStore.activeSongId)) {
			const lastOpenedId = await songRepository.getLastOpenedSongId();
			if (lastOpenedId && libraryStore.getSongById(lastOpenedId)) {
				viewerStore.setActiveSongId(lastOpenedId);
			}
		}
		await loadActiveSongIntoCoordinator();
	});

	watch(
		() => activeSummary.value?.id,
		(nextId, prevId) => {
			if (nextId && nextId !== prevId) {
				void loadActiveSongIntoCoordinator();
			}
		}
	);

	// También recargamos si cambia el hash de la partitura (reemplazo desde biblioteca)
	watch(
		() => activeSummary.value?.contentHash,
		(nextHash, prevHash) => {
			if (nextHash && prevHash && nextHash !== prevHash) {
				void loadActiveSongIntoCoordinator();
			}
		}
	);

	async function handleAudioUpload(file: File): Promise<void> {
		const song = activeSong.value;
		if (!song) return;
		uploadError.value = null;
		try {
			await libraryStore.attachAudioFile(song.id, file, 0);
			missingAudioNotice.value = null;
			const refreshed = (await libraryStore.loadFullSong(song.id)) ?? song;
			activeSong.value = refreshed;
			const audioUrl = libraryStore.getAudioUrlForSong(song.id);
			await coordinator.loadSong(refreshed, audioUrl);
		} catch (error) {
			uploadError.value = error instanceof Error ? error.message : 'No pudimos cargar el archivo de audio.';
		}
	}

	function triggerRelinkAudio(): void {
		relinkAudioInputRef.value?.click();
	}

	async function handleRelinkAudioSelected(event: Event): Promise<void> {
		const input = event.target as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		await handleAudioUpload(file);
	}

	async function handleRemoveAudio(): Promise<void> {
		const song = activeSong.value;
		if (!song) return;
		missingAudioNotice.value = null;
		await libraryStore.removeAudioFromSong(song.id);
		const refreshed = (await libraryStore.loadFullSong(song.id)) ?? song;
		activeSong.value = refreshed;
		await coordinator.loadSong(refreshed, undefined);
	}

	function handleRendererReady(renderer: OsmdScoreRenderer | null): void {
		coordinator.attachRenderer(renderer);
	}

	useKeyboardShortcuts({
		onTogglePlay: () => {
			void coordinator.togglePlay();
		},
		onStop: () => coordinator.stop(false),
		onToggleMetronome: () => coordinator.toggleMetronome(),
		onPreviousMeasure: () => coordinator.jumpToMeasure(coordinator.currentMeasureNumber.value - 1),
		onNextMeasure: () => coordinator.jumpToMeasure(coordinator.currentMeasureNumber.value + 1),
	});
</script>

<template>
	<main class="mx-auto flex w-full flex-1 flex-col gap-3 px-2 py-3 sm:px-4 sm:py-4">
		<div
			v-if="isMissingRouteSong"
			class="flex flex-col items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center"
		>
			<p class="text-base font-bold text-[var(--text)]">No encontramos esa partitura en tu biblioteca</p>
			<p class="text-xs text-[var(--text-muted)]">
				Es posible que haya sido eliminada o que el enlace ya no sea válido.
			</p>
			<RouterLink to="/biblioteca" class="toolbar-btn is-primary">Volver a la biblioteca</RouterLink>
		</div>

		<div
			v-else-if="!libraryStore.isInitialized || libraryStore.isLoading || isLoadingSong"
			id="viewer-loading-state"
			class="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center"
		>
			<p class="text-sm font-medium text-[var(--text-muted)]">Cargando partitura...</p>
		</div>

		<div
			v-else-if="!activeSong"
			class="flex flex-col items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center"
		>
			<p class="text-sm font-medium text-[var(--text-muted)]">
				No hay canciones cargadas en la biblioteca todavía.
			</p>
			<RouterLink to="/biblioteca" class="toolbar-btn is-primary">Ir a la biblioteca</RouterLink>
		</div>

		<template v-else>
			<!-- 1. Identificación de la canción y telemetría en vivo -->
			<section
				aria-label="Información de la obra"
				class="flex flex-col gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-3"
			>
				<div class="flex flex-wrap items-baseline justify-between gap-2">
					<div class="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
						<h1 class="text-lg font-bold tracking-tight text-[var(--text)] sm:text-xl">
							{{ activeSong.title }}
						</h1>
						<p class="text-xs font-medium text-[var(--text-muted)] sm:text-sm">
							{{ activeSong.artist }} — {{ activeSong.subtitle }}
						</p>
					</div>

					<div class="flex flex-wrap items-center gap-1.5 text-xs font-semibold tabular-nums" aria-live="off">
						<span
							class="rounded-full border px-2.5 py-0.5"
							:class="
								coordinator.status.value === 'playing'
									? 'border-[var(--accent)] text-[var(--accent)]'
									: 'border-[var(--border)] bg-[var(--surface-subtle)] text-[var(--text)]'
							"
						>
							{{ statusText }}
						</span>
						<span
							class="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-0.5"
						>
							{{ coordinator.currentSectionName.value }}
						</span>
						<span
							class="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-0.5"
						>
							Compás {{ coordinator.currentMeasureNumber.value }} / {{ coordinator.totalMeasures.value }}
							<template
								v-if="
									currentXmlMeasureNumber &&
									currentXmlMeasureNumber !== String(coordinator.currentMeasureNumber.value)
								"
							>
								(partitura {{ currentXmlMeasureNumber }})
							</template>
						</span>
						<span
							v-if="coordinator.totalPasses.value > 1"
							id="playback-pass-badge"
							class="rounded-full border border-[var(--accent)]/50 bg-[var(--surface-subtle)] px-2.5 py-0.5 text-[var(--accent)]"
						>
							Pasada {{ coordinator.currentPass.value }}/{{ coordinator.totalPasses.value }}
						</span>
						<span
							v-if="activeSong.scoreModel.hasExplicitTempo === false"
							id="unindicated-tempo-badge"
							class="rounded-full border border-amber-500/50 bg-amber-500/10 px-2.5 py-0.5 text-amber-700 dark:text-amber-300"
							title="La partitura no especifica tempo; podés ajustarlo desde Sincronización."
						>
							Tempo no indicado ({{ coordinator.effectiveBpm.value }} BPM base)
						</span>
						<button type="button" class="toolbar-btn text-xs" @click="sourceEditorOpen = true">
							Editar XML / JSON
						</button>
						<button type="button" class="toolbar-btn text-xs" @click="attachLyricsOpen = true">
							Adjuntar letra
						</button>
						<span
							class="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-0.5"
						>
							Tiempo {{ coordinator.currentBeatLabel.value }}
						</span>
						<span
							class="rounded-full border border-[var(--border)] bg-[var(--surface-subtle)] px-2.5 py-0.5"
						>
							{{ coordinator.effectiveBpm.value }} BPM
						</span>
					</div>
				</div>

				<!-- 2. Controles de transporte -->
				<TransportToolbar
					:status="coordinator.status.value"
					:playback-mode="coordinator.playbackMode.value"
					:has-real-audio="coordinator.hasRealAudio.value"
					:supports-synth="activeProfile.supportsSynth !== false"
					:synth-disabled-reason="activeProfile.synthDisabledReason"
					:metronome-enabled="coordinator.metronomeEnabled.value"
					:auto-scroll-enabled="coordinator.autoScrollEnabled.value"
					:playback-rate="coordinator.syncConfig.value.playbackRate"
					:zoom="coordinator.zoom.value"
					:grid-cols="viewerStore.gridLayout.cols"
					:grid-rows="viewerStore.gridLayout.rows"
					:calibration-open="viewerStore.calibrationDrawerOpen"
					:status-announcement="coordinator.statusAnnouncement.value"
					@toggle-play="coordinator.togglePlay()"
					@stop="coordinator.stop(false)"
					@toggle-metronome="coordinator.toggleMetronome()"
					@toggle-auto-scroll="coordinator.toggleAutoScroll()"
					@speed-change="(rate) => coordinator.setPlaybackRate(rate)"
					@zoom-change="(z) => coordinator.setZoom(z)"
					@grid-cols-change="(c) => viewerStore.setGridCols(c)"
					@grid-rows-change="(r) => viewerStore.setGridRows(r)"
					@mode-change="(m) => coordinator.setPlaybackSourceMode(m)"
					@toggle-calibration="viewerStore.toggleCalibrationDrawer()"
				/>

				<!-- 4. Navegación por secciones -->
				<SectionsNavBar
					:sections="activeSong.scoreModel.sections"
					:current-section-name="coordinator.currentSectionName.value"
					@select-section="(bar) => coordinator.jumpToMeasure(bar)"
				/>
			</section>

			<!-- 3. Forma de onda y reproductor de audio real -->
			<WaveformPlayerBar
				:has-audio="coordinator.hasRealAudio.value"
				:audio-file-name="activeSong.audioFileName"
				:current-time="coordinator.currentAudioTime.value"
				:duration="coordinator.audioDuration.value"
				:volume="coordinator.volume.value"
				:initial-offset-seconds="coordinator.syncConfig.value.initialOffsetSeconds"
				:anchors="coordinator.syncConfig.value.anchors"
				:is-dark="isDark"
				@mount-waveform="(el, colors) => coordinator.attachWaveformContainer(el, colors)"
				@theme-update="(colors) => coordinator.updateWaveformTheme(colors.waveColor, colors.progressColor)"
				@upload-audio="handleAudioUpload"
				@remove-audio="handleRemoveAudio"
				@volume-change="(v) => coordinator.setVolume(v)"
				@seek-time="(sec) => coordinator.seekAudioSeconds(sec)"
				@update-offset="(s) => coordinator.updateSyncParameters({ initialOffsetSeconds: s })"
			/>

			<div
				v-if="missingAudioNotice"
				id="missing-audio-banner"
				role="alert"
				class="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200"
			>
				<span>{{ missingAudioNotice }}</span>
				<button type="button" class="toolbar-btn text-xs" @click="triggerRelinkAudio">Re-vincular audio</button>
			</div>
			<input
				ref="relinkAudioInputRef"
				type="file"
				accept="audio/*"
				class="hidden"
				aria-label="Re-vincular archivo de audio"
				@change="handleRelinkAudioSelected"
			/>

			<p
				v-if="uploadError"
				role="alert"
				class="rounded-lg border border-red-400/50 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-300"
			>
				{{ uploadError }}
			</p>

			<!-- Panel de calibración manual (desplegable) -->
			<SyncCalibrationDrawer
				v-if="viewerStore.calibrationDrawerOpen"
				:sync-config="coordinator.syncConfig.value"
				:written-bpm="activeSong.scoreModel.baseBpm"
				:total-measures="activeSong.scoreModel.totalMeasures"
				:current-measure="coordinator.currentMeasureNumber.value"
				:current-audio-time="coordinator.currentAudioTime.value"
				:has-audio="coordinator.hasRealAudio.value"
				:confidence="coordinator.syncConfidence.value"
				@update-offset="(s) => coordinator.updateSyncParameters({ initialOffsetSeconds: s })"
				@update-reference-bpm="(b) => coordinator.updateSyncParameters({ referenceBpm: b })"
				@add-anchor="(m, b, l) => coordinator.addSyncAnchorAtCurrentAudio(m, b, l)"
				@remove-anchor="(id) => coordinator.removeSyncAnchor(id)"
				@seek-time="(sec) => coordinator.seekAudioSeconds(sec)"
			/>

			<!-- 5. Partitura continua ocupando la mayor parte del espacio -->
			<ContinuousScoreCanvas
				:xml-content="activeSong.xmlContent"
				:score-model="activeSong.scoreModel"
				:zoom="coordinator.zoom.value"
				:grid-layout="viewerStore.gridLayout"
				:theme-colors="osmdColors"
				@measure-select="(m) => coordinator.jumpToMeasure(m)"
				@renderer-ready="handleRendererReady"
			/>

			<ScoreSourceEditorDialog
				:open="sourceEditorOpen"
				:song-id="activeSong.id"
				@close="sourceEditorOpen = false"
				@saved="loadActiveSongIntoCoordinator"
			/>

			<AttachLyricsDialog
				:open="attachLyricsOpen"
				:song-id="activeSong.id"
				@close="attachLyricsOpen = false"
				@saved="loadActiveSongIntoCoordinator"
			/>
		</template>
	</main>
</template>
