import type { SyncStatus as SyncStatusWithCounts } from '../../shared/ipc-contract';
import {
  ApiError,
  isContractFailure,
  ServerUnreachableError,
} from '../api/api-client';
import type { SyncChanges } from '../api/api-schemas';
import { SignInRequiredError } from '../auth/session';
import type { DatabaseClient } from '../database/database-client';

/** Where synchronising stands; what is unsent is counted by the caller. */
export type SyncStatus = Omit<
  SyncStatusWithCounts,
  'unsentCount' | 'problemCount'
>;

/** The most the server puts on a page. */
const PAGE_SIZE = 100;
/** A sanity bound, well above any church library. */
const MAX_PAGES = 5_000;
/** Upload, pull, and once more for what the pull settled. */
const MAX_UPLOAD_ROUNDS = 3;

export interface SyncDependencies {
  /** One page of the workspace's changes after `cursor` (validated). */
  fetchChanges(
    workspaceId: string,
    cursor: number,
    limit: number,
  ): Promise<SyncChanges>;
  readonly database: Pick<
    DatabaseClient,
    | 'getSyncState'
    | 'applySyncPage'
    | 'beginResync'
    | 'finishResync'
    | 'reconcileUnsent'
    | 'countUnsent'
  >;
  /**
   * Uploads the workspace's unsent changes; whether to pull again (see
   * change-uploader).
   */
  uploadUnsent(workspaceId: string, refused: Set<string>): Promise<boolean>;
  /**
   * Brings the laptop's Bible translations up to date (see bible-sync), and
   * answers whether any changed.
   */
  syncBibleTranslations(): Promise<boolean>;
  /**
   * Which of the app and the server must be updated before they can work
   * together, in words for the operator; null when neither.
   */
  findIncompatibility(): Promise<string | null>;
  now(): Date;
}

/**
 * Brings the laptop's copy of a workspace up to date with the server.
 *
 * Each page is applied in one database transaction together with its cursor,
 * so an interrupted run resumes where the last complete page left off. When
 * the server's history was replaced (its epoch changed, or it is behind the
 * laptop — a backup was restored), the workspace is resynchronised from the
 * beginning: the old copy stays presentable until the new history has fully
 * arrived, and an interrupted resynchronisation resumes as one.
 *
 * Changes saved on this laptop are uploaded after the pull, when what changed
 * elsewhere is known, and pulled back as the server holds them.
 *
 * It only ever writes the database; what is on screen during a presentation
 * is held in memory and is never touched by a synchronisation.
 */
export class SyncEngine {
  private status: SyncStatus = {
    state: 'idle',
    lastSyncedAt: null,
    message: null,
  };
  private running: Promise<SyncStatus> | null = null;
  private isRerunRequested = false;
  /** The workspace asked for last: each pass of a run syncs this one. */
  private requestedWorkspaceId: string | null = null;
  /** The workspace `status` is about. */
  private reportedWorkspaceId: string | null = null;
  /** Asked before the first run, and again whenever an answer is not understood. */
  private isKnownCompatible = false;
  private runningBibleSync: Promise<void> | null = null;
  /** What the last Bible synchronisation could not do, if anything. */
  private bibleMessage: string | null = null;
  /** The workspace whose copy is to be downloaded again, if any. */
  private rebuildWorkspaceId: string | null = null;

  constructor(
    private readonly dependencies: SyncDependencies,
    private readonly onStatus: (status: SyncStatus) => void,
  ) {}

  getStatus(): SyncStatus {
    return this.status;
  }

  /**
   * Runs one synchronisation. A call while one is running joins it, and
   * makes it run once more when it finishes — so a change saved during a run
   * is never left behind by it. That pass syncs the workspace asked for last:
   * another church chosen meanwhile is the one pulled next.
   * `isQuiet`: an attempt nobody asked for, not shown while offline, or the
   * status would flicker between the two all through an offline service.
   */
  syncWorkspace(
    workspaceId: string,
    { isQuiet = false } = {},
  ): Promise<SyncStatus> {
    this.requestedWorkspaceId = workspaceId;
    if (this.running) {
      this.isRerunRequested = true;
      return this.running;
    }
    this.running = this.runUntilSettled(isQuiet).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** Settles once no run is under way. */
  async whenSettled(): Promise<void> {
    await this.running?.catch(() => undefined);
  }

  /**
   * Downloads the workspace's whole history again (see
   * ContentStore.beginResync). It starts only between runs — never under a
   * run already paging — and, if this run fails, the next one does it.
   */
  rebuildWorkspace(workspaceId: string): Promise<SyncStatus> {
    this.rebuildWorkspaceId = workspaceId;
    return this.syncWorkspace(workspaceId);
  }

  private async runUntilSettled(isQuiet: boolean): Promise<SyncStatus> {
    let status: SyncStatus;
    let workspaceId: string;
    do {
      this.isRerunRequested = false;
      workspaceId = this.requestedWorkspaceId!;
      if (this.rebuildWorkspaceId === workspaceId) {
        const saved =
          await this.dependencies.database.getSyncState(workspaceId);
        if (saved) {
          await this.dependencies.database.beginResync(
            workspaceId,
            saved.epoch,
          );
        }
        this.rebuildWorkspaceId = null;
      }
      status = await this.run(workspaceId, isQuiet);
      // Run again for what changed meanwhile, and always for another
      // workspace asked for meanwhile, even when this pass failed.
    } while (
      this.isRerunRequested &&
      (status.state === 'idle' || this.requestedWorkspaceId !== workspaceId)
    );
    return status;
  }

  private async run(
    workspaceId: string,
    isQuiet: boolean,
  ): Promise<SyncStatus> {
    if (this.reportedWorkspaceId !== workspaceId) {
      // Another church: when the last one synchronised says nothing of it.
      this.reportedWorkspaceId = workspaceId;
      this.status = { state: 'idle', lastSyncedAt: null, message: null };
    }
    if (!isQuiet || this.status.state !== 'offline') {
      this.setStatus({ ...this.status, state: 'syncing', message: null });
    }
    try {
      if (!this.isKnownCompatible) await this.assertCompatible();
      await this.syncContent(workspaceId);
    } catch (error) {
      const cause = isContractFailure(error)
        ? await this.assertCompatible().then(
            () => error,
            // Only an incompatibility explains the failure better.
            (reason: unknown) =>
              reason instanceof IncompatibleError ? reason : error,
          )
        : error;
      return this.setStatus({ ...this.status, ...describeFailure(cause) });
    }
    await this.uploadOtherWorkspaces(workspaceId);
    this.startBibleSync();
    return this.setStatus({
      state: 'idle',
      lastSyncedAt: this.dependencies.now().toISOString(),
      message: this.bibleMessage,
    });
  }

  /** Pulls, uploads what is unsent, and pulls that back. */
  private async syncContent(workspaceId: string): Promise<void> {
    const { database, uploadUnsent } = this.dependencies;
    const refused = new Set<string>();
    for (let round = 0; ; round += 1) {
      await this.pullAll(workspaceId);
      await database.reconcileUnsent(workspaceId);
      if (round === MAX_UPLOAD_ROUNDS) return;
      if (!(await uploadUnsent(workspaceId, refused))) return;
    }
  }

  /**
   * Changes left in a church the operator has since moved away from. What
   * cannot be uploaded stays, and is counted when that church is open.
   */
  private async uploadOtherWorkspaces(openWorkspaceId: string): Promise<void> {
    const counts = await this.dependencies.database
      .countUnsent()
      .catch(() => []);
    for (const { workspaceId } of counts) {
      if (workspaceId === openWorkspaceId) continue;
      await this.syncContent(workspaceId).catch(() => undefined);
    }
  }

  private async assertCompatible(): Promise<void> {
    this.isKnownCompatible = false;
    const incompatibility = await this.dependencies.findIncompatibility();
    if (incompatibility) throw new IncompatibleError(incompatibility);
    this.isKnownCompatible = true;
  }

  /**
   * Bible translations follow on their own, one run at a time: a whole Bible
   * takes minutes on a slow connection, and the songs are current whatever
   * happens to it. One that could not be updated is reported, but is not a
   * failed synchronisation.
   */
  private startBibleSync(): void {
    this.runningBibleSync ??= this.syncBibleTranslations().finally(() => {
      this.runningBibleSync = null;
    });
  }

  private async syncBibleTranslations(): Promise<void> {
    let hasChanged = false;
    let message: string | null = null;
    try {
      hasChanged = await this.dependencies.syncBibleTranslations();
    } catch (error) {
      message = describeBibleFailure(error);
      // Others may have arrived before the one that failed.
      hasChanged = true;
    }
    const isNews = hasChanged || message !== this.bibleMessage;
    this.bibleMessage = message;
    if (isNews && this.status.state === 'idle') {
      this.setStatus({ ...this.status, message });
    }
  }

  private async pullAll(workspaceId: string): Promise<void> {
    const { database } = this.dependencies;
    const saved = await database.getSyncState(workspaceId);
    let cursor = saved?.cursor ?? 0;
    let epoch = saved?.epoch ?? null;
    let isResyncing = saved?.isResyncing ?? false;
    let hasBegunResync = false;

    for (let pageCount = 0; pageCount < MAX_PAGES; pageCount += 1) {
      const page = await this.dependencies.fetchChanges(
        workspaceId,
        cursor,
        PAGE_SIZE,
      );
      const isHistoryReplaced =
        epoch !== null && (page.epoch !== epoch || cursor > page.latestVersion);
      if (isHistoryReplaced) {
        if (hasBegunResync) {
          throw new Error('The server’s history changed again mid-sync.');
        }
        await database.beginResync(workspaceId, page.epoch);
        hasBegunResync = true;
        isResyncing = true;
        cursor = 0;
        epoch = page.epoch;
        continue;
      }
      const contentWorkspaces = [
        ...page.songs.map((change) => change.song?.workspaceId),
        ...page.styles.map((change) => change.style?.workspaceId),
        ...page.backgrounds.map((change) => change.background?.workspaceId),
        ...page.media.map((change) => change.media?.workspaceId),
        ...page.playlists.map((change) => change.playlist?.workspaceId),
      ];
      const isForeign = contentWorkspaces.some(
        (owner) => owner !== undefined && owner !== workspaceId,
      );
      if (isForeign) {
        throw new Error('The server sent content from another workspace.');
      }
      await database.applySyncPage(workspaceId, page);
      epoch = page.epoch;
      cursor = page.nextCursor;
      if (!page.hasMore) {
        if (isResyncing) {
          await database.finishResync(workspaceId);
        }
        return;
      }
    }
    throw new Error('Sync did not finish; try again.');
  }

  private setStatus(status: SyncStatus): SyncStatus {
    this.status = status;
    this.onStatus(status);
    return status;
  }
}

/** The app or the server must be updated first; the message says which. */
export class IncompatibleError extends Error {}

function describeFailure(
  error: unknown,
): Pick<SyncStatus, 'state' | 'message'> {
  if (error instanceof ServerUnreachableError) {
    return {
      state: 'offline',
      message: 'Offline — presenting from this laptop’s copy.',
    };
  }
  if (error instanceof IncompatibleError) {
    return { state: 'update-required', message: error.message };
  }
  if (error instanceof SignInRequiredError) {
    return { state: 'sign-in-required', message: error.message };
  }
  if (error instanceof ApiError && error.status === 404) {
    return {
      state: 'error',
      message: 'This workspace is no longer available to you on the server.',
    };
  }
  return {
    state: 'error',
    message: error instanceof Error ? error.message : String(error),
  };
}

function describeBibleFailure(error: unknown): string {
  if (error instanceof ServerUnreachableError) {
    return 'Bible translations could not be downloaded; the laptop’s copies are unchanged.';
  }
  return `Bible translations were not updated: ${
    error instanceof Error ? error.message : String(error)
  }`;
}
