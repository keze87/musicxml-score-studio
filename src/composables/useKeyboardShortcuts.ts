/**
 * Composable de atajos de teclado globales para el visor de partituras.
 * Evita interferir cuando el usuario escribe en inputs, textareas, selects o diálogos modales abiertos.
 */
import { onMounted, onUnmounted } from 'vue';

export interface KeyboardShortcutHandlers {
	onTogglePlay: () => void;
	onStop: () => void;
	onToggleMetronome: () => void;
	onPreviousMeasure: () => void;
	onNextMeasure: () => void;
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers): void {
	const handleKeyDown = (event: KeyboardEvent): void => {
		const target = event.target as HTMLElement | null;
		if (!target) return;

		// Si hay un diálogo modal abierto o el foco está en un campo editable, no interceptamos teclas.
		if (document.querySelector('dialog[open]')) return;
		if (target.closest('input, textarea, select')) return;

		if (event.code === 'Space' && !target.closest('button, [role="button"]')) {
			event.preventDefault();
			handlers.onTogglePlay();
			return;
		}

		if (event.key === 'm' || event.key === 'M') {
			event.preventDefault();
			handlers.onToggleMetronome();
			return;
		}

		if (event.key === 'Home' || event.key === '0') {
			event.preventDefault();
			handlers.onStop();
			return;
		}

		if (!target.closest('[role="toolbar"]')) {
			if (event.key === 'ArrowLeft') {
				event.preventDefault();
				handlers.onPreviousMeasure();
			} else if (event.key === 'ArrowRight') {
				event.preventDefault();
				handlers.onNextMeasure();
			}
		}
	};

	onMounted(() => {
		document.addEventListener('keydown', handleKeyDown);
	});

	onUnmounted(() => {
		document.removeEventListener('keydown', handleKeyDown);
	});
}
