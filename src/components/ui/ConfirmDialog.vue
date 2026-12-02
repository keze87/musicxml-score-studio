<!--
  Diálogo modal nativo de confirmación para acciones destructivas (ej. eliminar canción).
  Usa `<dialog>` con `showModal()`, `autofocus` en la acción segura y limpieza de `returnValue`.
-->
<script setup lang="ts">
	import { onMounted, onUnmounted, ref } from 'vue';

	interface Props {
		title: string;
		message: string;
		confirmLabel?: string;
		cancelLabel?: string;
	}

	withDefaults(defineProps<Props>(), {
		confirmLabel: 'Eliminar',
		cancelLabel: 'Cancelar',
	});

	const emit = defineEmits<{
		confirm: [];
		cancel: [];
	}>();

	const dialogRef = ref<HTMLDialogElement | null>(null);
	let pressedOutside = false;

	function isOutsideDialog(e: PointerEvent, dialog: HTMLDialogElement): boolean {
		const rect = dialog.getBoundingClientRect();
		return e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom;
	}

	const onPointerDown = (e: PointerEvent): void => {
		if (!dialogRef.value) return;
		pressedOutside = isOutsideDialog(e, dialogRef.value);
	};

	const onPointerUp = (e: PointerEvent): void => {
		if (!dialogRef.value) return;
		if (pressedOutside && isOutsideDialog(e, dialogRef.value)) {
			dialogRef.value.close('cancel');
		}
		pressedOutside = false;
	};

	onMounted(() => {
		const dialog = dialogRef.value;
		if (!dialog) return;
		// Respaldo de light-dismiss cuando el navegador no soporta `closedby="any"`
		if (!('closedBy' in HTMLDialogElement.prototype)) {
			dialog.addEventListener('pointerdown', onPointerDown);
			dialog.addEventListener('pointerup', onPointerUp);
		}
	});

	onUnmounted(() => {
		const dialog = dialogRef.value;
		if (!dialog) return;
		dialog.removeEventListener('pointerdown', onPointerDown);
		dialog.removeEventListener('pointerup', onPointerUp);
	});

	function open(): void {
		dialogRef.value?.showModal();
	}

	function handleClose(): void {
		const dialog = dialogRef.value;
		if (!dialog) return;
		const decision = dialog.returnValue;
		dialog.returnValue = '';
		if (decision === 'confirm') {
			emit('confirm');
		} else {
			emit('cancel');
		}
	}

	defineExpose({ open });
</script>

<template>
	<dialog ref="dialogRef" aria-labelledby="confirm-dialog-title" closedby="any" @close="handleClose">
		<form method="dialog" class="flex flex-col gap-4 p-5">
			<div class="flex flex-col gap-1.5">
				<h2 id="confirm-dialog-title" class="text-base font-bold text-[var(--text)]">
					{{ title }}
				</h2>
				<p class="text-sm text-[var(--text-muted)]">
					{{ message }}
				</p>
			</div>

			<div class="flex flex-wrap justify-end gap-2 pt-1">
				<button type="submit" value="cancel" autofocus class="toolbar-btn">
					{{ cancelLabel }}
				</button>
				<button
					type="submit"
					value="confirm"
					class="toolbar-btn border-red-700 bg-red-700 text-white hover:border-red-800"
				>
					{{ confirmLabel }}
				</button>
			</div>
		</form>
	</dialog>
</template>
