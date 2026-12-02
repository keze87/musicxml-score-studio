// Configuración de Vite para Las Partituras del Carpincho.
// Separa en chunks independientes los motores pesados (OSMD, WaveSurfer, JSZip y Vue)
// para que la biblioteca cargue liviana y cada módulo se descargue bajo demanda.
import { fileURLToPath, URL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

const apiPort = process.env.PARTITURAS_PORT || '17294';

export default defineConfig({
	base: './',
	plugins: [vue(), tailwindcss()],
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
		},
	},
	server: {
		port: 17295,
		proxy: {
			'/api': {
				target: `http://127.0.0.1:${apiPort}`,
				changeOrigin: true,
			},
		},
	},
	build: {
		// vendor-osmd (~1.2 MB minificado / ~309 KB gzip) agrupa OpenSheetMusicDisplay + VexFlow
		// y solo se descarga por lazy-loading al abrir el visor de partituras (src/app/router/index.ts).
		chunkSizeWarningLimit: 1300,
		rolldownOptions: {
			output: {
				manualChunks(id: string) {
					if (id.includes('node_modules/opensheetmusicdisplay')) return 'vendor-osmd';
					if (id.includes('node_modules/wavesurfer.js')) return 'vendor-wavesurfer';
					if (id.includes('node_modules/jszip')) return 'vendor-jszip';
					if (id.includes('node_modules/vue') || id.includes('node_modules/pinia')) return 'vendor-vue';
					return undefined;
				},
			},
		},
	},
});
