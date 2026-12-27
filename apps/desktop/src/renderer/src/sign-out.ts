import type { Ref } from 'vue';

import { messageOf } from './errors';

/**
 * The "Sign out" action every signed-in screen offers. It is refused while
 * presenting, and `errorMessage` then says why: the screen must show it
 * wherever the button can be pressed, or pressing it seems to do nothing.
 */
export function useSignOut(
  errorMessage: Ref<string | null>,
  onSignedOut: () => void,
): () => Promise<void> {
  return async () => {
    errorMessage.value = null;
    try {
      if ((await window.pakita.live.getState()).isLive) {
        errorMessage.value = 'Stop presenting before signing out.';
        return;
      }
      await window.pakita.account.signOut();
    } catch (error) {
      errorMessage.value = messageOf(error);
      return;
    }
    onSignedOut();
  };
}
