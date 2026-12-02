/**
 * Coordinador principal de reproducción y sincronización visual.
 * Une la fuente temporal activa (HTMLAudioElement + WaveSurfer cuando hay audio real,
 * o reloj Web Audio en modo secundario de ensayo), el mapa temporal, el metrónomo independiente
 * y el cursor continuo de OSMD, asegurando limpieza completa de timers, RAF y recursos.
 */
import { computed, onUnmounted, ref, watch } from 'vue';
import { audioTimeToMusicalPosition, musicalPositionToAudioTime } from '@/domain/synchronization/timeMapSynchronizer';
import { MetronomeAndSynthService } from '@/services/audio/metronomeAndSynthService';
import { RealAudioPlayer } from '@/services/audio/realAudioPlayer';
import type { OsmdScoreRenderer } from '@/services/notation/osmdRenderer';
import type {
	DrumInstrumentCode,
	PlaybackSourceMode,
	PlaybackStatus,
	SongRecord,
	SyncAnchor,
	SyncConfiguration,
} from '@/types/music';

export function usePlaybackCoordinator(options: {
	onSyncConfigPersist: (songId: string, config: SyncConfiguration) => Promise<void>;
	onAudioDurationDetected?: (songId: string, durationSeconds: number) => Promise<void>;
}) {
	const currentSong = ref<SongRecord | null>(null);
	const status = ref<PlaybackStatus>('stopped');
	const playbackMode = ref<PlaybackSourceMode>('synth');
	const metronomeEnabled = ref(false);
	const autoScrollEnabled = ref(true);
	const volume = ref(0.9);
	const zoom = ref(1.0);
	const statusAnnouncement = ref('');

	// Telemetría reactiva en vivo
	const currentAudioTime = ref(0);
	const audioDuration = ref(0);
	const currentMeasureNumber = ref(1);
	const currentFractionInMeasure = ref(0);
	const currentBeatLabel = ref('1');
	const currentSectionName = ref('Intro');
	const effectiveBpm = ref(95);
	const currentPass = ref(1);
	const totalPasses = ref(1);
	const isPreRoll = ref(false);
	const syncConfidence = ref<'anchored' | 'tempo-map'>('tempo-map');

	const syncConfig = ref<SyncConfiguration>({
		initialOffsetSeconds: 0,
		referenceBpm: 95,
		playbackRate: 1,
		anchors: [],
	});

	let renderer: OsmdScoreRenderer | null = null;
	let rafId: number | null = null;
	let synthTickTimer: number | null = null;
	let synthLastMeasurePassKey = '';
	let synthLastTick = -1;
	let synthClockTime = 0;
	let synthLastFrameMs = 0;
	let lastMetronomeBeatKey = '';

	const synthService = new MetronomeAndSynthService();
	const realAudioPlayer = new RealAudioPlayer({
		onReady: (dur) => {
			audioDuration.value = dur;
			if (currentSong.value) {
				void options.onAudioDurationDetected?.(currentSong.value.id, dur);
			}
		},
		onPlayStateChange: (playing) => {
			if (playbackMode.value === 'audio') {
				status.value = playing ? 'playing' : status.value === 'stopped' ? 'stopped' : 'paused';
			}
		},
		onEnded: () => {
			if (playbackMode.value === 'audio') {
				stop(true);
			}
		},
		onTimeUpdate: (sec) => {
			if (playbackMode.value === 'audio' && status.value !== 'playing') {
				currentAudioTime.value = sec;
				applyMusicalPositionFromSeconds(sec);
			}
		},
	});

	const hasRealAudio = computed(() => Boolean(currentSong.value?.hasAudio && realAudioPlayer.hasMedia()));
	const totalMeasures = computed(() => currentSong.value?.scoreModel.totalMeasures ?? 0);

	function attachRenderer(nextRenderer: OsmdScoreRenderer | null): void {
		renderer = nextRenderer;
		if (renderer && currentSong.value) {
			renderer.updateCursor(currentMeasureNumber.value, currentFractionInMeasure.value, false);
		}
	}

	function attachWaveformContainer(
		container: HTMLElement | null,
		colors: { waveColor: string; progressColor: string }
	): void {
		realAudioPlayer.attachWaveformContainer(container, colors);
	}

	function updateWaveformTheme(waveColor: string, progressColor: string): void {
		realAudioPlayer.updateWaveformTheme(waveColor, progressColor);
	}

	let loadSongGeneration = 0;

	async function loadSong(song: SongRecord, audioSource?: Blob | string): Promise<void> {
		const generation = ++loadSongGeneration;
		currentSong.value = song;
		syncConfig.value = {
			initialOffsetSeconds: song.syncConfig.initialOffsetSeconds,
			referenceBpm: song.syncConfig.referenceBpm || song.scoreModel.baseBpm,
			playbackRate: song.syncConfig.playbackRate || 1,
			anchors: song.syncConfig.anchors.map((a) => ({ ...a })),
		};
		stop(false);

		realAudioPlayer.setPlaybackRate(syncConfig.value.playbackRate);
		realAudioPlayer.setVolume(volume.value);

		if (typeof audioSource === 'string') {
			await realAudioPlayer.loadUrl(audioSource);
			if (generation !== loadSongGeneration) return;
			audioDuration.value = song.audioDurationSeconds ?? realAudioPlayer.getDuration();
			playbackMode.value = 'audio';
		} else if (audioSource) {
			await realAudioPlayer.loadBlob(audioSource);
			if (generation !== loadSongGeneration) return;
			audioDuration.value = song.audioDurationSeconds ?? realAudioPlayer.getDuration();
			playbackMode.value = 'audio';
		} else {
			realAudioPlayer.clearMedia();
			audioDuration.value = 0;
			playbackMode.value = 'synth';
		}

		if (generation !== loadSongGeneration) return;
		currentAudioTime.value = 0;
		recomputeCachedDuration();
		applyMusicalPositionFromSeconds(0);
	}

	let cachedTotalDurationSeconds = 0;
	function recomputeCachedDuration(): void {
		if (!currentSong.value) {
			cachedTotalDurationSeconds = 0;
			return;
		}
		cachedTotalDurationSeconds = musicalPositionToAudioTime(
			currentSong.value.scoreModel.totalMeasures,
			1,
			currentSong.value.scoreModel,
			syncConfig.value
		);
	}

	function applyMusicalPositionFromSeconds(seconds: number): void {
		const song = currentSong.value;
		if (!song) return;

		const pos = audioTimeToMusicalPosition(seconds, song.scoreModel, syncConfig.value);
		currentMeasureNumber.value = pos.measureNumber;
		currentFractionInMeasure.value = pos.fractionInMeasure;
		currentBeatLabel.value = pos.beatLabel;
		currentSectionName.value = pos.sectionName;
		effectiveBpm.value = pos.effectiveBpm;
		currentPass.value = pos.currentPass ?? 1;
		totalPasses.value = pos.totalPasses ?? 1;
		isPreRoll.value = pos.isPreRoll;
		syncConfidence.value = pos.confidence;

		renderer?.updateCursor(
			pos.measureNumber,
			pos.fractionInMeasure,
			status.value === 'playing' && autoScrollEnabled.value
		);
	}

	function handleMetronomeAndOptionalSynth(seconds: number): void {
		const song = currentSong.value;
		if (!song || status.value !== 'playing') return;

		const pos = audioTimeToMusicalPosition(seconds, song.scoreModel, syncConfig.value);
		if (pos.isPreRoll) return;

		const beatKey = `${pos.currentPass ?? 1}:${pos.measureNumber}:${pos.beat}`;
		const measurePassKey = `${pos.currentPass ?? 1}:${pos.measureNumber}`;

		const isNewBeat = beatKey !== lastMetronomeBeatKey;
		if (isNewBeat) {
			lastMetronomeBeatKey = beatKey;
		}

		if (measurePassKey !== synthLastMeasurePassKey || pos.tickInMeasure < synthLastTick) {
			synthLastMeasurePassKey = measurePassKey;
			synthLastTick = -1;
		}

		if (pos.tickInMeasure !== synthLastTick) {
			const prevTick = synthLastTick;
			synthLastTick = pos.tickInMeasure;
			const measure = song.scoreModel.measures[pos.measureNumber - 1];
			const crossedEvents =
				measure?.events.filter((ev) => ev.tick > prevTick && ev.tick <= pos.tickInMeasure) ?? [];
			const instrumentSet = new Set<DrumInstrumentCode>();
			for (const ev of crossedEvents) {
				for (const h of ev.hands) instrumentSet.add(h);
				for (const f of ev.feet) instrumentSet.add(f);
			}
			const instruments = Array.from(instrumentSet);
			if (instruments.length > 0 || isNewBeat) {
				synthService.triggerBeatEventsForMode(
					playbackMode.value,
					instruments,
					metronomeEnabled.value,
					pos.beat === 1,
					undefined,
					isNewBeat
				);
			}
		} else if (isNewBeat && metronomeEnabled.value) {
			synthService.playMetronomeClick(undefined, pos.beat === 1);
		}
	}

	function stopLoops(): void {
		if (rafId !== null) {
			cancelAnimationFrame(rafId);
			rafId = null;
		}
		if (synthTickTimer !== null) {
			window.clearInterval(synthTickTimer);
			synthTickTimer = null;
		}
	}

	function animationLoop(nowMs: number): void {
		if (status.value !== 'playing' || !currentSong.value) return;

		if (playbackMode.value === 'audio') {
			const t = realAudioPlayer.getCurrentTime();
			currentAudioTime.value = t;
			applyMusicalPositionFromSeconds(t);
			handleMetronomeAndOptionalSynth(t);
		} else {
			const dt = synthLastFrameMs > 0 ? (nowMs - synthLastFrameMs) / 1000 : 0;
			synthLastFrameMs = nowMs;
			synthClockTime += dt * syncConfig.value.playbackRate;
			currentAudioTime.value = synthClockTime;

			const totalEstimatedDuration =
				cachedTotalDurationSeconds ||
				musicalPositionToAudioTime(
					currentSong.value.scoreModel.totalMeasures,
					1,
					currentSong.value.scoreModel,
					syncConfig.value
				);
			if (synthClockTime >= totalEstimatedDuration) {
				stop(true);
				return;
			}
			applyMusicalPositionFromSeconds(synthClockTime);
			handleMetronomeAndOptionalSynth(synthClockTime);
		}

		rafId = requestAnimationFrame(animationLoop);
	}

	async function play(): Promise<void> {
		if (!currentSong.value) return;
		if (metronomeEnabled.value || playbackMode.value === 'synth') {
			synthService.ensureContext();
		}

		if (status.value === 'finished') {
			currentAudioTime.value = 0;
			synthClockTime = 0;
			if (playbackMode.value === 'audio') {
				realAudioPlayer.seekToSeconds(0);
			}
		}

		lastMetronomeBeatKey = '';
		synthLastMeasurePassKey = '';
		synthLastTick = -1;

		if (playbackMode.value === 'audio' && realAudioPlayer.hasMedia()) {
			status.value = 'playing';
			await realAudioPlayer.play();
		} else {
			playbackMode.value = 'synth';
			synthClockTime = currentAudioTime.value;
			synthLastFrameMs = performance.now();
			status.value = 'playing';
		}

		statusAnnouncement.value = `Reproduciendo desde compás ${currentMeasureNumber.value}`;
		stopLoops();
		rafId = requestAnimationFrame(animationLoop);
	}

	function pause(): void {
		if (status.value !== 'playing') return;
		stopLoops();
		if (playbackMode.value === 'audio') {
			realAudioPlayer.pause();
		}
		status.value = 'paused';
		statusAnnouncement.value = `Pausado en compás ${currentMeasureNumber.value}`;
	}

	async function togglePlay(): Promise<void> {
		if (status.value === 'playing') {
			pause();
		} else {
			await play();
		}
	}

	function stop(finished = false): void {
		stopLoops();
		if (realAudioPlayer.hasMedia()) {
			realAudioPlayer.stop();
		}
		synthClockTime = 0;
		currentAudioTime.value = 0;
		lastMetronomeBeatKey = '';
		synthLastMeasurePassKey = '';
		synthLastTick = -1;
		status.value = finished ? 'finished' : 'stopped';
		applyMusicalPositionFromSeconds(0);
		statusAnnouncement.value = finished ? 'Canción finalizada' : 'Detenido, vuelto al compás 1';
	}

	function jumpToMeasure(measureNumber: number): void {
		const song = currentSong.value;
		if (!song) return;

		const clamped = Math.max(1, Math.min(song.scoreModel.totalMeasures, measureNumber));
		const targetSeconds = musicalPositionToAudioTime(clamped, 0, song.scoreModel, syncConfig.value);

		lastMetronomeBeatKey = '';
		synthLastMeasurePassKey = '';
		synthLastTick = -1;
		currentAudioTime.value = targetSeconds;
		synthClockTime = targetSeconds;

		if (playbackMode.value === 'audio' && realAudioPlayer.hasMedia()) {
			realAudioPlayer.seekToSeconds(targetSeconds);
		}
		applyMusicalPositionFromSeconds(targetSeconds);
		statusAnnouncement.value = `Compás ${clamped}`;
	}

	function seekAudioSeconds(seconds: number): void {
		const target = Math.max(0, seconds);
		lastMetronomeBeatKey = '';
		synthLastMeasurePassKey = '';
		synthLastTick = -1;
		currentAudioTime.value = target;
		synthClockTime = target;
		if (playbackMode.value === 'audio' && realAudioPlayer.hasMedia()) {
			realAudioPlayer.seekToSeconds(target);
		}
		applyMusicalPositionFromSeconds(target);
	}

	function setPlaybackRate(rate: number): void {
		const clamped = Math.max(0.5, Math.min(1.25, rate));
		syncConfig.value = { ...syncConfig.value, playbackRate: clamped };
		recomputeCachedDuration();
		realAudioPlayer.setPlaybackRate(clamped);
		applyMusicalPositionFromSeconds(currentAudioTime.value);
		void persistSyncConfig();
	}

	function setVolume(nextVol: number): void {
		const clamped = Math.max(0, Math.min(1, nextVol));
		volume.value = clamped;
		realAudioPlayer.setVolume(clamped);
	}

	function toggleMetronome(): void {
		metronomeEnabled.value = !metronomeEnabled.value;
		if (metronomeEnabled.value) {
			synthService.ensureContext();
		}
		statusAnnouncement.value = metronomeEnabled.value ? 'Metrónomo activado' : 'Metrónomo desactivado';
	}

	function toggleAutoScroll(): void {
		autoScrollEnabled.value = !autoScrollEnabled.value;
		statusAnnouncement.value = autoScrollEnabled.value ? 'Auto-scroll activado' : 'Auto-scroll desactivado';
	}

	function setPlaybackSourceMode(mode: PlaybackSourceMode): void {
		if (mode === 'audio' && !hasRealAudio.value) return;
		const wasPlaying = status.value === 'playing';
		if (wasPlaying) pause();
		playbackMode.value = mode;
	}

	function setZoom(nextZoom: number): void {
		const clamped = Math.max(0.6, Math.min(1.8, Number(nextZoom.toFixed(2))));
		zoom.value = clamped;
		renderer?.setZoom(clamped);
	}

	function updateSyncParameters(
		patch: Partial<Pick<SyncConfiguration, 'initialOffsetSeconds' | 'referenceBpm'>>
	): void {
		syncConfig.value = {
			...syncConfig.value,
			...patch,
		};
		recomputeCachedDuration();
		applyMusicalPositionFromSeconds(currentAudioTime.value);
		void persistSyncConfig();
	}

	function addSyncAnchorAtCurrentAudio(measureNumber: number, beat = 1, label?: string): void {
		const newAnchor: SyncAnchor = {
			id: `anchor-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`,
			measureNumber,
			beat,
			audioTimeSeconds: Number(currentAudioTime.value.toFixed(3)),
			label: label || `Compás ${measureNumber}`,
		};
		const filtered = syncConfig.value.anchors.filter(
			(a) => !(a.measureNumber === measureNumber && a.beat === beat)
		);
		syncConfig.value = {
			...syncConfig.value,
			anchors: [...filtered, newAnchor].sort((a, b) => a.measureNumber - b.measureNumber),
		};
		recomputeCachedDuration();
		applyMusicalPositionFromSeconds(currentAudioTime.value);
		void persistSyncConfig();
	}

	function removeSyncAnchor(anchorId: string): void {
		syncConfig.value = {
			...syncConfig.value,
			anchors: syncConfig.value.anchors.filter((a) => a.id !== anchorId),
		};
		recomputeCachedDuration();
		applyMusicalPositionFromSeconds(currentAudioTime.value);
		void persistSyncConfig();
	}

	async function persistSyncConfig(): Promise<void> {
		if (!currentSong.value) return;
		await options.onSyncConfigPersist(currentSong.value.id, syncConfig.value);
	}

	watch(autoScrollEnabled, (enabled) => {
		if (enabled && renderer) {
			renderer.updateCursor(currentMeasureNumber.value, currentFractionInMeasure.value, true);
		}
	});

	function dispose(): void {
		stopLoops();
		realAudioPlayer.dispose();
		synthService.dispose();
		renderer?.dispose();
		renderer = null;
	}

	onUnmounted(() => {
		dispose();
	});

	return {
		currentSong,
		status,
		playbackMode,
		hasRealAudio,
		metronomeEnabled,
		autoScrollEnabled,
		volume,
		zoom,
		statusAnnouncement,
		currentAudioTime,
		audioDuration,
		currentMeasureNumber,
		currentFractionInMeasure,
		currentBeatLabel,
		currentSectionName,
		effectiveBpm,
		currentPass,
		totalPasses,
		isPreRoll,
		syncConfidence,
		syncConfig,
		totalMeasures,
		attachRenderer,
		attachWaveformContainer,
		updateWaveformTheme,
		loadSong,
		play,
		pause,
		togglePlay,
		stop,
		jumpToMeasure,
		seekAudioSeconds,
		setPlaybackRate,
		setVolume,
		toggleMetronome,
		toggleAutoScroll,
		setPlaybackSourceMode,
		setZoom,
		updateSyncParameters,
		addSyncAnchorAtCurrentAudio,
		removeSyncAnchor,
		dispose,
	};
}
