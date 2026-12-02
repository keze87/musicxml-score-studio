<!--
  Botón accesible de alternancia entre tema claro y oscuro.
  Sincroniza la preferencia mediante `useThemeScheme` respetando el esquema del sistema operativo.
-->
<script setup lang="ts">
	import { useThemeScheme } from '@/composables/useThemeScheme';

	const { isDark, preference, toggleTheme } = useThemeScheme();
</script>

<template>
	<button
		type="button"
		class="toolbar-btn"
		:aria-label="isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'"
		:title="
			preference === 'system'
				? `Tema del sistema (${isDark ? 'oscuro' : 'claro'}) — clic para cambiar`
				: isDark
					? 'Tema oscuro activo — clic para aclarar'
					: 'Tema claro activo — clic para oscurecer'
		"
		@click="toggleTheme"
	>
		<svg
			v-if="isDark"
			aria-hidden="true"
			class="h-4 w-4 shrink-0"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<circle cx="12" cy="12" r="4" />
			<path
				d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
			/>
		</svg>
		<svg
			v-else
			aria-hidden="true"
			class="h-4 w-4 shrink-0"
			viewBox="0 0 24 24"
			fill="none"
			stroke="currentColor"
			stroke-width="2"
			stroke-linecap="round"
			stroke-linejoin="round"
		>
			<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
		</svg>
		<span class="hidden sm:inline">{{ isDark ? 'Claro' : 'Oscuro' }}</span>
	</button>
</template>
