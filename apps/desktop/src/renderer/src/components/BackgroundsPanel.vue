<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';

import { themeBackgroundValues } from '../../../shared/api/enums';
import { nearestColorName } from '../../../shared/color-names';
import type {
  BackgroundInput,
  BackgroundItem,
  MediaItem,
} from '../../../shared/ipc-contract';
import {
  BACKGROUND_KIND_LABELS,
  type BackgroundKind,
  type BackgroundLook,
  DEFAULT_THEME_LOOK,
  type Gradient,
  GRADIENT_LABELS,
  swatchStyle,
} from '../../../shared/theme-look';
import { messageOf } from '../errors';
import { matchesName } from '../name-search';
import { leave, useUnsavedChanges } from '../unsaved-changes';
import AppIcon from './AppIcon.vue';
import UnsentMark from './UnsentMark.vue';
import MediaPicker from './MediaPicker.vue';
import ThemePreview from './ThemePreview.vue';
import { vTooltip } from '../tooltip';

// The saved backgrounds: what is drawn under the slide text. A color, a
// bundled gradient, or a still image or looping video uploaded for it (the
// background owns its file: replacing or deleting it deletes the file).
// While live, the operator picks any of them.

const backgrounds = ref<BackgroundItem[]>([]);
/** The background being edited; null for a new one. */
const backgroundId = ref<string | null>(null);
const isEditing = ref(false);
const isSaving = ref(false);
const errorMessage = ref<string | null>(null);
// Said beside Save once saved; gone at the next change.
const isSaved = ref(false);

const KINDS: readonly BackgroundKind[] = [
  'solid',
  'gradient',
  'image',
  'video',
];
const GRADIENTS = themeBackgroundValues.filter(
  (value): value is Gradient => value !== 'solid',
);

interface BackgroundForm {
  name: string;
  kind: BackgroundKind;
  color: string;
  gradient: Gradient;
  mediaId: string | null;
}
const blank = (): BackgroundForm => ({
  name: '',
  kind: 'solid',
  color: '#000000',
  gradient: GRADIENTS[0]!,
  mediaId: null,
});
const form = reactive(blank());
watch(form, () => (isSaved.value = false), { deep: true });
const mediaItems = ref<MediaItem[]>([]);

/** The form as it was opened or last saved. */
const asSaved = ref('');
/** The background's file is being uploaded. */
const isUploading = ref(false);
useUnsavedChanges(
  () =>
    isEditing.value &&
    (isUploading.value || JSON.stringify(form) !== asSaved.value),
  'Leaving loses the changes to this background.',
);

const isMedia = computed(() => form.kind === 'image' || form.kind === 'video');
const chosenMedia = computed(
  () => mediaItems.value.find((item) => item.id === form.mediaId) ?? null,
);
// The preview draws the background as the projector will, under sample text.
const look = computed<BackgroundLook>(() => ({
  kind: form.kind,
  color: form.color,
  gradient: form.kind === 'gradient' ? form.gradient : null,
  videoUrl:
    form.kind === 'video' && chosenMedia.value?.kind === 'video'
      ? chosenMedia.value.url
      : null,
  imageUrl:
    form.kind === 'image' && chosenMedia.value?.kind === 'image'
      ? chosenMedia.value.url
      : null,
}));

// A new background names itself after what it shows (the color's name, the
// gradient's, the uploaded file's) until the operator types a name.
const isNameTyped = ref(false);
const uploadedName = ref<string | null>(null);
const suggestedName = computed(() => {
  switch (form.kind) {
    case 'solid':
      return nearestColorName(form.color) ?? '';
    case 'gradient':
      return GRADIENT_LABELS[form.gradient];
    default:
      return chosenMedia.value?.name ?? uploadedName.value ?? '';
  }
});
watch(suggestedName, (name) => {
  if (!isNameTyped.value) form.name = name.slice(0, 60);
});
function onNameInput(): void {
  // Emptied, it follows what the background shows again.
  isNameTyped.value = form.name.trim() !== '';
}

// A file uploaded in this form and not yet saved with the background. One
// that is never saved (replaced, or the form left) is deleted again, so no
// file lingers that no background shows.
let unsavedUpload: string | null = null;
function discardUnsavedUpload(): void {
  const mediaId = unsavedUpload;
  unsavedUpload = null;
  if (mediaId) void window.pakita.media.delete(mediaId).catch(() => undefined);
}
function onUploaded(media: { id: string; name: string }): void {
  discardUnsavedUpload();
  unsavedUpload = media.id;
  uploadedName.value = media.name;
}

function chooseKind(kind: BackgroundKind): void {
  // The picker goes with its kind, and with it the upload it was running.
  if (kind !== form.kind) isUploading.value = false;
  form.kind = kind;
  if (chosenMedia.value && chosenMedia.value.kind !== kind) {
    form.mediaId = null;
  }
}

async function load(): Promise<void> {
  [backgrounds.value, mediaItems.value] = await Promise.all([
    window.pakita.backgrounds.list(),
    window.pakita.media.list(),
  ]);
}

// Which background the form holds; bumped whenever another one is opened, so
// a save, delete or upload that finishes afterwards never retargets the form.
const opened = ref(0);

function startNew(): void {
  opened.value += 1;
  discardUnsavedUpload();
  isNameTyped.value = false;
  uploadedName.value = null;
  Object.assign(form, blank());
  form.name = suggestedName.value;
  asSaved.value = JSON.stringify(form);
  isUploading.value = false;
  backgroundId.value = null;
  isEditing.value = true;
  errorMessage.value = null;
}

function open(item: BackgroundItem): void {
  opened.value += 1;
  discardUnsavedUpload();
  // An existing background keeps the name it was given.
  isNameTyped.value = true;
  uploadedName.value = null;
  errorMessage.value = null;
  Object.assign(form, {
    name: item.name,
    kind: item.kind,
    color: item.color,
    gradient:
      item.gradient && item.gradient !== 'solid'
        ? item.gradient
        : GRADIENTS[0]!,
    mediaId: item.mediaId,
  });
  asSaved.value = JSON.stringify(form);
  isUploading.value = false;
  backgroundId.value = item.id;
  isEditing.value = true;
}

async function save(): Promise<void> {
  errorMessage.value = null;
  if (isMedia.value && !form.mediaId) {
    errorMessage.value = `Choose ${
      form.kind === 'image' ? 'an image' : 'a video'
    }, or another kind of background.`;
    return;
  }
  isSaving.value = true;
  const saving = opened.value;
  const formSaved = JSON.stringify(form);
  try {
    const input: BackgroundInput = {
      name: form.name.trim(),
      kind: form.kind,
      color: form.color,
      gradient: form.kind === 'gradient' ? form.gradient : null,
      mediaId: isMedia.value ? form.mediaId : null,
    };
    const upload = unsavedUpload;
    const saved = backgroundId.value
      ? await window.pakita.backgrounds.update(backgroundId.value, input)
      : await window.pakita.backgrounds.create(input);
    // Saved with it, the upload is the background's now; left out (another
    // kind chosen since), it is deleted.
    if (upload !== null && unsavedUpload === upload) {
      if (input.mediaId === upload) unsavedUpload = null;
      else discardUnsavedUpload();
    }
    if (saving === opened.value) {
      backgroundId.value = saved.id;
      asSaved.value = formSaved;
      isSaved.value = JSON.stringify(form) === formSaved;
    }
    await load();
  } catch (error) {
    if (saving === opened.value) errorMessage.value = messageOf(error);
  } finally {
    isSaving.value = false;
  }
}

async function remove(): Promise<void> {
  if (!backgroundId.value) return;
  errorMessage.value = null;
  const removing = opened.value;
  try {
    await window.pakita.backgrounds.delete(backgroundId.value);
    if (removing === opened.value) {
      isEditing.value = false;
      backgroundId.value = null;
    }
    await load();
  } catch (error) {
    if (removing === opened.value) errorMessage.value = messageOf(error);
  }
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  unsubscribe = window.pakita.sync.onContentChanged(() => void load());
  await load();
});
onUnmounted(() => {
  unsubscribe?.();
  discardUnsavedUpload();
});

// The list's search box: names containing what was typed, as songs search.
const search = ref('');
const shownBackgrounds = computed(() =>
  backgrounds.value.filter((entry) => matchesName(entry.name, search.value)),
);
</script>

<template>
  <div class="panel">
    <aside class="panel-list">
      <div class="panel-head">
        <h1>Backgrounds</h1>
        <span class="count">{{ backgrounds.length }}</span>
        <button
          v-tooltip="`New background`"
          class="ghost icon-only"
          data-testid="background-new"
          aria-label="New background"
          @click="leave(startNew)"
        >
          <AppIcon name="plus" />
        </button>
      </div>
      <div class="search-field">
        <AppIcon name="search" />
        <input
          v-model="search"
          type="search"
          placeholder="Search backgrounds"
          aria-label="Search backgrounds"
          data-testid="background-search"
        />
      </div>
      <ul class="list">
        <li v-for="item in shownBackgrounds" :key="item.id">
          <button
            class="list-item background-item"
            :aria-current="item.id === backgroundId ? 'true' : undefined"
            :data-testid="`background-${item.name}`"
            @click="leave(() => open(item))"
          >
            <span
              class="swatch"
              aria-hidden="true"
              :style="swatchStyle(item.look)"
            ></span>
            <span class="item-title">{{ item.name }}</span>
            <span class="badge">{{ BACKGROUND_KIND_LABELS[item.kind] }}</span>
            <UnsentMark :state="item.unsent" />
          </button>
        </li>
        <li v-if="backgrounds.length === 0" class="list-empty">
          No backgrounds yet: slides show on black.
        </li>
        <li v-else-if="shownBackgrounds.length === 0" class="list-empty">
          No background matches “{{ search.trim() }}”.
        </li>
      </ul>
    </aside>

    <main class="panel-content">
      <form v-if="isEditing" class="editor" @submit.prevent="save">
        <div class="page-head">
          <div class="titles">
            <h2>{{ form.name || 'New background' }}</h2>
          </div>
          <span
            v-if="isSaved"
            class="status-note"
            role="status"
            data-testid="background-saved"
          >
            <AppIcon name="check" />
            Background saved
          </span>
          <button
            v-if="backgroundId"
            type="button"
            class="ghost danger"
            @click="remove"
          >
            <AppIcon name="trash" />
            Delete
          </button>
          <button
            class="primary"
            type="submit"
            :disabled="isSaving"
            data-testid="background-save"
          >
            <AppIcon name="check" />
            {{ isSaving ? 'Saving…' : 'Save background' }}
          </button>
        </div>

        <div class="layout">
          <div class="stage">
            <ThemePreview
              :look="DEFAULT_THEME_LOOK"
              :background="look"
              :poster-url="isMedia ? (chosenMedia?.posterUrl ?? null) : null"
              test-id="background-preview"
            />
            <p class="faint">
              Drawn under the slide text. While live, pick it in the live column
              in Show.
            </p>
          </div>

          <div class="sheet field-grid">
            <label class="wide">
              Name
              <input
                v-model="form.name"
                required
                maxlength="60"
                data-testid="background-name"
                @input="onNameInput"
              />
            </label>
            <fieldset class="wide kind">
              <legend>Kind</legend>
              <div class="segmented" data-testid="background-kind">
                <label
                  v-for="kind in KINDS"
                  :key="kind"
                  :class="{ chosen: form.kind === kind }"
                >
                  <input
                    type="radio"
                    name="background-kind"
                    :value="kind"
                    :checked="form.kind === kind"
                    :data-testid="`background-kind-${kind}`"
                    @change="chooseKind(kind)"
                  />
                  {{ BACKGROUND_KIND_LABELS[kind] }}
                </label>
              </div>
            </fieldset>
            <label v-if="form.kind === 'gradient'" class="wide">
              Gradient
              <select v-model="form.gradient" data-testid="background-gradient">
                <option
                  v-for="gradient in GRADIENTS"
                  :key="gradient"
                  :value="gradient"
                >
                  {{ GRADIENT_LABELS[gradient] }}
                </option>
              </select>
            </label>
            <div
              v-if="form.kind === 'image' || form.kind === 'video'"
              class="wide"
            >
              <!-- One picker per background and kind: an upload still
                   running when another is opened never lands in it. -->
              <MediaPicker
                :key="`${opened}-${form.kind}`"
                v-model="form.mediaId"
                :kind="form.kind"
                @changed="mediaItems = $event"
                @uploaded="onUploaded"
                @busy="isUploading = $event"
              />
            </div>
            <label v-if="form.kind !== 'gradient'" class="wide">
              {{
                form.kind === 'solid'
                  ? 'Color'
                  : 'Color shown until this laptop has the ' + form.kind
              }}
              <input
                v-model="form.color"
                type="color"
                data-testid="background-colour"
              />
            </label>
          </div>
        </div>
      </form>
      <div v-else class="empty">
        <span class="empty-mark"><AppIcon name="image" /></span>
        <p>
          A background is drawn under the slide text: a color, a gradient, an
          image or a video. Choose one, or create one.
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
.background-item .item-title {
  flex: 1;
}

.swatch {
  width: 1.45rem;
  height: 0.85rem;
  flex: none;
  border-radius: 3px;
  border: 1px solid var(--border-strong);
  background-size: cover;
  background-position: center;
}

.panel-content {
  container-type: inline-size;
}

.layout {
  display: grid;
  gap: 1.25rem;
  max-width: 48rem;
}

.stage {
  display: grid;
  gap: 0.5rem;
}

.stage p {
  font-size: 0.75rem;
}

.stage :deep(.preview) {
  box-shadow: var(--shadow);
}

@container (min-width: 58rem) {
  .layout {
    max-width: none;
    grid-template-columns: minmax(0, 1.35fr) minmax(19rem, 1fr);
    align-items: start;
  }

  .stage {
    position: sticky;
    top: 0;
  }
}

.kind {
  margin: 0;
  padding: 0;
  border: 0;
  display: grid;
  gap: 0.4rem;
}

.kind legend {
  padding: 0;
  margin-bottom: 0.4rem;
  font-size: 0.78rem;
  font-weight: 500;
  color: var(--text-muted);
}

.error {
  margin-top: 1rem;
}
</style>
