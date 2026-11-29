<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue';

import type {
  BackgroundItem,
  LiveState,
  SyncStatus,
} from '../../../shared/ipc-contract';
import { swatchStyle } from '../../../shared/theme-look';
import { messageOf } from '../errors';
import AppIcon from './AppIcon.vue';

// The Show workspace's media bin: the church's saved backgrounds. A click
// puts one under what is live — only the layer under the text changes, until
// another is chosen or the presentation stops (saved nowhere). They are
// managed in the Backgrounds mode.
const props = defineProps<{ live: LiveState }>();

const backgrounds = ref<BackgroundItem[]>([]);
const errorMessage = ref<string | null>(null);

// Folded away to give the slides the room: the operator's choice, kept on
// this laptop when storage allows.
const STORAGE_KEY = 'pakita.show.bin-open';
function initiallyOpen(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}
const isOpen = ref(initiallyOpen());
watch(isOpen, (open) => {
  try {
    localStorage.setItem(STORAGE_KEY, String(open));
  } catch {
    // Not kept: open again next time.
  }
});

async function load(): Promise<void> {
  backgrounds.value = await window.pakita.backgrounds.list();
}

async function choose(backgroundId: string | null): Promise<void> {
  errorMessage.value = null;
  try {
    await window.pakita.live.setBackground(backgroundId);
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  // A background's file arrives with a synchronisation.
  unsubscribe = window.pakita.sync.onStatus((status: SyncStatus) => {
    if (status.state === 'idle') void load();
  });
  await load();
});
onUnmounted(() => unsubscribe?.());
</script>

<template>
  <section class="bin" :class="{ open: isOpen }" aria-label="Backgrounds">
    <div class="head">
      <button
        class="sm ghost toggle"
        :aria-expanded="isOpen"
        data-testid="media-bin-toggle"
        @click="isOpen = !isOpen"
      >
        <AppIcon :name="isOpen ? 'chevron-down' : 'chevron-up'" />
        Backgrounds
      </button>
      <span v-if="isOpen && !props.live.isLive" class="hint">
        Choose a background while presenting.
      </span>
      <p v-if="errorMessage" class="error" role="alert">
        <AppIcon name="alert" />
        <span>{{ errorMessage }}</span>
      </p>
    </div>
    <ul
      v-if="isOpen"
      class="tiles"
      role="group"
      aria-label="Background"
      data-testid="live-backgrounds"
    >
      <li>
        <button
          class="tile"
          :aria-pressed="live.isLive && live.backgroundId === null"
          :disabled="!live.isLive"
          data-testid="live-background-clear"
          @click="choose(null)"
        >
          <span class="swatch black" aria-hidden="true"></span>
          <span class="name">Black</span>
        </button>
      </li>
      <li v-for="background in backgrounds" :key="background.id">
        <button
          class="tile"
          :aria-pressed="live.isLive && background.id === live.backgroundId"
          :disabled="!live.isLive"
          :data-testid="`live-background-${background.name}`"
          @click="choose(background.id)"
        >
          <span
            class="swatch"
            aria-hidden="true"
            :style="swatchStyle(background.look)"
          >
            <span v-if="background.kind === 'video'" class="kind">
              <AppIcon name="play" />
            </span>
          </span>
          <span class="name">{{ background.name }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.bin {
  display: grid;
  gap: 0.45rem;
  padding: 0.4rem 1rem 0.5rem;
  background: var(--canvas);
  border-top: 1px solid var(--border);
}

.bin.open {
  padding-bottom: 0.75rem;
}

.head {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  min-width: 0;
}

.toggle {
  margin-left: -0.5rem;
  font-weight: 600;
  color: var(--text-muted);
}

.hint {
  font-size: 0.75rem;
  color: var(--text-faint);
}

.error {
  margin: 0;
}

.tiles {
  display: flex;
  gap: 0.6rem;
  margin: 0;
  padding: 0.15rem 0.15rem 0.3rem;
  list-style: none;
  overflow-x: auto;
}

.tile {
  flex-direction: column;
  align-items: stretch;
  gap: 0.3rem;
  width: 8.25rem;
  min-height: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.74rem;
  font-weight: 500;
}

.tile:hover:not(:disabled) {
  background: transparent;
  color: var(--text);
}

.tile:disabled {
  opacity: 0.55;
}

.swatch {
  position: relative;
  display: block;
  aspect-ratio: 16 / 9;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background-size: cover;
  background-position: center;
  transition:
    border-color 160ms var(--ease-out),
    box-shadow 200ms var(--ease-out);
}

.swatch.black {
  background: #000;
}

.tile:hover:not(:disabled) .swatch {
  border-color: var(--border-strong);
}

/* The background under what is live. */
.tile[aria-pressed='true'] .swatch {
  border-color: transparent;
  box-shadow:
    0 0 0 2px var(--live),
    0 8px 18px -8px rgb(255 90 110 / 0.55);
}

.tile[aria-pressed='true'] {
  color: var(--text);
  font-weight: 600;
}

.kind {
  position: absolute;
  right: 0.3rem;
  bottom: 0.3rem;
  display: grid;
  place-items: center;
  width: 1.2rem;
  height: 1.2rem;
  border-radius: 50%;
  color: #fff;
  background: rgb(0 0 0 / 0.55);
}

.kind .icon {
  width: 0.65rem;
  height: 0.65rem;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}
</style>
