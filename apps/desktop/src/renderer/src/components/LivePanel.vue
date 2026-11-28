<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

import type {
  BackgroundItem,
  DisplayInfo,
  LiveState,
  ThemeSummary,
} from '../../../shared/ipc-contract';
import {
  lookOfSlide,
  MAX_SECTION_KEYS,
  sectionStartsAround,
} from '../../../shared/slides';
import { swatchStyle } from '../../../shared/theme-look';
import { messageOf } from '../errors';
import AppIcon from './AppIcon.vue';
import ThemePreview from './ThemePreview.vue';

const props = defineProps<{ state: LiveState }>();
const live = window.pakita.live;

const displays = ref<DisplayInfo[]>([]);
const themes = ref<ThemeSummary[]>([]);
const errorMessage = ref<string | null>(null);

const PROJECTOR_NOTES: Record<LiveState['projector'], string> = {
  off: '',
  showing: 'On the projector.',
  'display-missing':
    'The projector display is disconnected. Reconnect it: the presentation continues where it is.',
  windowed: 'No second display: showing in a window.',
};

async function refreshDisplays(): Promise<void> {
  displays.value = await window.pakita.displays.list();
}

async function chooseDisplay(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  // Let go of focus, so the presenter keys never change the display.
  select.blur();
  const value = select.value === '' ? null : Number(select.value);
  if (value === null || Number.isInteger(value)) {
    await window.pakita.displays.choose(value);
    await refreshDisplays();
  }
}

async function refreshThemes(): Promise<void> {
  [themes.value, backgrounds.value] = await Promise.all([
    window.pakita.themes.list(),
    window.pakita.backgrounds.list(),
  ]);
}

// The saved backgrounds, for the live background strip: only the layer under
// the text changes, until changed again or Stop.
const backgrounds = ref<BackgroundItem[]>([]);
function chooseBackground(backgroundId: string | null): void {
  void run(() => live.setBackground(backgroundId));
}

// Another theme for what is live, from the same slide, until Stop.
async function chooseTheme(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  // Let go of focus, so the presenter keys never change the theme.
  select.blur();
  if (select.value) await run(() => live.setTheme(select.value));
}

async function run(action: () => Promise<unknown>): Promise<void> {
  errorMessage.value = null;
  try {
    await action();
  } catch (error) {
    errorMessage.value = messageOf(error);
  }
}

// Presenter keys work everywhere while live, except while typing in a text
// field. A focused drop-down would otherwise take the arrow keys itself and
// change the projector display or the arrangement mid-service.
function onKeydown(event: KeyboardEvent): void {
  if (!props.state.isLive) return;
  const target = event.target as HTMLElement | null;
  if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) {
    return;
  }
  const actions: Record<string, () => Promise<unknown>> = {
    ArrowRight: () => window.pakita.live.next(),
    ArrowDown: () => window.pakita.live.next(),
    PageDown: () => window.pakita.live.next(),
    ' ': () => window.pakita.live.next(),
    ArrowLeft: () => window.pakita.live.previous(),
    ArrowUp: () => window.pakita.live.previous(),
    PageUp: () => window.pakita.live.previous(),
    b: () => window.pakita.live.toggleBlackout(),
    B: () => window.pakita.live.toggleBlackout(),
    '.': () => window.pakita.live.toggleBlackout(),
    t: () => window.pakita.live.toggleTextHidden(),
    T: () => window.pakita.live.toggleTextHidden(),
  };
  const section = sectionKeys.value.byKey.get(event.key);
  const action =
    actions[event.key] ??
    (section === undefined ? undefined : () => live.goTo(section));
  if (action) {
    event.preventDefault();
    void run(action);
  }
}

// The number keys 1–9, then 0, jump to the sections of the song or passage
// on screen, in the order it is sung; the strip shows each section's key.
const sectionKeys = computed(() => {
  const byKey = new Map<string, number>();
  const bySlide = new Map<number, string>();
  if (props.state.isLive) {
    sectionStartsAround(props.state.slides, props.state.index)
      .slice(0, MAX_SECTION_KEYS)
      .forEach((slideIndex, position) => {
        const key = String((position + 1) % 10);
        byKey.set(key, slideIndex);
        bySlide.set(slideIndex, key);
      });
  }
  return { byKey, bySlide };
});

const currentSlide = computed(() =>
  props.state.isLive ? props.state.slides[props.state.index] : undefined,
);

// Keep the slide on screen in view in the strip as the presenter moves.
const strip = ref<HTMLOListElement | null>(null);
watch(
  () => [props.state.index, props.state.isLive] as const,
  async () => {
    await nextTick();
    strip.value
      ?.querySelector('[aria-current="true"]')
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  },
);

// The laptop's themes, read afresh each time a presentation starts.
watch(
  () => props.state.isLive,
  (isLive) => {
    if (isLive) void refreshThemes();
  },
  { immediate: true },
);

let unsubscribe: (() => void) | null = null;
onMounted(() => {
  void refreshDisplays();
  unsubscribe = window.pakita.displays.onChanged(() => void refreshDisplays());
  window.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  unsubscribe?.();
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <section
    class="dock"
    :class="{ 'is-live': state.isLive }"
    aria-label="Presentation"
  >
    <ThemePreview
      v-if="state.isLive"
      class="now"
      :look="lookOfSlide(state, currentSlide)"
      :background="state.background"
      :text="state.isTextHidden ? '' : (currentSlide?.text ?? '')"
      :caption="state.isTextHidden ? undefined : currentSlide?.caption"
      :is-dark="state.isBlackout"
      test-id="live-preview"
    />

    <div class="main">
      <div class="status">
        <span
          class="on-air-pill"
          :class="{ on: state.isLive }"
          aria-hidden="true"
        >
          <span class="dot"></span>
          <template v-if="state.isLive">Live</template>
        </span>
        <strong class="title" data-testid="live-title">
          <template v-if="state.isLive">
            <span class="visually-hidden">Live: </span>{{ state.title }}
          </template>
          <template v-else>Not presenting</template>
        </strong>
        <span
          class="projector-note"
          :class="{ warn: state.projector === 'display-missing' }"
          data-testid="projector-status"
        >
          {{ PROJECTOR_NOTES[state.projector] }}
        </span>
        <span class="grow"></span>
        <label v-if="state.isLive && themes.length > 0" class="display">
          <AppIcon name="themes" />
          <span class="visually-hidden">Theme</span>
          <select data-testid="live-theme-select" @change="chooseTheme">
            <option v-if="state.themeId === null" value="" selected disabled>
              Built-in (white on black)
            </option>
            <option
              v-for="theme in themes"
              :key="theme.id"
              :value="theme.id"
              :selected="theme.id === state.themeId"
            >
              {{ theme.name }}
            </option>
          </select>
        </label>
        <label class="display">
          <AppIcon name="monitor" />
          <span class="visually-hidden">Projector</span>
          <select data-testid="display-select" @change="chooseDisplay">
            <option value="" :selected="!displays.some((d) => d.isChosen)">
              Automatic
            </option>
            <option
              v-for="display in displays"
              :key="display.id"
              :value="display.id"
              :selected="display.isChosen"
            >
              {{ display.label }} ({{ display.width }}×{{ display.height
              }}{{ display.isPrimary ? ', this screen' : '' }})
            </option>
          </select>
        </label>
      </div>

      <template v-if="state.isLive">
        <div class="controls">
          <button
            data-testid="live-previous"
            :disabled="state.index <= 0"
            @click="run(() => live.previous())"
          >
            <AppIcon name="arrow-left" />
            Previous
          </button>
          <button
            class="primary next"
            data-testid="live-next"
            :disabled="state.index >= state.slides.length - 1"
            @click="run(() => live.next())"
          >
            Next
            <AppIcon name="arrow-right" />
          </button>
          <button
            :class="{ 'on-air': state.isBlackout }"
            :aria-pressed="state.isBlackout"
            data-testid="live-blackout"
            @click="run(() => live.toggleBlackout())"
          >
            <AppIcon :name="state.isBlackout ? 'eye' : 'eye-off'" />
            {{ state.isBlackout ? 'Show' : 'Blackout' }}
            <span class="kbd" aria-hidden="true">B</span>
          </button>
          <button
            :class="{ 'on-air': state.isTextHidden }"
            :aria-pressed="state.isTextHidden"
            data-testid="live-hide-text"
            @click="run(() => live.toggleTextHidden())"
          >
            <AppIcon name="text" />
            {{ state.isTextHidden ? 'Show text' : 'Hide text' }}
            <span class="kbd" aria-hidden="true">T</span>
          </button>
          <button
            class="ghost stop"
            data-testid="live-stop"
            @click="run(() => live.stop())"
          >
            <AppIcon name="stop" />
            Stop
          </button>
          <span class="grow"></span>
          <span class="hint" aria-hidden="true">
            <span class="kbd">←</span><span class="kbd">→</span> move
            <span class="kbd">1</span>–<span class="kbd">0</span> section
          </span>
        </div>
        <div
          v-if="backgrounds.length > 0"
          class="backgrounds"
          role="group"
          aria-label="Background"
          data-testid="live-backgrounds"
        >
          <span class="backgrounds-label">Background</span>
          <button
            v-for="background in backgrounds"
            :key="background.id"
            class="background-chip"
            :aria-pressed="background.id === state.backgroundId"
            :data-testid="`live-background-${background.name}`"
            @click="chooseBackground(background.id)"
          >
            <span
              class="chip-swatch"
              aria-hidden="true"
              :style="swatchStyle(background.look)"
            ></span>
            {{ background.name }}
          </button>
          <button
            class="ghost sm"
            data-testid="live-background-clear"
            :disabled="state.backgroundId === null"
            @click="chooseBackground(null)"
          >
            Clear background
          </button>
        </div>
        <ol ref="strip" class="strip">
          <li v-for="(slide, index) in state.slides" :key="index">
            <button
              class="thumb"
              :aria-current="index === state.index ? 'true' : undefined"
              :data-testid="`live-slide-${index}`"
              @click="run(() => live.goTo(index))"
            >
              <span class="thumb-label">
                <span class="thumb-section">
                  <span
                    v-if="sectionKeys.bySlide.has(index)"
                    class="kbd section-key"
                    :data-testid="`live-section-key-${index}`"
                    ><span class="visually-hidden">Key </span
                    >{{ sectionKeys.bySlide.get(index) }}</span
                  >
                  {{ slide.sectionLabel }}
                </span>
                <span class="thumb-number">{{ index + 1 }}</span>
              </span>
              <span class="thumb-text">{{ slide.text }}</span>
            </button>
          </li>
        </ol>
      </template>
      <p v-if="errorMessage" class="error" role="alert">
        <AppIcon name="alert" />
        <span>{{ errorMessage }}</span>
      </p>
    </div>
  </section>
</template>

<style scoped>
.dock {
  position: relative;
  display: flex;
  gap: 1rem;
  padding: 0.6rem 1rem;
  background: var(--canvas);
  border-top: 1px solid var(--border);
}

.dock.is-live {
  padding: 0.85rem 1rem;
  border-top-color: rgb(255 90 110 / 0.45);
  background:
    linear-gradient(180deg, rgb(255 90 110 / 0.06), transparent 40%),
    var(--canvas);
}

.now {
  flex: none;
  width: 15.5rem;
  align-self: flex-start;
  border-radius: var(--radius);
  box-shadow:
    0 0 0 2px var(--live),
    0 12px 30px -12px rgb(255 90 110 / 0.5);
}

.main {
  flex: 1;
  min-width: 0;
  display: grid;
  align-content: start;
  gap: 0.6rem;
}

.status {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
}

.on-air-pill {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  height: 1.5rem;
  padding: 0 0.6rem;
  border-radius: 999px;
  font-size: 0.68rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
  background: var(--surface-raised);
}

.on-air-pill:not(.on) {
  width: 1.5rem;
  padding: 0;
  justify-content: center;
  background: transparent;
}

.on-air-pill .dot {
  width: 0.45rem;
  height: 0.45rem;
  border-radius: 50%;
  background: var(--text-faint);
}

.on-air-pill.on {
  color: #fff;
  background: var(--live-solid);
}

.on-air-pill.on .dot {
  background: #fff;
  animation: on-air 1.6s ease-in-out infinite;
}

.title {
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dock:not(.is-live) .title {
  font-weight: 500;
  color: var(--text-muted);
}

.projector-note {
  min-width: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.projector-note.warn {
  color: var(--warning);
  white-space: normal;
}

.display {
  position: relative;
  display: inline-flex;
  flex: none;
}

.display > .icon {
  position: absolute;
  left: 0.7rem;
  top: 50%;
  translate: 0 -50%;
  color: var(--text-muted);
  pointer-events: none;
}

.display select {
  --control-height: 2rem;
  max-width: 17rem;
  padding-left: 2.1rem;
  font-size: 0.8rem;
  background-color: var(--surface);
}

.controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.next {
  min-width: 7rem;
}

.stop:hover:not(:disabled) {
  color: var(--live);
  background: var(--live-soft);
}

.controls .kbd {
  margin-left: 0.15rem;
}

button.on-air .kbd {
  color: #fff;
  background: rgb(255 255 255 / 0.12);
  border-color: rgb(255 255 255 / 0.3);
}

.hint {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  font-size: 0.75rem;
  color: var(--text-faint);
}

.backgrounds {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  overflow-x: auto;
  padding-bottom: 0.15rem;
}

.backgrounds-label {
  flex: none;
  font-size: 0.72rem;
  color: var(--text-faint);
}

.background-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  --control-height: 1.9rem;
  padding: 0 0.6rem 0 0.3rem;
  font-size: 0.78rem;
}

.background-chip[aria-pressed='true'] {
  border-color: var(--accent);
  background: var(--accent-soft);
  box-shadow: inset 0 0 0 1px var(--accent);
  color: var(--text);
  font-weight: 600;
}

.chip-swatch {
  width: 1.9rem;
  height: 1.1rem;
  border-radius: 3px;
  border: 1px solid var(--border-strong);
  background-size: cover;
  background-position: center;
}

.strip {
  display: flex;
  gap: 0.5rem;
  margin: 0;
  padding: 0.15rem 0.15rem 0.35rem;
  list-style: none;
  overflow-x: auto;
  scroll-padding-inline: 1rem;
}

.thumb {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 9.5rem;
  aspect-ratio: 16 / 9;
  min-height: 0;
  padding: 1.15rem 0.5rem 0.4rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: #05050c;
  color: #fff;
  white-space: normal;
  overflow: hidden;
}

.thumb:hover:not(:disabled) {
  background: #0c0b1a;
  border-color: var(--border-strong);
}

.thumb[aria-current='true'] {
  border-color: transparent;
  box-shadow:
    0 0 0 2px var(--live),
    0 6px 16px -6px rgb(255 90 110 / 0.55);
}

.thumb-label {
  position: absolute;
  inset: 0.3rem 0.45rem auto;
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.62rem;
  font-weight: 600;
  color: var(--text-muted);
}

.thumb-section {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
}

.section-key {
  font-size: 0.6rem;
}

.thumb[aria-current='true'] .thumb-label {
  color: var(--live);
}

.thumb-number {
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
}

.thumb-text {
  font-size: 0.66rem;
  font-weight: 500;
  line-height: 1.3;
  text-align: center;
  white-space: pre-line;
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.error {
  margin: 0;
}

@keyframes on-air {
  50% {
    opacity: 0.35;
  }
}

@media (max-width: 1000px) {
  .now {
    display: none;
  }
}
</style>
