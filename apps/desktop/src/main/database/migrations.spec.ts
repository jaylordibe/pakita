import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';

import {
  MIGRATIONS,
  type MigratableDatabase,
  migrateDatabase,
} from './migrations';

// A stand-in for a better-sqlite3 connection: records executed SQL and keeps
// `user_version`, and rolls a failed transaction back the way SQLite does.
function createFakeDatabase(initialVersion = 0) {
  const state = { userVersion: initialVersion, executed: [] as string[] };
  const database: MigratableDatabase = {
    pragma(source) {
      const assignment = /^user_version = (\d+)$/.exec(source);
      if (assignment) {
        state.userVersion = Number(assignment[1]);
        return undefined;
      }
      return state.userVersion;
    },
    exec(source) {
      if (source === 'FAIL') {
        throw new Error('migration failed');
      }
      state.executed.push(source);
      return undefined;
    },
    transaction(run) {
      return (...runArguments) => {
        const snapshot = {
          userVersion: state.userVersion,
          executed: [...state.executed],
        };
        try {
          run(...runArguments);
        } catch (error) {
          state.userVersion = snapshot.userVersion;
          state.executed = snapshot.executed;
          throw error;
        }
      };
    },
  };
  return { database, state };
}

describe('migrateDatabase', () => {
  it('applies every migration in order to a new database', () => {
    const { database, state } = createFakeDatabase();
    expect(migrateDatabase(database, ['A', 'B', 'C'])).toBe(3);
    expect(state.executed).toEqual(['A', 'B', 'C']);
    expect(state.userVersion).toBe(3);
  });

  it('applies only the migrations a database has not run', () => {
    const { database, state } = createFakeDatabase(2);
    migrateDatabase(database, ['A', 'B', 'C']);
    expect(state.executed).toEqual(['C']);
    expect(state.userVersion).toBe(3);
  });

  it('does nothing to an up-to-date database', () => {
    const { database, state } = createFakeDatabase(2);
    migrateDatabase(database, ['A', 'B']);
    expect(state.executed).toEqual([]);
  });

  it('leaves the version at the last migration that succeeded', () => {
    const { database, state } = createFakeDatabase();
    expect(() => migrateDatabase(database, ['A', 'FAIL', 'C'])).toThrow(
      'migration failed',
    );
    expect(state.executed).toEqual(['A']);
    expect(state.userVersion).toBe(1);
  });

  it('refuses a database written by a newer app version', () => {
    const { database, state } = createFakeDatabase(5);
    expect(() => migrateDatabase(database, ['A'])).toThrow('newer Pakita');
    expect(state.executed).toEqual([]);
  });
});

describe('migrateDatabase against SQLite', () => {
  it('runs migrations in transactions and records the schema version', () => {
    const database = new Database(':memory:');
    migrateDatabase(database, [
      'CREATE TABLE first (id INTEGER PRIMARY KEY) STRICT',
      'CREATE TABLE second (id INTEGER PRIMARY KEY) STRICT',
    ]);
    expect(database.pragma('user_version', { simple: true })).toBe(2);
    const tables = database
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name",
      )
      .pluck()
      .all();
    expect(tables).toEqual(['first', 'second']);
  });

  it('rolls a failing migration back completely', () => {
    const database = new Database(':memory:');
    expect(() =>
      migrateDatabase(database, [
        'CREATE TABLE first (id INTEGER PRIMARY KEY) STRICT',
        'CREATE TABLE second (id INTEGER PRIMARY KEY) STRICT; NOT VALID SQL',
      ]),
    ).toThrow();
    expect(database.pragma('user_version', { simple: true })).toBe(1);
    const tables = database
      .prepare("SELECT name FROM sqlite_schema WHERE type = 'table'")
      .pluck()
      .all();
    expect(tables).toEqual(['first']);
  });
});

describe('migration 6: themes with a text box', () => {
  it('re-reads every workspace in resync mode, keeping what it holds', () => {
    const database = new Database(':memory:');
    migrateDatabase(database, MIGRATIONS.slice(0, 5));
    database
      .prepare(
        `INSERT INTO workspace_sync_states (workspace_id, epoch, cursor, last_synced_at, is_resyncing)
         VALUES ('workspace', 'epoch', 42, '2026-11-01T00:00:00.000Z', 0)`,
      )
      .run();
    database
      .prepare(
        `INSERT INTO themes (id, workspace_id, sync_version, name, is_default, payload)
         VALUES ('theme', 'workspace', 7, 'Sunday', 1, '{}')`,
      )
      .run();
    database
      .prepare(
        "INSERT INTO resync_seen (workspace_id, kind, id) VALUES ('workspace', 'song', 'stale')",
      )
      .run();

    migrateDatabase(database, MIGRATIONS.slice(0, 6));

    expect(
      database
        .prepare(
          'SELECT epoch, cursor, is_resyncing AS isResyncing FROM workspace_sync_states',
        )
        .all(),
    ).toEqual([{ epoch: 'epoch', cursor: 0, isResyncing: 1 }]);
    expect(database.prepare('SELECT COUNT(*) FROM themes').pluck().get()).toBe(
      1,
    );
    expect(
      database.prepare('SELECT COUNT(*) FROM resync_seen').pluck().get(),
    ).toBe(0);
  });
});

describe('migration 7: saved backgrounds', () => {
  it('adds the backgrounds table and re-reads every workspace in resync mode', () => {
    const database = new Database(':memory:');
    migrateDatabase(database, MIGRATIONS.slice(0, 6));
    database
      .prepare(
        `INSERT INTO workspace_sync_states (workspace_id, epoch, cursor, last_synced_at, is_resyncing)
         VALUES ('workspace', 'epoch', 42, '2026-11-01T00:00:00.000Z', 0)`,
      )
      .run();

    migrateDatabase(database, MIGRATIONS.slice(0, 7));

    expect(
      database
        .prepare(
          'SELECT cursor, is_resyncing AS isResyncing FROM workspace_sync_states',
        )
        .all(),
    ).toEqual([{ cursor: 0, isResyncing: 1 }]);
    database
      .prepare(
        `INSERT INTO backgrounds (id, workspace_id, sync_version, name, payload)
         VALUES ('background', 'workspace', 1, 'Ocean', '{}')`,
      )
      .run();
    expect(
      database.prepare('SELECT COUNT(*) FROM backgrounds').pluck().get(),
    ).toBe(1);
  });
});

describe('migration 8: default styles replace themes', () => {
  it('drops the themes, adds default styles and re-reads every workspace in resync mode', () => {
    const database = new Database(':memory:');
    migrateDatabase(database, MIGRATIONS.slice(0, 7));
    database
      .prepare(
        `INSERT INTO workspace_sync_states (workspace_id, epoch, cursor, last_synced_at, is_resyncing)
         VALUES ('workspace', 'epoch', 42, '2026-11-01T00:00:00.000Z', 0)`,
      )
      .run();
    database
      .prepare(
        `INSERT INTO themes (id, workspace_id, sync_version, name, is_default, payload)
         VALUES ('theme', 'workspace', 7, 'Sunday', 1, '{}')`,
      )
      .run();

    migrateDatabase(database, MIGRATIONS.slice(0, 8));

    expect(
      database
        .prepare(
          'SELECT cursor, is_resyncing AS isResyncing FROM workspace_sync_states',
        )
        .all(),
    ).toEqual([{ cursor: 0, isResyncing: 1 }]);
    expect(
      database
        .prepare("SELECT name FROM sqlite_master WHERE name = 'themes'")
        .all(),
    ).toEqual([]);
    database
      .prepare(
        `INSERT INTO default_styles (workspace_id, kind, sync_version, payload)
         VALUES ('workspace', 'song', 1, '{}')`,
      )
      .run();
    expect(() =>
      database
        .prepare(
          `INSERT INTO default_styles (workspace_id, kind, sync_version, payload)
           VALUES ('workspace', 'song', 2, '{}')`,
        )
        .run(),
    ).toThrow(/UNIQUE/);
  });
});
