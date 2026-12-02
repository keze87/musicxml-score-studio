/**
 * Pruebas TDD para importación y edición de partituras LilyPond (.ly).
 */
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/app/stores/useLibraryStore';
import { isSupportedScoreFileName } from '@/services/import/batchImportService';
import { convertLilypondToMusicXml, MAX_LILYPOND_INPUT_BYTES } from '@/services/import/lilypondImporter';
import { importScoreFile } from '@/services/import/musicXmlImporter';
import { resetDatabaseForTests } from '@/services/persistence/db';

const SAMPLE_DRUMS_LY = String.raw`
\version "2.26.0"

\header {
  title = "Just Give Me A Reason"
  subtitle = "P!nk — Batería (Electronic Drum Kit)"
  tagline = ##f
}

patAUp   = \drummode { hh8 hh16 hh <sn hh>8 hh hh hh <sn hh> hh }
patADown = \drummode { bd4 r8 bd r2 }

repA = #(define-music-function (n) (integer?)
  #{
    \repeat volta #n <<
      \patAUp
      { s1*7/8 s8^\markup { \bold \fontsize #1 #(format #f "×~a" n) } }
    >>
  #})

hands = \drummode {
  \tempo 4 = 95
  \time 4/4
  \compressMMRests {
    \mark \markup { \box "Intro" }
    R1*4 |
  }
  \mark \markup { \box "Estribillo" }
  \patAUp |
  \repA 3 |
  \tempo 4 = 60 R1 \fine
}

feet = \drummode {
  \compressMMRests { R1*4 | }
  \patADown |
  \repeat volta 3 { \patADown } |
  R1 \fine
}

\score {
  \new DrumStaff <<
    \new DrumVoice { \voiceOne \hands }
    \new DrumVoice { \voiceTwo \feet }
  >>
}
`;

const SAMPLE_MELODIC_LY = String.raw`
\header {
  title = "Escala Carpincho"
  composer = "El Carpincho"
}

\score {
  \new Staff {
    \time 4/4
    \tempo 4 = 120
    c'4 d' e' f' |
    g'2 a'2 |
  }
}
`;

describe('Importador LilyPond (.ly)', () => {
	beforeEach(async () => {
		setActivePinia(createPinia());
		await resetDatabaseForTests();
	});

	it('reconoce la extensión .ly como formato soportado', () => {
		expect(isSupportedScoreFileName('just_give_me_a_reason.ly')).toBe(true);
	});

	it('convierte una partitura de batería LilyPond con variables, funciones y repeticiones a MusicXML', () => {
		const xml = convertLilypondToMusicXml(SAMPLE_DRUMS_LY, 'just_give_me_a_reason.ly');

		expect(xml).toContain('<work-title>Just Give Me A Reason</work-title>');
		expect(xml).toContain('<clef><sign>percussion</sign><line>2</line></clef>');
		expect(xml).toContain('<rehearsal>Intro</rehearsal>');
		expect(xml).toContain('<rehearsal>Estribillo</rehearsal>');
		expect(xml).toContain('<per-minute>95</per-minute>');
		expect(xml).toContain('<per-minute>60</per-minute>');
		expect(xml).toContain('<stem>up</stem>');
		expect(xml).toContain('<stem>down</stem>');

		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		expect(doc.querySelector('parsererror')).toBeNull();
		// 4 compases de Intro + 1 patAUp + 3 repA + 1 R1 = 9 compases
		expect(doc.querySelectorAll('part > measure').length).toBe(9);
	});

	it('convierte una partitura melódica LilyPond a MusicXML con clave de sol', () => {
		const xml = convertLilypondToMusicXml(SAMPLE_MELODIC_LY, 'escala.ly');

		expect(xml).toContain('<work-title>Escala Carpincho</work-title>');
		expect(xml).toContain('<creator type="composer">El Carpincho</creator>');
		expect(xml).toContain('<clef><sign>G</sign><line>2</line></clef>');
		expect(xml).toContain('<step>C</step>');
		expect(xml).toContain('<octave>4</octave>');

		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		expect(doc.querySelectorAll('part > measure').length).toBe(2);
	});

	it('importa archivos .ly con sourceFormat lilypond y permite editar su fuente', async () => {
		const file = new File([SAMPLE_DRUMS_LY], 'P!nk - Just Give Me A Reason.ly', {
			type: 'text/plain',
		});
		const imported = await importScoreFile(file);

		expect(imported.sourceFormat).toBe('lilypond');
		expect(imported.sourceContent).toBe(SAMPLE_DRUMS_LY);
		expect(imported.scoreModel.isPercussion).toBe(true);
		expect(imported.scoreModel.totalMeasures).toBe(9);
		expect(imported.scoreModel.baseBpm).toBe(95);

		const store = useLibraryStore();
		await store.initialize();
		const saved = await store.importSongFile(file);
		expect(saved.sourceFormat).toBe('lilypond');

		const updatedLy = SAMPLE_DRUMS_LY.replace('\\tempo 4 = 95', '\\tempo 4 = 110');
		const updated = await store.updateScoreSource(saved.id, updatedLy, 'lilypond');
		expect(updated.sourceFormat).toBe('lilypond');
		expect(updated.baseBpm).toBe(110);
	});

	it('rechaza entradas vacías o que superen el límite de tamaño MAX_LILYPOND_INPUT_BYTES', () => {
		expect(() => convertLilypondToMusicXml('', 'vacio.ly')).toThrow(/vací|contenido/i);
		expect(() => convertLilypondToMusicXml('   % solo comentario \n%{ bloque %}', 'solo-comentario.ly')).toThrow(
			/vací|score|compases/i
		);

		const oversized = `${SAMPLE_MELODIC_LY}\n% ${'x'.repeat(MAX_LILYPOND_INPUT_BYTES + 100)}`;
		expect(() => convertLilypondToMusicXml(oversized, 'gigante.ly')).toThrow(/límite|tamaño|MB/i);
	});

	it('escapa caracteres XML especiales en cabecera, instrumento y marcas de ensayo', () => {
		const specialLy = String.raw`
\header {
  title = "Rock & <Roll>"
  subtitle = "Sub & <Tag>"
  composer = "Carpincho Ensemble"
  instrument = "Drums & <Perc>"
}
\score {
  \new DrumStaff {
    \time 4/4
    \mark \markup { \box "A & <B>" }
    \drummode { bd4 sn hh <cymc bd> }
  }
}
`;
		const xml = convertLilypondToMusicXml(specialLy, 'especial.ly');
		const doc = new DOMParser().parseFromString(xml, 'application/xml');
		expect(doc.querySelector('parsererror')).toBeNull();
		expect(doc.querySelector('work-title')?.textContent).toBe('Rock & <Roll>');
		expect(doc.querySelector('movement-title')?.textContent).toBe('Sub & <Tag>');
		expect(doc.querySelector('creator[type="composer"]')?.textContent).toBe('Carpincho Ensemble');
		expect(doc.querySelector('part-name')?.textContent).toBe('Drums & <Perc>');
		expect(doc.querySelector('rehearsal')?.textContent).toBe('A & <B>');
	});
});
