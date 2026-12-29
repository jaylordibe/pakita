<script setup lang="ts">
import type { UnsentState } from '../../../shared/ipc-contract';
import { vTooltip } from '../tooltip';
import AppIcon from './AppIcon.vue';

// Beside an item in a list: its latest change is only on this laptop.
defineProps<{ state: UnsentState | null }>();
</script>

<template>
  <span
    v-if="state"
    v-tooltip="
      state === 'waiting'
        ? 'Saved on this laptop, not uploaded yet'
        : 'Not uploaded: it needs your choice'
    "
    class="unsent"
    :class="{ problem: state !== 'waiting' }"
    :data-unsent="state"
  >
    <AppIcon :name="state === 'waiting' ? 'upload' : 'alert'" />
    <span class="visually-hidden">
      {{ state === 'waiting' ? 'not uploaded yet' : 'needs your choice' }}
    </span>
  </span>
</template>

<style scoped>
.unsent {
  flex: none;
  display: inline-flex;
  margin-left: auto;
  color: var(--text-muted);
}

.unsent.problem {
  color: var(--warning);
}

.unsent .icon {
  width: 0.8rem;
  height: 0.8rem;
}
</style>
