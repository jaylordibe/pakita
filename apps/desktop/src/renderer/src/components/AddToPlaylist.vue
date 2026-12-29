<script setup lang="ts">
import { onMounted, ref, watch } from 'vue';

import type {
  PlaylistItemInput,
  PlaylistSummary,
} from '../../../shared/ipc-contract';
import { messageOf } from '../errors';
import AppIcon from './AppIcon.vue';

// Appends one entry to a playlist chosen from the list (saved on this laptop, uploaded after).
const props = defineProps<{ entry: PlaylistItemInput | null }>();
const emit = defineEmits<{ added: [] }>();

const playlists = ref<PlaylistSummary[]>([]);
const message = ref<string | null>(null);
const isError = ref(false);

const isAdding = ref(false);
const entryKey = () => JSON.stringify(props.entry);

async function add(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  const playlistId = select.value;
  select.value = '';
  select.blur();
  const entry = props.entry;
  if (!playlistId || !entry || isAdding.value) return;
  // The note is about this entry: one chosen meanwhile never shows it.
  const key = entryKey();
  const report = (text: string, failed: boolean): void => {
    if (entryKey() !== key) return;
    message.value = text;
    isError.value = failed;
  };
  message.value = null;
  isError.value = false;
  isAdding.value = true;
  try {
    const playlist = await window.pakita.playlists.get(playlistId);
    if (!playlist) {
      report('That playlist is no longer on this laptop.', true);
      return;
    }
    await window.pakita.playlists.update(playlistId, {
      name: playlist.name,
      serviceDate: playlist.serviceDate,
      items: [...playlist.entries.map((item) => item.input), entry],
      expectedSyncVersion: playlist.syncVersion,
    });
    report(`Added to ${playlist.name}.`, false);
    emit('added');
  } catch (error) {
    report(messageOf(error), true);
  } finally {
    isAdding.value = false;
  }
}

// The note reports what happened to one entry: choosing another song,
// arrangement or passage clears it. Compared by value, so a refreshed copy of
// the same entry (a sync reloading the song) keeps it.
watch(entryKey, () => {
  message.value = null;
  isError.value = false;
});

onMounted(async () => {
  playlists.value = await window.pakita.playlists.list();
});
</script>

<template>
  <span class="picker">
    <span class="with-icon">
      <AppIcon name="list-plus" />
      <select
        aria-label="Add to playlist"
        data-testid="add-to-playlist"
        :disabled="!props.entry || playlists.length === 0 || isAdding"
        @change="add"
      >
        <option value="">Add to playlist…</option>
        <option
          v-for="playlist in playlists"
          :key="playlist.id"
          :value="playlist.id"
        >
          {{ playlist.name }}
        </option>
      </select>
    </span>
    <span
      v-if="message"
      class="status-note"
      :class="{ failed: isError }"
      role="status"
    >
      <AppIcon :name="isError ? 'alert' : 'check'" />
      {{ message }}
    </span>
  </span>
</template>

<style scoped>
/* A native picker is as wide as its longest playlist name: capped, so a long
   name never pushes the actions beside it onto another line (the chosen
   name ends in an ellipsis). */
.picker select {
  max-width: 13rem;
}
</style>
