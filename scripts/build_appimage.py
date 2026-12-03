#!/usr/bin/env python3
"""
scripts/build_appimage.py — Generador de AppImage para Las Partituras del Carpincho en Linux.

Compila el frontend (Vite), empaqueta el servidor FastAPI con PyInstaller,
ensambla el AppDir estándar y genera release/Partituras-x86_64.AppImage.

Uso:
  $ python3 scripts/build_appimage.py
  $ python3 scripts/build_appimage.py --force --skip-frontend
"""

from __future__ import annotations

import argparse
import os
import shutil
import stat
import subprocess
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT_DIR / "dist"
SCRIPTS_DIR = ROOT_DIR / "scripts"
BUILD_DIR = ROOT_DIR / "build"
DIST_BIN_DIR = ROOT_DIR / "dist_bin"
RELEASE_DIR = ROOT_DIR / "release"
SPEC_FILE = ROOT_DIR / "partituras.spec"
DESKTOP_FILE = SCRIPTS_DIR / "partituras.desktop"
APPDIR_PATH = BUILD_DIR / "Partituras.AppDir"
APP_NAME = "partituras"
APPIMAGE_NAME = "Partituras-x86_64.AppImage"

APPIMAGETOOL_URLS = [
	"https://github.com/AppImage/appimagetool/releases/latest/download/appimagetool-x86_64.AppImage",
	"https://github.com/AppImage/AppImageKit/releases/download/continuous/appimagetool-x86_64.AppImage",
]


def log(msg: str) -> None:
	"""Imprime un mensaje de progreso con prefijo del builder."""
	print(f"[build-appimage] {msg}")


def is_frontend_built() -> bool:
	"""Verifica si el frontend ya fue compilado en dist/."""
	return (DIST_DIR / "index.html").is_file()


def build_frontend(force: bool = False) -> None:
	"""Compila el frontend con npm run build si hace falta o si se fuerza."""
	if not force and is_frontend_built():
		log("Frontend ya compilado en dist/, omitiendo (usar --force para recompilar).")
		return

	log("Compilando el frontend (npm run build)...")
	npm_cmd = "npm.cmd" if sys.platform == "win32" else "npm"
	subprocess.run([npm_cmd, "run", "build"], cwd=str(ROOT_DIR), check=True)
	log("Frontend compilado con éxito en dist/.")


def run_pyinstaller(skip: bool = False) -> Path:
	"""Ejecuta PyInstaller usando partituras.spec y devuelve la ruta al binario generado."""
	exe_path = DIST_BIN_DIR / APP_NAME
	if skip and exe_path.exists():
		log(f"Usando ejecutable existente: {exe_path}")
		return exe_path

	log("Ejecutando PyInstaller para compilar el ejecutable Linux...")
	pyinstaller_bin = shutil.which("pyinstaller")
	cmd = ([pyinstaller_bin] if pyinstaller_bin else [sys.executable, "-m", "PyInstaller"]) + [
		"--noconfirm",
		"--workpath",
		str(BUILD_DIR),
		"--distpath",
		str(DIST_BIN_DIR),
		str(SPEC_FILE),
	]
	res = subprocess.run(cmd, cwd=str(ROOT_DIR), env=os.environ.copy(), check=False)
	if not exe_path.exists():
		print(
			f"Error: No se encontró el ejecutable en {exe_path} (código: {res.returncode})",
			file=sys.stderr,
		)
		sys.exit(1)

	log(f"Ejecutable generado: {exe_path} ({exe_path.stat().st_size / (1024 * 1024):.1f} MB)")
	return exe_path


def _write_fallback_icon(target_png: Path) -> None:
	"""Genera un ícono PNG 256x256 con paleta Carpincho si no existe uno propio."""
	try:
		from PIL import Image, ImageDraw

		img = Image.new("RGBA", (256, 256), (43, 33, 24, 255))
		draw = ImageDraw.Draw(img)
		draw.rounded_rectangle(
			(16, 16, 240, 240), radius=40, fill=(92, 64, 51, 255), outline=(212, 163, 115, 255), width=8
		)
		draw.ellipse((68, 68, 188, 188), fill=(212, 163, 115, 255))
		img.save(target_png, format="PNG")
	except (ImportError, OSError):
		# PNG mínimo 1x1 válido como último recurso si Pillow no está disponible
		target_png.write_bytes(
			b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15c4"
			b"\x00\x00\x00\rIDATx\x9cc`\x00\x00\x00\x02\x00\x01H\xaf\xa4q\x00\x00\x00\x00IEND\xaeB`\x82"
		)


def create_appdir(binary_path: Path, appdir: Path = APPDIR_PATH) -> Path:
	"""Ensambla la estructura estándar de AppDir lista para appimagetool."""
	log(f"Creando estructura AppDir en {appdir}...")
	if appdir.exists():
		shutil.rmtree(appdir)

	bin_dir = appdir / "usr" / "bin"
	apps_dir = appdir / "usr" / "share" / "applications"
	icons_256 = appdir / "usr" / "share" / "icons" / "hicolor" / "256x256" / "apps"

	bin_dir.mkdir(parents=True, exist_ok=True)
	apps_dir.mkdir(parents=True, exist_ok=True)
	icons_256.mkdir(parents=True, exist_ok=True)

	dest_bin = bin_dir / APP_NAME
	shutil.copy2(binary_path, dest_bin)
	dest_bin.chmod(dest_bin.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

	apprun_path = appdir / "AppRun"
	apprun_path.write_text(
		f"""#!/bin/sh
set -e
HERE="$(dirname "$(readlink -f "${{0}}")")"
export PATH="${{HERE}}/usr/bin:${{PATH}}"
if [ -d "${{HERE}}/usr/lib" ]; then
    export LD_LIBRARY_PATH="${{HERE}}/usr/lib${{LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}}"
fi
export XDG_DATA_DIRS="${{HERE}}/usr/share:${{XDG_DATA_DIRS:-/usr/local/share:/usr/share}}"

exec "${{HERE}}/usr/bin/{APP_NAME}" "$@"
""",
		encoding="utf-8",
	)
	apprun_path.chmod(apprun_path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

	if not DESKTOP_FILE.exists():
		DESKTOP_FILE.parent.mkdir(parents=True, exist_ok=True)
		DESKTOP_FILE.write_text(
			f"""[Desktop Entry]
Type=Application
Name=Las Partituras del Carpincho
GenericName=Sheet Music & Audio Sync
Comment=Visor interactivo de partituras y audio sincronizado
Exec={APP_NAME} %F
Icon={APP_NAME}
Terminal=true
Categories=AudioVideo;Audio;Music;
Keywords=partituras;music;scores;carpincho;
StartupWMClass={APP_NAME}
""",
			encoding="utf-8",
		)

	shutil.copy2(DESKTOP_FILE, appdir / f"{APP_NAME}.desktop")
	shutil.copy2(DESKTOP_FILE, apps_dir / f"{APP_NAME}.desktop")

	root_icon = appdir / f"{APP_NAME}.png"
	_write_fallback_icon(root_icon)
	shutil.copy2(root_icon, icons_256 / f"{APP_NAME}.png")

	log(f"Estructura AppDir completada en {appdir}.")
	return appdir


def ensure_appimagetool() -> Path:
	"""Localiza appimagetool en el sistema o lo descarga automáticamente."""
	tool_path = shutil.which("appimagetool")
	if tool_path:
		return Path(tool_path)

	tools_dir = BUILD_DIR / "tools"
	tools_dir.mkdir(parents=True, exist_ok=True)
	local_tool = tools_dir / "appimagetool"
	if local_tool.exists() and local_tool.stat().st_size > 0:
		return local_tool

	log("appimagetool no encontrado en PATH. Descargando versión oficial...")
	for url in APPIMAGETOOL_URLS:
		try:
			req = urllib.request.Request(url, headers={"User-Agent": "Partituras-AppImage-Builder/1.0"})
			with urllib.request.urlopen(req, timeout=60) as resp, open(local_tool, "wb") as out:
				shutil.copyfileobj(resp, out)
			local_tool.chmod(local_tool.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
			return local_tool
		except (OSError, urllib.error.URLError) as e:
			log(f"Fallo descargando desde {url}: {e}")

	print("Error: No se pudo obtener appimagetool.", file=sys.stderr)
	sys.exit(1)


def build_appimage(appdir: Path, appimagetool: Path, output_path: Path) -> Path:
	"""Empaqueta el AppDir en un archivo AppImage ejecutable."""
	output_path.parent.mkdir(parents=True, exist_ok=True)
	if output_path.exists():
		output_path.unlink()

	env = os.environ.copy()
	env["ARCH"] = "x86_64"
	env["APPIMAGE_EXTRACT_AND_RUN"] = "1"
	subprocess.run([str(appimagetool), str(appdir), str(output_path)], env=env, check=True)
	output_path.chmod(output_path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
	log(f"AppImage generado en {output_path} ({output_path.stat().st_size / (1024 * 1024):.1f} MB)")
	return output_path


def main() -> None:
	"""Punto de entrada CLI para generar Partituras-x86_64.AppImage."""
	parser = argparse.ArgumentParser(description="Genera el AppImage Linux de Las Partituras del Carpincho.")
	parser.add_argument("--force", action="store_true", help="Fuerza recompilación del frontend.")
	parser.add_argument("--skip-frontend", action="store_true", help="Omite npm run build si dist/ ya existe.")
	parser.add_argument("--skip-pyinstaller", action="store_true", help="Reutiliza binario existente en dist_bin/.")
	args = parser.parse_args()

	if not args.skip_frontend or not is_frontend_built():
		build_frontend(force=args.force)

	exe_path = run_pyinstaller(skip=args.skip_pyinstaller)
	appdir = create_appdir(exe_path)
	appimagetool = ensure_appimagetool()
	build_appimage(appdir, appimagetool, RELEASE_DIR / APPIMAGE_NAME)


if __name__ == "__main__":
	main()
