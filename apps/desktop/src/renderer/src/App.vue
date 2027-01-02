<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';

import type {
  AccountCapabilities,
  AppState,
  AvailableUpdate,
  LiveState,
} from '../../shared/ipc-contract';
import { BLACK_BACKGROUND, DEFAULT_THEME_LOOK } from '../../shared/theme-look';
import pakitaMark from './assets/pakita-mark.png';
import AppIcon from './components/AppIcon.vue';
import LivePanel from './components/LivePanel.vue';
import LossDialog from './components/LossDialog.vue';
import ChangePasswordView from './views/ChangePasswordView.vue';
import ConnectView from './views/ConnectView.vue';
import MainView from './views/MainView.vue';
import ServerView from './views/ServerView.vue';
import SignInView from './views/SignInView.vue';
import WorkspaceView from './views/WorkspaceView.vue';
import { vTooltip } from './tooltip';
import { hasUnsavedChanges } from './unsaved-changes';

type Screen =
  | 'loading'
  | 'connect'
  | 'sign-in'
  | 'change-password'
  | 'workspace'
  | 'main'
  | 'server';

const state = ref<AppState | null>(null);
// What the signed-in person may do; asked of the server after each sign-in.
// Null offline or signed out.
const capabilities = ref<AccountCapabilities | null>(null);
const screen = ref<Screen>('loading');
const isChangingServer = ref(false);
// The operator asked for the church list ("Change church"): show it even
// when there is only one church.
const isChurchListRequested = ref(false);
const liveState = ref<LiveState>({
  isLive: false,
  source: null,
  title: null,
  slides: [],
  index: 0,
  isBlackout: false,
  isTextHidden: false,
  look: DEFAULT_THEME_LOOK,
  background: BLACK_BACKGROUND,
  backgroundId: null,
  projector: 'off',
});

// A laptop that already holds an account's content opens straight into the
// library — signed in or not, online or not — so a service can be presented
// with no network at all.
function screenFor(appState: AppState): Screen {
  if (!appState.serverOrigin || isChangingServer.value) return 'connect';
  if (!appState.account) return 'sign-in';
  // A password an administrator chose: the server answers nothing else
  // until the person picks their own.
  if (appState.account.isSignedIn && appState.account.isPasswordChangeRequired)
    return 'change-password';
  // The server's staff never belong to a church: they get the Server screen,
  // never the church list.
  if (appState.account.isSignedIn && capabilities.value?.isPlatformAccount)
    return 'server';
  if (!appState.workspaceId) {
    // Choosing a workspace needs the server, and so a live session.
    return appState.account.isSignedIn ? 'workspace' : 'sign-in';
  }
  return 'main';
}

// From sign-in or the church list, the operator can always return to a
// library the laptop already holds.
const canGoBack = computed(() =>
  Boolean(state.value?.account && state.value.workspaceId),
);

// Signing in again can come in the middle of an edit: the library view stays
// as it is under every screen on the way back in, so the edit is still there
// to save afterwards. Another account or church starts it
// afresh.
const SCREENS_ON_THE_WAY_BACK: readonly Screen[] = [
  'sign-in',
  'connect',
  'change-password',
];
const keptViews = computed(() =>
  screen.value === 'main' ||
  (canGoBack.value && SCREENS_ON_THE_WAY_BACK.includes(screen.value))
    ? ['MainView']
    : [],
);
const libraryKey = computed(() =>
  JSON.stringify([
    state.value?.account?.origin,
    // Not the email: an administrator may change it.
    state.value?.account?.userId,
    state.value?.workspaceId,
  ]),
);

// Closing the window and quitting ask about unsaved changes too.
watch(
  hasUnsavedChanges,
  (hasChanges) => void window.pakita.app.setUnsavedChanges(hasChanges),
  { immediate: true },
);

// The live column stays on screen whatever else the operator opens, so a
// presentation can always be seen, driven and stopped.
const isLivePanelShown = computed(
  () => screen.value === 'main' || liveState.value.isLive,
);

// The mode open in the church library: in Show, the grid shows the slides
// and the live column holds the backgrounds instead; in Bible, and while a
// song is edited over that grid, they sit under its slide list, so every
// slide and background stays one click away.
const mainMode = ref<string>('show');
const mainView = ref<InstanceType<typeof MainView> | null>(null);
const liveBackgrounds = computed(() => {
  if (screen.value !== 'main') return 'none';
  if (mainMode.value === 'show') return 'instead-of-slides';
  return mainMode.value === 'bible' || mainMode.value === 'editor'
    ? 'under-slides'
    : 'none';
});

function showChurchList(): void {
  isChurchListRequested.value = true;
  screen.value = 'workspace';
}

function backToLibrary(): void {
  isChurchListRequested.value = false;
  screen.value = 'main';
}

async function onChurchSelected(): Promise<void> {
  isChurchListRequested.value = false;
  await refresh();
}

// The next person signing in goes straight into their only church, even if
// this one had asked for the list.
async function onSignedOut(): Promise<void> {
  isChurchListRequested.value = false;
  await refresh();
}

// What the person may do is asked of the server, which can take as long as a
// dead connection does to fail. A laptop that holds a church's library shows
// it without waiting for that answer; only someone with no church open waits,
// because the answer decides between the church list and the Server screen.
let refreshes = 0;
async function refresh(): Promise<void> {
  const refreshed = ++refreshes;
  const appState = await window.pakita.app.getState();
  if (refreshed !== refreshes) return;
  state.value = appState;
  const { account } = appState;
  const isAnswerNeeded =
    account?.isSignedIn === true && !account.isPasswordChangeRequired;
  if (!isAnswerNeeded) capabilities.value = null;
  if (!isAnswerNeeded || appState.workspaceId) {
    screen.value = screenFor(appState);
  }
  if (!isAnswerNeeded) return;
  const answered = await window.pakita.account.getCapabilities();
  if (refreshed !== refreshes) return;
  capabilities.value = answered;
  // Whatever the operator opened meanwhile (sign in, the church list) stays.
  if (screen.value === 'main' || !appState.workspaceId) {
    screen.value = screenFor(appState);
  }
}

function changeServer(): void {
  isChangingServer.value = true;
  screen.value = 'connect';
}

function keepServer(): void {
  isChangingServer.value = false;
  if (state.value) screen.value = screenFor(state.value);
}

async function onConnected(): Promise<void> {
  isChangingServer.value = false;
  await refresh();
}

const update = ref<AvailableUpdate | null>(null);
const openUpdate = () => void window.pakita.app.openUpdate();

let unsubscribe: (() => void) | null = null;
let unsubscribeUpdate: (() => void) | null = null;
onMounted(async () => {
  unsubscribe = window.pakita.live.onState((live) => {
    liveState.value = live;
  });
  unsubscribeUpdate = window.pakita.app.onUpdateAvailable((available) => {
    update.value = available;
  });
  update.value = await window.pakita.app.getUpdate();
  liveState.value = await window.pakita.live.getState();
  await refresh();
});
onUnmounted(() => {
  unsubscribe?.();
  unsubscribeUpdate?.();
});
</script>

<template>
  <div class="app">
    <LossDialog />
    <p v-if="update" class="update" role="status" data-testid="update-banner">
      <AppIcon name="sparkle" class="update-icon" />
      <span class="grow">Pakita {{ update.version }} is available.</span>
      <button class="size-sm primary" @click="openUpdate">
        <AppIcon name="download" />
        Download
      </button>
      <button
        v-tooltip="'Dismiss'"
        class="size-sm ghost icon-only"
        aria-label="Dismiss"
        @click="update = null"
      >
        <AppIcon name="x" />
      </button>
    </p>
    <div class="body">
      <div class="screen">
        <KeepAlive :include="keptViews" :max="1">
          <div v-if="screen === 'loading'" class="loading">
            <img :src="pakitaMark" alt="" width="56" height="56" />
            <p class="muted">Loading…</p>
          </div>
          <ConnectView
            v-else-if="screen === 'connect'"
            :initial-address="state?.serverOrigin ?? null"
            :can-go-back="Boolean(state?.serverOrigin)"
            @connected="onConnected"
            @back="keepServer"
          />
          <SignInView
            v-else-if="screen === 'sign-in'"
            :server-origin="state?.serverOrigin ?? ''"
            :unsaved-for="
              hasUnsavedChanges ? (state?.account?.email ?? null) : null
            "
            :can-go-back="canGoBack"
            @signed-in="refresh"
            @change-server="changeServer"
            @back="screen = 'main'"
          />
          <ChangePasswordView
            v-else-if="screen === 'change-password' && state?.account"
            :account="state.account"
            @changed="refresh"
            @signed-out="refresh"
          />
          <WorkspaceView
            v-else-if="screen === 'workspace'"
            :can-go-back="canGoBack"
            :opens-only-church="!isChurchListRequested"
            @selected="onChurchSelected"
            @back="backToLibrary"
            @signed-out="onSignedOut"
          />
          <ServerView
            v-else-if="screen === 'server' && state?.account && capabilities"
            :account="state.account"
            :capabilities="capabilities"
            @signed-out="refresh"
          />
          <MainView
            v-else-if="screen === 'main' && state?.account"
            ref="mainView"
            :key="libraryKey"
            :account="state.account"
            :workspace-id="state.workspaceId ?? ''"
            :live="liveState"
            @mode="mainMode = $event"
            @signed-out="refresh"
            @sign-in="screen = 'sign-in'"
            @state-changed="refresh"
            @change-workspace="showChurchList"
          />
        </KeepAlive>
      </div>
      <LivePanel
        v-if="isLivePanelShown"
        :state="liveState"
        :backgrounds="liveBackgrounds"
        :can-edit="screen === 'main'"
        @edit="mainView?.editSong($event)"
      />
    </div>
  </div>
</template>

<style scoped>
.app {
  display: flex;
  flex-direction: column;
  height: 100vh;
  background: var(--bg);
}

.update {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.45rem 0.75rem 0.45rem 1rem;
  font-weight: 500;
  color: var(--text);
  background:
    linear-gradient(90deg, rgb(122 77 255 / 0.22), rgb(34 211 238 / 0.1)),
    var(--canvas);
  border-bottom: 1px solid var(--border);
}

.update-icon {
  color: var(--brand-cyan);
}

.body {
  flex: 1;
  min-height: 0;
  display: flex;
}

.screen {
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
}

.loading {
  height: 100%;
  display: grid;
  place-content: center;
  justify-items: center;
  gap: 1rem;
}

.loading img {
  animation: breathe 1.6s var(--ease-out) infinite alternate;
  filter: drop-shadow(0 12px 28px rgb(98 72 255 / 0.55));
}

@keyframes breathe {
  from {
    opacity: 0.55;
    transform: scale(0.96);
  }
}
</style>
