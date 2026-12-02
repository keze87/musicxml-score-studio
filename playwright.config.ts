// Configuración de Playwright para pruebas end-to-end aisladas (backend FastAPI + SQLite temporal + Vite).
// Nunca apunta a `~/.local/share/carpincho/partituras.db`: crea una base y carpeta de audio temporales por ejecución.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, defineConfig } from '@playwright/test';

const e2eTmpDir = process.env.PARTITURAS_E2E_TMP_DIR ?? fs.mkdtempSync(path.join(os.tmpdir(), 'partituras-e2e-'));
process.env.PARTITURAS_E2E_TMP_DIR = e2eTmpDir;
fs.mkdirSync(path.join(e2eTmpDir, 'partituras_audio'), { recursive: true });

function resolveBrowserExecutable(): { executablePath?: string; channel?: string } {
	const chromePath = process.env.CHROME_PATH?.trim();
	if (chromePath) return { executablePath: chromePath };

	const chromeChannel = process.env.CHROME_CHANNEL?.trim();
	if (chromeChannel) return { channel: chromeChannel };

	try {
		const bundled = chromium.executablePath();
		if (bundled && fs.existsSync(bundled)) {
			return {};
		}
	} catch {
		// Sin binario empaquetado de Playwright; probamos binarios del sistema.
	}

	const systemBinary = ['/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) =>
		fs.existsSync(p)
	);
	return systemBinary ? { executablePath: systemBinary } : {};
}

const browserConfig = resolveBrowserExecutable();

export default defineConfig({
	testDir: './tests/e2e',
	fullyParallel: false,
	workers: 1,
	retries: 0,
	timeout: 60000,
	use: {
		baseURL: 'http://127.0.0.1:4174',
		headless: true,
		launchOptions: {
			...browserConfig,
			args: ['--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required'],
		},
		trace: 'retain-on-failure',
	},
	webServer: [
		{
			command: 'python3 server.py',
			url: 'http://127.0.0.1:8766/api/health',
			reuseExistingServer: false,
			timeout: 30000,
			env: {
				...process.env,
				PARTITURAS_PORT: '8766',
				PARTITURAS_DB_PATH: path.join(e2eTmpDir, 'partituras-e2e.db'),
				PARTITURAS_AUDIO_DIR: path.join(e2eTmpDir, 'partituras_audio'),
				PARTITURAS_ENABLE_TEST_ROUTES: '1',
			},
		},
		{
			command: 'npm run dev -- --host 127.0.0.1 --port 4174 --strictPort',
			url: 'http://127.0.0.1:4174',
			reuseExistingServer: false,
			timeout: 60000,
			env: {
				...process.env,
				PARTITURAS_PORT: '8766',
			},
		},
	],
});
