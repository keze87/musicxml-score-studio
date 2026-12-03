"""Pruebas para el empaquetado AppImage de Las Partituras del Carpincho."""

from __future__ import annotations

import importlib.util
import stat
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]


def _load_build_appimage():
	script_path = ROOT_DIR / "scripts" / "build_appimage.py"
	assert script_path.is_file(), f"Falta {script_path}"
	spec = importlib.util.spec_from_file_location("partituras_build_appimage", script_path)
	assert spec and spec.loader
	mod = importlib.util.module_from_spec(spec)
	spec.loader.exec_module(mod)
	return mod


def test_partituras_spec_exists() -> None:
	assert (ROOT_DIR / "partituras.spec").is_file()


def test_create_appdir_builds_valid_structure(tmp_path: Path) -> None:
	mod = _load_build_appimage()
	fake_bin = tmp_path / "partituras"
	fake_bin.write_text("#!/bin/sh\necho ok\n", encoding="utf-8")
	fake_bin.chmod(0o755)

	appdir = tmp_path / "Partituras.AppDir"
	mod.create_appdir(fake_bin, appdir=appdir)

	apprun = appdir / "AppRun"
	installed_bin = appdir / "usr" / "bin" / "partituras"
	assert apprun.is_file()
	assert bool(apprun.stat().st_mode & stat.S_IXUSR)
	assert installed_bin.is_file()
	assert bool(installed_bin.stat().st_mode & stat.S_IXUSR)
	assert (appdir / "partituras.desktop").is_file()
	assert (appdir / "usr" / "share" / "applications" / "partituras.desktop").is_file()
	assert (appdir / "partituras.png").is_file()
	assert (appdir / "usr" / "share" / "icons" / "hicolor" / "256x256" / "apps" / "partituras.png").is_file()
