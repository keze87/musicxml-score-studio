// Pruebas end-to-end reales en Google Chrome / Chromium usando Playwright.
// Verifican el visor continuo OSMD, notación de batería, biblioteca multi-canción,
// importación .musicxml/.mxl, audio real con WaveSurfer, calibración y persistencia en SQLite (server.py aislado).
import { expect, type APIRequestContext, test } from '@playwright/test';
import JSZip from 'jszip';

const E2E_SECTIONS = [
	{ name: 'Intro', startBar: 1, endBar: 4 },
	{ name: 'Estrofa 1', startBar: 5, endBar: 20 },
	{ name: 'Estribillo 1', startBar: 21, endBar: 32 },
	{ name: 'Estrofa 2', startBar: 33, endBar: 44 },
	{ name: 'Estribillo 2', startBar: 45, endBar: 55 },
	{ name: 'Puente', startBar: 56, endBar: 69 },
	{ name: 'Estribillo 3', startBar: 70, endBar: 85 },
	{ name: 'Outro', startBar: 86, endBar: 94 },
] as const;

function buildReferenceDrumSongPayload() {
	const totalMeasures = 94;
	const sectionByStartBar = new Map<number, string>(E2E_SECTIONS.map((s) => [s.startBar, s.name]));
	const tempoByBar = new Map<number, number>([
		[1, 95],
		[93, 89],
		[94, 60],
	]);

	const measuresXml = Array.from({ length: totalMeasures }, (_, idx) => {
		const num = idx + 1;
		const sectionStart = sectionByStartBar.get(num);
		const tempo = tempoByBar.get(num);
		const attributes =
			num === 1
				? `<attributes>
				<divisions>2</divisions>
				<key><fifths>0</fifths></key>
				<time><beats>4</beats><beat-type>4</beat-type></time>
				<clef><sign>percussion</sign><line>2</line></clef>
			</attributes>`
				: '';
		const sectionDir = sectionStart
			? `<direction placement="above"><direction-type><rehearsal>${sectionStart}</rehearsal></direction-type></direction>`
			: '';
		const tempoDir = tempo
			? `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`
			: '';

		return `<measure number="${num}">
			${attributes}
			${sectionDir}
			${tempoDir}
			<note><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>2</duration><voice>1</voice><type>quarter</type><notehead>x</notehead></note>
			<note><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>2</duration><voice>1</voice><type>quarter</type></note>
			<note><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>2</duration><voice>1</voice><type>quarter</type></note>
			<note><unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched><duration>2</duration><voice>1</voice><type>quarter</type><notehead>x</notehead></note>
			<note><chord/><unpitched><display-step>F</display-step><display-octave>4</display-octave></unpitched><duration>2</duration><voice>1</voice><type>quarter</type></note>
			<note><unpitched><display-step>C</display-step><display-octave>5</display-octave></unpitched><duration>2</duration><voice>1</voice><type>quarter</type></note>
		</measure>`;
	}).join('\n');

	const xmlContent = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
	<work><work-title>Just Give Me A Reason</work-title></work>
	<identification><creator type="composer">P!nk feat. Nate Ruess</creator></identification>
	<part-list><score-part id="P1"><part-name>Batería</part-name></score-part></part-list>
	<part id="P1">${measuresXml}</part>
</score-partwise>`;

	const measures = Array.from({ length: totalMeasures }, (_, idx) => {
		const num = idx + 1;
		const sectionName = E2E_SECTIONS.find((s) => num >= s.startBar && num <= s.endBar)?.name ?? 'Intro';
		const bpm = num >= 94 ? 60 : num >= 93 ? 89 : 95;
		return {
			number: num,
			xmlMeasureNumber: String(num),
			osmdMeasureNumber: num,
			timeSignature: { beats: 4, beatType: 4 },
			bpm,
			sectionName,
			isRest: false,
			events: [
				{ tick: 0, hands: ['hh'], feet: ['bd'] },
				{ tick: 240, hands: ['sn'], feet: [] },
				{ tick: 480, hands: ['hh'], feet: ['bd'] },
				{ tick: 720, hands: ['sn'], feet: [] },
			],
		};
	});

	const now = Date.now();
	return {
		id: 'just-give-me-a-reason-e2e',
		title: 'Just Give Me A Reason',
		subtitle: 'P!nk — Batería',
		artist: 'P!nk feat. Nate Ruess',
		instrument: 'Batería',
		isPercussion: true,
		totalMeasures,
		baseBpm: 95,
		timeSignature: { beats: 4, beatType: 4 },
		sourceFormat: 'musicxml',
		originalFileName: 'just-give-me-a-reason.musicxml',
		contentHash: 'e2e-ref-just-give-me-a-reason-94',
		syncConfig: {
			initialOffsetSeconds: 0,
			referenceBpm: 95,
			playbackRate: 1,
			anchors: [],
		},
		hasAudio: false,
		favorite: false,
		tags: ['pop', 'bateria'],
		collectionIds: [],
		createdAt: now,
		updatedAt: now,
		xmlContent,
		scoreModel: {
			title: 'Just Give Me A Reason',
			subtitle: 'P!nk — Batería',
			artist: 'P!nk feat. Nate Ruess',
			instrument: 'Batería',
			totalMeasures,
			baseBpm: 95,
			timeSignature: { beats: 4, beatType: 4 },
			staffCount: 1,
			isPercussion: true,
			notationProfileId: 'drums-standard',
			hasExplicitTempo: true,
			ticksPerQuarter: 240,
			playbackOrder: Array.from({ length: totalMeasures }, (_, i) => i + 1),
			sections: E2E_SECTIONS.map((s) => ({ ...s })),
			tempoChanges: [
				{ measureNumber: 1, beat: 1, bpm: 95 },
				{ measureNumber: 93, beat: 1, bpm: 89 },
				{ measureNumber: 94, beat: 1, bpm: 60 },
			],
			measures,
			rendererWarnings: [],
		},
	};
}

async function resetAndSeedReferenceSong(request: APIRequestContext): Promise<void> {
	const resetRes = await request.post('/api/reset');
	expect(resetRes.ok()).toBe(true);
	const seedRes = await request.post('/api/songs', {
		data: buildReferenceDrumSongPayload(),
	});
	expect(seedRes.ok()).toBe(true);
}

function createValidWavBuffer(durationSeconds = 4, sampleRate = 22050): Buffer {
	const numSamples = Math.floor(durationSeconds * sampleRate);
	const dataSize = numSamples * 2;
	const buffer = Buffer.alloc(44 + dataSize);

	buffer.write('RIFF', 0);
	buffer.writeUInt32LE(36 + dataSize, 4);
	buffer.write('WAVE', 8);
	buffer.write('fmt ', 12);
	buffer.writeUInt32LE(16, 16); // Subchunk1Size PCM
	buffer.writeUInt16LE(1, 20); // AudioFormat PCM = 1
	buffer.writeUInt16LE(1, 22); // Mono
	buffer.writeUInt32LE(sampleRate, 24);
	buffer.writeUInt32LE(sampleRate * 2, 28);
	buffer.writeUInt16LE(2, 32);
	buffer.writeUInt16LE(16, 34);
	buffer.write('data', 36);
	buffer.writeUInt32LE(dataSize, 40);

	for (let i = 0; i < numSamples; i++) {
		const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 4000);
		buffer.writeInt16LE(sample, 44 + i * 2);
	}
	return buffer;
}

function createSampleMusicXml(title: string, bpm = 120, measureCount = 4): string {
	const measuresXml = Array.from({ length: measureCount }, (_, index) => {
		const number = index + 1;
		const attributes =
			number === 1
				? `<attributes>
				<divisions>1</divisions>
				<key><fifths>0</fifths></key>
				<time><beats>4</beats><beat-type>4</beat-type></time>
				<clef><sign>G</sign><line>2</line></clef>
			</attributes>
			<direction placement="above">
				<direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${bpm}</per-minute></metronome></direction-type>
				<sound tempo="${bpm}"/>
			</direction>`
				: '';

		return `<measure number="${number}">
			${attributes}
			<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type>${number === 1 ? '<lyric number="1"><text>Carpincho</text></lyric>' : ''}</note>
			<note><pitch><step>E</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
			<note><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
			<note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><type>quarter</type></note>
		</measure>`;
	}).join('\n');

	return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0">
	<work><work-title>${title}</work-title></work>
	<identification>
		<creator type="composer">Compositor Carpincho</creator>
	</identification>
	<part-list>
		<score-part id="P1"><part-name>Guitarra Criolla</part-name></score-part>
	</part-list>
	<part id="P1">
		${measuresXml}
	</part>
</score-partwise>`;
}

async function createSampleMxlBuffer(title: string): Promise<Buffer> {
	const zip = new JSZip();
	zip.file(
		'META-INF/container.xml',
		`<?xml version="1.0" encoding="UTF-8"?>
<container>
	<rootfiles>
		<rootfile full-path="score.musicxml" media-type="application/vnd.recordare.musicxml+xml"/>
	</rootfiles>
</container>`
	);
	zip.file('score.musicxml', createSampleMusicXml(title, 108, 2));
	return zip.generateAsync({ type: 'nodebuffer' });
}

test.describe('Las Partituras del Carpincho — Flujo integral en navegador real', () => {
	test.beforeEach(async ({ request }) => {
		await resetAndSeedReferenceSong(request);
	});

	test('renderiza partitura continua OSMD de batería para "Just Give Me A Reason", navega secciones, compases y controles', async ({
		page,
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.goto('/#/');

		// Verificamos obra por defecto migrada y ausencia de grillas viejas de tarjetas
		await expect(page.getByRole('heading', { name: 'Just Give Me A Reason' })).toBeVisible();
		await expect(page.locator('.bar-card, .score-grid')).toHaveCount(0);

		const scoreSvg = page.locator('#continuous-score-region .osmd-score-container svg').first();
		await expect(scoreSvg).toBeVisible({ timeout: 25000 });

		// Deben existir los 94 compases interactivos continuos dentro del SVG de OSMD y el cursor
		const measureHits = scoreSvg.locator('rect.carpincho-measure-hit');
		await expect(measureHits).toHaveCount(94, { timeout: 25000 });
		await expect(scoreSvg.locator('line.carpincho-playback-cursor')).toBeAttached();

		// Verificamos múltiples líneas de sistema (no todo apilado en una sola coordenada Y)
		const distinctYPositions = await measureHits.evaluateAll((rects) => {
			const ys = new Set(rects.map((el) => Math.round(Number(el.getAttribute('y') ?? '0'))));
			return ys.size;
		});
		expect(distinctYPositions).toBeGreaterThan(3);

		// Verificamos que la batería no colapsó en 1 sola línea (debe tener pentagrama de 5 líneas en OSMD)
		const svgPathCount = await scoreSvg.locator('path, rect').count();
		expect(svgPathCount).toBeGreaterThan(200);

		// Navegación por secciones reales preservadas
		const sectionsNav = page.locator('nav[aria-label="Navegación por secciones"]');
		await sectionsNav.getByRole('button', { name: 'Estrofa 1' }).click();
		await expect(page.getByText('Compás 5 / 94')).toBeVisible();

		await sectionsNav.getByRole('button', { name: 'Estribillo 1' }).click();
		await expect(page.getByText('Compás 21 / 94')).toBeVisible();

		await sectionsNav.getByRole('button', { name: 'Puente' }).click();
		await expect(page.getByText('Compás 56 / 94')).toBeVisible();

		// Salto directo a los compases finales con cambios de tempo reales (93 -> 89 BPM, 94 -> 60 BPM)
		await scoreSvg.locator('rect.carpincho-measure-hit[data-measure-number="93"]').click({ force: true });
		await expect(page.getByText('Compás 93 / 94')).toBeVisible();
		await expect(page.getByText('89 BPM')).toBeVisible();

		await scoreSvg.locator('rect.carpincho-measure-hit[data-measure-number="94"]').click({ force: true });
		await expect(page.getByText('Compás 94 / 94')).toBeVisible();
		await expect(page.getByText('60 BPM')).toBeVisible();

		// Controles de zoom sin perder posición
		await page.getByRole('button', { name: 'Aumentar zoom de partitura' }).click();
		await expect(page.getByRole('button', { name: 'Restablecer zoom al 100%' })).toContainText('110%');
		await page.getByRole('button', { name: 'Restablecer zoom al 100%' }).click();
		await expect(page.getByRole('button', { name: 'Restablecer zoom al 100%' })).toContainText('100%');
		await expect(page.getByText('Compás 94 / 94')).toBeVisible();

		// Velocidad, metrónomo y auto-scroll
		const speedSlider = page.locator('#playback-speed-slider');
		await speedSlider.fill('115');
		await speedSlider.dispatchEvent('input');
		await expect(page.getByText('115%')).toBeVisible();

		const metronomeBtn = page.getByRole('button', { name: 'Metrónomo' });
		const prevMetronomeState = await metronomeBtn.getAttribute('aria-pressed');
		await metronomeBtn.click();
		await expect(metronomeBtn).toHaveAttribute('aria-pressed', prevMetronomeState === 'true' ? 'false' : 'true');

		const autoScrollBtn = page.getByRole('button', { name: 'Auto-scroll' });
		await autoScrollBtn.click();
		await expect(autoScrollBtn).toHaveAttribute('aria-pressed', 'false');
		await autoScrollBtn.click();
		await expect(autoScrollBtn).toHaveAttribute('aria-pressed', 'true');

		// Tema claro/oscuro persistente + actualización real de tintado en el SVG de OSMD
		const themeBtn = page.locator('header nav button').last();
		const initialScheme = await page.locator('meta[name="color-scheme"]').getAttribute('content');
		const initialSvgStroke = await scoreSvg.locator('path').first().getAttribute('stroke');
		await themeBtn.click();
		const updatedScheme = await page.locator('meta[name="color-scheme"]').getAttribute('content');
		expect(updatedScheme).not.toBe(initialScheme);
		await expect
			.poll(async () => scoreSvg.locator('path').first().getAttribute('stroke'))
			.not.toBe(initialSvgStroke);

		// Verificamos tamaño amplio (compases altos en píxeles reales y ocupando el ancho disponible)
		const svgBox = await scoreSvg.boundingBox();
		expect(svgBox?.width ?? 0).toBeGreaterThan(1100);
		const firstMeasureBox = await scoreSvg.locator('rect.carpincho-measure-hit').first().boundingBox();
		expect(firstMeasureBox?.height ?? 0).toBeGreaterThanOrEqual(120);

		// Verificamos que no se renderiza el conteo tipo "|1 & a |2 & |3 & |4 &" debajo del pentagrama
		await expect(scoreSvg).not.toContainText('|1');
		await expect(scoreSvg).not.toContainText('|2');

		// Verificamos que el compás activo tiene solo borde (sin fondo relleno)
		const activeHitStyle = await scoreSvg
			.locator('rect.carpincho-measure-hit.is-active-measure')
			.first()
			.evaluate((el) => {
				const s = getComputedStyle(el);
				return { fill: s.fill, stroke: s.stroke };
			});
		expect(activeHitStyle.fill).toBe('rgba(0, 0, 0, 0)');
		expect(activeHitStyle.stroke).not.toBe('none');

		// Probamos la distribución configurable por separado (ej: 3 columnas x 4 filas)
		await page.locator('#score-cols-select').selectOption('3');
		await page.locator('#score-rows-select').selectOption('4');
		await expect
			.poll(async () => {
				return scoreSvg.locator('rect.carpincho-measure-hit').evaluateAll((rects) => {
					const y1 = Math.round(Number(rects[0]?.getAttribute('y') ?? '0'));
					const y3 = Math.round(Number(rects[2]?.getAttribute('y') ?? '0'));
					const y4 = Math.round(Number(rects[3]?.getAttribute('y') ?? '0'));
					return y1 === y3 && y4 > y3;
				});
			})
			.toBe(true);
		await page.locator('#score-cols-select').selectOption('auto');
		await page.locator('#score-rows-select').selectOption('auto');

		// Reproducción secundaria rápida desde el compás 1 y detención limpia
		await sectionsNav.getByRole('button', { name: 'Intro' }).click();
		await page.getByRole('button', { name: 'Reproducir' }).click();
		await expect(page.getByText('Reproduciendo', { exact: true })).toBeVisible();
		await page.waitForTimeout(450);
		await page.getByRole('button', { name: 'Detener y volver al inicio' }).click();
		await expect(page.getByText('Detenido', { exact: true })).toBeVisible();
		await expect(page.getByText('Compás 1 / 94')).toBeVisible();

		expect(pageErrors).toEqual([]);
	});

	test('gestiona biblioteca local, importa .musicxml/.mxl, asocia audio real, sincroniza cursor tras recargar y elimina con confirmación', async ({
		page,
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		await page.goto('/#/biblioteca');
		await expect(page.getByRole('heading', { name: 'Biblioteca de partituras' })).toBeVisible();

		const songList = page.locator('ul[aria-label="Lista de canciones"]');
		await expect(songList).toContainText('Just Give Me A Reason');

		// 1. Probamos manejo de archivo corrupto dentro del modal nativo <dialog>
		await page.getByRole('button', { name: '+ Importar partitura' }).click();
		const importDialog = page.locator('dialog[open]');
		await expect(importDialog).toBeVisible();

		await importDialog.locator('#score-file-input').setInputFiles({
			name: 'archivo-roto.musicxml',
			mimeType: 'application/xml',
			buffer: Buffer.from('esto no es xml valido', 'utf8'),
		});
		await importDialog.getByRole('button', { name: 'Importar' }).click();
		await expect(importDialog.getByRole('alert')).toBeVisible();

		// 2. Importamos una partitura .musicxml válida
		const xmlBuffer = Buffer.from(createSampleMusicXml('Demo Rock Carpincho', 120, 4), 'utf8');
		await importDialog.locator('#score-file-input').setInputFiles({
			name: 'demo-rock.musicxml',
			mimeType: 'application/xml',
			buffer: xmlBuffer,
		});
		await importDialog.getByRole('button', { name: 'Importar' }).click();
		await expect(songList).toContainText('Demo Rock Carpincho');

		// 3. Importamos una partitura comprimida .mxl válida
		const mxlBuffer = await createSampleMxlBuffer('Zamba de Prueba');
		await page.getByRole('button', { name: '+ Importar partitura' }).click();
		await importDialog.locator('#score-file-input').setInputFiles({
			name: 'zamba-prueba.mxl',
			mimeType: 'application/zip',
			buffer: mxlBuffer,
		});
		await importDialog.getByRole('button', { name: 'Importar' }).click();
		await expect(songList).toContainText('Zamba de Prueba');

		// 4. Buscador de biblioteca
		const searchInput = page.locator('#library-search');
		await searchInput.fill('Demo Rock');
		await expect(songList.locator('li')).toHaveCount(1);
		await expect(songList).toContainText('Demo Rock Carpincho');
		await searchInput.fill('');
		await expect(songList.locator('li')).toHaveCount(3);

		// 5. Edición de metadatos en <dialog>
		const demoRow = songList.locator('li', { hasText: 'Demo Rock Carpincho' });
		await demoRow.getByRole('button', { name: 'Editar', exact: true }).click();
		const metaDialog = page.locator('dialog[open]');
		await metaDialog.getByLabel('Título', { exact: true }).fill('Demo Rock Editado');
		await metaDialog.getByLabel('Artista / Compositor').fill('Banda Carpincho');
		await metaDialog.getByRole('button', { name: 'Guardar cambios' }).click();

		const editedRow = songList.locator('li', { hasText: 'Demo Rock Editado' });
		await expect(editedRow).toContainText('Banda Carpincho');

		// 6. Asociación de audio real (.wav válido de 4s) usando selector de archivos
		const wavBuffer = createValidWavBuffer(4, 22050);
		const [fileChooser] = await Promise.all([
			page.waitForEvent('filechooser'),
			editedRow.getByRole('button', { name: 'Asociar audio' }).click(),
		]);
		await fileChooser.setFiles({
			name: 'demo-pista.wav',
			mimeType: 'audio/wav',
			buffer: wavBuffer,
		});
		await expect(editedRow).toContainText('Audio real: demo-pista.wav');

		// 7. Recarga completa del navegador: todo debe persistir en SQLite local (server.py)
		await page.reload();
		const persistedRow = page.locator('ul[aria-label="Lista de canciones"] li', {
			hasText: 'Demo Rock Editado',
		});
		await expect(persistedRow).toBeVisible();
		await expect(persistedRow).toContainText('Audio real: demo-pista.wav');
		await expect(
			page.locator('ul[aria-label="Lista de canciones"] li', { hasText: 'Zamba de Prueba' })
		).toBeVisible();

		// 8. Abrimos la canción en el visor y probamos audio real + forma de onda + cursor + calibración
		await persistedRow.getByRole('button', { name: 'Abrir en visor' }).click();
		await expect(page.getByRole('heading', { name: 'Demo Rock Editado' })).toBeVisible();
		await expect(page.getByText('Audio real: demo-pista.wav')).toBeVisible();

		const viewerSvg = page.locator('#continuous-score-region .osmd-score-container svg').first();
		await expect(viewerSvg.locator('rect.carpincho-measure-hit')).toHaveCount(4, { timeout: 20000 });
		// Confirmamos que las partituras importadas con letra real sí conservan y muestran sus letras
		await expect(viewerSvg).toContainText('Carpincho');

		// Verificamos el control rápido de offset de inicio directamente en la barra de audio
		const quickOffsetInput = page.locator('#audio-bar-offset-input');
		await expect(quickOffsetInput).toBeVisible();
		await quickOffsetInput.fill('0.25');
		await quickOffsetInput.dispatchEvent('input');

		// Abrimos panel de calibración manual y comprobamos que refleja el mismo offset
		await page.getByRole('button', { name: 'Calibrar sincronización' }).click();
		const offsetInput = page.locator('#sync-offset-input');
		await expect(offsetInput).toBeVisible();
		await expect(offsetInput).toHaveValue('0.25');

		// Confirmamos que WaveSurfer montó la forma de onda interactiva
		await expect(page.locator('[aria-label="Forma de onda interactiva del audio"] canvas').first()).toBeVisible({
			timeout: 15000,
		});

		// Leemos coordenada inicial del cursor antes de reproducir el audio real
		const cursorLine = viewerSvg.locator('line.carpincho-playback-cursor');
		const initialCursorX = Number(await cursorLine.getAttribute('x1'));

		await page.getByRole('button', { name: 'Reproducir' }).click();
		await expect(
			page.getByText('Intro audio...', { exact: true }).or(page.getByText('Reproduciendo', { exact: true }))
		).toBeVisible();

		// Esperamos ~1.6 segundos para que el audio real avance y mueva tanto el tiempo como el cursor en la partitura
		await page.waitForTimeout(1600);
		await expect(page.getByText('Reproduciendo', { exact: true })).toBeVisible();
		await expect(page.getByText(/0:0[1-4]\s*\/\s*0:04/)).toBeVisible();
		const movedCursorX = Number(await cursorLine.getAttribute('x1'));
		expect(movedCursorX).not.toBe(initialCursorX);

		await page.getByRole('button', { name: 'Pausar' }).click();

		// Guardamos marcador de calibración manual en el instante actual del audio
		await page.locator('#sync-anchor-measure-input').fill('2');
		await page.getByRole('button', { name: 'Fijar compás' }).click();
		await expect(page.getByText('Marcadores guardados (clic para ir):')).toBeVisible();

		// 9. Volvemos a Biblioteca y eliminamos las 2 canciones de prueba con confirmación explícita
		await page.getByRole('link', { name: /Biblioteca/ }).click();
		const listAfterPlay = page.locator('ul[aria-label="Lista de canciones"]');

		await listAfterPlay
			.locator('li', { hasText: 'Demo Rock Editado' })
			.getByRole('button', { name: 'Eliminar' })
			.click();
		await page.locator('dialog[open]').getByRole('button', { name: 'Sí, eliminar' }).click();
		await expect(listAfterPlay.locator('li', { hasText: 'Demo Rock Editado' })).toHaveCount(0);

		await listAfterPlay
			.locator('li', { hasText: 'Zamba de Prueba' })
			.getByRole('button', { name: 'Eliminar' })
			.click();
		await page.locator('dialog[open]').getByRole('button', { name: 'Sí, eliminar' }).click();
		await expect(listAfterPlay.locator('li')).toHaveCount(1);

		await page.reload();
		await expect(page.locator('ul[aria-label="Lista de canciones"] li')).toHaveCount(1);
		await expect(page.locator('ul[aria-label="Lista de canciones"]')).toContainText('Just Give Me A Reason');

		expect(pageErrors).toEqual([]);
	});

	test('muestra estado 404 en /visor/:id inexistente y permite favoritos, colecciones y respaldo .zip', async ({
		page,
	}) => {
		const pageErrors: string[] = [];
		page.on('pageerror', (err) => pageErrors.push(err.message));

		// 1. Ruta inexistente en visor
		await page.goto('/#/visor/obra-que-no-existe');
		await expect(page.getByText('No encontramos esa partitura en tu biblioteca')).toBeVisible();
		await page.getByRole('link', { name: 'Volver a la biblioteca' }).click();
		await expect(page.getByRole('heading', { name: 'Biblioteca de partituras' })).toBeVisible();

		// 2. Favorito, filtro y colección
		const songRow = page.locator('ul[aria-label="Lista de canciones"] li', {
			hasText: 'Just Give Me A Reason',
		});
		await songRow.getByRole('button', { name: /Marcar .* como favorita/ }).click();
		await page.getByRole('button', { name: '★ Favoritas' }).click();
		await expect(songRow).toBeVisible();

		await page.getByLabel('Nombre de nueva colección').fill('Setlist Test');
		await page.getByRole('button', { name: '+ Crear' }).click();
		await expect(page.getByRole('button', { name: 'Setlist Test' })).toBeVisible();

		// 3. Exportación de respaldo .zip
		const [download] = await Promise.all([
			page.waitForEvent('download'),
			page.getByRole('button', { name: 'Exportar respaldo' }).click(),
		]);
		expect(download.suggestedFilename()).toMatch(/^carpincho-biblioteca-.*\.zip$/);

		expect(pageErrors).toEqual([]);
	});
});
