<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from 'vue';

import { songSectionKindValues } from '../../../shared/api/enums';
import type { Song, SongInput, StyleItem } from '../../../shared/ipc-contract';
import type { LyricsImport } from '../../../shared/lyrics-import';
import {
  SHORTCUT_KEY,
  type SlideStyle,
  splitIntoSlides,
  withStyle,
} from '../../../shared/slides';
import {
  BLACK_BACKGROUND,
  lookOf,
  styleOfSong,
  textStyle,
  type ThemeLook,
  type ThemeTextBox,
} from '../../../shared/theme-look';
import {
  kindName,
  nameForKind,
  type SectionKind,
} from '../../../shared/song-sections';
import { focusFirstEnabled, moveItem, useDragReorder } from '../drag-reorder';
import { vFitSlideText } from '../fit-slide-text';
import { messageOf } from '../errors';
import { bandClass } from '../section-colours';
import {
  blankSlide,
  type EditorSlide,
  type EditorVersion,
  isCopyOf,
  lyricsTextOf,
  nextSlideUid,
  plainStyle,
  slidesFromLyricsText,
  slidesInOrder,
  songContentOf,
  wordsOf,
} from '../song-slides';
import AppIcon from './AppIcon.vue';
import TextBoxEditor from './TextBoxEditor.vue';
import StyleBar from './StyleBar.vue';
import ThemePreview from './ThemePreview.vue';
import { vTooltip } from '../tooltip';
import { leave, useUnsavedChanges } from '../unsaved-changes';

// The song editor works as a presentation editor does: the song is its
// slides, in the order they are sung, each standing on its own. Click one to
// open it large and edit it — its words on the slide itself, its box, its
// look (font, size, colour, alignment, background), its shortcut key. Drag slides to reorder them. Each
// slide names the part of the song it is in (Verse 1, Chorus…), which colours
// it; on save, neighbouring slides of a part are stored together, and a part
// sung twice is stored once (song-slides.ts).

const props = defineProps<{
  song: Song | null;
  /** A new song read from pasted lyrics: sections, order, title, notices. */
  draft?: LyricsImport | null;
}>();
const emit = defineEmits<{
  saved: [song: Song];
  /** The operator chose the copy saved elsewhere over their own changes. */
  replaced: [song: Song];
  cancel: [];
  review: [];
}>();

// The version the edit is made from: a newer copy of the song arriving while
// it is edited must not pass for the one the operator started with.
const openedSyncVersion = props.song?.syncVersion;

const title = ref(props.song?.title ?? props.draft?.title ?? '');
const artist = ref(props.song?.artist ?? '');
/** The style the song names; null: the church's song default. */
const styleId = ref(props.song?.styleId ?? null);

const parts = props.song
  ? props.song.sections.map((section) => ({ ...section, key: section.id }))
  : (props.draft?.sections ?? []);
const versions = reactive<EditorVersion[]>(
  props.song?.arrangements.map((arrangement) => ({
    name: arrangement.name,
    slides: slidesInOrder(parts, arrangement.sectionIds),
  })) ?? [
    {
      name: 'Default',
      slides: props.draft
        ? slidesInOrder(parts, props.draft.sequence)
        : [blankSlide(kindName('verse'), 'verse')],
    },
  ],
);
const defaultIndex = ref(
  Math.max(
    0,
    props.song?.arrangements.findIndex(
      (arrangement) => arrangement.isDefault,
    ) ?? 0,
  ),
);
const activeIndex = ref(defaultIndex.value);
const active = computed(() => versions[activeIndex.value]!);

// A pasted song's lines not read as lyrics (credits, a licence line), listed
// until it is saved; Review goes back to the paste preview, asking first when
// the song has been changed since.
const setAside = props.draft?.notices.map((notice) => notice.text) ?? [];
// The song as typed, leaving out what only the editor uses (slide ids).
const snapshot = () =>
  JSON.stringify([
    title.value,
    artist.value,
    styleId.value,
    songContentOf(versions, defaultIndex.value),
  ]);
const asOpened = snapshot();
function review(): void {
  leave(
    () => emit('review'),
    'Going back to the preview loses your changes to this song.',
  );
}
const errorMessage = ref<string | null>(null);
/**
 * The song was saved elsewhere since it was opened here: the operator keeps
 * their changes on screen and chooses whose to keep.
 */
const isChangedElsewhere = ref(false);

// ---------- Editing all the lyrics as text ----------

/**
 * The open version's lyrics as text while they are edited at once, as a
 * text editor shows a song (a blank line starts a slide); null otherwise.
 */
const lyricsDraft = ref<string | null>(null);
let lyricsAsOpened = '';
const hasUnappliedLyrics = () =>
  lyricsDraft.value !== null && lyricsDraft.value !== lyricsAsOpened;
/** Closes the text, asking first when it holds changes not applied yet. */
function closeLyrics(then: () => void = () => undefined): void {
  const close = (): void => {
    lyricsDraft.value = null;
    then();
  };
  if (hasUnappliedLyrics()) {
    leave(close, 'This loses the lyrics you are editing.');
  } else {
    close();
  }
}
/** The slides the text would make, for its count and for Apply. */
const lyricsSlides = computed(() =>
  lyricsDraft.value === null
    ? []
    : slidesFromLyricsText(lyricsDraft.value, active.value.slides),
);
const lyricsSummary = computed(() => {
  const slides = lyricsSlides.value.length;
  const parts = new Set(lyricsSlides.value.map((slide) => slide.label)).size;
  return `${parts} ${parts === 1 ? 'part' : 'parts'} · ${slides} ${slides === 1 ? 'slide' : 'slides'}`;
});

function editAllLyrics(): void {
  stopTextEdit();
  copyOffer.value = null;
  lyricsAsOpened = lyricsTextOf(active.value.slides);
  lyricsDraft.value = lyricsAsOpened;
}

/** The text's slides replace the open version's. */
function applyLyrics(): void {
  if (lyricsSlides.value.length === 0) return;
  active.value.slides.splice(
    0,
    active.value.slides.length,
    ...lyricsSlides.value,
  );
  lyricsDraft.value = null;
  keyProblem.value = null;
  keyNote.value = null;
  openAt.value = 0;
}
const isSaving = ref(false);

// The church's styles, to choose the song's from and to draw each slide's
// words as they will look: the song's style, with the slide's own over it.
// Slides are drawn on black, as every presentation starts: the background is
// chosen live.
const styles = ref<StyleItem[] | null>(null);
void (async () => {
  styles.value = await window.pakita.styles.list();
})();
/** The style shown as chosen: null for the default, also once it is deleted. */
const chosenStyleId = computed(() =>
  styles.value?.every((style) => style.id !== styleId.value)
    ? null
    : styleId.value,
);
const songStyle = computed(() =>
  styleOfSong(styles.value ?? [], styleId.value),
);
const defaultStyleName = computed(
  () => styles.value?.find((style) => style.isSongDefault)?.name,
);
function chooseStyle(event: Event): void {
  styleId.value = (event.target as HTMLSelectElement).value || null;
}

// ---------- The slides down the side; the open one beside them ----------

/** The open slide's place in the version shown: the first to begin with. */
const openAt = ref(0);
const current = computed(() => active.value.slides[openAt.value] ?? null);
const showsVersions = ref(false);

/** Opens a slide beside the list, ready to edit. */
function openSlide(at: number): void {
  if (!active.value.slides[at]) return;
  stopTextEdit();
  copyOffer.value = null;
  keyProblem.value = null;
  keyNote.value = null;
  openAt.value = at;
}

/** ↑ and ↓ in the list open the slide above or below, as a slide editor does. */
async function stepFrom(
  at: number,
  offset: -1 | 1,
  event: Event,
): Promise<void> {
  event.preventDefault();
  const next = at + offset;
  if (!active.value.slides[next]) return;
  openSlide(next);
  await nextTick();
  const thumb = document.querySelector<HTMLElement>(`[data-thumb="${next}"]`);
  thumb?.focus();
  thumb?.scrollIntoView({ block: 'nearest' });
}

// A slide removed or moved: the open one stays in range.
watch(
  () => active.value.slides.length,
  (count) => {
    if (openAt.value >= count) openAt.value = Math.max(0, count - 1);
  },
);

// ---------- Slides: add, duplicate, delete, move ----------

/** A new slide straight after slide `at` (the open one), in its part. */
async function addSlideAfter(at = openAt.value): Promise<void> {
  const slides = active.value.slides;
  const beside = slides[at];
  if (!beside) return;
  slides.splice(at + 1, 0, blankSlide(beside.label, beside.kind));
  openSlide(at + 1);
  await startTextEdit();
}

/** A new part at the end of the song: its first slide, to type. */
async function addPart(): Promise<void> {
  const slides = active.value.slides;
  slides.push(blankSlide(kindName('verse'), 'verse'));
  openSlide(slides.length - 1);
  await startTextEdit();
}

/** A copy of the open slide straight after it, without its shortcut key. */
function duplicateSlide(): void {
  const slide = current.value;
  if (!slide) return;
  active.value.slides.splice(openAt.value + 1, 0, {
    ...slide,
    uid: nextSlideUid(),
    style: plainStyle(slide.style),
    shortcutKey: null,
  });
  openSlide(openAt.value + 1);
}

function deleteSlide(): void {
  const slides = active.value.slides;
  if (slides.length <= 1) return;
  slides.splice(openAt.value, 1);
  openAt.value = Math.max(0, openAt.value - 1);
}

/** Read out after every move, by drag or by button. */
const moveAnnouncement = ref('');

function moveSlide(from: number, to: number): void {
  const slides = active.value.slides;
  if (from === to || to < 0 || to >= slides.length) return;
  const open = slides[openAt.value];
  active.value.slides = moveItem(slides, from, to);
  // The open slide stays open wherever it now sits.
  openAt.value = Math.max(0, active.value.slides.indexOf(open!));
  moveAnnouncement.value = `Moved slide ${from + 1} to place ${to + 1} of ${slides.length}.`;
}

const reorder = useDragReorder<EditorSlide[]>({
  axis: 'vertical',
  onMove: (_list, from, to) => moveSlide(from, to),
});

/** The step buttons, for the keyboard and for anyone who cannot drag. */
async function stepMove(at: number, offset: -1 | 1): Promise<void> {
  moveSlide(at, at + offset);
  const moved = at + offset;
  const direction = offset < 0 ? 'earlier' : 'later';
  const opposite = offset < 0 ? 'later' : 'earlier';
  await focusFirstEnabled(
    `[data-slide-move="${moved}-${direction}"]`,
    `[data-slide-move="${moved}-${opposite}"]`,
  );
}

// ---------- The open slide's part, style and shortcut key ----------

/**
 * The open slide's part: it and its neighbours of the same name and kind.
 * Naming the part, or changing its kind, changes all of them.
 */
const partOfOpen = computed(() => {
  const slides = active.value.slides;
  const slide = slides[openAt.value];
  if (!slide) return [];
  const same = (other: EditorSlide | undefined) =>
    other !== undefined &&
    other.kind === slide.kind &&
    other.label.trim() === slide.label.trim();
  let first = openAt.value;
  while (same(slides[first - 1])) first -= 1;
  let last = openAt.value;
  while (same(slides[last + 1])) last += 1;
  return slides.slice(first, last + 1);
});

function renamePart(event: Event): void {
  const label = (event.target as HTMLInputElement).value;
  for (const slide of partOfOpen.value) slide.label = label;
}

function changeKind(event: Event): void {
  const kind = (event.target as HTMLSelectElement).value as SectionKind;
  for (const slide of partOfOpen.value) {
    slide.label = nameForKind(slide.label, slide.kind, kind);
    slide.kind = kind;
  }
}

/** The song's style: what a slide sets nothing of looks like. */
const songLook = computed(() => lookOf(songStyle.value));
/** How a slide is drawn: the song's style, with its own style over it. */
function lookOfEditorSlide(slide: EditorSlide | null): ThemeLook {
  return withStyle(songLook.value, slide?.style);
}
/** A thumbnail drawn as its slide's words are. */
function thumbStyle(slide: EditorSlide): Record<string, string> {
  const text = textStyle(lookOfEditorSlide(slide));
  return {
    color: text.color,
    fontFamily: text.fontFamily,
    textAlign: text.textAlign,
  };
}
const previewLook = computed(() => lookOfEditorSlide(current.value));
/** What the open slide's unset settings follow, for the format bar. */
const styleBase = computed(() => ({ look: songLook.value }));

/**
 * Sets (or, with undefined, clears) some of the open slide's own style; what
 * it leaves unset follows the song's style. A slide with repeats is offered
 * the change for them too.
 */
function setStyle(change: Partial<Record<keyof SlideStyle, unknown>>): void {
  const slide = current.value;
  if (!slide) return;
  const style: Record<string, unknown> = { ...slide.style };
  for (const [field, value] of Object.entries(change)) {
    if (value === undefined) delete style[field];
    else style[field] = value;
  }
  slide.style = plainStyle(style as SlideStyle);
  offerStyleToCopies(slide);
}
function resetStyle(): void {
  const slide = current.value;
  if (!slide?.style) return;
  slide.style = null;
  offerStyleToCopies(slide);
}
/** The text box being dragged: the slide's own, else the song's style's. */
const slideTextBox = computed<ThemeTextBox>({
  get: () => previewLook.value.textBox,
  set: (textBox) => setStyle({ textBox }),
});
/** Why the key typed cannot be used; null when it can (or is empty). */
const keyProblem = ref<string | null>(null);
/** Where the key typed was taken from; null when it was on no other slide. */
const keyNote = ref<string | null>(null);
/**
 * Gives the open slide a shortcut key: 1–9, 0 or a letter (not B or T, the
 * live controls'). A key shows one slide, so it leaves any other slide that
 * had it, even one with the same words, and says which one.
 */
function setShortcutKey(event: Event): void {
  const slide = current.value;
  const field = event.target as HTMLInputElement;
  const key = field.value.trim().toUpperCase();
  if (!slide) return;
  keyNote.value = null;
  if (key === '') {
    keyProblem.value = null;
    slide.shortcutKey = null;
    return;
  }
  if (!SHORTCUT_KEY.test(key)) {
    keyProblem.value =
      key === 'B' || key === 'T'
        ? `${key} is ${key === 'B' ? 'Blackout' : 'Hide text'} while live. Choose another key.`
        : 'Use 1–9, 0 or a letter.';
    field.value = slide.shortcutKey ?? '';
    return;
  }
  keyProblem.value = null;
  field.value = key;
  let from: string | null = null;
  versions.forEach((version, index) => {
    version.slides.forEach((other, position) => {
      if (other === slide || other.shortcutKey !== key) return;
      other.shortcutKey = null;
      from ??=
        index === activeIndex.value
          ? `slide ${position + 1}`
          : `slide ${position + 1} of ${version.name.trim() || 'another version'}`;
    });
  });
  if (from) keyNote.value = `${key} moved here from ${from}.`;
  slide.shortcutKey = key;
}

/** The slide's repeats: the same words in the same part, in any version. */
function copiesOf(slide: EditorSlide): EditorSlide[] {
  return versions.flatMap((version) =>
    version.slides.filter((other) => isCopyOf(slide, other)),
  );
}

// ---------- Editing the words on the slide itself ----------

const canvas = ref<HTMLElement | null>(null);
const isEditingText = ref(false);
const textDraft = ref('');
/** The size the slide's words are drawn at, so editing them looks the same. */
const textSize = ref('');

/** Edits the open slide's words where they are drawn. */
async function startTextEdit(): Promise<void> {
  const drawn = canvas.value?.querySelector<HTMLElement>('.preview-text');
  textSize.value = drawn ? getComputedStyle(drawn).fontSize : '';
  textDraft.value = current.value?.text ?? '';
  isEditingText.value = true;
  await nextTick();
  const field =
    canvas.value?.querySelector<HTMLTextAreaElement>('.text-on-slide');
  field?.focus();
  field?.select();
}

/**
 * Offered after a slide's words change while it has repeats: change them
 * too. Each slide stands on its own until the operator says so.
 */
const copyOffer = ref<{
  copies: EditorSlide[];
  /** What changed: the words, or the look. */
  change: 'words' | 'style';
  from: EditorSlide;
} | null>(null);

/** Offers a slide's new look to its repeats, when it has any. */
function offerStyleToCopies(slide: EditorSlide): void {
  const copies = copiesOf(slide);
  copyOffer.value =
    copies.length > 0 ? { copies, change: 'style', from: slide } : null;
}

/**
 * Keeps the words typed. A blank line starts another slide in the same part,
 * as typing a song does; an emptied slide keeps what it had.
 */
function commitTextEdit(): void {
  // Escape ended the edit already; the blur that follows keeps nothing.
  if (!isEditingText.value) return;
  const slide = current.value;
  const texts = splitIntoSlides(textDraft.value);
  stopTextEdit();
  if (
    !slide ||
    texts.length === 0 ||
    wordsOf(slide.text) === texts.join('\n\n')
  ) {
    return;
  }
  const copies = copiesOf(slide);
  slide.text = texts[0]!;
  active.value.slides.splice(
    openAt.value + 1,
    0,
    ...texts.slice(1).map((text) => ({
      ...blankSlide(slide.label, slide.kind),
      text,
    })),
  );
  copyOffer.value =
    copies.length > 0 && texts.length === 1
      ? { copies, change: 'words', from: slide }
      : null;
}

function changeCopiesToo(): void {
  const offer = copyOffer.value;
  if (!offer) return;
  for (const copy of offer.copies) {
    if (offer.change === 'words') copy.text = offer.from.text;
    else copy.style = plainStyle(offer.from.style);
  }
  copyOffer.value = null;
}

useUnsavedChanges(
  () =>
    snapshot() !== asOpened ||
    hasUnappliedLyrics() ||
    (isEditingText.value && textDraft.value !== (current.value?.text ?? '')),
  'Leaving loses your changes to this song.',
);

function stopTextEdit(): void {
  isEditingText.value = false;
}

/** Where the words being typed sit: the slide's text box. */
const editingArea = computed(() => {
  const box = previewLook.value.textBox;
  return {
    left: `${box.left}%`,
    top: `${box.top}%`,
    width: `${box.width}%`,
    height: `${box.height}%`,
  };
});
/** How the words being typed are drawn: as the slide draws them. */
const editingText = computed(() => {
  const text = textStyle(previewLook.value);
  return {
    color: text.color,
    fontFamily: text.fontFamily,
    textAlign: text.textAlign,
    fontSize: textSize.value || undefined,
  };
});

// ---------- Versions ----------

// The lyrics edited as text are one version's: they are closed before
// another version is shown, so they are never applied to the wrong one.
function chooseVersion(index: number): void {
  closeLyrics(() => showVersion(index));
}

function onVersionChosen(event: Event): void {
  const menu = event.target as HTMLSelectElement;
  chooseVersion(Number(menu.value));
  // Names the version shown, which stays while the question is open.
  menu.value = String(activeIndex.value);
}

function showVersion(index: number): void {
  activeIndex.value = index;
  stopTextEdit();
  openAt.value = 0;
}

/** Another version, starting as a copy of the one shown. */
function addVersion(): void {
  closeLyrics(() => {
    versions.push({
      name: `Version ${versions.length + 1}`,
      slides: active.value.slides.map((slide) => ({
        ...slide,
        uid: nextSlideUid(),
      })),
    });
    showVersion(versions.length - 1);
  });
}

function removeVersion(index: number): void {
  if (versions.length === 1) return;
  closeLyrics(() => removeVersionNow(index));
}

function removeVersionNow(index: number): void {
  versions.splice(index, 1);
  if (defaultIndex.value === index) defaultIndex.value = 0;
  else if (defaultIndex.value > index) defaultIndex.value -= 1;
  showVersion(
    activeIndex.value === index
      ? defaultIndex.value
      : activeIndex.value > index
        ? activeIndex.value - 1
        : activeIndex.value,
  );
}

// ---------- Saving ----------

const content = computed(() => songContentOf(versions, defaultIndex.value));
/** What stops a save, said plainly; null when it can be saved. */
const saveProblem = computed(() => {
  if (!title.value.trim()) return 'Give the song a title.';
  if (versions.some((version) => version.slides.length === 0)) {
    return 'Every version needs a slide.';
  }
  if (
    versions.some((version) =>
      version.slides.some((slide) => !wordsOf(slide.text)),
    )
  ) {
    return 'A slide has no words yet: type them, or delete the slide.';
  }
  if (versions.some((version) => !version.name.trim())) {
    return 'Every version needs a name.';
  }
  // A playlist names the version it presents, so names are told apart
  // (as the server compares them: trimmed, ignoring case).
  const names = versions.map((version) => version.name.trim().toLowerCase());
  if (new Set(names).size !== names.length) {
    return 'Two versions have the same name.';
  }
  if (lyricsDraft.value !== null) {
    return 'Apply or cancel the lyrics you are editing first.';
  }
  const [duplicate] = content.value.duplicateKeys;
  if (duplicate) {
    return `Shortcut key ${duplicate} is on two different slides: give one another key.`;
  }
  return null;
});

/**
 * Saves the song. An edit is checked against the version it was opened
 * from, unless the operator chose to keep theirs over a newer one.
 */
async function save(isOverwriting = false): Promise<void> {
  if (saveProblem.value) return;
  isSaving.value = true;
  errorMessage.value = null;
  isChangedElsewhere.value = false;
  const { sections, arrangements } = content.value;
  const input: SongInput = {
    title: title.value.trim(),
    artist: artist.value.trim() || null,
    // Also one this laptop lacks: it may be on its way, and the server knows
    // when it was deleted.
    styleId: styleId.value,
    sections,
    arrangements,
    ...(!isOverwriting && { expectedSyncVersion: openedSyncVersion }),
  };
  try {
    if (!props.song) {
      emit('saved', await window.pakita.songs.create(input));
      return;
    }
    const result = await window.pakita.songs.update(props.song.id, input);
    if ('isChangedElsewhere' in result) isChangedElsewhere.value = true;
    else emit('saved', result.song);
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <!-- Still while it saves: a word typed meanwhile would go with the editor. -->
  <form class="song-editor" :inert="isSaving" @submit.prevent="save()">
    <header class="song-head">
      <div class="song-names">
        <input
          v-model="title"
          class="editable title song-title"
          :placeholder="song ? 'Song title' : 'New song title'"
          :aria-label="song ? 'Title' : 'Title of the new song'"
          data-testid="song-title"
          maxlength="200"
        />
        <div class="song-credits">
          <input
            v-model="artist"
            class="editable subtitle song-artist"
            placeholder="Artist"
            aria-label="Artist"
            data-testid="song-artist"
            maxlength="200"
          />
          <label
            v-tooltip="'How the song looks: a style from the Styles page'"
            class="song-style"
          >
            Style
            <select
              class="size-sm"
              :value="chosenStyleId ?? ''"
              data-testid="song-style"
              @change="chooseStyle"
            >
              <option value="">
                {{
                  defaultStyleName ? `Default · ${defaultStyleName}` : 'Default'
                }}
              </option>
              <option v-for="style in styles" :key="style.id" :value="style.id">
                {{ style.name }}
              </option>
            </select>
          </label>
        </div>
      </div>
      <button
        v-if="draft"
        v-tooltip="
          'Back to the pasted lyrics, to choose how many lines go on each slide'
        "
        type="button"
        class="size-sm"
        data-testid="song-import-review"
        @click="review"
      >
        Review
      </button>
      <button
        v-tooltip="
          'The whole song as text: a blank line starts a slide, a line such as [Chorus] starts a part'
        "
        type="button"
        class="size-sm"
        :aria-pressed="lyricsDraft !== null"
        data-testid="song-edit-all-lyrics"
        @click="lyricsDraft === null ? editAllLyrics() : closeLyrics()"
      >
        <AppIcon name="pencil" />
        Edit all lyrics
      </button>
      <button
        type="button"
        class="size-sm"
        :aria-expanded="showsVersions"
        aria-controls="song-versions"
        data-testid="song-versions-toggle"
        @click="showsVersions = !showsVersions"
      >
        <AppIcon name="playlists" />
        Versions
      </button>
      <button type="button" class="size-sm" @click="emit('cancel')">
        Cancel
      </button>
      <button
        v-tooltip="saveProblem ?? 'Save the song'"
        class="primary size-sm"
        type="submit"
        data-testid="song-save"
        :disabled="saveProblem !== null || isSaving"
      >
        <AppIcon name="check" />
        {{ isSaving ? 'Saving…' : 'Save' }}
      </button>
    </header>
    <div
      v-if="isChangedElsewhere && song"
      class="confirm"
      role="alert"
      data-testid="song-changed-elsewhere"
    >
      <span class="grow">
        This song was changed on another laptop after you opened it.
      </span>
      <button
        type="button"
        class="size-sm danger"
        data-testid="song-show-theirs"
        @click="emit('replaced', song)"
      >
        Discard mine, show theirs
      </button>
      <button
        type="button"
        class="size-sm"
        data-testid="song-save-mine"
        :disabled="saveProblem !== null || isSaving"
        @click="save(true)"
      >
        Save mine anyway
      </button>
    </div>
    <p v-if="errorMessage" class="error" role="alert">
      <AppIcon name="alert" />
      <span>{{ errorMessage }}</span>
    </p>

    <details v-if="setAside.length" class="set-aside">
      <summary data-testid="song-import-set-aside">
        {{ setAside.length }}
        {{ setAside.length === 1 ? 'line' : 'lines' }} not imported as lyrics
      </summary>
      <ul>
        <li v-for="line in setAside" :key="line">{{ line }}</li>
      </ul>
    </details>

    <section
      v-if="showsVersions"
      id="song-versions"
      class="versions-panel sheet"
      aria-label="Versions"
    >
      <div class="group-head">
        <h3>Versions</h3>
        <p class="muted">
          Another order of the song’s slides, such as a short version. Each is
          edited on its own.
        </p>
      </div>
      <div class="versions-body">
        <div
          v-for="(version, index) in versions"
          :key="index"
          class="version-row"
          :class="{ active: index === activeIndex }"
        >
          <input
            v-model="version.name"
            class="grow"
            aria-label="Version name"
            :data-testid="`version-name-${index}`"
            maxlength="60"
          />
          <label class="inline">
            <input v-model="defaultIndex" type="radio" :value="index" />
            Default
          </label>
          <button
            type="button"
            class="size-sm"
            :disabled="index === activeIndex"
            @click="chooseVersion(index)"
          >
            {{ index === activeIndex ? 'Showing' : 'Show' }}
          </button>
          <button
            v-tooltip="`Remove this version`"
            type="button"
            class="ghost danger icon-only size-sm"
            aria-label="Remove version"
            :disabled="versions.length === 1"
            @click="removeVersion(index)"
          >
            <AppIcon name="trash" />
          </button>
        </div>
        <button
          type="button"
          class="add"
          data-testid="version-add"
          @click="addVersion"
        >
          <AppIcon name="plus" />
          Add a version
        </button>
      </div>
    </section>

    <div class="board-bar">
      <label v-if="versions.length > 1" class="with-icon size-sm">
        <AppIcon name="playlists" />
        <span class="visually-hidden">Version</span>
        <select
          :value="activeIndex"
          data-testid="version-select"
          @change="onVersionChosen"
        >
          <option
            v-for="(version, index) in versions"
            :key="index"
            :value="index"
          >
            {{ version.name || 'Unnamed version'
            }}{{ index === defaultIndex ? ' (default)' : '' }}
          </option>
        </select>
      </label>
      <span class="grow"></span>
      <p v-if="saveProblem && title.trim()" class="save-problem">
        <AppIcon name="alert" />
        {{ saveProblem }}
      </p>
    </div>

    <section
      v-if="lyricsDraft !== null"
      class="all-lyrics"
      aria-label="All lyrics"
    >
      <p class="muted all-lyrics-help">
        A blank line starts a new slide. A line in brackets, such as
        <code>[Chorus]</code>, starts a part.<template
          v-if="versions.length > 1"
        >
          This changes the {{ active.name.trim() || 'open' }} version.</template
        >
      </p>
      <textarea
        v-model="lyricsDraft"
        class="all-lyrics-text"
        aria-label="All lyrics"
        spellcheck="false"
        data-testid="song-all-lyrics"
      ></textarea>
      <div class="all-lyrics-bar">
        <span class="muted" data-testid="song-all-lyrics-summary">{{
          lyricsSummary
        }}</span>
        <span class="grow"></span>
        <button type="button" class="size-sm" @click="lyricsDraft = null">
          Cancel
        </button>
        <button
          type="button"
          class="primary size-sm"
          data-testid="song-all-lyrics-apply"
          :disabled="lyricsSlides.length === 0"
          @click="applyLyrics"
        >
          Apply
        </button>
      </div>
    </section>
    <div v-else class="split">
      <!-- The song's slides, in the order they are sung: click one to edit
           it beside the list; drag one to move it. -->
      <ol
        class="rail"
        aria-label="Slides, in the order they are sung"
        @dragleave="reorder.leave"
      >
        <li
          v-for="(slide, at) in active.slides"
          :key="slide.uid"
          class="rail-item"
          :class="{
            dragged: reorder.isDragged(active.slides, at),
            [`drop-${reorder.markerAt(active.slides, at)}`]: reorder.markerAt(
              active.slides,
              at,
            ),
          }"
          draggable="true"
          @dragstart="reorder.start(active.slides, at, $event)"
          @dragend="reorder.end"
          @dragover="reorder.over(active.slides, at, $event)"
          @drop="reorder.drop(active.slides, $event)"
        >
          <span class="thumb-number" aria-hidden="true">{{ at + 1 }}</span>
          <button
            type="button"
            class="thumb"
            :class="[bandClass(slide.kind), { empty: !slide.text.trim() }]"
            :aria-current="at === openAt ? 'true' : undefined"
            :data-thumb="at"
            :data-testid="`editor-slide-${at}`"
            :aria-label="`Slide ${at + 1}: ${slide.label || 'Unnamed'}${slide.text.trim() ? '' : ', no words yet'}`"
            @click="openSlide(at)"
            @keydown.up="stepFrom(at, -1, $event)"
            @keydown.down="stepFrom(at, 1, $event)"
          >
            <span class="thumb-face" :style="thumbStyle(slide)">
              <span v-if="!slide.text.trim()" class="empty-words">
                No words yet
              </span>
              <span v-else v-fit-slide-text class="slide-text">{{
                slide.text
              }}</span>
            </span>
            <span class="thumb-band">
              <span class="thumb-part">{{ slide.label || 'Unnamed' }}</span>
              <span v-if="slide.style" class="thumb-own">Own style</span>
              <span
                v-if="slide.shortcutKey"
                class="tile-key"
                :data-testid="`editor-slide-key-${at}`"
                ><span class="visually-hidden">Shortcut key </span
                >{{ slide.shortcutKey }}</span
              >
            </span>
          </button>
          <span class="slide-moves">
            <button
              v-tooltip="`Move this slide up`"
              type="button"
              class="chip-button"
              :aria-label="`Move slide ${at + 1} earlier`"
              :data-slide-move="`${at}-earlier`"
              :disabled="at === 0"
              @click="stepMove(at, -1)"
            >
              <AppIcon name="arrow-up" />
            </button>
            <button
              v-tooltip="`Move this slide down`"
              type="button"
              class="chip-button"
              :aria-label="`Move slide ${at + 1} later`"
              :data-slide-move="`${at}-later`"
              :disabled="at === active.slides.length - 1"
              @click="stepMove(at, 1)"
            >
              <AppIcon name="arrow-down" />
            </button>
          </span>
          <button
            v-tooltip="`Add a slide after this one`"
            type="button"
            class="insert"
            :aria-label="`Add a slide after slide ${at + 1}`"
            :data-testid="`slide-insert-${at}`"
            @click="addSlideAfter(at)"
          >
            <AppIcon name="plus" />
          </button>
        </li>
        <li class="rail-end">
          <button
            type="button"
            class="add-slide"
            data-testid="slide-add"
            @click="addPart"
          >
            <AppIcon name="plus" />
            Add slide
          </button>
        </li>
        <p class="visually-hidden" aria-live="polite">{{ moveAnnouncement }}</p>
      </ol>

      <!-- The open slide, large and editable, as a slide editor shows it. -->
      <section
        v-if="current"
        class="slide-view"
        :aria-label="`Slide ${openAt + 1} of ${active.slides.length}`"
      >
        <!-- The slide's format: what it does not set follows the song
             style, and each choice can go back to it. -->
        <StyleBar
          :look="previewLook"
          :chosen="current.style ?? {}"
          :base="styleBase"
          test-id="slide"
          @change="setStyle"
        >
          <template #lead>
            <button
              type="button"
              class="size-sm"
              data-testid="slide-edit-text"
              :aria-pressed="isEditingText"
              @mousedown.prevent
              @click="isEditingText ? commitTextEdit() : startTextEdit()"
            >
              <AppIcon name="text" />
              {{ isEditingText ? 'Done' : 'Edit text' }}
            </button>
          </template>
          <template #trail>
            <button
              v-if="current.style"
              type="button"
              class="size-sm ghost"
              data-testid="slide-style-reset"
              @click="resetStyle"
            >
              Reset to default
            </button>
          </template>
        </StyleBar>

        <div
          ref="canvas"
          class="canvas"
          :class="{ 'is-editing-text': isEditingText }"
          @dblclick="!isEditingText && startTextEdit()"
        >
          <ThemePreview
            :look="previewLook"
            :background="BLACK_BACKGROUND"
            :text="isEditingText ? '' : current.text"
          />
          <TextBoxEditor
            v-if="!isEditingText"
            v-model="slideTextBox"
            test-id="slide-text-box"
          />
          <div
            v-else
            class="text-edit-area"
            :class="`place-${previewLook.textBox.verticalAlign}`"
            :style="editingArea"
          >
            <textarea
              v-model="textDraft"
              class="text-on-slide"
              :style="editingText"
              aria-label="Slide words"
              data-testid="slide-text"
              spellcheck="true"
              @keydown.esc.prevent="stopTextEdit"
              @keydown.meta.enter.prevent="commitTextEdit"
              @keydown.ctrl.enter.prevent="commitTextEdit"
              @blur="commitTextEdit"
            ></textarea>
          </div>
        </div>
        <p v-if="copyOffer" class="copy-offer" role="status">
          <AppIcon name="copy" />
          <span class="grow">
            {{ copyOffer.copies.length }}
            {{
              copyOffer.copies.length === 1
                ? 'other slide has'
                : 'other slides have'
            }}
            {{
              copyOffer.change === 'words'
                ? 'the words this slide had.'
                : 'these words, without this look.'
            }}
          </span>
          <button
            type="button"
            class="size-sm"
            data-testid="slide-change-copies"
            @click="changeCopiesToo"
          >
            Change {{ copyOffer.copies.length === 1 ? 'it' : 'them' }} too
          </button>
          <button type="button" class="size-sm ghost" @click="copyOffer = null">
            Leave {{ copyOffer.copies.length === 1 ? 'it' : 'them' }}
          </button>
        </p>
        <p v-else class="field-help canvas-help">
          <template v-if="isEditingText">
            Type the slide’s words; a blank line starts another slide. ⌘ Enter
            or Done keeps them, Escape leaves them as they were.
          </template>
          <template v-else>
            Double-click the words to change them. Drag the box to move it, or
            an edge to resize it.
          </template>
        </p>

        <!-- The slide's part of the song, its shortcut key, and what else
             can be done with it. -->
        <div class="slide-part">
          <span class="dot" :class="bandClass(current.kind)"></span>
          <label class="part-field">
            <span class="faint">Part</span>
            <input
              :value="current.label"
              class="editable label"
              aria-label="Part of the song"
              data-testid="slide-part"
              maxlength="60"
              @input="renamePart"
            />
          </label>
          <select
            :value="current.kind"
            class="section-kind size-xs"
            aria-label="Kind of part"
            data-testid="slide-kind"
            @change="changeKind"
          >
            <option
              v-for="kind in songSectionKindValues"
              :key="kind"
              :value="kind"
            >
              {{ kind }}
            </option>
          </select>
          <label
            v-tooltip="
              'One press of this key, while the song is live, shows this slide'
            "
            class="part-field key-field"
          >
            <span class="faint">Shortcut key</span>
            <input
              :value="current.shortcutKey ?? ''"
              class="key-input size-xs"
              maxlength="1"
              aria-label="Shortcut key"
              placeholder="–"
              autocomplete="off"
              spellcheck="false"
              data-testid="slide-shortcut-key"
              @change="setShortcutKey"
            />
          </label>
          <span v-if="keyProblem" class="key-problem" role="alert">
            {{ keyProblem }}
          </span>
          <span
            v-else-if="keyNote"
            class="key-note"
            role="status"
            data-testid="slide-key-note"
          >
            {{ keyNote }}
          </span>
          <span class="grow"></span>
          <button
            type="button"
            class="size-sm ghost"
            data-testid="slide-add-after"
            @click="addSlideAfter()"
          >
            <AppIcon name="plus" />
            Add slide after
          </button>
          <button
            type="button"
            class="size-sm ghost"
            data-testid="slide-duplicate"
            @click="duplicateSlide"
          >
            <AppIcon name="copy" />
            Duplicate
          </button>
          <button
            type="button"
            class="size-sm ghost danger"
            data-testid="slide-delete"
            :disabled="active.slides.length <= 1"
            @click="deleteSlide"
          >
            <AppIcon name="trash" />
            Delete
          </button>
        </div>
      </section>
    </div>
  </form>
</template>

<style scoped>
.song-editor {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  /* The scroll area's height: the slide list and the open slide each
     scroll on their own within it. */
  height: 100%;
}

.song-editor > * {
  flex: none;
}

/* ---------- The song's name, edited where it is shown ---------- */

/* Pinned to the top while the slides scroll under it, with Save always in
   reach. Pulled out to the scroll area's edges (MainView pads it 1.4rem
   by 1.75rem). */
.song-head {
  flex-wrap: wrap;
  position: sticky;
  /* Sticks at the scroll area's top edge, past its padding. */
  top: -1.4rem;
  z-index: 5;
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: -1.4rem -1.75rem 0;
  padding: 1.1rem 1.75rem 0.8rem;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.song-names {
  flex: 1 1 14rem;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.4rem;
}

.song-title {
  width: 100%;
}

/* The artist, with the song's style beside it: the row of buttons stays one. */
.song-credits {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.song-artist {
  flex: 1 1 8rem;
  min-width: 0;
}

.song-style {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8rem;
  color: var(--text-muted);
}

.song-style select {
  width: auto;
  min-width: 0;
  max-width: 10rem;
}

.group {
  display: grid;
  gap: 0.6rem;
}

.group-head {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.group-head p {
  font-size: 0.8rem;
}

textarea {
  width: 100%;
}

/* ---------- Versions, when opened ---------- */

.versions-panel {
  display: grid;
  gap: 0.75rem;
  padding: 0.9rem 1rem 1rem;
  animation: open-panel 200ms var(--ease-out);
}

@keyframes open-panel {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}

/* ---------- The slides down the side, the open one beside them ---------- */

.board-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.board-bar:not(:has(label, p)) {
  display: none;
}

.save-problem {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.78rem;
  color: var(--warning);
}

/* The whole song as text, in place of the slides. */
.all-lyrics {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.all-lyrics-help {
  margin: 0;
  font-size: 0.8rem;
}

.all-lyrics-text {
  flex: 1 1 auto;
  min-height: 16rem;
  resize: none;
  font-size: 0.95rem;
  line-height: 1.5;
}

.all-lyrics-bar {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.8rem;
}

.split {
  flex: 1 1 auto;
  min-height: 0;
  display: grid;
  grid-template-columns: 11rem minmax(0, 1fr);
  gap: 1.25rem;
}

/* The slide list: a column of numbered thumbnails, scrolled on its own. */
.rail {
  display: grid;
  align-content: start;
  gap: 0.9rem;
  min-height: 0;
  margin: 0;
  padding: 0.2rem 0.35rem 1rem 0;
  list-style: none;
  overflow-y: auto;
  overscroll-behavior: contain;
}

.rail-item {
  position: relative;
  display: grid;
  grid-template-columns: 1.3rem minmax(0, 1fr);
  align-items: start;
  gap: 0.35rem;
}

.thumb-number {
  padding-top: 0.15rem;
  font-size: 0.72rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  text-align: right;
}

.rail-item:has(.thumb[aria-current='true']) .thumb-number {
  color: var(--accent-hover);
}

.rail-item.dragged {
  opacity: 0.45;
}

/* Where a dragged slide will land: a violet line in the gap. */
.rail-item.drop-before::before,
.rail-item.drop-after::after {
  content: '';
  position: absolute;
  left: 1.65rem;
  right: 0;
  height: 3px;
  border-radius: 999px;
  background: var(--accent);
  box-shadow: 0 0 0 2px rgb(139 108 255 / 0.25);
  pointer-events: none;
}

.rail-item.drop-before::before {
  top: -0.55rem;
}

.rail-item.drop-after::after {
  bottom: -0.55rem;
}

/* A slide: its words as the projector fits them, over its part's band. */
.thumb {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  justify-content: stretch;
  align-items: stretch;
  gap: 0;
  width: 100%;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: #05050c;
  overflow: hidden;
  white-space: normal;
  cursor: grab;
  transition:
    border-color 160ms var(--ease-out),
    box-shadow 200ms var(--ease-out);
}

.thumb:hover:not(:disabled) {
  background: #05050c;
  border-color: var(--border-strong);
}

.thumb:active:not(:disabled) {
  transform: none;
  cursor: grabbing;
}

/* The open slide. */
.thumb[aria-current='true'] {
  border-color: transparent;
  box-shadow:
    0 0 0 2px var(--accent),
    0 8px 18px -10px rgb(98 72 255 / 0.8);
}

.thumb-face {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  /* Exactly 16:9 whatever the words: the words are fitted to it, and a box
     that grew with them would grow them again. */
  min-height: 0;
  overflow: hidden;
  padding: 0.35rem 0.45rem;
  color: #fff;
  text-align: center;
}

.empty-words {
  font-size: 0.68rem;
  color: var(--text-faint);
}

.thumb-band {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  height: 1.15rem;
  padding: 0 0.4rem;
  font-size: 0.62rem;
  font-weight: 600;
  color: #fff;
  background: var(--band);
}

.thumb-part {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.thumb-own {
  flex: none;
  width: 0.4rem;
  height: 0.4rem;
  margin-left: auto;
  border-radius: 50%;
  background: #fff;
  font-size: 0;
}

/* A slide's shortcut key: a key cap at the end of its band. */
.tile-key {
  flex: none;
  display: grid;
  place-items: center;
  min-width: 0.95rem;
  height: 0.9rem;
  margin-left: auto;
  padding: 0 0.15rem;
  border-radius: 3px;
  font-size: 0.6rem;
  background: rgb(0 0 0 / 0.28);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.3);
}

.thumb-own + .tile-key {
  margin-left: 0.25rem;
}

/* The step buttons and "add after", for the keyboard and for anyone who
   cannot drag: shown on the slide pointed at or focused. */
.slide-moves {
  position: absolute;
  top: 0.25rem;
  right: 0.25rem;
  display: flex;
  gap: 0.1rem;
}

.slide-moves,
.insert {
  opacity: 0;
  transition: opacity 120ms var(--ease-out);
}

.rail-item:hover .slide-moves,
.rail-item:hover .insert,
.slide-moves:focus-within,
.insert:focus-visible {
  opacity: 1;
}

.slide-moves .chip-button {
  background: rgb(0 0 0 / 0.6);
  color: #fff;
}

.slide-moves .chip-button:disabled {
  visibility: hidden;
}

/* "Add a slide after this one": a small button in the gap below. */
.insert {
  position: absolute;
  bottom: -0.8rem;
  left: calc(50% + 0.8rem);
  z-index: 1;
  display: grid;
  place-items: center;
  width: 1.3rem;
  height: 1.3rem;
  min-height: 0;
  padding: 0;
  border-radius: 50%;
  border-color: var(--accent);
  background: var(--canvas);
  color: var(--accent-hover);
  translate: -50% 0;
}

.insert:hover:not(:disabled) {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

.insert .icon {
  width: 0.75rem;
  height: 0.75rem;
}

.rail-end {
  padding-left: 1.65rem;
}

.add-slide {
  width: 100%;
  border-style: dashed;
  border-color: var(--border-strong);
  background: transparent;
  color: var(--text-muted);
}

.add-slide:hover:not(:disabled) {
  background: var(--accent-softer);
  color: var(--text);
}

.dot {
  flex: none;
  width: 0.6rem;
  height: 0.6rem;
  border-radius: 3px;
  background: var(--band);
}

/* ---------- One slide, open ---------- */

.slide-view {
  display: grid;
  align-content: start;
  gap: 0.7rem;
  min-width: 0;
  min-height: 0;
  padding-right: 0.2rem;
  overflow-y: auto;
}

.slide-bar {
  display: grid;
  gap: 0.4rem;
}

.slide-where {
  margin-left: 0.25rem;
  font-size: 0.8rem;
}

/* The part this slide belongs to, and what else can be done with it. */
.slide-part {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  padding: 0.45rem 0.6rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
}

.part-field {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.75rem;
}

.part-field input {
  field-sizing: content;
  min-width: 4rem;
  max-width: 14rem;
}

.section-kind {
  width: auto;
  border-color: transparent;
  background-color: transparent;
  color: var(--text-muted);
  text-transform: capitalize;
}

.section-kind:hover:not(:focus) {
  border-color: var(--border);
}

/* The key that shows this slide live: one character, typed in. */
.key-input {
  width: 2rem;
  padding: 0;
  text-align: center;
  font-weight: 700;
  text-transform: uppercase;
}

.key-problem {
  font-size: 0.75rem;
  color: var(--warning);
}

.key-note {
  font-size: 0.75rem;
  color: var(--text-muted);
}

/* After a slide's words change: its repeats can change too. */
.copy-offer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
  padding: 0.45rem 0.6rem;
  border: 1px solid rgb(139 108 255 / 0.35);
  border-radius: var(--radius);
  background: var(--accent-softer);
  font-size: 0.8rem;
}

/* The slide, as the projector draws it, with its box to drag: as large as
   the window allows while the filmstrip stays in view. */
.canvas {
  position: relative;
  justify-self: center;
  width: min(100%, calc((100vh - 24rem) * 16 / 9));
  min-width: min(100%, 22rem);
  border-radius: var(--radius);
  overflow: hidden;
  box-shadow:
    0 0 0 1px var(--border-strong),
    var(--shadow);
}

/* The words typed on the slide, in its text box, drawn as the slide draws
   them: the box places them (top, middle, bottom); the field grows with
   them. */
.text-edit-area {
  position: absolute;
  display: flex;
  flex-direction: column;
  outline: 1px dashed rgb(169 147 255 / 0.9);
  outline-offset: 2px;
}

.text-edit-area.place-top {
  justify-content: flex-start;
}

.text-edit-area.place-middle {
  justify-content: center;
}

.text-edit-area.place-bottom {
  justify-content: flex-end;
}

.text-on-slide {
  field-sizing: content;
  width: 100%;
  min-height: 1.5em;
  max-height: 100%;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  font-weight: 500;
  line-height: 1.25;
  resize: none;
  overflow: auto;
  caret-color: var(--focus);
}

.text-on-slide:focus {
  border: none;
  box-shadow: none;
  outline: none;
}

.canvas-help {
  margin-top: -0.3rem;
}

.set-aside {
  font-size: 0.85rem;
}

.set-aside summary {
  cursor: pointer;
  color: var(--text-muted);
}

.set-aside ul {
  margin: 0.4rem 0 0;
  padding-left: 1.2rem;
  color: var(--text-faint);
}

.warning-note {
  color: var(--warning);
}

.linked-note {
  color: var(--text-muted);
}

.linked-note .icon {
  width: 0.85rem;
  height: 0.85rem;
  color: var(--accent-hover);
}

/* ---------- Versions ---------- */

.versions {
  display: grid;
  gap: 0.55rem;
}

.versions-body {
  display: grid;
  gap: 0.45rem;
}

.version-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
}

.version-row.active {
  border-color: rgb(139 108 255 / 0.45);
}

.version-row .inline {
  white-space: nowrap;
}

.add {
  justify-self: start;
  border-style: dashed;
  background: transparent;
  color: var(--text-muted);
}

.add:hover:not(:disabled) {
  color: var(--text);
  border-style: dashed;
}

.chip-button {
  min-height: 0;
  width: 1.5rem;
  height: 1.5rem;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
}

.chip-button:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}

.chip-button .icon {
  width: 0.85rem;
  height: 0.85rem;
}

/* A narrow editor: the slides become a strip above the open slide. */
@container (max-width: 36rem) {
  /* Taller than the editor now: the whole editor scrolls instead. */
  .split {
    flex: none;
    min-height: auto;
    grid-template-columns: minmax(0, 1fr);
  }

  .rail {
    display: flex;
    gap: 0.6rem;
    padding: 0.2rem 0.2rem 0.6rem;
    overflow: auto hidden;
  }

  .rail-item {
    flex: none;
    width: 8.5rem;
  }

  .slide-view {
    overflow: visible;
  }

  .insert {
    display: none;
  }
}
</style>
