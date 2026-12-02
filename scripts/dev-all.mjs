/**
 * Inicia en paralelo el servidor local FastAPI (`python3 server.py`) y Vite (`npx vite`)
 * propagando señales de cierre para desarrollar full-stack con un solo comando (`npm run dev:all`).
 */
import { spawn } from 'node:child_process';

const children = [];
let shuttingDown = false;

function shutdown(exitCode = 0) {
	if (shuttingDown) return;
	shuttingDown = true;
	for (const child of children) {
		if (child.exitCode === null) {
			child.kill('SIGTERM');
		}
	}
	setTimeout(() => {
		for (const child of children) {
			if (child.exitCode === null) {
				child.kill('SIGKILL');
			}
		}
		process.exit(exitCode);
	}, 2000).unref();
}

function launch(name, command, args) {
	const child = spawn(command, args, {
		cwd: process.cwd(),
		env: process.env,
		stdio: 'inherit',
	});
	child.on('exit', (code, signal) => {
		if (shuttingDown) return;
		const normalizedCode = typeof code === 'number' ? code : signal ? 1 : 0;
		if (normalizedCode !== 0) {
			console.error(`[dev:all] ${name} terminó con código ${normalizedCode}; cerrando el resto.`);
		}
		shutdown(normalizedCode);
	});
	children.push(child);
	return child;
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

launch('backend (server.py)', 'python3', ['server.py']);
launch('frontend (vite)', 'npx', ['vite']);
