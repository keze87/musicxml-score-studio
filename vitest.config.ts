// Configuración de Vitest para pruebas unitarias y de integración en entorno DOM simulado.
// Se ejecuta con `npm test`.
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vitest/config';

export default defineConfig({
	plugins: [vue()],
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	test: {
		environment: 'happy-dom',
		globals: true,
		setupFiles: ['./tests/setup.ts'],
		testTimeout: 30000,
		include: ['tests/unit/**/*.{test,spec}.ts'],
	},
});
