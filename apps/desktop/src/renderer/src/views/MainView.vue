<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue';

import {
  type AccountCapabilities,
  type AccountSummary,
  type LiveState,
  type PlaylistView,
  type Song,
  type SongSummary,
  type SyncStatus,
  type WorkspaceSummary,
  LIBRARY_LIST_LIMIT,
} from '../../../shared/ipc-contract';
import { apiConstraints } from '../../../shared/api/constraints';
import { importLyrics, type LyricsImport } from '../../../shared/lyrics-import';
import {
  buildSongSlides,
  shortcutKeysAround,
  type Slide,
  type SlideSong,
} from '../../../shared/slides';
import AddToPlaylist from '../components/AddToPlaylist.vue';
import AppIcon, { type IconName } from '../components/AppIcon.vue';
import AppShell from '../components/AppShell.vue';
import BiblePanel from '../components/BiblePanel.vue';
import LeavePrompt from '../components/LeavePrompt.vue';
import CopyToWorkspace from '../components/CopyToWorkspace.vue';
import InvitationsPanel from '../components/InvitationsPanel.vue';
import PlaylistsPanel from '../components/PlaylistsPanel.vue';
import LyricsPaste from '../components/LyricsPaste.vue';
import ShowPlaylist from '../components/ShowPlaylist.vue';
import SlideGrid from '../components/SlideGrid.vue';
import SongEditor from '../components/SongEditor.vue';
import UnsentDialog from '../components/UnsentDialog.vue';
import UnsentMark from '../components/UnsentMark.vue';
import StylesPanel from '../components/StylesPanel.vue';
import BackgroundsPanel from '../components/BackgroundsPanel.vue';
import { lyricsWithStanzaBreaks } from '../clipboard-lyrics';
import { messageOf } from '../errors';
import { useSignOut } from '../sign-out';
import { vTooltip } from '../tooltip';
import { changesText } from '../unsent';
import { leave } from '../unsaved-changes';

const props = defineProps<{
  account: AccountSummary;
  workspaceId: string;
  live: LiveState;
}>();
const emit = defineEmits<{
  signedOut: [];
  signIn: [];
  changeWorkspace: [];
  stateChanged: [];
  /**
   * The mode shown (`editor`: a song editor in place of Show's grid), so the
   * live column knows whether that grid is up.
   */
  mode: [mode: Tab | 'editor'];
}>();

// The person's other churches, for copying songs (needs the server), and
// this church's name for the top bar (unknown offline).
const otherWorkspaces = ref<WorkspaceSummary[]>([]);
const churchName = ref<string | null>(null);
async function loadOtherWorkspaces(): Promise<void> {
  if (!props.account.isSignedIn) return;
  try {
    const workspaces = await window.pakita.workspaces.list();
    churchName.value =
      workspaces.find((workspace) => workspace.id === props.workspaceId)
        ?.name ?? null;
    otherWorkspaces.value = workspaces.filter(
      (workspace) => workspace.id !== props.workspaceId,
    );
  } catch {
    // Offline: asked again when the server answers.
    isAnswerOwed = true;
  }
}

type Tab =
  | 'show'
  | 'bible'
  | 'playlists'
  | 'styles'
  | 'backgrounds'
  | 'members';
const CONTENT_TABS: ReadonlyArray<{ id: Tab; label: string; icon: IconName }> =
  [
    { id: 'show', label: 'Show', icon: 'show' },
    { id: 'bible', label: 'Bible', icon: 'bible' },
    { id: 'playlists', label: 'Playlists', icon: 'playlists' },
    { id: 'styles', label: 'Styles', icon: 'themes' },
    { id: 'backgrounds', label: 'Backgrounds', icon: 'image' },
  ];

// Administration, offered only to whoever may do it (the server checks every
// request anyway). Unknown offline, so hidden until the server answers.
const capabilities = ref<AccountCapabilities | null>(null);
const TABS = computed(() => [
  ...CONTENT_TABS,
  ...(capabilities.value?.canInviteMembers
    ? [{ id: 'members' as const, label: 'People', icon: 'people' as const }]
    : []),
]);
async function loadCapabilities(): Promise<void> {
  if (!props.account.isSignedIn) return;
  capabilities.value = await window.pakita.account.getCapabilities();
}
const tab = ref<Tab>('show');
const search = ref('');
const songs = ref<SongSummary[]>([]);
/** The library is shown up to this many songs; the rest by searching. */
const hasMoreSongs = ref(false);
const selectedSong = ref<Song | null>(null);
const arrangementId = ref<string | null>(null);
// New song opens a blank editor. Paste song reads the clipboard and opens the
// editor with the song read from it; Review there goes back to the paste
// preview with the same lyrics.
const editing = ref<'paste' | 'new' | 'existing' | null>(null);
/** The slide the editor opens at: the one the operator was looking at. */
const editingAt = shallowRef<SlideSong | null>(null);
const draft = ref<LyricsImport | null>(null);
const pastedText = ref('');
// Each new song gets an editor of its own: a second New song or Paste song
// never reopens the one already open.
const newSongCount = ref(0);

function startNewSong(fromPaste: LyricsImport | null, text = ''): void {
  draft.value = fromPaste;
  pastedText.value = text;
  newSongCount.value += 1;
  editing.value = 'new';
}

function chooseTab(next: Tab): void {
  if (next === tab.value) return;
  leave(() => {
    tab.value = next;
  });
}

const MAX_SECTION_LENGTH =
  apiConstraints.SongSectionInputDto.lyrics.maxLength ?? Infinity;

/** The clipboard's lyrics, straight into the editor; read on this press only. */
async function pasteSong(): Promise<void> {
  errorMessage.value = null;
  try {
    const copy = await window.pakita.app.readClipboard();
    if (!copy.text.trim()) {
      errorMessage.value = 'The clipboard has no text. Copy the lyrics first.';
      return;
    }
    const text = lyricsWithStanzaBreaks(copy.text, copy.html) ?? copy.text;
    const linesPerSlide = await window.pakita.app.getLinesPerSlide();
    const read = importLyrics(text, { linesPerSlide });
    const isUsable =
      read.sections.length > 0 &&
      read.sections.every(
        (section) => section.lyrics.length <= MAX_SECTION_LENGTH,
      );
    if (isUsable) {
      startNewSong(read, text);
      return;
    }
    // Nothing to sing, or a section too long to save: the preview says why.
    pastedText.value = text;
    editing.value = 'paste';
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}
const syncStatus = ref<SyncStatus>({
  state: 'idle',
  lastSyncedAt: null,
  message: null,
  unsentCount: 0,
  problemCount: 0,
});
/** The changes that need the operator's choice, listed. */
const isUnsentOpen = ref(false);
const errorMessage = ref<string | null>(null);

const previewSlides = computed(() =>
  selectedSong.value
    ? (buildSongSlides(selectedSong.value, arrangementId.value ?? undefined) ??
      [])
    : [],
);

// The selected song in its chosen arrangement, as a playlist entry.
const songEntry = computed(() => {
  const song = selectedSong.value;
  if (!song) return null;
  const arrangement = song.arrangements.find(
    (candidate) => candidate.id === arrangementId.value,
  );
  return {
    kind: 'song' as const,
    songId: song.id,
    ...(arrangement && !arrangement.isDefault
      ? { arrangementName: arrangement.name }
      : {}),
  };
});

// The top bar says the state in a word or two; the whole story (the
// server's message, the exact time) is in its tooltip and read out to
// assistive technology.
const syncTime = computed(() => {
  const at = syncStatus.value.lastSyncedAt;
  return at
    ? new Date(at).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      })
    : null;
});
// Signed out (or the session ended): the pill signs in instead of syncing.
const needsSignIn = computed(
  () =>
    !props.account.isSignedIn || syncStatus.value.state === 'sign-in-required',
);
// Those needing a choice are counted beside the pill, not in it.
const waitingCount = computed(
  () => syncStatus.value.unsentCount - syncStatus.value.problemCount,
);
const syncLabel = computed(() => {
  const status = syncStatus.value;
  if (status.state === 'syncing') return 'Syncing…';
  const waiting =
    waitingCount.value > 0
      ? `${changesText(waitingCount.value)} to upload`
      : '';
  const withWaiting = (state: string) =>
    waiting ? `${state} · ${waiting}` : state;
  if (needsSignIn.value) return withWaiting('Signed out');
  if (status.state === 'offline') return withWaiting('Offline');
  if (status.state === 'update-required') return withWaiting('Update needed');
  if (status.state === 'error') return withWaiting('Sync failed');
  if (waiting) return waiting;
  return syncTime.value ? `Synced ${syncTime.value}` : 'Not synced yet';
});
const syncDetail = computed(() => {
  const status = syncStatus.value;
  const last = status.lastSyncedAt
    ? `Last synced ${new Date(status.lastSyncedAt).toLocaleString()}.`
    : 'Not synced yet.';
  const waiting =
    waitingCount.value > 0
      ? `${changesText(waitingCount.value)} saved on this laptop, uploaded once it can reach the server.`
      : null;
  return [status.message, waiting, last].filter(Boolean).join(' ');
});
// What the pill's tooltip says: the whole story, then what a click does.
const syncHint = computed(() => {
  if (needsSignIn.value)
    return `${syncDetail.value} Click to sign in and sync.`;
  if (syncStatus.value.state === 'syncing') return 'Syncing now…';
  return `${syncDetail.value} Click to sync now.`;
});

/**
 * The sync pill, pressed: sign in when signed out, else sync now. Signing in
 * asks nothing about unsaved changes: this view, with whatever is being
 * edited, stays as it is underneath (App.vue) and can then be saved.
 */
function onSyncPill(): void {
  if (needsSignIn.value) emit('signIn');
  else if (syncStatus.value.state !== 'syncing') void syncNow();
}

// How the top bar's status light reads: working, fine, or needs a look.
const syncTone = computed(() => {
  const status = syncStatus.value;
  if (status.state === 'syncing') return 'busy';
  if (status.state === 'idle' && !status.message && status.lastSyncedAt) {
    return 'ok';
  }
  if (status.state === 'idle' && !status.message) return 'idle';
  return 'attention';
});
const problemLabel = computed(() => {
  const count = syncStatus.value.problemCount;
  return `${changesText(count)} ${count === 1 ? 'needs' : 'need'} your choice`;
});

async function refreshLibrary(): Promise<void> {
  const listed = await window.pakita.library.listSongs(search.value, false);
  hasMoreSongs.value = listed.length > LIBRARY_LIST_LIMIT;
  songs.value = listed.slice(0, LIBRARY_LIST_LIMIT);
}

/** A song chosen in the library: the editor, once left, closes for it. */
function showSong(songId: string): void {
  editing.value = null;
  void selectSong(songId);
}

/** The operator chose a song: the grid shows it. */
async function selectSong(songId: string): Promise<void> {
  errorMessage.value = null;
  focus.value = 'song';
  await loadSong(songId);
}

// Reads the song into `selectedSong`, keeping the operator's arrangement
// across edits (ids change; names don't). A read overtaken by another
// choice is dropped.
let songRead = 0;
/** The song being read, which is not `selectedSong` yet. */
let songBeingRead: string | null = null;
async function loadSong(songId: string): Promise<void> {
  const read = ++songRead;
  songBeingRead = songId;
  const previous = selectedSong.value;
  const previousName =
    previous?.id === songId
      ? previous.arrangements.find(
          (arrangement) => arrangement.id === arrangementId.value,
        )?.name
      : undefined;
  const song = await window.pakita.library.getSong(songId);
  if (read !== songRead) return;
  songBeingRead = null;
  selectedSong.value = song;
  const arrangements = song?.arrangements ?? [];
  arrangementId.value =
    arrangements.find((arrangement) => arrangement.name === previousName)?.id ??
    arrangements.find((arrangement) => arrangement.isDefault)?.id ??
    null;
}

// After a synchronisation or a save, the selected song as it now is, wherever the
// grid is: a refresh never moves the operator off what they are showing, nor
// off the song they just chose.
async function refreshSelectedSong(): Promise<void> {
  const songId = songBeingRead ?? selectedSong.value?.id;
  if (songId && editing.value === null) {
    await loadSong(songId);
  }
}

/**
 * Opens a song in the editor at one of its slides, from wherever it is shown
 * (the grid, or the live column in any mode). What the grid shows stays the
 * operator's choice, to come back to.
 */
function editSong(at: SlideSong): void {
  leave(() => void openEditor(at));
}
async function openEditor(at: SlideSong): Promise<void> {
  errorMessage.value = null;
  editing.value = null;
  tab.value = 'show';
  // Again when a refresh of the same song overtook the read.
  do await loadSong(at.id);
  while (songBeingRead === at.id);
  // Another song was chosen meanwhile.
  if (songBeingRead !== null) return;
  if (selectedSong.value?.id !== at.id) {
    errorMessage.value = 'That song is no longer on this laptop.';
    return;
  }
  editingAt.value = at;
  editing.value = 'existing';
}
defineExpose({ editSong });

// What the grid shows: the operator's choice (a song from the library, or
// an entry of the playlist beside it) or, until they choose, whatever is
// live — its entry of that playlist, else the live deck itself.
type Focus = 'song' | { readonly entryIndex: number } | 'live' | null;
/** The operator's choice; never 'live'. */
const focus = ref<Focus>(null);
const shown = computed<Focus>(() => {
  if (focus.value !== null) return focus.value;
  if (!props.live.isLive) return null;
  return liveEntryIndex.value === null
    ? 'live'
    : { entryIndex: liveEntryIndex.value };
});
const service = shallowRef<PlaylistView | null>(null);
const showPlaylist = ref<InstanceType<typeof ShowPlaylist> | null>(null);

const focusedEntryIndex = computed(() =>
  typeof shown.value === 'object' && shown.value !== null
    ? shown.value.entryIndex
    : null,
);
const focusedEntry = computed(() =>
  focusedEntryIndex.value === null
    ? null
    : (service.value?.entries[focusedEntryIndex.value] ?? null),
);

// The stage shows what is in focus, with its slides.
const isStageShown = computed(
  () =>
    (shown.value === 'song' && selectedSong.value !== null) ||
    shown.value === 'live' ||
    focusedEntry.value !== null,
);
const stageTitle = computed(() => {
  if (shown.value === 'song') return selectedSong.value?.title ?? '';
  if (shown.value === 'live') return props.live.title ?? '';
  return focusedEntry.value?.title ?? '';
});
const stageSubtitle = computed(() => {
  if (shown.value === 'song') return selectedSong.value?.artist ?? null;
  if (shown.value === 'live') return null;
  return focusedEntry.value?.detail ?? null;
});

function focusEntry(entryIndex: number): void {
  editing.value = null;
  errorMessage.value = null;
  focus.value = { entryIndex };
}

function onService(view: PlaylistView | null): void {
  const before = service.value;
  const chosen = focus.value;
  service.value = view;
  if (typeof chosen !== 'object' || chosen === null) return;
  // The chosen entry is followed by what it is, not where it sat: it moves
  // when entries before it are added or removed, and focus clears when it
  // is gone or another playlist is chosen.
  const was = before?.entries[chosen.entryIndex];
  if (!view || !was || before?.id !== view.id) {
    focus.value = null;
    return;
  }
  const key = JSON.stringify(was.input);
  let nearest = -1;
  view.entries.forEach((entry, index) => {
    if (JSON.stringify(entry.input) !== key) return;
    const distance = Math.abs(index - chosen.entryIndex);
    if (nearest < 0 || distance < Math.abs(nearest - chosen.entryIndex)) {
      nearest = index;
    }
  });
  focus.value = nearest < 0 ? null : { entryIndex: nearest };
}

// A playlist's song slides are labelled with the song for the live deck;
// in the grid, which shows one entry, the section is enough.
const shownSlides = computed<readonly Slide[]>(() => {
  if (shown.value === 'song') return previewSlides.value;
  if (shown.value === 'live') return props.live.slides;
  const entry = focusedEntry.value;
  if (!entry) return [];
  const prefix = `${entry.title} · `;
  return entry.kind === 'song'
    ? entry.slides.map((slide) =>
        slide.sectionLabel.startsWith(prefix)
          ? { ...slide, sectionLabel: slide.sectionLabel.slice(prefix.length) }
          : slide,
      )
    : entry.slides;
});

// Where what the grid shows sits in the live deck, when it is what is live:
// the live deck itself, the same song in the same version, or this entry of
// the live playlist, with the very slides on screen (content another
// laptop changed since it started is not the same item until it is started
// again). Null
// otherwise.
const liveOffset = computed<number | null>(() => {
  const { live } = props;
  const source = live.source;
  if (!live.isLive || !source) return null;
  if (shown.value === 'live') return 0;
  let offset: number | null = null;
  if (
    shown.value === 'song' &&
    source.kind === 'song' &&
    selectedSong.value?.id === source.songId &&
    selectedSong.value.arrangements.find(
      (arrangement) => arrangement.id === arrangementId.value,
    )?.name === source.arrangementName
  ) {
    offset = 0;
  } else if (
    focusedEntryIndex.value !== null &&
    source.kind === 'playlist' &&
    service.value?.id === source.playlistId
  ) {
    offset = source.entryStarts[focusedEntryIndex.value] ?? null;
  }
  if (offset === null) return null;
  const start = offset;
  const slides = shownSlides.value;
  const isSame =
    slides.length > 0 &&
    slides.every(
      (slide, index) => live.slides[start + index]?.text === slide.text,
    );
  return isSame ? start : null;
});

// The entry of the playlist beside the library that is on screen, when
// that playlist is live.
const liveEntryIndex = computed<number | null>(() => {
  const { live } = props;
  const source = live.source;
  const view = service.value;
  if (!live.isLive || source?.kind !== 'playlist') return null;
  if (!view || view.id !== source.playlistId) return null;
  const index = source.entryStarts.findIndex(
    (start, entryIndex) =>
      start !== null &&
      live.index >= start &&
      live.index < start + (view.entries[entryIndex]?.slideCount ?? 0),
  );
  return index < 0 ? null : index;
});

// Moving past the end of an entry moves the grid on with it when the
// operator chose the entry that was live (not when they are looking ahead).
// Unchosen, the grid follows what is live by itself (`shown`).
watch(liveEntryIndex, (now, before) => {
  const chosen = focus.value;
  if (
    now !== null &&
    typeof chosen === 'object' &&
    chosen?.entryIndex === before
  ) {
    focus.value = { entryIndex: now };
  }
});

// The live number keys, shown on the grid's slides while they are live.
const sectionKeys = computed(
  () => shortcutKeysAround(props.live.slides, props.live.index).bySlide,
);

/** The song shown, at the slide on screen when it is live; else its first. */
const editable = computed<SlideSong | null>(() => {
  const at =
    liveOffset.value === null ? 0 : props.live.index - liveOffset.value;
  return (shownSlides.value[at] ?? shownSlides.value[0])?.song ?? null;
});

/** Presents what the grid shows, from `slideIndex`. */
async function goLive(slideIndex = 0): Promise<void> {
  errorMessage.value = null;
  try {
    if (shown.value === 'song' && selectedSong.value) {
      await window.pakita.live.start(
        selectedSong.value.id,
        arrangementId.value,
        slideIndex,
      );
    } else if (focusedEntryIndex.value !== null && service.value) {
      await window.pakita.live.startPlaylist(
        service.value.id,
        focusedEntryIndex.value,
        slideIndex,
      );
    }
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}

/** A slide of what is live, clicked: on screen at once. */
async function fire(index: number): Promise<void> {
  if (liveOffset.value === null) return;
  errorMessage.value = null;
  try {
    await window.pakita.live.goTo(liveOffset.value + index);
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}

async function presentEntry(entryIndex: number): Promise<void> {
  focusEntry(entryIndex);
  await goLive(0);
}

// The grid's card size: the operator's choice, kept on this laptop when
// storage allows.
const CARD_WIDTH_KEY = 'pakita.show.card-width';
function initialCardWidth(): number {
  try {
    const stored = Number(localStorage.getItem(CARD_WIDTH_KEY));
    return stored >= 8 && stored <= 20 ? stored : 12;
  } catch {
    return 12;
  }
}
const cardWidth = ref(initialCardWidth());
watch(cardWidth, (width) => {
  try {
    localStorage.setItem(CARD_WIDTH_KEY, String(width));
  } catch {
    // Not kept: the default size next time.
  }
});

async function syncNow(): Promise<void> {
  syncStatus.value = await window.pakita.sync.now();
}

// For a laptop whose copy seems wrong: everything is downloaded again, and
// the current copy stays presentable until the new one is complete.
async function rebuild(): Promise<void> {
  errorMessage.value = null;
  try {
    syncStatus.value = await window.pakita.sync.rebuild();
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}

/** Back to the song as it is now: it may have been uploaded meanwhile. */
function cancelEditing(): void {
  editing.value = null;
  void refreshSelectedSong();
}

async function onSaved(song: Song): Promise<void> {
  const isNew = editing.value === 'new';
  editing.value = null;
  await refreshLibrary();
  // An edited song leaves the grid on what it showed: it may have been
  // opened from the playlist, or from the live column.
  if (isNew) await selectSong(song.id);
  else await loadSong(song.id);
  // Its slides may have changed in the playlist beside it too.
  await showPlaylist.value?.reload();
}

// Shown over every tab, unlike `errorMessage`, which belongs to Show: the
// account menu is reachable from all of them.
const signOutError = ref<string | null>(null);
const signOut = useSignOut(signOutError, () => emit('signedOut'));
watch([tab, () => props.live.isLive], () => (signOutError.value = null));

watch(search, () => void refreshLibrary());
watch(
  () => (tab.value === 'show' && editing.value ? 'editor' : tab.value),
  (mode) => emit('mode', mode),
  { immediate: true },
);
// Inviting is granted per church: ask again when another church opens, and
// leave a tab this church does not offer.
watch(
  () => props.workspaceId,
  async () => {
    await loadCapabilities();
    if (!TABS.value.some((item) => item.id === tab.value)) tab.value = 'show';
  },
);

// Offline, the church's name and what the person may do are unknown: ask
// again once the server answers, or once the session is restored.
let isAnswerOwed = false;
function askServer(): void {
  isAnswerOwed = false;
  void loadOtherWorkspaces();
  void loadCapabilities();
}
watch(
  () => props.account.isSignedIn,
  (isSignedIn) => {
    if (isSignedIn) askServer();
  },
);

const unsubscribes: Array<() => void> = [];
onMounted(async () => {
  unsubscribes.push(
    window.pakita.sync.onStatus((status) => {
      syncStatus.value = status;
      if (status.state === 'offline') isAnswerOwed = true;
      // A synchronisation succeeded: the session is live again.
      if (status.state === 'idle' && status.lastSyncedAt) {
        if (isAnswerOwed) askServer();
        if (!props.account.isSignedIn) emit('stateChanged');
      }
    }),
    window.pakita.sync.onContentChanged(() => {
      void refreshLibrary();
      void refreshSelectedSong();
    }),
  );
  syncStatus.value = await window.pakita.sync.getStatus();
  await refreshLibrary();
  askServer();
});
onUnmounted(() => unsubscribes.forEach((unsubscribe) => unsubscribe()));
</script>

<template>
  <AppShell
    :subtitle="churchName"
    :tabs="TABS"
    :active-tab="tab"
    :display-name="props.account.displayName"
    :error="signOutError"
    @select="chooseTab($event)"
  >
    <template #status>
      <button
        v-if="syncStatus.problemCount > 0"
        v-tooltip="`Changes made here that could not be uploaded as they are`"
        class="sync-pill needs-choice size-sm"
        data-testid="unsent-problems"
        @click="isUnsentOpen = true"
      >
        <AppIcon name="alert" />
        <span class="label">{{ problemLabel }}</span>
      </button>
      <UnsentDialog v-if="isUnsentOpen" @close="isUnsentOpen = false" />
      <button
        v-tooltip="syncHint"
        class="sync-pill size-sm"
        :class="{ 'needs-sign-in': needsSignIn }"
        :data-testid="needsSignIn ? 'sign-in-again' : 'sync-now'"
        @click="onSyncPill"
      >
        <span class="light" :class="syncTone" aria-hidden="true"></span>
        <span class="label" data-testid="sync-status">{{ syncLabel }}</span>
        <span v-if="needsSignIn" class="pill-action">Sign in</span>
        <span class="visually-hidden"> — {{ syncHint }}</span>
      </button>
    </template>
    <template #account-menu>
      <button
        v-if="props.account.isSignedIn"
        role="menuitem"
        class="menu-item"
        @click="leave(() => emit('changeWorkspace'))"
      >
        <AppIcon name="church" />
        Change church
      </button>
      <button
        v-if="props.account.isSignedIn"
        role="menuitem"
        class="menu-item"
        data-testid="sync-rebuild"
        :disabled="syncStatus.state === 'syncing'"
        @click="rebuild"
      >
        <AppIcon name="download" />
        Re-download all
      </button>
      <hr v-if="props.account.isSignedIn" class="menu-rule" />
      <button
        role="menuitem"
        class="menu-item"
        data-testid="sign-out"
        @click="leave(() => void signOut())"
      >
        <AppIcon name="log-out" />
        Sign out
      </button>
    </template>

    <div class="workspace">
      <LeavePrompt />
      <BiblePanel v-if="tab === 'bible'" />
      <PlaylistsPanel v-else-if="tab === 'playlists'" />
      <StylesPanel v-else-if="tab === 'styles'" />
      <BackgroundsPanel v-else-if="tab === 'backgrounds'" />
      <InvitationsPanel v-else-if="tab === 'members'" />
      <div v-else class="show">
        <aside class="sources">
          <section class="library panel-list" aria-label="Library">
            <div class="panel-head">
              <h1>Library</h1>
              <span class="count"
                >{{ songs.length.toLocaleString('en')
                }}{{ hasMoreSongs ? '+' : '' }}</span
              >
              <button
                v-tooltip="
                  `Paste song: make a song from the lyrics on the clipboard`
                "
                class="ghost icon-only"
                data-testid="paste-song"
                aria-label="Paste song"
                @click="leave(() => void pasteSong())"
              >
                <AppIcon name="copy" />
              </button>
              <button
                v-tooltip="`New song`"
                class="ghost icon-only"
                data-testid="new-song"
                aria-label="New song"
                @click="leave(() => startNewSong(null))"
              >
                <AppIcon name="plus" />
              </button>
            </div>
            <div class="search-field">
              <AppIcon name="search" />
              <input
                v-model="search"
                type="search"
                placeholder="Search songs"
                aria-label="Search songs"
                data-testid="library-search"
              />
            </div>
            <ul class="list">
              <li v-for="song in songs" :key="song.id">
                <button
                  v-tooltip.truncated="song.title"
                  class="list-item"
                  :aria-current="
                    focus === 'song' && selectedSong?.id === song.id
                      ? 'true'
                      : undefined
                  "
                  :data-testid="`library-song-${song.title}`"
                  @click="leave(() => void showSong(song.id))"
                >
                  <span class="item-title">{{ song.title }}</span>
                  <UnsentMark :state="song.unsent" />
                </button>
              </li>
              <li v-if="songs.length === 0" class="list-empty">
                {{
                  search.trim()
                    ? `No song matches “${search.trim()}”.`
                    : 'No songs yet.'
                }}
              </li>
              <li
                v-if="hasMoreSongs"
                class="list-empty"
                data-testid="library-more"
              >
                Showing the first {{ songs.length.toLocaleString('en') }} songs.
                Search to find the others.
              </li>
            </ul>
          </section>

          <ShowPlaylist
            ref="showPlaylist"
            class="playlist panel-list"
            :focused-index="focusedEntryIndex"
            :live-index="liveEntryIndex"
            @service="onService"
            @focus="(index: number) => leave(() => focusEntry(index))"
            @present="(index: number) => leave(() => void presentEntry(index))"
          />
        </aside>

        <main class="stage">
          <div v-if="editing" class="editor">
            <p v-if="errorMessage" class="error" role="alert">
              <AppIcon name="alert" />
              <span>{{ errorMessage }}</span>
            </p>
            <LyricsPaste
              v-if="editing === 'paste'"
              :initial-text="pastedText"
              @continue="startNewSong"
              @blank="startNewSong(null)"
              @cancel="editing = null"
            />
            <SongEditor
              v-else
              :key="
                editing === 'new' ? `new-${newSongCount}` : selectedSong?.id
              "
              :song="editing === 'existing' ? selectedSong : null"
              :draft="editing === 'new' ? draft : null"
              :open-at="editing === 'existing' ? editingAt : null"
              @saved="onSaved"
              @replaced="onSaved"
              @cancel="cancelEditing"
              @review="editing = 'paste'"
            />
          </div>
          <template v-else-if="isStageShown">
            <div class="stage-head">
              <div class="titles">
                <h2>{{ stageTitle }}</h2>
                <p v-if="stageSubtitle">{{ stageSubtitle }}</p>
              </div>
              <div class="actions">
                <template v-if="shown === 'song' && selectedSong">
                  <label class="inline">
                    <span class="muted">Version</span>
                    <select
                      v-model="arrangementId"
                      aria-label="Arrangement"
                      data-testid="arrangement-select"
                      @change="($event.target as HTMLSelectElement).blur()"
                    >
                      <option
                        v-for="arrangement in selectedSong.arrangements"
                        :key="arrangement.id"
                        :value="arrangement.id"
                      >
                        {{ arrangement.name }}
                      </option>
                    </select>
                  </label>
                  <AddToPlaylist
                    :entry="songEntry"
                    @added="showPlaylist?.reload()"
                  />
                  <CopyToWorkspace
                    :key="selectedSong.id"
                    :song-id="selectedSong.id"
                    :workspaces="otherWorkspaces"
                  />
                </template>
                <button
                  v-if="editable"
                  data-testid="song-edit"
                  @click="editSong(editable)"
                >
                  <AppIcon name="pencil" />
                  Edit
                </button>
                <span v-if="liveOffset !== null" class="on-screen">
                  On screen
                </span>
                <button
                  v-else
                  class="go-live"
                  data-testid="go-live"
                  :disabled="focusedEntry !== null && !focusedEntry.isReady"
                  @click="goLive()"
                >
                  <AppIcon name="play" />
                  {{ focusedEntry ? 'Present from here' : 'Go live' }}
                </button>
              </div>
            </div>
            <p v-if="errorMessage" class="error" role="alert">
              <AppIcon name="alert" />
              <span>{{ errorMessage }}</span>
            </p>
            <p v-if="focusedEntry?.note" class="entry-note">
              <AppIcon name="info" />
              <span>{{ focusedEntry.note }}</span>
            </p>
            <div class="stage-scroll">
              <SlideGrid
                :slides="shownSlides"
                :live-offset="liveOffset"
                :live-index="live.index"
                :card-width="cardWidth"
                :section-keys="sectionKeys"
                @fire="fire"
                @start="goLive"
              />
            </div>
          </template>
          <div v-else class="empty">
            <span class="empty-mark"><AppIcon name="show" /></span>
            <p>Choose a song from the library, or an entry of the playlist.</p>
            <p v-if="errorMessage" class="error" role="alert">
              <AppIcon name="alert" />
              <span>{{ errorMessage }}</span>
            </p>
          </div>
          <div v-if="!editing && shownSlides.length > 0" class="stage-foot">
            <span class="foot-note">
              {{
                liveOffset === null
                  ? 'Double-click a slide to put it live'
                  : 'Click a slide to put it on screen'
              }}
            </span>
            <label class="size">
              <AppIcon name="show" />
              <span class="visually-hidden">Slide size</span>
              <input
                v-model.number="cardWidth"
                type="range"
                min="8"
                max="20"
                step="1"
                data-testid="slide-size"
              />
            </label>
          </div>
        </main>
      </div>
    </div>
  </AppShell>
</template>

<style scoped>
/* ---------- Top bar: the sync pill ---------- */

/* The sync state, which is also the button that syncs (or signs in). */
.sync-pill {
  flex: none;
  gap: 0.45rem;
  border-radius: 999px;
  border-color: var(--border);
  background: transparent;
  color: var(--text-muted);
}

.sync-pill:hover:not(:disabled) {
  background: var(--surface);
  color: var(--text);
}

.sync-pill:active:not(:disabled) {
  transform: none;
}

.needs-choice {
  color: var(--warning);
  border-color: rgb(255 190 92 / 0.35);
}

.pill-action {
  color: var(--accent-hover);
  font-weight: 600;
}

.light {
  flex: none;
  width: 0.5rem;
  height: 0.5rem;
  border-radius: 50%;
  background: var(--text-faint);
}

.light.ok {
  background: var(--success);
  box-shadow: 0 0 0 3px var(--success-soft);
}

.light.busy {
  background: var(--accent);
  animation: pulse 1.2s ease-in-out infinite;
}

.light.attention {
  background: var(--warning);
  box-shadow: 0 0 0 3px var(--warning-soft);
}

/* ---------- Content ---------- */

.workspace {
  /* Fills the shell's content area: the open mode takes whatever height a
     question above it leaves. */
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
}

.workspace > :last-child {
  flex: 1;
  height: auto;
  min-height: 0;
}

.workspace > .confirm {
  margin: 0.6rem 0.75rem;
}

/* The Show workspace: the sources (library over playlist) beside the
   stage (the slides of what is in focus), full height. Its backgrounds sit
   in the live column. */
.show {
  display: grid;
  grid-template-columns: var(--list-width) minmax(0, 1fr);
  grid-template-areas: 'sources stage';
  height: 100%;
  min-height: 0;
}

.sources {
  grid-area: sources;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  /* Half each: the library above, the playlist below. */
  grid-template-rows: repeat(2, minmax(0, 1fr));
  min-width: 0;
  min-height: 0;
  background: var(--canvas);
  border-right: 1px solid var(--border);
}

/* The library and the playlist are list columns (style.css), stacked. */
.sources > .panel-list {
  border-right: none;
}

.playlist {
  border-top: 1px solid var(--border);
}

.stage {
  grid-area: stage;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background:
    radial-gradient(
      ellipse 60% 40% at 100% 0%,
      rgb(77 98 255 / 0.06),
      transparent 70%
    ),
    var(--bg);
}

.editor {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 1.4rem 1.75rem 2rem;
}

.stage-head {
  flex: none;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem 0.6rem;
  padding: 0.9rem 1.25rem;
  border-bottom: 1px solid var(--border);
}

.stage-head .actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-left: auto;
}

.stage-head .titles {
  flex: 1 1 9rem;
  min-width: 0;
  display: grid;
  gap: 0.1rem;
}

.stage-head h2 {
  font-size: 1.15rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.stage-head .titles p {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.on-screen {
  display: inline-flex;
  align-items: center;
  height: var(--control-height);
  padding: 0 0.85rem;
  border-radius: var(--radius);
  font-weight: 600;
  color: var(--live);
  background: var(--live-soft);
}

.stage > .error,
.entry-note {
  margin: 0.75rem 1.25rem 0;
}

.entry-note {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  font-size: 0.8125rem;
  color: var(--warning);
}

.stage-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 1rem 1.25rem 1.25rem;
}

.stage .empty {
  flex: 1;
}

.stage-foot {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.35rem 1.25rem;
  border-top: 1px solid var(--border);
}

.foot-note {
  flex: 1;
  font-size: 0.74rem;
  color: var(--text-faint);
}

.size {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: var(--text-faint);
}

.size .icon {
  width: 0.9rem;
  height: 0.9rem;
}

.size input {
  width: 7rem;
}

@media (max-width: 1180px) {
  .stage-head,
  .stage-scroll,
  .stage-foot {
    padding-inline: 0.9rem;
  }
}

@keyframes pulse {
  50% {
    box-shadow: 0 0 0 5px var(--accent-soft);
  }
}
</style>
