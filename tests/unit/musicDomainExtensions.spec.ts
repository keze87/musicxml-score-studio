/**
 * Pruebas unitarias para extensiones del dominio musical (Fase 5):
 * anacrusa (implicit="yes"), repeticiones y casillas (<repeat>/<ending>),
 * compases compuestos/irregulares (6/8, 5/4) y registro de NotationProfile.
 */
import { describe, expect, it, vi } from 'vitest';
import {
	DEFAULT_PERCUSSION_RULES,
	mapUnpitchedDrumFromTable,
	registerNotationProfile,
	resolveNotationProfile,
} from '@/domain/notation/notationProfiles';
import { audioTimeToMusicalPosition, musicalPositionToAudioTime } from '@/domain/synchronization/timeMapSynchronizer';
import { importScoreFromXmlString } from '@/services/import/musicXmlImporter';
import { OsmdScoreRenderer } from '@/services/notation/osmdRenderer';
import { TICKS_PER_QUARTER, type SyncConfiguration } from '@/types/music';

const BASE_SYNC: SyncConfiguration = {
	initialOffsetSeconds: 0,
	referenceBpm: 60,
	playbackRate: 1,
	anchors: [],
};

describe('Dominio musical extensible (anacrusa, repeticiones, 6/8 y perfiles)', () => {
	it('detecta compás anacrusa (implicit="yes") y ajusta su duración real en el time-map', async () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Anacrusa Test</work-title></work>
  <part-list><score-part id="P1"><part-name>Melodía</part-name></score-part></part-list>
  <part id="P1">
    <measure number="0" implicit="yes">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><sound tempo="60"/></direction>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><voice>1</voice><type>quarter</type></note>
    </measure>
    <measure number="1">
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>16</duration><voice>1</voice><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

		const imported = await importScoreFromXmlString(xml, 'anacrusa.musicxml', 'musicxml');
		const firstMeasure = imported.scoreModel.measures[0]!;
		expect(firstMeasure.isPickup).toBe(true);
		expect(firstMeasure.durationQuarters).toBeCloseTo(1, 3);

		// A 60 BPM, 1 negra de anacrusa dura 1.0s; por lo tanto el compás 2 arranca exactamente a 1.0s
		const bar2Start = musicalPositionToAudioTime(2, 0, imported.scoreModel, BASE_SYNC);
		expect(bar2Start).toBeCloseTo(1.0, 2);

		const posAt15 = audioTimeToMusicalPosition(1.5, imported.scoreModel, BASE_SYNC);
		expect(posAt15.measureNumber).toBe(2);
	});

	it('expande playbackOrder con <repeat> y casillas <ending> 1 y 2', async () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Repetición con Casillas</work-title></work>
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <barline location="left"><repeat direction="forward"/></barline>
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <barline location="left"><ending number="1" type="start"/></barline>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
      <barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>
    </measure>
    <measure number="3">
      <barline location="left"><ending number="2" type="start"/></barline>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
      <barline location="right"><ending number="2" type="stop"/></barline>
    </measure>
  </part>
</score-partwise>`;

		const imported = await importScoreFromXmlString(xml, 'repeat.musicxml', 'musicxml');
		expect(imported.scoreModel.playbackOrder).toEqual([1, 2, 1, 3]);
	});

	it('calcula duraciones exactas en compases compuestos (6/8) e irregulares (5/4)', async () => {
		const xml68 = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>Zamba 6/8</work-title></work>
  <part-list><score-part id="P1"><part-name>Guitarra</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>2</divisions><time><beats>6</beats><beat-type>8</beat-type></time></attributes>
      <direction><sound tempo="120"/></direction>
      <note><rest measure="yes"/><duration>6</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <attributes><time><beats>5</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>10</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

		const imported = await importScoreFromXmlString(xml68, 'compuesto.musicxml', 'musicxml');
		const sync120: SyncConfiguration = { ...BASE_SYNC, referenceBpm: 120 };
		// En 6/8 a 120 BPM (negra=0.5s, corchea=0.25s), 6 corcheas = 1.5s
		const bar2Start = musicalPositionToAudioTime(2, 0, imported.scoreModel, sync120);
		expect(bar2Start).toBeCloseTo(1.5, 2);

		// Compás 2 en 5/4 a 120 BPM = 5 * 0.5s = 2.5s adicionales -> total 4.0s
		const endPos = musicalPositionToAudioTime(2, 1, imported.scoreModel, sync120);
		expect(endPos).toBeCloseTo(4.0, 2);
	});

	it('resuelve perfiles de notación extensibles por instrumento y permite registrar nuevos', () => {
		expect(resolveNotationProfile({ instrument: 'Batería', isPercussion: true }).id).toBe('drums-standard');
		expect(resolveNotationProfile({ instrument: 'Piano', isPercussion: false }).id).toBe('melodic-standard');

		registerNotationProfile({
			id: 'bandoneon-tango',
			label: 'Bandoneón',
			defaultSubdivisionsPerBeat: 4,
			matchInstrument: (ctx) => ctx.instrument.toLowerCase().includes('bandoneón'),
		});

		const resolved = resolveNotationProfile({ instrument: 'Bandoneón solista', isPercussion: false });
		expect(resolved.id).toBe('bandoneon-tango');
	});

	it('expande casillas (<ending>) de varios compases y repeticiones con times="3"', async () => {
		const multiMeasureVoltaXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <barline location="left"><repeat direction="forward"/></barline>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="3">
      <barline location="left"><ending number="1" type="start"/></barline>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="4">
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
      <barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>
    </measure>
    <measure number="5">
      <barline location="left"><ending number="2" type="start"/></barline>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
      <barline location="right"><ending number="2" type="stop"/></barline>
    </measure>
    <measure number="6">
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

		const importedVolta = await importScoreFromXmlString(multiMeasureVoltaXml, 'volta-multi.musicxml', 'musicxml');
		expect(importedVolta.scoreModel.playbackOrder).toEqual([1, 2, 3, 4, 2, 5, 6]);

		const tripleRepeatXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <barline location="left"><repeat direction="forward"/></barline>
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
      <barline location="right"><repeat direction="backward" times="3"/></barline>
    </measure>
  </part>
</score-partwise>`;

		const importedTriple = await importScoreFromXmlString(tripleRepeatXml, 'triple.musicxml', 'musicxml');
		expect(importedTriple.scoreModel.playbackOrder).toEqual([1, 2, 1, 2, 1, 2]);
	});

	it('soporta saltos D.C. al Fine y D.S. al Coda en playbackOrder', async () => {
		const dcAlFineXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <direction><direction-type><words>Fine</words></direction-type><sound fine="yes"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="3">
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="4">
      <direction><direction-type><words>D.C. al Fine</words></direction-type><sound dacapo="yes"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

		const importedDc = await importScoreFromXmlString(dcAlFineXml, 'dc-fine.musicxml', 'musicxml');
		expect(importedDc.scoreModel.playbackOrder).toEqual([1, 2, 3, 4, 1, 2]);

		const dsAlCodaXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="2">
      <direction><direction-type><segno/></direction-type><sound segno="segno"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="3">
      <direction><direction-type><words>To Coda</words></direction-type><sound tocoda="coda"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="4">
      <direction><direction-type><words>D.S. al Coda</words></direction-type><sound dalsegno="segno"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
    <measure number="5">
      <direction><direction-type><coda/></direction-type><sound coda="coda"/></direction>
      <note><rest measure="yes"/><duration>16</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>`;

		const importedDs = await importScoreFromXmlString(dsAlCodaXml, 'ds-coda.musicxml', 'musicxml');
		expect(importedDs.scoreModel.playbackOrder).toEqual([1, 2, 3, 4, 2, 3, 5]);
	});

	it('mapea batería completa (toms, crash, ride, hh-open, hh-pedal) por MIDI/ID/pentagrama y advierte notas desconocidas', async () => {
		const drumXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list>
    <score-part id="P1">
      <part-name>Drumset</part-name>
      <score-instrument id="P1-I45"><instrument-name>Low Tom</instrument-name></score-instrument>
      <score-instrument id="I49"><instrument-name>Crash Cymbal 1</instrument-name></score-instrument>
      <score-instrument id="P1-I51"><instrument-name>Ride Cymbal 1</instrument-name></score-instrument>
      <score-instrument id="P1-I46"><instrument-name>Open Hi-Hat</instrument-name></score-instrument>
      <score-instrument id="P1-I44"><instrument-name>Pedal Hi-Hat</instrument-name></score-instrument>
      <score-instrument id="P1-I48"><instrument-name>Hi-Mid Tom</instrument-name></score-instrument>
      <score-instrument id="P1-I41"><instrument-name>Low Floor Tom</instrument-name></score-instrument>
      <midi-instrument id="P1-I45"><midi-channel>10</midi-channel><midi-unpitched>45</midi-unpitched></midi-instrument>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>percussion</sign></clef>
      </attributes>
      <note>
        <unpitched><display-step>A</display-step><display-octave>4</display-octave></unpitched>
        <duration>2</duration><instrument id="P1-I45"/><voice>1</voice><type>eighth</type>
      </note>
      <note>
        <unpitched><display-step>A</display-step><display-octave>5</display-octave></unpitched>
        <duration>2</duration><instrument id="I49"/><voice>1</voice><type>eighth</type><notehead>x</notehead>
      </note>
      <note>
        <unpitched><display-step>F</display-step><display-octave>5</display-octave></unpitched>
        <duration>2</duration><instrument id="P1-I51"/><voice>1</voice><type>eighth</type><notehead>x</notehead>
      </note>
      <note>
        <unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched>
        <duration>2</duration><instrument id="P1-I46"/><voice>1</voice><type>eighth</type><notehead>circle-x</notehead>
      </note>
      <note>
        <unpitched><display-step>D</display-step><display-octave>4</display-octave></unpitched>
        <duration>2</duration><instrument id="P1-I44"/><voice>1</voice><type>eighth</type><notehead>x</notehead>
      </note>
      <note>
        <unpitched><display-step>E</display-step><display-octave>5</display-octave></unpitched>
        <duration>2</duration><instrument id="P1-I48"/><voice>1</voice><type>eighth</type>
      </note>
      <note>
        <unpitched><display-step>G</display-step><display-octave>4</display-octave></unpitched>
        <duration>2</duration><instrument id="P1-I41"/><voice>1</voice><type>eighth</type>
      </note>
      <note>
        <unpitched><display-step>B</display-step><display-octave>2</display-octave></unpitched>
        <duration>2</duration><voice>1</voice><type>eighth</type>
      </note>
    </measure>
  </part>
</score-partwise>`;

		const imported = await importScoreFromXmlString(drumXml, 'full-drums.musicxml', 'musicxml');
		const events = imported.scoreModel.measures[0]!.events;
		expect(events.find((e) => e.hands.includes('tom-mid'))).toBeDefined();
		expect(events.find((e) => e.hands.includes('crash'))).toBeDefined();
		expect(events.find((e) => e.hands.includes('ride'))).toBeDefined();
		expect(events.find((e) => e.hands.includes('hh-open'))).toBeDefined();
		expect(events.find((e) => e.feet.includes('hh-pedal'))).toBeDefined();
		expect(events.find((e) => e.hands.includes('tom-hi'))).toBeDefined();
		expect(events.find((e) => e.hands.includes('tom-lo'))).toBeDefined();

		expect(mapUnpitchedDrumFromTable('B', '2', 'unknown')).toBeNull();
		expect(mapUnpitchedDrumFromTable('G', '5', 'Custom 1', { midiUnpitched: 45 })).toBe('tom-mid');
		expect(
			imported.scoreModel.rendererWarnings.some((w) => w.includes('1 notas de percusión no reconocidas'))
		).toBe(true);
	});

	it('expone leyenda dinámica, soporte de síntesis y atajos desde NotationProfile', () => {
		const drumsProfile = resolveNotationProfile({ instrument: 'Batería', isPercussion: true });
		expect(drumsProfile.supportsSynth).toBe(true);
		const drumLegend =
			drumsProfile.getLegendItems?.({ instrument: 'Batería', staffCount: 1, isPercussion: true }) ?? [];
		expect(drumLegend.length).toBeGreaterThanOrEqual(DEFAULT_PERCUSSION_RULES.length);
		expect(drumLegend.some((item) => /crash/i.test(item.label))).toBe(true);
		expect(drumLegend.some((item) => /bombo/i.test(item.label))).toBe(true);

		const melodicProfile = resolveNotationProfile({ instrument: 'Piano', isPercussion: false });
		expect(melodicProfile.supportsSynth).toBe(false);
		expect(melodicProfile.synthDisabledReason).toBeTruthy();
		const melodicLegend =
			melodicProfile.getLegendItems?.({ instrument: 'Piano', staffCount: 2, isPercussion: false }) ?? [];
		expect(melodicLegend).toHaveLength(1);
		expect(melodicLegend[0]?.symbol).toContain('2 pentagrama');
		expect(melodicLegend[0]?.label).toContain('Piano');
	});

	it('conserva precisión exacta en tresillos con TICKS_PER_QUARTER y advierte cuando falta tempo', async () => {
		const tupletNoTempoXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Drums</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>24</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>percussion</sign></clef>
      </attributes>
      <note>
        <unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>
        <duration>8</duration><voice>1</voice><type>eighth</type>
        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>
      </note>
      <note>
        <unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>
        <duration>8</duration><voice>1</voice><type>eighth</type>
        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>
      </note>
      <note>
        <unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched>
        <duration>8</duration><voice>1</voice><type>eighth</type>
        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>
      </note>
    </measure>
  </part>
</score-partwise>`;

		const imported = await importScoreFromXmlString(tupletNoTempoXml, 'tresillo-sin-tempo.musicxml', 'musicxml');
		expect(TICKS_PER_QUARTER).toBe(240);
		expect(imported.scoreModel.ticksPerQuarter).toBe(240);
		expect(imported.scoreModel.measures[0]!.events.map((e) => e.tick)).toEqual([0, 80, 160]);
		expect(imported.scoreModel.hasExplicitTempo).toBe(false);
		expect(imported.scoreModel.rendererWarnings.some((w) => /tempo no indicado/i.test(w))).toBe(true);
	});

	it('conserva anacrusa (number="0") y numeración desplazada en OsmdScoreRenderer sin desfasar índices', async () => {
		const pickupXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Flauta</part-name></score-part></part-list>
  <part id="P1">
    <measure number="0" implicit="yes">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>quarter</type></note>
    </measure>
    <measure number="1">
      <note><pitch><step>D</step><octave>5</octave></pitch><duration>16</duration><type>whole</type></note>
    </measure>
    <measure number="2">
      <note><pitch><step>E</step><octave>5</octave></pitch><duration>16</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

		const shiftedXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="72">
      <attributes>
        <divisions>4</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>16</duration><type>whole</type></note>
    </measure>
    <measure number="73">
      <note><pitch><step>D</step><octave>5</octave></pitch><duration>16</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;

		const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => {
			const base: Record<string, unknown> = {
				font: '12px sans-serif',
				measureText: (text: string) => ({ width: Math.max(8, text.length * 7) }),
				getImageData: (_x: number, _y: number, w: number, h: number) => ({
					data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4),
				}),
				createImageData: (w: number, h: number) => ({
					data: new Uint8ClampedArray(Math.max(1, w) * Math.max(1, h) * 4),
				}),
			};
			return new Proxy(base, {
				get(target, prop) {
					if (prop in target) return target[prop as string];
					return () => undefined;
				},
			}) as unknown as CanvasRenderingContext2D;
		});

		const host = document.createElement('div');
		Object.defineProperty(host, 'clientWidth', { value: 1000, configurable: true });
		document.body.appendChild(host);

		const renderer = new OsmdScoreRenderer(host);
		try {
			await renderer.loadXml(pickupXml);
			expect(renderer.getRenderedMeasureCount()).toBe(3);
			expect(renderer.getMeasureNumberMap()).toEqual([
				{ measureNumber: 1, xmlMeasureNumber: 0, osmdMeasureNumber: 0 },
				{ measureNumber: 2, xmlMeasureNumber: 1, osmdMeasureNumber: 1 },
				{ measureNumber: 3, xmlMeasureNumber: 2, osmdMeasureNumber: 2 },
			]);
			const firstHit = host.querySelector('.carpincho-measure-hit[data-measure-number="1"]');
			expect(firstHit?.getAttribute('data-xml-measure-number')).toBe('0');

			await renderer.loadXml(shiftedXml);
			expect(renderer.getRenderedMeasureCount()).toBe(2);
			expect(renderer.getMeasureNumberMap()).toEqual([
				{ measureNumber: 1, xmlMeasureNumber: 72, osmdMeasureNumber: 1 },
				{ measureNumber: 2, xmlMeasureNumber: 73, osmdMeasureNumber: 2 },
			]);
			const shiftedHit = host.querySelector('.carpincho-measure-hit[data-measure-number="1"]');
			expect(shiftedHit?.getAttribute('data-xml-measure-number')).toBe('72');
		} finally {
			renderer.dispose();
			host.remove();
			getContextSpy.mockRestore();
		}
	});
});
