<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId } from 'vue';

import { vTooltip } from '../tooltip';

// The avatar at the end of the top bar opens the account menu (the WAI-ARIA
// menu button pattern): who is signed in and where, then what the view puts
// in it — the rare and lasting actions (another church, downloading
// everything again, signing out), one step away from the controls used
// during a service. The view's items are `<button role="menuitem"
// class="menu-item">` (style.css), with an <hr class="menu-rule"> between
// groups.
const props = defineProps<{
  displayName: string;
  /** Under the name: the open church, or what this screen is. */
  subtitle: string | null;
}>();

const menuId = useId();
const isOpen = ref(false);
const root = ref<HTMLElement | null>(null);
const trigger = ref<HTMLButtonElement | null>(null);
const menu = ref<HTMLElement | null>(null);

const initials = computed(() =>
  props.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join(''),
);

function items(): HTMLButtonElement[] {
  return [
    ...(menu.value?.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"]:not(:disabled)',
    ) ?? []),
  ];
}

async function open(focus: 'first' | 'last' = 'first'): Promise<void> {
  isOpen.value = true;
  document.addEventListener('pointerdown', onOutside, true);
  await nextTick();
  const all = items();
  (focus === 'first' ? all[0] : all.at(-1))?.focus();
}

function close(returnFocus: boolean): void {
  if (!isOpen.value) return;
  isOpen.value = false;
  document.removeEventListener('pointerdown', onOutside, true);
  if (returnFocus) trigger.value?.focus();
}

function toggle(): void {
  if (isOpen.value) close(true);
  else void open();
}

function onOutside(event: PointerEvent): void {
  if (!root.value?.contains(event.target as Node)) close(false);
}

function onTriggerKey(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    void open('first');
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    void open('last');
  }
}

function onMenuKey(event: KeyboardEvent): void {
  const all = items();
  const at = all.indexOf(document.activeElement as HTMLButtonElement);
  const go = (index: number) => all[(index + all.length) % all.length]?.focus();
  switch (event.key) {
    case 'ArrowDown':
      go(at + 1);
      break;
    case 'ArrowUp':
      go(at - 1);
      break;
    case 'Home':
      go(0);
      break;
    case 'End':
      go(all.length - 1);
      break;
    case 'Escape':
      close(true);
      break;
    case 'Tab':
      close(false);
      return;
    default:
      return;
  }
  event.preventDefault();
}

// Choosing an item closes the menu; the item does its own work.
function onMenuClick(event: MouseEvent): void {
  if ((event.target as HTMLElement).closest('[role="menuitem"]')) {
    close(false);
  }
}

onUnmounted(() => document.removeEventListener('pointerdown', onOutside, true));
</script>

<template>
  <div ref="root" class="account">
    <button
      ref="trigger"
      v-tooltip="displayName"
      class="avatar-button"
      aria-haspopup="menu"
      :aria-expanded="isOpen"
      :aria-controls="menuId"
      data-testid="account-menu"
      @click="toggle"
      @keydown="onTriggerKey"
    >
      <span class="avatar" aria-hidden="true">{{ initials }}</span>
      <span class="visually-hidden">Account: {{ displayName }}</span>
    </button>
    <div
      v-show="isOpen"
      :id="menuId"
      ref="menu"
      class="menu"
      role="menu"
      :aria-label="`Account: ${displayName}`"
      @keydown="onMenuKey"
      @click="onMenuClick"
    >
      <div class="who" role="presentation">
        <span class="avatar large" aria-hidden="true">{{ initials }}</span>
        <span class="who-text">
          <strong>{{ displayName }}</strong>
          <span v-if="subtitle" class="who-sub">{{ subtitle }}</span>
        </span>
      </div>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.account {
  position: relative;
  flex: none;
}

.avatar-button {
  width: auto;
  min-height: 0;
  padding: 0.15rem;
  border: none;
  border-radius: 50%;
  background: transparent;
}

.avatar-button:hover:not(:disabled),
.avatar-button[aria-expanded='true'] {
  background: var(--surface);
}

.avatar-button:active:not(:disabled) {
  transform: none;
}

.avatar {
  display: grid;
  place-items: center;
  width: 1.85rem;
  height: 1.85rem;
  border-radius: 50%;
  font-size: 0.68rem;
  font-weight: 700;
  color: #fff;
  background: var(--brand-gradient);
}

.avatar.large {
  flex: none;
  width: 2.2rem;
  height: 2.2rem;
  font-size: 0.75rem;
}

/* The menu: a raised sheet under the avatar, its right edge on the bar's. */
.menu {
  position: absolute;
  top: calc(100% + 0.4rem);
  right: 0;
  z-index: 50;
  display: grid;
  min-width: 15rem;
  padding: 0.3rem;
  border: 1px solid var(--border-strong);
  border-radius: var(--radius);
  background: var(--surface-raised);
  box-shadow: var(--shadow);
}

.who {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-bottom: 0.3rem;
  padding: 0.45rem 0.5rem 0.65rem;
  border-bottom: 1px solid var(--border);
}

.who-text {
  display: grid;
  min-width: 0;
}

.who-text strong {
  font-size: 0.82rem;
  font-weight: 600;
}

.who-sub {
  font-size: 0.72rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
