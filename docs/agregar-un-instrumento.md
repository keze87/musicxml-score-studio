# Cómo agregar un nuevo instrumento o perfil de notación

**Las Partituras del Carpincho** desacopla el parser de MusicXML y el visor de las reglas específicas de cada instrumento mediante `NotationProfile` y tablas declarativas en [`src/domain/notation/notationProfiles.ts`](../src/domain/notation/notationProfiles.ts).

## 1. Registrar un `NotationProfile`

Podés registrar un perfil propio sin modificar el parser principal ni los componentes visuales:

```ts
import { registerNotationProfile } from '@/domain/notation/notationProfiles';

registerNotationProfile({
	id: 'bandoneon-tango',
	label: 'Bandoneón',
	defaultSubdivisionsPerBeat: 4,
	supportsSynth: false,
	synthDisabledReason: 'Usá un audio de referencia o el metrónomo integrado para estudiar bandoneón.',
	shortcutHints: 'Usá Espacio para reproducir/pausar y clic en cualquier compás para estudiar frases.',
	getLegendItems: (ctx) => [
		{
			symbol: `${ctx.staffCount} pentagrama(s)`,
			label: `${ctx.instrument || 'Bandoneón'} (mano derecha / mano izquierda)`,
		},
	],
	matchInstrument: (ctx) => ctx.instrument.toLowerCase().includes('bandoneón'),
});
```

Cuando se importa una partitura nueva, `resolveNotationProfile({ instrument, isPercussion })` evalúa primero los perfiles registrados por el usuario y luego los incorporados (`drums-standard`, `melodic-standard`). En tiempo de ejecución, `ContinuousScoreCanvas`, `TransportToolbar` y `ScoreViewerView` consultan `getNotationProfileById(scoreModel.notationProfileId, ctx)` para construir la leyenda, mostrar los atajos del perfil y habilitar o deshabilitar con explicación la síntesis de ensayo según `supportsSynth`.

## 2. Extender el mapeo de percusión (`DEFAULT_PERCUSSION_RULES`)

Si querés sumar piezas nuevas de batería o percusión latina (cencerro, timbales, bloques), agregá entradas en `DEFAULT_PERCUSSION_RULES` dentro de `src/domain/notation/notationProfiles.ts`.

El motor `mapUnpitchedDrumFromTable(...)` evalúa las reglas en orden estricto de prioridad:

1. **`midiNumbers`**: número `<midi-unpitched>` del `<midi-instrument>` o código GM embebido en `<instrument id="P1-I45">`.
2. **`instrumentKeywords`**: palabras clave dentro del identificador o nombre de `<score-instrument>`.
3. **`positions`**: combinaciones explícitas de `{ step, octave, noteheads }` en el pentagrama (`<display-step>` / `<display-octave>` / `<notehead>`).

Además, cada regla puede definir `label` y `legendSymbol` para aparecer automáticamente en la leyenda que genera el perfil `drums-standard`. Si una nota de percusión no coincide con ninguna regla, se ignora en la síntesis y el importador registra una advertencia en `rendererWarnings`.

## 3. Validar con tests

Agregá casos en `tests/unit/musicDomainExtensions.spec.ts` o `tests/unit/notationProfileUi.spec.ts` y corré:

```bash
npm test
npm run lint
npx vue-tsc --noEmit
```
