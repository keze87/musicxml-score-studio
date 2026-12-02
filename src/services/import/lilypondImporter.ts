/**
 * Conversor de partituras LilyPond (.ly) a MusicXML 4.0.
 *
 * Uso:
 *   import { convertLilypondToMusicXml } from './lilypondImporter';
 *   const xml = convertLilypondToMusicXml(lyText, 'just_give_me_a_reason.ly');
 *
 * Soporta `\header`, `\score` (`\new DrumStaff`, `\new Staff`, `\new DrumVoice`, `\new Voice`),
 * `\drummode`, variables musicales, funciones `define-music-function`, `\repeat volta/unfold`,
 * silencios multicompás (`R1*N`), acordes (`<sn hh>8`), `\tempo`, `\time` y `\mark`.
 */

const DIVISIONS_PER_QUARTER = 24;
export const MAX_LILYPOND_INPUT_BYTES = 5 * 1024 * 1024;

interface DrumDisplaySpec {
	step: string;
	octave: number;
	notehead?: 'x' | 'circle-x' | 'triangle';
}

const LY_DRUM_MAP: Record<string, DrumDisplaySpec> = {
	bd: { step: 'F', octave: 4 },
	bassdrum: { step: 'F', octave: 4 },
	bda: { step: 'F', octave: 4 },
	sn: { step: 'C', octave: 5 },
	snare: { step: 'C', octave: 5 },
	sna: { step: 'C', octave: 5 },
	sne: { step: 'C', octave: 5 },
	ss: { step: 'C', octave: 5, notehead: 'x' },
	sidestick: { step: 'C', octave: 5, notehead: 'x' },
	rim: { step: 'C', octave: 5, notehead: 'x' },
	hh: { step: 'G', octave: 5, notehead: 'x' },
	hihat: { step: 'G', octave: 5, notehead: 'x' },
	hhc: { step: 'G', octave: 5, notehead: 'x' },
	closedhihat: { step: 'G', octave: 5, notehead: 'x' },
	hho: { step: 'G', octave: 5, notehead: 'circle-x' },
	openhihat: { step: 'G', octave: 5, notehead: 'circle-x' },
	hhp: { step: 'D', octave: 4, notehead: 'x' },
	pedalhihat: { step: 'D', octave: 4, notehead: 'x' },
	tomh: { step: 'E', octave: 5 },
	highmidtom: { step: 'E', octave: 5 },
	tommh: { step: 'E', octave: 5 },
	tomm: { step: 'D', octave: 5 },
	lowmidtom: { step: 'D', octave: 5 },
	tomml: { step: 'D', octave: 5 },
	toml: { step: 'A', octave: 4 },
	lowtom: { step: 'A', octave: 4 },
	tomfh: { step: 'A', octave: 4 },
	tomfl: { step: 'A', octave: 4 },
	cymc: { step: 'A', octave: 5, notehead: 'x' },
	crashcymbal: { step: 'A', octave: 5, notehead: 'x' },
	cymca: { step: 'A', octave: 5, notehead: 'x' },
	cymr: { step: 'F', octave: 5, notehead: 'x' },
	ridecymbal: { step: 'F', octave: 5, notehead: 'x' },
	rb: { step: 'F', octave: 5, notehead: 'x' },
	ridebell: { step: 'F', octave: 5, notehead: 'x' },
	cyms: { step: 'A', octave: 5, notehead: 'x' },
	cymch: { step: 'A', octave: 5, notehead: 'x' },
	cb: { step: 'G', octave: 5, notehead: 'triangle' },
	cowbell: { step: 'G', octave: 5, notehead: 'triangle' },
};

const TYPE_NAME_BY_DENOM: Record<number, string> = {
	1: 'whole',
	2: 'half',
	4: 'quarter',
	8: 'eighth',
	16: '16th',
	32: '32nd',
	64: '64th',
};

interface LyMusicFunction {
	params: string[];
	body: string;
}

interface LyHeader {
	title: string;
	subtitle: string;
	composer: string;
	instrument: string;
}

interface ParsedDuration {
	divisions: number;
	typeName: string;
	dots: number;
	multiplier: number;
}

interface MeasureEvent {
	kind: 'note' | 'rest' | 'measure-rest';
	duration: number;
	typeName: string | null;
	dots: number;
	pitches: string[];
	stem?: 'up' | 'down';
}

interface ParsedMeasure {
	beats?: number;
	beatType?: number;
	tempo?: number;
	rehearsal?: string;
	events: MeasureEvent[];
}

function escapeXml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&apos;');
}

function inferTitleFromFileName(fileName: string): { title: string; artist: string } {
	const baseName = fileName.replace(/\.[^/.]+$/, '').trim();
	const separatorIndex = baseName.indexOf(' - ');
	if (separatorIndex > 0) {
		const artist = baseName.slice(0, separatorIndex).trim();
		const title = baseName.slice(separatorIndex + 3).trim();
		if (artist && title) {
			return { title, artist };
		}
	}
	return { title: baseName.replace(/_/g, ' ') || 'Sin título', artist: '' };
}

function stripLilypondComments(source: string): string {
	let out = '';
	let i = 0;
	let inString = false;

	while (i < source.length) {
		const ch = source[i]!;
		const next = source[i + 1];

		if (inString) {
			out += ch;
			if (ch === '\\' && next !== undefined) {
				out += next;
				i += 2;
				continue;
			}
			if (ch === '"') {
				inString = false;
			}
			i += 1;
			continue;
		}

		if (ch === '"') {
			inString = true;
			out += ch;
			i += 1;
			continue;
		}

		if (ch === '%' && next === '{') {
			const endBlock = source.indexOf('%}', i + 2);
			if (endBlock === -1) break;
			i = endBlock + 2;
			continue;
		}

		if (ch === '%') {
			const endLine = source.indexOf('\n', i + 1);
			if (endLine === -1) break;
			out += '\n';
			i = endLine + 1;
			continue;
		}

		out += ch;
		i += 1;
	}

	return out;
}

function findMatchingDelimiter(text: string, openIdx: number, openChar: string, closeChar: string): number {
	let depth = 0;
	let i = openIdx;
	let inString = false;

	while (i < text.length) {
		const ch = text[i]!;
		if (inString) {
			if (ch === '\\' && i + 1 < text.length) {
				i += 2;
				continue;
			}
			if (ch === '"') inString = false;
			i += 1;
			continue;
		}
		if (ch === '"') {
			inString = true;
			i += 1;
			continue;
		}
		if (openChar === '<<' && closeChar === '>>') {
			if (text[i] === '<' && text[i + 1] === '<') {
				depth += 1;
				i += 2;
				continue;
			}
			if (text[i] === '>' && text[i + 1] === '>') {
				depth -= 1;
				if (depth === 0) return i;
				i += 2;
				continue;
			}
			i += 1;
			continue;
		}

		if (ch === openChar) depth += 1;
		else if (ch === closeChar) {
			depth -= 1;
			if (depth === 0) return i;
		}
		i += 1;
	}
	return -1;
}

function parseHeaderBlock(source: string): LyHeader {
	const header: LyHeader = { title: '', subtitle: '', composer: '', instrument: '' };
	const match = /\\header\s*\{/.exec(source);
	if (!match) return header;

	const openIdx = match.index + match[0].length - 1;
	const closeIdx = findMatchingDelimiter(source, openIdx, '{', '}');
	if (closeIdx === -1) return header;

	const body = source.slice(openIdx + 1, closeIdx);
	const fieldRegex = /(title|subtitle|composer|arranger|instrument)\s*=\s*"((?:[^"\\]|\\.)*)"/g;
	let fieldMatch: RegExpExecArray | null;
	while ((fieldMatch = fieldRegex.exec(body)) !== null) {
		const key = fieldMatch[1];
		const val = (fieldMatch[2] ?? '').replace(/\\"/g, '"').trim();
		if (key === 'title') header.title = val;
		else if (key === 'subtitle') header.subtitle = val;
		else if (key === 'composer' && !header.composer) header.composer = val;
		else if (key === 'arranger' && !header.composer) header.composer = val;
		else if (key === 'instrument') header.instrument = val;
	}

	return header;
}

function extractDefinitions(source: string): {
	variables: Map<string, string>;
	functions: Map<string, LyMusicFunction>;
	scoreBlock: string | null;
	isPercussion: boolean;
} {
	const variables = new Map<string, string>();
	const functions = new Map<string, LyMusicFunction>();
	let scoreBlock: string | null = null;
	const isPercussion = /\\drummode\b|\\new\s+DrumStaff\b|\\new\s+DrumVoice\b/.test(source);

	let i = 0;
	while (i < source.length) {
		// Saltamos espacios y comentarios
		while (i < source.length && /\s/.test(source[i]!)) i += 1;
		if (i >= source.length) break;

		if (source.startsWith('\\score', i)) {
			const braceIdx = source.indexOf('{', i + 6);
			if (braceIdx !== -1) {
				const closeIdx = findMatchingDelimiter(source, braceIdx, '{', '}');
				if (closeIdx !== -1) {
					scoreBlock = source.slice(braceIdx + 1, closeIdx);
					i = closeIdx + 1;
					continue;
				}
			}
		}

		// Ignoramos bloques \header, \paper, \layout, \version, #( ... )
		if (source[i] === '\\' || source[i] === '#') {
			if (source[i] === '#' && source[i + 1] === '(') {
				const closeParen = findMatchingDelimiter(source, i + 1, '(', ')');
				if (closeParen !== -1) {
					i = closeParen + 1;
					continue;
				}
			}
			const braceIdx = source.indexOf('{', i);
			const nextNewline = source.indexOf('\n', i);
			if (braceIdx !== -1 && (nextNewline === -1 || braceIdx < nextNewline)) {
				const closeIdx = findMatchingDelimiter(source, braceIdx, '{', '}');
				if (closeIdx !== -1) {
					i = closeIdx + 1;
					continue;
				}
			}
			i = nextNewline === -1 ? source.length : nextNewline + 1;
			continue;
		}

		// Asignación de variable o función: nombre = ...
		const assignMatch = /^([A-Za-z_][A-Za-z0-9_-]*)\s*=/.exec(source.slice(i));
		if (assignMatch) {
			const varName = assignMatch[1]!;
			let cursor = i + assignMatch[0].length;
			while (cursor < source.length && /\s/.test(source[cursor]!)) cursor += 1;

			if (source.startsWith('#(define-music-function', cursor)) {
				const closeParen = findMatchingDelimiter(source, cursor + 1, '(', ')');
				if (closeParen !== -1) {
					const fnRaw = source.slice(cursor, closeParen + 1);
					const paramsMatch = /define-music-function\s*\(([^)]*)\)/.exec(fnRaw);
					const params = paramsMatch?.[1]?.trim().split(/\s+/).filter(Boolean) ?? [];
					const hashOpen = fnRaw.indexOf('#{');
					const hashClose = fnRaw.lastIndexOf('#}');
					if (hashOpen !== -1 && hashClose > hashOpen) {
						functions.set(varName, {
							params,
							body: fnRaw.slice(hashOpen + 2, hashClose).trim(),
						});
					}
					i = closeParen + 1;
					continue;
				}
			}

			// Omitimos modificadores como \drummode, \chords, \relative c'
			if (source[cursor] === '\\') {
				const modMatch =
					/^\\(?:drummode|chords|chordmode|lyricmode|figuremode|relative(?:\s+[a-g](?:is|es)?[',]*)?)\s*/.exec(
						source.slice(cursor)
					);
				if (modMatch) {
					cursor += modMatch[0].length;
				}
			}

			if (source[cursor] === '{') {
				const closeIdx = findMatchingDelimiter(source, cursor, '{', '}');
				if (closeIdx !== -1) {
					variables.set(varName, source.slice(cursor + 1, closeIdx));
					i = closeIdx + 1;
					continue;
				}
			}
		}

		i += 1;
	}

	return { variables, functions, scoreBlock, isPercussion };
}

function splitTopLevelSimultaneousStreams(content: string): string[] {
	const streams: string[] = [];
	let i = 0;
	while (i < content.length) {
		while (i < content.length && /\s/.test(content[i]!)) i += 1;
		if (i >= content.length) break;

		if (content.startsWith('\\new', i) || content.startsWith('\\context', i)) {
			const headerMatch = /^\\(?:new|context)\s+[A-Za-z]+(?:\s*=\s*"[^"]*")?\s*/.exec(content.slice(i));
			if (headerMatch) {
				i += headerMatch[0].length;
				while (i < content.length && /\s/.test(content[i]!)) i += 1;
			}
		}

		if (content[i] === '{') {
			const closeIdx = findMatchingDelimiter(content, i, '{', '}');
			if (closeIdx !== -1) {
				streams.push(content.slice(i + 1, closeIdx));
				i = closeIdx + 1;
				continue;
			}
		}

		if (content[i] === '<' && content[i + 1] === '<') {
			const closeIdx = findMatchingDelimiter(content, i, '<<', '>>');
			if (closeIdx !== -1) {
				streams.push(content.slice(i, closeIdx + 2));
				i = closeIdx + 2;
				continue;
			}
		}

		// Token suelto como \hands o \feet
		const tokenMatch = /^(\\[A-Za-z_][A-Za-z0-9_-]*)/.exec(content.slice(i));
		if (tokenMatch) {
			streams.push(tokenMatch[1]!);
			i += tokenMatch[0].length;
			continue;
		}

		i += 1;
	}
	return streams;
}

function extractVoiceStreams(scoreBlock: string | null, variables: Map<string, string>): string[] {
	if (scoreBlock) {
		const simIdx = scoreBlock.indexOf('<<');
		if (simIdx !== -1) {
			const closeSim = findMatchingDelimiter(scoreBlock, simIdx, '<<', '>>');
			if (closeSim !== -1) {
				const inner = scoreBlock.slice(simIdx + 2, closeSim);
				const parts = splitTopLevelSimultaneousStreams(inner).filter((s) => s.trim().length > 0);
				if (parts.length > 0) return parts;
			}
		}

		const staffMatch = /\\new\s+(?:DrumStaff|Staff)\s*\{/.exec(scoreBlock);
		if (staffMatch) {
			const openIdx = staffMatch.index + staffMatch[0].length - 1;
			const closeIdx = findMatchingDelimiter(scoreBlock, openIdx, '{', '}');
			if (closeIdx !== -1) {
				return [scoreBlock.slice(openIdx + 1, closeIdx)];
			}
		}

		return [scoreBlock];
	}

	const firstVar = variables.values().next().value;
	return firstVar ? [firstVar] : [];
}

function parseDurationSuffix(
	rawSuffix: string,
	fallback: { divisions: number; typeName: string; dots: number }
): ParsedDuration {
	let idx = 0;
	let denom = 0;
	const numMatch = /^(\d+)/.exec(rawSuffix);
	if (numMatch) {
		denom = Number(numMatch[1]);
		idx += numMatch[0].length;
	}

	let dots = 0;
	while (rawSuffix[idx] === '.') {
		dots += 1;
		idx += 1;
	}

	let multiplier = 1;
	const multMatch = /^\*(\d+)(?:\/(\d+))?/.exec(rawSuffix.slice(idx));
	if (multMatch) {
		const n = Number(multMatch[1]);
		const d = multMatch[2] ? Number(multMatch[2]) : 1;
		if (Number.isFinite(n) && Number.isFinite(d) && d > 0) {
			multiplier = n / d;
		}
	}

	if (denom === 0 && dots === 0) {
		return {
			divisions: fallback.divisions,
			typeName: fallback.typeName,
			dots: fallback.dots,
			multiplier,
		};
	}

	const effectiveDenom = denom > 0 ? denom : 4;
	const typeName = TYPE_NAME_BY_DENOM[effectiveDenom] ?? 'quarter';
	const baseDivisions = (4 / effectiveDenom) * DIVISIONS_PER_QUARTER;
	let total = baseDivisions;
	let added = baseDivisions;
	for (let d = 0; d < dots; d++) {
		added /= 2;
		total += added;
	}

	return {
		divisions: Math.max(1, Math.round(total)),
		typeName,
		dots,
		multiplier,
	};
}

function parseMelodicPitchToken(token: string): { step: string; alter: number; octave: number } | null {
	const match = /^([a-g])(is|es)?([',]*)$/.exec(token);
	if (!match) return null;

	const step = match[1]!.toUpperCase();
	const accidental = match[2];
	const octaveMarks = match[3] ?? '';
	const alter = accidental === 'is' ? 1 : accidental === 'es' ? -1 : 0;

	let octave = 3;
	for (const ch of octaveMarks) {
		if (ch === "'") octave += 1;
		else if (ch === ',') octave -= 1;
	}

	return { step, alter, octave };
}

function isSpacerOnlyStream(stream: string): boolean {
	const cleaned = stream
		.replace(/\\markup\s*\{[\s\S]*?\}/g, '')
		.replace(/\^[A-Za-z0-9_\\]+/g, '')
		.trim();
	const tokens = cleaned.split(/\s+/).filter(Boolean);
	return tokens.length > 0 && tokens.every((t) => /^s\d*(?:\.*)(?:\*\d+(?:\/\d+)?)?$/.test(t) || t === '|');
}

function parseVoiceToMeasures(
	rawStream: string,
	variables: Map<string, string>,
	functions: Map<string, LyMusicFunction>,
	isPercussion: boolean,
	defaultStem: 'up' | 'down'
): ParsedMeasure[] {
	const measures: ParsedMeasure[] = [{} as ParsedMeasure];
	measures[0] = { events: [] };

	let currentBeats = 4;
	let currentBeatType = 4;
	let currentDivisions = DIVISIONS_PER_QUARTER;
	let currentTypeName = 'quarter';
	let currentDots = 0;
	let activeStem: 'up' | 'down' = defaultStem;
	let currentMeasureTicks = 0;

	const getCurrentMeasure = (): ParsedMeasure => {
		let m = measures[measures.length - 1];
		if (!m) {
			m = { events: [] };
			measures.push(m);
		}
		return m;
	};

	const advanceMeasureIfNeeded = (): void => {
		const m = getCurrentMeasure();
		if (m.events.length > 0 || currentMeasureTicks > 0) {
			measures.push({ events: [] });
			currentMeasureTicks = 0;
		}
	};

	const processText = (text: string, depth = 0): void => {
		if (depth > 16) return;
		let i = 0;

		while (i < text.length) {
			const ch = text[i]!;
			if (/\s/.test(ch)) {
				i += 1;
				continue;
			}

			// Barra de compás explícita
			if (ch === '|') {
				advanceMeasureIfNeeded();
				i += 1;
				continue;
			}

			// Bloque simultáneo << ... >>
			if (ch === '<' && text[i + 1] === '<') {
				const closeIdx = findMatchingDelimiter(text, i, '<<', '>>');
				if (closeIdx !== -1) {
					const inner = text.slice(i + 2, closeIdx);
					const subStreams = splitTopLevelSimultaneousStreams(inner).filter((s) => !isSpacerOnlyStream(s));
					if (subStreams[0]) {
						processText(subStreams[0], depth + 1);
					}
					i = closeIdx + 2;
					continue;
				}
			}

			// Acorde <sn hh>8
			if (ch === '<') {
				const closeAngle = text.indexOf('>', i + 1);
				if (closeAngle !== -1) {
					const chordBody = text.slice(i + 1, closeAngle).trim();
					const durMatch = /^(\d*\.*)/.exec(text.slice(closeAngle + 1));
					const durStr = durMatch?.[1] ?? '';
					const parsedDur = parseDurationSuffix(durStr, {
						divisions: currentDivisions,
						typeName: currentTypeName,
						dots: currentDots,
					});
					currentDivisions = parsedDur.divisions;
					currentTypeName = parsedDur.typeName;
					currentDots = parsedDur.dots;

					const pitches = chordBody.split(/\s+/).filter(Boolean);
					if (pitches.length > 0) {
						getCurrentMeasure().events.push({
							kind: 'note',
							duration: parsedDur.divisions,
							typeName: parsedDur.typeName,
							dots: parsedDur.dots,
							pitches,
							stem: activeStem,
						});
						currentMeasureTicks += parsedDur.divisions;
					}
					i = closeAngle + 1 + durStr.length;
					continue;
				}
			}

			// Bloque { ... }
			if (ch === '{') {
				const closeBrace = findMatchingDelimiter(text, i, '{', '}');
				if (closeBrace !== -1) {
					processText(text.slice(i + 1, closeBrace), depth + 1);
					i = closeBrace + 1;
					continue;
				}
			}

			// Comandos con backslash
			if (ch === '\\') {
				const cmdMatch = /^\\([A-Za-z_][A-Za-z0-9_-]*)/.exec(text.slice(i));
				if (!cmdMatch) {
					i += 1;
					continue;
				}
				const cmd = cmdMatch[1]!;
				i += cmdMatch[0].length;

				if (cmd === 'voiceOne') {
					activeStem = 'up';
					continue;
				}
				if (cmd === 'voiceTwo') {
					activeStem = 'down';
					continue;
				}
				if (cmd === 'drummode' || cmd === 'compressMMRests' || cmd === 'fine') {
					continue;
				}
				if (cmd === 'override' || cmd === 'set') {
					const nl = text.indexOf('\n', i);
					i = nl === -1 ? text.length : nl + 1;
					continue;
				}
				if (cmd === 'time') {
					const timeMatch = /^\s*(\d+)\s*\/\s*(\d+)/.exec(text.slice(i));
					if (timeMatch) {
						currentBeats = Number(timeMatch[1]);
						currentBeatType = Number(timeMatch[2]);
						const m = getCurrentMeasure();
						m.beats = currentBeats;
						m.beatType = currentBeatType;
						i += timeMatch[0].length;
					}
					continue;
				}
				if (cmd === 'tempo') {
					const tempoMatch = /^\s*(?:"[^"]*"\s*)?\d+\s*=\s*(\d+)/.exec(text.slice(i));
					if (tempoMatch) {
						const bpm = Number(tempoMatch[1]);
						if (Number.isFinite(bpm) && bpm > 0) {
							getCurrentMeasure().tempo = bpm;
						}
						i += tempoMatch[0].length;
					}
					continue;
				}
				if (cmd === 'mark') {
					while (i < text.length && /\s/.test(text[i]!)) i += 1;
					if (text.startsWith('\\markup', i)) {
						const braceIdx = text.indexOf('{', i);
						if (braceIdx !== -1) {
							const closeIdx = findMatchingDelimiter(text, braceIdx, '{', '}');
							if (closeIdx !== -1) {
								const markupBody = text.slice(braceIdx + 1, closeIdx);
								const labelMatch = /"([^"]+)"/.exec(markupBody);
								if (labelMatch?.[1]) {
									getCurrentMeasure().rehearsal = labelMatch[1];
								}
								i = closeIdx + 1;
								continue;
							}
						}
					} else if (text[i] === '"') {
						const endQuote = text.indexOf('"', i + 1);
						if (endQuote !== -1) {
							getCurrentMeasure().rehearsal = text.slice(i + 1, endQuote);
							i = endQuote + 1;
							continue;
						}
					}
					continue;
				}
				if (cmd === 'repeat') {
					const repMatch = /^\s*(?:volta|unfold)\s+(\d+)\s*/.exec(text.slice(i));
					if (repMatch) {
						const count = Math.max(1, Number(repMatch[1]));
						i += repMatch[0].length;
						let body = '';
						if (text[i] === '{') {
							const closeIdx = findMatchingDelimiter(text, i, '{', '}');
							if (closeIdx !== -1) {
								body = text.slice(i + 1, closeIdx);
								i = closeIdx + 1;
							}
						} else if (text[i] === '<' && text[i + 1] === '<') {
							const closeIdx = findMatchingDelimiter(text, i, '<<', '>>');
							if (closeIdx !== -1) {
								body = text.slice(i, closeIdx + 2);
								i = closeIdx + 2;
							}
						}
						for (let rep = 0; rep < count; rep++) {
							if (rep > 0) advanceMeasureIfNeeded();
							processText(body, depth + 1);
						}
					}
					continue;
				}

				const fn = functions.get(cmd);
				if (fn) {
					let expanded = fn.body;
					for (const param of fn.params) {
						const argMatch = /^\s*([^\s{}]+)/.exec(text.slice(i));
						if (argMatch) {
							const argVal = argMatch[1]!;
							expanded = expanded.replace(new RegExp(`#${param}\\b`, 'g'), argVal);
							i += argMatch[0].length;
						}
					}
					processText(expanded, depth + 1);
					continue;
				}

				const variableBody = variables.get(cmd);
				if (variableBody !== undefined) {
					processText(variableBody, depth + 1);
					continue;
				}

				continue;
			}

			// Silencio multicompás R1*4 o R1
			const mmRestMatch = /^R(\d*\.*(?:\*\d+(?:\/\d+)?)?)/.exec(text.slice(i));
			if (mmRestMatch) {
				const parsedDur = parseDurationSuffix(mmRestMatch[1] ?? '1', {
					divisions: currentDivisions,
					typeName: currentTypeName,
					dots: currentDots,
				});
				const measureDivs = Math.max(
					1,
					Math.round((currentBeats / currentBeatType) * 4 * DIVISIONS_PER_QUARTER)
				);
				const repeatCount = Math.max(1, Math.round(parsedDur.multiplier));
				for (let k = 0; k < repeatCount; k++) {
					if (k > 0) advanceMeasureIfNeeded();
					getCurrentMeasure().events.push({
						kind: 'measure-rest',
						duration: measureDivs,
						typeName: null,
						dots: 0,
						pitches: [],
					});
					currentMeasureTicks += measureDivs;
				}
				i += mmRestMatch[0].length;
				continue;
			}

			// Silencio normal r4 o spacer s8
			const restMatch = /^([rs])(\d*\.*(?:\*\d+(?:\/\d+)?)?)(?=[\s|}<]|$)/.exec(text.slice(i));
			if (restMatch) {
				const kind = restMatch[1];
				const parsedDur = parseDurationSuffix(restMatch[2] ?? '', {
					divisions: currentDivisions,
					typeName: currentTypeName,
					dots: currentDots,
				});
				currentDivisions = parsedDur.divisions;
				currentTypeName = parsedDur.typeName;
				currentDots = parsedDur.dots;
				if (kind === 'r') {
					getCurrentMeasure().events.push({
						kind: 'rest',
						duration: parsedDur.divisions,
						typeName: parsedDur.typeName,
						dots: parsedDur.dots,
						pitches: [],
					});
					currentMeasureTicks += parsedDur.divisions;
				}
				i += restMatch[0].length;
				continue;
			}

			// Nota de batería o melódica
			const noteMatch = isPercussion
				? /^([a-z]+)(\d*\.*)(?=[\s|}<^_~]|$)/.exec(text.slice(i))
				: /^([a-g](?:is|es)?[',]*)(\d*\.*)(?=[\s|}<^_~]|$)/.exec(text.slice(i));

			if (noteMatch) {
				const pitchToken = noteMatch[1]!;
				const durStr = noteMatch[2] ?? '';
				const parsedDur = parseDurationSuffix(durStr, {
					divisions: currentDivisions,
					typeName: currentTypeName,
					dots: currentDots,
				});
				currentDivisions = parsedDur.divisions;
				currentTypeName = parsedDur.typeName;
				currentDots = parsedDur.dots;

				getCurrentMeasure().events.push({
					kind: 'note',
					duration: parsedDur.divisions,
					typeName: parsedDur.typeName,
					dots: parsedDur.dots,
					pitches: [pitchToken],
					stem: activeStem,
				});
				currentMeasureTicks += parsedDur.divisions;
				i += noteMatch[0].length;
				continue;
			}

			i += 1;
		}
	};

	processText(rawStream, 0);

	// Eliminamos un compás final vacío si terminó con "|"
	while (measures.length > 1 && (measures[measures.length - 1]?.events.length ?? 0) === 0) {
		measures.pop();
	}

	return measures;
}

function buildDrumNoteXml(pitchToken: string, event: MeasureEvent, voiceNumber: number, isChord: boolean): string {
	const spec = LY_DRUM_MAP[pitchToken.toLowerCase()] ?? { step: 'C', octave: 5 };
	const lines: string[] = ['\t\t\t<note>'];
	if (isChord) lines.push('\t\t\t\t<chord/>');
	lines.push('\t\t\t\t<unpitched>');
	lines.push(`\t\t\t\t\t<display-step>${spec.step}</display-step>`);
	lines.push(`\t\t\t\t\t<display-octave>${spec.octave}</display-octave>`);
	lines.push('\t\t\t\t</unpitched>');
	lines.push(`\t\t\t\t<duration>${event.duration}</duration>`);
	lines.push(`\t\t\t\t<voice>${voiceNumber}</voice>`);
	if (event.typeName) lines.push(`\t\t\t\t<type>${event.typeName}</type>`);
	for (let d = 0; d < event.dots; d++) lines.push('\t\t\t\t<dot/>');
	if (event.stem) lines.push(`\t\t\t\t<stem>${event.stem}</stem>`);
	if (spec.notehead) lines.push(`\t\t\t\t<notehead>${spec.notehead}</notehead>`);
	lines.push('\t\t\t</note>');
	return lines.join('\n');
}

function buildMelodicNoteXml(pitchToken: string, event: MeasureEvent, voiceNumber: number, isChord: boolean): string {
	const pitch = parseMelodicPitchToken(pitchToken) ?? { step: 'C', alter: 0, octave: 4 };
	const lines: string[] = ['\t\t\t<note>'];
	if (isChord) lines.push('\t\t\t\t<chord/>');
	lines.push('\t\t\t\t<pitch>');
	lines.push(`\t\t\t\t\t<step>${pitch.step}</step>`);
	if (pitch.alter !== 0) lines.push(`\t\t\t\t\t<alter>${pitch.alter}</alter>`);
	lines.push(`\t\t\t\t\t<octave>${pitch.octave}</octave>`);
	lines.push('\t\t\t\t</pitch>');
	lines.push(`\t\t\t\t<duration>${event.duration}</duration>`);
	lines.push(`\t\t\t\t<voice>${voiceNumber}</voice>`);
	if (event.typeName) lines.push(`\t\t\t\t<type>${event.typeName}</type>`);
	for (let d = 0; d < event.dots; d++) lines.push('\t\t\t\t<dot/>');
	lines.push('\t\t\t</note>');
	return lines.join('\n');
}

function buildRestXml(event: MeasureEvent, voiceNumber: number): string {
	const lines: string[] = ['\t\t\t<note>'];
	lines.push(event.kind === 'measure-rest' ? '\t\t\t\t<rest measure="yes"/>' : '\t\t\t\t<rest/>');
	lines.push(`\t\t\t\t<duration>${event.duration}</duration>`);
	lines.push(`\t\t\t\t<voice>${voiceNumber}</voice>`);
	if (event.typeName) lines.push(`\t\t\t\t<type>${event.typeName}</type>`);
	for (let d = 0; d < event.dots; d++) lines.push('\t\t\t\t<dot/>');
	lines.push('\t\t\t</note>');
	return lines.join('\n');
}

/**
 * Valida que el texto LilyPond no esté vacío ni supere el tamaño máximo soportado.
 */
function validateLilypondInput(rawLy: string): void {
	if (!rawLy || !rawLy.trim()) {
		throw new Error('El archivo LilyPond está vacío.');
	}
	if (
		rawLy.length > MAX_LILYPOND_INPUT_BYTES ||
		(rawLy.length > MAX_LILYPOND_INPUT_BYTES / 4 &&
			new TextEncoder().encode(rawLy).length > MAX_LILYPOND_INPUT_BYTES)
	) {
		throw new Error('El archivo LilyPond supera el límite de tamaño permitido (5 MB).');
	}
}

/**
 * Convierte una partitura LilyPond (.ly) en un documento MusicXML 4.0 válido.
 */
export function convertLilypondToMusicXml(rawLy: string, originalFileName: string): string {
	validateLilypondInput(rawLy);
	const stripped = stripLilypondComments(rawLy);
	if (!stripped.trim()) {
		throw new Error('El archivo LilyPond está vacío o contiene solo comentarios.');
	}
	const header = parseHeaderBlock(stripped);
	const { variables, functions, scoreBlock, isPercussion } = extractDefinitions(stripped);
	const rawVoiceStreams = extractVoiceStreams(scoreBlock, variables);

	if (rawVoiceStreams.length === 0) {
		throw new Error('El archivo .ly no contiene un bloque \\score o música reconocible.');
	}

	const voiceMeasures = rawVoiceStreams.map((stream, idx) =>
		parseVoiceToMeasures(
			stream,
			variables,
			functions,
			isPercussion,
			rawVoiceStreams.length > 1 ? (idx === 0 ? 'up' : 'down') : 'down'
		)
	);

	const totalMeasures = voiceMeasures.reduce((max, m) => Math.max(max, m.length), 0);
	if (totalMeasures === 0 || (totalMeasures === 1 && voiceMeasures.every((v) => (v[0]?.events.length ?? 0) === 0))) {
		throw new Error('No pudimos extraer compases musicales del archivo .ly.');
	}

	const inferred = inferTitleFromFileName(originalFileName);
	const title = header.title || inferred.title;
	const artist = header.composer || inferred.artist;
	const partName = header.instrument || (isPercussion ? 'Drums' : 'Instrument');

	const xmlParts: string[] = [
		'<?xml version="1.0" encoding="UTF-8"?>',
		'<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
		'<score-partwise version="4.0">',
		'\t<work>',
		`\t\t<work-title>${escapeXml(title)}</work-title>`,
		'\t</work>',
		...(header.subtitle ? [`\t<movement-title>${escapeXml(header.subtitle)}</movement-title>`] : []),
		'\t<identification>',
	];

	if (artist) {
		xmlParts.push(`\t\t<creator type="composer">${escapeXml(artist)}</creator>`);
	}
	xmlParts.push('\t\t<encoding>');
	xmlParts.push('\t\t\t<software>Las Partituras del Carpincho (LilyPond Importer)</software>');
	xmlParts.push('\t\t</encoding>');
	xmlParts.push('\t</identification>');
	xmlParts.push('\t<part-list>');
	xmlParts.push('\t\t<score-part id="P1">');
	xmlParts.push(`\t\t\t<part-name>${escapeXml(partName)}</part-name>`);
	xmlParts.push('\t\t</score-part>');
	xmlParts.push('\t</part-list>');
	xmlParts.push('\t<part id="P1">');

	let currentBeats = 4;
	let currentBeatType = 4;

	for (let mIdx = 0; mIdx < totalMeasures; mIdx++) {
		const measureNumber = mIdx + 1;
		xmlParts.push(`\t\t<measure number="${measureNumber}">`);

		let nextBeats = currentBeats;
		let nextBeatType = currentBeatType;
		let signatureChanged = false;
		let measureTempo: number | undefined;
		let measureRehearsal: string | undefined;

		for (const v of voiceMeasures) {
			const vm = v[mIdx];
			if (!vm) continue;
			if (vm.beats && vm.beatType) {
				if (vm.beats !== currentBeats || vm.beatType !== currentBeatType) {
					signatureChanged = true;
				}
				nextBeats = vm.beats;
				nextBeatType = vm.beatType;
			}
			if (vm.tempo && measureTempo === undefined) measureTempo = vm.tempo;
			if (vm.rehearsal && measureRehearsal === undefined) measureRehearsal = vm.rehearsal;
		}
		currentBeats = nextBeats;
		currentBeatType = nextBeatType;

		if (mIdx === 0 || signatureChanged) {
			xmlParts.push('\t\t\t<attributes>');
			if (mIdx === 0) {
				xmlParts.push(`\t\t\t\t<divisions>${DIVISIONS_PER_QUARTER}</divisions>`);
				xmlParts.push('\t\t\t\t<key><fifths>0</fifths></key>');
			}
			xmlParts.push('\t\t\t\t<time>');
			xmlParts.push(`\t\t\t\t\t<beats>${currentBeats}</beats>`);
			xmlParts.push(`\t\t\t\t\t<beat-type>${currentBeatType}</beat-type>`);
			xmlParts.push('\t\t\t\t</time>');
			if (mIdx === 0) {
				if (isPercussion) {
					xmlParts.push('\t\t\t\t<clef><sign>percussion</sign><line>2</line></clef>');
				} else {
					xmlParts.push('\t\t\t\t<clef><sign>G</sign><line>2</line></clef>');
				}
			}
			xmlParts.push('\t\t\t</attributes>');
		}

		if (measureRehearsal) {
			xmlParts.push('\t\t\t<direction placement="above">');
			xmlParts.push('\t\t\t\t<direction-type>');
			xmlParts.push(`\t\t\t\t\t<rehearsal>${escapeXml(measureRehearsal)}</rehearsal>`);
			xmlParts.push('\t\t\t\t</direction-type>');
			xmlParts.push('\t\t\t</direction>');
		}

		const bpm = measureTempo ?? (mIdx === 0 ? 120 : undefined);
		if (bpm !== undefined) {
			xmlParts.push('\t\t\t<direction placement="above">');
			xmlParts.push('\t\t\t\t<direction-type>');
			xmlParts.push('\t\t\t\t\t<metronome>');
			xmlParts.push('\t\t\t\t\t\t<beat-unit>quarter</beat-unit>');
			xmlParts.push(`\t\t\t\t\t\t<per-minute>${bpm}</per-minute>`);
			xmlParts.push('\t\t\t\t\t</metronome>');
			xmlParts.push('\t\t\t\t</direction-type>');
			xmlParts.push(`\t\t\t\t<sound tempo="${bpm}"/>`);
			xmlParts.push('\t\t\t</direction>');
		}

		const measureDivs = Math.max(1, Math.round((currentBeats / currentBeatType) * 4 * DIVISIONS_PER_QUARTER));

		for (let vIdx = 0; vIdx < voiceMeasures.length; vIdx++) {
			const voiceNumber = vIdx + 1;
			if (vIdx > 0) {
				xmlParts.push(`\t\t\t<backup><duration>${measureDivs}</duration></backup>`);
			}

			const events = voiceMeasures[vIdx]?.[mIdx]?.events ?? [];
			if (events.length === 0) {
				xmlParts.push(
					buildRestXml(
						{ kind: 'measure-rest', duration: measureDivs, typeName: null, dots: 0, pitches: [] },
						voiceNumber
					)
				);
				continue;
			}

			for (const event of events) {
				if (event.kind === 'rest' || event.kind === 'measure-rest') {
					xmlParts.push(buildRestXml(event, voiceNumber));
					continue;
				}
				for (let pIdx = 0; pIdx < event.pitches.length; pIdx++) {
					const pitchToken = event.pitches[pIdx];
					if (!pitchToken) continue;
					const isChord = pIdx > 0;
					if (isPercussion) {
						xmlParts.push(buildDrumNoteXml(pitchToken, event, voiceNumber, isChord));
					} else {
						xmlParts.push(buildMelodicNoteXml(pitchToken, event, voiceNumber, isChord));
					}
				}
			}
		}

		xmlParts.push('\t\t</measure>');
	}

	xmlParts.push('\t</part>');
	xmlParts.push('</score-partwise>');
	return xmlParts.join('\n');
}
