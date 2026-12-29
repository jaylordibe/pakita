import type { UnsentKind } from '../../shared/ipc-contract';
import { ApiError, ServerUnreachableError } from '../api/api-client';
import { SignInRequiredError } from '../auth/session';
import type { DatabaseClient } from '../database/database-client';
import type { UnsentUpload } from '../database/unsent-store';

export interface UploadDependencies {
  /** Sends one write; its answer's `syncVersion`, null for a deletion. */
  send(request: {
    readonly method: 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    /** Under the workspace, e.g. `songs/<id>`. */
    readonly path: string;
    readonly kind: UnsentKind;
    readonly body?: object;
  }): Promise<number | null>;
  /** Throws when this server cannot take what this app sends. */
  checkServer(): Promise<void>;
  readonly database: Pick<
    DatabaseClient,
    'listUploads' | 'markSending' | 'markSent' | 'setUnsentProblem'
  >;
}

// A playlist names songs, so songs go first.
const UPLOAD_ORDER: readonly UnsentKind[] = [
  'song',
  'background',
  'defaultStyle',
  'playlist',
];

const COLLECTIONS: Record<UnsentKind, string> = {
  song: 'songs',
  background: 'backgrounds',
  defaultStyle: 'default-styles',
  playlist: 'playlists',
};

/** Answers a later try can change; anything else in the 400s is a refusal. */
const PASSING_STATUSES = new Set([401, 408, 425, 429]);

/**
 * Uploads a workspace's unsent changes, one after another. Returns whether
 * the server's copy must be pulled again: something was sent, or the server
 * holds something newer (`UnsentStore.reconcile` then settles each change).
 *
 * A change that needs the operator's choice is left alone. One the server
 * refused is tried again at the next synchronisation — a permission given
 * back or a server since updated then settles it — but once per run:
 * `refused` holds those already tried.
 */
export async function uploadUnsent(
  workspaceId: string,
  { send, checkServer, database }: UploadDependencies,
  refused: Set<string>,
): Promise<boolean> {
  const uploads = await database.listUploads(workspaceId);
  const ordered = UPLOAD_ORDER.flatMap((kind) =>
    uploads.filter((upload) => upload.kind === kind),
  );
  // Songs made here that the server does not have yet: a playlist naming one
  // waits for it.
  const missingSongs = new Set(
    uploads
      .filter((upload) => upload.kind === 'song' && upload.baseVersion === null)
      .map((upload) => upload.id),
  );
  let isServerChecked = false;
  let needsPull = false;
  let failure: unknown = null;
  for (const upload of ordered) {
    const { kind, id, revision, problem } = upload;
    const key = `${kind} ${id} ${revision}`;
    if (problem === 'conflict' || problem === 'deleted' || refused.has(key)) {
      continue;
    }
    if (kind === 'playlist' && namesAny(upload.input, missingSongs)) continue;
    // Before the first one: an older server would refuse each change for a
    // reason that is not the operator's to settle.
    if (!isServerChecked) {
      await checkServer();
      isServerChecked = true;
    }
    try {
      const sending = await database.markSending(
        workspaceId,
        kind,
        id,
        revision,
      );
      if (sending === 'superseded') continue;
      const syncVersion = await send(requestFor(upload));
      if (sending === 'sending') {
        await database.markSent(workspaceId, kind, id, revision, syncVersion);
      }
      missingSongs.delete(id);
      needsPull = true;
    } catch (error) {
      // The rest would fail the same way.
      if (
        error instanceof ServerUnreachableError ||
        error instanceof SignInRequiredError
      ) {
        throw error;
      }
      const outcome = outcomeOf(error, upload);
      if (outcome === 'pull') {
        needsPull = true;
      } else if (outcome === 'gone') {
        await database.markSent(workspaceId, kind, id, revision, null);
        needsPull = true;
      } else if (outcome === 'id-in-use') {
        // It arrived once and was deleted since, unless the pull finds it.
        await database.setUnsentProblem(
          workspaceId,
          kind,
          id,
          revision,
          'deleted',
          null,
        );
        needsPull = true;
      } else if (outcome === 'refused') {
        refused.add(key);
        await database.setUnsentProblem(
          workspaceId,
          kind,
          id,
          revision,
          'refused',
          (error as ApiError).message,
        );
      } else {
        // A fault with this one change never holds up the others.
        failure ??= error;
      }
    }
  }
  if (failure) throw failure as Error;
  return needsPull;
}

function requestFor(
  upload: UnsentUpload,
): Parameters<UploadDependencies['send']>[0] {
  const { kind, id, baseVersion, input } = upload;
  const collection = COLLECTIONS[kind];
  const path = `${collection}/${id}`;
  if (input === null) return { method: 'DELETE', path, kind };
  const body = input as object;
  if (kind === 'defaultStyle') return { method: 'PUT', path, kind, body };
  if (baseVersion === null) {
    return { method: 'POST', path: collection, kind, body: { ...body, id } };
  }
  return {
    method: 'PATCH',
    path,
    kind,
    // A background has no such check: its last upload wins.
    body:
      kind === 'background'
        ? body
        : { ...body, expectedSyncVersion: baseVersion },
  };
}

function outcomeOf(
  error: unknown,
  upload: UnsentUpload,
): 'pull' | 'gone' | 'id-in-use' | 'refused' | 'failed' {
  if (!(error instanceof ApiError)) return 'failed';
  const { status, errorCode } = error;
  if (status === 404) return upload.input === null ? 'gone' : 'pull';
  const isCreate = upload.input !== null && upload.baseVersion === null;
  if (errorCode === 'RESOURCE_CONFLICT') return isCreate ? 'id-in-use' : 'pull';
  // The same create, still being written by a request that timed out here.
  if (errorCode === 'UNIQUE_CONSTRAINT_VIOLATION' && isCreate) return 'pull';
  return status >= 400 && status < 500 && !PASSING_STATUSES.has(status)
    ? 'refused'
    : 'failed';
}

function namesAny(input: unknown, songIds: ReadonlySet<string>): boolean {
  const items =
    (input as { items?: ReadonlyArray<{ songId?: string }> } | null)?.items ??
    [];
  return items.some((item) => item.songId && songIds.has(item.songId));
}
