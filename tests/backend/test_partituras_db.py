"""
Pruebas TDD para el backend SQLite de Las Partituras del Carpincho y su integración con carpincho_backup.

Uso:
    pytest tests/backend/test_partituras_db.py
"""

from __future__ import annotations

import importlib.util
import sqlite3
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

APP_DIR = Path(__file__).resolve().parents[2]
SCRIPTS_DIR = APP_DIR.parent
if str(APP_DIR) not in sys.path:
	sys.path.insert(0, str(APP_DIR))


def _load_backup_module(backup_path: Path | None = None):
	target_path = backup_path or (SCRIPTS_DIR / "carpincho_backup.py")
	if not target_path.exists():
		pytest.skip(f"carpincho_backup.py no existe fuera del monorepo ({target_path})")
	spec = importlib.util.spec_from_file_location("carpincho_backup", target_path)
	assert spec and spec.loader
	mod = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(mod)
	return mod


def _sample_song_payload(song_id: str = "song-1") -> dict:
	return {
		"id": song_id,
		"title": "Chacarera del Carpincho",
		"subtitle": "En vivo",
		"artist": "Carpincho Ensemble",
		"instrument": "Batería",
		"isPercussion": True,
		"totalMeasures": 4,
		"baseBpm": 104,
		"timeSignature": {"beats": 4, "beatType": 4},
		"sourceFormat": "musicxml",
		"originalFileName": "chacarera.musicxml",
		"contentHash": f"hash-{song_id}",
		"syncConfig": {
			"initialOffsetSeconds": 0.25,
			"referenceBpm": 104,
			"playbackRate": 1,
			"anchors": [],
		},
		"hasAudio": False,
		"favorite": False,
		"tags": ["folklore", "bateria"],
		"collectionIds": [],
		"createdAt": 1700000000000,
		"updatedAt": 1700000000000,
		"xmlContent": "<score-partwise version='4.0'><work><work-title>Chacarera</work-title></work></score-partwise>",
		"scoreModel": {
			"title": "Chacarera del Carpincho",
			"artist": "Carpincho Ensemble",
			"instrument": "Batería",
			"isPercussion": True,
			"totalMeasures": 4,
			"baseBpm": 104,
			"timeSignature": {"beats": 4, "beatType": 4},
			"measures": [],
			"sections": [],
			"tempoChanges": [],
		},
	}


def test_sqlite_crud_audio_path_and_meta(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	db_path = tmp_path / "partituras.db"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	assert db_path.exists()

	client = TestClient(partituras_server.app)

	# Crear partitura
	payload = _sample_song_payload()
	res = client.post("/api/songs", json=payload)
	assert res.status_code == 200
	assert res.json()["id"] == "song-1"

	# Listar resúmenes sin incluir xmlContent ni scoreModel
	list_res = client.get("/api/songs")
	assert list_res.status_code == 200
	summaries = list_res.json()
	assert len(summaries) == 1
	assert "xmlContent" not in summaries[0]
	assert "scoreModel" not in summaries[0]

	# Cargar partitura completa bajo demanda
	full_res = client.get("/api/songs/song-1")
	assert full_res.status_code == 200
	assert "<score-partwise" in full_res.json()["xmlContent"]
	assert full_res.json()["scoreModel"]["totalMeasures"] == 4

	# Limpiar subtítulo explícitamente a vacío
	patch_res = client.patch(
		"/api/songs/song-1/metadata",
		json={"title": "Chacarera Nueva", "artist": "Carpincho Ensemble", "subtitle": "", "instrument": "Batería"},
	)
	assert patch_res.status_code == 200
	assert patch_res.json()["subtitle"] == ""
	assert patch_res.json()["title"] == "Chacarera Nueva"

	# Asociar audio solo por ruta en disco (sin BLOB en SQLite)
	audio_file = tmp_path / "pista.mp3"
	audio_file.write_bytes(b"ID3-CARPINCHO-AUDIO")
	audio_res = client.put(
		"/api/songs/song-1/audio",
		json={"filePath": str(audio_file), "mimeType": "audio/mpeg", "durationSeconds": 182.5},
	)
	assert audio_res.status_code == 200
	assert audio_res.json()["filePath"] == str(audio_file)

	# Reproducir/stream desde la ruta guardada
	stream_res = client.get("/api/songs/song-1/audio")
	assert stream_res.status_code == 200
	assert stream_res.content == b"ID3-CARPINCHO-AUDIO"

	# Verificar que SQLite guarda solo la ruta y no BLOBs
	conn = sqlite3.connect(db_path)
	row = conn.execute("SELECT file_path, file_name FROM audio_links WHERE song_id = 'song-1'").fetchone()
	conn.close()
	assert row == (str(audio_file), "pista.mp3")

	# Meta (color-scheme sin localStorage)
	meta_put = client.put("/api/meta/color-scheme", json={"value": "dark"})
	assert meta_put.status_code == 200
	meta_get = client.get("/api/meta/color-scheme")
	assert meta_get.status_code == 200
	assert meta_get.json()["value"] == "dark"


def test_carpincho_backup_exports_and_decrypts_partituras_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	db_dir = tmp_path / "DB"
	db_dir.mkdir()
	repo_dir = db_dir / "backups"
	repo_dir.mkdir()
	db_path = db_dir / "partituras.db"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))

	import db as partituras_db

	partituras_db.init_db()
	partituras_db.save_song(_sample_song_payload("backup-test"))

	backup_mod = _load_backup_module()
	key = backup_mod.derive_key_from_password("clave-secreta-carpincho")
	exported = backup_mod.export_all_encrypted(db_dir, repo_dir, key)
	enc_file = repo_dir / "partituras.sql.enc"
	assert enc_file in exported
	assert enc_file.exists()

	decrypted_sql = backup_mod.decrypt_sql_text_per_line(enc_file.read_text(encoding="utf-8"), key)
	assert "backup-test" in decrypted_sql
	assert "Chacarera del Carpincho" in decrypted_sql


def test_audio_rejects_disallowed_extensions_and_system_files(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	db_path = tmp_path / "partituras.db"
	audio_dir = tmp_path / "partituras_audio"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))
	monkeypatch.setenv("PARTITURAS_AUDIO_DIR", str(audio_dir))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	assert client.post("/api/songs", json=_sample_song_payload("song-1")).status_code == 200

	# Intentar vincular /etc/passwd debe rechazarse con 400
	passwd_res = client.put("/api/songs/song-1/audio", json={"filePath": "/etc/passwd"})
	assert passwd_res.status_code == 400

	# Un archivo de texto real con extensión no permitida también debe rechazarse
	txt_file = tmp_path / "secreto.txt"
	txt_file.write_text("no deberia leerse como audio", encoding="utf-8")
	txt_res = client.put("/api/songs/song-1/audio", json={"filePath": str(txt_file)})
	assert txt_res.status_code == 400


def test_audio_upload_validates_song_exists_size_and_cleans_up(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	db_path = tmp_path / "partituras.db"
	audio_dir = tmp_path / "partituras_audio"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))
	monkeypatch.setenv("PARTITURAS_AUDIO_DIR", str(audio_dir))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	# Subir audio para una obra inexistente debe dar 404 sin dejar archivos huérfanos en disco
	missing_res = client.post(
		"/api/songs/no-existe/audio/upload",
		files={"file": ("pista.mp3", b"ID3-DATA", "audio/mpeg")},
		data={"durationSeconds": "10"},
	)
	assert missing_res.status_code == 404
	assert not audio_dir.exists() or list(audio_dir.iterdir()) == []

	assert client.post("/api/songs", json=_sample_song_payload("song-1")).status_code == 200

	# Extensión no permitida debe fallar con 400
	bad_ext_res = client.post(
		"/api/songs/song-1/audio/upload",
		files={"file": ("malware.exe", b"MZ...", "application/octet-stream")},
		data={"durationSeconds": "10"},
	)
	assert bad_ext_res.status_code == 400
	assert not audio_dir.exists() or list(audio_dir.iterdir()) == []

	# Límite configurable de tamaño: 256 bytes con límite 100 -> 413 y sin archivo residual
	monkeypatch.setenv("PARTITURAS_MAX_AUDIO_BYTES", "100")
	too_big_res = client.post(
		"/api/songs/song-1/audio/upload",
		files={"file": ("grande.mp3", b"A" * 256, "audio/mpeg")},
		data={"durationSeconds": "10"},
	)
	assert too_big_res.status_code == 413
	assert not audio_dir.exists() or list(audio_dir.iterdir()) == []

	# Subida válida guarda en partituras_audio/ y al desvincularlo lo borra del disco
	monkeypatch.delenv("PARTITURAS_MAX_AUDIO_BYTES", raising=False)
	ok_res = client.post(
		"/api/songs/song-1/audio/upload",
		files={"file": ("pista.mp3", b"ID3-VALID", "audio/mpeg")},
		data={"durationSeconds": "120"},
	)
	assert ok_res.status_code == 200
	uploaded_files = list(audio_dir.iterdir())
	assert len(uploaded_files) == 1
	assert uploaded_files[0].exists()

	del_audio_res = client.delete("/api/songs/song-1/audio")
	assert del_audio_res.status_code == 200
	assert list(audio_dir.iterdir()) == []

	# Al borrar la obra completa también se limpia la copia subida en partituras_audio/
	assert (
		client.post(
			"/api/songs/song-1/audio/upload",
			files={"file": ("pista2.mp3", b"ID3-VALID-2", "audio/mpeg")},
			data={"durationSeconds": "90"},
		).status_code
		== 200
	)
	assert len(list(audio_dir.iterdir())) == 1
	assert client.delete("/api/songs/song-1").status_code == 200
	assert list(audio_dir.iterdir()) == []

	# Si el audio se vincula por ruta externa (fuera de partituras_audio/), desvincular NO borra el original
	assert client.post("/api/songs", json=_sample_song_payload("song-1")).status_code == 200
	external_audio = tmp_path / "externo.wav"
	external_audio.write_bytes(b"RIFF-WAVE")
	link_res = client.put("/api/songs/song-1/audio", json={"filePath": str(external_audio)})
	assert link_res.status_code == 200
	assert client.delete("/api/songs/song-1/audio").status_code == 200
	assert external_audio.exists()


def test_reset_route_requires_env_flag(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	db_path = tmp_path / "partituras.db"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))
	monkeypatch.delenv("PARTITURAS_ENABLE_TEST_ROUTES", raising=False)

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	assert client.post("/api/songs", json=_sample_song_payload("song-1")).status_code == 200

	# En producción (sin flag) debe devolver 404 y no borrar nada
	disabled_res = client.post("/api/reset")
	assert disabled_res.status_code == 404
	assert len(client.get("/api/songs").json()) == 1

	# Con PARTITURAS_ENABLE_TEST_ROUTES=1 sí resetea
	monkeypatch.setenv("PARTITURAS_ENABLE_TEST_ROUTES", "1")
	enabled_res = client.post("/api/reset")
	assert enabled_res.status_code == 200
	assert client.get("/api/songs").json() == []


def test_duplicate_content_hash_returns_409_with_existing_summary(
	tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
	db_path = tmp_path / "partituras.db"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	p1 = _sample_song_payload("song-1")
	p1["contentHash"] = "hash-unico-carpincho"
	assert client.post("/api/songs", json=p1).status_code == 200

	# Distinto id pero mismo contentHash -> 409 con código y resumen existente
	p2 = _sample_song_payload("song-2")
	p2["contentHash"] = "hash-unico-carpincho"
	dup_res = client.post("/api/songs", json=p2)
	assert dup_res.status_code == 409
	body = dup_res.json()
	assert body["code"] == "duplicate"
	assert body["existing"]["id"] == "song-1"

	# Actualizar la misma obra (mismo id) con mismo o nuevo hash debe seguir devolviendo 200
	p1["title"] = "Chacarera Editada"
	assert client.post("/api/songs", json=p1).status_code == 200

	# Verificar que el índice UNIQUE real esté aplicado en SQLite
	conn = sqlite3.connect(db_path)
	indexes = conn.execute("PRAGMA index_list(songs)").fetchall()
	conn.close()
	assert any(row[1] == "idx_songs_content_hash" and row[2] == 1 for row in indexes)


def test_pydantic_validation_returns_422_on_invalid_payloads(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	db_path = tmp_path / "partituras.db"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	# POST /api/songs sin title o baseBpm inválido -> 422
	missing_title = _sample_song_payload("song-bad")
	del missing_title["title"]
	assert client.post("/api/songs", json=missing_title).status_code == 422

	bad_bpm = _sample_song_payload("song-bad-bpm")
	bad_bpm["baseBpm"] = -5
	assert client.post("/api/songs", json=bad_bpm).status_code == 422

	# Obra válida para probar los endpoints de edición
	assert client.post("/api/songs", json=_sample_song_payload("song-1")).status_code == 200

	assert (
		client.patch(
			"/api/songs/song-1/metadata",
			json={"title": "", "artist": "Carpincho Ensemble", "subtitle": "", "instrument": "Batería"},
		).status_code
		== 422
	)
	assert (
		client.put(
			"/api/songs/song-1/sync",
			json={"initialOffsetSeconds": 0, "referenceBpm": 100, "playbackRate": 99, "anchors": []},
		).status_code
		== 422
	)
	assert (
		client.patch(
			"/api/songs/song-1/organization",
			json={"tags": [f"tag-{i}" for i in range(60)]},
		).status_code
		== 422
	)
	assert client.post("/api/collections", json={"id": "col-1"}).status_code == 422


def test_phase3_summary_by_hash_bulk_org_and_pagination(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	"""Verifica índices SQLite, summary/by-hash, bulk-organization y paginación/ordenamiento en GET /api/songs."""
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(tmp_path / "partituras.db"))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	with sqlite3.connect(partituras_db.get_db_path()) as conn:
		indexes = {
			row[0]
			for row in conn.execute(
				"SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'songs'"
			).fetchall()
		}
	assert {
		"idx_songs_updated_at",
		"idx_songs_favorite",
		"idx_songs_content_hash",
		"idx_songs_last_opened_at",
		"idx_songs_instrument",
		"idx_songs_artist",
		"idx_songs_title",
	}.issubset(indexes)

	song_a = _sample_song_payload("song-a")
	song_a.update(
		{
			"title": "Zamba del Sauce",
			"artist": "Atahualpa",
			"instrument": "Batería",
			"favorite": True,
			"lastOpenedAt": 1700000003000,
			"updatedAt": 1700000001000,
			"contentHash": "hash-zamba",
		}
	)
	song_b = _sample_song_payload("song-b")
	song_b.update(
		{
			"title": "Chacarera Trunca",
			"artist": "Los Manseros",
			"instrument": "Guitarra",
			"favorite": False,
			"lastOpenedAt": 1700000001000,
			"updatedAt": 1700000002000,
			"contentHash": "hash-chaca",
		}
	)
	song_c = _sample_song_payload("song-c")
	song_c.update(
		{
			"title": "Algarrobo Blues",
			"artist": "Carpincho Ensemble",
			"instrument": "Batería",
			"favorite": True,
			"lastOpenedAt": 1700000002000,
			"updatedAt": 1700000003000,
			"contentHash": "hash-algarrobo",
		}
	)

	for payload in (song_a, song_b, song_c):
		assert client.post("/api/songs", json=payload).status_code == 200

	# Summary sin xmlContent ni scoreModel
	summary_resp = client.get("/api/songs/song-a/summary")
	assert summary_resp.status_code == 200
	summary_data = summary_resp.json()
	assert summary_data["id"] == "song-a"
	assert "xmlContent" not in summary_data
	assert "scoreModel" not in summary_data
	assert client.get("/api/songs/no-existe/summary").status_code == 404

	# Búsqueda directa por hash
	by_hash = client.get("/api/songs/by-hash/hash-chaca")
	assert by_hash.status_code == 200
	assert by_hash.json()["id"] == "song-b"
	assert client.get("/api/songs/by-hash/hash-inexistente").status_code == 404

	# Organización masiva de colecciones en una sola petición
	assert (
		client.post("/api/collections", json={"id": "col-vivo", "name": "Show en Vivo", "order": 1}).status_code == 200
	)
	bulk_add = client.post(
		"/api/songs/bulk-organization",
		json={
			"songIds": ["song-a", "song-b"],
			"collectionId": "col-vivo",
			"assign": True,
			"touchUpdatedAt": False,
		},
	)
	assert bulk_add.status_code == 200
	assert {item["id"] for item in bulk_add.json()} == {"song-a", "song-b"}
	assert all("col-vivo" in item["collectionIds"] for item in bulk_add.json())

	bulk_remove = client.post(
		"/api/songs/bulk-organization",
		json={"songIds": ["song-b"], "collectionId": "col-vivo", "assign": False, "touchUpdatedAt": False},
	)
	assert bulk_remove.status_code == 200
	assert "col-vivo" not in bulk_remove.json()[0]["collectionIds"]
	assert "col-vivo" in client.get("/api/songs/song-a/summary").json()["collectionIds"]

	# Compatibilidad sin parámetros: orden por updatedAt DESC
	all_songs = client.get("/api/songs").json()
	assert [s["id"] for s in all_songs] == ["song-c", "song-b", "song-a"]

	# Filtros, orden y paginación en el servidor
	sorted_asc = client.get("/api/songs", params={"sort": "title", "dir": "asc", "limit": 2, "offset": 0}).json()
	assert [s["id"] for s in sorted_asc] == ["song-c", "song-b"]

	paged_second = client.get("/api/songs", params={"sort": "title", "dir": "asc", "limit": 2, "offset": 2}).json()
	assert [s["id"] for s in paged_second] == ["song-a"]

	fav_drums = client.get(
		"/api/songs",
		params={"instrument": "Batería", "favorite": "true", "sort": "lastOpenedAt", "dir": "desc"},
	).json()
	assert [s["id"] for s in fav_drums] == ["song-a", "song-c"]

	search_res = client.get("/api/songs", params={"q": "manseros"}).json()
	assert [s["id"] for s in search_res] == ["song-b"]


def test_phase3_benchmark_500_songs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	"""Mide latencia real del backend SQLite/FastAPI con 500 partituras cargadas."""
	import time

	monkeypatch.setenv("PARTITURAS_DB_PATH", str(tmp_path / "partituras_bench.db"))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	for i in range(500):
		payload = _sample_song_payload(f"bench-{i:03d}")
		payload["title"] = f"Obra Carpincho {500 - i:03d}"
		payload["artist"] = f"Artista {i % 25}"
		payload["instrument"] = "Batería" if i % 2 == 0 else "Piano"
		payload["favorite"] = i % 5 == 0
		payload["updatedAt"] = 1700000000000 + i
		payload["lastOpenedAt"] = 1700000000000 + (i * 10 if i % 3 == 0 else 0)
		partituras_db.save_song(payload)

	t0 = time.perf_counter()
	list_resp = client.get("/api/songs")
	list_ms = (time.perf_counter() - t0) * 1000
	assert list_resp.status_code == 200
	assert len(list_resp.json()) == 500

	t1 = time.perf_counter()
	filter_resp = client.get(
		"/api/songs",
		params={"q": "Artista 7", "instrument": "Batería", "sort": "title", "dir": "asc", "limit": 50, "offset": 0},
	)
	filter_ms = (time.perf_counter() - t1) * 1000
	assert filter_resp.status_code == 200
	assert len(filter_resp.json()) > 0

	t2 = time.perf_counter()
	full_resp = client.get("/api/songs/bench-250")
	full_ms = (time.perf_counter() - t2) * 1000
	assert full_resp.status_code == 200

	assert (
		client.post("/api/collections", json={"id": "col-bench", "name": "Repertorio", "order": 0}).status_code == 200
	)
	t3 = time.perf_counter()
	bulk_resp = client.post(
		"/api/songs/bulk-organization",
		json={"songIds": [f"bench-{i:03d}" for i in range(100)], "collectionId": "col-bench", "assign": True},
	)
	bulk_ms = (time.perf_counter() - t3) * 1000
	assert bulk_resp.status_code == 200
	assert len(bulk_resp.json()) == 100

	print(
		f"\n[BENCHMARK 500 DB] list_500={list_ms:.2f}ms filter_sort_page={filter_ms:.2f}ms "
		f"load_one={full_ms:.2f}ms bulk_org_100={bulk_ms:.2f}ms"
	)
	assert list_ms < 2500
	assert filter_ms < 500
	assert full_ms < 500
	assert bulk_ms < 1500


def test_phase4_storage_info_includes_db_audio_and_disk_usage(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
	"""Verifica que GET /api/storage-info informe dbBytes, audioBytes, freeDiskBytes y quotaBytes reales."""
	db_path = tmp_path / "partituras.db"
	audio_dir = tmp_path / "partituras_audio"
	monkeypatch.setenv("PARTITURAS_DB_PATH", str(db_path))
	monkeypatch.setenv("PARTITURAS_AUDIO_DIR", str(audio_dir))

	import db as partituras_db
	import server as partituras_server

	partituras_db.init_db()
	client = TestClient(partituras_server.app)

	assert client.post("/api/songs", json=_sample_song_payload("song-storage")).status_code == 200
	up = client.post(
		"/api/songs/song-storage/audio/upload",
		files={"file": ("pista.mp3", b"X" * 2048, "audio/mpeg")},
		data={"durationSeconds": "12"},
	)
	assert up.status_code == 200

	res = client.get("/api/storage-info")
	assert res.status_code == 200
	info = res.json()
	assert info["dbBytes"] > 0
	assert info["audioBytes"] >= 2048
	assert info["usageBytes"] == info["dbBytes"] + info["audioBytes"]
	assert info["freeDiskBytes"] > 0
	assert info["quotaBytes"] >= info["freeDiskBytes"]
	assert info["persisted"] is True


def test_load_backup_module_skips_cleanly_when_missing(tmp_path: Path) -> None:
	"""Verifica que _load_backup_module invoque pytest.skip cuando carpincho_backup.py no está presente."""
	with pytest.raises(pytest.skip.Exception):
		_load_backup_module(tmp_path / "carpincho_backup.py")
