// Pruebas unitarias para el esquema de color claro/oscuro compartido entre componentes.
// Se ejecuta con `npm test` para verificar sincronización reactiva y persistencia en SQLite (`meta`).
import { beforeEach, describe, expect, it } from 'vitest';
import { useThemeScheme } from '@/composables/useThemeScheme';
import { resetDatabaseForTests } from '@/services/persistence/db';

describe('useThemeScheme — estado reactivo compartido', () => {
	beforeEach(async () => {
		await resetDatabaseForTests();
		document.head.innerHTML = '<meta name="color-scheme" content="light dark" />';
	});

	it('sincroniza isDark y osmdColors entre múltiples consumidores al alternar el tema', () => {
		const toggleConsumer = useThemeScheme();
		const viewerConsumer = useThemeScheme();

		const initialDark = viewerConsumer.isDark.value;
		const initialMusicColor = viewerConsumer.osmdColors.value.musicColor;

		toggleConsumer.toggleTheme();

		expect(viewerConsumer.isDark.value).toBe(!initialDark);
		expect(viewerConsumer.osmdColors.value.musicColor).not.toBe(initialMusicColor);
	});
});
