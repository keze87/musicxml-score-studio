/**
 * Store Pinia para recordar la canción seleccionada en el visor y las preferencias de interfaz.
 */
import { defineStore } from 'pinia';
import { ref } from 'vue';

export interface ScoreGridLayout {
	cols: number | null;
	rows: number | null;
}

export const useViewerStore = defineStore('viewer', () => {
	const activeSongId = ref<string>('');
	const calibrationDrawerOpen = ref<boolean>(false);
	const gridLayout = ref<ScoreGridLayout>({ cols: null, rows: null });

	function setActiveSongId(songId: string): void {
		activeSongId.value = songId;
	}

	function toggleCalibrationDrawer(): void {
		calibrationDrawerOpen.value = !calibrationDrawerOpen.value;
	}

	function setGridCols(cols: number | null): void {
		gridLayout.value = { ...gridLayout.value, cols };
	}

	function setGridRows(rows: number | null): void {
		gridLayout.value = { ...gridLayout.value, rows };
	}

	return {
		activeSongId,
		calibrationDrawerOpen,
		gridLayout,
		setActiveSongId,
		toggleCalibrationDrawer,
		setGridCols,
		setGridRows,
	};
});
