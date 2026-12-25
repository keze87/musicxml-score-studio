# Las Partituras del Carpincho

Aplicación web **local-first** de arquitectura cliente-servidor en `127.0.0.1` orientada al estudio y ensayo musical: organiza bibliotecas de cientos de partituras en SQLite, renderiza notación musical continua en el navegador con **OpenSheetMusicDisplay** y sincroniza el cursor en tiempo real con pistas de audio almacenadas en disco.

![Captura de MusicXML Score Studio](docs/screenshot.png)

---

## Características principales

1. **Persistencia local real en SQLite (`server.py` + `db.py`)**
    - El frontend Vue 3 se comunica por REST con un servidor local FastAPI escuchando únicamente en `127.0.0.1` (sin envío de datos a servicios externos).
    - La base de datos vive en `~/.local/share/carpincho/partituras.db` (modo WAL + índices para búsqueda, ordenamiento, paginación y filtrado en servidor) y los archivos de audio subidos desde el navegador se guardan por streaming en `~/.local/share/carpincho/partituras_audio/`, o bien vinculados directo a su ruta local en disco.
    - Compatible con un script externo de respaldo encriptado incremental (`carpincho_backup.py`, herramienta que **no se incluye** en este repositorio; para respaldos portables, la app trae exportación/restauración en `.zip` integrada).
    - Detección de duplicados por hash determinístico **FNV-1a doble de 64 bits** (`computeContentHash`) respaldado por `UNIQUE INDEX` real sobre `songs(content_hash)` en SQLite (respuesta HTTP `409 Conflict` con resumen de la obra existente).
    - Monitor de disponibilidad del backend (`/api/health` + métricas reales de disco en `/api/storage-info`) y alerta con re-vinculación cuando un audio asociado falta en disco.

2. **Formatos soportados e importación**
    - **MusicXML**: `.musicxml`, `.xml` (incluye UTF-16LE/BE con BOM).
    - **MusicXML comprimido**: `.mxl` (vía `JSZip`, selección inteligente entre múltiples `<rootfile>` en `META-INF/container.xml`).
    - **LilyPond**: `.ly` (`lilypondImporter.ts`, soporta `\header`, variables, `define-music-function`, `\drummode`, repeticiones y silencios multicompás).
    - **JSON**: `.json` (batería con división de voces manos/pies, guitarras/melódicos por afinación y alineación automática de letras `newLyrics`).
    - **Lotes en ZIP**: `.zip` de partituras sueltas (`.musicxml`, `.xml`, `.mxl`, `.json`, `.ly`) o respaldos exportados desde la app.

3. **Dominio musical extensible y visor OSMD**
    - Soporte completo de repeticiones, casillas (`<ending>`) multicompás, `D.C. al Fine`, `D.S. al Coda`, compases compuestos (`6/8`, `12/8`, `3/8`) e irregulares (`5/4`, `7/8`), anacrusa (`number="0" implicit="yes"`) y mapeo explícito `índice ↔ XML ↔ OSMD`.
    - Percusión de 10 piezas (`bd`, `sn`, `hh`, `hh-open`, `hh-pedal`, `tom-hi`, `tom-mid`, `tom-lo`, `crash`, `ride`) resolviendo por MIDI GM (`<midi-unpitched>`), instrumento y posición, más perfiles extensibles en `src/domain/notation/notationProfiles.ts` (ver guía en [docs/agregar-un-instrumento.md](docs/agregar-un-instrumento.md)).
    - Respaldo portátil en `.zip` (`backupService.ts`): genera un paquete con `manifest.json` (`version: 1`) + carpetas `songs/<id>/` (`score.musicxml`, `model.json`, `original.bin` opcional y `audio.bin` opcional).

4. **Audio real, forma de onda y sincronización**
    - `HTMLAudioElement` (`RealAudioPlayer`) + `WaveSurfer.js` como reloj maestro de reproducción, calibración de desplazamiento inicial (`initialOffsetSeconds`), tempo de referencia, velocidad (`0.25x` a `2.0x`) y anclas temporales con interpolación lineal por tramos sobre la secuencia ejecutada (`playbackOrder`).

---

## Cómo agregar partituras

Podés poblar la biblioteca de cuatro maneras:

1. **Una o varias obras desde el navegador**: entrá a `#/biblioteca`, hacé clic en **`+ Importar partitura`** o arrastrá uno o varios archivos (`.musicxml`, `.xml`, `.mxl`, `.json`, `.ly`, `.zip`) o una carpeta entera sobre la ventana. La importación en lote corre con concurrencia acotada, indicador `<progress>` y reporte individual por archivo (importadas, duplicadas, errores).
2. **Restaurar un respaldo `.zip`**: en `#/biblioteca`, usá **`Restaurar respaldo`** para fusionar colecciones, partituras y audios exportados previamente con **`Exportar respaldo`**.
3. **Catálogo local estático (`public/scores/manifest.json`)**: colocá archivos MusicXML en `public/scores/` y declaralos en `public/scores/manifest.json`; la biblioteca detecta las novedades no importadas por hash y habilita el botón **`Importar todo el catálogo`**.
4. **Generador de pruebas de escala**: ejecutá `npm run seed:demo -- --count 500` para generar 500 partituras variadas en `public/scores/demo/` (carpeta ignorada por Git) y probar carga masiva en `#/biblioteca`. Usá `npm run seed:demo -- --clean` para limpiarlas.

---

## Arquitectura del proyecto

```text
Las partituras del carpincho/
├── db.py                          # Esquema SQLite (WAL), índices, CRUD, filtros y uso real de disco
├── server.py                      # API REST FastAPI (127.0.0.1:17294), Pydantic 422, streaming de audio y static dist/
├── requirements.txt               # Dependencias Python (FastAPI, Uvicorn, Pydantic, pytest, httpx, Ruff)
├── ruff.toml                      # Reglas de formato y lint Python (tabs, line-length 120)
├── Makefile                       # Atajos: dev, start, test, lint, format, seed
├── vite.config.ts                 # Proxy /api configurable, chunks manuales y chunkSizeWarningLimit documentado
├── playwright.config.ts           # E2E aislados con base/audio temporales y PARTITURAS_ENABLE_TEST_ROUTES=1
├── docs/
│   └── agregar-un-instrumento.md  # Paso a paso para registrar un nuevo NotationProfile
├── scripts/
│   ├── dev-all.mjs                # Arranca en paralelo server.py + Vite
│   └── seed-demo.mjs              # Generador --count N / --output-dir / --clean de partituras demo variadas
├── public/scores/
│   └── manifest.json              # Índice del catálogo estático opcional
├── src/
│   ├── App.vue                    # Shell, polling de salud (/api/health) y banner de servidor caído
│   ├── main.ts                    # Inicialización Vue 3, Pinia y Vue Router
│   ├── app/
│   │   ├── router/index.ts        # Rutas hash (#/, #/visor/:id, #/biblioteca) con carga diferida del visor
│   │   └── stores/
│   │       ├── useLibraryStore.ts # Estado de biblioteca, colecciones, offline y cola de carga
│   │       └── useViewerStore.ts  # Preferencias de estudio y panel de calibración
│   ├── components/
│   │   ├── audio/WaveformPlayerBar.vue
│   │   ├── library/{LibraryView,SongImportDialog,SongMetadataDialog}.vue
│   │   ├── score/{AttachLyricsDialog,ContinuousScoreCanvas,ScoreSourceEditorDialog,ScoreViewerView,SectionsNavBar,SyncCalibrationDrawer,TransportToolbar}.vue
│   │   └── ui/{AppNavbar,ConfirmDialog,ThemeToggle}.vue
│   ├── composables/
│   │   ├── useKeyboardShortcuts.ts
│   │   ├── usePlaybackCoordinator.ts
│   │   └── useThemeScheme.ts
│   ├── domain/
│   │   ├── library/libraryFilters.ts
│   │   ├── notation/notationProfiles.ts
│   │   └── synchronization/timeMapSynchronizer.ts
│   ├── services/
│   │   ├── audio/{metronomeAndSynthService,realAudioPlayer}.ts
│   │   ├── import/{batchImportService,lilypondImporter,musicXmlImporter,terrJsonImporter}.ts
│   │   ├── notation/osmdRenderer.ts
│   │   └── persistence/{backupService,db,songRepository}.ts
│   ├── styles/main.css
│   └── types/music.ts
└── tests/
    ├── setup.ts                   # Mock REST /api/* y exportación de nativeFetch para tests de contrato
    ├── fixtures/                  # Fixtures reales (.musicxml, .ly, .json)
    ├── backend/                   # Pruebas FastAPI + SQLite + seguridad (pytest)
    ├── unit/                      # Pruebas unitarias, dominio, importadores y contrato real (Vitest)
    └── e2e/app.e2e.spec.ts        # Flujos end-to-end en navegador real (Playwright)
```

---

## Variables de entorno del servidor (`server.py` / `db.py`)

| Variable                        | Por defecto                           | Descripción                                                       |
| ------------------------------- | ------------------------------------- | ----------------------------------------------------------------- |
| `PARTITURAS_DB_PATH`            | `~/.local/share/carpincho/partituras.db`                 | Ruta al archivo SQLite principal                                  |
| `PARTITURAS_AUDIO_DIR`          | `<carpeta de la DB>/partituras_audio` | Carpeta donde se guardan audios subidos desde el navegador        |
| `PARTITURAS_PORT`               | `17294`                                | Puerto HTTP local de FastAPI (y proxy `/api` en `vite.config.ts`) |
| `PARTITURAS_MAX_AUDIO_BYTES`    | `209715200` (200 MB)                  | Tamaño máximo aceptado en `POST /api/songs/{id}/audio/upload`     |
| `PARTITURAS_ENABLE_TEST_ROUTES` | _(desactivada)_                       | Si vale `1`, habilita `POST /api/reset` para tests automáticos    |

---

## Instalación y comandos

```bash
# Dependencias Node y Python
npm install
pip install -r requirements.txt

# Desarrollo full-stack (FastAPI en 127.0.0.1:17294 + Vite en :17295)
npm run dev:all

# Build de producción + servidor local único sirviendo dist/ en 127.0.0.1:17294
npm run start

# Formato y linters (Frontend + Python)
npm run format
npm run format:check
npm run lint
ruff check db.py server.py tests/backend/test_partituras_db.py

# Chequeo de tipos y build
npx vue-tsc --noEmit
npm run build

# Pruebas unitarias, de contrato real con server.py y backend Python
npm test
pytest tests/backend

# Pruebas end-to-end aisladas (levanta DB y carpeta de audio temporales)
npm run test:e2e

# Generar 500 partituras demo en public/scores/demo/ y limpiar luego
npm run seed:demo -- --count 500
npm run seed:demo -- --clean
```

---

## 🤖 Metodología de desarrollo

El código de este proyecto fue generado con asistencia de inteligencia artificial, bajo dirección humana continua en arquitectura, diseño de producto y revisión técnica. No se trata de generación sin control.

---

## 📜 Atribuciones y Licencias de Terceros

Este proyecto se distribuye bajo licencia [MIT](LICENSE).
