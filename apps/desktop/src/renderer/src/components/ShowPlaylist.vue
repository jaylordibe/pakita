<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef } from 'vue';

import type {
  PlaylistSummary,
  PlaylistView,
  SyncStatus,
} from '../../../shared/ipc-contract';
import AppIcon from './AppIcon.vue';

// The service order beside the library in the Show workspace: one playlist,
// its entries in order, each marked ready or not. Choosing an entry puts its
// slides in the grid; a double-click presents the playlist from it. The
// playlist is edited in the Playlists mode; here it is only run.
defineProps<{
  /** The entry whose slides the grid shows. */
  focusedIndex: number | null;
  /** The entry on screen, when this playlist is live. */
  liveIndex: number | null;
}>();
const emit = defineEmits<{
  /** The playlist shown (null: none), each time it is read. */
  service: [view: PlaylistView | null];
  focus: [index: number];
  present: [index: number];
}>();

const playlists = ref<PlaylistSummary[]>([]);
// Replaced whole: its entries stay plain objects.
const playlist = shallowRef<PlaylistView | null>(null);

// The playlist last chosen on this laptop, for the next time the app opens:
// a convenience only, so a storage that is unavailable changes nothing.
const STORAGE_KEY = 'pakita.show.playlist';
function remembered(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}
function remember(playlistId: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, playlistId);
  } catch {
    // Not kept: the first playlist opens next time.
  }
}

async function open(playlistId: string | null): Promise<void> {
  const view = playlistId
    ? await window.pakita.playlists.get(playlistId)
    : null;
  playlist.value = view;
  emit('service', view);
}

async function load(): Promise<void> {
  playlists.value = await window.pakita.playlists.list();
  const wanted = playlist.value?.id ?? remembered();
  const chosen =
    playlists.value.find((summary) => summary.id === wanted) ??
    playlists.value[0];
  await open(chosen?.id ?? null);
}

async function choose(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  // Let go of focus, so the presenter keys never change the playlist.
  select.blur();
  remember(select.value);
  await open(select.value);
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  // Entries and their readiness change as content arrives.
  unsubscribe = window.pakita.sync.onStatus((status: SyncStatus) => {
    if (status.state === 'idle') void load();
  });
  await load();
});
onUnmounted(() => unsubscribe?.());

defineExpose({ reload: load });
</script>

<template>
  <section class="service" aria-label="Playlist">
    <div class="head">
      <label class="with-icon pick">
        <AppIcon name="playlists" />
        <span class="visually-hidden">Playlist</span>
        <select
          :value="playlist?.id ?? ''"
          :disabled="playlists.length === 0"
          data-testid="show-playlist-select"
          @change="choose"
        >
          <option v-if="playlists.length === 0" value="">No playlists</option>
          <option
            v-for="summary in playlists"
            :key="summary.id"
            :value="summary.id"
          >
            {{ summary.name
            }}{{ summary.serviceDate ? ` · ${summary.serviceDate}` : '' }}
          </option>
        </select>
      </label>
    </div>

    <ol v-if="playlist" class="entries">
      <li v-for="(entry, index) in playlist.entries" :key="index">
        <button
          class="entry"
          :class="{ missing: !entry.isReady, live: index === liveIndex }"
          :aria-current="index === focusedIndex ? 'true' : undefined"
          :title="
            entry.isReady
              ? 'Double-click to present the playlist from here'
              : (entry.note ?? 'Not on this laptop yet')
          "
          :data-testid="`show-entry-${index}`"
          @click="emit('focus', index)"
          @dblclick="entry.isReady && emit('present', index)"
        >
          <span class="position">{{ index + 1 }}</span>
          <span class="entry-text">
            <span class="entry-title">{{ entry.title }}</span>
            <span v-if="entry.detail || !entry.isReady" class="entry-sub">
              <template v-if="!entry.isReady">Not on this laptop</template>
              <template v-else>{{ entry.detail }}</template>
            </span>
          </span>
          <span v-if="index === liveIndex" class="live-dot" aria-hidden="true">
          </span>
          <AppIcon v-else-if="!entry.isReady" name="alert" class="warn" />
          <span v-if="index === liveIndex" class="visually-hidden">
            On screen
          </span>
        </button>
      </li>
      <li v-if="playlist.entries.length === 0" class="list-empty">
        This playlist is empty. Add songs from the library and passages from
        Bible.
      </li>
    </ol>
    <p v-else class="list-empty">
      No playlists yet. Make one in Playlists to run the service from here.
    </p>
  </section>
</template>

<style scoped>
.service {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-height: 0;
}

.head {
  display: flex;
  gap: 0.4rem;
}

.pick {
  flex: 1;
  min-width: 0;
}

.pick select {
  --control-height: 2rem;
  width: 100%;
  font-size: 0.82rem;
  font-weight: 600;
  background-color: var(--surface);
}

.entries {
  flex: 1;
  min-height: 0;
  display: grid;
  align-content: start;
  gap: 2px;
  margin: 0 -0.35rem;
  padding: 0 0.35rem;
  list-style: none;
  overflow-y: auto;
}

.entry {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 0.55rem;
  width: 100%;
  min-height: 0;
  padding: 0.45rem 0.55rem;
  border-color: transparent;
  background: transparent;
  text-align: left;
  white-space: normal;
  font-weight: 500;
}

.entry:hover:not(:disabled) {
  background: var(--surface);
  border-color: transparent;
}

.entry:active:not(:disabled) {
  transform: none;
}

.entry[aria-current='true'] {
  background: var(--accent-soft);
  border-color: rgb(139 108 255 / 0.28);
}

.position {
  flex: none;
  width: 1.1rem;
  font-size: 0.72rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  text-align: right;
}

.entry-text {
  flex: 1;
  min-width: 0;
  display: grid;
  gap: 0.05rem;
}

.entry-title,
.entry-sub {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.entry-sub {
  font-size: 0.74rem;
  font-weight: 400;
  color: var(--text-muted);
}

.missing .entry-title {
  color: var(--text-muted);
}

.missing .entry-sub,
.warn {
  color: var(--warning);
}

.warn {
  flex: none;
  width: 0.95rem;
  height: 0.95rem;
}

/* The entry on screen. */
.live-dot {
  flex: none;
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  background: var(--live);
  box-shadow: 0 0 0 3px var(--live-soft);
}

.entry.live .position {
  color: var(--live);
}
</style>
