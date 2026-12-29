<script setup lang="ts">
import { isUploadingBeforeSignOut, lossQuestion } from '../unsent';
import AppDialog from './AppDialog.vue';

// Before signing out, or signing in as someone else, loses changes that are
// only on this laptop (askToLose).
</script>

<template>
  <AppDialog
    v-if="lossQuestion"
    :title="lossQuestion.title"
    data-testid="loss-dialog"
    @close="lossQuestion.answer(false)"
  >
    <p class="text">{{ lossQuestion.text }}</p>
    <div class="actions">
      <button
        type="button"
        class="danger"
        data-testid="loss-accept"
        @click="lossQuestion.answer(true)"
      >
        {{ lossQuestion.loseLabel }}
      </button>
      <button
        type="button"
        class="primary"
        autofocus
        data-testid="loss-keep"
        @click="lossQuestion.answer(false)"
      >
        {{ lossQuestion.keepLabel }}
      </button>
    </div>
  </AppDialog>
  <AppDialog v-else-if="isUploadingBeforeSignOut" title="Signing out">
    <p class="text" role="status">Uploading your changes first…</p>
  </AppDialog>
</template>

<style scoped>
.text {
  margin: 0;
  color: var(--text-muted);
  line-height: 1.5;
}

.actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-top: 1.1rem;
}
</style>
