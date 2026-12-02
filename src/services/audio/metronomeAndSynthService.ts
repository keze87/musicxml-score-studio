/**
 * Servicio Web Audio API para el metrónomo independiente y la síntesis de batería secundaria.
 * La síntesis de batería queda estrictamente bloqueada cuando el modo activo es 'audio' (grabación real),
 * preservando la posibilidad de ensayar canciones sin audio cargado.
 */
import type { DrumInstrumentCode, PlaybackSourceMode } from '@/types/music';

export interface MetronomeAndSynthOptions {
	disableAudioContext?: boolean;
}

export class MetronomeAndSynthService {
	private ctx: AudioContext | null = null;
	private noiseBuffer: AudioBuffer | null = null;
	private disableAudioContext: boolean;

	constructor(options: MetronomeAndSynthOptions = {}) {
		this.disableAudioContext = Boolean(options.disableAudioContext);
	}

	ensureContext(): AudioContext | null {
		if (this.disableAudioContext) return null;
		if (!this.ctx) {
			const AudioCtx =
				window.AudioContext ||
				(window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
			if (!AudioCtx) return null;
			this.ctx = new AudioCtx();
			this.noiseBuffer = this.createNoiseBuffer(this.ctx);
		}
		if (this.ctx.state === 'suspended') {
			void this.ctx.resume();
		}
		return this.ctx;
	}

	getCurrentAudioTime(): number {
		return this.ctx ? this.ctx.currentTime : 0;
	}

	private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
		const length = Math.floor(ctx.sampleRate * 0.5);
		const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
		const data = buffer.getChannelData(0);
		for (let i = 0; i < length; i++) {
			data[i] = Math.random() * 2 - 1;
		}
		return buffer;
	}

	playKick(time?: number): void {
		const ctx = this.ensureContext();
		if (!ctx) return;
		const t = time ?? ctx.currentTime;
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(145, t);
		osc.frequency.exponentialRampToValueAtTime(44, t + 0.09);
		gain.gain.setValueAtTime(0.85, t);
		gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
		osc.connect(gain).connect(ctx.destination);
		osc.start(t);
		osc.stop(t + 0.25);
	}

	playSnare(time?: number): void {
		const ctx = this.ensureContext();
		if (!ctx || !this.noiseBuffer) return;
		const t = time ?? ctx.currentTime;

		const noise = ctx.createBufferSource();
		noise.buffer = this.noiseBuffer;
		const filter = ctx.createBiquadFilter();
		filter.type = 'highpass';
		filter.frequency.setValueAtTime(1100, t);
		const noiseGain = ctx.createGain();
		noiseGain.gain.setValueAtTime(0.45, t);
		noiseGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
		noise.connect(filter).connect(noiseGain).connect(ctx.destination);
		noise.start(t);
		noise.stop(t + 0.17);

		const osc = ctx.createOscillator();
		const oscGain = ctx.createGain();
		osc.type = 'triangle';
		osc.frequency.setValueAtTime(195, t);
		osc.frequency.exponentialRampToValueAtTime(115, t + 0.07);
		oscGain.gain.setValueAtTime(0.35, t);
		oscGain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
		osc.connect(oscGain).connect(ctx.destination);
		osc.start(t);
		osc.stop(t + 0.11);
	}

	private playFilteredNoiseCymbal(
		cutoffHz: number,
		decaySeconds: number,
		peakGain: number,
		filterType: BiquadFilterType,
		time?: number
	): void {
		const ctx = this.ensureContext();
		if (!ctx || !this.noiseBuffer) return;
		const t = time ?? ctx.currentTime;

		const noise = ctx.createBufferSource();
		noise.buffer = this.noiseBuffer;
		const filter = ctx.createBiquadFilter();
		filter.type = filterType;
		filter.frequency.setValueAtTime(cutoffHz, t);
		const gain = ctx.createGain();
		gain.gain.setValueAtTime(peakGain, t);
		gain.gain.exponentialRampToValueAtTime(0.001, t + decaySeconds);
		noise.connect(filter).connect(gain).connect(ctx.destination);
		noise.start(t);
		noise.stop(t + decaySeconds + 0.01);
	}

	playHiHat(time?: number): void {
		this.playFilteredNoiseCymbal(7200, 0.055, 0.22, 'highpass', time);
	}

	playOpenHiHat(time?: number): void {
		this.playFilteredNoiseCymbal(6200, 0.24, 0.28, 'highpass', time);
	}

	playPedalHiHat(time?: number): void {
		this.playFilteredNoiseCymbal(8400, 0.038, 0.19, 'highpass', time);
	}

	playCrash(time?: number): void {
		this.playFilteredNoiseCymbal(3600, 0.45, 0.36, 'highpass', time);
	}

	playRide(time?: number): void {
		this.playFilteredNoiseCymbal(5000, 0.28, 0.22, 'bandpass', time);
		const ctx = this.ensureContext();
		if (!ctx) return;
		const t = time ?? ctx.currentTime;
		const bell = ctx.createOscillator();
		const bellGain = ctx.createGain();
		bell.type = 'triangle';
		bell.frequency.setValueAtTime(1480, t);
		bellGain.gain.setValueAtTime(0.11, t);
		bellGain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
		bell.connect(bellGain).connect(ctx.destination);
		bell.start(t);
		bell.stop(t + 0.19);
	}

	playTom(pitch: 'hi' | 'mid' | 'lo', time?: number): void {
		const ctx = this.ensureContext();
		if (!ctx) return;
		const t = time ?? ctx.currentTime;
		const freqs: Record<'hi' | 'mid' | 'lo', [number, number]> = {
			hi: [215, 118],
			mid: [158, 86],
			lo: [115, 58],
		};
		const [startFreq, endFreq] = freqs[pitch];
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(startFreq, t);
		osc.frequency.exponentialRampToValueAtTime(endFreq, t + 0.14);
		gain.gain.setValueAtTime(0.55, t);
		gain.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
		osc.connect(gain).connect(ctx.destination);
		osc.start(t);
		osc.stop(t + 0.23);
	}

	playMetronomeClick(time: number | undefined, isDownbeat: boolean): void {
		const ctx = this.ensureContext();
		if (!ctx) return;
		const t = time ?? ctx.currentTime;

		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = 'sine';
		osc.frequency.setValueAtTime(isDownbeat ? 1200 : 880, t);
		gain.gain.setValueAtTime(isDownbeat ? 0.24 : 0.14, t);
		gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
		osc.connect(gain).connect(ctx.destination);
		osc.start(t);
		osc.stop(t + 0.05);
	}

	/**
	 * Dispara metrónomo (si está encendido) y síntesis opcional.
	 * Regla de oro: en modo `'audio'`, la síntesis de batería nunca se dispara.
	 */
	triggerBeatEventsForMode(
		mode: PlaybackSourceMode,
		instruments: DrumInstrumentCode[],
		metronomeEnabled: boolean,
		isDownbeat: boolean,
		scheduledTime?: number,
		isBeatEdge = true
	): void {
		if (metronomeEnabled && isBeatEdge) {
			this.playMetronomeClick(scheduledTime, isDownbeat);
		}

		if (mode === 'audio') {
			return;
		}

		for (const inst of instruments) {
			switch (inst) {
				case 'bd':
					this.playKick(scheduledTime);
					break;
				case 'sn':
					this.playSnare(scheduledTime);
					break;
				case 'hh':
					this.playHiHat(scheduledTime);
					break;
				case 'hh-open':
					this.playOpenHiHat(scheduledTime);
					break;
				case 'hh-pedal':
					this.playPedalHiHat(scheduledTime);
					break;
				case 'crash':
					this.playCrash(scheduledTime);
					break;
				case 'ride':
					this.playRide(scheduledTime);
					break;
				case 'tom-hi':
					this.playTom('hi', scheduledTime);
					break;
				case 'tom-mid':
					this.playTom('mid', scheduledTime);
					break;
				case 'tom-lo':
					this.playTom('lo', scheduledTime);
					break;
			}
		}
	}

	dispose(): void {
		if (this.ctx) {
			void this.ctx.close();
			this.ctx = null;
			this.noiseBuffer = null;
		}
	}
}
