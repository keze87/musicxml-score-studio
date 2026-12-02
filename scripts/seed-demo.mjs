/**
 * Generador parametrizable de partituras MusicXML reales y variadas para pruebas de escala y catálogo demo.
 * Escapa metadatos XML, calcula duraciones exactas por métrica (incluido 6/8 y 3/4) y alterna
 * plantillas reales: batería con toms/crash/ride, piano de 2 pentagramas, anacrusa, repeticiones y compases compuestos.
 *
 * Uso:
 *   npm run seed:demo
 *   npm run seed:demo -- --count 500
 *   npm run seed:demo -- --count 50 --output-dir /tmp/lote-partituras
 *   npm run seed:demo -- --clean
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const scoresDir = path.join(rootDir, 'public', 'scores');
const defaultDemoDir = path.join(scoresDir, 'demo');
const manifestPath = path.join(scoresDir, 'manifest.json');

function escapeXml(value) {
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function measureDivisionsFor(beats, beatType, divisions) {
	return Math.max(1, Math.round((beats * 4 * divisions) / beatType));
}

function buildHeaderXml(title, artist, instrument, sectionTitle) {
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
		'<score-partwise version="4.0">',
		`  <work><work-title>${escapeXml(title)}</work-title></work>`,
		`  <identification><creator type="composer">${escapeXml(artist)}</creator></identification>`,
		'  <part-list>',
		`    <score-part id="P1"><part-name>${escapeXml(instrument)}</part-name></score-part>`,
		'  </part-list>',
		`  <!-- Sección inicial: ${escapeXml(sectionTitle).replace(/--/g, '-')} -->`,
		'  <part id="P1">',
	].join('\n');
}

function buildDrumsFullKitXml(spec) {
	const divisions = 4;
	return [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
		'<score-partwise version="4.0">',
		`  <work><work-title>${escapeXml(spec.title)}</work-title></work>`,
		`  <identification><creator type="composer">${escapeXml(spec.artist)}</creator></identification>`,
		'  <part-list>',
		'    <score-part id="P1">',
		`      <part-name>${escapeXml(spec.instrument)}</part-name>`,
		'      <score-instrument id="P1-I36"><instrument-name>Bass Drum 1</instrument-name></score-instrument>',
		'      <score-instrument id="P1-I38"><instrument-name>Acoustic Snare</instrument-name></score-instrument>',
		'      <score-instrument id="P1-I41"><instrument-name>Low Floor Tom</instrument-name></score-instrument>',
		'      <score-instrument id="P1-I42"><instrument-name>Closed Hi-Hat</instrument-name></score-instrument>',
		'      <score-instrument id="P1-I48"><instrument-name>Hi-Mid Tom</instrument-name></score-instrument>',
		'      <score-instrument id="P1-I49"><instrument-name>Crash Cymbal 1</instrument-name></score-instrument>',
		'      <score-instrument id="P1-I51"><instrument-name>Ride Cymbal 1</instrument-name></score-instrument>',
		'      <midi-instrument id="P1-I36"><midi-channel>10</midi-channel><midi-unpitched>36</midi-unpitched></midi-instrument>',
		'      <midi-instrument id="P1-I38"><midi-channel>10</midi-channel><midi-unpitched>38</midi-unpitched></midi-instrument>',
		'      <midi-instrument id="P1-I41"><midi-channel>10</midi-channel><midi-unpitched>41</midi-unpitched></midi-instrument>',
		'      <midi-instrument id="P1-I42"><midi-channel>10</midi-channel><midi-unpitched>42</midi-unpitched></midi-instrument>',
		'      <midi-instrument id="P1-I48"><midi-channel>10</midi-channel><midi-unpitched>48</midi-unpitched></midi-instrument>',
		'      <midi-instrument id="P1-I49"><midi-channel>10</midi-channel><midi-unpitched>49</midi-unpitched></midi-instrument>',
		'      <midi-instrument id="P1-I51"><midi-channel>10</midi-channel><midi-unpitched>51</midi-unpitched></midi-instrument>',
		'    </score-part>',
		'  </part-list>',
		`  <!-- Sección inicial: ${escapeXml(spec.section).replace(/--/g, '-')} -->`,
		'  <part id="P1">',
		'    <measure number="1">',
		'      <attributes>',
		`        <divisions>${divisions}</divisions>`,
		'        <time><beats>4</beats><beat-type>4</beat-type></time>',
		'        <clef><sign>percussion</sign><line>2</line></clef>',
		'      </attributes>',
		'      <direction placement="above">',
		`        <direction-type><rehearsal>${escapeXml(spec.section)}</rehearsal></direction-type>`,
		`        <sound tempo="${spec.bpm}"/>`,
		'      </direction>',
		'      <note><unpitched><display-step>A</display-step><display-octave>5</display-octave></unpitched><duration>4</duration><instrument id="P1-I49"/><voice>1</voice><type>quarter</type><notehead>x</notehead></note>',
		'      <note><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>4</duration><instrument id="P1-I36"/><voice>1</voice><type>quarter</type></note>',
		'      <note><unpitched><display-step>E</display-step><display-octave>5</display-octave></unpitched><duration>4</duration><instrument id="P1-I48"/><voice>1</voice><type>quarter</type></note>',
		'      <note><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>4</duration><instrument id="P1-I38"/><voice>1</voice><type>quarter</type></note>',
		'      <note><unpitched><display-step>G</display-step><display-octave>4</display-octave></unpitched><duration>4</duration><instrument id="P1-I41"/><voice>1</voice><type>quarter</type></note>',
		'    </measure>',
		'    <measure number="2">',
		'      <note><unpitched><display-step>F</display-step><display-octave>5</display-octave></unpitched><duration>8</duration><instrument id="P1-I51"/><voice>1</voice><type>half</type><notehead>x</notehead></note>',
		'      <note><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>8</duration><instrument id="P1-I42"/><voice>1</voice><type>half</type><notehead>x</notehead></note>',
		'    </measure>',
		'  </part>',
		'</score-partwise>\n',
	].join('\n');
}

function buildPianoTwoStavesXml(spec) {
	const divisions = 4;
	const fullBar = measureDivisionsFor(4, 4, divisions);
	const header = buildHeaderXml(spec.title, spec.artist, spec.instrument, spec.section);
	return `${header}
    <measure number="1">
      <attributes>
        <divisions>${divisions}</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <staves>2</staves>
        <clef number="1"><sign>G</sign><line>2</line></clef>
        <clef number="2"><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction><direction-type><rehearsal>${escapeXml(spec.section)}</rehearsal></direction-type><sound tempo="${spec.bpm}"/></direction>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>${fullBar}</duration></backup>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>${fullBar}</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
    <measure number="2">
      <note><pitch><step>G</step><octave>5</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type><staff>1</staff></note>
      <backup><duration>${fullBar}</duration></backup>
      <note><pitch><step>G</step><octave>2</octave></pitch><duration>${fullBar}</duration><voice>2</voice><type>whole</type><staff>2</staff></note>
    </measure>
  </part>
</score-partwise>\n`;
}

function buildAnacrusisXml(spec) {
	const divisions = 4;
	const fullBar = measureDivisionsFor(4, 4, divisions);
	const header = buildHeaderXml(spec.title, spec.artist, spec.instrument, spec.section);
	return `${header}
    <measure number="0" implicit="yes">
      <attributes>
        <divisions>${divisions}</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><direction-type><rehearsal>${escapeXml(spec.section)}</rehearsal></direction-type><sound tempo="${spec.bpm}"/></direction>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>${divisions}</duration><voice>1</voice><type>quarter</type></note>
    </measure>
    <measure number="1">
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type></note>
    </measure>
    <measure number="2">
      <note><pitch><step>E</step><octave>5</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type></note>
    </measure>
  </part>
</score-partwise>\n`;
}

function buildRepeatVoltaXml(spec) {
	const divisions = 4;
	const fullBar = measureDivisionsFor(4, 4, divisions);
	const header = buildHeaderXml(spec.title, spec.artist, spec.instrument, spec.section);
	return `${header}
    <measure number="1">
      <barline location="left"><repeat direction="forward"/></barline>
      <attributes>
        <divisions>${divisions}</divisions>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><direction-type><rehearsal>${escapeXml(spec.section)}</rehearsal></direction-type><sound tempo="${spec.bpm}"/></direction>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type></note>
    </measure>
    <measure number="2">
      <barline location="left"><ending number="1" type="start"/></barline>
      <note><pitch><step>B</step><octave>4</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type></note>
      <barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>
    </measure>
    <measure number="3">
      <barline location="left"><ending number="2" type="start"/></barline>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>${fullBar}</duration><voice>1</voice><type>whole</type></note>
      <barline location="right"><ending number="2" type="stop"/></barline>
    </measure>
  </part>
</score-partwise>\n`;
}

function buildCompoundOrTernaryXml(spec) {
	const divisions = 4;
	const measureDivs = measureDivisionsFor(spec.beats, spec.beatType, divisions);
	const header = buildHeaderXml(spec.title, spec.artist, spec.instrument, spec.section);
	const halfMeasure = Math.max(1, Math.floor(measureDivs / 2));
	const rem = Math.max(1, measureDivs - halfMeasure);
	return `${header}
    <measure number="1">
      <attributes>
        <divisions>${divisions}</divisions>
        <time><beats>${spec.beats}</beats><beat-type>${spec.beatType}</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef>
      </attributes>
      <direction><direction-type><rehearsal>${escapeXml(spec.section)}</rehearsal></direction-type><sound tempo="${spec.bpm}"/></direction>
      <note><pitch><step>E</step><octave>4</octave></pitch><duration>${halfMeasure}</duration><voice>1</voice><type>quarter</type><dot/></note>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>${rem}</duration><voice>1</voice><type>quarter</type><dot/></note>
    </measure>
    <measure number="2">
      <note><rest measure="yes"/><duration>${measureDivs}</duration><voice>1</voice></note>
    </measure>
  </part>
</score-partwise>\n`;
}

const TEMPLATES = [
	{
		idPrefix: 'demo-chacarera',
		baseTitle: 'Chacarera & <Mate>',
		artist: 'Carpincho Folk & Cía',
		instrument: 'Guitarra',
		beats: 6,
		beatType: 8,
		bpm: 112,
		section: 'Intro <6/8>',
		buildXml: buildCompoundOrTernaryXml,
	},
	{
		idPrefix: 'demo-bateria-kit',
		baseTitle: 'Groove Kit Completo',
		artist: 'Carpincho Ensemble',
		instrument: 'Batería',
		beats: 4,
		beatType: 4,
		bpm: 108,
		section: 'Estrofa & Redoble',
		buildXml: buildDrumsFullKitXml,
	},
	{
		idPrefix: 'demo-zamba-piano',
		baseTitle: 'Zamba del Paraná',
		artist: 'Dúo del Litoral',
		instrument: 'Piano',
		beats: 4,
		beatType: 4,
		bpm: 92,
		section: 'Tema Principal',
		buildXml: buildPianoTwoStavesXml,
	},
	{
		idPrefix: 'demo-anacrusa',
		baseTitle: 'Vals con Anacrusa',
		artist: 'Trío del Sauce',
		instrument: 'Flauta',
		beats: 4,
		beatType: 4,
		bpm: 96,
		section: 'Inicio Levada',
		buildXml: buildAnacrusisXml,
	},
	{
		idPrefix: 'demo-repeticion',
		baseTitle: 'Milonga con Casillas',
		artist: 'Orquesta de Costa',
		instrument: 'Violín',
		beats: 4,
		beatType: 4,
		bpm: 104,
		section: 'Vuelta 1 & 2',
		buildXml: buildRepeatVoltaXml,
	},
	{
		idPrefix: 'demo-zamba-tres-cuartos',
		baseTitle: 'Zamba Nocturna 3/4',
		artist: 'Ensamble Sur',
		instrument: 'Piano',
		beats: 3,
		beatType: 4,
		bpm: 88,
		section: 'Puente 3/4',
		buildXml: buildCompoundOrTernaryXml,
	},
];

function parseCliArgs(argv) {
	const clean = argv.includes('--clean');
	let count = 3;
	let customOutputDir = null;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === '--count' && argv[i + 1]) {
			count = Number(argv[i + 1]);
			i += 1;
		} else if (arg?.startsWith('--count=')) {
			count = Number(arg.slice('--count='.length));
		} else if (arg === '--output-dir' && argv[i + 1]) {
			customOutputDir = path.resolve(argv[i + 1]);
			i += 1;
		} else if (arg?.startsWith('--output-dir=')) {
			customOutputDir = path.resolve(arg.slice('--output-dir='.length));
		}
	}

	if (!Number.isInteger(count) || count < 1 || count > 5000) {
		throw new Error(`El parámetro --count debe ser un entero entre 1 y 5000 (recibido: ${count}).`);
	}

	return { clean, count, customOutputDir };
}

async function main() {
	const { clean, count, customOutputDir } = parseCliArgs(process.argv.slice(2));
	const targetDir = customOutputDir ?? defaultDemoDir;

	await fs.mkdir(scoresDir, { recursive: true });

	if (clean) {
		await fs.rm(defaultDemoDir, { recursive: true, force: true });
		await fs.writeFile(manifestPath, JSON.stringify({ scores: [] }, null, '\t') + '\n', 'utf8');
		console.log('Catálogo demo limpiado, joyita.');
		return;
	}

	await fs.rm(targetDir, { recursive: true, force: true });
	await fs.mkdir(targetDir, { recursive: true });

	const manifestEntries = [];
	for (let idx = 0; idx < count; idx++) {
		const tpl = TEMPLATES[idx % TEMPLATES.length];
		const numberSuffix = count > TEMPLATES.length || idx >= TEMPLATES.length ? ` #${idx + 1}` : '';
		const slugSuffix = String(idx + 1).padStart(4, '0');
		const id = `${tpl.idPrefix}-${slugSuffix}`;
		const title = `${tpl.baseTitle}${numberSuffix}`;
		const artist = tpl.artist;
		const instrument = tpl.instrument;
		const fileName = `${id}.musicxml`;
		const xml = tpl.buildXml({
			title,
			artist,
			instrument,
			beats: tpl.beats,
			beatType: tpl.beatType,
			bpm: tpl.bpm + (idx % 12),
			section: tpl.section,
		});
		await fs.writeFile(path.join(targetDir, fileName), xml, 'utf8');

		if (!customOutputDir) {
			manifestEntries.push({
				id,
				title,
				artist,
				instrument,
				file: `demo/${fileName}`,
			});
		}
	}

	if (!customOutputDir) {
		await fs.writeFile(manifestPath, JSON.stringify({ scores: manifestEntries }, null, '\t') + '\n', 'utf8');
		console.log(`Se generaron ${count} partituras demo en public/scores/demo/ (ignoradas por git).`);
	} else {
		console.log(`Se generaron ${count} partituras demo en ${targetDir}.`);
	}
}

await main();
