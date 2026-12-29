<script setup lang="ts">
import { onMounted, ref } from 'vue';

// A dialog over the whole operator window, for what must be answered first.
// The system's own modal dialog: focus stays in it, and Escape closes it.
defineProps<{ title: string }>();
const emit = defineEmits<{ close: [] }>();

const dialog = ref<HTMLDialogElement | null>(null);
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <!-- Its keys are its own: Space on a button here never moves the slides. -->
  <dialog
    ref="dialog"
    class="dialog"
    aria-labelledby="dialog-title"
    @cancel.prevent="emit('close')"
    @keydown.stop
  >
    <h2 id="dialog-title">{{ title }}</h2>
    <slot />
  </dialog>
</template>

<style scoped>
.dialog {
  width: min(34rem, calc(100vw - 3rem));
  max-height: calc(100vh - 4rem);
  padding: 1.25rem;
  overflow-y: auto;
  color: var(--text);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 24px 60px -20px rgb(0 0 0 / 0.7);
}

.dialog::backdrop {
  background: rgb(5 6 12 / 0.62);
}

h2 {
  margin: 0 0 0.6rem;
  font-size: 1rem;
}
</style>
