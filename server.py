"""server.py — Servidor local FastAPI para Las Partituras del Carpincho.

Conecta el frontend Vue con la base de datos SQLite en `DB/partituras.db`,
sirve los archivos de audio directamente desde su ruta en disco con soporte de
rango (seeking) y opcionalmente sirve el build estático de `dist/`.

Uso:
    python3 server.py
"""

from __future__ import annotations

import mimetypes
import os
import re
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, Literal

import uvicorn
from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, StringConstraints, field_validator

import db

APP_DIR = Path(__file__).resolve().parent
DIST_DIR = APP_DIR / "dist"

ALLOWED_AUDIO_EXTENSIONS = frozenset({".mp3", ".wav", ".flac", ".ogg", ".m4a", ".aac", ".opus"})
DEFAULT_MAX_AUDIO_BYTES = 200 * 1024 * 1024
AUDIO_STREAM_CHUNK_BYTES = 64 * 1024

NonEmptyStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=300)]
ShortIdStr = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=128)]


def get_max_audio_upload_bytes() -> int:
	"""Obtiene el límite configurable en bytes para subidas de audio (por defecto 200 MB)."""
	raw = os.environ.get("PARTITURAS_MAX_AUDIO_BYTES")
	if raw:
		try:
			parsed = int(raw)
			if parsed > 0:
				return parsed
		except ValueError:
			pass
	return DEFAULT_MAX_AUDIO_BYTES


def _validate_audio_extension(file_name_or_path: str) -> str:
	"""Verifica que el archivo tenga una extensión de audio permitida antes de leerlo o vincularlo."""
	suffix = Path(file_name_or_path).suffix.lower()
	if suffix not in ALLOWED_AUDIO_EXTENSIONS:
		allowed = ", ".join(sorted(ALLOWED_AUDIO_EXTENSIONS))
		raise HTTPException(
			status_code=400,
			detail=f'Extensión de archivo no permitida ("{suffix or "sin extensión"}"). Permitidas: {allowed}.',
		)
	return suffix


@asynccontextmanager
async def lifespan(_app: FastAPI):
	db.init_db()
	yield


app = FastAPI(title="Las Partituras del Carpincho API", lifespan=lifespan)

app.add_middleware(
	CORSMiddleware,
	allow_origins=["*"],
	allow_credentials=True,
	allow_methods=["*"],
	allow_headers=["*"],
)


class TimeSignaturePayload(BaseModel):
	beats: int = Field(ge=1, le=64)
	beatType: int = Field(ge=1, le=64)


class SyncAnchorPayload(BaseModel):
	id: ShortIdStr
	measureNumber: int = Field(ge=1, le=50000)
	beat: float = Field(ge=1, le=64)
	audioTimeSeconds: float = Field(ge=0, le=86400)
	label: str | None = Field(default=None, max_length=200)


class SyncConfig(BaseModel):
	initialOffsetSeconds: float = Field(ge=-600, le=3600)
	referenceBpm: float = Field(gt=0, le=1000)
	playbackRate: float = Field(ge=0.25, le=2.0)
	anchors: list[SyncAnchorPayload] = Field(default_factory=list, max_length=1000)


class SongPayload(BaseModel):
	id: ShortIdStr
	title: NonEmptyStr
	subtitle: str = Field(default="", max_length=500)
	artist: NonEmptyStr
	instrument: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
	isPercussion: bool = False
	totalMeasures: int = Field(default=0, ge=0, le=50000)
	baseBpm: float = Field(default=100, gt=0, le=1000)
	timeSignature: TimeSignaturePayload
	sourceFormat: Literal["musicxml", "xml", "mxl", "terr", "lilypond"]
	originalFileName: NonEmptyStr
	contentHash: ShortIdStr
	syncConfig: SyncConfig
	hasAudio: bool = False
	audioFileName: str | None = Field(default=None, max_length=300)
	audioFilePath: str | None = Field(default=None, max_length=2000)
	audioDurationSeconds: float | None = Field(default=None, ge=0, le=86400)
	isBuiltInDefault: bool | None = None
	favorite: bool = False
	lastOpenedAt: int | None = Field(default=None, ge=0)
	tags: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]] = Field(
		default_factory=list, max_length=50
	)
	collectionIds: list[ShortIdStr] = Field(default_factory=list, max_length=50)
	keySignature: str | None = Field(default=None, max_length=60)
	difficulty: str | None = Field(default=None, max_length=60)
	studyNotes: str | None = Field(default=None, max_length=10000)
	createdAt: int | None = Field(default=None, ge=0)
	updatedAt: int | None = Field(default=None, ge=0)
	xmlContent: str = Field(min_length=1, max_length=20_000_000)
	sourceContent: str | None = Field(default=None, max_length=20_000_000)
	scoreModel: dict[str, Any]


class MetadataPatch(BaseModel):
	title: str | None = Field(default=None, max_length=300)
	artist: str | None = Field(default=None, max_length=300)
	subtitle: str | None = Field(default=None, max_length=500)
	instrument: str | None = Field(default=None, max_length=200)

	@field_validator("title", "artist", "instrument")
	@classmethod
	def validate_non_empty_when_present(cls, value: str | None) -> str | None:
		if value is None:
			return None
		stripped = value.strip()
		if not stripped:
			raise ValueError("El campo no puede quedar vacío.")
		return stripped


class OrganizationPatch(BaseModel):
	favorite: bool | None = None
	tags: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]] | None = Field(
		default=None, max_length=50
	)
	collectionIds: list[ShortIdStr] | None = Field(default=None, max_length=50)
	lastOpenedAt: int | None = Field(default=None, ge=0)
	keySignature: str | None = Field(default=None, max_length=60)
	difficulty: str | None = Field(default=None, max_length=60)
	studyNotes: str | None = Field(default=None, max_length=10000)
	touchUpdatedAt: bool | None = None


class CollectionPayload(BaseModel):
	id: ShortIdStr
	name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
	order: int = Field(default=0, ge=0, le=10000)
	createdAt: int | None = Field(default=None, ge=0)


class AudioLinkPayload(BaseModel):
	filePath: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
	fileName: str | None = Field(default=None, max_length=300)
	mimeType: str | None = Field(default=None, max_length=120)
	sizeBytes: int | None = Field(default=None, ge=0)
	durationSeconds: float = Field(default=0, ge=0, le=86400)


class AudioDurationPayload(BaseModel):
	durationSeconds: float = Field(ge=0, le=86400)


class BulkDeletePayload(BaseModel):
	songIds: list[ShortIdStr] = Field(max_length=1000)


class BulkOrganizationPayload(BaseModel):
	songIds: list[ShortIdStr] = Field(min_length=1, max_length=1000)
	collectionId: ShortIdStr
	assign: bool
	touchUpdatedAt: bool = True


class MetaPayload(BaseModel):
	value: Any


@app.get("/api/health")
def health() -> dict[str, str]:
	return {"status": "ok"}


@app.get("/api/storage-info")
def storage_info() -> dict[str, Any]:
	return db.get_storage_info()


@app.get("/api/songs")
def list_songs(
	q: str | None = Query(default=None, max_length=200),
	instrument: str | None = Query(default=None, max_length=120),
	favorite: bool | None = Query(default=None),
	sort: Literal["updatedAt", "lastOpenedAt", "title", "artist", "baseBpm", "totalMeasures"] = Query(
		default="updatedAt"
	),
	dir: Literal["asc", "desc"] = Query(default="desc"),
	limit: int | None = Query(default=None, ge=1, le=5000),
	offset: int = Query(default=0, ge=0, le=100000),
) -> list[dict[str, Any]]:
	"""Lista resúmenes de partituras con filtros, ordenamiento y paginación opcionales."""
	return db.list_song_summaries(
		q=q,
		instrument=instrument,
		favorite=favorite,
		sort_by=sort,
		sort_dir=dir,
		limit=limit,
		offset=offset,
	)


@app.post("/api/songs", response_model=None)
def create_or_update_song(payload: SongPayload) -> dict[str, Any] | JSONResponse:
	"""Crea o actualiza una partitura validada y rechaza hashes duplicados con HTTP 409."""
	try:
		return db.save_song(payload.model_dump(exclude_none=False))
	except db.DuplicateSongHashError as err:
		return JSONResponse(
			status_code=409,
			content={
				"detail": f'Esta partitura ya existe en tu biblioteca como "{err.existing["title"]}".',
				"code": "duplicate",
				"existing": err.existing,
			},
		)


@app.get("/api/songs/by-hash/{content_hash}")
def get_song_by_hash(content_hash: str) -> dict[str, Any]:
	"""Busca una partitura por su hash de contenido sin descargar el catálogo completo."""
	song = db.find_song_by_hash(content_hash)
	if not song:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return song


@app.post("/api/songs/bulk-organization")
def bulk_update_organization(payload: BulkOrganizationPayload) -> list[dict[str, Any]]:
	"""Asigna o quita una colección a varias obras en una única operación atómica."""
	return db.update_songs_organization_bulk(
		payload.songIds,
		payload.collectionId,
		payload.assign,
		touch_updated_at=payload.touchUpdatedAt,
	)


@app.get("/api/songs/{song_id}/summary")
def get_song_summary_endpoint(song_id: str) -> dict[str, Any]:
	"""Devuelve solo el resumen liviano de una obra sin XML ni scoreModel."""
	song = db.get_song_summary(song_id)
	if not song:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return song


@app.get("/api/songs/{song_id}")
def get_song(song_id: str) -> dict[str, Any]:
	song = db.get_full_song(song_id)
	if not song:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return song


@app.patch("/api/songs/{song_id}/metadata")
def patch_metadata(song_id: str, patch: MetadataPatch) -> dict[str, Any]:
	updated = db.update_song_metadata(song_id, patch.model_dump(exclude_unset=True))
	if not updated:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return updated


@app.put("/api/songs/{song_id}/sync")
def put_sync(song_id: str, sync_config: SyncConfig) -> dict[str, Any]:
	updated = db.update_sync_config(song_id, sync_config.model_dump())
	if not updated:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return updated


@app.patch("/api/songs/{song_id}/organization")
def patch_organization(song_id: str, patch: OrganizationPatch) -> dict[str, Any]:
	updated = db.update_song_organization(song_id, patch.model_dump(exclude_unset=True))
	if not updated:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return updated


@app.delete("/api/songs/{song_id}")
def remove_song(song_id: str) -> dict[str, bool]:
	deleted = db.delete_song(song_id)
	if not deleted:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return {"deleted": True}


@app.post("/api/songs/bulk-delete")
def bulk_remove_songs(payload: BulkDeletePayload) -> dict[str, int]:
	count = db.delete_songs_bulk(payload.songIds)
	return {"deletedCount": count}


@app.put("/api/songs/{song_id}/audio")
def link_audio(song_id: str, payload: AudioLinkPayload) -> dict[str, Any]:
	_validate_audio_extension(payload.filePath)
	resolved = Path(payload.filePath).expanduser().resolve()
	if not resolved.exists() or not resolved.is_file():
		raise HTTPException(status_code=400, detail=f"No se encontró el archivo de audio en: {resolved}")

	guessed_mime, _ = mimetypes.guess_type(resolved.name)
	mime_type = payload.mimeType or guessed_mime or "audio/mpeg"
	file_name = payload.fileName or resolved.name
	size_bytes = payload.sizeBytes if payload.sizeBytes is not None else resolved.stat().st_size

	record = db.link_audio_file(
		song_id=song_id,
		file_path=str(resolved),
		file_name=file_name,
		mime_type=mime_type,
		size_bytes=size_bytes,
		duration_seconds=payload.durationSeconds,
	)
	if not record:
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return record


@app.post("/api/songs/{song_id}/audio/upload")
async def upload_audio_to_local_dir(
	song_id: str,
	file: Annotated[UploadFile, File()],
	durationSeconds: Annotated[float, Form(ge=0, le=86400)] = 0,
) -> dict[str, Any]:
	"""Guarda una copia local en `DB/partituras_audio/` vía streaming validando obra, extensión y tamaño."""
	if not db.get_song_summary(song_id):
		await file.close()
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")

	raw_name = Path(file.filename or "").name
	_validate_audio_extension(raw_name)
	if file.content_type and file.content_type.startswith(("text/", "image/")):
		await file.close()
		raise HTTPException(status_code=400, detail=f"Tipo de archivo no permitido: {file.content_type}")

	safe_song_id = re.sub(r"[^a-zA-Z0-9_-]+", "_", song_id)
	safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", raw_name or "audio.mp3")
	target_path = db.get_audio_storage_dir() / f"{safe_song_id}_{safe_name}"
	max_bytes = get_max_audio_upload_bytes()
	total_bytes = 0

	try:
		with target_path.open("wb") as out_file:
			while chunk := await file.read(AUDIO_STREAM_CHUNK_BYTES):
				total_bytes += len(chunk)
				if total_bytes > max_bytes:
					raise HTTPException(
						status_code=413,
						detail=f"El archivo de audio supera el límite máximo de {max_bytes} bytes.",
					)
				out_file.write(chunk)
	except Exception:
		target_path.unlink(missing_ok=True)
		raise
	finally:
		await file.close()

	mime_type = file.content_type or mimetypes.guess_type(safe_name)[0] or "audio/mpeg"
	record = db.link_audio_file(
		song_id=song_id,
		file_path=str(target_path),
		file_name=raw_name or safe_name,
		mime_type=mime_type,
		size_bytes=total_bytes,
		duration_seconds=durationSeconds,
	)
	if not record:
		target_path.unlink(missing_ok=True)
		raise HTTPException(status_code=404, detail="Partitura no encontrada.")
	return record


@app.get("/api/songs/{song_id}/audio")
def stream_audio(song_id: str) -> FileResponse:
	link = db.get_audio_link(song_id)
	if not link:
		raise HTTPException(status_code=404, detail="Esta partitura no tiene audio asociado.")

	audio_path = Path(link["filePath"])
	_validate_audio_extension(audio_path.name)
	if not audio_path.exists() or not audio_path.is_file():
		raise HTTPException(status_code=404, detail=f"El archivo de audio no existe en disco: {audio_path}")

	return FileResponse(path=audio_path, media_type=link["mimeType"], filename=link["fileName"])


@app.patch("/api/songs/{song_id}/audio/duration")
def patch_audio_duration(song_id: str, payload: AudioDurationPayload) -> dict[str, bool]:
	db.update_audio_duration(song_id, payload.durationSeconds)
	return {"updated": True}


@app.delete("/api/songs/{song_id}/audio")
def unlink_audio(song_id: str) -> dict[str, bool]:
	db.remove_audio_link(song_id)
	return {"deleted": True}


@app.get("/api/collections")
def get_collections() -> list[dict[str, Any]]:
	return db.list_collections()


@app.post("/api/collections")
def upsert_collection(payload: CollectionPayload) -> dict[str, Any]:
	return db.save_collection(payload.model_dump())


@app.delete("/api/collections/{collection_id}")
def remove_collection(collection_id: str) -> dict[str, bool]:
	db.delete_collection(collection_id)
	return {"deleted": True}


@app.get("/api/meta/{key}")
def read_meta(key: str) -> dict[str, Any]:
	return {"key": key, "value": db.get_meta(key)}


@app.put("/api/meta/{key}")
def write_meta(key: str, payload: MetaPayload) -> dict[str, Any]:
	db.set_meta(key, payload.value)
	return {"key": key, "value": payload.value}


@app.delete("/api/meta/{key}")
def remove_meta(key: str) -> dict[str, bool]:
	db.delete_meta(key)
	return {"deleted": True}


@app.post("/api/reset")
def reset_db_for_tests() -> dict[str, bool]:
	"""Limpia la base únicamente cuando las rutas de prueba están habilitadas explícitamente."""
	if os.environ.get("PARTITURAS_ENABLE_TEST_ROUTES") != "1":
		raise HTTPException(status_code=404, detail="Ruta no disponible.")
	db.reset_all_tables()
	return {"reset": True}


if DIST_DIR.exists():
	app.mount("/", StaticFiles(directory=DIST_DIR, html=True), name="static")


if __name__ == "__main__":
	cfg = db.load_partituras_config()
	host = os.environ.get("PARTITURAS_HOST", str(cfg.get("host", "127.0.0.1")))
	port = int(os.environ.get("PARTITURAS_PORT", str(cfg.get("port", 17294))))
	uvicorn.run("server:app", host=host, port=port, reload=False)
