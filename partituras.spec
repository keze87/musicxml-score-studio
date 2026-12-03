# -*- mode: python ; coding: utf-8 -*-
"""
partituras.spec — Especificación PyInstaller para Las Partituras del Carpincho.

Empaqueta el servidor FastAPI (server.py + db.py) junto con el frontend compilado en dist/
en un ejecutable único listo para ensamblar el AppImage en Linux.
"""

from pathlib import Path

ROOT_DIR = Path(SPECPATH).resolve()

a = Analysis(
	[str(ROOT_DIR / "server.py")],
	pathex=[str(ROOT_DIR)],
	binaries=[],
	datas=[(str(ROOT_DIR / "dist"), "dist")],
	hiddenimports=[
		"db",
		"uvicorn.logging",
		"uvicorn.loops",
		"uvicorn.loops.auto",
		"uvicorn.protocols",
		"uvicorn.protocols.http",
		"uvicorn.protocols.http.auto",
		"uvicorn.protocols.websockets",
		"uvicorn.protocols.websockets.auto",
		"uvicorn.lifespan",
		"uvicorn.lifespan.on",
	],
	hookspath=[],
	hooksconfig={},
	runtime_hooks=[],
	excludes=[],
	noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
	pyz,
	a.scripts,
	a.binaries,
	a.datas,
	[],
	name="partituras",
	debug=False,
	bootloader_ignore_signals=False,
	strip=False,
	upx=False,
	console=True,
)
