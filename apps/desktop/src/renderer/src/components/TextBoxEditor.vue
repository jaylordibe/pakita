<script setup lang="ts">
import { computed, ref, useId } from 'vue';

import type { ThemeTextBox } from '../../../shared/theme-look';
import { type Edges, moveBox, resizeBox } from '../text-box-edit';

// Laid over a theme preview: the theme's text box, dragged to move it and by
// its edges and corners to resize it, in whole percentages of the screen.
// From the keyboard (WCAG 2.5.7), the arrow keys move it (Shift: further) and
// Alt with the arrow keys moves its right and bottom edges.
const textBox = defineModel<ThemeTextBox>({ required: true });
const props = withDefaults(defineProps<{ testId?: string }>(), {
  testId: 'theme-text-box',
});

const area = ref<HTMLElement | null>(null);
const hintId = useId();

const HANDLES: ReadonlyArray<{ name: string; edges: Edges }> = [
  { name: 'top-left', edges: { horizontal: 'left', vertical: 'top' } },
  { name: 'top', edges: { vertical: 'top' } },
  { name: 'top-right', edges: { horizontal: 'right', vertical: 'top' } },
  { name: 'right', edges: { horizontal: 'right' } },
  { name: 'bottom-right', edges: { horizontal: 'right', vertical: 'bottom' } },
  { name: 'bottom', edges: { vertical: 'bottom' } },
  { name: 'bottom-left', edges: { horizontal: 'left', vertical: 'bottom' } },
  { name: 'left', edges: { horizontal: 'left' } },
];

const boxStyle = computed(() => ({
  left: `${textBox.value.left}%`,
  top: `${textBox.value.top}%`,
  width: `${textBox.value.width}%`,
  height: `${textBox.value.height}%`,
}));
const label = computed(
  () =>
    `Text box: ${textBox.value.left}% from the left, ${textBox.value.top}% from the top, ` +
    `${textBox.value.width}% wide, ${textBox.value.height}% high`,
);

// A drag measures from where it started, so rounding never drifts.
let drag: {
  pointerId: number;
  startX: number;
  startY: number;
  start: ThemeTextBox;
  edges: Edges | null;
} | null = null;

function startDrag(event: PointerEvent, edges: Edges | null): void {
  if (event.button !== 0) return;
  event.preventDefault();
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  drag = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    start: { ...textBox.value },
    edges,
  };
}

function moveDrag(event: PointerEvent): void {
  if (!drag || event.pointerId !== drag.pointerId || !area.value) return;
  const { width, height } = area.value.getBoundingClientRect();
  if (width <= 0 || height <= 0) return;
  const byLeft = ((event.clientX - drag.startX) / width) * 100;
  const byTop = ((event.clientY - drag.startY) / height) * 100;
  textBox.value = drag.edges
    ? resizeBox(drag.start, drag.edges, byLeft, byTop)
    : moveBox(drag.start, byLeft, byTop);
}

function endDrag(event: PointerEvent): void {
  if (drag?.pointerId === event.pointerId) drag = null;
}

const ARROWS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

function onKeydown(event: KeyboardEvent): void {
  const arrow = ARROWS[event.key];
  if (!arrow) return;
  event.preventDefault();
  const step = event.shiftKey ? 5 : 1;
  const [byLeft, byTop] = [arrow[0] * step, arrow[1] * step];
  textBox.value = event.altKey
    ? resizeBox(
        textBox.value,
        { horizontal: 'right', vertical: 'bottom' },
        byLeft,
        byTop,
      )
    : moveBox(textBox.value, byLeft, byTop);
}
</script>

<template>
  <div ref="area" class="area">
    <div
      class="box"
      :style="boxStyle"
      tabindex="0"
      role="group"
      aria-roledescription="movable text box"
      :aria-label="label"
      :aria-describedby="hintId"
      :data-testid="props.testId"
      @pointerdown="startDrag($event, null)"
      @pointermove="moveDrag"
      @pointerup="endDrag"
      @pointercancel="endDrag"
      @keydown="onKeydown"
    >
      <span
        v-for="handle in HANDLES"
        :key="handle.name"
        class="handle"
        :class="handle.name"
        aria-hidden="true"
        :data-testid="`${props.testId}-${handle.name}`"
        @pointerdown.stop="startDrag($event, handle.edges)"
        @pointermove="moveDrag"
        @pointerup="endDrag"
        @pointercancel="endDrag"
      ></span>
    </div>
    <span :id="hintId" class="visually-hidden">
      Drag to move, or drag an edge to resize. Arrow keys move it, Shift with an
      arrow moves it further, and Alt with an arrow resizes it.
    </span>
  </div>
</template>

<style scoped>
.area {
  position: absolute;
  inset: 0;
}

.box {
  position: absolute;
  box-sizing: border-box;
  border: 1px dashed rgb(255 255 255 / 0.7);
  outline: 1px dashed rgb(0 0 0 / 0.55);
  outline-offset: -2px;
  cursor: move;
  touch-action: none;
}

.box:hover,
.box:focus-visible {
  border: 1.5px solid var(--accent);
  outline: none;
  box-shadow: 0 0 0 3px var(--accent-soft);
}

.handle {
  position: absolute;
  width: 0.7rem;
  height: 0.7rem;
  border-radius: 2px;
  background: var(--accent);
  border: 1px solid #fff;
  transform: translate(-50%, -50%);
  touch-action: none;
}

.top-left {
  left: 0;
  top: 0;
  cursor: nwse-resize;
}

.top {
  left: 50%;
  top: 0;
  cursor: ns-resize;
}

.top-right {
  left: 100%;
  top: 0;
  cursor: nesw-resize;
}

.right {
  left: 100%;
  top: 50%;
  cursor: ew-resize;
}

.bottom-right {
  left: 100%;
  top: 100%;
  cursor: nwse-resize;
}

.bottom {
  left: 50%;
  top: 100%;
  cursor: ns-resize;
}

.bottom-left {
  left: 0;
  top: 100%;
  cursor: nesw-resize;
}

.left {
  left: 0;
  top: 50%;
  cursor: ew-resize;
}
</style>
