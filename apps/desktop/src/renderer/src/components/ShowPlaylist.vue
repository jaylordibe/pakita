<script setup lang="ts">
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useId,
} from 'vue';

import type {
  PlaylistSummary,
  PlaylistView,
} from '../../../shared/ipc-contract';
import { matchesName } from '../name-search';
import AppIcon from './AppIcon.vue';
import { vTooltip } from '../tooltip';

// The service order beside the library in the Show workspace: one playlist,
// its entries in order, each marked ready or not. Choosing an entry puts its
// slides in the grid; a double-click presents the playlist from it. Another
// playlist is found by typing part of its name (an editable combobox, the
// WAI-ARIA pattern). Playlists are edited in the Playlists mode; here they
// are only run.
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

// The playlist the operator chose last, and the read that shows it: a read
// overtaken by another choice is dropped.
let chosenId: string | null = null;
let reads = 0;

async function open(playlistId: string | null): Promise<void> {
  chosenId = playlistId;
  const read = ++reads;
  const view = playlistId
    ? await window.pakita.playlists.get(playlistId)
    : null;
  if (read !== reads) return;
  playlist.value = view;
  emit('service', view);
}

async function load(): Promise<void> {
  playlists.value = await window.pakita.playlists.list();
  const wanted = chosenId ?? remembered();
  const chosen =
    playlists.value.find((summary) => summary.id === wanted) ??
    playlists.value[0];
  await open(chosen?.id ?? null);
}

// The search box: every playlist whose name holds what was typed (all of
// them when nothing is), newest service first as the list comes.
const listId = useId();
const query = ref('');
const isOpen = ref(false);
const activeIndex = ref(0);
const matches = computed(() =>
  playlists.value.filter((summary) => matchesName(summary.name, query.value)),
);
const activeOptionId = computed(() =>
  isOpen.value && matches.value.length > 0
    ? `${listId}-${activeIndex.value}`
    : undefined,
);

function openList(): void {
  isOpen.value = true;
  activeIndex.value = 0;
}

async function choose(
  summary: PlaylistSummary,
  input?: HTMLInputElement,
): Promise<void> {
  query.value = '';
  isOpen.value = false;
  // Let go of focus, so the presenter keys work the presentation again.
  input?.blur();
  remember(summary.id);
  await open(summary.id);
}

function move(step: number): void {
  isOpen.value = true;
  const count = matches.value.length;
  if (count === 0) return;
  activeIndex.value = (activeIndex.value + step + count) % count;
  void nextTick(() =>
    document
      .getElementById(`${listId}-${activeIndex.value}`)
      ?.scrollIntoView({ block: 'nearest' }),
  );
}

function onEnter(event: KeyboardEvent): void {
  const summary = matches.value[activeIndex.value];
  if (summary) void choose(summary, event.target as HTMLInputElement);
}

function cancel(event: KeyboardEvent): void {
  query.value = '';
  isOpen.value = false;
  (event.target as HTMLInputElement).blur();
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  // Entries and their readiness change as content arrives.
  unsubscribe = window.pakita.sync.onContentChanged(() => void load());
  await load();
});
onUnmounted(() => unsubscribe?.());

defineExpose({ reload: load });
</script>

<template>
  <section class="service" aria-label="Playlist">
    <div class="panel-head">
      <h1 data-testid="show-playlist-name">
        {{ playlist?.name ?? 'Playlist' }}
      </h1>
      <span v-if="playlist" class="count">{{ playlist.entries.length }}</span>
    </div>

    <div class="search-field combobox">
      <AppIcon name="search" />
      <input
        v-model="query"
        type="search"
        role="combobox"
        placeholder="Search playlists"
        aria-label="Search playlists"
        aria-autocomplete="list"
        autocomplete="off"
        spellcheck="false"
        :aria-expanded="isOpen"
        :aria-controls="listId"
        :aria-activedescendant="activeOptionId"
        :disabled="playlists.length === 0"
        data-testid="show-playlist-search"
        @focus="openList"
        @input="openList"
        @blur="isOpen = false"
        @keydown.down.prevent="move(1)"
        @keydown.up.prevent="move(-1)"
        @keydown.enter.prevent="onEnter"
        @keydown.esc.prevent="cancel"
      />
      <ul v-show="isOpen" :id="listId" role="listbox" class="combobox-list">
        <li
          v-for="(summary, index) in matches"
          :id="`${listId}-${index}`"
          :key="summary.id"
          role="option"
          :aria-selected="index === activeIndex"
          :data-testid="`show-playlist-option-${summary.name}`"
          @mousedown.prevent="choose(summary)"
          @mousemove="activeIndex = index"
        >
          <span class="item-title">{{ summary.name }}</span>
          <span v-if="summary.serviceDate" class="item-sub">
            {{ summary.serviceDate }}
          </span>
        </li>
        <li
          v-if="matches.length === 0"
          class="combobox-none"
          role="presentation"
        >
          No playlist matches “{{ query.trim() }}”.
        </li>
      </ul>
    </div>

    <ol v-if="playlist" class="list">
      <li v-for="(entry, index) in playlist.entries" :key="index">
        <button
          v-tooltip.truncated="entry.title"
          class="list-item"
          :class="{ missing: !entry.isReady, live: index === liveIndex }"
          :aria-current="index === focusedIndex ? 'true' : undefined"
          :data-testid="`show-entry-${index}`"
          @click="emit('focus', index)"
          @dblclick="entry.isReady && emit('present', index)"
        >
          <span class="position">{{ index + 1 }}</span>
          <span class="item-title">{{ entry.title }}</span>
          <span v-if="index === liveIndex" class="live-dot" aria-hidden="true">
          </span>
          <span
            v-else-if="!entry.isReady"
            v-tooltip="entry.note ?? 'Not on this laptop yet'"
            class="warn"
          >
            <AppIcon name="alert" />
          </span>
          <span v-if="index === liveIndex" class="visually-hidden">
            On screen
          </span>
          <span v-else-if="!entry.isReady" class="visually-hidden">
            Not on this laptop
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
/* A list column (style.css), like the library above it. */
.panel-head h1 {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.panel-head .count {
  flex: none;
  margin: 0 0.4rem 0 0.35rem;
}

.combobox-list [role='option'] {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.3rem 0.5rem;
  font-size: 0.75rem;
  white-space: nowrap;
}

.combobox-list .item-sub {
  flex: none;
}

.list {
  padding-top: 0.15rem;
}

.item-title {
  flex: 1;
}

.position {
  flex: none;
  width: 0.9rem;
  font-size: 0.68rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  text-align: right;
}

.missing .item-title {
  color: var(--text-muted);
}

.warn {
  flex: none;
  display: grid;
  color: var(--warning);
}

.warn .icon {
  width: 0.75rem;
  height: 0.75rem;
}

/* The entry on screen. */
.live-dot {
  flex: none;
  width: 0.4rem;
  height: 0.4rem;
  border-radius: 50%;
  background: var(--live);
  box-shadow: 0 0 0 2px var(--live-soft);
}

.list-item.live .position {
  color: var(--live);
}
</style>
