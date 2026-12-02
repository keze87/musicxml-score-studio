/**
 * Servicio de reproducción de audio real y visualización de forma de onda con WaveSurfer.js.
 * Mantiene un único HTMLAudioElement como fuente maestra de tiempo y limpia estrictamente
 * los ObjectURLs e instancias de WaveSurfer al cambiar de archivo o desmontar el visor.
 */
import type WaveSurfer from 'wavesurfer.js';

export interface RealAudioPlayerOptions {
	audioElementFactory?: () => HTMLAudioElement;
	createWaveSurfer?: boolean;
	onEnded?: () => void;
	onTimeUpdate?: (seconds: number) => void;
	onReady?: (durationSeconds: number) => void;
	onPlayStateChange?: (isPlaying: boolean) => void;
}

export class RealAudioPlayer {
	private audio: HTMLAudioElement;
	private wavesurfer: WaveSurfer | null = null;
	private currentObjectUrl: string | null = null;
	private waveformContainer: HTMLElement | null = null;
	private options: RealAudioPlayerOptions;
	private loadedMedia = false;
	private waveformMountToken = 0;

	private readonly handlePlay = (): void => {
		this.options.onPlayStateChange?.(true);
	};

	private readonly handlePause = (): void => {
		this.options.onPlayStateChange?.(false);
	};

	private readonly handleEnded = (): void => {
		this.options.onPlayStateChange?.(false);
		this.options.onEnded?.();
	};

	private readonly handleLoadedMetadata = (): void => {
		const dur = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
		if (dur > 0) this.options.onReady?.(dur);
	};

	private readonly handleTimeUpdate = (): void => {
		this.options.onTimeUpdate?.(this.audio.currentTime || 0);
	};

	constructor(options: RealAudioPlayerOptions = {}) {
		this.options = options;
		this.audio = options.audioElementFactory ? options.audioElementFactory() : new Audio();
		this.audio.preload = 'metadata';

		this.audio.addEventListener('play', this.handlePlay);
		this.audio.addEventListener('pause', this.handlePause);
		this.audio.addEventListener('ended', this.handleEnded);
		this.audio.addEventListener('loadedmetadata', this.handleLoadedMetadata);
		this.audio.addEventListener('timeupdate', this.handleTimeUpdate);
	}

	/**
	 * Monta o actualiza la instancia de WaveSurfer sobre un contenedor del DOM,
	 * enlazándola al mismo HTMLAudioElement para garantizar una única fuente de reloj.
	 */
	attachWaveformContainer(
		container: HTMLElement | null,
		colors?: { waveColor: string; progressColor: string }
	): void {
		this.waveformContainer = container;
		const mountToken = ++this.waveformMountToken;
		if (this.wavesurfer) {
			this.wavesurfer.destroy();
			this.wavesurfer = null;
		}
		if (!container || this.options.createWaveSurfer === false) return;

		void import('wavesurfer.js').then(({ default: WaveSurferModule }) => {
			if (mountToken !== this.waveformMountToken || this.waveformContainer !== container) return;

			const ws = WaveSurferModule.create({
				container,
				media: this.audio,
				height: 58,
				waveColor: colors?.waveColor ?? '#9e9285',
				progressColor: colors?.progressColor ?? '#a64b2a',
				cursorColor: colors?.progressColor ?? '#c83e1f',
				cursorWidth: 2,
				barWidth: 2,
				barGap: 2,
				barRadius: 2,
				normalize: true,
				dragToSeek: true,
			});

			ws.on('ready', (duration) => {
				if (Number.isFinite(duration) && duration > 0) {
					this.options.onReady?.(duration);
				}
			});

			this.wavesurfer = ws;
			if (this.currentObjectUrl) {
				ws.load(this.currentObjectUrl).catch(() => {
					// Si la decodificación de peaks falla, HTMLAudioElement sigue reproduciendo.
				});
			}
		});
	}

	updateWaveformTheme(waveColor: string, progressColor: string): void {
		if (!this.wavesurfer) return;
		this.wavesurfer.setOptions({
			waveColor,
			progressColor,
			cursorColor: progressColor,
		});
	}

	async loadBlob(blob: Blob): Promise<void> {
		const url = URL.createObjectURL(blob);
		await this.loadMediaUrl(url, true);
	}

	async loadUrl(url: string): Promise<void> {
		await this.loadMediaUrl(url, false);
	}

	private async loadMediaUrl(url: string, isObjectUrl: boolean): Promise<void> {
		this.pause();
		this.revokeCurrentUrl();

		this.currentObjectUrl = isObjectUrl ? url : null;
		this.audio.src = url;
		this.loadedMedia = true;
		this.audio.load();

		if (this.wavesurfer) {
			try {
				await this.wavesurfer.load(url);
			} catch {
				// Algunos blobs sintéticos o pruebas sin decodificador Web Audio pueden fallar en peaks,
				// pero el HTMLAudioElement sigue siendo válido para reproducir.
			}
		} else if (this.waveformContainer && this.options.createWaveSurfer !== false) {
			this.attachWaveformContainer(this.waveformContainer);
		}
	}

	clearMedia(): void {
		this.pause();
		this.revokeCurrentUrl();
		this.audio.removeAttribute('src');
		this.loadedMedia = false;
	}

	hasMedia(): boolean {
		return this.loadedMedia;
	}

	async play(): Promise<void> {
		if (!this.loadedMedia) return;
		await this.audio.play();
	}

	pause(): void {
		if (!this.audio.paused) {
			this.audio.pause();
		}
	}

	stop(): void {
		this.pause();
		this.audio.currentTime = 0;
		this.options.onTimeUpdate?.(0);
	}

	seekToSeconds(seconds: number): void {
		const dur = this.getDuration();
		const target = dur > 0 ? Math.max(0, Math.min(seconds, dur)) : Math.max(0, seconds);
		this.audio.currentTime = target;
		this.options.onTimeUpdate?.(target);
	}

	getCurrentTime(): number {
		return this.audio.currentTime || 0;
	}

	getDuration(): number {
		return Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
	}

	isPlaying(): boolean {
		return !this.audio.paused;
	}

	setPlaybackRate(rate: number): void {
		const clamped = Math.max(0.5, Math.min(1.25, rate));
		this.audio.playbackRate = clamped;
	}

	getPlaybackRate(): number {
		return this.audio.playbackRate || 1;
	}

	setVolume(volume: number): void {
		this.audio.volume = Math.max(0, Math.min(1, volume));
	}

	getVolume(): number {
		return this.audio.volume;
	}

	private revokeCurrentUrl(): void {
		if (this.currentObjectUrl) {
			URL.revokeObjectURL(this.currentObjectUrl);
			this.currentObjectUrl = null;
		}
	}

	dispose(): void {
		this.pause();
		this.audio.removeEventListener('play', this.handlePlay);
		this.audio.removeEventListener('pause', this.handlePause);
		this.audio.removeEventListener('ended', this.handleEnded);
		this.audio.removeEventListener('loadedmetadata', this.handleLoadedMetadata);
		this.audio.removeEventListener('timeupdate', this.handleTimeUpdate);
		if (this.wavesurfer) {
			this.wavesurfer.destroy();
			this.wavesurfer = null;
		}
		this.revokeCurrentUrl();
		this.audio.removeAttribute('src');
		this.loadedMedia = false;
	}
}
