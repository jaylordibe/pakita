<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  useTemplateRef,
  watch,
} from 'vue';

import type {
  BackgroundItem,
  Song,
  SongInput,
  Theme,
  ThemeSummary,
} from '../../../shared/ipc-contract';
import type { LyricsImport } from '../../../shared/lyrics-import';
import {
  type SlideLayout,
  splitIntoSlides,
  withLayout,
} from '../../../shared/slides';
import {
  BLACK_BACKGROUND,
  DEFAULT_THEME_LOOK,
  lookOf,
  type ThemeTextBox,
} from '../../../shared/theme-look';
import {
  kindName,
  nameForKind,
  sectionsInSungOrder,
  type SectionKind,
} from '../../../shared/song-sections';
import { focusFirstEnabled, moveItem, useDragReorder } from '../drag-reorder';
import { vFitSlideText } from '../fit-slide-text';
import { messageOf } from '../errors';
import { bandClass } from '../section-colours';
import AppIcon from './AppIcon.vue';
import TextBoxEditor from './TextBoxEditor.vue';
import ThemePreview from './ThemePreview.vue';
import { vTooltip } from '../tooltip';

// The editor is laid out as presentation software's is. The song's slides
// are tiles, each section once, in its colour; the chosen slide is shown
// large in its theme beside its section's lyrics and its own theme. The
// order a version is sung in (an arrangement; the default one unless
// another is picked) is a strip of its own: a section sung more than once
// appears there once per time, and every copy edits the same lyrics. The
// song's own list of sections is derived from that order on save.

interface EditableSection {
  key: string;
  kind: SectionKind;
  label: string;
  lyrics: string;
  /** The theme of each slide, by position; null: the song's theme. */
  slideThemeIds: Array<string | null>;
  /** Each slide's own text box and alignment; null: its theme's. */
  slideLayouts: Array<SlideLayout | null>;
}
interface EditableVersion {
  name: string;
  sectionKeys: string[];
}
/** The card being edited: a place in the order, or a section it leaves out. */
interface Selection {
  key: string;
  position: number | null;
}

const SECTION_KINDS: SectionKind[] = [
  'verse',
  'chorus',
  'bridge',
  'intro',
  'outro',
  'custom',
];

const props = defineProps<{
  song: Song | null;
  /** A new song read from pasted lyrics: sections, order, title, notices. */
  draft?: LyricsImport | null;
}>();
const emit = defineEmits<{ saved: [song: Song]; cancel: []; review: [] }>();

let newKeyCount = 0;
const nextKey = () => `new-${(newKeyCount += 1)}`;

// Existing sections keep their server ids as keys, so versions that refer to
// them survive the edit.
const title = ref(props.song?.title ?? props.draft?.title ?? '');
const artist = ref(props.song?.artist ?? '');
const sections = reactive<EditableSection[]>(
  props.song?.sections.map((section) => ({
    key: section.id,
    kind: section.kind,
    label: section.label,
    lyrics: section.lyrics,
    slideThemeIds: [...section.slideThemeIds],
    slideLayouts: [...section.slideLayouts],
  })) ??
    props.draft?.sections.map((section) => ({
      ...section,
      slideThemeIds: [],
      slideLayouts: [],
    })) ?? [
      {
        key: nextKey(),
        kind: 'verse',
        label: kindName('verse'),
        lyrics: '',
        slideThemeIds: [],
        slideLayouts: [],
      },
    ],
);
const versions = reactive<EditableVersion[]>(
  props.song?.arrangements.map((arrangement) => ({
    name: arrangement.name,
    sectionKeys: [...arrangement.sectionIds],
  })) ?? [
    {
      name: 'Default',
      sectionKeys: props.draft ? [...props.draft.sequence] : [sections[0]!.key],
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

// What a pasted song was read as, shown until it is saved; Review goes back to
// the paste preview, asking first when the song has been changed since.
const imported = props.draft
  ? {
      sections: props.draft.sections.length,
      slides: props.draft.sequence.reduce(
        (total, key) =>
          total +
          splitIntoSlides(
            props.draft!.sections.find((section) => section.key === key)
              ?.lyrics ?? '',
          ).length,
        0,
      ),
      title: props.draft.title,
      setAside: props.draft.notices.map((notice) => notice.text),
    }
  : null;
const snapshot = () =>
  JSON.stringify([title.value, artist.value, sections, versions]);
const asImported = snapshot();
const isConfirmingReview = ref(false);
function review(): void {
  if (snapshot() === asImported) emit('review');
  else isConfirmingReview.value = true;
}
const active = computed(() => versions[activeIndex.value]!);
const errorMessage = ref<string | null>(null);
const isSaving = ref(false);

// A slide's own theme: how that slide's text looks (ProPresenter's per-slide
// theme), by its position in the section; the others use the song's theme.
const themes = ref<ThemeSummary[]>([]);
// Every theme in full, and the saved backgrounds, to draw the chosen slide
// as it will look: its own theme's text over the song theme's background
// (the church's default theme, as a song is presented).
const fullThemes = ref(new Map<string, Theme>());
const backgrounds = ref<BackgroundItem[]>([]);
void (async () => {
  themes.value = await window.pakita.themes.list();
  const loaded = await Promise.all(
    themes.value.map((theme) => window.pakita.themes.get(theme.id)),
  );
  fullThemes.value = new Map(
    loaded.flatMap((theme) => (theme ? [[theme.id, theme] as const] : [])),
  );
  backgrounds.value = await window.pakita.backgrounds.list();
})();
function setSlideTheme(
  section: EditableSection,
  position: number,
  themeId: string,
): void {
  const ids = [...section.slideThemeIds];
  while (ids.length <= position) ids.push(null);
  ids[position] = themeId || null;
  section.slideThemeIds = ids;
}

const sectionOf = (key: string) =>
  sections.find((section) => section.key === key);
const labelOf = (key: string) => sectionOf(key)?.label || 'Unnamed';
const slidesOf = (section: EditableSection) => splitIntoSlides(section.lyrics);
const isIncomplete = (section: EditableSection) =>
  !section.label.trim() || !section.lyrics.trim();
const slideCount = (section: EditableSection) => {
  const count = slidesOf(section).length;
  return count === 1 ? '1 slide' : `${count} slides`;
};

/** The sung order of the version on screen, one entry per card. */
const sung = computed(() =>
  active.value.sectionKeys.flatMap((key, position) => {
    const section = sectionOf(key);
    return section ? [{ section, position }] : [];
  }),
);
/** Sections this version leaves out (sung only in another, or nowhere). */
const unsung = computed(() =>
  sections.filter((section) => !active.value.sectionKeys.includes(section.key)),
);
/** Every section once, as this version first sings it: "All lyrics". */
const orderedSections = computed(() =>
  sectionsInSungOrder(sections, active.value.sectionKeys),
);
const timesSung = (key: string) =>
  active.value.sectionKeys.filter((other) => other === key).length;
const isSungInAnotherVersion = (key: string) =>
  versions.some(
    (version, index) =>
      index !== activeIndex.value && version.sectionKeys.includes(key),
  );

// The strip and the tiles pick the section being edited; the tiles also
// pick which of its slides is shown large.
const firstSelection = (): Selection =>
  active.value.sectionKeys[0]
    ? { key: active.value.sectionKeys[0], position: 0 }
    : { key: sections[0]!.key, position: null };
const selection = ref<Selection>(firstSelection());
const selectedSlide = ref(0);
/** The section waiting for "Delete section?" to be answered. */
const pendingDeletion = ref<string | null>(null);

const isSelected = (position: number | null, key: string) =>
  selection.value.position === position && selection.value.key === key;

/** Edits this card's section, from its first slide. */
async function select(key: string, position: number | null): Promise<void> {
  if (selection.value.key !== key) selectedSlide.value = 0;
  selection.value = { key, position };
  pendingDeletion.value = null;
}

/** A tile: its section is edited, from where this version first sings it. */
function selectSlide(key: string, slideIndex: number): void {
  const position = active.value.sectionKeys.indexOf(key);
  void select(key, position < 0 ? null : position);
  selectedSlide.value = slideIndex;
}

const selectedSection = computed(() => sectionOf(selection.value.key));
/** Its place in the song's list, which numbers its fields. */
const selectedIndex = computed(() =>
  orderedSections.value.findIndex(
    (section) => section.key === selection.value.key,
  ),
);
// Fewer slides after an edit: the last one stays chosen.
watch(
  () => (selectedSection.value ? slidesOf(selectedSection.value).length : 0),
  (count) => {
    if (selectedSlide.value >= count) {
      selectedSlide.value = Math.max(0, count - 1);
    }
  },
);

const defaultThemeId = computed(
  () => themes.value.find((theme) => theme.isDefault)?.id ?? null,
);
/** The chosen slide's theme, before its own layout. */
const themeLook = computed(() => {
  const section = selectedSection.value;
  const themeId =
    section?.slideThemeIds[selectedSlide.value] ?? defaultThemeId.value;
  const theme = themeId ? fullThemes.value.get(themeId) : undefined;
  return theme ? lookOf(theme) : DEFAULT_THEME_LOOK;
});
/** The chosen slide's own layout; null while it follows its theme. */
const slideLayout = computed(
  () => selectedSection.value?.slideLayouts[selectedSlide.value] ?? null,
);
const previewLook = computed(() =>
  withLayout(themeLook.value, slideLayout.value),
);

/** Gives the chosen slide its own layout (null: back to its theme's). */
function setSlideLayout(layout: SlideLayout | null): void {
  const section = selectedSection.value;
  if (!section) return;
  const layouts = [...section.slideLayouts];
  while (layouts.length <= selectedSlide.value) layouts.push(null);
  layouts[selectedSlide.value] = layout;
  section.slideLayouts = layouts;
}
/** The text box being dragged: the slide's own, else its theme's to start. */
const slideTextBox = computed<ThemeTextBox>({
  get: () => previewLook.value.textBox,
  set: (textBox) =>
    setSlideLayout({ textBox, textAlign: previewLook.value.textAlign }),
});
function setTextAlign(textAlign: SlideLayout['textAlign']): void {
  setSlideLayout({ textBox: previewLook.value.textBox, textAlign });
}
function setVerticalAlign(verticalAlign: ThemeTextBox['verticalAlign']): void {
  setSlideLayout({
    textBox: { ...previewLook.value.textBox, verticalAlign },
    textAlign: previewLook.value.textAlign,
  });
}
const TEXT_ALIGNS: ReadonlyArray<{
  value: SlideLayout['textAlign'];
  label: string;
}> = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Centre' },
];
const VERTICAL_ALIGNS: ReadonlyArray<{
  value: ThemeTextBox['verticalAlign'];
  label: string;
}> = [
  { value: 'top', label: 'Top' },
  { value: 'middle', label: 'Middle' },
  { value: 'bottom', label: 'Bottom' },
];

/**
 * This slide's text, edited on its own: written back into its section's
 * lyrics in its place. A slide needs text, so emptied it keeps the last
 * text it had until something is typed; a blank line inside it would make
 * two slides, so it is kept to one.
 */
const slideText = computed({
  get: () => previewText.value,
  set: (text: string) => {
    const section = selectedSection.value;
    const cleaned = text.replace(/\n[ \t]*\n+/g, '\n');
    if (!section || !cleaned.trim()) return;
    const slides = slidesOf(section);
    slides[selectedSlide.value] = cleaned;
    section.lyrics = slides.join('\n\n');
  },
});
const previewBackground = computed(() => {
  const songTheme = defaultThemeId.value
    ? fullThemes.value.get(defaultThemeId.value)
    : undefined;
  return (
    backgrounds.value.find(
      (background) => background.id === songTheme?.defaultBackgroundId,
    )?.look ?? BLACK_BACKGROUND
  );
});
const previewText = computed(() =>
  selectedSection.value
    ? (slidesOf(selectedSection.value)[selectedSlide.value] ?? '')
    : '',
);

async function focusLyrics(key: string): Promise<void> {
  await nextTick();
  document
    .querySelector<HTMLTextAreaElement>(
      `[data-section-sheet="${key}"] textarea`,
    )
    ?.focus();
}

function chooseVersion(index: number): void {
  activeIndex.value = index;
  selection.value = firstSelection();
  pendingDeletion.value = null;
}

// Which ends of the strip have cards scrolled out of view, so those edges
// fade and the strip reads as scrollable.
const strip = useTemplateRef<HTMLOListElement>('strip');
const stripEdges = reactive({ before: false, after: false });
function measureStrip(): void {
  const element = strip.value;
  if (!element) return;
  stripEdges.before = element.scrollLeft > 1;
  stripEdges.after =
    element.scrollLeft + element.clientWidth < element.scrollWidth - 1;
}
const stripResize = new ResizeObserver(measureStrip);
onMounted(() => {
  if (strip.value) stripResize.observe(strip.value);
});
onBeforeUnmount(() => stripResize.disconnect());

// Keep the selected card in view as cards are added and moved.
watch(
  () => [selection.value, active.value.sectionKeys.length] as const,
  async () => {
    await nextTick();
    measureStrip();
    document
      .querySelector('.section-card[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
);

const canSave = computed(
  () =>
    title.value.trim().length > 0 &&
    sections.length > 0 &&
    sections.every((section) => !isIncomplete(section)) &&
    versions.every(
      (version) => version.name.trim() && version.sectionKeys.length > 0,
    ),
);

function changeKind(section: EditableSection, event: Event): void {
  const kind = (event.target as HTMLSelectElement).value as SectionKind;
  section.label = nameForKind(section.label, section.kind, kind);
  section.kind = kind;
}

/**
 * A new section, sung straight after the selected card; last when the
 * selection is a section this version leaves out.
 */
function addSection(): void {
  const section: EditableSection = {
    key: nextKey(),
    kind: 'verse',
    label: kindName('verse'),
    lyrics: '',
    slideThemeIds: [],
    slideLayouts: [],
  };
  const keys = active.value.sectionKeys;
  const selected = selection.value.position;
  const at = selected === null ? keys.length : selected + 1;
  sections.push(section);
  keys.splice(at, 0, section.key);
  void select(section.key, at).then(() => focusLyrics(section.key));
}

/**
 * Sings the selected section once more, straight after this card; a section
 * the version leaves out is added at the end.
 */
function repeatSelected(): void {
  const { key, position } = selection.value;
  const keys = active.value.sectionKeys;
  const at = position === null ? keys.length : position + 1;
  keys.splice(at, 0, key);
  selection.value = { key, position: at };
  moveAnnouncement.value = `${labelOf(key)} is now sung ${timesSung(key)} ${timesSung(key) === 1 ? 'time' : 'times'}.`;
}

/** Whether removing this card would leave its section sung nowhere. */
const removalDeletesSection = computed(() => {
  const { key, position } = selection.value;
  if (position === null) return true;
  return timesSung(key) === 1 && !isSungInAnotherVersion(key);
});

/**
 * Takes the selected card out of the order. Its section stays while it is
 * sung elsewhere; the last place it is sung asks before deleting it.
 */
function removeSelected(): void {
  const { key, position } = selection.value;
  if (removalDeletesSection.value) {
    pendingDeletion.value = key;
    return;
  }
  if (position === null) return;
  active.value.sectionKeys.splice(position, 1);
  selectNear(position);
}

function deleteSection(key: string): void {
  if (sections.length === 1) return;
  const index = sections.findIndex((section) => section.key === key);
  if (index < 0) return;
  const position = selection.value.position;
  sections.splice(index, 1);
  for (const version of versions) {
    version.sectionKeys = version.sectionKeys.filter((other) => other !== key);
  }
  pendingDeletion.value = null;
  selectNear(position ?? active.value.sectionKeys.length);
}

/** After a removal: the card now at `position`, else the one before it. */
function selectNear(position: number): void {
  const keys = active.value.sectionKeys;
  const near = Math.min(position, keys.length - 1);
  selection.value =
    near >= 0
      ? { key: keys[near]!, position: near }
      : { key: sections[0]!.key, position: null };
}

// Read out after every move, by drag or by button.
const moveAnnouncement = ref('');

function moveCard(keys: string[], from: number, to: number): void {
  if (from === to) return;
  const positions = moveItem(
    keys.map((_, position) => position),
    from,
    to,
  );
  active.value.sectionKeys = moveItem(keys, from, to);
  // The selection stays on the same card wherever it now sits.
  const selected = selection.value.position;
  if (selected !== null) {
    selection.value = {
      key: selection.value.key,
      position: positions.indexOf(selected),
    };
  }
  moveAnnouncement.value = `Moved ${labelOf(keys[from] ?? '')} to position ${to + 1} of ${keys.length}.`;
}

async function moveCardByButton(
  position: number,
  offset: -1 | 1,
): Promise<void> {
  const to = position + offset;
  if (to < 0 || to >= active.value.sectionKeys.length) return;
  moveCard(active.value.sectionKeys, position, to);
  // Keep focus on the card that moved, so the next press moves it again.
  const at = (step: string) => `[data-section-move="${to}-${step}"]`;
  const direction = offset < 0 ? 'earlier' : 'later';
  const opposite = offset < 0 ? 'later' : 'earlier';
  await focusFirstEnabled(at(direction), at(opposite));
}

const cardReorder = useDragReorder<string[]>({
  axis: 'horizontal',
  onMove: moveCard,
});

/** Another order for the same sections, starting as a copy of this one. */
function addVersion(): void {
  versions.push({
    name: `Version ${versions.length + 1}`,
    sectionKeys: [...active.value.sectionKeys],
  });
  chooseVersion(versions.length - 1);
}

function removeVersion(index: number): void {
  if (versions.length === 1) return;
  versions.splice(index, 1);
  if (defaultIndex.value === index) defaultIndex.value = 0;
  else if (defaultIndex.value > index) defaultIndex.value -= 1;
  chooseVersion(
    activeIndex.value === index
      ? defaultIndex.value
      : activeIndex.value > index
        ? activeIndex.value - 1
        : activeIndex.value,
  );
}

async function save(): Promise<void> {
  isSaving.value = true;
  errorMessage.value = null;
  const defaultOrder = versions[defaultIndex.value]?.sectionKeys ?? [];
  const input: SongInput = {
    title: title.value.trim(),
    artist: artist.value.trim() || null,
    sections: sectionsInSungOrder(sections, defaultOrder).map((section) => ({
      key: section.key,
      kind: section.kind,
      label: section.label.trim(),
      lyrics: section.lyrics,
      // Only the slides the lyrics have; a theme past the last is dropped.
      slideThemeIds: section.slideThemeIds.slice(0, slidesOf(section).length),
      // Always sent, so a layout reset to the theme is cleared on the
      // server; copied out of the reactive state, which IPC cannot clone.
      slideLayouts: Array.from(
        { length: slidesOf(section).length },
        (_, position) => {
          const layout = section.slideLayouts[position];
          return layout
            ? { textBox: { ...layout.textBox }, textAlign: layout.textAlign }
            : null;
        },
      ),
    })),
    arrangements: versions.map((version, index) => ({
      name: version.name.trim(),
      isDefault: index === defaultIndex.value,
      sectionKeys: [...version.sectionKeys],
    })),
  };
  try {
    const song = props.song
      ? await window.pakita.songs.update(props.song.id, input)
      : await window.pakita.songs.create(input);
    emit('saved', song);
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isSaving.value = false;
  }
}
</script>

<template>
  <form class="editor" @submit.prevent="save">
    <div class="page-head">
      <div class="titles">
        <h2>{{ song ? 'Edit song' : 'New song' }}</h2>
      </div>
    </div>

    <div v-if="imported" class="import-note" data-testid="song-import-note">
      <p class="grow">
        <AppIcon name="copy" />
        <span>
          Read from the pasted lyrics:
          {{ imported.sections }}
          {{ imported.sections === 1 ? 'section' : 'sections' }} ·
          {{ imported.slides }}
          {{ imported.slides === 1 ? 'slide' : 'slides' }} live<template
            v-if="imported.title"
          >
            · title from its first line</template
          >.
        </span>
      </p>
      <button
        type="button"
        class="size-sm"
        data-testid="song-import-review"
        @click="review"
      >
        Review
      </button>
      <details v-if="imported.setAside.length" class="set-aside">
        <summary data-testid="song-import-set-aside">
          {{ imported.setAside.length }}
          {{ imported.setAside.length === 1 ? 'line' : 'lines' }} not imported
          as lyrics
        </summary>
        <ul>
          <li v-for="line in imported.setAside" :key="line">{{ line }}</li>
        </ul>
      </details>
      <div v-if="isConfirmingReview" class="confirm" role="alert">
        <span class="grow">
          Going back to the preview loses your changes to this song.
        </span>
        <button
          type="button"
          class="size-sm"
          @click="isConfirmingReview = false"
        >
          Keep editing
        </button>
        <button
          type="button"
          class="size-sm danger"
          data-testid="song-import-review-confirm"
          @click="emit('review')"
        >
          Go back
        </button>
      </div>
    </div>

    <div class="field-grid">
      <label>
        Title
        <input v-model="title" data-testid="song-title" maxlength="200" />
      </label>
      <label>
        Artist
        <input v-model="artist" data-testid="song-artist" maxlength="200" />
      </label>
    </div>

    <section class="group order">
      <div class="group-head">
        <h3>Order</h3>
        <p class="muted">What is sung, in turn. Drag to reorder.</p>
        <span class="grow"></span>
        <label v-if="versions.length > 1" class="version-pick size-sm">
          <span class="visually-hidden">Version</span>
          <select
            :value="activeIndex"
            data-testid="version-select"
            @change="
              chooseVersion(Number(($event.target as HTMLSelectElement).value))
            "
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
        <button
          type="button"
          class="size-sm"
          data-testid="section-repeat"
          @click="repeatSelected"
        >
          <AppIcon :name="selection.position === null ? 'plus' : 'copy'" />
          {{ selection.position === null ? 'Sing in this version' : 'Repeat' }}
        </button>
        <button
          type="button"
          class="size-sm ghost danger"
          data-testid="section-remove"
          :disabled="removalDeletesSection && sections.length === 1"
          @click="removeSelected"
        >
          <AppIcon name="trash" />
          {{ removalDeletesSection ? 'Delete section' : 'Remove here' }}
        </button>
        <button type="button" class="size-sm" @click="addSection">
          <AppIcon name="plus" />
          Add section
        </button>
      </div>

      <p v-if="pendingDeletion" class="confirm" role="alert">
        <span class="grow">
          Delete “{{ labelOf(pendingDeletion) }}”? It is not sung anywhere else,
          so its lyrics go too.
        </span>
        <button
          type="button"
          class="size-sm danger"
          data-testid="section-delete-confirm"
          @click="deleteSection(pendingDeletion)"
        >
          Delete section
        </button>
        <button type="button" class="size-sm" @click="pendingDeletion = null">
          Keep
        </button>
      </p>

      <ol
        ref="strip"
        class="strip"
        :class="{
          'more-before': stripEdges.before,
          'more-after': stripEdges.after,
        }"
        :aria-label="`${active.name}: sections in the order they are sung`"
        @scroll.passive="measureStrip"
        @dragleave="cardReorder.leave"
      >
        <li
          v-for="{ section, position } in sung"
          :key="`${section.key}-${position}`"
          class="strip-item"
          :class="{
            dragged: cardReorder.isDragged(active.sectionKeys, position),
            [`drop-${cardReorder.markerAt(active.sectionKeys, position)}`]:
              cardReorder.markerAt(active.sectionKeys, position),
          }"
          draggable="true"
          @dragstart="cardReorder.start(active.sectionKeys, position, $event)"
          @dragend="cardReorder.end"
          @dragover="cardReorder.over(active.sectionKeys, position, $event)"
          @drop="cardReorder.drop(active.sectionKeys, $event)"
        >
          <button
            type="button"
            class="section-card"
            :class="[
              bandClass(section.kind),
              {
                incomplete: isIncomplete(section),
                linked:
                  section.key === selection.key &&
                  !isSelected(position, section.key),
              },
            ]"
            :aria-current="
              isSelected(position, section.key) ? 'true' : undefined
            "
            :data-testid="`section-card-${position}`"
            @click="select(section.key, position)"
          >
            <span class="card-name">
              <span class="card-number">{{ position + 1 }}</span>
              <AppIcon
                v-if="timesSung(section.key) > 1"
                name="sync"
                class="linked-mark"
              />
              {{ section.label || 'Unnamed' }}
              <span v-if="timesSung(section.key) > 1" class="visually-hidden">
                (sung {{ timesSung(section.key) }} times)
              </span>
            </span>
            <span class="card-text">{{
              slidesOf(section)[0] ?? 'No lyrics yet'
            }}</span>
          </button>
          <span class="card-moves">
            <button
              v-tooltip="`Earlier`"
              type="button"
              class="chip-button"
              :aria-label="`Move ${section.label || 'section'} earlier`"
              :data-section-move="`${position}-earlier`"
              :disabled="position === 0"
              @click="moveCardByButton(position, -1)"
            >
              <AppIcon name="chevron-left" />
            </button>
            <button
              v-tooltip="`Later`"
              type="button"
              class="chip-button"
              :aria-label="`Move ${section.label || 'section'} later`"
              :data-section-move="`${position}-later`"
              :disabled="position === active.sectionKeys.length - 1"
              @click="moveCardByButton(position, 1)"
            >
              <AppIcon name="chevron-right" />
            </button>
          </span>
        </li>
        <li
          v-for="(section, index) in unsung"
          :key="`unsung-${section.key}`"
          class="strip-item"
        >
          <button
            v-tooltip="`Not sung in this version`"
            type="button"
            class="section-card unsung"
            :aria-current="isSelected(null, section.key) ? 'true' : undefined"
            :data-testid="`section-card-unsung-${index}`"
            @click="select(section.key, null)"
          >
            <span class="card-name">{{ section.label || 'Unnamed' }}</span>
            <span class="card-text">Not sung in this version</span>
          </button>
        </li>
      </ol>
      <p v-if="sung.length === 0" class="warning-note" role="status">
        <AppIcon name="alert" />
        Nothing is sung in {{ active.name || 'this version' }} yet. Pick a
        section and choose “Sing in this version”.
      </p>
      <p class="visually-hidden" aria-live="polite">{{ moveAnnouncement }}</p>
    </section>

    <div class="workbench">
      <section class="tiles" aria-label="Slides">
        <div
          v-for="(section, index) in orderedSections"
          :key="section.key"
          class="tile-group"
        >
          <p class="group-label" :class="bandClass(section.kind)">
            <span class="dot" aria-hidden="true"></span>
            {{ section.label || 'Unnamed' }}
            <span
              v-if="!active.sectionKeys.includes(section.key)"
              class="faint"
            >
              · not sung in this version
            </span>
          </p>
          <ol class="tile-grid">
            <li v-for="(text, slide) in slidesOf(section)" :key="slide">
              <button
                type="button"
                class="tile"
                :class="bandClass(section.kind)"
                :aria-current="
                  section.key === selection.key && slide === selectedSlide
                    ? 'true'
                    : undefined
                "
                :data-testid="`editor-slide-${index}-${slide}`"
                @click="selectSlide(section.key, slide)"
              >
                <span class="tile-face">
                  <span v-fit-slide-text class="slide-text">{{ text }}</span>
                </span>
                <span class="tile-band">
                  <span class="tile-number">{{ slide + 1 }}</span>
                  <span
                    v-if="section.slideLayouts[slide]"
                    v-tooltip="`This slide has its own layout`"
                    class="tile-own"
                    >Own layout</span
                  >
                  <span v-if="section.slideThemeIds[slide]" class="tile-theme">
                    {{
                      themes.find((t) => t.id === section.slideThemeIds[slide])
                        ?.name
                    }}
                  </span>
                </span>
              </button>
            </li>
            <li v-if="slidesOf(section).length === 0">
              <button
                type="button"
                class="tile empty-tile"
                @click="selectSlide(section.key, 0)"
              >
                No lyrics yet
              </button>
            </li>
          </ol>
        </div>
      </section>

      <section
        v-if="selectedSection"
        class="slide-editor"
        :data-section-sheet="selectedSection.key"
        :aria-label="`Edit ${selectedSection.label || 'section'}, slide ${selectedSlide + 1}`"
      >
        <div class="slide-toolbar">
          <strong class="slide-name">
            {{ selectedSection.label || 'Unnamed' }} · slide
            {{ selectedSlide + 1 }}
          </strong>
          <label v-if="themes.length" class="with-icon size-sm">
            <AppIcon name="themes" />
            <span class="visually-hidden"
              >Theme of slide {{ selectedSlide + 1 }}</span
            >
            <select
              :value="selectedSection.slideThemeIds[selectedSlide] ?? ''"
              :data-testid="`slide-theme-${selectedIndex}-${selectedSlide}`"
              :disabled="slidesOf(selectedSection).length === 0"
              @change="
                setSlideTheme(
                  selectedSection,
                  selectedSlide,
                  ($event.target as HTMLSelectElement).value,
                )
              "
            >
              <option value="">Song’s theme</option>
              <option v-for="theme in themes" :key="theme.id" :value="theme.id">
                {{ theme.name }}
              </option>
            </select>
          </label>
          <div class="segmented size-sm" role="radiogroup" aria-label="Align">
            <label
              v-for="align in TEXT_ALIGNS"
              :key="align.value"
              :class="{ chosen: previewLook.textAlign === align.value }"
            >
              <input
                type="radio"
                name="slide-align"
                :checked="previewLook.textAlign === align.value"
                :data-testid="`slide-align-${align.value}`"
                @change="setTextAlign(align.value)"
              />
              {{ align.label }}
            </label>
          </div>
          <div
            class="segmented size-sm"
            role="radiogroup"
            aria-label="Place in the box"
          >
            <label
              v-for="align in VERTICAL_ALIGNS"
              :key="align.value"
              :class="{
                chosen: previewLook.textBox.verticalAlign === align.value,
              }"
            >
              <input
                type="radio"
                name="slide-vertical-align"
                :checked="previewLook.textBox.verticalAlign === align.value"
                :data-testid="`slide-valign-${align.value}`"
                @change="setVerticalAlign(align.value)"
              />
              {{ align.label }}
            </label>
          </div>
          <span class="grow"></span>
          <button
            v-if="slideLayout"
            type="button"
            class="size-sm ghost"
            data-testid="slide-layout-reset"
            @click="setSlideLayout(null)"
          >
            Reset to theme
          </button>
        </div>

        <div class="canvas">
          <ThemePreview
            :look="previewLook"
            :background="previewBackground"
            :text="previewText"
          />
          <TextBoxEditor
            v-if="slidesOf(selectedSection).length > 0"
            v-model="slideTextBox"
            test-id="slide-text-box"
          />
        </div>
        <p class="field-help">
          Drag the box to place this slide’s text, or an edge to resize it.
          {{
            slideLayout
              ? 'This slide has its own layout.'
              : 'It follows its theme until you change it.'
          }}
        </p>

        <label class="slide-text-field">
          Slide text
          <textarea
            v-model="slideText"
            rows="3"
            data-testid="slide-text"
            :disabled="slidesOf(selectedSection).length === 0"
          ></textarea>
        </label>

        <details class="section-details sheet" open>
          <summary>
            <AppIcon name="chevron-right" class="disclosure" />
            Section · {{ selectedSection.label || 'Unnamed' }}
          </summary>
          <div class="section-head">
            <select
              :value="selectedSection.kind"
              class="kind"
              aria-label="Section kind"
              :data-testid="`section-kind-${selectedIndex}`"
              @change="changeKind(selectedSection, $event)"
            >
              <option v-for="kind in SECTION_KINDS" :key="kind" :value="kind">
                {{ kind }}
              </option>
            </select>
            <input
              v-model="selectedSection.label"
              class="grow"
              :data-testid="`section-label-${selectedIndex}`"
              aria-label="Section label"
              maxlength="60"
            />
          </div>
          <p v-if="timesSung(selectedSection.key) > 1" class="linked-note">
            <AppIcon name="sync" />
            Sung {{ timesSung(selectedSection.key) }} times in this version. A
            change here shows in every one.
          </p>
          <textarea
            v-model="selectedSection.lyrics"
            :data-testid="`section-lyrics-${selectedIndex}`"
            aria-label="All of this section's lyrics"
            rows="6"
            maxlength="10000"
          ></textarea>
          <p class="field-help">
            All of this section’s lyrics: {{ slideCount(selectedSection) }}. A
            blank line starts a new slide.
          </p>
        </details>
      </section>
    </div>

    <details class="versions" :open="versions.length > 1">
      <summary>
        <AppIcon name="chevron-right" class="disclosure" />
        <span class="versions-title">Versions</span>
        <span class="muted">
          A different order of the same sections, such as a short version.
        </span>
      </summary>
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
            v-tooltip="`Remove`"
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
    </details>

    <div class="action-bar">
      <p v-if="errorMessage" class="error grow" role="alert">
        <AppIcon name="alert" />
        <span>{{ errorMessage }}</span>
      </p>
      <span v-else class="grow"></span>
      <button type="button" @click="emit('cancel')">Cancel</button>
      <button
        class="primary"
        type="submit"
        data-testid="song-save"
        :disabled="!canSave || isSaving"
      >
        <AppIcon name="check" />
        {{ isSaving ? 'Saving…' : 'Save' }}
      </button>
    </div>
  </form>
</template>

<style scoped>
.editor {
  container-type: inline-size;
  display: grid;
  gap: 1.25rem;
}

.editor .page-head {
  margin-bottom: -0.4rem;
}

.field-grid {
  max-width: 52rem;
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

.section-head {
  display: flex;
  align-items: center;
  gap: 0.4rem;
}

.kind {
  width: 7.5rem;
  text-transform: capitalize;
}

textarea {
  width: 100%;
  min-height: 9rem;
}

/* ---------- The order strip ---------- */

/* One chip per time a section is sung, in its colour; drag (or the step
   buttons) to reorder. */
.strip {
  display: flex;
  gap: 0.45rem;
  margin: 0;
  padding: 0.2rem 0.15rem 0.5rem;
  list-style: none;
  overflow-x: auto;
}

.strip-item {
  position: relative;
  flex: none;
}

.section-card {
  display: grid;
  gap: 0.1rem;
  width: 9.5rem;
  min-height: 0;
  padding: 0.4rem 0.55rem 0.45rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  box-shadow: inset 0 3px 0 var(--band, var(--section-other));
  text-align: left;
  white-space: nowrap;
  cursor: grab;
}

.section-card:active:not(:disabled) {
  transform: none;
}

.card-name {
  display: flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
}

.card-number {
  font-size: 0.68rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
}

.card-text {
  font-size: 0.7rem;
  font-weight: 400;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
}

.section-card[aria-current='true'] {
  border-color: var(--accent);
  background: var(--accent-soft);
}

.section-card.linked {
  border-color: rgb(139 108 255 / 0.45);
  border-style: dashed;
}

.section-card.incomplete .card-text {
  color: var(--warning);
}

.linked-mark {
  width: 0.7rem;
  height: 0.7rem;
  color: var(--accent);
}

.section-card.unsung {
  border-style: dashed;
  background: transparent;
  box-shadow: none;
  cursor: pointer;
}

.strip-item.dragged {
  opacity: 0.45;
}

.strip-item.drop-before::before,
.strip-item.drop-after::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  border-radius: 999px;
  background: var(--accent);
  pointer-events: none;
}

.strip-item.drop-before::before {
  left: -0.3rem;
}

.strip-item.drop-after::after {
  right: -0.3rem;
}

/* The step buttons stay for keyboard and for anyone who cannot drag, shown
   on the chip pointed at or focused. */
.card-moves {
  position: absolute;
  top: 0.25rem;
  right: 0.25rem;
  display: flex;
  gap: 0.1rem;
  opacity: 0;
  transition: opacity 120ms var(--ease-out);
}

.strip-item:hover .card-moves,
.strip-item:focus-within .card-moves {
  opacity: 1;
}

.card-moves .chip-button:disabled {
  visibility: hidden;
}

/* Cards scrolled out of view fade at that edge. */
.strip.more-before {
  mask-image: linear-gradient(90deg, transparent, #000 2rem);
}

.strip.more-after {
  mask-image: linear-gradient(90deg, #000 calc(100% - 2rem), transparent);
}

.strip.more-before.more-after {
  mask-image: linear-gradient(
    90deg,
    transparent,
    #000 2rem,
    #000 calc(100% - 2rem),
    transparent
  );
}

/* ---------- Slides and the chosen one ---------- */

.workbench {
  display: grid;
  grid-template-columns: minmax(9rem, 12rem) minmax(0, 1fr);
  align-items: start;
  gap: 1rem;
}

.tiles {
  display: grid;
  gap: 0.9rem;
}

.group-label {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  margin: 0 0 0.4rem;
  font-size: 0.75rem;
  font-weight: 600;
  color: var(--text-muted);
}

.group-label .dot {
  width: 0.55rem;
  height: 0.55rem;
  border-radius: 2px;
  background: var(--band);
}

.tile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
  gap: 0.55rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A slide: its text as the projector fits it, over its section's band. */
.tile {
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
}

.tile:hover:not(:disabled) {
  background: #05050c;
  border-color: var(--border-strong);
}

.tile:active:not(:disabled) {
  transform: none;
}

.tile[aria-current='true'] {
  border-color: transparent;
  box-shadow: 0 0 0 2px var(--accent);
}

.tile-face {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  padding: 0.5rem 0.6rem;
  color: #fff;
  text-align: center;
}

.tile-band {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  min-width: 0;
  height: 1.3rem;
  padding: 0 0.45rem;
  font-size: 0.68rem;
  font-weight: 600;
  color: #fff;
  background: var(--band);
}

.tile-number {
  font-variant-numeric: tabular-nums;
}

.tile-theme {
  margin-left: auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}

.empty-tile {
  aspect-ratio: 16 / 9;
  place-items: center;
  border-style: dashed;
  background: transparent;
  color: var(--text-faint);
  font-size: 0.75rem;
}

/* The chosen slide, large and editable: its theme, alignment and box on
   top, the slide itself with its text box to drag, its text, then its
   section's own fields. */
.slide-editor {
  display: grid;
  gap: 0.6rem;
  min-width: 0;
}

.slide-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.slide-name {
  font-size: 0.85rem;
  font-weight: 600;
  margin-right: 0.3rem;
}

.slide-toolbar select {
  max-width: 11rem;
}

.slide-toolbar .segmented label {
  min-width: 0;
  padding: 0 0.55rem;
  font-size: var(--control-font);
}

.canvas {
  position: relative;
  border-radius: var(--radius-sm);
  overflow: hidden;
  box-shadow: 0 0 0 1px var(--border-strong);
}

.slide-text-field {
  display: grid;
  gap: 0.3rem;
}

.slide-text-field textarea {
  min-height: 4.5rem;
}

.section-details {
  display: grid;
  gap: 0.55rem;
  padding: 0.7rem 0.8rem;
}

.section-details summary {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-muted);
  cursor: pointer;
  list-style: none;
}

.section-details summary::-webkit-details-marker {
  display: none;
}

.section-details[open] .disclosure {
  rotate: 90deg;
}

.tile-own {
  margin-left: auto;
  padding: 0 0.3rem;
  border-radius: 3px;
  font-size: 0.6rem;
  background: rgb(0 0 0 / 0.3);
}

.tile-own + .tile-theme {
  margin-left: 0.3rem;
}

@container (max-width: 44rem) {
  .workbench {
    grid-template-columns: minmax(0, 1fr);
  }
}

.import-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem 0.75rem;
  margin-bottom: 1rem;
  padding: 0.6rem 0.8rem;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--surface);
  font-size: 0.85rem;
}

.import-note > p {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  margin: 0;
  color: var(--text-muted);
}

.import-note .set-aside,
.import-note .confirm {
  flex-basis: 100%;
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

.confirm {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin: 0;
  font-size: 0.8rem;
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

.confirm {
  padding: 0.55rem 0.6rem 0.55rem 0.8rem;
  border: 1px solid rgb(255 118 134 / 0.35);
  border-radius: var(--radius);
  background: var(--danger-soft);
  color: var(--text);
}

/* ---------- Versions ---------- */

.versions {
  display: grid;
  gap: 0.75rem;
}

.versions summary {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  flex-wrap: wrap;
  width: fit-content;
  cursor: pointer;
  list-style: none;
}

.versions summary::-webkit-details-marker {
  display: none;
}

.versions summary .muted {
  font-size: 0.8rem;
}

.versions-title {
  font-size: 0.95rem;
  font-weight: 600;
}

.disclosure {
  align-self: center;
  width: 0.9rem;
  height: 0.9rem;
  color: var(--text-muted);
  transition: transform 160ms var(--ease-out);
}

.versions[open] .disclosure {
  transform: rotate(90deg);
}

.versions-body {
  display: grid;
  gap: 0.5rem;
  margin-top: 0.75rem;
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
</style>
