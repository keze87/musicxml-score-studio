/**
 * Adaptador de renderizado musical sobre OpenSheetMusicDisplay (OSMD / VexFlow SVG).
 * Dibuja partituras reales en sistemas horizontales continuos, soporta notación de percusión
 * de 5 líneas con cabezas especiales, superpone áreas interactivas por compás,
 * anima el cursor musical continuo y resalta las notas activas.
 */
import { OpenSheetMusicDisplay, type GraphicalMeasure } from 'opensheetmusicdisplay';
import type { ScoreGridLayout } from '@/app/stores/useViewerStore';

const SVG_NS = 'http://www.w3.org/2000/svg';
const UNIT_IN_PIXELS = 10;
// Factor de escala visual base para que los compases se lean grandes y altos al 100% de zoom
const BASE_ENGRAVING_SCALE = 1.6;

interface VexStaveLike {
	getX(): number;
	getWidth(): number;
	getNoteStartX(): number;
	getNoteEndX(): number;
	getYForLine(line: number): number;
}

interface StaffEntryAnchor {
	fraction: number;
	x: number;
	noteElements: SVGGElement[];
}

export interface MeasureNumberMappingEntry {
	measureNumber: number;
	xmlMeasureNumber: number;
	osmdMeasureNumber: number;
}

interface MeasureGeometry {
	measureNumber: number;
	xmlMeasureNumber: number;
	osmdMeasureNumber: number;
	x: number;
	y: number;
	width: number;
	height: number;
	noteStartX: number;
	noteEndX: number;
	hitRect: SVGRectElement;
	anchors: StaffEntryAnchor[];
}

export interface OsmdThemeColors {
	musicColor: string;
	labelColor: string;
	staffLineColor: string;
}

export interface OsmdRendererCallbacks {
	onMeasureClick?: (measureNumber: number) => void;
	onRenderError?: (message: string) => void;
}

export class OsmdScoreRenderer {
	private container: HTMLElement;
	private osmd: OpenSheetMusicDisplay;
	private callbacks: OsmdRendererCallbacks;
	private zoom = 1.0;
	private gridLayout: ScoreGridLayout = { cols: null, rows: null };
	private originalSystemBreaks: boolean[] = [];
	private measureGeometries = new Map<number, MeasureGeometry>();
	private interactiveLayer: SVGGElement | null = null;
	private cursorLine: SVGLineElement | null = null;
	private activeMeasureNumber: number | null = null;
	private activeNoteElements: SVGGElement[] = [];
	private resizeObserver: ResizeObserver | null = null;
	private resizeDebounceId: number | null = null;
	private lastRenderedWidth = 0;
	private isLoaded = false;
	private disposed = false;

	constructor(container: HTMLElement, callbacks: OsmdRendererCallbacks = {}, theme?: OsmdThemeColors) {
		this.container = container;
		this.callbacks = callbacks;

		this.osmd = new OpenSheetMusicDisplay(container, {
			backend: 'svg',
			autoResize: false,
			drawingParameters: 'default',
			drawTitle: false,
			drawSubtitle: false,
			drawComposer: false,
			drawLyricist: false,
			drawMeasureNumbers: true,
			measureNumberInterval: 1,
			drawPartNames: true,
			drawPartAbbreviations: true,
			drawTimeSignatures: true,
			drawMetronomeMarks: true,
			drawLyrics: true,
			disableCursor: true,
			pageFormat: 'Endless',
			newSystemFromXML: true,
			autoGenerateMultipleRestMeasuresFromRestMeasures: false,
			percussionOneLineCutoff: 0,
			percussionForceVoicesOneLineCutoff: 0,
			spacingFactorSoftmax: 6,
			defaultColorMusic: theme?.musicColor ?? '#14110e',
			defaultColorRest: theme?.musicColor ?? '#14110e',
			defaultColorLabel: theme?.labelColor ?? '#14110e',
			defaultColorTitle: theme?.labelColor ?? '#14110e',
		});

		this.applyLayoutRules(this.zoom * BASE_ENGRAVING_SCALE);
		if (theme) {
			this.applyEngravingTheme(theme);
		}
		this.setupResizeObserver();
	}

	private applyLayoutRules(effectiveScale: number): void {
		const rules = this.osmd.EngravingRules;
		rules.CompactMode = false;
		rules.NewSystemAtXMLNewSystemAttribute = true;
		rules.PageLeftMargin = 1.0;
		rules.PageRightMargin = 1.0;
		rules.SystemLeftMargin = 0.2;
		rules.SystemRightMargin = 0.2;
		rules.StaffDistance = 8;
		rules.BetweenStaffDistance = 6;

		if (this.gridLayout.rows && typeof window !== 'undefined') {
			const rect = this.container.getBoundingClientRect();
			const top = rect.top > 0 && rect.top < window.innerHeight * 0.7 ? rect.top : 240;
			const visibleHeight = Math.max(360, window.innerHeight - top - 24);
			const targetRowPx = visibleHeight / this.gridLayout.rows;
			const desiredUnits = targetRowPx / Math.max(0.5, UNIT_IN_PIXELS * effectiveScale);
			rules.MinimumDistanceBetweenSystems = Math.max(5, Number((desiredUnits - 3.5).toFixed(1)));
			rules.MinSkyBottomDistBetweenSystems = Math.max(3, Number((desiredUnits - 5.0).toFixed(1)));
		} else {
			rules.MinimumDistanceBetweenSystems = 7;
			rules.MinSkyBottomDistBetweenSystems = 4;
		}
	}

	private applySystemBreaks(): void {
		const sourceMeasures = this.osmd.Sheet?.SourceMeasures ?? [];
		if (sourceMeasures.length === 0) return;

		if (this.originalSystemBreaks.length !== sourceMeasures.length) {
			this.originalSystemBreaks = sourceMeasures.map((m) => Boolean(m.printNewSystemXml));
		}

		const cols = this.gridLayout.cols;
		for (let i = 0; i < sourceMeasures.length; i++) {
			const sm = sourceMeasures[i];
			if (!sm) continue;
			if (cols && cols > 0) {
				sm.printNewSystemXml = i > 0 && i % cols === 0;
			} else {
				sm.printNewSystemXml = this.originalSystemBreaks[i] ?? false;
			}
		}
	}

	private applyEngravingTheme(theme: OsmdThemeColors): void {
		const rules = this.osmd.EngravingRules;
		rules.applyDefaultColorMusic(theme.musicColor);
		rules.DefaultColorRest = theme.musicColor;
		rules.DefaultColorLabel = theme.labelColor;
		rules.DefaultColorLyrics = theme.labelColor;
		rules.DefaultColorTitle = theme.labelColor;
		rules.StaffLineColor = theme.staffLineColor;
		rules.LedgerLineColorDefault = theme.staffLineColor;
	}

	private setupResizeObserver(): void {
		if (typeof ResizeObserver === 'undefined') return;
		this.lastRenderedWidth = this.container.clientWidth;

		this.resizeObserver = new ResizeObserver((entries) => {
			if (this.disposed || !this.isLoaded) return;
			const entry = entries[0];
			const nextWidth = Math.round(entry?.contentRect.width ?? this.container.clientWidth);
			if (nextWidth > 120 && Math.abs(nextWidth - this.lastRenderedWidth) > 24) {
				if (this.resizeDebounceId !== null) {
					window.clearTimeout(this.resizeDebounceId);
				}
				this.resizeDebounceId = window.setTimeout(() => {
					this.resizeDebounceId = null;
					if (!this.disposed && this.isLoaded) {
						this.rerenderKeepingPosition();
					}
				}, 180);
			}
		});

		this.resizeObserver.observe(this.container);
	}

	async loadXml(xmlContent: string): Promise<void> {
		if (this.disposed) return;
		try {
			await this.osmd.load(xmlContent);
			this.originalSystemBreaks = [];
			this.isLoaded = true;
			this.renderNow();
		} catch (error) {
			const msg =
				error instanceof Error
					? `No pudimos renderizar esta partitura en notación: ${error.message}`
					: 'Error inesperado al renderizar la partitura.';
			this.callbacks.onRenderError?.(msg);
			throw error;
		}
	}

	setThemeColors(theme: OsmdThemeColors): void {
		if (this.disposed) return;
		this.osmd.setOptions({
			defaultColorMusic: theme.musicColor,
			defaultColorRest: theme.musicColor,
			defaultColorLabel: theme.labelColor,
			defaultColorTitle: theme.labelColor,
		});
		this.applyEngravingTheme(theme);
		if (this.isLoaded) {
			this.rerenderKeepingPosition();
		}
	}

	setZoom(nextZoom: number): void {
		const clamped = Math.max(0.6, Math.min(1.8, Number(nextZoom.toFixed(2))));
		if (Math.abs(clamped - this.zoom) < 0.01) return;
		this.zoom = clamped;
		if (this.isLoaded && !this.disposed) {
			this.rerenderKeepingPosition();
		}
	}

	setGridLayout(layout: ScoreGridLayout): void {
		if (this.gridLayout.cols === layout.cols && this.gridLayout.rows === layout.rows) return;
		this.gridLayout = { ...layout };
		if (this.isLoaded && !this.disposed) {
			this.rerenderKeepingPosition();
		}
	}

	getZoom(): number {
		return this.zoom;
	}

	private rerenderKeepingPosition(): void {
		const currentMeasure = this.activeMeasureNumber;
		this.activeMeasureNumber = null;
		this.renderNow();
		if (currentMeasure !== null) {
			this.updateCursor(currentMeasure, 0, false);
		}
	}

	private renderNow(): void {
		if (this.disposed || !this.isLoaded) return;

		this.applySystemBreaks();
		let effectiveScale = this.zoom * BASE_ENGRAVING_SCALE;
		const cols = this.gridLayout.cols;
		const totalMeasures = this.osmd.Sheet?.SourceMeasures?.length ?? 0;

		for (let attempt = 0; attempt < 4; attempt++) {
			this.applyLayoutRules(effectiveScale);
			this.osmd.zoom = effectiveScale;
			this.osmd.render();

			if (!cols || totalMeasures === 0) break;

			const expectedSystems = Math.ceil(totalMeasures / cols);
			const renderedSystems = this.osmd.GraphicSheet?.MusicPages?.[0]?.MusicSystems?.length ?? expectedSystems;
			// Si OSMD partió alguna fila por falta de ancho horizontal, reducimos levemente la escala para mantener cols exactos
			if (renderedSystems <= expectedSystems) break;
			effectiveScale = Number((effectiveScale * 0.88).toFixed(3));
		}

		this.lastRenderedWidth = this.container.clientWidth;
		this.buildInteractiveOverlay();
	}

	private buildInteractiveOverlay(): void {
		this.measureGeometries.clear();
		this.activeNoteElements = [];
		this.interactiveLayer = null;
		this.cursorLine = null;

		const svg = this.container.querySelector('svg');
		if (!svg) return;

		const layer = document.createElementNS(SVG_NS, 'g');
		layer.setAttribute('class', 'carpincho-interactive-layer');

		const graphicSheet = this.osmd.GraphicSheet;
		const measureList = graphicSheet?.MeasureList ?? [];

		for (let idx = 0; idx < measureList.length; idx++) {
			const staffMeasures = measureList[idx] ?? [];
			const validMeasures = staffMeasures.filter((gm): gm is GraphicalMeasure => Boolean(gm));
			const topMeasure = validMeasures[0];
			const bottomMeasure = validMeasures[validMeasures.length - 1];
			if (!topMeasure || !bottomMeasure) continue;

			const measureNumber = idx + 1;
			const osmdMeasureNumber = topMeasure.MeasureNumber;
			const sourceMeasure = topMeasure.parentSourceMeasure;
			const sourceMeasureWithXml = sourceMeasure as unknown as {
				MeasureNumberXML?: number;
				MeasureNumberPrinted?: number;
			};
			const xmlMeasureNumber =
				typeof sourceMeasureWithXml?.MeasureNumberXML === 'number'
					? sourceMeasureWithXml.MeasureNumberXML
					: typeof sourceMeasureWithXml?.MeasureNumberPrinted === 'number'
						? sourceMeasureWithXml.MeasureNumberPrinted
						: osmdMeasureNumber;
			const topStave = (topMeasure as unknown as { stave?: VexStaveLike }).stave;
			const bottomStave = (bottomMeasure as unknown as { stave?: VexStaveLike }).stave;

			let x: number;
			let width: number;
			let y: number;
			let height: number;
			let noteStartX: number;
			let noteEndX: number;

			if (topStave && bottomStave) {
				x = topStave.getX();
				width = Math.max(12, topStave.getWidth());
				const topY = topStave.getYForLine(0) - 24;
				const bottomY = bottomStave.getYForLine(4) + 24;
				y = topY;
				height = Math.max(48, bottomY - topY);
				noteStartX = Math.max(x + 4, topStave.getNoteStartX());
				noteEndX = Math.max(noteStartX + 6, topStave.getNoteEndX());
			} else {
				const topShape = topMeasure.PositionAndShape;
				const bottomShape = bottomMeasure.PositionAndShape;
				x = topShape.AbsolutePosition.x * UNIT_IN_PIXELS;
				width = Math.max(12, topShape.Size.width * UNIT_IN_PIXELS);
				y = topShape.AbsolutePosition.y * UNIT_IN_PIXELS - 14;
				const bottomEnd =
					(bottomShape.AbsolutePosition.y + Math.max(4, bottomShape.Size.height)) * UNIT_IN_PIXELS + 14;
				height = Math.max(36, bottomEnd - y);
				noteStartX = x + Math.max(6, topMeasure.beginInstructionsWidth * UNIT_IN_PIXELS);
				noteEndX = x + width - Math.max(4, topMeasure.endInstructionsWidth * UNIT_IN_PIXELS);
			}

			// Recolectamos puntos rítmicos reales dentro del compás para interpolación precisa del cursor
			const anchorsByFraction = new Map<number, StaffEntryAnchor>();
			const ts = sourceMeasure?.ActiveTimeSignature;
			const measureWholeLength = sourceMeasure?.Duration?.RealValue || (ts ? ts.RealValue : 1);

			for (const gm of validMeasures) {
				for (const staffEntry of gm.staffEntries ?? []) {
					const relReal = staffEntry.relInMeasureTimestamp?.RealValue ?? 0;
					const fraction = Math.max(0, Math.min(0.999, relReal / Math.max(0.01, measureWholeLength)));
					const key = Math.round(fraction * 64) / 64;
					const entryX = staffEntry.PositionAndShape.AbsolutePosition.x * UNIT_IN_PIXELS;

					let anchor = anchorsByFraction.get(key);
					if (!anchor) {
						anchor = {
							fraction,
							x: Math.max(noteStartX, Math.min(noteEndX, entryX)),
							noteElements: [],
						};
						anchorsByFraction.set(key, anchor);
					}

					for (const gve of staffEntry.graphicalVoiceEntries ?? []) {
						for (const gNote of gve.notes ?? []) {
							if (gNote.sourceNote?.isRest?.()) continue;
							const getEl = (gNote as unknown as { getSVGGElement?: () => SVGGElement | undefined })
								.getSVGGElement;
							const svgNoteEl = typeof getEl === 'function' ? getEl.call(gNote) : undefined;
							if (svgNoteEl) {
								anchor.noteElements.push(svgNoteEl);
							}
						}
					}
				}
			}

			const hitRect = document.createElementNS(SVG_NS, 'rect');
			hitRect.setAttribute('class', 'carpincho-measure-hit');
			hitRect.setAttribute('data-measure-number', String(measureNumber));
			hitRect.setAttribute('data-xml-measure-number', String(xmlMeasureNumber));
			hitRect.setAttribute('data-osmd-measure-number', String(osmdMeasureNumber));
			hitRect.setAttribute('x', x.toFixed(1));
			hitRect.setAttribute('y', y.toFixed(1));
			hitRect.setAttribute('width', width.toFixed(1));
			hitRect.setAttribute('height', height.toFixed(1));
			hitRect.setAttribute('rx', '4');
			hitRect.setAttribute('tabindex', measureNumber === 1 ? '0' : '-1');
			hitRect.setAttribute('role', 'button');
			hitRect.setAttribute(
				'aria-label',
				xmlMeasureNumber !== measureNumber
					? `Saltar al compás ${measureNumber} (compás ${xmlMeasureNumber} en partitura)`
					: `Saltar al compás ${measureNumber}`
			);

			hitRect.addEventListener('click', () => {
				this.callbacks.onMeasureClick?.(measureNumber);
			});
			hitRect.addEventListener('keydown', (e: KeyboardEvent) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					this.callbacks.onMeasureClick?.(measureNumber);
					return;
				}
				const total = this.measureGeometries.size;
				if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
					e.preventDefault();
					this.focusMeasureHit(Math.min(total, measureNumber + 1));
				} else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
					e.preventDefault();
					this.focusMeasureHit(Math.max(1, measureNumber - 1));
				} else if (e.key === 'Home') {
					e.preventDefault();
					this.focusMeasureHit(1);
				} else if (e.key === 'End') {
					e.preventDefault();
					this.focusMeasureHit(total);
				}
			});

			layer.appendChild(hitRect);

			const sortedAnchors = Array.from(anchorsByFraction.values()).sort((a, b) => a.fraction - b.fraction);
			this.measureGeometries.set(measureNumber, {
				measureNumber,
				xmlMeasureNumber,
				osmdMeasureNumber,
				x,
				y,
				width,
				height,
				noteStartX,
				noteEndX,
				hitRect,
				anchors: sortedAnchors,
			});
		}

		const cursor = document.createElementNS(SVG_NS, 'line');
		cursor.setAttribute('class', 'carpincho-playback-cursor');
		cursor.setAttribute('x1', '0');
		cursor.setAttribute('x2', '0');
		cursor.setAttribute('y1', '0');
		cursor.setAttribute('y2', '0');
		cursor.style.display = 'none';
		layer.appendChild(cursor);

		svg.appendChild(layer);
		this.interactiveLayer = layer;
		this.cursorLine = cursor;
	}

	private focusMeasureHit(targetMeasure: number): void {
		const target = this.measureGeometries.get(targetMeasure);
		if (!target) return;
		for (const geom of this.measureGeometries.values()) {
			geom.hitRect.setAttribute('tabindex', geom.measureNumber === targetMeasure ? '0' : '-1');
		}
		target.hitRect.focus();
	}

	private clearActiveNotes(): void {
		for (const el of this.activeNoteElements) {
			el.classList.remove('carpincho-active-note');
		}
		this.activeNoteElements = [];
	}

	/**
	 * Posiciona el cursor musical dentro del compás indicado, resalta el compás y las notas activas,
	 * y desplaza la vista al sistema actual cuando autoScroll está habilitado.
	 */
	updateCursor(measureNumber: number, fractionInMeasure: number, autoScroll: boolean): void {
		if (this.disposed) return;

		const geom = this.measureGeometries.get(measureNumber);
		if (!geom || !this.cursorLine) return;

		if (this.activeMeasureNumber !== measureNumber) {
			if (this.activeMeasureNumber !== null) {
				const prev = this.measureGeometries.get(this.activeMeasureNumber);
				prev?.hitRect.classList.remove('is-active-measure');
			}
			geom.hitRect.classList.add('is-active-measure');
			this.activeMeasureNumber = measureNumber;

			if (
				autoScroll &&
				typeof geom.hitRect.scrollIntoView === 'function' &&
				this.isElementOutsideViewport(geom.hitRect)
			) {
				// Alineamos arriba para priorizar la lectura de los compases que vienen
				geom.hitRect.scrollIntoView({ behavior: 'smooth', block: 'start', inline: 'nearest' });
			}
		}

		const x = this.interpolateCursorX(geom, fractionInMeasure);
		this.cursorLine.style.display = '';
		this.cursorLine.setAttribute('x1', x.toFixed(1));
		this.cursorLine.setAttribute('x2', x.toFixed(1));
		this.cursorLine.setAttribute('y1', (geom.y + 4).toFixed(1));
		this.cursorLine.setAttribute('y2', (geom.y + geom.height - 4).toFixed(1));

		// Resaltamos el grupo de notas más cercano al instante musical actual
		this.clearActiveNotes();
		if (geom.anchors.length > 0) {
			let bestAnchor: StaffEntryAnchor | null = null;
			let bestDist = Infinity;
			for (const anchor of geom.anchors) {
				const dist = Math.abs(anchor.fraction - fractionInMeasure);
				if (dist < bestDist) {
					bestDist = dist;
					bestAnchor = anchor;
				}
			}
			if (bestAnchor && bestDist <= 0.12) {
				for (const noteEl of bestAnchor.noteElements) {
					noteEl.classList.add('carpincho-active-note');
					this.activeNoteElements.push(noteEl);
				}
			}
		}
	}

	private interpolateCursorX(geom: MeasureGeometry, fractionInMeasure: number): number {
		const f = Math.max(0, Math.min(1, fractionInMeasure));
		const anchors = geom.anchors;
		if (anchors.length === 0) {
			return geom.noteStartX + f * Math.max(10, geom.noteEndX - geom.noteStartX);
		}

		// Construimos tramos [noteStartX .. anclas .. noteEndX] para que el cursor siga el espaciado rítmico real
		const points: Array<{ fraction: number; x: number }> = [];
		const first = anchors[0]!;
		if (first.fraction > 0.01) {
			points.push({ fraction: 0, x: geom.noteStartX });
		}
		for (const a of anchors) {
			points.push({ fraction: a.fraction, x: a.x });
		}
		points.push({ fraction: 1, x: geom.noteEndX });

		for (let i = 0; i < points.length - 1; i++) {
			const p0 = points[i]!;
			const p1 = points[i + 1]!;
			if (f <= p1.fraction) {
				const span = Math.max(1e-6, p1.fraction - p0.fraction);
				const t = Math.max(0, Math.min(1, (f - p0.fraction) / span));
				return p0.x + t * (p1.x - p0.x);
			}
		}

		return geom.noteEndX;
	}

	getRenderedMeasureCount(): number {
		return this.measureGeometries.size;
	}

	getMeasureNumberMap(): MeasureNumberMappingEntry[] {
		return Array.from(this.measureGeometries.values()).map((geom) => ({
			measureNumber: geom.measureNumber,
			xmlMeasureNumber: geom.xmlMeasureNumber,
			osmdMeasureNumber: geom.osmdMeasureNumber,
		}));
	}

	private isElementOutsideViewport(el: Element): boolean {
		if (typeof el.getBoundingClientRect !== 'function' || typeof window === 'undefined') {
			return false;
		}
		const rect = el.getBoundingClientRect();
		const viewportHeight = window.innerHeight || document.documentElement.clientHeight;
		const viewportWidth = window.innerWidth || document.documentElement.clientWidth;
		const verticalMargin = 24;
		return (
			rect.top < verticalMargin ||
			rect.bottom > viewportHeight - verticalMargin ||
			rect.left < 0 ||
			rect.right > viewportWidth
		);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		if (this.resizeDebounceId !== null) {
			window.clearTimeout(this.resizeDebounceId);
			this.resizeDebounceId = null;
		}
		if (this.resizeObserver) {
			this.resizeObserver.disconnect();
			this.resizeObserver = null;
		}
		this.clearActiveNotes();
		this.measureGeometries.clear();
		if (this.interactiveLayer) {
			this.interactiveLayer.remove();
			this.interactiveLayer = null;
		}
		this.cursorLine = null;
		this.osmd.clear();
		this.container.innerHTML = '';
	}
}
