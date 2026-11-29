<script setup lang="ts">
import { computed } from 'vue';

import { themeFontValues } from '../../../shared/api/enums';
import type { BackgroundItem } from '../../../shared/ipc-contract';
import {
  BLACK_SLIDE_BACKGROUND,
  type SlideStyle,
} from '../../../shared/slides';
import {
  FONT_LABELS,
  type ThemeLook,
  type ThemeTextBox,
} from '../../../shared/theme-look';
import AppIcon from './AppIcon.vue';
import { vTooltip } from '../tooltip';

// The format of a slide, or of a default style, grouped as a presentation
// app's ribbon groups it: the words (font, size, colour, alignment, place in
// the box), then the slide (its background). One bar for both, so a slide
// and a default style are styled with the same controls.
//
// A slide sets only what it changes; the rest follows its default style
// (`base`), which every picker names first ("Default · …") and each choice
// can go back to. A default style sets everything (`base` null).

const props = defineProps<{
  /** How it is drawn now: every setting, resolved. */
  look: ThemeLook;
  /** What is set here: any setting for a slide, all for a default style. */
  chosen: SlideStyle;
  /** What an unset setting follows; null when everything is set here. */
  base: { readonly look: ThemeLook; readonly backgroundName: string } | null;
  backgrounds: readonly BackgroundItem[];
  /** Prefixes each control's test id, e.g. "slide". */
  testId: string;
}>();
const emit = defineEmits<{
  /** Settings changed; undefined: back to the default. */
  change: [change: Partial<Record<keyof SlideStyle, unknown>>];
}>();

/** The sizes offered, as a presentation app offers font sizes. */
const TEXT_SCALES = [50, 75, 90, 100, 110, 125, 150, 175, 200];
const textScales = computed(() =>
  [...new Set([...TEXT_SCALES, props.look.textScale])].sort(
    (first, second) => first - second,
  ),
);
const TEXT_ALIGNS: ReadonlyArray<{
  value: ThemeLook['textAlign'];
  label: string;
}> = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Center' },
];
const VERTICAL_ALIGNS: ReadonlyArray<{
  value: ThemeTextBox['verticalAlign'];
  label: string;
}> = [
  { value: 'top', label: 'Top' },
  { value: 'middle', label: 'Middle' },
  { value: 'bottom', label: 'Bottom' },
];

/** The background named here, which this laptop no longer holds. */
const isBackgroundGone = computed(() => {
  const backgroundId = props.chosen.backgroundId;
  return (
    !!backgroundId &&
    backgroundId !== BLACK_SLIDE_BACKGROUND &&
    !props.backgrounds.some((background) => background.id === backgroundId)
  );
});

/** A select's value: empty means the default's. */
function picked(event: Event): string | undefined {
  return (event.target as HTMLSelectElement).value || undefined;
}
function pickTextScale(event: Event): void {
  const value = picked(event);
  emit('change', {
    textScale: value === undefined ? undefined : Number(value),
  });
}
</script>

<template>
  <div class="style-bar" role="toolbar" aria-label="Format">
    <div class="style-row" role="group" aria-label="Words">
      <slot name="lead" />
      <select
        v-tooltip="'Font'"
        class="size-sm"
        :value="chosen.font ?? ''"
        aria-label="Font"
        :data-testid="`${testId}-font`"
        @change="emit('change', { font: picked($event) })"
      >
        <option v-if="base" value="">
          Default · {{ FONT_LABELS[base.look.font] }}
        </option>
        <option v-for="font in themeFontValues" :key="font" :value="font">
          {{ FONT_LABELS[font] }}
        </option>
      </select>
      <select
        v-tooltip="'Text size'"
        class="size-sm"
        :value="chosen.textScale ?? ''"
        aria-label="Text size"
        :data-testid="`${testId}-size`"
        @change="pickTextScale"
      >
        <option v-if="base" value="">
          Default · {{ base.look.textScale }}%
        </option>
        <option v-for="scale in textScales" :key="scale" :value="scale">
          {{ scale }}%
        </option>
      </select>
      <span class="color-pick">
        <input
          v-tooltip="'Text color'"
          type="color"
          class="size-sm"
          :value="look.textColor"
          aria-label="Text color"
          :data-testid="`${testId}-color`"
          @input="
            emit('change', {
              textColor: ($event.target as HTMLInputElement).value,
            })
          "
        />
        <button
          v-if="base && chosen.textColor"
          v-tooltip="'Use the default color'"
          type="button"
          class="chip-button"
          aria-label="Use the default color"
          :data-testid="`${testId}-color-default`"
          @click="emit('change', { textColor: undefined })"
        >
          <AppIcon name="x" />
        </button>
      </span>
      <div class="segmented size-sm" role="radiogroup" aria-label="Align">
        <label
          v-for="align in TEXT_ALIGNS"
          :key="align.value"
          :class="{ chosen: look.textAlign === align.value }"
        >
          <input
            type="radio"
            :name="`${testId}-align`"
            :checked="look.textAlign === align.value"
            :data-testid="`${testId}-align-${align.value}`"
            @change="emit('change', { textAlign: align.value })"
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
          :class="{ chosen: look.textBox.verticalAlign === align.value }"
        >
          <input
            type="radio"
            :name="`${testId}-vertical-align`"
            :checked="look.textBox.verticalAlign === align.value"
            :data-testid="`${testId}-valign-${align.value}`"
            @change="
              emit('change', {
                textBox: { ...look.textBox, verticalAlign: align.value },
              })
            "
          />
          {{ align.label }}
        </label>
      </div>
    </div>
    <div class="style-row" role="group" aria-label="Background">
      <label class="with-icon size-sm">
        <AppIcon name="image" />
        <span class="visually-hidden">Background</span>
        <select
          :value="chosen.backgroundId ?? ''"
          :data-testid="`${testId}-background`"
          @change="emit('change', { backgroundId: picked($event) })"
        >
          <option v-if="base" value="">
            Default · {{ base.backgroundName }}
          </option>
          <option :value="BLACK_SLIDE_BACKGROUND">Black</option>
          <option v-if="isBackgroundGone" :value="chosen.backgroundId">
            A deleted background (black)
          </option>
          <option
            v-for="background in backgrounds"
            :key="background.id"
            :value="background.id"
          >
            {{ background.name }}
          </option>
        </select>
      </label>
      <span class="grow"></span>
      <slot name="trail" />
    </div>
  </div>
</template>

<style scoped>
.style-bar {
  display: grid;
  gap: 0.4rem;
}

.style-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.style-row select {
  width: auto;
}

.color-pick {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
}

.color-pick input {
  width: 2.4rem;
}
</style>
