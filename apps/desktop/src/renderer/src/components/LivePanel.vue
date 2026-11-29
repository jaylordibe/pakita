<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';

import type {
  DisplayInfo,
  LiveState,
  ThemeSummary,
} from '../../../shared/ipc-contract';
import { lookOfSlide, shortcutKeysAround } from '../../../shared/slides';
import { messageOf } from '../errors';
import AppIcon from './AppIcon.vue';
import MediaBin from './MediaBin.vue';
import ThemePreview from './ThemePreview.vue';
import { vTooltip } from '../tooltip';

const props = defineProps<{
  state: LiveState;
  /**
   * Show is open: its grid shows the slides, so this column holds the
   * backgrounds instead of the slide list.
   */
  showsBackgrounds: boolean;
}>();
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
  themes.value = await window.pakita.themes.list();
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
  // A control that used the key itself (a menu's arrows) keeps it.
  if (event.defaultPrevented) return;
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
  // A shortcut key, in any case (letters are kept in capitals).
  const section =
    event.metaKey || event.ctrlKey || event.altKey
      ? undefined
      : sectionKeys.value.byKey.get(event.key.toUpperCase());
  const action =
    actions[event.key] ??
    (section === undefined ? undefined : () => live.goTo(section));
  if (action) {
    event.preventDefault();
    void run(action);
  }
}

// The shortcut keys of the song or passage on screen: the slides' own, else
// 1–9 then 0 to its sections in the order they are sung. The list shows them.
const sectionKeys = computed(() =>
  props.state.isLive
    ? shortcutKeysAround(props.state.slides, props.state.index)
    : { byKey: new Map<string, number>(), bySlide: new Map<number, string>() },
);

const currentSlide = computed(() =>
  props.state.isLive ? props.state.slides[props.state.index] : undefined,
);

// Keep the slide on screen in view in the strip as the presenter moves.
const strip = ref<HTMLOListElement | null>(null);
// Also when the list appears (another mode opened), at the slide on screen.
watch(
  () =>
    [props.state.index, props.state.isLive, props.showsBackgrounds] as const,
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
  <aside
    class="live size-sm"
    :class="{ 'is-live': state.isLive }"
    aria-label="Presentation"
  >
    <header class="head">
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
      <button
        v-if="state.isLive"
        class="size-sm ghost stop"
        data-testid="live-stop"
        @click="run(() => live.stop())"
      >
        <AppIcon name="stop" />
        Stop
      </button>
    </header>

    <div class="monitor">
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
      <div v-else class="now off">Nothing on screen</div>
      <p
        v-if="PROJECTOR_NOTES[state.projector]"
        class="projector-note"
        :class="{ warn: state.projector === 'display-missing' }"
        data-testid="projector-status"
      >
        {{ PROJECTOR_NOTES[state.projector] }}
      </p>
      <label class="with-icon setting">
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

    <div v-if="state.isLive" class="transport">
      <button
        class="step size-md"
        data-testid="live-previous"
        :disabled="state.index <= 0"
        @click="run(() => live.previous())"
      >
        <AppIcon name="arrow-left" />
        Previous
      </button>
      <button
        class="primary step next size-md"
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
    </div>

    <p v-if="errorMessage" class="error" role="alert">
      <AppIcon name="alert" />
      <span>{{ errorMessage }}</span>
    </p>

    <p v-if="!state.isLive" class="idle-hint">
      Double-click a slide, or press Go live, to put it on the screen.
    </p>
    <MediaBin v-if="showsBackgrounds" :live="state" />
    <template v-else-if="state.isLive">
      <div class="deck-head">
        <span>Slides</span>
        <span class="hint" aria-hidden="true">
          <span class="kbd">←</span><span class="kbd">→</span>
          <span class="kbd">1</span>–<span class="kbd">0</span> section
        </span>
      </div>
      <ol ref="strip" class="deck">
        <li v-for="(slide, index) in state.slides" :key="index">
          <button
            class="cue"
            :class="{ 'item-start': slide.isItemStart && index > 0 }"
            :aria-current="index === state.index ? 'true' : undefined"
            :data-testid="`live-slide-${index}`"
            @click="run(() => live.goTo(index))"
          >
            <span class="cue-number">{{ index + 1 }}</span>
            <span class="cue-body">
              <span class="cue-section">
                <span
                  v-if="sectionKeys.bySlide.has(index)"
                  class="kbd section-key"
                  :data-testid="`live-section-key-${index}`"
                  ><span class="visually-hidden">Key </span
                  >{{ sectionKeys.bySlide.get(index) }}</span
                >
                {{ slide.sectionLabel }}
              </span>
              <span class="cue-text">{{ slide.text }}</span>
            </span>
          </button>
        </li>
      </ol>
    </template>

    <!-- A one-off override for when the planned look fails in the room:
         at the bottom, away from the controls used every slide. -->
    <div v-if="state.isLive && themes.length > 0" class="settings">
      <label
        v-tooltip="
          `Draw what is live with another theme, until Stop. Saved nowhere.`
        "
        class="with-icon setting"
      >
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
    </div>
  </aside>
</template>

<style scoped>
/* The program column: what the congregation sees, and everything that
   changes it. Always beside the operator's work, so a presentation can be
   seen, driven and stopped from any screen. */
.live {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  width: var(--live-width);
  min-height: 0;
  padding: 0 0.85rem 0.85rem;
  background: var(--canvas);
  border-left: 1px solid var(--border);
  --live-width: 21rem;
}

.live.is-live {
  border-left-color: rgb(255 90 110 / 0.4);
  background:
    linear-gradient(180deg, rgb(255 90 110 / 0.06), transparent 22rem),
    var(--canvas);
}

.head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 0.6rem;
  height: var(--bar-height);
  margin: 0 -0.85rem;
  padding: 0 0.6rem 0 0.85rem;
  border-bottom: 1px solid var(--border);
}

.live.is-live .head {
  border-bottom-color: rgb(255 90 110 / 0.3);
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
  flex: 1;
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.live:not(.is-live) .title {
  font-weight: 500;
  color: var(--text-muted);
}

.stop:hover:not(:disabled) {
  color: var(--live);
  background: var(--live-soft);
}

.monitor {
  flex: none;
  display: grid;
  gap: 0.45rem;
}

.now {
  width: 100%;
  border-radius: var(--radius);
}

.live.is-live .now {
  box-shadow:
    0 0 0 2px var(--live),
    0 12px 30px -12px rgb(255 90 110 / 0.5);
}

.now.off {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  font-size: 0.8rem;
  color: var(--text-faint);
  background: #05050c;
  border: 1px solid var(--border);
}

.projector-note {
  font-size: 0.78rem;
  color: var(--text-muted);
}

.projector-note.warn {
  color: var(--warning);
}

.transport {
  flex: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.4rem;
}

.transport button {
  min-width: 0;
  overflow: hidden;
}

.transport .kbd {
  margin-left: 0.15rem;
}

button.on-air .kbd {
  color: #fff;
  background: rgb(255 255 255 / 0.12);
  border-color: rgb(255 255 255 / 0.3);
}

.settings {
  flex: none;
  display: grid;
  gap: 0.4rem;
}

.setting {
  display: flex;
}

.setting select {
  width: 100%;
  background-color: var(--surface);
}

.error {
  margin: 0;
}

.deck-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  padding-top: 0.6rem;
  border-top: 1px solid var(--border);
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
}

.hint {
  display: inline-flex;
  align-items: center;
  gap: 0.2rem;
  font-weight: 400;
  color: var(--text-faint);
}

/* The running order of what is live: every slide, the current one ringed
   in red, the start of each song or passage of a playlist marked. */
.deck {
  flex: 1;
  min-height: 0;
  display: grid;
  align-content: start;
  gap: 2px;
  margin: 0 -0.35rem;
  padding: 0.1rem 0.35rem;
  list-style: none;
  overflow-y: auto;
  scroll-padding-block: 2rem;
}

.cue {
  position: relative;
  display: flex;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 0.55rem;
  width: 100%;
  min-height: 0;
  padding: 0.4rem 0.5rem;
  border-color: transparent;
  background: transparent;
  text-align: left;
  white-space: normal;
  font-weight: 400;
}

.cue:hover:not(:disabled) {
  background: var(--surface);
  border-color: transparent;
}

.cue.item-start {
  margin-top: 0.35rem;
}

.cue.item-start::before {
  content: '';
  position: absolute;
  inset: -0.25rem 0.5rem auto;
  height: 1px;
  background: var(--border);
}

.cue[aria-current='true'] {
  background: var(--live-soft);
  border-color: rgb(255 90 110 / 0.55);
}

.cue-number {
  flex: none;
  width: 1.4rem;
  padding-top: 0.05rem;
  font-size: 0.72rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-faint);
  text-align: right;
}

.cue[aria-current='true'] .cue-number,
.cue[aria-current='true'] .cue-section {
  color: var(--live);
}

.cue-body {
  display: grid;
  gap: 0.1rem;
  min-width: 0;
}

.cue-section {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  min-width: 0;
  font-size: 0.7rem;
  font-weight: 600;
  color: var(--text-muted);
}

.section-key {
  font-size: 0.6rem;
}

.cue-text {
  font-size: 0.8rem;
  line-height: 1.35;
  color: var(--text);
  white-space: pre-line;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.idle-hint {
  font-size: 0.78rem;
  line-height: 1.5;
  color: var(--text-faint);
}

@keyframes on-air {
  50% {
    opacity: 0.35;
  }
}

@media (max-width: 1180px) {
  .live {
    --live-width: 17rem;
  }

  /* The keys stay in the button names and the hint; the column has no
     room for the key caps beside them. */
  .transport .kbd {
    display: none;
  }
}
</style>
