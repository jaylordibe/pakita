<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';

import { apiConstraints } from '../../../shared/api/constraints';
import type {
  IssuedPassword,
  ListedAccount,
} from '../../../shared/ipc-contract';
import {
  affiliationLabel,
  churchMembershipLabel,
  roleLabel,
} from '../../../shared/role-labels';
import { messageOf } from '../errors';
import { useServerList } from '../server-list';
import AppIcon from './AppIcon.vue';
import IssuedSecret from './IssuedSecret.vue';
import { vTooltip } from '../tooltip';

// The church server's accounts, for its administrator: Pakita has no public
// sign-up, so every account is created here, with a one-time password the
// person replaces at their first sign-in. A forgotten password is replaced
// the same way, and a wrong name, email or username is corrected here. Each
// account shows what it belongs to: the server's staff hold platform roles;
// everyone else belongs to churches, or to none yet.
// The list is searched and paged on the server.

const limits = apiConstraints.CreateUserDto;

const people = useServerList((query) => window.pakita.accounts.list(query));
const { search, items: accounts, hasMore, isLoading } = people;
/** Kept apart from the list: a new search must not close the open account. */
const selected = ref<ListedAccount | null>(null);
const isCreating = ref(false);
/** Correcting the selected account's name, email or username. */
const isEditing = ref(false);
const isBusy = ref(false);
const errorMessage = ref<string | null>(null);
const issued = ref<IssuedPassword | null>(null);

const blank = () => ({ email: '', username: '', firstName: '', lastName: '' });
const form = reactive(blank());

/** The server cannot remove a username once set, so editing keeps one. */
const hasUsername = computed(
  () => isEditing.value && Boolean(selected.value?.username),
);

const shownError = computed(
  () => errorMessage.value ?? people.errorMessage.value,
);

/** The email the open form started with, to say when sign-in will change. */
const originalEmail = ref('');
const isEmailChanged = computed(
  () =>
    isEditing.value &&
    form.email.trim().toLowerCase() !== originalEmail.value.toLowerCase(),
);

function startNew(): void {
  Object.assign(form, blank());
  selected.value = null;
  issued.value = null;
  errorMessage.value = null;
  isEditing.value = false;
  isCreating.value = true;
}

function open(account: ListedAccount): void {
  selected.value = account;
  isCreating.value = false;
  isEditing.value = false;
  issued.value = null;
  errorMessage.value = null;
}

function startEdit(): void {
  const account = selected.value;
  if (!account) return;
  Object.assign(form, {
    email: account.email,
    username: account.username ?? '',
    firstName: account.firstName,
    lastName: account.lastName,
  });
  originalEmail.value = account.email;
  issued.value = null;
  errorMessage.value = null;
  isEditing.value = true;
}

function cancelEdit(): void {
  isEditing.value = false;
  errorMessage.value = null;
}

function submit(): Promise<void> {
  return isEditing.value ? save() : create();
}

async function create(): Promise<void> {
  errorMessage.value = null;
  isBusy.value = true;
  try {
    issued.value = await window.pakita.accounts.create({
      email: form.email.trim(),
      username: form.username.trim() || null,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
    });
    isCreating.value = false;
    // Just created: it belongs to nothing yet.
    selected.value = {
      ...issued.value.account,
      platformRoles: [],
      churches: [],
    };
    await people.reload();
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isBusy.value = false;
  }
}

async function save(): Promise<void> {
  const account = selected.value;
  if (!account) return;
  errorMessage.value = null;
  isBusy.value = true;
  try {
    const updated = await window.pakita.accounts.update(account.id, {
      email: form.email.trim(),
      username: form.username.trim() || null,
      firstName: form.firstName.trim(),
      lastName: form.lastName.trim(),
    });
    selected.value = { ...account, ...updated };
    isEditing.value = false;
    await people.reload();
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isBusy.value = false;
  }
}

async function resetPassword(): Promise<void> {
  const account = selected.value;
  if (!account) return;
  errorMessage.value = null;
  isBusy.value = true;
  try {
    issued.value = await window.pakita.accounts.resetPassword(account.id);
    selected.value = { ...account, ...issued.value.account };
    await people.reload();
  } catch (error) {
    errorMessage.value = messageOf(error);
  } finally {
    isBusy.value = false;
  }
}

onMounted(() => void people.reload());
</script>

<template>
  <div class="panel">
    <aside class="panel-list">
      <div class="panel-head">
        <h1>People</h1>
        <button
          v-tooltip="`New account`"
          class="ghost icon-only"
          data-testid="account-new"
          aria-label="New account"
          @click="startNew"
        >
          <AppIcon name="plus" />
        </button>
      </div>
      <div class="search-field">
        <AppIcon name="search" />
        <input
          v-model="search"
          type="search"
          placeholder="Search people"
          aria-label="Search people"
        />
      </div>
      <ul class="list">
        <li v-for="account in accounts" :key="account.id">
          <button
            v-tooltip.truncated="`${account.displayName} — ${account.email}`"
            class="list-item"
            :aria-current="account.id === selected?.id ? 'true' : undefined"
            :data-testid="`account-${account.email}`"
            @click="open(account)"
          >
            <span class="item-title">{{ account.displayName }}</span>
            <span class="item-sub">{{ account.email }}</span>
            <span
              class="item-sub affiliation"
              :class="{
                unaffiliated:
                  account.platformRoles.length === 0 &&
                  account.churches.length === 0,
              }"
              data-testid="account-affiliation"
              >{{ affiliationLabel(account) }}</span
            >
          </button>
        </li>
        <li v-if="accounts.length === 0 && !isLoading" class="list-empty">
          {{ search.trim() ? 'Nobody matches.' : 'No accounts yet.' }}
        </li>
        <li v-if="hasMore">
          <button
            class="ghost size-sm list-more"
            :disabled="isLoading"
            data-testid="accounts-show-more"
            @click="people.loadMore"
          >
            {{ isLoading ? 'Loading…' : 'Show more' }}
          </button>
        </li>
      </ul>
    </aside>

    <main class="panel-content">
      <form
        v-if="isCreating || (isEditing && selected)"
        class="editor"
        @submit.prevent="submit"
      >
        <div v-if="isEditing && selected" class="page-head">
          <div class="titles">
            <h2>Edit {{ selected.displayName }}</h2>
            <p class="muted">
              Their password, churches and roles stay as they are.
            </p>
          </div>
          <button
            type="button"
            :disabled="isBusy"
            data-testid="account-edit-cancel"
            @click="cancelEdit"
          >
            Cancel
          </button>
          <button
            class="primary"
            type="submit"
            :disabled="isBusy"
            data-testid="account-save"
          >
            <AppIcon name="check" />
            {{ isBusy ? 'Saving…' : 'Save' }}
          </button>
        </div>
        <div v-else class="page-head">
          <div class="titles">
            <h2>New account</h2>
            <p class="muted">
              For someone who will own or join a church. The account starts in
              no church: make it a church's owner in Churches, or have a
              church's owner invite it. Pakita makes a one-time password for you
              to pass on; the person chooses their own when they first sign in.
            </p>
          </div>
          <button
            class="primary"
            type="submit"
            :disabled="isBusy"
            data-testid="account-create"
          >
            <AppIcon name="check" />
            {{ isBusy ? 'Creating…' : 'Create account' }}
          </button>
        </div>
        <div class="fields">
          <label>
            First name
            <input
              v-model="form.firstName"
              data-testid="account-first-name"
              :maxlength="limits.firstName.maxLength"
              required
            />
          </label>
          <label>
            Last name
            <input
              v-model="form.lastName"
              data-testid="account-last-name"
              :maxlength="limits.lastName.maxLength"
              required
            />
          </label>
          <label>
            Email
            <input
              v-model="form.email"
              data-testid="account-email"
              type="email"
              spellcheck="false"
              required
            />
          </label>
          <label>
            {{ hasUsername ? 'Username' : 'Username (optional)' }}
            <input
              v-model="form.username"
              v-tooltip="`Letters, numbers, dot, underscore and dash`"
              data-testid="account-username"
              spellcheck="false"
              :minlength="limits.username.minLength"
              :maxlength="limits.username.maxLength"
              :pattern="limits.username.pattern"
              :required="hasUsername"
            />
          </label>
        </div>
        <p
          v-if="isEmailChanged"
          class="muted"
          data-testid="account-email-change-note"
        >
          They will be signed out, and sign in with the new email from now on.
          Let them know.
        </p>
      </form>

      <template v-else-if="selected">
        <div class="page-head">
          <div class="titles">
            <h2>{{ selected.displayName }}</h2>
            <p>
              {{ selected.email
              }}<template v-if="selected.username">
                · {{ selected.username }}</template
              >
            </p>
          </div>
          <button
            :disabled="isBusy"
            data-testid="account-edit"
            @click="startEdit"
          >
            <AppIcon name="pencil" />
            Edit
          </button>
          <button
            :disabled="isBusy"
            data-testid="account-reset-password"
            @click="resetPassword"
          >
            <AppIcon name="key" />
            {{ isBusy ? 'Resetting…' : 'Reset password' }}
          </button>
        </div>
        <section class="belongs" data-testid="account-belongs">
          <h3>Belongs to</h3>
          <ul v-if="selected.platformRoles.length > 0">
            <li v-for="role in selected.platformRoles" :key="role">
              This server's staff: {{ roleLabel(role) }}. Belongs to no church.
            </li>
          </ul>
          <ul v-else-if="selected.churches.length > 0">
            <li v-for="church in selected.churches" :key="church.id">
              {{ churchMembershipLabel(church) }}
            </li>
          </ul>
          <p v-else class="muted">
            No church yet. Make them a church's owner in Churches, or have a
            church's owner invite them.
          </p>
        </section>
        <p class="muted">
          <template v-if="!selected.isActive"
            >This account is disabled.
          </template>
          <template v-if="selected.isPasswordChangeRequired">
            Has not yet chosen their own password.
          </template>
          <template v-else-if="selected.isActive">
            Resetting the password signs this person out everywhere and gives
            them a one-time password to replace.
          </template>
        </p>
      </template>

      <div v-else-if="!issued" class="empty">
        <span class="empty-mark"><AppIcon name="people" /></span>
        <p>Choose a person, or create an account for someone new.</p>
      </div>

      <IssuedSecret
        v-if="issued"
        :label="`One-time password for ${issued.account.displayName}`"
        :secret="issued.temporaryPassword"
        :instructions="`Give it to them with their email (${issued.account.email}). They sign in with it, then choose their own password.`"
        @done="issued = null"
      />

      <p v-if="shownError" class="error" role="alert">
        <AppIcon name="alert" />
        <span>{{ shownError }}</span>
      </p>
    </main>
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  gap: 1.2rem;
}

.fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
  gap: 0.9rem 1.2rem;
}

.fields input {
  width: 100%;
}

.affiliation {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.affiliation.unaffiliated {
  color: var(--text-faint);
}

.belongs {
  margin-bottom: 1.25rem;
}

.belongs h3 {
  margin: 0 0 0.5rem;
  font-size: 0.82rem;
  color: var(--text-muted);
}

.belongs ul {
  display: grid;
  gap: 0.35rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
