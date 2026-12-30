import { Errors } from '../errors/errors';

/** What a create needs to know of the row already holding its id. */
export const RETRIED_CREATE_SELECT = {
  workspaceId: true,
  createdBy: true,
  deletedAt: true,
} as const;

interface RetriedCreateRow {
  readonly workspaceId: string;
  readonly createdBy: string | null;
  readonly deletedAt: Date | null;
}

/**
 * Whether a create whose id the client made is a repeat of one that already
 * succeeded (its response was lost on a weak connection): the same person's
 * live row, in the same workspace. The caller then answers with that row
 * instead of writing a second one. Any other row under that id is a conflict,
 * which says nothing about whose it is.
 *
 * Call it once the transaction holds the workspace's sync counter, so two
 * copies of one request cannot both find nothing.
 */
export function isRetriedCreate<Held extends RetriedCreateRow>(
  held: Held | null,
  workspaceId: string,
  actorId: string,
): held is Held {
  if (!held) return false;
  if (
    held.workspaceId === workspaceId &&
    held.createdBy === actorId &&
    held.deletedAt === null
  ) {
    return true;
  }
  throw Errors.resourceConflict('This id is already in use');
}
