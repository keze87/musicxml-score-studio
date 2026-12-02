/**
 * Pruebas unitarias del reproductor de audio real, el metrónomo independiente y
 * la prevención de activación automática de síntesis sobre grabaciones reales.
 */
import { describe, expect, it, vi } from 'vitest';
import { MetronomeAndSynthService } from '@/services/audio/metronomeAndSynthService';
import { RealAudioPlayer } from '@/services/audio/realAudioPlayer';

function createMockAudioElement(): HTMLAudioElement {
	let currentTime = 0;
	let paused = true;
	let playbackRate = 1;
	let volume = 1;
	const listeners = new Map<string, Set<() => void>>();

	const mock = {
		get currentTime() {
			return currentTime;
		},
		set currentTime(val: number) {
			currentTime = val;
		},
		get paused() {
			return paused;
		},
		get playbackRate() {
			return playbackRate;
		},
		set playbackRate(val: number) {
			playbackRate = val;
		},
		get volume() {
			return volume;
		},
		set volume(val: number) {
			volume = val;
		},
		duration: 180,
		src: '',
		load: vi.fn(),
		play: vi.fn(async () => {
			paused = false;
		}),
		pause: vi.fn(() => {
			paused = true;
		}),
		addEventListener: vi.fn((event: string, cb: () => void) => {
			if (!listeners.has(event)) listeners.set(event, new Set());
			listeners.get(event)!.add(cb);
		}),
		removeEventListener: vi.fn((event: string, cb: () => void) => {
			listeners.get(event)?.delete(cb);
		}),
		removeAttribute: vi.fn((attr: string) => {
			if (attr === 'src') mock.src = '';
		}),
	};

	return mock as unknown as HTMLAudioElement;
}

describe('Reproductor de audio real y metrónomo independiente', () => {
	it('gestiona reproducción, pausa, detención, velocidad, volumen y limpieza de ObjectURL', async () => {
		const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
		const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-audio-1');

		const mockEl = createMockAudioElement();
		const player = new RealAudioPlayer({
			audioElementFactory: () => mockEl,
			createWaveSurfer: false,
		});

		const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/wav' });
		await player.loadBlob(blob);

		expect(createUrlSpy).toHaveBeenCalledTimes(1);
		expect(player.hasMedia()).toBe(true);

		await player.play();
		expect(mockEl.play).toHaveBeenCalledTimes(1);

		player.setPlaybackRate(0.85);
		expect(player.getPlaybackRate()).toBe(0.85);
		expect(mockEl.playbackRate).toBe(0.85);

		player.setVolume(0.6);
		expect(player.getVolume()).toBe(0.6);
		expect(mockEl.volume).toBe(0.6);

		player.seekToSeconds(42.5);
		expect(player.getCurrentTime()).toBeCloseTo(42.5, 4);

		player.pause();
		expect(mockEl.pause).toHaveBeenCalled();

		player.stop();
		expect(player.getCurrentTime()).toBe(0);

		player.dispose();
		expect(revokeSpy).toHaveBeenCalledWith('blob:mock-audio-1');

		revokeSpy.mockRestore();
		createUrlSpy.mockRestore();
	});

	it('impide que la síntesis de batería se dispare cuando el modo audio real está activo', () => {
		const synthService = new MetronomeAndSynthService({ disableAudioContext: true });
		const kickSpy = vi.spyOn(synthService, 'playKick');
		const snareSpy = vi.spyOn(synthService, 'playSnare');
		const hiHatSpy = vi.spyOn(synthService, 'playHiHat');
		const metroSpy = vi.spyOn(synthService, 'playMetronomeClick');

		// En modo 'audio', aunque lleguen eventos rítmicos, jamás se sintetiza batería
		synthService.triggerBeatEventsForMode('audio', ['hh', 'sn', 'bd'], true, true, 1.0);
		expect(kickSpy).not.toHaveBeenCalled();
		expect(snareSpy).not.toHaveBeenCalled();
		expect(hiHatSpy).not.toHaveBeenCalled();
		// El metrónomo sí funciona de forma independiente cuando metronomeEnabled=true
		expect(metroSpy).toHaveBeenCalledWith(1.0, true);

		// En modo secundario 'synth', sí sintetiza los cuerpos cuando el usuario lo eligió explícitamente
		synthService.triggerBeatEventsForMode('synth', ['hh', 'bd'], false, false, 1.5);
		expect(hiHatSpy).toHaveBeenCalledTimes(1);
		expect(kickSpy).toHaveBeenCalledTimes(1);
		expect(snareSpy).not.toHaveBeenCalled();
	});

	it('sintetiza timbres distintos para ride, crash, toms y hi-hat abierto/pedal', () => {
		const synthService = new MetronomeAndSynthService({ disableAudioContext: true });
		const rideSpy = vi.spyOn(synthService, 'playRide');
		const crashSpy = vi.spyOn(synthService, 'playCrash');
		const tomSpy = vi.spyOn(synthService, 'playTom');
		const openHhSpy = vi.spyOn(synthService, 'playOpenHiHat');
		const pedalHhSpy = vi.spyOn(synthService, 'playPedalHiHat');

		synthService.triggerBeatEventsForMode(
			'synth',
			['ride', 'crash', 'tom-hi', 'tom-mid', 'tom-lo', 'hh-open', 'hh-pedal'],
			false,
			false,
			2.0
		);

		expect(rideSpy).toHaveBeenCalledWith(2.0);
		expect(crashSpy).toHaveBeenCalledWith(2.0);
		expect(tomSpy).toHaveBeenCalledWith('hi', 2.0);
		expect(tomSpy).toHaveBeenCalledWith('mid', 2.0);
		expect(tomSpy).toHaveBeenCalledWith('lo', 2.0);
		expect(openHhSpy).toHaveBeenCalledWith(2.0);
		expect(pedalHhSpy).toHaveBeenCalledWith(2.0);
	});
});
