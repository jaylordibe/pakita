<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';

import type {
  BackgroundItem,
  LiveState,
  SyncStatus,
} from '../../../shared/ipc-contract';
import { swatchStyle } from '../../../shared/theme-look';
import { messageOf } from '../errors';
import AppIcon from './AppIcon.vue';

// The church's saved backgrounds, in the live column while Show is open. A
// click puts one under what is live — only the layer under the text
// changes — and it stays, through Stop and the next Go Live, until another
// is chosen or the app closes (saved nowhere). The chosen one is marked even
// while nothing is live, so the next Go Live is never a surprise. They are
// managed in the Backgrounds mode.
const props = defineProps<{ live: LiveState }>();

const backgrounds = ref<BackgroundItem[]>([]);
const errorMessage = ref<string | null>(null);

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
  <section class="bin" aria-label="Backgrounds">
    <div class="head">
      <span>Backgrounds</span>
      <span v-if="!props.live.isLive" class="hint">While presenting</span>
    </div>
    <p v-if="errorMessage" class="error" role="alert">
      <AppIcon name="alert" />
      <span>{{ errorMessage }}</span>
    </p>
    <ul
      class="tiles"
      role="group"
      aria-label="Background"
      data-testid="live-backgrounds"
    >
      <li>
        <button
          class="tile"
          :aria-pressed="live.backgroundId === null"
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
          :aria-pressed="background.id === live.backgroundId"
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
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-top: 0.6rem;
  border-top: 1px solid var(--border);
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
}

.hint {
  font-weight: 400;
  color: var(--text-faint);
}

.error {
  margin: 0;
}

/* Two tiles to a row, scrolling when there are more. */
.tiles {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: start;
  gap: 0.55rem;
  margin: 0;
  padding: 0.15rem 0.15rem 0.3rem;
  list-style: none;
  overflow-y: auto;
}

.tile {
  flex-direction: column;
  align-items: stretch;
  gap: 0.25rem;
  width: 100%;
  min-height: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 500;
}

.tile:hover:not(:disabled) {
  background: transparent;
  color: var(--text);
}

.tile:active:not(:disabled) {
  transform: none;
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
    0 6px 14px -6px rgb(255 90 110 / 0.55);
}

.tile[aria-pressed='true'] {
  color: var(--text);
  font-weight: 600;
}

/* Chosen, but nothing is live: the next Go Live shows it. Selection violet,
   as On-Air Red is only for what is on screen. */
.tile:disabled[aria-pressed='true'] .swatch {
  box-shadow: 0 0 0 2px var(--accent);
}

.kind {
  position: absolute;
  right: 0.25rem;
  bottom: 0.25rem;
  display: grid;
  place-items: center;
  width: 1.1rem;
  height: 1.1rem;
  border-radius: 50%;
  color: #fff;
  background: rgb(0 0 0 / 0.55);
}

.kind .icon {
  width: 0.6rem;
  height: 0.6rem;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
}
</style>
