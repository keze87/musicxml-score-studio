/**
 * Composable reactivo con estado compartido para gestionar el esquema de color claro/oscuro
 * siguiendo las prácticas de `dark-mode-toggle`: respeta la preferencia del sistema por defecto,
 * sincroniza `<meta name="color-scheme">` y la tabla `meta` en SQLite (`DB/partituras.db`),
 * y propaga el cambio inmediato a toda la app sin usar `localStorage`.
 */
import { computed, getCurrentInstance, onMounted, onUnmounted, ref } from 'vue';
import type { OsmdThemeColors } from '@/services/notation/osmdRenderer';
import { apiFetch } from '@/services/persistence/db';
import type { ThemePreference } from '@/types/music';

const META_KEY = 'color-scheme';

async function readStoredPreference(): Promise<ThemePreference> {
	try {
		const res = await apiFetch<{ key: string; value: unknown }>(`/api/meta/${META_KEY}`);
		if (res.value === 'light' || res.value === 'dark') return res.value;
	} catch {
		// Ignoramos si el servidor no está disponible en pruebas aisladas.
	}
	return 'system';
}

function readSystemDark(): boolean {
	if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
	return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function applyMetaTag(pref: ThemePreference): void {
	if (typeof document === 'undefined') return;
	const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
	if (meta) {
		meta.content = pref === 'system' ? 'light dark' : pref;
	}
}

// Estado global compartido entre ThemeToggle, el visor de partituras y WaveSurfer
const preference = ref<ThemePreference>('system');
const systemPrefersDark = ref<boolean>(readSystemDark());

const resolvedScheme = computed<'light' | 'dark'>(() => {
	if (preference.value === 'light' || preference.value === 'dark') {
		return preference.value;
	}
	return systemPrefersDark.value ? 'dark' : 'light';
});

const isDark = computed(() => resolvedScheme.value === 'dark');

const osmdColors = computed<OsmdThemeColors>(() =>
	isDark.value
		? {
				musicColor: '#ede6dc',
				labelColor: '#f2ece4',
				staffLineColor: '#70655a',
			}
		: {
				musicColor: '#14110e',
				labelColor: '#14110e',
				staffLineColor: '#574e44',
			}
);

let activeConsumers = 0;
let mediaQuery: MediaQueryList | null = null;

const handleMediaChange = (e: MediaQueryListEvent): void => {
	systemPrefersDark.value = e.matches;
};

export function useThemeScheme() {
	/**
	 * Alterna entre el esquema actual y el opuesto; cuando el destino coincide con la preferencia del SO,
	 * elimina la entrada guardada en SQLite para no fijar artificialmente el tema.
	 */
	function toggleTheme(): void {
		const target: 'light' | 'dark' = isDark.value ? 'light' : 'dark';
		const systemScheme: 'light' | 'dark' = systemPrefersDark.value ? 'dark' : 'light';

		if (target === systemScheme) {
			preference.value = 'system';
			void apiFetch(`/api/meta/${META_KEY}`, { method: 'DELETE' }).catch(() => {});
		} else {
			preference.value = target;
			void apiFetch(`/api/meta/${META_KEY}`, {
				method: 'PUT',
				body: JSON.stringify({ value: target }),
			}).catch(() => {});
		}
		applyMetaTag(preference.value);
	}

	if (getCurrentInstance()) {
		onMounted(() => {
			if (activeConsumers === 0) {
				systemPrefersDark.value = readSystemDark();
				applyMetaTag(preference.value);
				void readStoredPreference().then((stored) => {
					preference.value = stored;
					applyMetaTag(stored);
				});
				if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
					mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
					mediaQuery.addEventListener('change', handleMediaChange);
				}
			}
			activeConsumers++;
		});

		onUnmounted(() => {
			activeConsumers = Math.max(0, activeConsumers - 1);
			if (activeConsumers === 0) {
				mediaQuery?.removeEventListener('change', handleMediaChange);
				mediaQuery = null;
			}
		});
	}

	return {
		preference,
		resolvedScheme,
		isDark,
		osmdColors,
		toggleTheme,
	};
}
