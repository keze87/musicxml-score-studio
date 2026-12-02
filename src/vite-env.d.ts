/**
 * Declaraciones globales de Vite y atributos HTML modernos (`focusgroup`, `closedby`)
 * para TypeScript estricto y `vue-tsc`.
 */
/// <reference types="vite/client" />

import 'vue';

declare module 'vue' {
	interface HTMLAttributes {
		focusgroup?: string;
	}
	interface DialogHTMLAttributes {
		closedby?: string;
	}
}
