/**
 * Pruebas unitarias del importador de partituras MusicXML (.musicxml, .xml y .mxl).
 * Validan lectura real, descompresión MXL, partituras multipentagrama, cambios de tempo,
 * rechazo de archivos inválidos y detección de advertencias para el renderizador.
 */
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { importScoreFile } from '@/services/import/musicXmlImporter';

function makeMultiStaffMusicXml(): string {
	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
  <work>
    <work-title>Estudio en Dos Pentagramas</work-title>
  </work>
  <identification>
    <creator type="composer">Carpincho Compositor</creator>
  </identification>
  <part-list>
    <score-part id="P1">
      <part-name>Piano</part-name>
    </score-part>
  </part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions>
        <time>
          <beats>3</beats>
          <beat-type>4</beat-type>
        </time>
        <staves>2</staves>
        <clef number="1">
          <sign>G</sign>
          <line>2</line>
        </clef>
        <clef number="2">
          <sign>F</sign>
          <line>4</line>
        </clef>
      </attributes>
      <direction placement="above">
        <direction-type>
          <rehearsal>Tema A</rehearsal>
        </direction-type>
        <sound tempo="110"/>
      </direction>
      <note>
        <pitch><step>C</step><octave>5</octave></pitch>
        <duration>4</duration>
        <voice>1</voice>
        <type>quarter</type>
        <staff>1</staff>
      </note>
      <note>
        <pitch><step>E</step><octave>5</octave></pitch>
        <duration>8</duration>
        <voice>1</voice>
        <type>half</type>
        <staff>1</staff>
      </note>
      <backup><duration>12</duration></backup>
      <note>
        <pitch><step>C</step><octave>3</octave></pitch>
        <duration>12</duration>
        <voice>2</voice>
        <type>half</type>
        <dot/>
        <staff>2</staff>
      </note>
    </measure>
    <measure number="2">
      <direction placement="above">
        <sound tempo="84"/>
      </direction>
      <note>
        <rest measure="yes"/>
        <duration>12</duration>
        <voice>1</voice>
        <staff>1</staff>
      </note>
    </measure>
  </part>
</score-partwise>`;
}

describe('Importador MusicXML / MXL', () => {
	it('importa un archivo .musicxml válido con múltiples pentagramas y cambios de tempo', async () => {
		const xml = makeMultiStaffMusicXml();
		const file = new File([xml], 'estudio-piano.musicxml', { type: 'application/vnd.recordare.musicxml+xml' });

		const result = await importScoreFile(file);
		expect(result.sourceFormat).toBe('musicxml');
		expect(result.scoreModel.title).toBe('Estudio en Dos Pentagramas');
		expect(result.scoreModel.artist).toBe('Carpincho Compositor');
		expect(result.scoreModel.instrument).toBe('Piano');
		expect(result.scoreModel.staffCount).toBe(2);
		expect(result.scoreModel.totalMeasures).toBe(2);
		expect(result.scoreModel.timeSignature).toEqual({ beats: 3, beatType: 4 });
		expect(result.scoreModel.baseBpm).toBe(110);
		expect(result.scoreModel.tempoChanges).toEqual([
			{ measureNumber: 1, beat: 1, bpm: 110 },
			{ measureNumber: 2, beat: 1, bpm: 84 },
		]);
		expect(result.scoreModel.sections).toEqual([{ name: 'Tema A', startBar: 1, endBar: 2 }]);
		expect(result.scoreModel.measures[1]?.isRest).toBe(true);
	});

	it('descomprime e importa correctamente un archivo .mxl válido mediante META-INF/container.xml', async () => {
		const zip = new JSZip();
		zip.file(
			'META-INF/container.xml',
			`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0">
  <rootfiles>
    <rootfile full-path="scores/mi-obra.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`
		);
		zip.file('scores/mi-obra.musicxml', makeMultiStaffMusicXml());

		const buffer = await zip.generateAsync({ type: 'arraybuffer' });
		const mxlFile = new File([buffer], 'mi-obra.mxl', { type: 'application/vnd.recordare.musicxml' });

		const result = await importScoreFile(mxlFile);
		expect(result.sourceFormat).toBe('mxl');
		expect(result.scoreModel.title).toBe('Estudio en Dos Pentagramas');
		expect(result.scoreModel.totalMeasures).toBe(2);
		expect(result.originalFileBytes.byteLength).toBeGreaterThan(0);
	});

	it('rechaza archivos con extensión no soportada, XML malformado o MXL corrupto', async () => {
		const badExt = new File(['hola'], 'partitura.pdf', { type: 'application/pdf' });
		await expect(importScoreFile(badExt)).rejects.toThrow(/formato/i);

		const brokenXml = new File(['<score-partwise><measure></score-partwise>'], 'roto.xml', {
			type: 'application/xml',
		});
		await expect(importScoreFile(brokenXml)).rejects.toThrow(/xml|inválido|corrupto/i);

		const brokenMxl = new File([new Uint8Array([1, 2, 3, 4, 5])], 'corrupto.mxl', {
			type: 'application/vnd.recordare.musicxml',
		});
		await expect(importScoreFile(brokenMxl)).rejects.toThrow(/mxl|zip|corrupto/i);
	});

	it('reporta advertencias claras cuando el MusicXML contiene elementos complejos para el visor', async () => {
		const xmlWithUnsupported = makeMultiStaffMusicXml().replace(
			'<measure number="2">',
			`<measure number="2">
      <note>
        <grace/>
        <pitch><step>D</step><octave>5</octave></pitch>
        <voice>1</voice>
        <type>eighth</type>
        <staff>1</staff>
        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>
      </note>`
		);
		const file = new File([xmlWithUnsupported], 'avanzada.xml', { type: 'application/xml' });

		const result = await importScoreFile(file);
		expect(result.scoreModel.rendererWarnings.length).toBeGreaterThan(0);
	});

	it('infiere artista y título desde "Artista - Título.musicxml" cuando el XML no los trae', async () => {
		const bareXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes><note><rest measure="yes"/><duration>16</duration><voice>1</voice></note></measure></part>
</score-partwise>`;
		const file = new File([bareXml], 'Soda Stereo - De Música Ligera.musicxml', {
			type: 'application/vnd.recordare.musicxml+xml',
		});

		const result = await importScoreFile(file);
		expect(result.scoreModel.artist).toBe('Soda Stereo');
		expect(result.scoreModel.title).toBe('De Música Ligera');
	});

	it('prioriza creator type="composer" sobre arranger o lyricist', async () => {
		const xmlMultiCreator = makeMultiStaffMusicXml().replace(
			'<creator type="composer">Carpincho Compositor</creator>',
			'<creator type="lyricist">Letrista Invitado</creator><creator type="composer">Charly García</creator>'
		);
		const file = new File([xmlMultiCreator], 'obra.musicxml', { type: 'application/xml' });

		const result = await importScoreFile(file);
		expect(result.scoreModel.artist).toBe('Charly García');
	});

	it('decodifica archivos MusicXML en UTF-16 LE con BOM y UTF-8 con BOM', async () => {
		const xml = makeMultiStaffMusicXml();
		// UTF-16 LE BOM (FF FE)
		const utf16Bytes = new Uint8Array(2 + xml.length * 2);
		utf16Bytes[0] = 0xff;
		utf16Bytes[1] = 0xfe;
		for (let i = 0; i < xml.length; i++) {
			const code = xml.charCodeAt(i);
			utf16Bytes[2 + i * 2] = code & 0xff;
			utf16Bytes[2 + i * 2 + 1] = code >> 8;
		}
		const utf16File = new File([utf16Bytes], 'utf16.musicxml', { type: 'application/xml' });
		const res16 = await importScoreFile(utf16File);
		expect(res16.scoreModel.title).toBe('Estudio en Dos Pentagramas');

		// UTF-8 BOM (EF BB BF)
		const rawUtf8 = new TextEncoder().encode(xml);
		const utf8Bom = new Uint8Array(3 + rawUtf8.length);
		utf8Bom.set([0xef, 0xbb, 0xbf], 0);
		utf8Bom.set(rawUtf8, 3);
		const utf8File = new File([utf8Bom], 'utf8bom.musicxml', { type: 'application/xml' });
		const res8 = await importScoreFile(utf8File);
		expect(res8.scoreModel.title).toBe('Estudio en Dos Pentagramas');
	});

	it('elige el rootfile MusicXML válido cuando .mxl tiene múltiples rootfile en container.xml', async () => {
		const zip = new JSZip();
		zip.file(
			'META-INF/container.xml',
			`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0">
  <rootfiles>
    <rootfile full-path="extras/guia.pdf" media-type="application/pdf"/>
    <rootfile full-path="scores/principal.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
  </rootfiles>
</container>`
		);
		zip.file('extras/guia.pdf', 'PDF_DUMMY');
		zip.file('scores/principal.musicxml', makeMultiStaffMusicXml());

		const buffer = await zip.generateAsync({ type: 'arraybuffer' });
		const mxlFile = new File([buffer], 'multi-root.mxl', { type: 'application/vnd.recordare.musicxml' });

		const result = await importScoreFile(mxlFile);
		expect(result.scoreModel.title).toBe('Estudio en Dos Pentagramas');
	});
});
