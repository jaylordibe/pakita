import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import Database from 'better-sqlite3';
import { globSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchApp } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// Phase 5 against a real API: copying a song to another branch, and
// downloading a church's content again without losing the current copy.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;
let branchId: string;

test.beforeAll(async () => {
  api = await startTestApi();
  // Only the administrator starts a church; the owner of the first owns this
  // one too.
  const branch = await api.adminRequest<{ id: string }>(
    'POST',
    '/api/workspaces',
    {
      name: 'Grace Church North',
      slug: `grace-north-${process.pid}`,
      ownerEmail: api.owner.identifier,
    },
  );
  branchId = branch.id;
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Amazing Grace',
    sections: [
      { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'Amazing grace' },
    ],
  });
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-sharing-'));
  ({ application, operator } = await launchApp(userDataDirectory));
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

test('copies a song to another branch', async () => {
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  // Two churches: the operator is asked which one.
  await operator.getByTestId(`workspace-${api.workspace.slug}`).click();

  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator
    .getByTestId('copy-to-workspace')
    .selectOption({ label: 'Grace Church North' });
  await expect(operator.getByRole('status')).toContainText(
    'Copied to Grace Church North',
  );
  const copies = await api.request<{ data: Array<{ title: string }> }>(
    'GET',
    `/api/workspaces/${branchId}/songs`,
  );
  expect(copies.data.map((song) => song.title)).toEqual(['Amazing Grace']);
});

test('downloads everything again: the library stays, and a stray copy goes', async () => {
  // A row the server's history does not contain, as a damaged copy might.
  const [databasePath] = globSync(
    join(userDataDirectory, 'accounts', '*', 'pakita.sqlite'),
  );
  const database = new Database(databasePath!);
  database
    .prepare(
      `INSERT INTO songs (id, workspace_id, sync_version, title, artist, is_archived, search_text, payload)
       VALUES ('stray', ?, 1, 'Stray Song', NULL, 0, 'stray song', '{}')`,
    )
    .run(api.workspace.id);
  database.close();
  await operator.getByTestId('library-search').fill('s');
  await operator.getByTestId('library-search').fill('');
  await expect(operator.getByTestId('library-song-Stray Song')).toBeVisible();

  await operator.getByTestId('account-menu').click();
  await operator.getByTestId('sync-rebuild').click();
  await expect(operator.getByTestId('library-song-Stray Song')).toHaveCount(0);
  await expect(
    operator.getByTestId('library-song-Amazing Grace'),
  ).toBeVisible();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
});

test('the church list offers no way to start a church', async () => {
  // Starting a church is the server administrator's, on the Server screen.
  await operator.getByTestId('account-menu').click();
  await operator.getByRole('menuitem', { name: 'Change church' }).click();
  await expect(
    operator.getByTestId(`workspace-${api.workspace.slug}`),
  ).toBeVisible();
  await expect(operator.getByTestId('workspace-create')).toHaveCount(0);
  await expect(operator.getByTestId('invitation-code')).toBeVisible();
});

test('someone else signing in waits for the presentation, then finds nothing of the last account', async () => {
  const openLibraries = () =>
    globSync(join(userDataDirectory, 'accounts/*/pakita.sqlite'));
  const signInAsAdministrator = () =>
    operator.evaluate(
      ({ identifier, password }) =>
        window.pakita.account.signIn(identifier, password).then(
          () => 'signed in',
          (error: Error) => error.message,
        ),
      api.administrator,
    );
  await operator.evaluate(async () => {
    const [song] = await window.pakita.library.listSongs('', false);
    await window.pakita.live.start(song!.id, null, 0);
  });
  expect(await signInAsAdministrator()).toContain(
    'Stop presenting before signing in as someone else.',
  );
  const state = await operator.evaluate(() => window.pakita.live.getState());
  expect(state.isLive).toBe(true);
  const [ownersLibrary] = openLibraries();
  expect(ownersLibrary).toBeDefined();

  await operator.evaluate(() => window.pakita.live.stop());
  expect(await signInAsAdministrator()).toBe('signed in');
  expect(
    await operator.evaluate(() => window.pakita.library.listSongs('', false)),
  ).toEqual([]);
  expect(openLibraries()).not.toContain(ownersLibrary);
});
