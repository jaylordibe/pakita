<script setup lang="ts">
import { onMounted, ref } from 'vue';

import type { WorkspaceSummary } from '../../../shared/ipc-contract';
import pakitaMark from '../assets/pakita-mark.png';
import AppIcon from '../components/AppIcon.vue';
import { messageOf } from '../errors';
import { useSignOut } from '../sign-out';

const props = defineProps<{
  canGoBack: boolean;
  /**
   * At sign-in, a person with exactly one church goes straight into it.
   * False when the operator asked for the list ("Change church").
   */
  opensOnlyChurch: boolean;
}>();
const emit = defineEmits<{
  selected: [workspaceId: string];
  back: [];
  signedOut: [];
}>();

const workspaces = ref<WorkspaceSummary[] | null>(null);
const errorMessage = ref<string | null>(null);
const isBusy = ref(false);
const invitationCode = ref('');
/** The church being opened without asking, while it opens. */
const openingName = ref<string | null>(null);

const signOut = useSignOut(errorMessage, () => emit('signedOut'));

/** Joins the church an administrator gave this person a code for. */
async function join(): Promise<void> {
  const code = invitationCode.value.trim();
  if (!code) return;
  errorMessage.value = null;
  isBusy.value = true;
  try {
    const workspaceId = await window.pakita.invitations.accept(code);
    invitationCode.value = '';
    isBusy.value = false;
    await select(workspaceId);
  } catch (error) {
    errorMessage.value = messageOf(error);
    isBusy.value = false;
  }
}

async function load(): Promise<void> {
  errorMessage.value = null;
  isBusy.value = true;
  try {
    workspaces.value = await window.pakita.workspaces.list();
  } catch (error) {
    errorMessage.value = messageOf(error);
    return;
  } finally {
    isBusy.value = false;
  }
  const [only, ...others] = workspaces.value;
  if (props.opensOnlyChurch && only && others.length === 0) {
    openingName.value = only.name;
    await select(only.id);
    // On failure the error shows with the list, to choose again.
    openingName.value = null;
  }
}
onMounted(load);

async function select(workspaceId: string): Promise<void> {
  isBusy.value = true;
  try {
    await window.pakita.workspaces.select(workspaceId);
    emit('selected', workspaceId);
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isBusy.value = false;
  }
}
</script>

<template>
  <div class="auth">
    <div class="card">
      <img class="card-mark" :src="pakitaMark" alt="" width="48" height="48" />
      <div class="card-head">
        <h1>Choose your church</h1>
        <p v-if="openingName" class="muted" role="status">
          Opening {{ openingName }}…
        </p>
        <p v-else-if="workspaces === null && !errorMessage" class="muted">
          Loading…
        </p>
        <p v-else-if="workspaces?.length === 0" class="muted">
          Your account does not belong to a church yet. Ask your church's
          administrator for an invitation code, and enter it below.
        </p>
      </div>
      <ul v-if="workspaces?.length && !openingName" class="churches">
        <li v-for="workspace in workspaces" :key="workspace.id">
          <button
            class="church"
            :data-testid="`workspace-${workspace.slug}`"
            :disabled="isBusy"
            @click="select(workspace.id)"
          >
            <span class="church-icon"><AppIcon name="church" /></span>
            <span class="grow">{{ workspace.name }}</span>
            <AppIcon name="chevron-right" class="chevron" />
          </button>
        </li>
      </ul>
      <form v-if="!openingName" class="create" @submit.prevent="join">
        <input
          v-model="invitationCode"
          spellcheck="false"
          autocomplete="off"
          placeholder="Invitation code"
          aria-label="Invitation code"
          data-testid="invitation-code"
        />
        <button
          type="submit"
          :disabled="isBusy || !invitationCode.trim()"
          data-testid="invitation-join"
        >
          <AppIcon name="arrow-right" />
          Join church
        </button>
      </form>
      <p v-if="errorMessage" class="error" role="alert">
        <AppIcon name="alert" />
        <span>{{ errorMessage }}</span>
      </p>
      <button
        v-if="workspaces === null && errorMessage"
        type="button"
        :disabled="isBusy"
        data-testid="churches-retry"
        @click="load"
      >
        Try again
      </button>
      <button
        v-if="canGoBack"
        type="button"
        class="ghost back"
        @click="emit('back')"
      >
        <AppIcon name="arrow-left" />
        Back to the library
      </button>
      <button
        type="button"
        class="ghost back"
        data-testid="sign-out"
        :disabled="isBusy"
        @click="signOut"
      >
        <AppIcon name="log-out" />
        Sign out
      </button>
    </div>
  </div>
</template>

<style scoped>
.churches {
  display: grid;
  gap: 0.4rem;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 18rem;
  overflow: auto;
}

.church {
  width: 100%;
  min-height: 3rem;
  justify-content: flex-start;
  gap: 0.75rem;
  padding: 0 0.75rem 0 0.5rem;
  text-align: left;
  font-size: 0.9rem;
  background: var(--surface);
}

.church:hover:not(:disabled) {
  background: var(--accent-softer);
  border-color: rgb(139 108 255 / 0.45);
}

.church-icon {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: 8px;
  color: #d6ccff;
  background: var(--accent-soft);
}

.chevron {
  color: var(--text-faint);
  transition: transform 160ms var(--ease-out);
}

.church:hover .chevron {
  color: var(--text);
  transform: translateX(2px);
}

.create {
  display: flex;
  gap: 0.5rem;
  padding-top: 1.1rem;
  border-top: 1px solid var(--border);
}

.create input {
  flex: 1;
}

.back {
  justify-self: start;
  margin: -0.4rem 0 -0.6rem -0.6rem;
}
</style>
