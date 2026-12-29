<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue';

import type {
  DefaultStyle,
  DefaultStyleInput,
  DefaultStyleKind,
  DefaultStyles,
} from '../../../shared/ipc-contract';
import type { SlideStyle } from '../../../shared/slides';
import { BLACK_BACKGROUND, lookOf } from '../../../shared/theme-look';
import { messageOf } from '../errors';
import AppIcon from './AppIcon.vue';
import StyleBar from './StyleBar.vue';
import TextBoxEditor from './TextBoxEditor.vue';
import ThemePreview from './ThemePreview.vue';

// The church's two default styles: how song slides and Bible passages look
// wherever a slide sets nothing of its own. Each is edited as a slide is, on
// a large sample slide (on black, as every presentation starts: the
// background is chosen live) with the same format bar the song editor uses.

const KINDS: ReadonlyArray<{
  kind: DefaultStyleKind;
  name: string;
  icon: 'songs' | 'bible';
  sample: string;
  caption?: string;
}> = [
  {
    kind: 'song',
    name: 'Songs',
    icon: 'songs',
    sample: 'Amazing grace! How sweet the sound\nThat saved a wretch like me!',
  },
  {
    kind: 'bible',
    name: 'Bible',
    icon: 'bible',
    sample:
      '16 For God so loved the world, that he gave his one and only Son, that whoever believes in him should not perish, but have eternal life.',
    caption: 'John 3:16 · World English Bible',
  },
];

const styles = ref<DefaultStyles | null>(null);
const kind = ref<DefaultStyleKind>('song');
const shown = computed(
  () => KINDS.find((entry) => entry.kind === kind.value) ?? KINDS[0]!,
);

/** The style being edited, as it will be saved. */
const form = reactive<DefaultStyleInput>({
  textColor: '#ffffff',
  font: 'sans',
  textScale: 100,
  textAlign: 'center',
  textBox: { left: 5, top: 5, width: 90, height: 90, verticalAlign: 'middle' },
});
const isDirty = ref(false);
const isSaving = ref(false);
const errorMessage = ref<string | null>(null);
// Said beside Save once saved; gone at the next change, so it never claims
// unsaved edits are saved.
const isSaved = ref(false);

function fill(style: DefaultStyle): void {
  Object.assign(form, {
    textColor: style.textColor,
    font: style.font,
    textScale: style.textScale,
    textAlign: style.textAlign,
    textBox: { ...style.textBox },
  });
  isDirty.value = false;
}

function isShown({ textBox: box, ...style }: DefaultStyle): boolean {
  return (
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
  styles.value = await window.pakita.defaultStyles.get();
  // A change synchronised from elsewhere never replaces unsaved edits, and
  // the same style coming back leaves "Saved" standing.
  const style = styles.value[kind.value];
  if (!isDirty.value && !isShown(style)) fill(style);
}

// Unsaved changes to a style, kept while the operator looks at the other
// one: switching between Songs and Bible never throws edits away.
const drafts: Partial<Record<DefaultStyleKind, DefaultStyleInput>> = {};

function choose(next: DefaultStyleKind): void {
  if (next === kind.value) return;
  if (isDirty.value) {
    drafts[kind.value] = { ...form, textBox: { ...form.textBox } };
  } else {
    delete drafts[kind.value];
  }
  kind.value = next;
  isSaved.value = false;
  errorMessage.value = null;
  const draft = drafts[next];
  if (draft) {
    // The form's watcher marks it changed, as it was when left.
    Object.assign(form, { ...draft, textBox: { ...draft.textBox } });
  } else if (styles.value) {
    fill(styles.value[next]);
  }
}

const look = computed(() =>
  lookOf({ ...form, workspaceId: '', kind: kind.value, syncVersion: 0 }),
);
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

async function save(): Promise<void> {
  errorMessage.value = null;
  isSaving.value = true;
  try {
    const saved = await window.pakita.defaultStyles.save(kind.value, {
      // A plain copy: IPC cannot clone the form's reactive proxy.
      ...form,
      textBox: { ...form.textBox },
    });
    isDirty.value = false;
    await load();
    fill(saved);
    isSaved.value = true;
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isSaving.value = false;
  }
}

function revert(): void {
  if (styles.value) fill(styles.value[kind.value]);
  isSaved.value = false;
}

let unsubscribe: (() => void) | null = null;
onMounted(async () => {
  unsubscribe = window.pakita.sync.onContentChanged(() => void load());
  await load();
});
onUnmounted(() => unsubscribe?.());
</script>

<template>
  <div class="panel">
    <aside class="panel-list">
      <div class="panel-head">
        <h1>Styles</h1>
      </div>
      <ul class="list">
        <li v-for="entry in KINDS" :key="entry.kind">
          <button
            class="list-item"
            :aria-current="entry.kind === kind ? 'true' : undefined"
            :data-testid="`style-${entry.kind}`"
            @click="choose(entry.kind)"
          >
            <AppIcon :name="entry.icon" />
            <span class="item-title">{{ entry.name }}</span>
          </button>
        </li>
      </ul>
    </aside>

    <main class="panel-content">
      <form class="editor" @submit.prevent="save">
        <div class="page-head">
          <div class="titles">
            <h2>{{ shown.name }}</h2>
            <p class="muted">
              How every {{ kind === 'song' ? 'song slide' : 'Bible passage' }}
              looks, unless
              {{ kind === 'song' ? 'the slide sets its own' : 'it is styled' }}.
            </p>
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
            class="primary"
            type="submit"
            :disabled="isSaving || !isDirty"
            data-testid="style-save"
          >
            <AppIcon name="check" />
            {{ isSaving ? 'Saving…' : 'Save' }}
          </button>
        </div>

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
              :text="shown.sample"
              :caption="shown.caption"
            />
            <TextBoxEditor v-model="textBox" test-id="style-text-box" />
          </div>
          <p class="faint">
            A sample slide, as the projector draws it. Drag the box to place the
            text, or an edge to resize it.
          </p>
        </div>
      </form>
      <p v-if="errorMessage" class="error" role="alert">
        <AppIcon name="alert" />
        <span>{{ errorMessage }}</span>
      </p>
    </main>
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  gap: 0.9rem;
  max-width: 64rem;
}

.titles p {
  margin: 0.2rem 0 0;
  font-size: 0.8rem;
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

.error {
  margin-top: 1rem;
}
</style>
