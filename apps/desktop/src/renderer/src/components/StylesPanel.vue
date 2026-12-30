<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';

import type { StyleInput, StyleItem } from '../../../shared/ipc-contract';
import type { SlideStyle } from '../../../shared/slides';
import {
  BLACK_BACKGROUND,
  DEFAULT_THEME_LOOK,
  lookOf,
} from '../../../shared/theme-look';
import { messageOf } from '../errors';
import { matchesName } from '../name-search';
import { vTooltip } from '../tooltip';
import { useUnsavedChanges } from '../unsaved-changes';
import AppIcon from './AppIcon.vue';
import StyleBar from './StyleBar.vue';
import TextBoxEditor from './TextBoxEditor.vue';
import ThemePreview from './ThemePreview.vue';
import UnsentMark from './UnsentMark.vue';

// The church's styles: named looks any song may use, one of them the default
// for songs and one (maybe the same) for the Bible. Each is edited as a slide
// is, on a large sample slide (on black, as every presentation starts: the
// background is chosen live) with the same format bar the song editor uses.

type Kind = 'song' | 'bible';
const KINDS: ReadonlyArray<{
  kind: Kind;
  flag: 'isSongDefault' | 'isBibleDefault';
  /** What the default is for, in a sentence. */
  what: string;
  badge: string;
  sampleName: string;
  sample: string;
  caption?: string;
}> = [
  {
    kind: 'song',
    flag: 'isSongDefault',
    what: 'songs',
    badge: 'Songs',
    sampleName: 'Song',
    sample: 'Amazing grace! How sweet the sound\nThat saved a wretch like me!',
  },
  {
    kind: 'bible',
    flag: 'isBibleDefault',
    what: 'the Bible',
    badge: 'Bible',
    sampleName: 'Bible',
    sample:
      '16 For God so loved the world, that he gave his one and only Son, that whoever believes in him should not perish, but have eternal life.',
    caption: 'John 3:16 · World English Bible',
  },
];

const styles = ref<StyleItem[]>([]);
/** The style being edited; null for a new one, not saved yet. */
const styleId = ref<string | null>(null);
const isEditing = ref(false);
/** The style being edited, as it was last saved. */
const stored = computed(
  () => styles.value.find((style) => style.id === styleId.value) ?? null,
);
/** Which kind of slide the sample shows. */
const sampleKind = ref<Kind>('song');
const sample = computed(
  () => KINDS.find((entry) => entry.kind === sampleKind.value) ?? KINDS[0]!,
);

/** What this page edits; a default is chosen on its own, never by saving. */
type StyleSettings = Omit<StyleInput, 'isSongDefault' | 'isBibleDefault'>;

const blank = (): StyleSettings => ({
  name: '',
  ...DEFAULT_THEME_LOOK,
  textBox: { ...DEFAULT_THEME_LOOK.textBox },
});
/** The style being edited, as it will be saved. */
const form = reactive<StyleSettings>(blank());
const isDirty = ref(false);
const isSaving = ref(false);
const errorMessage = ref<string | null>(null);
// Said beside Save once saved; gone at the next change, so it never claims
// unsaved edits are saved.
const isSaved = ref(false);
/** Deleting a style songs use is asked about first. */
const isConfirmingDelete = ref(false);

/** A style's own settings, as a plain copy (IPC cannot clone a proxy). */
const settingsOf = (style: StyleSettings): StyleSettings => ({
  name: style.name,
  textColor: style.textColor,
  font: style.font,
  textScale: style.textScale,
  textAlign: style.textAlign,
  textBox: { ...style.textBox },
});

function fill(style: StyleSettings): void {
  Object.assign(form, settingsOf(style));
  isDirty.value = false;
}

function isShown({ textBox: box, ...style }: StyleSettings): boolean {
  return (
    form.name === style.name &&
    form.textColor === style.textColor &&
    form.font === style.font &&
    form.textScale === style.textScale &&
    form.textAlign === style.textAlign &&
    form.textBox.left === box.left &&
    form.textBox.top === box.top &&
    form.textBox.width === box.width &&
    form.textBox.height === box.height &&
    form.textBox.verticalAlign === box.verticalAlign
  );
}

async function load(): Promise<void> {
  styles.value = await window.pakita.styles.list();
  // Edits to a style deleted elsewhere can no longer be reached or saved.
  for (const id of drafts.keys()) {
    if (id && !styles.value.some((style) => style.id === id)) drafts.delete(id);
  }
  if (!isEditing.value || isDirty.value || styleId.value === null) return;
  // A change synchronised from elsewhere never replaces unsaved edits, and
  // the same style coming back leaves "Saved" standing.
  if (stored.value === null) isEditing.value = false;
  else if (!isShown(stored.value)) fill(stored.value);
}

// Unsaved changes to a style, kept while the operator looks at another one:
// moving between styles never throws edits away. A new style's are under ''.
const drafts = reactive(new Map<string, StyleSettings>());
useUnsavedChanges(
  () => (isEditing.value && isDirty.value) || drafts.size > 0,
  'Leaving loses the changes to your styles.',
);
// Bumped whenever another style is opened, so a save or delete that finishes
// afterwards never retargets the form.
let opened = 0;

function open(id: string | null): void {
  if (isEditing.value) {
    if (id === styleId.value) return;
    const key = styleId.value ?? '';
    if (isDirty.value) drafts.set(key, settingsOf(form));
  }
  opened += 1;
  styleId.value = id;
  isEditing.value = true;
  isSaved.value = false;
  isConfirmingDelete.value = false;
  errorMessage.value = null;
  fill(stored.value ?? blank());
  const draft = drafts.get(id ?? '');
  if (draft) {
    drafts.delete(id ?? '');
    // The form's watcher marks it changed, as it was when left.
    Object.assign(form, settingsOf(draft));
  }
}

const look = computed(() => lookOf(form));
/** The format bar's view of the form: every setting set. */
const chosen = computed<SlideStyle>(() => ({
  font: form.font,
  textScale: form.textScale,
  textColor: form.textColor,
  textAlign: form.textAlign,
  textBox: form.textBox,
}));

function change(fields: Partial<Record<keyof SlideStyle, unknown>>): void {
  for (const [field, value] of Object.entries(fields)) {
    if (value !== undefined) Object.assign(form, { [field]: value });
  }
}
const textBox = computed({
  get: () => form.textBox,
  set: (box) => (form.textBox = box),
});
watch(
  form,
  () => {
    isDirty.value = true;
    isSaved.value = false;
  },
  { deep: true, flush: 'sync' },
);

/** Runs a change to the open style; its failure is said on this page. */
async function run(action: () => Promise<void>): Promise<void> {
  errorMessage.value = null;
  isSaving.value = true;
  const running = opened;
  try {
    await action();
  } catch (error) {
    if (running === opened) errorMessage.value = messageOf(error);
  } finally {
    isSaving.value = false;
  }
}

function save(): Promise<void> {
  return run(async () => {
    const saving = opened;
    const id = styleId.value;
    const input = settingsOf(form);
    const saved = id
      ? await window.pakita.styles.update(id, input)
      : await window.pakita.styles.create(input);
    if (saving === opened) {
      styleId.value = saved.id;
      // Unless it was changed again while saving.
      if (isShown(input)) {
        fill(saved);
        isSaved.value = true;
      }
    } else {
      drafts.delete(id ?? '');
    }
    await load();
  });
}

function revert(): void {
  if (stored.value) fill(stored.value);
  else isEditing.value = false;
  drafts.delete(styleId.value ?? '');
  isSaved.value = false;
}

/** A new style that looks as this one does now, unsaved changes included. */
function duplicate(): Promise<void> {
  return run(async () => {
    const from = opened;
    const suffix = ' copy';
    const copy = await window.pakita.styles.create({
      ...settingsOf(form),
      name: `${form.name.trim().slice(0, 60 - suffix.length)}${suffix}`,
    });
    await load();
    if (from === opened) open(copy.id);
  });
}

/** As saved: edits still on the page are not saved by choosing a default. */
function makeDefault(flag: 'isSongDefault' | 'isBibleDefault'): Promise<void> {
  return run(async () => {
    const style = stored.value;
    if (!style) return;
    await window.pakita.styles.update(style.id, {
      ...settingsOf(style),
      [flag]: true,
    });
    await load();
  });
}

const songsText = (count: number) =>
  `${count} ${count === 1 ? 'song' : 'songs'}`;
const defaultsOf = (style: StyleItem) =>
  KINDS.filter((entry) => style[entry.flag]);
/** Why the open style cannot be deleted; null when it can. */
const deleteProblem = computed(() => {
  const defaults = stored.value ? defaultsOf(stored.value) : [];
  return defaults.length === 0
    ? null
    : `It is the default for ${defaults.map((entry) => entry.what).join(' and ')}: make another style the default first`;
});

function remove(): Promise<void> {
  if (!isConfirmingDelete.value && stored.value?.songCount) {
    isConfirmingDelete.value = true;
    return Promise.resolve();
  }
  isConfirmingDelete.value = false;
  return run(async () => {
    const removing = opened;
    const id = styleId.value;
    if (!id) return;
    await window.pakita.styles.delete(id);
    drafts.delete(id);
    if (removing === opened) isEditing.value = false;
    await load();
  });
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  unsubscribe = window.pakita.sync.onContentChanged(() => void load());
  await load();
  const first =
    styles.value.find((style) => style.isSongDefault) ?? styles.value[0];
  if (first && !isEditing.value) open(first.id);
});
onUnmounted(() => unsubscribe?.());

// The list's search box: names containing what was typed, as songs search.
const search = ref('');
const shownStyles = computed(() =>
  styles.value.filter((style) => matchesName(style.name, search.value)),
);
</script>

<template>
  <div class="panel">
    <aside class="panel-list">
      <div class="panel-head">
        <h1>Styles</h1>
        <span class="count">{{ styles.length }}</span>
        <button
          v-tooltip="'New style'"
          class="ghost icon-only"
          data-testid="style-new"
          aria-label="New style"
          @click="open(null)"
        >
          <AppIcon name="plus" />
        </button>
      </div>
      <div class="search-field">
        <AppIcon name="search" />
        <input
          v-model="search"
          type="search"
          placeholder="Search styles"
          aria-label="Search styles"
          data-testid="style-search"
        />
      </div>
      <ul class="list">
        <li v-for="style in shownStyles" :key="style.id">
          <button
            class="list-item style-item"
            :aria-current="
              isEditing && style.id === styleId ? 'true' : undefined
            "
            :data-testid="`style-item-${style.name}`"
            @click="open(style.id)"
          >
            <span class="item-title">{{ style.name }}</span>
            <span
              v-for="entry in defaultsOf(style)"
              :key="entry.kind"
              v-tooltip="`The default for ${entry.what}`"
              class="badge"
            >
              {{ entry.badge }}
            </span>
            <UnsentMark :state="style.unsent" />
          </button>
        </li>
        <li v-if="styles.length === 0" class="list-empty">
          No styles on this laptop yet: slides show white text on black.
        </li>
        <li v-else-if="shownStyles.length === 0" class="list-empty">
          No style matches “{{ search.trim() }}”.
        </li>
      </ul>
    </aside>

    <main class="panel-content">
      <form v-if="isEditing" class="editor" @submit.prevent="save">
        <div class="page-head">
          <div class="titles">
            <input
              v-model="form.name"
              class="editable title style-name"
              placeholder="Name the style"
              aria-label="Style name"
              required
              maxlength="60"
              data-testid="style-name"
            />
          </div>
          <span
            v-if="isSaved"
            class="status-note"
            role="status"
            data-testid="style-saved"
          >
            <AppIcon name="check" />
            Saved
          </span>
          <button
            v-if="isDirty"
            type="button"
            class="ghost"
            data-testid="style-revert"
            @click="revert"
          >
            Undo changes
          </button>
          <button
            v-if="stored"
            type="button"
            class="ghost"
            :disabled="isSaving || !form.name.trim()"
            data-testid="style-duplicate"
            @click="duplicate"
          >
            <AppIcon name="copy" />
            Duplicate
          </button>
          <button
            v-if="stored"
            v-tooltip="deleteProblem ?? 'Delete this style'"
            type="button"
            class="ghost danger"
            :disabled="isSaving || deleteProblem !== null"
            data-testid="style-delete"
            @click="remove"
          >
            <AppIcon name="trash" />
            Delete
          </button>
          <button
            class="primary"
            type="submit"
            :disabled="isSaving || !isDirty || !form.name.trim()"
            data-testid="style-save"
          >
            <AppIcon name="check" />
            {{ isSaving ? 'Saving…' : 'Save' }}
          </button>
        </div>

        <div
          v-if="isConfirmingDelete && stored"
          class="confirm"
          role="alert"
          data-testid="style-delete-question"
        >
          <span class="grow">
            {{ songsText(stored.songCount) }}
            {{ stored.songCount === 1 ? 'uses' : 'use' }} this style, and will
            look like the default for songs instead.
          </span>
          <button
            type="button"
            class="size-sm"
            @click="isConfirmingDelete = false"
          >
            Keep it
          </button>
          <button
            type="button"
            class="size-sm danger"
            data-testid="style-delete-confirm"
            @click="remove"
          >
            Delete the style
          </button>
        </div>

        <div v-if="stored" class="uses" data-testid="style-uses">
          <template v-for="entry in KINDS" :key="entry.kind">
            <span v-if="stored[entry.flag]" class="use">
              <AppIcon name="check" />
              Default for {{ entry.what }}
            </span>
            <button
              v-else
              type="button"
              class="size-sm"
              :disabled="isSaving"
              :data-testid="`style-make-default-${entry.kind}`"
              @click="makeDefault(entry.flag)"
            >
              Make default for {{ entry.what }}
            </button>
          </template>
          <span class="muted">
            {{
              stored.songCount === 0
                ? 'No song has chosen it'
                : `Chosen for ${songsText(stored.songCount)}`
            }}
          </span>
        </div>
        <p v-else class="muted uses">
          Save it, then choose it for a song in the song editor, or make it a
          default here.
        </p>

        <StyleBar
          :look="look"
          :chosen="chosen"
          :base="null"
          test-id="style"
          @change="change"
        />

        <div class="stage">
          <div class="preview-edit">
            <ThemePreview
              :look="look"
              :background="BLACK_BACKGROUND"
              :text="sample.sample"
              :caption="sample.caption"
            />
            <TextBoxEditor v-model="textBox" test-id="style-text-box" />
          </div>
          <div class="stage-foot">
            <p class="faint">
              A sample slide, as the projector draws it. Drag the box to place
              the text, or an edge to resize it.
            </p>
            <div class="segmented" role="radiogroup" aria-label="Sample">
              <label
                v-for="entry in KINDS"
                :key="entry.kind"
                :class="{ chosen: sampleKind === entry.kind }"
              >
                <input
                  v-model="sampleKind"
                  type="radio"
                  name="style-sample"
                  :value="entry.kind"
                  :data-testid="`style-sample-${entry.kind}`"
                />
                {{ entry.sampleName }}
              </label>
            </div>
          </div>
        </div>
      </form>
      <div v-else class="empty">
        <span class="empty-mark"><AppIcon name="themes" /></span>
        <p>
          A style is how slides look: the font, size, color and place of the
          text. Choose one, or create one.
        </p>
      </div>
      <p v-if="errorMessage" class="error" role="alert">
        <AppIcon name="alert" />
        <span>{{ errorMessage }}</span>
      </p>
    </main>
  </div>
</template>

<style scoped>
.style-item .item-title {
  flex: 1;
}

.editor {
  display: grid;
  gap: 0.9rem;
  max-width: 64rem;
}

.titles {
  flex: 1;
  min-width: 0;
}

.style-name {
  width: 100%;
}

.uses {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem 0.9rem;
  margin: 0;
  font-size: 0.8rem;
}

.use {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.stage {
  display: grid;
  gap: 0.5rem;
}

.stage-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}

.stage p {
  font-size: 0.75rem;
}

.stage :deep(.preview) {
  box-shadow: var(--shadow);
}

/* The text box editor lies over the preview, matching its frame. */
.preview-edit {
  position: relative;
}

.error {
  margin-top: 1rem;
}
</style>
