import { shallowRef } from 'vue';

import type { UnsentKind } from '../../shared/ipc-contract';

/** "1 change", "3 changes". */
export const changesText = (count: number): string =>
  `${count} ${count === 1 ? 'change' : 'changes'}`;

const KIND_NAMES: Record<UnsentKind, string> = {
  song: 'Song',
  playlist: 'Playlist',
  background: 'Background',
  defaultStyle: 'Style',
};

/** What a change is to, in a word, beside its name. */
export const kindNameOf = (kind: UnsentKind): string => KIND_NAMES[kind];

export interface LossQuestion {
  readonly title: string;
  readonly text: string;
  readonly keepLabel: string;
  readonly loseLabel: string;
  readonly answer: (isLosing: boolean) => void;
}

/** What LossDialog (App.vue) shows: a question, or that uploading goes on. */
export const lossQuestion = shallowRef<LossQuestion | null>(null);
export const isUploadingBeforeSignOut = shallowRef(false);

/** Asks before changes that exist only on this laptop are lost. */
export function askToLose(
  question: Omit<LossQuestion, 'answer'>,
): Promise<boolean> {
  return new Promise((resolve) => {
    lossQuestion.value = {
      ...question,
      answer: (isLosing) => {
        lossQuestion.value = null;
        resolve(isLosing);
      },
    };
  });
}
