<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';

import { themeFontValues } from '../../../shared/api/enums';
import type {
  BackgroundItem,
  SyncStatus,
  ThemeInput,
  ThemeSummary,
} from '../../../shared/ipc-contract';
import {
  BLACK_BACKGROUND,
  DEFAULT_THEME_LOOK,
  FONT_LABELS,
  FULL_SCREEN_TEXT_BOX,
  type ThemeTextBox,
} from '../../../shared/theme-look';
import { messageOf } from '../errors';
import { matchesName } from '../name-search';
import AppIcon from './AppIcon.vue';
import TextBoxEditor from './TextBoxEditor.vue';
import ThemePreview from './ThemePreview.vue';
import { vTooltip } from '../tooltip';

// A theme is how slide text looks: colour, font, size, alignment and the box
// it is fitted into. What is drawn under it is a saved background (the
// Backgrounds tab); a theme names the one it shows by default.

const themes = ref<ThemeSummary[]>([]);
const backgrounds = ref<BackgroundItem[]>([]);
/** The theme being edited; null for a new one. */
const themeId = ref<string | null>(null);
const isEditing = ref(false);
const isSaving = ref(false);
const errorMessage = ref<string | null>(null);
// Said beside Save once the theme is saved; gone at the next change, so it
// never claims unsaved edits are saved.
const isSaved = ref(false);

type ThemeForm = ThemeInput & {
  defaultBackgroundId: string | null;
  textBox: ThemeTextBox;
};
const blank = (): ThemeForm => ({
  name: '',
  textColor: DEFAULT_THEME_LOOK.textColor,
  font: DEFAULT_THEME_LOOK.font,
  textScale: DEFAULT_THEME_LOOK.textScale,
  textAlign: DEFAULT_THEME_LOOK.textAlign,
  textBox: { ...FULL_SCREEN_TEXT_BOX },
  defaultBackgroundId: null,
  isDefault: false,
});
const form = reactive(blank());
watch(form, () => (isSaved.value = false), { deep: true });

// The preview draws the theme over its default background, as the projector
// will when the theme is presented.
const look = computed(() => ({ ...form }));
const previewBackground = computed(
  () =>
    backgrounds.value.find(
      (background) => background.id === form.defaultBackgroundId,
    )?.look ?? BLACK_BACKGROUND,
);

async function loadThemes(): Promise<void> {
  [themes.value, backgrounds.value] = await Promise.all([
    window.pakita.themes.list(),
    window.pakita.backgrounds.list(),
  ]);
}

function startNew(): void {
  Object.assign(form, blank());
  themeId.value = null;
  isEditing.value = true;
  errorMessage.value = null;
}

async function open(id: string): Promise<void> {
  errorMessage.value = null;
  const theme = await window.pakita.themes.get(id);
  if (!theme) return;
  Object.assign(form, {
    name: theme.name,
    textColor: theme.textColor,
    font: theme.font,
    textScale: theme.textScale,
    textAlign: theme.textAlign,
    textBox: { ...theme.textBox },
    defaultBackgroundId: theme.defaultBackgroundId,
    isDefault: theme.isDefault,
  });
  themeId.value = id;
  isEditing.value = true;
}

async function save(): Promise<void> {
  errorMessage.value = null;
  isSaving.value = true;
  try {
    const input = {
      ...form,
      name: form.name.trim(),
      // A plain copy: IPC cannot clone the form's reactive proxy.
      textBox: { ...form.textBox },
    };
    const saved = themeId.value
      ? await window.pakita.themes.update(themeId.value, input)
      : await window.pakita.themes.create(input);
    themeId.value = saved.id;
    isSaved.value = true;
    await loadThemes();
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isSaving.value = false;
  }
}

async function remove(): Promise<void> {
  if (!themeId.value) return;
  errorMessage.value = null;
  try {
    await window.pakita.themes.delete(themeId.value);
    isEditing.value = false;
    themeId.value = null;
    await loadThemes();
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  unsubscribe = window.pakita.sync.onStatus((status: SyncStatus) => {
    if (status.state === 'idle') void loadThemes();
  });
  await loadThemes();
});
onUnmounted(() => unsubscribe?.());

// The list's search box: names containing what was typed, as songs search.
const search = ref('');
const shownThemes = computed(() =>
  themes.value.filter((entry) => matchesName(entry.name, search.value)),
);
</script>

<template>
  <div class="panel">
    <aside class="panel-list">
      <div class="panel-head">
        <h1>Themes</h1>
        <span class="count">{{ themes.length }}</span>
        <button
          v-tooltip="`New theme`"
          class="ghost icon-only"
          data-testid="theme-new"
          aria-label="New theme"
          @click="startNew"
        >
          <AppIcon name="plus" />
        </button>
      </div>
      <div class="search-field">
        <AppIcon name="search" />
        <input
          v-model="search"
          type="search"
          placeholder="Search themes"
          aria-label="Search themes"
          data-testid="theme-search"
        />
      </div>
      <ul class="list">
        <li v-for="theme in shownThemes" :key="theme.id">
          <button
            class="list-item theme-item"
            :aria-current="theme.id === themeId ? 'true' : undefined"
            :data-testid="`theme-${theme.name}`"
            @click="open(theme.id)"
          >
            <span class="item-title">{{ theme.name }}</span>
            <span v-if="theme.isDefault" class="badge">
              <AppIcon name="star" />
              <span class="visually-hidden">(</span>default<span
                class="visually-hidden"
                >)</span
              >
            </span>
          </button>
        </li>
        <li v-if="themes.length === 0" class="list-empty">
          No themes yet: slides are white on black.
        </li>
        <li v-else-if="shownThemes.length === 0" class="list-empty">
          No theme matches “{{ search.trim() }}”.
        </li>
      </ul>
    </aside>

    <main class="panel-content">
      <form v-if="isEditing" class="editor" @submit.prevent="save">
        <div class="page-head">
          <div class="titles">
            <h2>{{ form.name || 'New theme' }}</h2>
          </div>
          <span
            v-if="isSaved"
            class="status-note"
            role="status"
            data-testid="theme-saved"
          >
            <AppIcon name="check" />
            Theme saved
          </span>
          <button
            v-if="themeId"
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
            data-testid="theme-save"
          >
            <AppIcon name="check" />
            {{ isSaving ? 'Saving…' : 'Save theme' }}
          </button>
        </div>

        <div class="layout">
          <div class="stage">
            <div class="preview-edit">
              <ThemePreview :look="look" :background="previewBackground" />
              <TextBoxEditor v-model="form.textBox" />
            </div>
            <p class="faint">
              A sample slide, as it would look on the projector. Drag the box to
              place the text, or its edges to resize it.
            </p>
          </div>

          <div class="sheet field-grid">
            <label class="wide">
              Name
              <input
                v-model="form.name"
                required
                maxlength="60"
                data-testid="theme-name"
              />
            </label>
            <label class="wide">
              Default background
              <select
                v-model="form.defaultBackgroundId"
                data-testid="theme-default-background"
              >
                <option :value="null">Black (none)</option>
                <option
                  v-for="background in backgrounds"
                  :key="background.id"
                  :value="background.id"
                >
                  {{ background.name }}
                </option>
              </select>
              <span class="field-help">
                Shown under the text when the theme is presented. While live,
                any saved background can be chosen instead.
              </span>
            </label>
            <label>
              Font
              <select v-model="form.font" data-testid="theme-font">
                <option
                  v-for="font in themeFontValues"
                  :key="font"
                  :value="font"
                >
                  {{ FONT_LABELS[font] }}
                </option>
              </select>
            </label>
            <label>
              Text colour
              <input
                v-model="form.textColor"
                type="color"
                data-testid="theme-text-colour"
              />
            </label>
            <label>
              Alignment
              <select v-model="form.textAlign">
                <option value="center">Centred</option>
                <option value="left">Left</option>
              </select>
            </label>
            <label>
              Text position
              <select
                v-model="form.textBox.verticalAlign"
                data-testid="theme-text-position"
              >
                <option value="top">Top of the box</option>
                <option value="middle">Middle of the box</option>
                <option value="bottom">Bottom of the box</option>
              </select>
            </label>
            <div class="reset-box">
              <button
                type="button"
                class="ghost size-sm"
                data-testid="theme-text-box-reset"
                @click="form.textBox = { ...FULL_SCREEN_TEXT_BOX }"
              >
                <AppIcon name="monitor" />
                Full screen
              </button>
            </div>
            <label>
              <span class="scale-label">
                Text size <span class="value">{{ form.textScale }}%</span>
              </span>
              <input
                v-model.number="form.textScale"
                type="range"
                min="50"
                max="200"
                step="5"
              />
            </label>
            <label class="inline wide check">
              <input
                v-model="form.isDefault"
                type="checkbox"
                data-testid="theme-default"
              />
              The church’s default theme
            </label>
          </div>
        </div>
      </form>
      <div v-else class="empty">
        <span class="empty-mark"><AppIcon name="themes" /></span>
        <p>
          A theme sets how slides look on the projector. Choose one, or create
          one.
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
.theme-item .item-title {
  flex: 1;
}

.badge .icon {
  width: 0.7rem;
  height: 0.7rem;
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

/* The text box editor lies over the preview, matching its frame. */
.preview-edit {
  position: relative;
}

.reset-box {
  display: flex;
  align-items: end;
}

/* Room for both: the preview stays in view beside the settings. */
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

.scale-label {
  display: flex;
  justify-content: space-between;
}

.value {
  font-variant-numeric: tabular-nums;
  color: var(--text);
}

.check {
  padding-top: 0.25rem;
}

.error {
  margin-top: 1rem;
}
</style>
