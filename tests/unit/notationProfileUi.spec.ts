/**
 * Pruebas unitarias TDD para la integración en UI de NotationProfile:
 * leyenda dinámica en ContinuousScoreCanvas y deshabilitación accesible de síntesis en TransportToolbar.
 */
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import ContinuousScoreCanvas from '@/components/score/ContinuousScoreCanvas.vue';
import TransportToolbar from '@/components/score/TransportToolbar.vue';
import type { MusicalScoreModel } from '@/types/music';

vi.mock('@/services/notation/osmdRenderer', () => ({
	OsmdScoreRenderer: class MockOsmdScoreRenderer {
		loadXml = vi.fn().mockResolvedValue(undefined);
		setGridLayout = vi.fn();
		setZoom = vi.fn();
		setThemeColors = vi.fn();
		dispose = vi.fn();
	},
}));

function buildBaseScoreModel(overrides: Partial<MusicalScoreModel> = {}): MusicalScoreModel {
	return {
		title: 'Prueba Perfil',
		subtitle: 'Subtítulo',
		artist: 'Carpincho',
		instrument: 'Batería',
		totalMeasures: 1,
		baseBpm: 120,
		timeSignature: { beats: 4, beatType: 4 },
		staffCount: 1,
		isPercussion: true,
		notationProfileId: 'drums-standard',
		sections: [],
		tempoChanges: [],
		measures: [
			{
				number: 1,
				timeSignature: { beats: 4, beatType: 4 },
				bpm: 120,
				isRest: false,
				events: [],
			},
		],
		rendererWarnings: [],
		...overrides,
	};
}

describe('Integración UI de NotationProfile', () => {
	it('renderiza la leyenda completa desde drums-standard incluyendo platillos y toms', () => {
		const wrapper = mount(ContinuousScoreCanvas, {
			props: {
				xmlContent: '<score-partwise/>',
				scoreModel: buildBaseScoreModel({ notationProfileId: 'drums-standard', isPercussion: true }),
				zoom: 1,
				gridLayout: { cols: null, rows: null },
				themeColors: { musicColor: '#111', labelColor: '#111', staffLineColor: '#ccc' },
			},
		});

		const legend = wrapper.get('#score-notation-legend');
		expect(legend.text()).toContain('Bombo');
		expect(legend.text()).toContain('Redoblante');
		expect(legend.text()).toContain('Crash');
		expect(legend.text()).toContain('Ride');
		expect(legend.text()).toContain('Tom de piso');
	});

	it('renderiza la leyenda y atajos del perfil melodic-standard para instrumentos melódicos', () => {
		const wrapper = mount(ContinuousScoreCanvas, {
			props: {
				xmlContent: '<score-partwise/>',
				scoreModel: buildBaseScoreModel({
					instrument: 'Piano',
					staffCount: 2,
					isPercussion: false,
					notationProfileId: 'melodic-standard',
				}),
				zoom: 1,
				gridLayout: { cols: null, rows: null },
				themeColors: { musicColor: '#111', labelColor: '#111', staffLineColor: '#ccc' },
			},
		});

		const legend = wrapper.get('#score-notation-legend');
		expect(legend.text()).toContain('2 pentagrama(s)');
		expect(legend.text()).toContain('Piano');
		expect(wrapper.get('#score-shortcut-hint').text()).toContain('Espacio');
	});

	it('marca Síntesis ensayo con aria-disabled="true" y muestra explicación cuando supportsSynth=false', async () => {
		const wrapperWithAudio = mount(TransportToolbar, {
			props: {
				status: 'stopped',
				playbackMode: 'audio',
				hasRealAudio: true,
				supportsSynth: false,
				synthDisabledReason: 'Solo metrónomo para perfiles melódicos.',
				metronomeEnabled: true,
				autoScrollEnabled: true,
				playbackRate: 1,
				zoom: 1,
				gridCols: null,
				gridRows: null,
				calibrationOpen: false,
				statusAnnouncement: 'Detenido',
			},
		});

		const synthBtn = wrapperWithAudio.findAll('button').find((b) => b.text().includes('Síntesis ensayo'));
		expect(synthBtn).toBeDefined();
		expect(synthBtn!.attributes('aria-disabled')).toBe('true');
		expect(synthBtn!.attributes('disabled')).toBeUndefined();
		expect(synthBtn!.attributes('title')).toContain('Solo metrónomo para perfiles melódicos.');

		await synthBtn!.trigger('click');
		expect(wrapperWithAudio.emitted('modeChange')).toBeUndefined();

		const wrapperNoAudio = mount(TransportToolbar, {
			props: {
				status: 'stopped',
				playbackMode: 'synth',
				hasRealAudio: false,
				supportsSynth: false,
				synthDisabledReason: 'Sin síntesis melódica disponible.',
				metronomeEnabled: true,
				autoScrollEnabled: true,
				playbackRate: 1,
				zoom: 1,
				gridCols: null,
				gridRows: null,
				calibrationOpen: false,
				statusAnnouncement: 'Detenido',
			},
		});

		const notice = wrapperNoAudio.get('#synth-disabled-notice');
		expect(notice.text()).toContain('Sin síntesis melódica disponible.');
	});
});
