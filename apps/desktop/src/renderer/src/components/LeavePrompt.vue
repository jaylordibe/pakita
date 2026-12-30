<script setup lang="ts">
import { keepEditing, pendingLeave } from '../unsaved-changes';

// Asked when the operator goes somewhere that would lose unsaved changes.
</script>

<template>
  <div v-if="pendingLeave" class="confirm" role="alert">
    <span class="grow">{{ pendingLeave.message }}</span>
    <button type="button" class="size-sm" @click="keepEditing">
      Keep editing
    </button>
    <button
      type="button"
      class="size-sm danger"
      data-testid="leave-confirm"
      @click="pendingLeave.leave()"
    >
      Discard changes
    </button>
  </div>
</template>
