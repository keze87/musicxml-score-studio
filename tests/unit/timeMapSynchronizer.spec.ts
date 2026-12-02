/**
 * Pruebas unitarias para el motor de sincronización audio <-> partitura.
 * Cubren tempo coincidente, desplazamiento inicial, tempo de referencia distinto,
 * cambios de tempo internos, compases irregulares, marcadores múltiples y navegación directa.
 */
import { describe, expect, it } from 'vitest';
import {
	audioTimeToMusicalPosition,
	buildMeasureTimeTable,
	musicalPositionToAudioTime,
} from '@/domain/synchronization/timeMapSynchronizer';
import type { MeasureModel, MusicalScoreModel, SyncConfiguration } from '@/types/music';

function createTestScore(overrides: Partial<MusicalScoreModel> = {}): MusicalScoreModel {
	const measures: MeasureModel[] = Array.from({ length: 8 }, (_, idx) => ({
		number: idx + 1,
		timeSignature: { beats: 4, beatType: 4 },
		bpm: 120,
		sectionName: idx < 4 ? 'Parte A' : 'Parte B',
		isRest: false,
		events: [],
	}));

	return {
		title: 'Test Sync',
		subtitle: 'Demo',
		artist: 'Carpincho',
		instrument: 'Batería',
		totalMeasures: measures.length,
		baseBpm: 120,
		timeSignature: { beats: 4, beatType: 4 },
		staffCount: 1,
		isPercussion: true,
		sections: [
			{ name: 'Parte A', startBar: 1, endBar: 4 },
			{ name: 'Parte B', startBar: 5, endBar: 8 },
		],
		tempoChanges: [{ measureNumber: 1, beat: 1, bpm: 120 }],
		measures,
		rendererWarnings: [],
		...overrides,
	};
}

function defaultConfig(overrides: Partial<SyncConfiguration> = {}): SyncConfiguration {
	return {
		initialOffsetSeconds: 0,
		referenceBpm: 120,
		playbackRate: 1,
		anchors: [],
		...overrides,
	};
}

describe('Motor de sincronización audio-partitura', () => {
	it('calcula posiciones exactas cuando audio y partitura coinciden en tempo', () => {
		// A 120 BPM en 4/4, cada negra dura 0.5s y cada compás dura exactamente 2.0s
		const score = createTestScore();
		const config = defaultConfig();

		const posStart = audioTimeToMusicalPosition(0, score, config);
		expect(posStart.measureNumber).toBe(1);
		expect(posStart.beat).toBe(1);
		expect(posStart.isPreRoll).toBe(false);

		const posMidBar2 = audioTimeToMusicalPosition(3.0, score, config);
		expect(posMidBar2.measureNumber).toBe(2);
		expect(posMidBar2.beat).toBe(3);
		expect(posMidBar2.fractionInMeasure).toBeCloseTo(0.5, 4);
		expect(posMidBar2.sectionName).toBe('Parte A');

		// Navegación inversa exacta al compás 5 (tiempo = 8.0s)
		expect(musicalPositionToAudioTime(5, 0, score, config)).toBeCloseTo(8.0, 4);
	});

	it('respeta el desplazamiento inicial (pre-roll) antes del compás 1', () => {
		const score = createTestScore();
		const config = defaultConfig({ initialOffsetSeconds: 2.5 });

		const preRoll = audioTimeToMusicalPosition(1.2, score, config);
		expect(preRoll.isPreRoll).toBe(true);
		expect(preRoll.measureNumber).toBe(1);
		expect(preRoll.fractionInMeasure).toBe(0);

		const bar2 = audioTimeToMusicalPosition(4.5, score, config);
		expect(bar2.isPreRoll).toBe(false);
		expect(bar2.measureNumber).toBe(2);
		expect(bar2.fractionInMeasure).toBeCloseTo(0, 4);

		expect(musicalPositionToAudioTime(1, 0, score, config)).toBeCloseTo(2.5, 4);
		expect(musicalPositionToAudioTime(3, 0, score, config)).toBeCloseTo(6.5, 4);
	});

	it('escala proporcionalmente cuando la grabación real tiene un BPM distinto al escrito', () => {
		// Partitura escrita a 120 BPM, pero la grabación está a 60 BPM (el doble de lenta -> 4s por compás)
		const score = createTestScore();
		const config = defaultConfig({ referenceBpm: 60 });

		const pos = audioTimeToMusicalPosition(4.0, score, config);
		expect(pos.measureNumber).toBe(2);
		expect(pos.beat).toBe(1);
		expect(pos.effectiveBpm).toBe(60);

		// Con playbackRate 1.25 sobre 60 BPM -> BPM efectivo percibido = 75
		const fastPos = audioTimeToMusicalPosition(4.0, score, { ...config, playbackRate: 1.25 });
		expect(fastPos.effectiveBpm).toBe(75);
		// La posición en el archivo de audio no cambia al variar playbackRate del HTMLAudioElement
		expect(fastPos.measureNumber).toBe(2);
	});

	it('maneja cambios de tempo internos y compases con distinta cantidad de pulsos', () => {
		const score = createTestScore();
		// Compás 1: 4/4 a 120 BPM (2.0s)
		// Compás 2: 3/4 a 120 BPM (1.5s -> termina en 3.5s)
		// Compás 3: 4/4 a 60 BPM (4.0s -> termina en 7.5s)
		score.measures[1]!.timeSignature = { beats: 3, beatType: 4 };
		score.measures[2]!.bpm = 60;
		const config = defaultConfig({ referenceBpm: 120 });

		const table = buildMeasureTimeTable(score, config);
		expect(table[0]!.durationSeconds).toBeCloseTo(2.0, 4);
		expect(table[1]!.durationSeconds).toBeCloseTo(1.5, 4);
		expect(table[2]!.durationSeconds).toBeCloseTo(4.0, 4);

		const posInBar3 = audioTimeToMusicalPosition(5.5, score, config);
		expect(posInBar3.measureNumber).toBe(3);
		expect(posInBar3.beat).toBe(3);
		expect(posInBar3.fractionInMeasure).toBeCloseTo(0.5, 4);
	});

	it('interpola correctamente entre múltiples marcadores manuales para corregir derivas de grabación', () => {
		const score = createTestScore();
		// La canción escrita dura 2s por compás, pero en la grabación real:
		// - Compás 1 arranca en 1.0s
		// - Compás 5 arranca en 11.0s (es decir 2.5s por compás entre 1 y 5 por tempo más lento en vivo)
		// - Compás 8 arranca en 15.5s (1.5s por compás entre 5 y 8 por aceleración)
		const config = defaultConfig({
			initialOffsetSeconds: 1.0,
			anchors: [
				{ id: 'a1', measureNumber: 1, beat: 1, audioTimeSeconds: 1.0, label: 'Inicio' },
				{ id: 'a2', measureNumber: 5, beat: 1, audioTimeSeconds: 11.0, label: 'Parte B' },
				{ id: 'a3', measureNumber: 8, beat: 1, audioTimeSeconds: 15.5, label: 'Final' },
			],
		});

		// Entre compás 1 y 5 hay 4 compases iguales -> compás 3 está exactamente en 6.0s
		const bar3Time = musicalPositionToAudioTime(3, 0, score, config);
		expect(bar3Time).toBeCloseTo(6.0, 4);

		const posAt6s = audioTimeToMusicalPosition(6.0, score, config);
		expect(posAt6s.measureNumber).toBe(3);
		expect(posAt6s.confidence).toBe('anchored');

		// Entre compás 5 (11.0s) y 8 (15.5s) hay 3 compases -> 1.5s por compás -> compás 6 en 12.5s
		expect(musicalPositionToAudioTime(6, 0, score, config)).toBeCloseTo(12.5, 4);
		expect(audioTimeToMusicalPosition(12.5, score, config).measureNumber).toBe(6);

		// Saltar, pausar y reanudar en cualquier instante debe ser idempotente sin acumulación de error
		const t = musicalPositionToAudioTime(7, 0.25, score, config);
		const back = audioTimeToMusicalPosition(t, score, config);
		expect(back.measureNumber).toBe(7);
		expect(back.fractionInMeasure).toBeCloseTo(0.25, 4);
	});

	it('consume playbackOrder en el mapa temporal, devuelve currentPass/totalPasses y duración real ejecutada', () => {
		const score = createTestScore({
			measures: [1, 2, 3].map((num) => ({
				number: num,
				timeSignature: { beats: 4, beatType: 4 },
				bpm: 120,
				sectionName: 'Sección',
				isRest: false,
				events: [],
			})),
			totalMeasures: 3,
			playbackOrder: [1, 2, 1, 3],
		});
		const config = defaultConfig();

		// 4 compases ejecutados a 120 BPM en 4/4 (2.0s c/u) => 8.0s totales
		expect(musicalPositionToAudioTime(3, 1, score, config)).toBeCloseTo(8.0, 4);
		// Compás 1 apunta a su primera aparición (Opción 2)
		expect(musicalPositionToAudioTime(1, 0, score, config)).toBeCloseTo(0.0, 4);

		const pass1Bar1 = audioTimeToMusicalPosition(1.0, score, config);
		expect(pass1Bar1.measureNumber).toBe(1);
		expect(pass1Bar1.currentPass).toBe(1);
		expect(pass1Bar1.totalPasses).toBe(2);

		const pass1Bar2 = audioTimeToMusicalPosition(3.0, score, config);
		expect(pass1Bar2.measureNumber).toBe(2);
		expect(pass1Bar2.currentPass).toBe(1);
		expect(pass1Bar2.totalPasses).toBe(1);

		const pass2Bar1 = audioTimeToMusicalPosition(5.0, score, config);
		expect(pass2Bar1.measureNumber).toBe(1);
		expect(pass2Bar1.currentPass).toBe(2);
		expect(pass2Bar1.totalPasses).toBe(2);

		const pass1Bar3 = audioTimeToMusicalPosition(7.0, score, config);
		expect(pass1Bar3.measureNumber).toBe(3);
		expect(pass1Bar3.currentPass).toBe(1);
		expect(pass1Bar3.totalPasses).toBe(1);
	});
});
