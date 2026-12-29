<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';

import type { UnsentChange } from '../../../shared/ipc-contract';
import { messageOf } from '../errors';
import { changesText, kindNameOf } from '../unsent';
import AppDialog from './AppDialog.vue';
import AppIcon from './AppIcon.vue';

// The changes that cannot upload until the operator chooses: the same item
// was changed or deleted on another laptop, or the server said no.
const emit = defineEmits<{ close: [] }>();

const problems = ref<UnsentChange[]>([]);
const waitingCount = ref(0);
const errorMessage = ref<string | null>(null);
const isBusy = ref(false);

async function load(): Promise<void> {
  const changes = await window.pakita.sync.listUnsent();
  problems.value = changes.filter((change) => change.state !== 'waiting');
  waitingCount.value = changes.length - problems.value.length;
  if (problems.value.length === 0) emit('close');
}

function titleOf(change: UnsentChange): string {
  if (change.kind === 'defaultStyle') {
    return change.id === 'bible' ? 'Bible style' : 'Song style';
  }
  return change.name || kindNameOf(change.kind);
}

function reasonOf(change: UnsentChange): string {
  if (change.state === 'conflict') {
    return change.isDeletion
      ? 'You deleted it here, and it was changed on another laptop.'
      : 'It was changed on another laptop too.';
  }
  if (change.state === 'deleted') {
    return 'It was deleted on another laptop after you changed it here.';
  }
  const what = change.isDeletion ? 'delete it' : 'take this change';
  return `The server did not ${what}: ${change.message ?? 'no reason given.'}`;
}

/** What each choice does, in the words of what happened. */
function labelsOf(change: UnsentChange): { keep: string; discard: string } {
  if (change.state === 'conflict') {
    return change.isDeletion
      ? { keep: 'Delete it', discard: 'Keep theirs' }
      : { keep: 'Keep mine', discard: 'Use theirs' };
  }
  if (change.state === 'deleted') {
    return { keep: 'Restore it', discard: 'Let it go' };
  }
  return { keep: 'Try again', discard: 'Discard my change' };
}

async function choose(
  change: UnsentChange,
  choice: 'keep' | 'discard',
): Promise<void> {
  isBusy.value = true;
  errorMessage.value = null;
  try {
    await window.pakita.sync.resolveUnsent(change.kind, change.id, choice);
    await load();
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isBusy.value = false;
  }
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  unsubscribe = window.pakita.sync.onContentChanged(() => void load());
  await load();
});
onUnmounted(() => unsubscribe?.());
</script>

<template>
  <AppDialog
    title="Changes that need your choice"
    data-testid="unsent-dialog"
    @close="emit('close')"
  >
    <ul class="changes">
      <li
        v-for="change in problems"
        :key="`${change.kind}-${change.id}`"
        :data-testid="`unsent-${titleOf(change)}`"
      >
        <div class="what">
          <strong>{{ titleOf(change) }}</strong>
          <span v-if="change.kind !== 'defaultStyle'" class="kind">
            {{ kindNameOf(change.kind) }}
          </span>
          <p>{{ reasonOf(change) }}</p>
        </div>
        <div class="choices">
          <button
            type="button"
            class="size-sm"
            :disabled="isBusy"
            data-testid="unsent-discard"
            @click="choose(change, 'discard')"
          >
            {{ labelsOf(change).discard }}
          </button>
          <button
            type="button"
            class="size-sm primary"
            :disabled="isBusy"
            data-testid="unsent-keep"
            @click="choose(change, 'keep')"
          >
            {{ labelsOf(change).keep }}
          </button>
        </div>
      </li>
    </ul>
    <p v-if="errorMessage" class="error" role="alert">
      <AppIcon name="alert" />
      <span>{{ errorMessage }}</span>
    </p>
    <footer>
      <span class="waiting">
        <template v-if="waitingCount > 0">
          {{ changesText(waitingCount) }} more
          {{ waitingCount === 1 ? 'uploads' : 'upload' }} on
          {{ waitingCount === 1 ? 'its' : 'their' }} own.
        </template>
      </span>
      <button type="button" class="size-sm" @click="emit('close')">
        Decide later
      </button>
    </footer>
  </AppDialog>
</template>

<style scoped>
.changes {
  display: grid;
  margin: 0;
  padding: 0;
  list-style: none;
}

.changes li {
  display: flex;
  align-items: center;
  gap: 1rem;
  padding: 0.75rem 0;
  border-top: 1px solid var(--border);
}

.what {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.kind {
  margin-left: 0.4rem;
  font-size: 0.75rem;
  color: var(--text-muted);
}

.what p {
  margin: 0.2rem 0 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}

.choices {
  flex: none;
  display: flex;
  gap: 0.4rem;
}

footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding-top: 0.75rem;
  border-top: 1px solid var(--border);
}

.waiting {
  font-size: 0.8rem;
  color: var(--text-muted);
}
</style>
