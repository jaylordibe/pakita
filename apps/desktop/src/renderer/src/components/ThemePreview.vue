<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

import { fitTextSize, startingTextSize } from '../../../shared/fit-text';
import {
  type BackgroundLook,
  backgroundStyle,
  BLACK_BACKGROUND,
  stillOf,
  textBoxStyle,
  textStyle,
  type ThemeLook,
} from '../../../shared/theme-look';

// The same drawing as the projector (stageStyle, textBoxStyle), at any size:
// the text starts at the size the projector starts at for a screen of the
// preview's size, and shrinks the same way until it fits the theme's text
// box, so a preview wraps and shrinks as the screen will. A background video
// is shown as its still frame: a preview never plays a video, so a page of
// them stays light.
const props = defineProps<{
  look: ThemeLook;
  /** What is drawn under the text; black when not given. */
  background?: BackgroundLook;
  text?: string;
  caption?: string;
  isDark?: boolean;
  testId?: string;
  /**
   * The still frame to show, when the caller knows it (null: none yet).
   * Otherwise it is derived from the look's video, and may not exist.
   */
  posterUrl?: string | null;
}>();

const drawnBackground = computed(() => props.background ?? BLACK_BACKGROUND);
const posterUrl = computed(() =>
  props.posterUrl === undefined
    ? stillOf(drawnBackground.value)
    : props.posterUrl,
);
// A still frame not drawn yet (or unreadable) leaves the theme's background.
const isPosterShown = ref(true);
watch(posterUrl, () => {
  isPosterShown.value = true;
});

const style = computed(() => {
  const text = textStyle(props.look);
  return {
    background: props.isDark ? '#000' : backgroundStyle(drawnBackground.value),
    color: text.color,
    fontFamily: text.fontFamily,
    textAlign: text.textAlign,
  };
});
const boxStyle = computed(() => {
  const box = textBoxStyle(props.look);
  return {
    left: box.left,
    top: box.top,
    width: box.width,
    height: box.height,
    '--text-placement': box.textPlacement,
  };
});

const preview = ref<HTMLElement | null>(null);
const box = ref<HTMLElement | null>(null);
const slide = ref<HTMLElement | null>(null);
const captionLine = ref<HTMLElement | null>(null);

// As the projector's fitText, measured on this preview.
function fit(): void {
  const stage = preview.value;
  const area = box.value;
  const text = slide.value;
  if (!stage || !area || !text) return;
  const { clientWidth: width, clientHeight: height } = stage;
  if (width <= 0 || height <= 0) return;
  if (captionLine.value) {
    captionLine.value.style.fontSize = `${Math.min(width / 50, height / 28)}px`;
  }
  const start = startingTextSize(width, height) * (props.look.textScale / 100);
  fitTextSize(start, 4, (size) => {
    text.style.fontSize = `${size}px`;
    return (
      text.scrollHeight + (captionLine.value?.offsetHeight ?? 0) <=
        area.clientHeight && text.scrollWidth <= area.clientWidth
    );
  });
}

watch(
  () => [props.look, props.background, props.text, props.caption, props.isDark],
  async () => {
    await nextTick();
    fit();
  },
  { deep: true },
);

const observer = new ResizeObserver(() => fit());
// A theme's font loads on first use: measure again with its real metrics.
const refitOnFonts = () => fit();
onMounted(() => {
  if (preview.value) observer.observe(preview.value);
  document.fonts.addEventListener('loadingdone', refitOnFonts);
  fit();
});
onUnmounted(() => {
  observer.disconnect();
  document.fonts.removeEventListener('loadingdone', refitOnFonts);
});
</script>

<template>
  <div class="frame">
    <div
      ref="preview"
      class="preview"
      :style="style"
      :data-testid="props.testId ?? 'theme-preview'"
    >
      <img
        v-if="posterUrl && isPosterShown && !props.isDark"
        class="poster"
        :src="posterUrl"
        alt=""
        @error="isPosterShown = false"
      />
      <div ref="box" class="preview-box" :style="boxStyle">
        <p v-if="!props.isDark" ref="slide" class="preview-text">
          {{
            props.text ??
            'Your lyrics appear here,\nin this font, size and colour'
          }}
        </p>
        <p
          v-if="props.caption && !props.isDark"
          ref="captionLine"
          class="preview-caption"
        >
          {{ props.caption }}
        </p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.frame {
  container-type: inline-size;
}

.preview {
  position: relative;
  aspect-ratio: 16 / 9;
  border-radius: var(--radius);
  border: 1px solid var(--border);
  overflow: hidden;
}

.poster {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* As on the projector (projector.css). */
.preview-box {
  position: absolute;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
}

.preview-text {
  align-self: var(--text-placement, center);
  margin: 0;
  font-weight: 600;
  line-height: 1.25;
  white-space: pre-line;
  text-shadow: 0 0.04em 0.12em rgb(0 0 0 / 0.6);
}

.preview-caption {
  margin: 0;
  opacity: 0.85;
  text-align: center;
}
</style>
