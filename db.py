"""db.py — Capa de persistencia SQLite para Las Partituras del Carpincho.

Centraliza la base de datos SQLite en `DB/partituras.db` para que todas las partituras,
modelos musicales, calibraciones, colecciones, preferencias y rutas de audio queden
respaldados automáticamente por `carpincho_backup.py`.

Uso:
    import db
    db.init_db()
    songs = db.list_song_summaries()
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import sqlite3
import sys
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from typing import Any

APP_DIR = Path(__file__).resolve().parent
logger = logging.getLogger(__name__)


def get_carpincho_config_dir() -> Path:
	"""Devuelve el directorio de configuración unificado (~/.config/carpincho o equivalente)."""
	env_cfg = os.environ.get("CARPINCHO_CONFIG_DIR", "").strip()
	if env_cfg:
		cfg_dir = Path(env_cfg).expanduser().resolve()
	elif sys.platform == "win32":
		cfg_dir = Path(os.environ.get("APPDATA", str(Path.home() / "AppData" / "Roaming"))) / "carpincho"
	elif sys.platform == "darwin":
		cfg_dir = Path.home() / "Library" / "Application Support" / "carpincho"
	else:
		cfg_dir = Path(os.environ.get("XDG_CONFIG_HOME", str(Path.home() / ".config"))) / "carpincho"
	cfg_dir.mkdir(parents=True, exist_ok=True)
	return cfg_dir


def get_carpincho_data_dir() -> Path:
	"""Devuelve el directorio de datos unificado (~/.local/share/carpincho o equivalente)."""
	env_data = os.environ.get("CARPINCHO_DATA_DIR", "").strip()
	if env_data:
		db_dir = Path(env_data).expanduser().resolve()
	elif sys.platform == "win32":
		db_dir = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local"))) / "carpincho"
	elif sys.platform == "darwin":
		db_dir = Path.home() / "Library" / "Application Support" / "carpincho"
	else:
		db_dir = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local" / "share"))) / "carpincho"
	db_dir.mkdir(parents=True, exist_ok=True)
	return db_dir


def load_partituras_config() -> dict[str, Any]:
	"""Carga partituras.json desde el directorio de configuración si existe."""
	cfg_file = get_carpincho_config_dir() / "partituras.json"
	if cfg_file.is_file():
		try:
			data = json.loads(cfg_file.read_text(encoding="utf-8"))
			if isinstance(data, dict):
				return data
		except (OSError, ValueError):
			pass
	return {}


class DuplicateSongHashError(Exception):
	"""Se lanza al intentar guardar una obra cuyo content_hash ya pertenece a otra partitura."""

	def __init__(self, existing: dict[str, Any]) -> None:
		self.existing = existing
		super().__init__(f'Ya existe una partitura con ese hash: "{existing.get("title", "")}".')


def get_db_path() -> Path:
	"""Devuelve la ruta al archivo SQLite (por defecto `~/.local/share/carpincho/partituras.db`)."""
	override = os.environ.get("PARTITURAS_DB_PATH", "").strip()
	if override:
		return Path(override).expanduser().resolve()
	return get_carpincho_data_dir() / "partituras.db"


def get_audio_storage_dir() -> Path:
	"""Carpeta local para copias de audio subidas desde el navegador cuando no se pasa una ruta en disco."""
	override = os.environ.get("PARTITURAS_AUDIO_DIR")
	if override:
		audio_dir = Path(override).expanduser().resolve()
	else:
		audio_dir = get_db_path().parent / "partituras_audio"
	audio_dir.mkdir(parents=True, exist_ok=True)
	return audio_dir


@contextmanager
def get_db_cursor() -> Generator[sqlite3.Cursor, None, None]:
	"""Provee un cursor SQLite con claves foráneas activas y commit/rollback automático."""
	db_path = get_db_path()
	db_path.parent.mkdir(parents=True, exist_ok=True)
	conn = sqlite3.connect(db_path, timeout=10.0)
	conn.row_factory = sqlite3.Row
	conn.execute("PRAGMA foreign_keys = ON")
	cursor = conn.cursor()
	try:
		yield cursor
		conn.commit()
	except Exception:
		conn.rollback()
		raise
	finally:
		conn.close()


def init_db() -> None:
	"""Crea las tablas e índices de `partituras.db` si todavía no existen."""
	with get_db_cursor() as cur:
		cur.execute("PRAGMA journal_mode = WAL")
		cur.executescript(
			"""
			CREATE TABLE IF NOT EXISTS songs (
				id TEXT PRIMARY KEY,
				title TEXT NOT NULL,
				subtitle TEXT NOT NULL DEFAULT '',
				artist TEXT NOT NULL,
				instrument TEXT NOT NULL,
				is_percussion INTEGER NOT NULL DEFAULT 0,
				total_measures INTEGER NOT NULL DEFAULT 0,
				base_bpm REAL NOT NULL DEFAULT 100,
				time_signature_json TEXT NOT NULL,
				source_format TEXT NOT NULL,
				original_file_name TEXT NOT NULL,
				content_hash TEXT NOT NULL,
				sync_config_json TEXT NOT NULL,
				has_audio INTEGER NOT NULL DEFAULT 0,
				audio_file_name TEXT,
				audio_duration_seconds REAL,
				is_built_in_default INTEGER NOT NULL DEFAULT 0,
				favorite INTEGER NOT NULL DEFAULT 0,
				last_opened_at INTEGER,
				tags_json TEXT NOT NULL DEFAULT '[]',
				collection_ids_json TEXT NOT NULL DEFAULT '[]',
				key_signature TEXT,
				difficulty TEXT,
				study_notes TEXT,
				created_at INTEGER NOT NULL,
				updated_at INTEGER NOT NULL
			);

			CREATE INDEX IF NOT EXISTS idx_songs_updated_at ON songs(updated_at DESC);
			CREATE INDEX IF NOT EXISTS idx_songs_favorite ON songs(favorite);
			CREATE INDEX IF NOT EXISTS idx_songs_last_opened_at ON songs(last_opened_at DESC);
			CREATE INDEX IF NOT EXISTS idx_songs_instrument ON songs(instrument);
			CREATE INDEX IF NOT EXISTS idx_songs_artist ON songs(artist COLLATE NOCASE);
			CREATE INDEX IF NOT EXISTS idx_songs_title ON songs(title COLLATE NOCASE);

			CREATE TABLE IF NOT EXISTS score_files (
				song_id TEXT PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
				xml_content TEXT NOT NULL,
				source_content TEXT,
				updated_at INTEGER NOT NULL
			);

			CREATE TABLE IF NOT EXISTS score_models (
				song_id TEXT PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
				model_json TEXT NOT NULL,
				updated_at INTEGER NOT NULL
			);

			CREATE TABLE IF NOT EXISTS audio_links (
				song_id TEXT PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
				file_path TEXT NOT NULL,
				file_name TEXT NOT NULL,
				mime_type TEXT NOT NULL DEFAULT 'audio/mpeg',
				size_bytes INTEGER NOT NULL DEFAULT 0,
				duration_seconds REAL NOT NULL DEFAULT 0,
				updated_at INTEGER NOT NULL
			);

			CREATE TABLE IF NOT EXISTS collections (
				id TEXT PRIMARY KEY,
				name TEXT NOT NULL,
				sort_order INTEGER NOT NULL DEFAULT 0,
				created_at INTEGER NOT NULL
			);

			CREATE TABLE IF NOT EXISTS meta (
				key TEXT PRIMARY KEY,
				value_json TEXT NOT NULL
			);
			"""
		)
		cols = {row["name"] for row in cur.execute("PRAGMA table_info(score_files)").fetchall()}
		if "source_content" not in cols:
			cur.execute("ALTER TABLE score_files ADD COLUMN source_content TEXT")

		dups = cur.execute(
			"SELECT content_hash, GROUP_CONCAT(id) AS ids, COUNT(*) AS c FROM songs GROUP BY content_hash HAVING c > 1"
		).fetchall()
		if dups:
			details = ", ".join(f"{row['content_hash']} (ids: {row['ids']})" for row in dups)
			logger.warning(
				"Se detectaron partituras con content_hash duplicado; resolvelas antes de activar el índice UNIQUE: %s",
				details,
			)
		else:
			indexes = cur.execute("PRAGMA index_list(songs)").fetchall()
			existing_idx = next((row for row in indexes if row["name"] == "idx_songs_content_hash"), None)
			if existing_idx and not bool(existing_idx["unique"]):
				cur.execute("DROP INDEX idx_songs_content_hash")
			cur.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_songs_content_hash ON songs(content_hash)")


def _cleanup_uploaded_audio_file(file_path: str | None) -> None:
	"""Elimina una copia local en disco solo si reside dentro de `partituras_audio/`."""
	if not file_path:
		return
	try:
		audio_dir = get_audio_storage_dir().resolve()
		resolved = Path(file_path).resolve()
		if resolved.is_relative_to(audio_dir) and resolved.is_file():
			resolved.unlink(missing_ok=True)
	except OSError:
		logger.warning("No se pudo limpiar la copia local de audio en: %s", file_path)


def _row_to_summary(row: sqlite3.Row, audio_path: str | None = None) -> dict[str, Any]:
	"""Convierte una fila SQLite de `songs` al objeto `SongSummary` esperado por el frontend."""
	summary: dict[str, Any] = {
		"id": row["id"],
		"title": row["title"],
		"subtitle": row["subtitle"] or "",
		"artist": row["artist"],
		"instrument": row["instrument"],
		"isPercussion": bool(row["is_percussion"]),
		"totalMeasures": int(row["total_measures"]),
		"baseBpm": float(row["base_bpm"]),
		"timeSignature": json.loads(row["time_signature_json"]),
		"sourceFormat": row["source_format"],
		"originalFileName": row["original_file_name"],
		"contentHash": row["content_hash"],
		"syncConfig": json.loads(row["sync_config_json"]),
		"hasAudio": bool(row["has_audio"]),
		"favorite": bool(row["favorite"]),
		"tags": json.loads(row["tags_json"] or "[]"),
		"collectionIds": json.loads(row["collection_ids_json"] or "[]"),
		"createdAt": int(row["created_at"]),
		"updatedAt": int(row["updated_at"]),
	}
	if row["audio_file_name"] is not None:
		summary["audioFileName"] = row["audio_file_name"]
	if row["audio_duration_seconds"] is not None:
		summary["audioDurationSeconds"] = float(row["audio_duration_seconds"])
	if audio_path is not None:
		summary["audioFilePath"] = audio_path
	if row["is_built_in_default"]:
		summary["isBuiltInDefault"] = True
	if row["last_opened_at"] is not None:
		summary["lastOpenedAt"] = int(row["last_opened_at"])
	if row["key_signature"] is not None:
		summary["keySignature"] = row["key_signature"]
	if row["difficulty"] is not None:
		summary["difficulty"] = row["difficulty"]
	if row["study_notes"] is not None:
		summary["studyNotes"] = row["study_notes"]
	return summary


_SORT_COLUMNS: dict[str, str] = {
	"updatedAt": "s.updated_at",
	"lastOpenedAt": "COALESCE(s.last_opened_at, 0)",
	"title": "s.title COLLATE NOCASE",
	"artist": "s.artist COLLATE NOCASE",
	"baseBpm": "s.base_bpm",
	"totalMeasures": "s.total_measures",
}


def list_song_summaries(
	*,
	q: str | None = None,
	instrument: str | None = None,
	favorite: bool | None = None,
	sort_by: str = "updatedAt",
	sort_dir: str = "desc",
	limit: int | None = None,
	offset: int = 0,
) -> list[dict[str, Any]]:
	"""Lista resúmenes livianos con filtro, ordenamiento y paginación opcionales en SQLite."""
	clauses: list[str] = []
	params: list[Any] = []

	if q and q.strip():
		like_pattern = f"%{q.strip().lower()}%"
		clauses.append("(LOWER(s.title) LIKE ? OR LOWER(s.artist) LIKE ? OR LOWER(s.subtitle) LIKE ?)")
		params.extend([like_pattern, like_pattern, like_pattern])

	if instrument and instrument.strip() and instrument.strip() != "all":
		clauses.append("s.instrument = ?")
		params.append(instrument.strip())

	if favorite is not None:
		clauses.append("s.favorite = ?")
		params.append(1 if favorite else 0)

	where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
	order_col = _SORT_COLUMNS.get(sort_by, "s.updated_at")
	order_dir = "ASC" if sort_dir.lower() == "asc" else "DESC"
	order_sql = f"ORDER BY {order_col} {order_dir}, s.updated_at DESC"

	limit_sql = ""
	if limit is not None:
		limit_sql = "LIMIT ? OFFSET ?"
		params.extend([max(1, int(limit)), max(0, int(offset))])
	elif offset > 0:
		limit_sql = "LIMIT -1 OFFSET ?"
		params.append(max(0, int(offset)))

	sql = f"""
		SELECT s.*, a.file_path AS audio_file_path
		FROM songs s
		LEFT JOIN audio_links a ON a.song_id = s.id
		{where_sql}
		{order_sql}
		{limit_sql}
	"""
	with get_db_cursor() as cur:
		rows = cur.execute(sql, params).fetchall()
		return [_row_to_summary(row, row["audio_file_path"]) for row in rows]


def get_song_summary(song_id: str) -> dict[str, Any] | None:
	"""Obtiene el resumen de una obra por ID."""
	with get_db_cursor() as cur:
		row = cur.execute(
			"""
			SELECT s.*, a.file_path AS audio_file_path
			FROM songs s
			LEFT JOIN audio_links a ON a.song_id = s.id
			WHERE s.id = ?
			""",
			(song_id,),
		).fetchone()
		return _row_to_summary(row, row["audio_file_path"]) if row else None


def find_song_by_hash(content_hash: str) -> dict[str, Any] | None:
	"""Busca si ya existe una obra con el mismo hash de contenido."""
	with get_db_cursor() as cur:
		row = cur.execute(
			"""
			SELECT s.*, a.file_path AS audio_file_path
			FROM songs s
			LEFT JOIN audio_links a ON a.song_id = s.id
			WHERE s.content_hash = ?
			LIMIT 1
			""",
			(content_hash,),
		).fetchone()
		return _row_to_summary(row, row["audio_file_path"]) if row else None


def get_full_song(song_id: str) -> dict[str, Any] | None:
	"""Hidrata una obra completa con `xmlContent` y `scoreModel` para el visor."""
	with get_db_cursor() as cur:
		song_row = cur.execute(
			"""
			SELECT s.*, a.file_path AS audio_file_path
			FROM songs s
			LEFT JOIN audio_links a ON a.song_id = s.id
			WHERE s.id = ?
			""",
			(song_id,),
		).fetchone()
		if not song_row:
			return None
		file_row = cur.execute(
			"SELECT xml_content, source_content FROM score_files WHERE song_id = ?", (song_id,)
		).fetchone()
		model_row = cur.execute("SELECT model_json FROM score_models WHERE song_id = ?", (song_id,)).fetchone()
		if not file_row or not model_row:
			return None

		full = _row_to_summary(song_row, song_row["audio_file_path"])
		full["xmlContent"] = file_row["xml_content"]
		if file_row["source_content"] is not None:
			full["sourceContent"] = file_row["source_content"]
		full["scoreModel"] = json.loads(model_row["model_json"])
		return full


def save_song(payload: dict[str, Any]) -> dict[str, Any]:
	"""Inserta o actualiza una partitura completa (resumen + XML + modelo)."""
	existing = find_song_by_hash(payload["contentHash"])
	if existing and existing["id"] != payload["id"]:
		raise DuplicateSongHashError(existing)

	now = int(time.time() * 1000)
	created_at = int(payload.get("createdAt") or now)
	updated_at = int(payload.get("updatedAt") or now)

	try:
		with get_db_cursor() as cur:
			cur.execute(
				"""
				INSERT INTO songs (
					id, title, subtitle, artist, instrument, is_percussion, total_measures,
					base_bpm, time_signature_json, source_format, original_file_name, content_hash,
					sync_config_json, has_audio, audio_file_name, audio_duration_seconds,
					is_built_in_default, favorite, last_opened_at, tags_json, collection_ids_json,
					key_signature, difficulty, study_notes, created_at, updated_at
				) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
				ON CONFLICT(id) DO UPDATE SET
					title = excluded.title,
					subtitle = excluded.subtitle,
					artist = excluded.artist,
					instrument = excluded.instrument,
					is_percussion = excluded.is_percussion,
					total_measures = excluded.total_measures,
					base_bpm = excluded.base_bpm,
					time_signature_json = excluded.time_signature_json,
					source_format = excluded.source_format,
					original_file_name = excluded.original_file_name,
					content_hash = excluded.content_hash,
					sync_config_json = excluded.sync_config_json,
					has_audio = excluded.has_audio,
					audio_file_name = excluded.audio_file_name,
					audio_duration_seconds = excluded.audio_duration_seconds,
					is_built_in_default = excluded.is_built_in_default,
					favorite = excluded.favorite,
					last_opened_at = excluded.last_opened_at,
					tags_json = excluded.tags_json,
					collection_ids_json = excluded.collection_ids_json,
					key_signature = excluded.key_signature,
					difficulty = excluded.difficulty,
					study_notes = excluded.study_notes,
					updated_at = excluded.updated_at
				""",
				(
					payload["id"],
					payload["title"],
					payload.get("subtitle", ""),
					payload["artist"],
					payload["instrument"],
					1 if payload.get("isPercussion") else 0,
					int(payload.get("totalMeasures", 0)),
					float(payload.get("baseBpm", 100)),
					json.dumps(payload["timeSignature"]),
					payload["sourceFormat"],
					payload["originalFileName"],
					payload["contentHash"],
					json.dumps(payload["syncConfig"]),
					1 if payload.get("hasAudio") else 0,
					payload.get("audioFileName"),
					payload.get("audioDurationSeconds"),
					1 if payload.get("isBuiltInDefault") else 0,
					1 if payload.get("favorite") else 0,
					payload.get("lastOpenedAt"),
					json.dumps(payload.get("tags") or []),
					json.dumps(payload.get("collectionIds") or []),
					payload.get("keySignature"),
					payload.get("difficulty"),
					payload.get("studyNotes"),
					created_at,
					updated_at,
				),
			)

			if "xmlContent" in payload:
				cur.execute(
					"""
					INSERT INTO score_files (song_id, xml_content, source_content, updated_at)
					VALUES (?, ?, ?, ?)
					ON CONFLICT(song_id) DO UPDATE SET
						xml_content = excluded.xml_content,
						source_content = COALESCE(excluded.source_content, score_files.source_content),
						updated_at = excluded.updated_at
					""",
					(payload["id"], payload["xmlContent"], payload.get("sourceContent"), updated_at),
				)

			if "scoreModel" in payload:
				cur.execute(
					"""
					INSERT INTO score_models (song_id, model_json, updated_at)
					VALUES (?, ?, ?)
					ON CONFLICT(song_id) DO UPDATE SET
						model_json = excluded.model_json,
						updated_at = excluded.updated_at
					""",
					(payload["id"], json.dumps(payload["scoreModel"]), updated_at),
				)
	except sqlite3.IntegrityError as exc:
		dup = find_song_by_hash(payload["contentHash"])
		if dup and dup["id"] != payload["id"]:
			raise DuplicateSongHashError(dup) from exc
		raise

	saved = get_song_summary(payload["id"])
	assert saved is not None
	return saved


def update_song_metadata(song_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
	"""Actualiza metadatos editables de una obra permitiendo limpiar campos opcionales."""
	now = int(time.time() * 1000)
	with get_db_cursor() as cur:
		row = cur.execute("SELECT * FROM songs WHERE id = ?", (song_id,)).fetchone()
		if not row:
			return None

		title = patch["title"].strip() if "title" in patch and isinstance(patch["title"], str) else row["title"]
		artist = patch["artist"].strip() if "artist" in patch and isinstance(patch["artist"], str) else row["artist"]
		subtitle = (
			patch["subtitle"].strip() if "subtitle" in patch and isinstance(patch["subtitle"], str) else row["subtitle"]
		)
		instrument = (
			patch["instrument"].strip()
			if "instrument" in patch and isinstance(patch["instrument"], str)
			else row["instrument"]
		)

		cur.execute(
			"""
			UPDATE songs
			SET title = ?, artist = ?, subtitle = ?, instrument = ?, updated_at = ?
			WHERE id = ?
			""",
			(
				title or row["title"],
				artist or row["artist"],
				subtitle,
				instrument or row["instrument"],
				now,
				song_id,
			),
		)
	return get_song_summary(song_id)


def update_sync_config(song_id: str, sync_config: dict[str, Any]) -> dict[str, Any] | None:
	"""Guarda la calibración de sincronización de una obra."""
	now = int(time.time() * 1000)
	with get_db_cursor() as cur:
		res = cur.execute(
			"UPDATE songs SET sync_config_json = ?, updated_at = ? WHERE id = ?",
			(json.dumps(sync_config), now, song_id),
		)
		if res.rowcount == 0:
			return None
	return get_song_summary(song_id)


def update_song_organization(song_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
	"""Actualiza favorita, etiquetas, colecciones, notas o marca de última apertura."""
	now = int(time.time() * 1000)
	with get_db_cursor() as cur:
		row = cur.execute("SELECT * FROM songs WHERE id = ?", (song_id,)).fetchone()
		if not row:
			return None

		favorite = (1 if patch["favorite"] else 0) if "favorite" in patch else row["favorite"]
		tags_json = json.dumps(patch["tags"]) if "tags" in patch else row["tags_json"]
		collection_ids_json = (
			json.dumps(patch["collectionIds"]) if "collectionIds" in patch else row["collection_ids_json"]
		)
		last_opened_at = patch["lastOpenedAt"] if "lastOpenedAt" in patch else row["last_opened_at"]
		key_signature = patch["keySignature"] if "keySignature" in patch else row["key_signature"]
		difficulty = patch["difficulty"] if "difficulty" in patch else row["difficulty"]
		study_notes = patch["studyNotes"] if "studyNotes" in patch else row["study_notes"]
		updated_at = now if patch.get("touchUpdatedAt", True) else row["updated_at"]

		cur.execute(
			"""
			UPDATE songs
			SET favorite = ?, tags_json = ?, collection_ids_json = ?, last_opened_at = ?,
			    key_signature = ?, difficulty = ?, study_notes = ?, updated_at = ?
			WHERE id = ?
			""",
			(
				favorite,
				tags_json,
				collection_ids_json,
				last_opened_at,
				key_signature,
				difficulty,
				study_notes,
				updated_at,
				song_id,
			),
		)
	return get_song_summary(song_id)


def update_songs_organization_bulk(
	song_ids: list[str],
	collection_id: str,
	assign: bool,
	*,
	touch_updated_at: bool = True,
) -> list[dict[str, Any]]:
	"""Asigna o quita una colección a múltiples obras en una sola transacción SQLite."""
	unique_ids = list(dict.fromkeys(song_ids))
	if not unique_ids:
		return []

	now = int(time.time() * 1000)
	placeholders = ", ".join("?" for _ in unique_ids)

	with get_db_cursor() as cur:
		rows = cur.execute(
			f"SELECT id, collection_ids_json, updated_at FROM songs WHERE id IN ({placeholders})",
			unique_ids,
		).fetchall()
		if not rows:
			return []

		updates: list[tuple[str, int, str]] = []
		found_ids: list[str] = []
		for row in rows:
			current_ids: list[str] = json.loads(row["collection_ids_json"] or "[]")
			id_set = set(current_ids)
			if assign:
				id_set.add(collection_id)
			else:
				id_set.discard(collection_id)
			next_updated = now if touch_updated_at else int(row["updated_at"])
			updates.append((json.dumps(sorted(id_set)), next_updated, row["id"]))
			found_ids.append(row["id"])

		cur.executemany(
			"UPDATE songs SET collection_ids_json = ?, updated_at = ? WHERE id = ?",
			updates,
		)

		summary_placeholders = ", ".join("?" for _ in found_ids)
		summary_rows = cur.execute(
			f"""
			SELECT s.*, a.file_path AS audio_file_path
			FROM songs s
			LEFT JOIN audio_links a ON a.song_id = s.id
			WHERE s.id IN ({summary_placeholders})
			ORDER BY s.updated_at DESC
			""",
			found_ids,
		).fetchall()
		return [_row_to_summary(row, row["audio_file_path"]) for row in summary_rows]


def link_audio_file(
	song_id: str,
	file_path: str,
	file_name: str,
	mime_type: str = "audio/mpeg",
	size_bytes: int = 0,
	duration_seconds: float = 0,
) -> dict[str, Any] | None:
	"""Asocia una ruta de archivo de audio en disco a una partitura sin guardar BLOBs."""
	now = int(time.time() * 1000)
	old_path: str | None = None
	with get_db_cursor() as cur:
		row = cur.execute("SELECT id FROM songs WHERE id = ?", (song_id,)).fetchone()
		if not row:
			return None
		prev = cur.execute("SELECT file_path FROM audio_links WHERE song_id = ?", (song_id,)).fetchone()
		if prev and prev["file_path"] != file_path:
			old_path = prev["file_path"]
		cur.execute(
			"""
			INSERT INTO audio_links (song_id, file_path, file_name, mime_type, size_bytes, duration_seconds, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT(song_id) DO UPDATE SET
				file_path = excluded.file_path,
				file_name = excluded.file_name,
				mime_type = excluded.mime_type,
				size_bytes = excluded.size_bytes,
				duration_seconds = excluded.duration_seconds,
				updated_at = excluded.updated_at
			""",
			(song_id, file_path, file_name, mime_type, size_bytes, duration_seconds, now),
		)
		cur.execute(
			"""
			UPDATE songs
			SET has_audio = 1, audio_file_name = ?, audio_duration_seconds = ?, updated_at = ?
			WHERE id = ?
			""",
			(file_name, duration_seconds, now, song_id),
		)
	if old_path:
		_cleanup_uploaded_audio_file(old_path)
	return get_audio_link(song_id)


def get_audio_link(song_id: str) -> dict[str, Any] | None:
	"""Devuelve la ruta y metadatos del audio enlazado a una partitura."""
	with get_db_cursor() as cur:
		row = cur.execute("SELECT * FROM audio_links WHERE song_id = ?", (song_id,)).fetchone()
		if not row:
			return None
		return {
			"songId": row["song_id"],
			"filePath": row["file_path"],
			"fileName": row["file_name"],
			"mimeType": row["mime_type"],
			"sizeBytes": int(row["size_bytes"]),
			"durationSeconds": float(row["duration_seconds"]),
			"updatedAt": int(row["updated_at"]),
		}


def update_audio_duration(song_id: str, duration_seconds: float) -> None:
	"""Actualiza la duración detectada del audio sin tocar su ruta."""
	with get_db_cursor() as cur:
		cur.execute("UPDATE songs SET audio_duration_seconds = ? WHERE id = ?", (duration_seconds, song_id))
		cur.execute("UPDATE audio_links SET duration_seconds = ? WHERE song_id = ?", (duration_seconds, song_id))


def remove_audio_link(song_id: str) -> bool:
	"""Desvincula la ruta de audio de una partitura y limpia la copia subida si aplica."""
	now = int(time.time() * 1000)
	old_path: str | None = None
	deleted = False
	with get_db_cursor() as cur:
		prev = cur.execute("SELECT file_path FROM audio_links WHERE song_id = ?", (song_id,)).fetchone()
		if prev:
			old_path = prev["file_path"]
		cur.execute("DELETE FROM audio_links WHERE song_id = ?", (song_id,))
		res = cur.execute(
			"""
			UPDATE songs
			SET has_audio = 0, audio_file_name = NULL, audio_duration_seconds = NULL, updated_at = ?
			WHERE id = ?
			""",
			(now, song_id),
		)
		deleted = res.rowcount > 0
	_cleanup_uploaded_audio_file(old_path)
	return deleted


def delete_song(song_id: str) -> bool:
	"""Elimina una partitura, sus registros asociados en cascada y su copia de audio subida."""
	old_path: str | None = None
	deleted = False
	with get_db_cursor() as cur:
		prev = cur.execute("SELECT file_path FROM audio_links WHERE song_id = ?", (song_id,)).fetchone()
		if prev:
			old_path = prev["file_path"]
		res = cur.execute("DELETE FROM songs WHERE id = ?", (song_id,))
		deleted = res.rowcount > 0
	if deleted:
		_cleanup_uploaded_audio_file(old_path)
	return deleted


def delete_songs_bulk(song_ids: list[str]) -> int:
	"""Elimina múltiples partituras en una sola transacción junto con sus copias de audio subidas."""
	if not song_ids:
		return 0
	placeholders = ",".join("?" for _ in song_ids)
	old_paths: list[str] = []
	deleted_count = 0
	with get_db_cursor() as cur:
		rows = cur.execute(f"SELECT file_path FROM audio_links WHERE song_id IN ({placeholders})", song_ids).fetchall()
		old_paths = [row["file_path"] for row in rows if row["file_path"]]
		res = cur.execute(f"DELETE FROM songs WHERE id IN ({placeholders})", song_ids)
		deleted_count = res.rowcount
	for path in old_paths:
		_cleanup_uploaded_audio_file(path)
	return deleted_count


def list_collections() -> list[dict[str, Any]]:
	"""Lista las colecciones o repertorios ordenados."""
	with get_db_cursor() as cur:
		rows = cur.execute("SELECT * FROM collections ORDER BY sort_order ASC, created_at ASC").fetchall()
		return [
			{
				"id": row["id"],
				"name": row["name"],
				"order": int(row["sort_order"]),
				"createdAt": int(row["created_at"]),
			}
			for row in rows
		]


def save_collection(collection: dict[str, Any]) -> dict[str, Any]:
	"""Crea o actualiza una colección."""
	now = int(time.time() * 1000)
	created_at = int(collection.get("createdAt") or now)
	order = int(collection.get("order", 0))
	with get_db_cursor() as cur:
		cur.execute(
			"""
			INSERT INTO collections (id, name, sort_order, created_at)
			VALUES (?, ?, ?, ?)
			ON CONFLICT(id) DO UPDATE SET
				name = excluded.name,
				sort_order = excluded.sort_order
			""",
			(collection["id"], collection["name"], order, created_at),
		)
	return {"id": collection["id"], "name": collection["name"], "order": order, "createdAt": created_at}


def delete_collection(collection_id: str) -> None:
	"""Elimina una colección y la quita de todas las partituras."""
	with get_db_cursor() as cur:
		cur.execute("DELETE FROM collections WHERE id = ?", (collection_id,))
		rows = cur.execute("SELECT id, collection_ids_json FROM songs").fetchall()
		for row in rows:
			ids = json.loads(row["collection_ids_json"] or "[]")
			if collection_id in ids:
				updated = [cid for cid in ids if cid != collection_id]
				cur.execute(
					"UPDATE songs SET collection_ids_json = ? WHERE id = ?",
					(json.dumps(updated), row["id"]),
				)


def get_meta(key: str) -> Any:
	"""Lee una clave del almacén `meta` de SQLite."""
	with get_db_cursor() as cur:
		row = cur.execute("SELECT value_json FROM meta WHERE key = ?", (key,)).fetchone()
		return json.loads(row["value_json"]) if row else None


def set_meta(key: str, value: Any) -> None:
	"""Guarda una clave en `meta` de SQLite."""
	with get_db_cursor() as cur:
		cur.execute(
			"""
			INSERT INTO meta (key, value_json) VALUES (?, ?)
			ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json
			""",
			(key, json.dumps(value)),
		)


def delete_meta(key: str) -> None:
	"""Elimina una clave de `meta`."""
	with get_db_cursor() as cur:
		cur.execute("DELETE FROM meta WHERE key = ?", (key,))


def reset_all_tables() -> None:
	"""Limpia todas las tablas (exclusivo para pruebas)."""
	with get_db_cursor() as cur:
		cur.execute("DELETE FROM audio_links")
		cur.execute("DELETE FROM score_files")
		cur.execute("DELETE FROM score_models")
		cur.execute("DELETE FROM songs")
		cur.execute("DELETE FROM collections")
		cur.execute("DELETE FROM meta")


def get_storage_info() -> dict[str, Any]:
	"""Devuelve tamaño de base SQLite, carpeta de audios y espacio libre real en disco."""
	db_path = get_db_path()
	db_bytes = db_path.stat().st_size if db_path.exists() else 0
	wal_path = db_path.with_name(f"{db_path.name}-wal")
	if wal_path.exists():
		db_bytes += wal_path.stat().st_size

	audio_dir = get_audio_storage_dir()
	audio_bytes = (
		sum(item.stat().st_size for item in audio_dir.iterdir() if item.is_file()) if audio_dir.exists() else 0
	)
	usage_bytes = db_bytes + audio_bytes

	disk_target = db_path.parent if db_path.parent.exists() else APP_DIR
	disk = shutil.disk_usage(disk_target)
	return {
		"dbPath": str(db_path),
		"dbBytes": db_bytes,
		"audioBytes": audio_bytes,
		"freeDiskBytes": int(disk.free),
		"usageBytes": usage_bytes,
		"quotaBytes": int(disk.total),
		"persisted": True,
	}
