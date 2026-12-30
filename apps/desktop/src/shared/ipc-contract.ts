// The one definition of every IPC channel the renderers may use and what each
// carries. The preloads expose exactly these; the main process registers a
// validated handler for each request channel. Nothing else crosses the
// boundary.

import type { components } from './api/openapi';
import type { LinesPerSlide } from './lyrics-import';
import type { Slide, SlideStyle, Song } from './slides';
import type { BackgroundLook, ThemeLook } from './theme-look';

export type { Slide, Song };

/** What the system clipboard holds, as text and as HTML. */
export interface ClipboardCopy {
  readonly text: string;
  readonly html: string;
}

/** Requests from the operator window (renderer → main, with a reply). */
export const IpcChannel = {
  appGetVersion: 'app:get-version',
  appGetState: 'app:get-state',
  appGetUpdate: 'app:get-update',
  appOpenUpdate: 'app:open-update',
  appCopyText: 'app:copy-text',
  appReadClipboard: 'app:read-clipboard',
  appGetLinesPerSlide: 'app:get-lines-per-slide',
  appSetLinesPerSlide: 'app:set-lines-per-slide',
  appSetUnsavedChanges: 'app:set-unsaved-changes',
  databaseGetHealth: 'database:get-health',
  serverConnect: 'server:connect',
  accountSignIn: 'account:sign-in',
  accountSignOut: 'account:sign-out',
  accountChangePassword: 'account:change-password',
  accountGetCapabilities: 'account:get-capabilities',
  accountsList: 'accounts:list',
  accountsCreate: 'accounts:create',
  accountsResetPassword: 'accounts:reset-password',
  accountsUpdate: 'accounts:update',
  invitationsListRoles: 'invitations:list-roles',
  invitationsList: 'invitations:list',
  invitationsCreate: 'invitations:create',
  invitationsReissue: 'invitations:reissue',
  invitationsRevoke: 'invitations:revoke',
  invitationsAccept: 'invitations:accept',
  workspacesList: 'workspaces:list',
  workspacesBrowse: 'workspaces:browse',
  workspaceSelect: 'workspace:select',
  workspacesCreate: 'workspaces:create',
  workspacesRename: 'workspaces:rename',
  workspacesDelete: 'workspaces:delete',
  workspacesReplaceOwner: 'workspaces:replace-owner',
  workspacesGetOwner: 'workspaces:get-owner',
  workspacesSearchPossibleOwners: 'workspaces:search-possible-owners',
  membersCreateAccount: 'members:create-account',
  syncNow: 'sync:now',
  syncGetStatus: 'sync:get-status',
  syncRebuild: 'sync:rebuild',
  syncListUnsent: 'sync:list-unsent',
  syncResolveUnsent: 'sync:resolve-unsent',
  libraryListSongs: 'library:list-songs',
  libraryGetSong: 'library:get-song',
  songsCreate: 'songs:create',
  songsUpdate: 'songs:update',
  songsCopy: 'songs:copy',
  displaysList: 'displays:list',
  displaysChoose: 'displays:choose',
  bibleListTranslations: 'bible:list-translations',
  bibleListBooks: 'bible:list-books',
  bibleGetChapter: 'bible:get-chapter',
  bibleSearch: 'bible:search',
  bibleGetLastPlace: 'bible:get-last-place',
  bibleSetLastPlace: 'bible:set-last-place',
  bibleChooseImportFolder: 'bible:choose-import-folder',
  bibleImport: 'bible:import',
  bibleListServerTranslations: 'bible:list-server-translations',
  stylesList: 'styles:list',
  stylesCreate: 'styles:create',
  stylesUpdate: 'styles:update',
  stylesDelete: 'styles:delete',
  backgroundsList: 'backgrounds:list',
  backgroundsCreate: 'backgrounds:create',
  backgroundsUpdate: 'backgrounds:update',
  backgroundsDelete: 'backgrounds:delete',
  mediaList: 'media:list',
  mediaPick: 'media:pick',
  mediaPickImage: 'media:pick-image',
  mediaUploadImage: 'media:upload-image',
  mediaUpload: 'media:upload',
  mediaDelete: 'media:delete',
  mediaSavePoster: 'media:save-poster',
  mediaBeginNormalized: 'media:begin-normalized',
  mediaWriteNormalized: 'media:write-normalized',
  mediaFinishNormalized: 'media:finish-normalized',
  mediaDiscardNormalized: 'media:discard-normalized',
  playlistsList: 'playlists:list',
  playlistsGet: 'playlists:get',
  playlistsCreate: 'playlists:create',
  playlistsUpdate: 'playlists:update',
  playlistsDelete: 'playlists:delete',
  liveStart: 'live:start',
  liveStartPlaylist: 'live:start-playlist',
  liveStartPassage: 'live:start-passage',
  liveNext: 'live:next',
  livePrevious: 'live:previous',
  liveGoTo: 'live:go-to',
  liveToggleBlackout: 'live:toggle-blackout',
  liveToggleTextHidden: 'live:toggle-text-hidden',
  liveSetBackground: 'live:set-background',
  liveStop: 'live:stop',
  liveGetState: 'live:get-state',
} as const;

export type IpcChannelName = (typeof IpcChannel)[keyof typeof IpcChannel];

/** Notifications pushed by the main process (main → renderers). */
export const IpcEvent = {
  syncStatus: 'sync:status',
  contentChanged: 'sync:content-changed',
  liveState: 'live:state',
  displaysChanged: 'displays:changed',
  bibleImportProgress: 'bible:import-progress',
  updateAvailable: 'app:update-available',
  mediaFiles: 'media:files',
  mediaUploadProgress: 'media:upload-progress',
} as const;

export interface DatabaseHealth {
  readonly journalMode: string;
  readonly schemaVersion: number;
  readonly latestSchemaVersion: number;
}

export interface Compatibility {
  readonly status: 'compatible' | 'update-server' | 'update-desktop';
  /** What the operator should do, in plain words; null when compatible. */
  readonly message: string | null;
}

export interface ServerConnection {
  readonly origin: string;
  readonly serverVersion: string;
  readonly compatibility: Compatibility;
}

export interface AccountSummary {
  readonly origin: string;
  readonly userId: string;
  readonly email: string;
  readonly displayName: string;
  /** False when the laptop holds the account's content but must sign in again. */
  readonly isSignedIn: boolean;
  /**
   * The password was chosen by an administrator and must be replaced before
   * anything else (`account.changePassword`).
   */
  readonly isPasswordChangeRequired: boolean;
}

/**
 * The administrative actions the signed-in person may take. All false
 * offline or signed out: each needs the server.
 */
export interface AccountCapabilities {
  /**
   * The server's staff (a platform role): runs the server and never belongs
   * to a church, so the app opens the Server screen instead of a church.
   */
  readonly isPlatformAccount: boolean;
  /** Import a Bible translation (the platform administrator). */
  readonly canImportBibles: boolean;
  /** Create accounts and set their passwords (the platform administrator). */
  readonly canManageAccounts: boolean;
  /** Create, rename and delete churches, and name their owners (the platform administrator). */
  readonly canManageChurches: boolean;
  /** Invite people to the open church. */
  readonly canInviteMembers: boolean;
  /** Create accounts for new people who join the open church (its owner and admins). */
  readonly canCreateMemberAccounts: boolean;
}

/** An account on the church server, as an administrator sees it. */
export interface ManagedAccount {
  readonly id: string;
  readonly email: string;
  readonly username: string | null;
  readonly firstName: string;
  readonly lastName: string;
  readonly displayName: string;
  readonly isActive: boolean;
  /** Still on a password an administrator chose. */
  readonly isPasswordChangeRequired: boolean;
}

/** One page of a list the server searches, for the server's administrator. */
export interface ListPageQuery {
  /** Words to search for; empty lists everything. */
  readonly search: string;
  /** 1-based. */
  readonly page: number;
}

export interface ListPage<Item> {
  readonly items: readonly Item[];
  /** Another page follows this one. */
  readonly hasMore: boolean;
}

/** A church an account belongs to, as the server's administrator sees it. */
export interface AccountChurch {
  readonly id: string;
  readonly name: string;
  /** The role's name there, e.g. `workspace_owner`. */
  readonly roleName: string;
  readonly isSuspended: boolean;
}

/**
 * An account in the server's People list, with what it belongs to: platform
 * roles (the server's staff) or churches (everyone else), never both.
 */
export interface ListedAccount extends ManagedAccount {
  readonly platformRoles: readonly string[];
  /** In church name order; empty for an account in no church yet. */
  readonly churches: readonly AccountChurch[];
}

/** A church's owner, as the server's administrator sees it. */
export interface ChurchOwner {
  readonly id: string;
  readonly displayName: string;
  readonly email: string;
}

export interface NewAccountInput {
  readonly email: string;
  readonly username: string | null;
  readonly firstName: string;
  readonly lastName: string;
}

/** A new person's account, created by the open church's owner or admins. */
export interface NewMemberAccountInput extends NewAccountInput {
  /** The role they join the church with. */
  readonly roleId: string;
}

/** A new church and the existing account that will own it. */
export interface NewChurchInput {
  readonly name: string;
  readonly ownerEmail: string;
}

/** A Bible translation published on the server. */
export interface ServerBibleTranslation {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly languageCode: string;
  readonly licence: string;
  readonly attribution: string;
  readonly sourceUrl: string | null;
  readonly verseCount: number;
  /** ISO 8601. */
  readonly publishedAt: string;
}

/**
 * A one-time password Pakita generated for an account. Shown to the
 * administrator once, to pass on; the person must replace it at sign-in.
 */
export interface IssuedPassword {
  readonly account: ManagedAccount;
  readonly temporaryPassword: string;
}

/** A role the signed-in person may give in the open church. */
export interface InvitableRole {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
}

export interface InvitationSummary {
  readonly id: string;
  /** Who was invited (their name), or why that is unknown. */
  readonly invitee: string;
  readonly roleName: string;
  readonly expiresAt: string;
}

/** An invitation with its one-time code, which is never shown again. */
export interface IssuedInvitation {
  readonly invitation: InvitationSummary;
  readonly code: string;
}

export interface AppState {
  readonly serverOrigin: string | null;
  readonly account: AccountSummary | null;
  readonly workspaceId: string | null;
}

export interface WorkspaceSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
}

export interface SyncStatus {
  readonly state:
    | 'idle'
    | 'syncing'
    | 'offline'
    | 'sign-in-required'
    /** This app or the server must be updated first; `message` says which. */
    | 'update-required'
    | 'error';
  readonly lastSyncedAt: string | null;
  readonly message: string | null;
  /** The open church's changes saved on this laptop and not uploaded yet. */
  readonly unsentCount: number;
  /** Those of them that wait for the operator (see `UnsentState`). */
  readonly problemCount: number;
}

export type UnsentKind = 'song' | 'playlist' | 'background' | 'style';

/**
 * Where a change saved on this laptop stands: `waiting` to be uploaded, or
 * needing the operator: `conflict` (the item was changed on another laptop
 * too), `deleted` (it was deleted there), `refused` (the server said no).
 */
export type UnsentState = 'waiting' | 'conflict' | 'deleted' | 'refused';

/** A change saved on this laptop that the server does not have yet. */
export interface UnsentChange {
  readonly kind: UnsentKind;
  readonly id: string;
  readonly name: string;
  readonly isDeletion: boolean;
  readonly state: UnsentState;
  /** Why the server refused it; null otherwise. */
  readonly message: string | null;
}

/**
 * What signing out, or signing in as someone else, would lose: changes saved
 * on this laptop that could not be uploaded. Nothing was done; asking again
 * with `isLosingChanges` does it and lets them go.
 */
export interface UnsentWarning {
  /** null: the laptop's database cannot be read, so there may be some. */
  readonly unsentCount: number | null;
}

export interface SongSummary {
  readonly id: string;
  readonly title: string;
  readonly artist: string | null;
  readonly isArchived: boolean;
  /** Set while this laptop holds a change to it the server does not have. */
  readonly unsent: UnsentState | null;
}

type SongSectionKind = components['schemas']['SongSectionInputDto']['kind'];

export interface SongInput {
  readonly title: string;
  readonly artist: string | null;
  /** Null: the church's song default. Left out, the song keeps its own. */
  readonly styleId?: string | null;
  readonly sections: ReadonlyArray<{
    readonly key: string;
    readonly kind: SongSectionKind;
    readonly label: string;
    readonly lyrics: string;
    /** How each slide looks where it differs from the song's style; null: as it. */
    readonly slideStyles?: ReadonlyArray<SlideStyle | null>;
    /** Each slide's shortcut key; null: none. */
    readonly slideShortcutKeys?: ReadonlyArray<string | null>;
  }>;
  readonly arrangements?: ReadonlyArray<{
    readonly name: string;
    readonly isDefault: boolean;
    readonly sectionKeys: readonly string[];
  }>;
  /**
   * When updating: the `syncVersion` the edit was made from; a song changed
   * since is refused instead of overwritten. Left out, the edit wins.
   */
  readonly expectedSyncVersion?: number;
}

/**
 * An edit's outcome: the saved song, or word that the song was changed
 * elsewhere since the edit began (the newer copy is on this laptop by then).
 */
export type SongUpdateResult =
  | { readonly song: Song }
  | { readonly isChangedElsewhere: true };

export interface BibleTranslation {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly languageCode: string;
  readonly attribution: string;
  readonly verseCount: number;
}

export interface BibleBook {
  readonly code: string;
  readonly name: string;
  readonly chapterCount: number;
}

export interface BibleVerse {
  readonly bookCode: string;
  readonly chapter: number;
  readonly verse: number;
  readonly text: string;
}

export interface BibleSearchHit extends BibleVerse {
  readonly bookName: string;
}

/**
 * Verses chosen in one chapter, to present together on one slide (the rest of
 * the chapter follows in steps of as many verses).
 */
export interface PassageRequest {
  readonly translationId: string;
  readonly bookCode: string;
  readonly chapter: number;
  /** The chosen verse numbers; gaps allowed. */
  readonly verses: readonly number[];
}

/**
 * Where the operator was on the Bible page, which opens there again: the
 * chapter and its selected verses, here possibly none.
 */
export type BiblePlace = PassageRequest;

/** What an administrator states about a translation they import. */
export interface BibleTranslationInput {
  readonly code: string;
  readonly name: string;
  readonly languageCode: string;
  readonly licence: string;
  readonly attribution: string;
  readonly sourceUrl: string | null;
}

/**
 * Details suggested from the chosen folder (an eBible.org download's
 * copyright page), each valid for the server. Absent when not found.
 */
export type BibleImportSuggestion = {
  readonly [Detail in keyof BibleTranslationInput]?: string;
};

/** A folder of USFM files, read and ready to import. */
export interface BibleImportPreview {
  readonly folderName: string;
  readonly bookCount: number;
  readonly verseCount: number;
  readonly firstBook: string;
  readonly lastBook: string;
  readonly skippedCodes: readonly string[];
  readonly suggested: BibleImportSuggestion;
}

export interface BibleImportProgress {
  readonly done: number;
  readonly total: number;
  readonly bookName: string;
}

export type Style = components['schemas']['StyleResponseDto'];
/** A style as saved: its whole look, and any default it is made. */
export type StyleInput = Omit<components['schemas']['CreateStyleDto'], 'id'>;

/** A style, with what this laptop knows of it. */
export interface StyleItem extends Style {
  /** How many of the church's songs use it by name. */
  readonly songCount: number;
  /** Set while this laptop holds a change to it the server does not have. */
  readonly unsent: UnsentState | null;
}
export type Background = components['schemas']['BackgroundResponseDto'];
/** The main process gives a create its `id`. */
export type BackgroundInput = Omit<
  components['schemas']['CreateBackgroundDto'],
  'id'
>;

/** A saved background, with how this laptop can draw it now. */
export interface BackgroundItem extends Background {
  /** Its image or video once this laptop holds the file, else its colour. */
  readonly look: BackgroundLook;
  /** Set while this laptop holds a change to it the server does not have. */
  readonly unsent: UnsentState | null;
}

/** Where one of the workspace's videos stands on this laptop. */
export interface MediaFileState {
  readonly mediaId: string;
  readonly state: 'ready' | 'downloading' | 'waiting' | 'failed';
  readonly receivedBytes: number;
  readonly sizeBytes: number;
  /** Why it failed, for the operator; null otherwise. */
  readonly message: string | null;
}

/** A background's media (a video or a still image), with what this laptop holds of it. */
export interface MediaItem {
  readonly id: string;
  readonly name: string;
  readonly kind: 'video' | 'image';
  readonly sha256: string;
  readonly contentType: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
  /** A video's length; null for an image. */
  readonly durationMs: number | null;
  readonly file: MediaFileState;
  /** `pakita-media://…` once the verified file is on this laptop. */
  readonly url: string | null;
  /**
   * What lists show: the image itself, or a still frame this laptop drew
   * from the video, once it has one.
   */
  readonly posterUrl: string | null;
}

/** A still image the operator chose on disk, not yet uploaded. */
export interface PickedImage {
  readonly token: string;
  readonly fileName: string;
  readonly sizeBytes: number;
}

/** A video the operator chose on disk, not yet uploaded. */
export interface PickedVideo {
  /** Names the file in later calls; the page never sees its path. */
  readonly token: string;
  readonly fileName: string;
  readonly sizeBytes: number;
  readonly contentType: string;
  /** Plays the picked file, to measure it before it is uploaded. */
  readonly url: string;
}

/** What the operator window measured of a picked video. */
export interface MediaUploadInput {
  readonly token: string;
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly durationMs: number;
}

export interface MediaUploadProgress {
  readonly token: string;
  readonly stage: 'checking' | 'uploading' | 'saving';
  readonly sentBytes: number;
  readonly totalBytes: number;
}

/** A playlist as the API sends it (and the laptop stores it). */
export type Playlist = components['schemas']['PlaylistResponseDto'];
export type PlaylistItemInput = components['schemas']['PlaylistItemInputDto'];

export interface PlaylistInput {
  readonly name: string;
  /** `YYYY-MM-DD`, or null. */
  readonly serviceDate: string | null;
  readonly items: readonly PlaylistItemInput[];
  /**
   * When updating: the `syncVersion` the edit was made from; a playlist
   * changed since is refused instead of overwritten.
   */
  readonly expectedSyncVersion?: number;
}

export interface PlaylistSummary {
  readonly id: string;
  readonly name: string;
  readonly serviceDate: string | null;
  /** Set while this laptop holds a change to it the server does not have. */
  readonly unsent: UnsentState | null;
}

/** One playlist entry as this laptop can present it. */
export interface PlaylistEntry {
  readonly kind: PlaylistItemInput['kind'];
  /** A song title or a passage reference. */
  readonly title: string;
  /** The arrangement or the translation, when there is one. */
  readonly detail: string | null;
  /** False when this laptop lacks what the entry needs. */
  readonly isReady: boolean;
  /** Why it is not ready, or what will be presented instead. */
  readonly note: string | null;
  readonly slideCount: number;
  /**
   * Its slides as a playlist presentation shows them (none when not ready),
   * so the operator can see and start from any of them.
   */
  readonly slides: readonly Slide[];
  /** The entry as the server holds it, for editing. */
  readonly input: PlaylistItemInput;
}

export interface PlaylistView {
  readonly id: string;
  readonly name: string;
  readonly serviceDate: string | null;
  readonly syncVersion: number;
  readonly entries: readonly PlaylistEntry[];
}

/** A newer published release of Pakita. */
export interface AvailableUpdate {
  readonly version: string;
  readonly url: string;
}

/** The most songs the library shows at once; a search finds the others. */
export const LIBRARY_LIST_LIMIT = 1000;

export interface DisplayInfo {
  readonly id: number;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly isPrimary: boolean;
  readonly isChosen: boolean;
  /** False for the chosen display while it is unplugged. */
  readonly isConnected: boolean;
}

/**
 * What a presentation was started from, so the operator's views can follow
 * it: the song (in the arrangement presented), or the playlist with where
 * each of its entries starts in the deck (null: left out, not on this
 * laptop), or a Bible passage.
 */
export type LiveSource =
  | {
      readonly kind: 'song';
      readonly songId: string;
      /** By name, as playlists do: an upload gives arrangements new ids. */
      readonly arrangementName: string;
    }
  | {
      readonly kind: 'playlist';
      readonly playlistId: string;
      readonly entryStarts: readonly (number | null)[];
    }
  | { readonly kind: 'passage' };

export interface LiveState {
  readonly isLive: boolean;
  /** Null when not live. */
  readonly source: LiveSource | null;
  readonly title: string | null;
  readonly slides: readonly Slide[];
  readonly index: number;
  readonly isBlackout: boolean;
  /**
   * The text is off the screen and the background stays (a video plays on).
   * Showing a slide brings the text back. Blackout, when on, hides both.
   */
  readonly isTextHidden: boolean;
  /**
   * How a slide that carries no look of its own is drawn; every slide of a
   * presentation carries its style's (`Slide.look`), with its own
   * style over it: see `lookOfSlide`.
   */
  readonly look: ThemeLook;
  /**
   * The layer under the text: the background the operator chose live (black
   * until one is), kept across slides, presentations and Stop until changed.
   */
  readonly background: BackgroundLook;
  /** The saved background shown; null for black. */
  readonly backgroundId: string | null;
  /**
   * `showing`: on the chosen display. `display-missing`: that display was
   * disconnected; output resumes when it returns. `windowed`: no second
   * display, so the output is a normal window.
   */
  readonly projector: 'off' | 'showing' | 'display-missing' | 'windowed';
}

/** What the operator window's preload exposes on `window.pakita`. */
export interface PakitaApi {
  readonly app: {
    getVersion(): Promise<string>;
    getState(): Promise<AppState>;
    /** A newer release, once the background check has found one. */
    getUpdate(): Promise<AvailableUpdate | null>;
    /** Opens that release's download page in the browser. */
    openUpdate(): Promise<void>;
    /**
     * Puts text on the system clipboard (a one-time password or code to pass
     * on). Through the main process: the page itself has no clipboard access.
     */
    copyText(text: string): Promise<void>;
    /**
     * The system clipboard's text and HTML copies, read when the operator
     * presses "Paste from clipboard". Refused when the text is longer than
     * `MAX_PASTE_LENGTH`; the HTML is empty when there is none or it is longer
     * than `MAX_PASTE_HTML_LENGTH`.
     */
    readClipboard(): Promise<ClipboardCopy>;
    /** Lines per slide for pasted lyrics, as last chosen on this laptop. */
    getLinesPerSlide(): Promise<LinesPerSlide>;
    setLinesPerSlide(size: LinesPerSlide): Promise<void>;
    /** Whether closing the app now would lose edits: it asks first if so. */
    setUnsavedChanges(hasChanges: boolean): Promise<void>;
    onUpdateAvailable(listener: (update: AvailableUpdate) => void): () => void;
  };
  readonly database: {
    getHealth(): Promise<DatabaseHealth | null>;
  };
  readonly server: {
    connect(address: string): Promise<ServerConnection>;
  };
  readonly account: {
    /** `UnsentWarning`: this would remove another person's unsent changes. */
    signIn(
      identifier: string,
      password: string,
      isLosingChanges?: boolean,
    ): Promise<AccountSummary | UnsentWarning>;
    /** Uploads what is unsent first; null once signed out. */
    signOut(isLosingChanges?: boolean): Promise<UnsentWarning | null>;
    /** Replaces the signed-in person's password; this laptop stays signed in. */
    changePassword(
      currentPassword: string,
      newPassword: string,
    ): Promise<AccountSummary>;
    getCapabilities(): Promise<AccountCapabilities>;
  };
  /** The church server's accounts (the platform administrator only). */
  readonly accounts: {
    /** The server's accounts, searched and paged on the server. */
    list(query: ListPageQuery): Promise<ListPage<ListedAccount>>;
    /** Creates the account with a generated one-time password. */
    create(input: NewAccountInput): Promise<IssuedPassword>;
    /** Gives the account a new one-time password and ends its sessions. */
    resetPassword(accountId: string): Promise<IssuedPassword>;
    /**
     * Changes the account's name, email and username (the fields it was
     * created with). The server cannot remove a username: `null` keeps it.
     */
    update(accountId: string, input: NewAccountInput): Promise<ManagedAccount>;
  };
  /** Invitations to the open church. */
  readonly invitations: {
    listRoles(): Promise<InvitableRole[]>;
    /** The pending ones. */
    list(): Promise<InvitationSummary[]>;
    /** Invites an existing account, by email or username. */
    create(identifier: string, roleId: string): Promise<IssuedInvitation>;
    /** A fresh code for a pending invitation; the old one stops working. */
    reissue(invitationId: string): Promise<IssuedInvitation>;
    revoke(invitationId: string): Promise<void>;
    /** Joins the church a code was issued for; returns its id. */
    accept(code: string): Promise<string>;
  };
  readonly workspaces: {
    /** The person's churches; every church, for the server's staff. */
    list(): Promise<WorkspaceSummary[]>;
    /** Every church on the server, searched and paged on the server (its staff). */
    browse(query: ListPageQuery): Promise<ListPage<WorkspaceSummary>>;
    select(workspaceId: string): Promise<void>;
    /** Creates a church owned by an existing account (the platform administrator). */
    create(input: NewChurchInput): Promise<WorkspaceSummary>;
    rename(workspaceId: string, name: string): Promise<WorkspaceSummary>;
    /** Deletes a church for everyone (the platform administrator). */
    delete(workspaceId: string): Promise<void>;
    /** Makes an existing account the church's sole owner; former owners become admins. */
    replaceOwner(workspaceId: string, email: string): Promise<void>;
    /** The church's owner, looked up on the server; null when it has none. */
    getOwner(workspaceId: string): Promise<ChurchOwner | null>;
    /**
     * Accounts that could own a church (active, not the server's staff) whose
     * name, email or username contains every word of `term`. Searched on the
     * server, a few at a time, as the administrator types.
     */
    searchPossibleOwners(term: string): Promise<ListedAccount[]>;
  };
  /** The open church's people. */
  readonly members: {
    /** Creates an account that joins the open church, with a one-time password. */
    createAccount(input: NewMemberAccountInput): Promise<IssuedPassword>;
  };
  readonly sync: {
    now(): Promise<SyncStatus>;
    getStatus(): Promise<SyncStatus>;
    /** Downloads everything again, keeping the current copy until done. */
    rebuild(): Promise<SyncStatus>;
    onStatus(listener: (status: SyncStatus) => void): () => void;
    /** Content on this laptop may have changed: saved here, or synchronised. */
    onContentChanged(listener: () => void): () => void;
    /** The open church's changes not uploaded yet, oldest first. */
    listUnsent(): Promise<UnsentChange[]>;
    /**
     * Uploads a change as the operator wants it kept (over the newer copy; as
     * a new item when it was deleted elsewhere), or lets it go.
     */
    resolveUnsent(
      kind: UnsentKind,
      id: string,
      choice: 'keep' | 'discard',
    ): Promise<void>;
  };
  readonly library: {
    /**
     * By title. At most `LIBRARY_LIST_LIMIT` songs, and one more when there
     * are others.
     */
    listSongs(search: string, isArchived: boolean): Promise<SongSummary[]>;
    getSong(songId: string): Promise<Song | null>;
  };
  readonly songs: {
    create(input: SongInput): Promise<Song>;
    update(songId: string, input: SongInput): Promise<SongUpdateResult>;
    /** Copies the song to another workspace the person belongs to. */
    copy(songId: string, targetWorkspaceId: string): Promise<void>;
  };
  readonly bible: {
    listTranslations(): Promise<BibleTranslation[]>;
    listBooks(translationId: string): Promise<BibleBook[]>;
    getChapter(
      translationId: string,
      bookCode: string,
      chapter: number,
    ): Promise<BibleVerse[]>;
    search(translationId: string, search: string): Promise<BibleSearchHit[]>;
    /** Where this laptop's operator last was; null before the first time. */
    getLastPlace(): Promise<BiblePlace | null>;
    setLastPlace(place: BiblePlace): Promise<void>;
    /** Asks for a folder of USFM files; null when the operator cancels. */
    chooseImportFolder(): Promise<BibleImportPreview | null>;
    /** Imports and publishes the chosen folder, then synchronises. */
    import(input: BibleTranslationInput): Promise<void>;
    /** The translations published on the server (online). */
    listServerTranslations(): Promise<ServerBibleTranslation[]>;
    onImportProgress(
      listener: (progress: BibleImportProgress) => void,
    ): () => void;
  };
  readonly styles: {
    /**
     * The church's styles by name, from the laptop's copy; at most one is
     * the default for songs, and one for the Bible.
     */
    list(): Promise<StyleItem[]>;
    create(input: StyleInput): Promise<Style>;
    update(styleId: string, input: StyleInput): Promise<Style>;
    /** Songs that used it take the song default. Refused for a default. */
    delete(styleId: string): Promise<void>;
  };
  readonly backgrounds: {
    /** The saved backgrounds, each as this laptop can draw it now. */
    list(): Promise<BackgroundItem[]>;
    create(input: BackgroundInput): Promise<Background>;
    update(backgroundId: string, input: BackgroundInput): Promise<Background>;
    delete(backgroundId: string): Promise<void>;
  };
  readonly media: {
    /** The workspace's videos, with what this laptop holds of each. */
    list(): Promise<MediaItem[]>;
    /** Opens the system file dialog; null when the operator cancels. */
    pick(): Promise<PickedVideo | null>;
    /** Uploads a picked video straight to storage and adds it. */
    upload(input: MediaUploadInput): Promise<MediaItem>;
    /** Opens the system file dialog for an image; null when cancelled. */
    pickImage(): Promise<PickedImage | null>;
    /** Uploads a picked image (the server re-encodes it) and adds it. */
    uploadImage(token: string, name: string): Promise<MediaItem>;
    /**
     * A file for the normalised version of a picked video, written in
     * positioned chunks (see renderer/video-normalize), then picked itself.
     */
    beginNormalized(): Promise<string>;
    writeNormalized(
      outputToken: string,
      position: number,
      data: Uint8Array,
    ): Promise<void>;
    finishNormalized(
      outputToken: string,
      sourceFileName: string,
      contentType: 'video/mp4' | 'video/webm',
    ): Promise<PickedVideo>;
    discardNormalized(outputToken: string): Promise<void>;
    /** Refused (MEDIA_IN_USE) while a saved background shows the video. */
    delete(mediaId: string): Promise<void>;
    /** Keeps a still frame (WebP) drawn from a downloaded video. */
    savePoster(sha256: string, webp: Uint8Array): Promise<void>;
    onFilesChanged(
      listener: (states: readonly MediaFileState[]) => void,
    ): () => void;
    onUploadProgress(
      listener: (progress: MediaUploadProgress) => void,
    ): () => void;
  };
  readonly playlists: {
    list(): Promise<PlaylistSummary[]>;
    /** With each entry's readiness on this laptop. */
    get(playlistId: string): Promise<PlaylistView | null>;
    create(input: PlaylistInput): Promise<PlaylistView>;
    update(playlistId: string, input: PlaylistInput): Promise<PlaylistView>;
    delete(playlistId: string): Promise<void>;
  };
  readonly displays: {
    list(): Promise<DisplayInfo[]>;
    /** `null` returns to automatic placement. */
    choose(displayId: number | null): Promise<void>;
    onChanged(listener: () => void): () => void;
  };
  readonly live: {
    /** Presents a song, from the slide at `slideIndex` (the first by default). */
    start(
      songId: string,
      arrangementId: string | null,
      slideIndex?: number,
    ): Promise<LiveState>;
    startPassage(passage: PassageRequest): Promise<LiveState>;
    /**
     * Presents the whole playlist, from the entry at `entryIndex` (at its
     * slide `slideIndex`, the first by default).
     */
    startPlaylist(
      playlistId: string,
      entryIndex: number,
      slideIndex?: number,
    ): Promise<LiveState>;
    next(): Promise<LiveState>;
    previous(): Promise<LiveState>;
    goTo(index: number): Promise<LiveState>;
    toggleBlackout(): Promise<LiveState>;
    toggleTextHidden(): Promise<LiveState>;
    /**
     * Draws another saved background under what is live (null: black), the
     * text untouched, until changed or stopped. Saved nowhere.
     */
    setBackground(backgroundId: string | null): Promise<LiveState>;
    stop(): Promise<LiveState>;
    getState(): Promise<LiveState>;
    onState(listener: (state: LiveState) => void): () => void;
  };
}

/** What the projector window's preload exposes: read-only. */
export interface ProjectorApi {
  getState(): Promise<LiveState>;
  onState(listener: (state: LiveState) => void): () => void;
}
