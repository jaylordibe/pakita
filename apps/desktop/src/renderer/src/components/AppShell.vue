<script setup lang="ts" generic="TabId extends string">
import pakitaMark from '../assets/pakita-mark.png';
import AccountMenu from './AccountMenu.vue';
import AppIcon, { type IconName } from './AppIcon.vue';
import { vTooltip } from '../tooltip';

// The operator window's frame: a top bar (brand, the modes, whatever the
// view puts beside the account, the account menu with the view's items) over
// the view's content. The
// church library and the Server screen share it, so it is drawn once. The
// live column sits beside it (App.vue), so the bar never takes its height.
defineProps<{
  /** Under the wordmark: the open church, or what this screen is. */
  subtitle: string | null;
  tabs: ReadonlyArray<{ id: TabId; label: string; icon: IconName }>;
  activeTab: TabId;
  displayName: string;
  /** Why an account-menu action failed: shown under the bar, on every tab. */
  error: string | null;
}>();
const emit = defineEmits<{ select: [tab: TabId] }>();
</script>

<template>
  <div class="layout">
    <header class="topbar">
      <div class="brand">
        <img :src="pakitaMark" alt="" width="26" height="26" />
        <span class="brand-text">
          <span class="wordmark">Pakita</span>
          <span
            v-if="subtitle"
            v-tooltip.truncated="subtitle"
            class="subtitle"
            >{{ subtitle }}</span
          >
        </span>
      </div>

      <nav class="modes" aria-label="Modes">
        <button
          v-for="item in tabs"
          :key="item.id"
          v-tooltip="item.label"
          class="mode"
          :aria-current="activeTab === item.id ? 'page' : undefined"
          :data-testid="`tab-${item.id}`"
          @click="emit('select', item.id)"
        >
          <AppIcon :name="item.icon" />
          <span class="mode-label">{{ item.label }}</span>
        </button>
      </nav>

      <span class="grow"></span>

      <slot name="status" />

      <AccountMenu
        class="account"
        :display-name="displayName"
        :subtitle="subtitle"
      >
        <slot name="account-menu" />
      </AccountMenu>
    </header>

    <p v-if="error" class="error" role="alert">
      <AppIcon name="alert" />
      <span>{{ error }}</span>
    </p>

    <div class="content">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.layout {
  display: grid;
  grid-template-rows: var(--bar-height) auto minmax(0, 1fr);
  height: 100%;
}

.topbar {
  /* The bar narrows with the window and the live column beside it: what it
     holds drops its words first, never its controls. */
  container: topbar / inline-size;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
  padding: 0 0.6rem 0 0.9rem;
  background: var(--bg);
  border-bottom: 1px solid var(--border);
}

.brand {
  /* The church's name has room for itself, and is the first thing to give
     way (its full name stays in the tooltip). */
  flex: 0 1 auto;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  min-width: 0;
  max-width: 16rem;
  padding-right: 0.35rem;
}

.brand img {
  flex: none;
  filter: drop-shadow(0 4px 10px rgb(98 72 255 / 0.5));
}

.brand-text {
  display: grid;
  min-width: 0;
}

.wordmark {
  font-family: var(--font-brand);
  font-weight: 800;
  font-size: 1.05rem;
  letter-spacing: -0.01em;
  line-height: 1.1;
}

.subtitle {
  font-size: 0.7rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.modes {
  display: flex;
  align-items: center;
  gap: 0.15rem;
  min-width: 0;
}

/* A mode: its icon over a short name, as presentation software lays out
   its modes. The current one is lit with the action gradient. */
.mode {
  flex-direction: column;
  gap: 0.2rem;
  min-width: 3.9rem;
  height: calc(var(--bar-height) - 0.7rem);
  padding: 0 0.5rem;
  border-color: transparent;
  background: transparent;
  color: var(--text-muted);
  font-size: 0.7rem;
  font-weight: 500;
  line-height: 1;
}

.mode .icon {
  width: 1.15rem;
  height: 1.15rem;
}

.mode:hover:not(:disabled) {
  background: var(--surface);
  border-color: transparent;
  color: var(--text);
}

.mode[aria-current='page'],
.mode[aria-current='page']:hover:not(:disabled) {
  color: #fff;
  background: var(--action-gradient);
  box-shadow:
    inset 0 1px 0 rgb(255 255 255 / 0.14),
    0 6px 16px -8px rgb(98 72 255 / 0.95);
}

.account {
  margin-left: 0.25rem;
}

.error {
  margin: 0.75rem;
}

.content {
  /* The last row, whether or not an error takes the one above. */
  grid-row: 3;
  min-width: 0;
  min-height: 0;
}

/* A narrow bar keeps every control and drops the words beside them —
   including the words in what a view puts in the bar (`.label`). */
@container topbar (max-width: 46rem) {
  .brand-text,
  .mode-label,
  .topbar :deep(.label) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .brand {
    padding-right: 0;
  }

  .mode {
    min-width: 2.5rem;
  }
}
</style>
