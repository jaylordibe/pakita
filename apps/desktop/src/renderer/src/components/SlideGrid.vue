<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

import type { Slide, SongSectionKind } from '../../../shared/slides';
import { vFitSlideText } from '../fit-slide-text';

// The Show workspace's slide grid: the slides of the song or playlist entry
// in focus, each with its section's colour band. While that very item is on
// screen (`liveOffset` is where its first slide sits in the live deck), a
// click puts a slide on screen and the one showing is ringed in red. While
// it is not, a click does nothing and a double-click starts presenting it
// there, so browsing can never put the wrong song in front of anyone.
const props = defineProps<{
  slides: readonly Slide[];
  /** Null: this item is not what is live. */
  liveOffset: number | null;
  /** The live deck's current slide. */
  liveIndex: number;
  /** The smallest a card may be, in rem: the operator's size slider. */
  cardWidth: number;
}>();
const emit = defineEmits<{
  /** Show this slide of the live item. */
  fire: [index: number];
  /** Start presenting this item at this slide. */
  start: [index: number];
}>();

const currentIndex = computed(() =>
  props.liveOffset === null ? null : props.liveIndex - props.liveOffset,
);

const SECTION_COLOURS: Record<SongSectionKind, string> = {
  verse: 'verse',
  chorus: 'chorus',
  bridge: 'bridge',
  intro: 'intro',
  outro: 'intro',
  custom: 'other',
};
function bandOf(slide: Slide): string {
  return slide.sectionKind ? SECTION_COLOURS[slide.sectionKind] : 'other';
}

function onClick(index: number): void {
  if (props.liveOffset !== null) emit('fire', index);
}

function onDoubleClick(index: number): void {
  // Live already: the click put it on screen.
  if (props.liveOffset === null) emit('start', index);
}

// Keep the slide on screen in view as the presenter moves.
const grid = ref<HTMLOListElement | null>(null);
watch(currentIndex, async () => {
  await nextTick();
  grid.value
    ?.querySelector('[aria-current="true"]')
    ?.scrollIntoView({ block: 'nearest' });
});
</script>

<template>
  <ol
    ref="grid"
    class="grid"
    :class="{ 'is-live': liveOffset !== null }"
    :style="{ '--card-width': `${cardWidth}rem` }"
  >
    <li v-for="(slide, index) in slides" :key="index">
      <button
        class="slide-card"
        :class="`band-${bandOf(slide)}`"
        :aria-current="index === currentIndex ? 'true' : undefined"
        :title="
          liveOffset === null
            ? 'Double-click to put this slide live'
            : 'Click to put this slide on screen'
        "
        :data-testid="`song-slide-${index}`"
        @click="onClick(index)"
        @dblclick="onDoubleClick(index)"
      >
        <span class="face">
          <span v-fit-slide-text class="slide-text">{{ slide.text }}</span>
        </span>
        <span class="band">
          <span class="number">{{ index + 1 }}</span>
          <span class="section">{{ slide.sectionLabel }}</span>
        </span>
      </button>
    </li>
  </ol>
</template>

<style scoped>
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--card-width), 1fr));
  gap: 0.7rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

/* A slide card: the slide as the projector draws its text, over a band in
   its section's colour with its number and name. */
.slide-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-rows: auto auto;
  justify-content: stretch;
  align-items: stretch;
  gap: 0;
  width: 100%;
  min-height: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: #05050c;
  overflow: hidden;
  white-space: normal;
  transition:
    border-color 160ms var(--ease-out),
    box-shadow 200ms var(--ease-out);
}

.slide-card:hover:not(:disabled) {
  background: #05050c;
  border-color: var(--border-strong);
}

.slide-card:active:not(:disabled) {
  transform: none;
}

.face {
  display: grid;
  place-items: center;
  aspect-ratio: 16 / 9;
  padding: 0.7rem 0.8rem;
  color: #fff;
  text-align: center;
  background: radial-gradient(
    ellipse at 50% 120%,
    rgb(77 98 255 / 0.12),
    transparent 60%
  );
}

.band {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  min-width: 0;
  height: 1.55rem;
  padding: 0 0.55rem;
  font-size: 0.72rem;
  font-weight: 600;
  color: #fff;
  background: var(--band);
}

.number {
  font-variant-numeric: tabular-nums;
  opacity: 0.8;
}

.section {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.band-verse {
  --band: var(--section-verse);
}

.band-chorus {
  --band: var(--section-chorus);
}

.band-bridge {
  --band: var(--section-bridge);
}

.band-intro {
  --band: var(--section-intro);
}

.band-other {
  --band: var(--section-other);
}

/* The slide on screen: ringed in on-air red. */
.slide-card[aria-current='true'] {
  border-color: transparent;
  box-shadow:
    0 0 0 2px var(--live),
    0 10px 24px -10px rgb(255 90 110 / 0.6);
}

.grid.is-live .slide-card:not([aria-current='true']):hover {
  border-color: rgb(255 90 110 / 0.5);
}
</style>
