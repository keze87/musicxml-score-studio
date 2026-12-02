/**
 * Pruebas integrales sobre fixtures reales almacenados en `tests/fixtures/`
 * cubriendo anacrusa, casillas multicompás, D.S. al Coda, 6/8, piano a dos pentagramas,
 * kit completo de batería, LilyPond, Terr, .mxl con múltiples rootfile y UTF-16LE.
 */
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import {
	audioTimeToMusicalPosition,
	buildNominalCumulativeSeconds,
	musicalPositionToAudioTime,
} from '@/domain/synchronization/timeMapSynchronizer';
import { importScoreFile } from '@/services/import/musicXmlImporter';
import type { SyncConfiguration } from '@/types/music';

const FIXTURES_DIR = path.resolve(process.cwd(), 'tests/fixtures');

function loadFixtureFile(fileName: string, mimeType = 'application/xml'): File {
	const buffer = fs.readFileSync(path.join(FIXTURES_DIR, fileName));
	return new File([buffer], fileName, { type: mimeType });
}

function makeSync(referenceBpm: number): SyncConfiguration {
	return {
		initialOffsetSeconds: 0,
		referenceBpm,
		playbackRate: 1,
		anchors: [],
	};
}

describe('Suite de fixtures reales en tests/fixtures/', () => {
	it('importa anacrusis.musicxml y sincroniza la duración parcial del compás 0', async () => {
		const imported = await importScoreFile(loadFixtureFile('anacrusis.musicxml'));
		expect(imported.scoreModel.totalMeasures).toBe(3);
		expect(imported.scoreModel.measures[0]?.isPickup).toBe(true);
		expect(imported.scoreModel.measures[0]?.xmlMeasureNumber).toBe('0');
		expect(imported.scoreModel.measures[0]?.durationQuarters).toBeCloseTo(1, 3);

		const sync = makeSync(60);
		const cumulative = buildNominalCumulativeSeconds(imported.scoreModel, sync);
		expect(cumulative[1]).toBeCloseTo(1.0, 2);
		expect(musicalPositionToAudioTime(2, 0, imported.scoreModel, sync)).toBeCloseTo(1.0, 2);
		expect(audioTimeToMusicalPosition(1.5, imported.scoreModel, sync).measureNumber).toBe(2);
	});

	it('expande multi-bar-volta.musicxml en [1,2,3,4,2,5,6] y respeta su duración en time-map', async () => {
		const imported = await importScoreFile(loadFixtureFile('multi-bar-volta.musicxml'));
		expect(imported.scoreModel.playbackOrder).toEqual([1, 2, 3, 4, 2, 5, 6]);

		// A 120 BPM en 4/4, cada compás dura 2.0s y se ejecutan 7 pasos = 14.0s
		const sync = makeSync(120);
		const cumulative = buildNominalCumulativeSeconds(imported.scoreModel, sync);
		expect(cumulative[cumulative.length - 1]).toBeCloseTo(14.0, 2);
		// Al segundo 8.5 estamos en la 2ª pasada (índice 4 del playbackOrder = compás visual 2)
		const posSecondPass = audioTimeToMusicalPosition(8.5, imported.scoreModel, sync);
		expect(posSecondPass.measureNumber).toBe(2);
		expect(posSecondPass.currentPass).toBe(2);
		expect(posSecondPass.totalPasses).toBe(2);
	});

	it('expande ds-al-coda.musicxml en [1,2,3,4,2,3,5] y mapea correctamente D.S. al Coda', async () => {
		const imported = await importScoreFile(loadFixtureFile('ds-al-coda.musicxml'));
		expect(imported.scoreModel.playbackOrder).toEqual([1, 2, 3, 4, 2, 3, 5]);

		const sync = makeSync(120);
		// Paso 4 (c.2 en la segunda vuelta) inicia a 8.0s; paso 6 (Coda c.5) inicia a 12.0s
		const posSegnoReturn = audioTimeToMusicalPosition(8.5, imported.scoreModel, sync);
		expect(posSegnoReturn.measureNumber).toBe(2);
		const posCoda = audioTimeToMusicalPosition(12.5, imported.scoreModel, sync);
		expect(posCoda.measureNumber).toBe(5);
	});

	it('importa compound-6-8.musicxml con duración exacta de 3 negras por compás', async () => {
		const imported = await importScoreFile(loadFixtureFile('compound-6-8.musicxml'));
		expect(imported.scoreModel.timeSignature).toEqual({ beats: 6, beatType: 8 });

		// Con tempo base 90 (1 negra = 2/3 s), cada compás de 6/8 (3 negras) dura exactamente 2.0s
		const sync = makeSync(90);
		const cumulative = buildNominalCumulativeSeconds(imported.scoreModel, sync);
		expect(cumulative[1]).toBeCloseTo(2.0, 2);
		expect(cumulative[2]).toBeCloseTo(4.0, 2);
		expect(musicalPositionToAudioTime(2, 0, imported.scoreModel, sync)).toBeCloseTo(2.0, 2);
	});

	it('importa piano-two-staves.musicxml detectando staffCount = 2 y perfil melódico', async () => {
		const imported = await importScoreFile(loadFixtureFile('piano-two-staves.musicxml'));
		expect(imported.scoreModel.staffCount).toBe(2);
		expect(imported.scoreModel.isPercussion).toBe(false);
		expect(imported.scoreModel.notationProfileId).toBe('melodic-standard');
		expect(imported.scoreModel.totalMeasures).toBe(2);
	});

	it('importa drums-full-kit.musicxml reconociendo las 10 piezas GM sin advertencias', async () => {
		const imported = await importScoreFile(loadFixtureFile('drums-full-kit.musicxml'));
		expect(imported.scoreModel.isPercussion).toBe(true);
		expect(imported.scoreModel.rendererWarnings).toEqual([]);

		const events = imported.scoreModel.measures[0]?.events ?? [];
		const allCodes = new Set(events.flatMap((ev) => [...ev.hands, ...ev.feet]));
		for (const expected of [
			'bd',
			'sn',
			'hh',
			'hh-open',
			'hh-pedal',
			'tom-hi',
			'tom-mid',
			'tom-lo',
			'crash',
			'ride',
		]) {
			expect(allCodes.has(expected as never)).toBe(true);
		}
	});

	it('importa sample.ly (LilyPond) y sample-terr.json (Terr con letra y batería)', async () => {
		const lyImported = await importScoreFile(loadFixtureFile('sample.ly', 'text/plain'));
		expect(lyImported.sourceFormat).toBe('lilypond');
		expect(lyImported.scoreModel.title).toBe('Groove del Mate');
		expect(lyImported.scoreModel.baseBpm).toBe(110);
		expect(lyImported.scoreModel.totalMeasures).toBe(2);

		const stImported = await importScoreFile(loadFixtureFile('sample-terr.json', 'application/json'));
		expect(stImported.sourceFormat).toBe('terr');
		expect(stImported.scoreModel.title).toBe('Estudio Terr');
		expect(stImported.scoreModel.baseBpm).toBe(116);
		expect(stImported.xmlContent).toContain('<lyric');
	});

	it('soporta .mxl con múltiples <rootfile> y archivos XML codificados en UTF-16LE', async () => {
		const drumsXml = fs.readFileSync(path.join(FIXTURES_DIR, 'drums-full-kit.musicxml'), 'utf8');
		const zip = new JSZip();
		zip.file('metadata.xml', '<meta><info>no es partitura</info></meta>');
		zip.file('scores/main.musicxml', drumsXml);
		zip.file(
			'META-INF/container.xml',
			`<?xml version="1.0" encoding="UTF-8"?>
<container>
  <rootfiles>
    <rootfile full-path="metadata.xml" media-type="application/xml"/>
    <rootfile full-path="scores/main.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`
		);
		const mxlBytes = await zip.generateAsync({ type: 'uint8array' });
		const mxlFile = new File([mxlBytes.buffer as ArrayBuffer], 'multi-root.mxl', { type: 'application/zip' });
		const importedMxl = await importScoreFile(mxlFile);
		expect(importedMxl.scoreModel.title).toBe('Kit Completo de Batería');

		const compoundXml = fs.readFileSync(path.join(FIXTURES_DIR, 'compound-6-8.musicxml'), 'utf8');
		const utf16Body = Buffer.from(compoundXml, 'utf16le');
		const utf16WithBom = Buffer.concat([Buffer.from([0xff, 0xfe]), utf16Body]);
		const utf16File = new File([utf16WithBom], 'utf16.musicxml', { type: 'application/xml' });
		const importedUtf16 = await importScoreFile(utf16File);
		expect(importedUtf16.scoreModel.title).toBe('Chacarera Compuesta 6/8');
		expect(importedUtf16.scoreModel.timeSignature).toEqual({ beats: 6, beatType: 8 });
	});
});
