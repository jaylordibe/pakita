import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

import { IpcChannel, IpcEvent, type PakitaApi } from '../shared/ipc-contract';

// The operator window's ONLY access to the app: named functions, one per
// channel in the IPC contract. Never expose `ipcRenderer` itself or a generic
// `invoke(channel, …)`: either would let page script reach every handler.

const invoke = (channel: string, payload?: unknown) =>
  ipcRenderer.invoke(channel, payload);

function subscribe<Payload>(
  channel: string,
  listener: (payload: Payload) => void,
): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: Payload) =>
    listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => {
    ipcRenderer.removeListener(channel, wrapped);
  };
}

const pakita: PakitaApi = {
  app: {
    getVersion: () => invoke(IpcChannel.appGetVersion),
    getState: () => invoke(IpcChannel.appGetState),
    getUpdate: () => invoke(IpcChannel.appGetUpdate),
    openUpdate: () => invoke(IpcChannel.appOpenUpdate),
    copyText: (text) => invoke(IpcChannel.appCopyText, text),
    readClipboard: () => invoke(IpcChannel.appReadClipboard),
    getLinesPerSlide: () => invoke(IpcChannel.appGetLinesPerSlide),
    setLinesPerSlide: (size) => invoke(IpcChannel.appSetLinesPerSlide, size),
    setUnsavedChanges: (hasChanges) =>
      invoke(IpcChannel.appSetUnsavedChanges, hasChanges),
    onUpdateAvailable: (listener) =>
      subscribe(IpcEvent.updateAvailable, listener),
  },
  database: {
    getHealth: () => invoke(IpcChannel.databaseGetHealth),
  },
  server: {
    connect: (address) => invoke(IpcChannel.serverConnect, address),
  },
  account: {
    signIn: (identifier, password, isLosingChanges = false) =>
      invoke(IpcChannel.accountSignIn, {
        identifier,
        password,
        isLosingChanges,
      }),
    signOut: (isLosingChanges = false) =>
      invoke(IpcChannel.accountSignOut, { isLosingChanges }),
    changePassword: (currentPassword, newPassword) =>
      invoke(IpcChannel.accountChangePassword, {
        currentPassword,
        newPassword,
      }),
    getCapabilities: () => invoke(IpcChannel.accountGetCapabilities),
  },
  accounts: {
    list: (query) => invoke(IpcChannel.accountsList, query),
    create: (input) => invoke(IpcChannel.accountsCreate, input),
    resetPassword: (accountId) =>
      invoke(IpcChannel.accountsResetPassword, accountId),
    update: (accountId, input) =>
      invoke(IpcChannel.accountsUpdate, { accountId, input }),
  },
  invitations: {
    listRoles: () => invoke(IpcChannel.invitationsListRoles),
    list: () => invoke(IpcChannel.invitationsList),
    create: (identifier, roleId) =>
      invoke(IpcChannel.invitationsCreate, { identifier, roleId }),
    reissue: (invitationId) =>
      invoke(IpcChannel.invitationsReissue, invitationId),
    revoke: (invitationId) =>
      invoke(IpcChannel.invitationsRevoke, invitationId),
    accept: (code) => invoke(IpcChannel.invitationsAccept, code),
  },
  workspaces: {
    list: () => invoke(IpcChannel.workspacesList),
    browse: (query) => invoke(IpcChannel.workspacesBrowse, query),
    select: (workspaceId) => invoke(IpcChannel.workspaceSelect, workspaceId),
    create: (input) => invoke(IpcChannel.workspacesCreate, input),
    rename: (workspaceId, name) =>
      invoke(IpcChannel.workspacesRename, { workspaceId, name }),
    delete: (workspaceId) => invoke(IpcChannel.workspacesDelete, workspaceId),
    replaceOwner: (workspaceId, email) =>
      invoke(IpcChannel.workspacesReplaceOwner, { workspaceId, email }),
    getOwner: (workspaceId) =>
      invoke(IpcChannel.workspacesGetOwner, workspaceId),
    searchPossibleOwners: (term) =>
      invoke(IpcChannel.workspacesSearchPossibleOwners, term),
  },
  members: {
    createAccount: (input) => invoke(IpcChannel.membersCreateAccount, input),
  },
  sync: {
    now: () => invoke(IpcChannel.syncNow),
    getStatus: () => invoke(IpcChannel.syncGetStatus),
    rebuild: () => invoke(IpcChannel.syncRebuild),
    onStatus: (listener) => subscribe(IpcEvent.syncStatus, listener),
    onContentChanged: (listener) =>
      subscribe(IpcEvent.contentChanged, listener),
    listUnsent: () => invoke(IpcChannel.syncListUnsent),
    resolveUnsent: (kind, id, choice) =>
      invoke(IpcChannel.syncResolveUnsent, { kind, id, choice }),
  },
  library: {
    listSongs: (search, isArchived) =>
      invoke(IpcChannel.libraryListSongs, { search, isArchived }),
    getSong: (songId) => invoke(IpcChannel.libraryGetSong, songId),
  },
  songs: {
    create: (input) => invoke(IpcChannel.songsCreate, input),
    update: (songId, input) =>
      invoke(IpcChannel.songsUpdate, { songId, input }),
    copy: (songId, targetWorkspaceId) =>
      invoke(IpcChannel.songsCopy, { songId, targetWorkspaceId }),
  },
  bible: {
    listTranslations: () => invoke(IpcChannel.bibleListTranslations),
    listBooks: (translationId) =>
      invoke(IpcChannel.bibleListBooks, translationId),
    getChapter: (translationId, bookCode, chapter) =>
      invoke(IpcChannel.bibleGetChapter, { translationId, bookCode, chapter }),
    search: (translationId, search) =>
      invoke(IpcChannel.bibleSearch, { translationId, search }),
    getLastPlace: () => invoke(IpcChannel.bibleGetLastPlace),
    setLastPlace: (place) => invoke(IpcChannel.bibleSetLastPlace, place),
    chooseImportFolder: () => invoke(IpcChannel.bibleChooseImportFolder),
    import: (input) => invoke(IpcChannel.bibleImport, input),
    listServerTranslations: () =>
      invoke(IpcChannel.bibleListServerTranslations),
    onImportProgress: (listener) =>
      subscribe(IpcEvent.bibleImportProgress, listener),
  },
  styles: {
    list: () => invoke(IpcChannel.stylesList),
    create: (input) => invoke(IpcChannel.stylesCreate, input),
    update: (styleId, input) =>
      invoke(IpcChannel.stylesUpdate, { styleId, input }),
    delete: (styleId) => invoke(IpcChannel.stylesDelete, styleId),
  },
  backgrounds: {
    list: () => invoke(IpcChannel.backgroundsList),
    create: (input) => invoke(IpcChannel.backgroundsCreate, input),
    update: (backgroundId, input) =>
      invoke(IpcChannel.backgroundsUpdate, { backgroundId, input }),
    delete: (backgroundId) =>
      invoke(IpcChannel.backgroundsDelete, backgroundId),
  },
  media: {
    list: () => invoke(IpcChannel.mediaList),
    pick: () => invoke(IpcChannel.mediaPick),
    upload: (input) => invoke(IpcChannel.mediaUpload, input),
    pickImage: () => invoke(IpcChannel.mediaPickImage),
    uploadImage: (token, name) =>
      invoke(IpcChannel.mediaUploadImage, { token, name }),
    delete: (mediaId) => invoke(IpcChannel.mediaDelete, mediaId),
    savePoster: (sha256, webp) =>
      invoke(IpcChannel.mediaSavePoster, { sha256, webp }),
    beginNormalized: () => invoke(IpcChannel.mediaBeginNormalized),
    writeNormalized: (outputToken, position, data) =>
      invoke(IpcChannel.mediaWriteNormalized, { outputToken, position, data }),
    finishNormalized: (outputToken, sourceFileName, contentType) =>
      invoke(IpcChannel.mediaFinishNormalized, {
        outputToken,
        sourceFileName,
        contentType,
      }),
    discardNormalized: (outputToken) =>
      invoke(IpcChannel.mediaDiscardNormalized, outputToken),
    onFilesChanged: (listener) => subscribe(IpcEvent.mediaFiles, listener),
    onUploadProgress: (listener) =>
      subscribe(IpcEvent.mediaUploadProgress, listener),
  },
  playlists: {
    list: () => invoke(IpcChannel.playlistsList),
    get: (playlistId) => invoke(IpcChannel.playlistsGet, playlistId),
    create: (input) => invoke(IpcChannel.playlistsCreate, input),
    update: (playlistId, input) =>
      invoke(IpcChannel.playlistsUpdate, { playlistId, input }),
    delete: (playlistId) => invoke(IpcChannel.playlistsDelete, playlistId),
  },
  displays: {
    list: () => invoke(IpcChannel.displaysList),
    choose: (displayId) => invoke(IpcChannel.displaysChoose, displayId),
    onChanged: (listener) => subscribe(IpcEvent.displaysChanged, listener),
  },
  live: {
    start: (songId, arrangementId, slideIndex = 0) =>
      invoke(IpcChannel.liveStart, { songId, arrangementId, slideIndex }),
    startPassage: (passage) => invoke(IpcChannel.liveStartPassage, passage),
    startPlaylist: (playlistId, entryIndex, slideIndex = 0) =>
      invoke(IpcChannel.liveStartPlaylist, {
        playlistId,
        entryIndex,
        slideIndex,
      }),
    next: () => invoke(IpcChannel.liveNext),
    previous: () => invoke(IpcChannel.livePrevious),
    goTo: (index) => invoke(IpcChannel.liveGoTo, index),
    toggleBlackout: () => invoke(IpcChannel.liveToggleBlackout),
    toggleTextHidden: () => invoke(IpcChannel.liveToggleTextHidden),
    setBackground: (backgroundId) =>
      invoke(IpcChannel.liveSetBackground, backgroundId),
    stop: () => invoke(IpcChannel.liveStop),
    getState: () => invoke(IpcChannel.liveGetState),
    onState: (listener) => subscribe(IpcEvent.liveState, listener),
  },
};

contextBridge.exposeInMainWorld('pakita', pakita);
