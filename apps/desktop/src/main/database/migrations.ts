// The local database's schema, as an ordered list of migrations. Migration N
// (1-based) takes the database from `user_version` N-1 to N, in one
// transaction. Append only: never edit or reorder a migration that has
// shipped, because laptops already ran it.
//
export const MIGRATIONS: readonly string[] = [
  // 1 — synchronised songs. A song is stored as the server sent it
  // (`payload`, the API's SongResponseDto), plus the columns the library
  // lists and searches by. `workspace_sync_states` remembers how far each
  // workspace has synchronised and which server history (`epoch`) that was.
  `
  CREATE TABLE workspace_sync_states (
    workspace_id TEXT PRIMARY KEY NOT NULL,
    epoch TEXT NOT NULL,
    cursor INTEGER NOT NULL CHECK (cursor >= 0),
    last_synced_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE songs (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    title TEXT NOT NULL,
    artist TEXT,
    is_archived INTEGER NOT NULL CHECK (is_archived IN (0, 1)),
    search_text TEXT NOT NULL,
    payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX songs_workspace_title ON songs (workspace_id, title COLLATE NOCASE);
  `,
  // 2 — full resynchronisation that keeps the old copy presentable until the
  // new one is complete: while `is_resyncing`, every song the new history
  // contains is recorded in `resync_seen_songs`; songs it lacks are removed
  // only when the last page has arrived.
  `
  ALTER TABLE workspace_sync_states
    ADD COLUMN is_resyncing INTEGER NOT NULL DEFAULT 0 CHECK (is_resyncing IN (0, 1));
  CREATE TABLE resync_seen_songs (
    workspace_id TEXT NOT NULL,
    song_id TEXT NOT NULL,
    PRIMARY KEY (workspace_id, song_id)
  ) STRICT;
  `,
  // 3 — Bible translations, downloaded whole and verified (see BibleStore),
  // with a full-text index for searching offline.
  `
  CREATE TABLE bible_translations (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    language_code TEXT NOT NULL,
    attribution TEXT NOT NULL,
    content_hash TEXT NOT NULL,
    verse_count INTEGER NOT NULL CHECK (verse_count >= 0)
  ) STRICT;
  CREATE TABLE bible_books (
    translation_id TEXT NOT NULL REFERENCES bible_translations (id) ON DELETE CASCADE,
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    position INTEGER NOT NULL,
    chapter_count INTEGER NOT NULL CHECK (chapter_count > 0),
    PRIMARY KEY (translation_id, code)
  ) STRICT;
  CREATE TABLE bible_verses (
    translation_id TEXT NOT NULL REFERENCES bible_translations (id) ON DELETE CASCADE,
    book_code TEXT NOT NULL,
    chapter INTEGER NOT NULL CHECK (chapter > 0),
    verse INTEGER NOT NULL CHECK (verse > 0),
    text TEXT NOT NULL,
    UNIQUE (translation_id, book_code, chapter, verse)
  ) STRICT;
  CREATE VIRTUAL TABLE bible_verses_search USING fts5(
    text,
    content = 'bible_verses',
    content_rowid = 'rowid',
    tokenize = 'unicode61 remove_diacritics 2'
  );
  `,
  // 4 — synchronised themes and playlists, stored like songs (the server's
  // response as the payload, plus the columns listed by). Resynchronisation
  // now records every kind of content it sees, in one table.
  `
  CREATE TABLE themes (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    name TEXT NOT NULL,
    is_default INTEGER NOT NULL CHECK (is_default IN (0, 1)),
    payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX themes_workspace_name ON themes (workspace_id, name COLLATE NOCASE);
  CREATE TABLE playlists (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    name TEXT NOT NULL,
    service_date TEXT,
    payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX playlists_workspace_date ON playlists (workspace_id, service_date);
  CREATE TABLE resync_seen (
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    PRIMARY KEY (workspace_id, kind, id)
  ) STRICT;
  INSERT INTO resync_seen (workspace_id, kind, id)
    SELECT workspace_id, 'song', song_id FROM resync_seen_songs;
  DROP TABLE resync_seen_songs;
  -- An older app may already have synchronised past themes and playlists it
  -- could not store: read the history once more. What the laptop already
  -- holds is skipped by its version, so only the missing content arrives.
  UPDATE workspace_sync_states SET cursor = 0;
  `,
  // 5 — synchronised background videos, stored like themes. Only the rows
  // live here: a video's bytes are a file named by its SHA-256 in the media
  // folder, put there only once verified (see media-files), so that file's
  // presence is what "downloaded" means.
  `
  CREATE TABLE media (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    name TEXT NOT NULL,
    sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
    payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX media_workspace_name ON media (workspace_id, name COLLATE NOCASE);
  -- An older app may already have synchronised past videos it could not
  -- store: read the history once more (what the laptop holds is skipped).
  UPDATE workspace_sync_states SET cursor = 0;
  `,
  // 6 — themes gained a text box. An older app stored the themes it read
  // without one (it keeps only the fields it knows), and a normal read skips
  // a theme the laptop holds at the same version: read the whole history
  // again in resync mode, which replaces every row and keeps the current copy
  // until it completes, as "Re-download all" does.
  `
  DELETE FROM resync_seen;
  UPDATE workspace_sync_states SET cursor = 0, is_resyncing = 1;
  `,
  // 7 — saved backgrounds, stored like themes; themes now name a default
  // background, and song sections their slide themes. As in 6, an older app
  // stored what it read without the new fields: read the whole history again
  // in resync mode (the server's new epoch asks for it too).
  `
  CREATE TABLE backgrounds (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    name TEXT NOT NULL,
    payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX backgrounds_workspace_name ON backgrounds (workspace_id, name COLLATE NOCASE);
  DELETE FROM resync_seen;
  UPDATE workspace_sync_states SET cursor = 0, is_resyncing = 1;
  `,
  // 8 — default styles replace themes: one per workspace and kind of slide
  // (songs, Bible), the server's response as the payload. Themes go; songs
  // and playlists no longer name one. As in 6, read the whole history again
  // in resync mode (the server's new epoch asks for it too).
  `
  CREATE TABLE default_styles (
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    payload TEXT NOT NULL,
    PRIMARY KEY (workspace_id, kind)
  ) STRICT;
  DROP TABLE themes;
  DELETE FROM resync_seen;
  UPDATE workspace_sync_states SET cursor = 0, is_resyncing = 1;
  `,
  // 9 — changes saved on this laptop and not uploaded yet (see UnsentStore),
  // and which server version each uploaded save became. Revisions start at
  // 2^40, above any server version (a 32-bit integer).
  `
  CREATE TABLE unsent_changes (
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL
      CHECK (kind IN ('song', 'playlist', 'background', 'defaultStyle')),
    id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    base_version INTEGER,
    base_epoch TEXT,
    input TEXT,
    payload TEXT,
    sent_payload TEXT,
    is_sent INTEGER NOT NULL DEFAULT 0 CHECK (is_sent IN (0, 1)),
    problem TEXT CHECK (problem IN ('conflict', 'deleted', 'refused')),
    problem_message TEXT,
    PRIMARY KEY (workspace_id, kind, id),
    CHECK ((input IS NULL) = (payload IS NULL))
  ) STRICT;
  CREATE TABLE sent_revisions (
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    sync_version INTEGER NOT NULL,
    PRIMARY KEY (workspace_id, kind, id)
  ) STRICT;
  CREATE TABLE local_revision (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    last INTEGER NOT NULL
  ) STRICT;
  INSERT INTO local_revision (id, last) VALUES (1, 1099511627776);
  `,
  // 10 — named styles, stored like backgrounds, replace the two default
  // styles; songs name one. Until the first synchronisation the laptop keeps
  // the looks it has, each as a style of its own under an id made here. As in
  // 6, read the whole history again in resync mode: it brings every style and
  // song as the server now holds them, and its end removes these stand-ins.
  // The unsent changes' kinds change with it (SQLite cannot alter a CHECK).
  `
  CREATE TABLE styles (
    id TEXT PRIMARY KEY NOT NULL,
    workspace_id TEXT NOT NULL,
    sync_version INTEGER NOT NULL CHECK (sync_version > 0),
    name TEXT NOT NULL,
    payload TEXT NOT NULL
  ) STRICT;
  CREATE INDEX styles_workspace_name ON styles (workspace_id, name COLLATE NOCASE);
  INSERT INTO styles (id, workspace_id, sync_version, name, payload)
    SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
             substr(hex(randomblob(2)), 2) || '-8' ||
             substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
           workspace_id, sync_version,
           CASE kind WHEN 'song' THEN 'Songs' ELSE 'Bible' END,
           json_set(json_remove(payload, '$.kind'),
             '$.isSongDefault', json(iif(kind = 'song', 'true', 'false')),
             '$.isBibleDefault', json(iif(kind = 'bible', 'true', 'false')),
             '$.createdAt', '1970-01-01T00:00:00.000Z',
             '$.updatedAt', '1970-01-01T00:00:00.000Z')
    FROM default_styles;
  UPDATE styles SET payload = json_set(payload, '$.id', id, '$.name', name);
  DROP TABLE default_styles;

  CREATE TABLE unsent_changes_new (
    workspace_id TEXT NOT NULL,
    kind TEXT NOT NULL
      CHECK (kind IN ('song', 'playlist', 'background', 'style')),
    id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    base_version INTEGER,
    base_epoch TEXT,
    input TEXT,
    payload TEXT,
    sent_payload TEXT,
    is_sent INTEGER NOT NULL DEFAULT 0 CHECK (is_sent IN (0, 1)),
    problem TEXT CHECK (problem IN ('conflict', 'deleted', 'refused')),
    problem_message TEXT,
    PRIMARY KEY (workspace_id, kind, id),
    CHECK ((input IS NULL) = (payload IS NULL))
  ) STRICT;
  INSERT INTO unsent_changes_new
    SELECT workspace_id, kind, id, revision, base_version, base_epoch, input,
           payload, sent_payload, is_sent, problem, problem_message
    FROM unsent_changes WHERE kind <> 'defaultStyle';
  DROP TABLE unsent_changes;
  ALTER TABLE unsent_changes_new RENAME TO unsent_changes;
  DELETE FROM sent_revisions WHERE kind = 'defaultStyle';

  DELETE FROM resync_seen;
  UPDATE workspace_sync_states SET cursor = 0, is_resyncing = 1;
  `,
];

export const LATEST_SCHEMA_VERSION = MIGRATIONS.length;

/** The subset of a better-sqlite3 connection the runner needs. */
export interface MigratableDatabase {
  pragma(source: string, options: { simple: true }): unknown;
  exec(source: string): unknown;
  transaction<Arguments extends unknown[]>(
    run: (...runArguments: Arguments) => void,
  ): (...runArguments: Arguments) => void;
}

/**
 * Brings the database up to `migrations.length`. A database from a NEWER app
 * version is refused rather than written to: this build cannot know what that
 * schema means.
 */
export function migrateDatabase(
  database: MigratableDatabase,
  migrations: readonly string[] = MIGRATIONS,
): number {
  const currentVersion = Number(
    database.pragma('user_version', { simple: true }),
  );
  if (currentVersion > migrations.length) {
    throw new Error(
      `The local database (schema ${currentVersion}) was written by a newer Pakita ` +
        `(this one knows schema ${migrations.length}). Update Pakita.`,
    );
  }
  migrations.slice(currentVersion).forEach((migration, offset) => {
    const version = currentVersion + offset + 1;
    database.transaction(() => {
      database.exec(migration);
      database.pragma(`user_version = ${version}`, { simple: true });
    })();
  });
  return migrations.length;
}
