import type { Ref } from 'vue';

import { messageOf } from './errors';
import { askToLose, changesText, isUploadingBeforeSignOut } from './unsent';

/** Said only when it takes this long: usually there is nothing to upload. */
const UPLOADING_NOTE_DELAY_MILLISECONDS = 300;

/**
 * The "Sign out" action every signed-in screen offers. It is refused while
 * presenting, and `errorMessage` then says why: the screen must show it
 * wherever the button can be pressed, or pressing it seems to do nothing.
 *
 * Changes saved on this laptop are uploaded first; if some cannot be, the
 * operator chooses between staying signed in and losing them.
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
      const note = setTimeout(
        () => (isUploadingBeforeSignOut.value = true),
        UPLOADING_NOTE_DELAY_MILLISECONDS,
      );
      const warning = await window.pakita.account.signOut().finally(() => {
        clearTimeout(note);
        isUploadingBeforeSignOut.value = false;
      });
      if (warning) {
        const { unsentCount } = warning;
        const isLosing = await askToLose({
          ...(unsentCount === null
            ? {
                title: 'Some changes may not have been uploaded',
                text: 'Pakita cannot read what is saved on this laptop right now, so it cannot tell. Signing out removes it for good. Staying signed in and restarting Pakita may bring it back.',
                loseLabel: 'Sign out anyway',
              }
            : {
                title: `${changesText(unsentCount)} ${unsentCount === 1 ? 'has' : 'have'} not been uploaded`,
                text: 'What you saved is only on this laptop so far. Signing out removes it for good. To keep it, stay signed in until the laptop is online again.',
                loseLabel: 'Sign out and lose them',
              }),
          keepLabel: 'Stay signed in',
        });
        if (!isLosing) return;
        await window.pakita.account.signOut(true);
      }
    } catch (error) {
      errorMessage.value = messageOf(error);
      return;
    }
    onSignedOut();
  };
}
