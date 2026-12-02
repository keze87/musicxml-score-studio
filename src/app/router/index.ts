/**
 * Configuración de Vue Router con carga diferida (lazy-loading) por ruta
 * para evitar descargar el motor OSMD cuando el usuario abre únicamente la Biblioteca.
 */
import { createRouter, createWebHashHistory } from 'vue-router';

export const router = createRouter({
	history: createWebHashHistory(),
	routes: [
		{
			path: '/',
			name: 'viewer-default',
			component: () => import('@/components/score/ScoreViewerView.vue'),
		},
		{
			path: '/visor/:id',
			name: 'viewer-song',
			component: () => import('@/components/score/ScoreViewerView.vue'),
		},
		{
			path: '/biblioteca',
			name: 'library',
			component: () => import('@/components/library/LibraryView.vue'),
		},
	],
});
