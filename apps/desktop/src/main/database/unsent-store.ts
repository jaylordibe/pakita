import type Database from 'better-sqlite3';

import type { UnsentKind, UnsentState } from '../../shared/ipc-contract';
import { contentTextOf } from './content-text';

/** A change made on this laptop that the server does not have yet. */
export interface UnsentUpload {
  readonly kind: UnsentKind;
  readonly id: string;
  /** Which save this is; a newer save of the same item has another. */
  readonly revision: number;
  /** The server version it was made from; null: made on this laptop. */
  readonly baseVersion: number | null;
  /** What to send; null: the item was deleted. */
  readonly input: unknown;
  readonly problem: Exclude<UnsentState, 'waiting'> | null;
}

export interface UnsentSummary {
  readonly kind: UnsentKind;
  readonly id: string;
  readonly name: string;
  readonly isDeletion: boolean;
  readonly state: UnsentState;
  readonly message: string | null;
}

export interface UnsentCount {
  readonly workspaceId: string;
  /** Every change not uploaded, those needing a choice included. */
  readonly unsentCount: number;
  /** Those that upload only once the operator chooses or changes them. */
  readonly problemCount: number;
}

export interface UnsentSave {
  readonly workspaceId: string;
  readonly kind: UnsentKind;
  readonly id: string;
  readonly isNew: boolean;
  /** The `syncVersion` the edit was made from; undefined: save regardless. */
  readonly expectedVersion?: number | undefined;
  readonly input: unknown;
  readonly payload: Record<string, unknown>;
}

/**
 * What to do with an upload about to be sent: `superseded` — changed, deleted
 * or let go since it was listed, so not to be sent; `unconfirmed` — a create
 * sent before with other content and never answered, so the server answers for
 * whichever content it took, and only the next pull tells which.
 */
export type SendingState = 'sending' | 'unconfirmed' | 'superseded';

interface Row {
  readonly id: string;
  readonly kind: UnsentKind;
  readonly revision: number;
  readonly baseVersion: number | null;
  readonly baseEpoch: string | null;
  readonly input: string | null;
  readonly payload: string | null;
  readonly sentPayload: string | null;
  readonly isSent: number;
  readonly problem: Exclude<UnsentState, 'waiting'> | null;
  readonly problemMessage: string | null;
}

interface StoredCopy {
  readonly syncVersion: number;
  readonly payload: string;
}

const COLUMNS = `id, kind, revision, base_version AS baseVersion,
  base_epoch AS baseEpoch, input, payload, sent_payload AS sentPayload,
  is_sent AS isSent, problem, problem_message AS problemMessage`;

const STORED_COPY: Record<UnsentKind, string> = {
  song: 'SELECT sync_version AS syncVersion, payload FROM songs WHERE workspace_id = ? AND id = ?',
  playlist:
    'SELECT sync_version AS syncVersion, payload FROM playlists WHERE workspace_id = ? AND id = ?',
  background:
    'SELECT sync_version AS syncVersion, payload FROM backgrounds WHERE workspace_id = ? AND id = ?',
  style:
    'SELECT sync_version AS syncVersion, payload FROM styles WHERE workspace_id = ? AND id = ?',
};

/**
 * Kinds uploaded without asking whose copy to keep: a look is small, and the
 * operator sees it at once.
 */
export const LAST_UPLOAD_WINS: ReadonlySet<UnsentKind> = new Set([
  'background',
  'style',
]);

/**
 * The changes made on this laptop that the server does not have yet, kept
 * apart from the synchronised copy so that a synchronisation never overwrites
 * one. An item has at most one: saving it again replaces the change, and the
 * server gets the latest. Reads show a change over the synchronised copy (see
 * ContentStore).
 *
 * Its life: saved here → sent (`markSending`, then `markSent`) → gone once the
 * server's own copy has arrived (`reconcile`, after every complete pull). A
 * lost answer needs no guess: `reconcile` recognises what was sent in what
 * arrived.
 *
 * A saved change shows its `revision` as its `syncVersion`. Revisions start
 * above any server version (a 32-bit integer), so one number tells which copy
 * an edit was made from, uploaded or not.
 */
export class UnsentStore {
  constructor(private readonly database: Database.Database) {}

  /** Keeps a save; `null` when the item changed since the edit began. */
  save(change: UnsentSave): Record<string, unknown> | null {
    const { workspaceId, kind, id } = change;
    return this.database.transaction(() => {
      const held = this.find(workspaceId, kind, id);
      const stored = this.storedCopy(workspaceId, kind, id);
      const { expectedVersion } = change;
      if (
        expectedVersion !== undefined &&
        (held || stored) &&
        !this.isCurrent(workspaceId, kind, id, expectedVersion, held, stored)
      ) {
        return null;
      }
      if (kind === 'style') this.releaseDefaults(workspaceId, change.payload);
      const revision = this.nextRevision();
      const payload = { ...change.payload, syncVersion: revision };
      const isDeletedElsewhere = !change.isNew && !held && !stored;
      // Saving regardless takes the server's latest copy as seen.
      const isAccepting = expectedVersion === undefined && stored !== null;
      const isKept = held !== null && !isAccepting;
      this.write(workspaceId, {
        kind,
        id,
        revision,
        baseVersion: isKept
          ? held.baseVersion
          : (stored?.syncVersion ??
            (isDeletedElsewhere ? (expectedVersion ?? 1) : null)),
        baseEpoch: isKept ? held.baseEpoch : this.epochOf(workspaceId),
        input: JSON.stringify(change.input),
        payload: JSON.stringify(payload),
        sentPayload: held?.sentPayload ?? null,
        isSent: 0,
        // A refusal was about the content just replaced; a choice between
        // two copies is still to be made.
        problem: isDeletedElsewhere
          ? 'deleted'
          : isKept && held.problem !== 'refused'
            ? held.problem
            : null,
        problemMessage: null,
      });
      return payload;
    })();
  }

  /** Keeps a deletion. An item the server never had is simply gone. */
  delete(workspaceId: string, kind: UnsentKind, id: string): void {
    this.database.transaction(() => {
      const held = this.find(workspaceId, kind, id);
      const stored = this.storedCopy(workspaceId, kind, id);
      const isUnknownToServer =
        !stored && (!held || (held.baseVersion === null && !held.sentPayload));
      if (isUnknownToServer) {
        this.remove(workspaceId, kind, id);
        return;
      }
      this.write(workspaceId, {
        kind,
        id,
        revision: this.nextRevision(),
        baseVersion: held?.baseVersion ?? stored?.syncVersion ?? null,
        baseEpoch: held?.baseEpoch ?? this.epochOf(workspaceId),
        input: null,
        payload: null,
        sentPayload: held?.sentPayload ?? null,
        isSent: 0,
        problem: null,
        problemMessage: null,
      });
    })();
  }

  /** What to upload, oldest save first; what is sent already is left out. */
  listUploads(workspaceId: string): UnsentUpload[] {
    return this.rows(workspaceId)
      .filter((row) => !row.isSent)
      .map(({ kind, id, revision, baseVersion, input, problem }) => ({
        kind,
        id,
        revision,
        baseVersion,
        input: input === null ? null : (JSON.parse(input) as unknown),
        problem,
      }));
  }

  /** Remembers what is being sent, in case the answer never arrives. */
  markSending(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
    revision: number,
  ): SendingState {
    return this.database.transaction((): SendingState => {
      const row = this.find(workspaceId, kind, id);
      if (row?.revision !== revision) return 'superseded';
      // A deletion keeps what was sent before it (see `reconcileOne`).
      if (row.payload === null) return 'sending';
      const isUnconfirmed =
        row.baseVersion === null &&
        row.sentPayload !== null &&
        row.sentPayload !== row.payload;
      if (isUnconfirmed) return 'unconfirmed';
      this.database
        .prepare(
          `UPDATE unsent_changes SET sent_payload = payload
           WHERE workspace_id = ? AND kind = ? AND id = ?`,
        )
        .run(workspaceId, kind, id);
      return 'sending';
    })();
  }

  /**
   * The server took `revision` as `syncVersion` (null for a deletion). The
   * change is still shown until the server's copy arrives; an edit made since
   * stays to be sent, now based on that version.
   */
  markSent(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
    revision: number,
    syncVersion: number | null,
  ): void {
    this.database
      .prepare(
        `UPDATE unsent_changes SET
           is_sent = (revision = @revision),
           base_version = COALESCE(@syncVersion, base_version),
           base_epoch = @epoch,
           sent_payload = NULL,
           problem = CASE WHEN revision = @revision THEN NULL ELSE problem END,
           problem_message = NULL
         WHERE workspace_id = @workspaceId AND kind = @kind AND id = @id`,
      )
      .run({
        workspaceId,
        kind,
        id,
        revision,
        syncVersion,
        epoch: this.epochOf(workspaceId),
      });
  }

  /** The server did not take `revision`: why, for the operator. */
  setProblem(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
    revision: number,
    problem: Exclude<UnsentState, 'waiting'>,
    message: string | null,
  ): void {
    this.database
      .prepare(
        `UPDATE unsent_changes
         SET problem = ?, problem_message = ?, sent_payload = NULL
         WHERE workspace_id = ? AND kind = ? AND id = ? AND revision = ?`,
      )
      .run(problem, message, workspaceId, kind, id, revision);
  }

  /**
   * Compares every change with the server's copy, which must be complete (a
   * pull has just finished): drops those the server now has, and marks those
   * whose item changed or was deleted elsewhere for the operator to choose.
   */
  reconcile(workspaceId: string): void {
    this.database.transaction(() => {
      const epoch = this.epochOf(workspaceId);
      this.forgetMissingStyles(workspaceId);
      for (const row of this.rows(workspaceId)) {
        this.reconcileOne(workspaceId, epoch, row);
      }
    })();
  }

  private reconcileOne(
    workspaceId: string,
    epoch: string | null,
    row: Row,
  ): void {
    const { kind, id } = row;
    const stored = this.storedCopy(workspaceId, kind, id);
    if (row.isSent) {
      this.remove(workspaceId, kind, id);
      if (stored?.syncVersion === row.baseVersion) {
        this.rememberSent(workspaceId, row, stored.syncVersion);
      }
      return;
    }
    if (row.payload === null && !stored) {
      this.remove(workspaceId, kind, id);
      return;
    }
    if (!stored) {
      if (row.baseVersion !== null) this.setState(workspaceId, row, 'deleted');
      return;
    }
    const theirs = contentTextOf(kind, JSON.parse(stored.payload));
    const isSame = (payload: string | null) =>
      payload !== null && contentTextOf(kind, JSON.parse(payload)) === theirs;
    if (isSame(row.payload)) {
      this.remove(workspaceId, kind, id);
      this.rememberSent(workspaceId, row, stored.syncVersion);
      return;
    }
    // A restored server reuses version numbers: a version only means the
    // same copy within one history.
    const isBaseCurrent =
      row.baseVersion === stored.syncVersion && row.baseEpoch === epoch;
    if (isBaseCurrent) {
      if (row.problem !== 'refused') this.setState(workspaceId, row, null);
      return;
    }
    // The answer to an earlier upload was lost, but it did arrive: what is
    // here now was made from it. A background's or a style's last upload wins.
    if (isSame(row.sentPayload) || LAST_UPLOAD_WINS.has(kind)) {
      this.rebase(workspaceId, kind, id, stored.syncVersion, epoch);
      return;
    }
    this.setState(workspaceId, row, 'conflict');
  }

  /**
   * The operator's choice. `discard` lets the change go. `keep` uploads it:
   * over the newer copy, or, for an item deleted elsewhere, as a new item
   * under `newId`.
   */
  resolve(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
    choice: 'keep' | 'discard',
    newId: string,
  ): void {
    this.database.transaction(() => {
      const row = this.find(workspaceId, kind, id);
      if (!row) return;
      if (choice === 'discard') {
        this.remove(workspaceId, kind, id);
        return;
      }
      const stored = this.storedCopy(workspaceId, kind, id);
      if (row.problem === 'deleted' && row.payload !== null) {
        const payload = JSON.parse(row.payload) as object;
        this.remove(workspaceId, kind, id);
        this.write(workspaceId, {
          ...row,
          id: newId,
          payload: JSON.stringify({ ...payload, id: newId }),
          baseVersion: null,
          baseEpoch: null,
          sentPayload: null,
          problem: null,
          problemMessage: null,
        });
        return;
      }
      this.rebase(
        workspaceId,
        kind,
        id,
        stored?.syncVersion ?? row.baseVersion,
        this.epochOf(workspaceId),
      );
    })();
  }

  /** Per workspace on this laptop, those with something unsent only. */
  counts(): UnsentCount[] {
    return this.database
      .prepare(
        `SELECT workspace_id AS workspaceId, COUNT(*) AS unsentCount,
           SUM(problem IS NOT NULL) AS problemCount
         FROM unsent_changes WHERE is_sent = 0 GROUP BY workspace_id`,
      )
      .all() as UnsentCount[];
  }

  summaries(workspaceId: string): UnsentSummary[] {
    return this.rows(workspaceId)
      .filter((row) => !row.isSent)
      .map((row) => {
        const payload =
          row.payload ??
          this.storedCopy(workspaceId, row.kind, row.id)?.payload;
        const content = (payload ? JSON.parse(payload) : {}) as {
          title?: string;
          name?: string;
        };
        return {
          kind: row.kind,
          id: row.id,
          name: content.title ?? content.name ?? '',
          isDeletion: row.payload === null,
          state: row.problem ?? 'waiting',
          message: row.problemMessage,
        };
      });
  }

  /** What reads show over the synchronised copy, by id; null: deleted. */
  overlay(
    workspaceId: string,
    kind: UnsentKind,
  ): Map<
    string,
    { payload: Record<string, unknown> | null; unsent: UnsentState | null }
  > {
    return new Map(
      this.rows(workspaceId)
        .filter((row) => row.kind === kind)
        .map((row) => [
          row.id,
          {
            payload:
              row.payload === null
                ? null
                : (JSON.parse(row.payload) as Record<string, unknown>),
            unsent: row.isSent ? null : (row.problem ?? 'waiting'),
          },
        ]),
    );
  }

  /** Whether an edit made from `version` was made from the copy shown now. */
  private isCurrent(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
    version: number,
    held: Row | null,
    stored: StoredCopy | null,
  ): boolean {
    if (held) return held.revision === version;
    if (!stored) return false;
    if (stored.syncVersion === version) return true;
    // Made from this laptop's own save, uploaded meanwhile.
    return (
      this.database
        .prepare(
          `SELECT 1 FROM sent_revisions WHERE workspace_id = ? AND kind = ?
             AND id = ? AND revision = ? AND sync_version = ?`,
        )
        .get(workspaceId, kind, id, version, stored.syncVersion) !== undefined
    );
  }

  private find(workspaceId: string, kind: UnsentKind, id: string): Row | null {
    return (
      (this.database
        .prepare(
          `SELECT ${COLUMNS} FROM unsent_changes
           WHERE workspace_id = ? AND kind = ? AND id = ?`,
        )
        .get(workspaceId, kind, id) as Row | undefined) ?? null
    );
  }

  private rows(workspaceId: string): Row[] {
    return this.database
      .prepare(
        `SELECT ${COLUMNS} FROM unsent_changes
         WHERE workspace_id = ? ORDER BY revision`,
      )
      .all(workspaceId) as Row[];
  }

  private storedCopy(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
  ): StoredCopy | null {
    return (
      (this.database.prepare(STORED_COPY[kind]).get(workspaceId, id) as
        | StoredCopy
        | undefined) ?? null
    );
  }

  private epochOf(workspaceId: string): string | null {
    const row = this.database
      .prepare('SELECT epoch FROM workspace_sync_states WHERE workspace_id = ?')
      .get(workspaceId) as { epoch: string } | undefined;
    return row?.epoch ?? null;
  }

  private nextRevision(): number {
    const row = this.database
      .prepare('UPDATE local_revision SET last = last + 1 RETURNING last')
      .get() as { last: number };
    return row.last;
  }

  private write(workspaceId: string, row: Row): void {
    this.database
      .prepare(
        `INSERT OR REPLACE INTO unsent_changes (workspace_id, kind, id,
           revision, base_version, base_epoch, input, payload, sent_payload,
           is_sent, problem, problem_message)
         VALUES (@workspaceId, @kind, @id, @revision, @baseVersion, @baseEpoch,
           @input, @payload, @sentPayload, @isSent, @problem, @problemMessage)`,
      )
      .run({ ...row, workspaceId });
  }

  private setState(
    workspaceId: string,
    row: Row,
    problem: Row['problem'],
  ): void {
    if (row.problem === problem) return;
    this.database
      .prepare(
        `UPDATE unsent_changes SET problem = ?, problem_message = NULL
         WHERE workspace_id = ? AND kind = ? AND id = ?`,
      )
      .run(problem, workspaceId, row.kind, row.id);
  }

  private rebase(
    workspaceId: string,
    kind: UnsentKind,
    id: string,
    baseVersion: number | null,
    baseEpoch: string | null,
  ): void {
    this.database
      .prepare(
        `UPDATE unsent_changes SET base_version = ?, base_epoch = ?,
           sent_payload = NULL, problem = NULL, problem_message = NULL
         WHERE workspace_id = ? AND kind = ? AND id = ?`,
      )
      .run(baseVersion, baseEpoch, workspaceId, kind, id);
  }

  /**
   * A style chosen as a default takes that from every change not uploaded
   * yet, so one sent late never takes it back.
   */
  private releaseDefaults(
    workspaceId: string,
    chosen: Record<string, unknown>,
  ): void {
    for (const flag of ['isSongDefault', 'isBibleDefault']) {
      if (chosen[flag] !== true) continue;
      this.database
        .prepare(
          `UPDATE unsent_changes SET
             input = json_remove(input, '$.${flag}'),
             payload = json_set(payload, '$.${flag}', json('false'))
           WHERE workspace_id = ? AND kind = 'style' AND is_sent = 0
             AND payload ->> '$.${flag}' = 1`,
        )
        .run(workspaceId);
    }
  }

  /**
   * Songs saved with a style that is gone, from the server and from here,
   * take the song default, as the server does with one it deleted. One the
   * server never had it would refuse, and the song with it.
   */
  private forgetMissingStyles(workspaceId: string): void {
    const isMissing = (column: string) =>
      `${column} ->> '$.styleId' IS NOT NULL AND ${column} ->> '$.styleId' NOT IN (
         SELECT id FROM styles WHERE workspace_id = @workspaceId
         UNION ALL
         SELECT id FROM unsent_changes WHERE workspace_id = @workspaceId
           AND kind = 'style' AND payload IS NOT NULL AND is_sent = 0)`;
    for (const [column, set] of [
      [
        'payload',
        `input = json_set(input, '$.styleId', NULL),
         payload = json_set(payload, '$.styleId', NULL)`,
      ],
      [
        'sent_payload',
        `sent_payload = json_set(sent_payload, '$.styleId', NULL)`,
      ],
    ] as const) {
      this.database
        .prepare(
          `UPDATE unsent_changes SET ${set}
           WHERE workspace_id = @workspaceId AND kind = 'song'
             AND ${isMissing(column)}`,
        )
        .run({ workspaceId });
    }
  }

  private remove(workspaceId: string, kind: UnsentKind, id: string): void {
    this.database
      .prepare(
        'DELETE FROM unsent_changes WHERE workspace_id = ? AND kind = ? AND id = ?',
      )
      .run(workspaceId, kind, id);
  }

  private rememberSent(
    workspaceId: string,
    row: Row,
    syncVersion: number,
  ): void {
    this.database
      .prepare(
        `INSERT OR REPLACE INTO sent_revisions
           (workspace_id, kind, id, revision, sync_version)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(workspaceId, row.kind, row.id, row.revision, syncVersion);
  }
}
