import {
  computed,
  type ComputedRef,
  onScopeDispose,
  shallowReactive,
  shallowRef,
  watch,
} from 'vue';

// The one guard over unsaved work. Whatever holds edits says so with
// `useUnsavedChanges`; whatever would throw them away goes through `leave`,
// which asks first (LeavePrompt.vue draws the question). The main process is
// told too (App.vue), so closing the window or quitting asks as well.

interface PendingLeave {
  readonly message: string;
  /** Throws the edits away and goes where the operator was going. */
  readonly leave: () => void;
}

const editors = shallowReactive(
  new Map<symbol, { hasChanges: ComputedRef<boolean>; message: string }>(),
);
const pending = shallowRef<PendingLeave | null>(null);

export const hasUnsavedChanges = computed(() =>
  [...editors.values()].some((editor) => editor.hasChanges.value),
);
/** The question waiting for the operator's answer; null when there is none. */
export const pendingLeave = computed(() => pending.value);

// Saved, or put back as they were: there is nothing left to ask about.
watch(
  hasUnsavedChanges,
  (hasChanges) => {
    if (!hasChanges) pending.value = null;
  },
  { flush: 'sync' },
);

/**
 * Declares edits that leaving would lose, for as long as the component
 * lives. `message` says what is lost.
 */
export function useUnsavedChanges(
  hasChanges: () => boolean,
  message: string,
): void {
  const key = Symbol('editor');
  editors.set(key, { hasChanges: computed(hasChanges), message });
  onScopeDispose(() => editors.delete(key));
}

/** Runs `then`, after asking when there are unsaved changes. */
export function leave(then: () => void, message?: string): void {
  const editor = [...editors.values()].find((each) => each.hasChanges.value);
  if (!editor) {
    then();
    return;
  }
  pending.value = {
    message: message ?? editor.message,
    leave: () => {
      pending.value = null;
      then();
    },
  };
}

export function keepEditing(): void {
  pending.value = null;
}
