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

import { findProjector, launchApp, waitForUpload } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// Editing with the church's server out of reach: everything saves on the
// laptop, presents, survives a restart, and uploads when the server answers.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

const url = (resource: string) =>
  `/api/workspaces/${api.workspace.id}/${resource}`;
const list = async <Row>(resource: string) =>
  (await api.request<{ data: Row[] }>('GET', url(resource))).data;
const songNamed = async (title: string) =>
  (await list<{ id: string; title: string }>('songs')).find(
    (song) => song.title === title,
  );

/** Renames the open song in the editor and saves it. */
async function rename(from: string, to: string): Promise<void> {
  await operator.getByTestId(`library-song-${from}`).click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('song-title').fill(to);
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId(`library-song-${to}`)).toBeVisible();
}

async function syncNow(): Promise<void> {
  await operator.evaluate(async () => {
    await window.pakita.sync.now();
  });
}

/**
 * Where the system has no keychain (Linux in CI) a restart ends the sign-in.
 * The same person signing in again keeps what they saved.
 */
async function signInAgainIfAsked(): Promise<void> {
  const { account } = await operator.evaluate(() =>
    window.pakita.app.getState(),
  );
  if (account?.isSignedIn) return;
  await operator.getByTestId('sign-in-again').click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(operator.getByTestId('loss-dialog')).toHaveCount(0);
}

test.beforeAll(async () => {
  api = await startTestApi();
  await api.request('POST', url('songs'), {
    title: 'Amazing Grace',
    sections: [
      { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'Amazing grace' },
    ],
  });
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-offline-'));
  ({ application, operator } = await launchApp(userDataDirectory));
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    operator.getByTestId('library-song-Amazing Grace'),
  ).toBeVisible();
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

test('saves songs, a playlist, a background and a style with no server', async () => {
  await api.stop();

  await operator.getByTestId('new-song').click();
  await operator.getByTestId('song-title').fill('Made offline');
  await operator.getByTestId('slide-edit-text').click();
  await operator.getByTestId('slide-text').fill('Sung with no internet');
  await operator.getByTestId('slide-edit-text').click();
  await operator.getByTestId('song-save').click();
  await expect(
    operator
      .getByTestId('library-song-Made offline')
      .locator('[data-unsent="waiting"]'),
  ).toBeVisible();
  await rename('Amazing Grace', 'Amazing Grace (edited)');

  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-new').click();
  await operator.getByTestId('playlist-new-name').fill('Sunday');
  await operator.getByTestId('playlist-create').click();
  await expect(operator.getByTestId('playlist-Sunday')).toBeVisible();
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Made offline').click();
  await operator
    .getByTestId('add-to-playlist')
    .selectOption({ label: 'Sunday' });
  await expect(operator.getByRole('status')).toContainText('Added to Sunday');

  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-name').fill('Ocean');
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-Ocean')).toBeVisible();

  await operator.getByTestId('tab-styles').click();
  await operator.getByTestId('style-font').selectOption('serif');
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toHaveText('Saved');
  // A copy of it, and a song that uses it: nothing waits for the server.
  await operator.getByTestId('style-duplicate').click();
  await expect(operator.getByTestId('style-name')).toHaveValue('Songs copy');
  await operator.getByTestId('style-font').selectOption('condensed');
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toHaveText('Saved');
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Made offline').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator
    .getByTestId('song-style')
    .selectOption({ label: 'Songs copy' });
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-save')).toHaveCount(0);

  // Two songs, a playlist (created, then filled: one upload), a background
  // and two styles.
  await expect(operator.getByTestId('sync-status')).toHaveText(
    'Offline · 6 changes to upload',
  );
});

test('presents what was saved offline, also after a restart', async () => {
  await application.close();
  ({ application, operator } = await launchApp(userDataDirectory));
  await operator.getByTestId('library-song-Made offline').click();
  await operator.getByTestId('go-live').click();
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'Sung with no internet',
  );
  await expect((await findProjector(application)).locator('#stage')).toHaveCSS(
    'font-family',
    /Oswald/,
  );
  await expect(operator.getByTestId('sync-status')).toContainText(
    '6 changes to upload',
  );
});

test('uploads everything once the server answers, without touching what is live', async () => {
  await api.start();
  await signInAgainIfAsked();
  await expect(operator.getByTestId('sync-now')).toBeVisible();
  await syncNow();
  await waitForUpload(operator);
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await expect(operator.locator('[data-unsent]')).toHaveCount(0);

  // The grid still follows the song on screen: it is the same song.
  await expect(operator.getByText('On screen', { exact: true })).toBeVisible();
  await operator.getByTestId('live-stop').click();

  const songs = await list<{
    id: string;
    title: string;
    styleId: string | null;
  }>('songs');
  expect(songs.map((song) => song.title).sort()).toEqual([
    'Amazing Grace (edited)',
    'Made offline',
  ]);
  const playlists = await list<{
    name: string;
    items: Array<{ songId: string | null }>;
  }>('playlists');
  expect(playlists).toHaveLength(1);
  expect(playlists[0]!.items.map((item) => item.songId)).toEqual([
    songs.find((song) => song.title === 'Made offline')!.id,
  ]);
  expect(await list('backgrounds')).toHaveLength(1);
  const style = await api.request<{ font: string }>(
    'GET',
    url('default-styles/song'),
  );
  expect(style.font).toBe('serif');
  const copy = (await list<{ id: string; name: string }>('styles')).find(
    (row) => row.name === 'Songs copy',
  );
  expect(copy).toBeDefined();
  expect(songs.find((song) => song.title === 'Made offline')!.styleId).toBe(
    copy!.id,
  );
});

test('asks whose to keep when a song was edited on two laptops', async () => {
  const song = (await songNamed('Made offline'))!;
  await api.stop();
  await rename('Made offline', 'Mine');
  await expect(operator.getByTestId('sync-status')).toContainText('Offline');
  await api.start();
  await api.request('PATCH', url(`songs/${song.id}`), { title: 'Theirs' });
  await syncNow();

  await expect(operator.getByTestId('unsent-problems')).toContainText(
    '1 change needs your choice',
  );
  // Neither copy was overwritten.
  expect(await songNamed('Theirs')).toBeDefined();
  await expect(operator.getByTestId('library-song-Mine')).toBeVisible();

  // Someone else signing in here would lose it: refused until accepted.
  const attempt = await operator.evaluate(
    ({ identifier, password }) =>
      window.pakita.account.signIn(identifier, password),
    api.administrator,
  );
  expect(attempt).toEqual({ unsentCount: 1 });
  await expect(operator.getByTestId('library-song-Mine')).toBeVisible();

  await operator.getByTestId('unsent-problems').click();
  await expect(operator.getByTestId('unsent-Mine')).toContainText(
    'It was changed on another laptop too.',
  );
  await operator.getByTestId('unsent-keep').click();
  await expect(operator.getByTestId('unsent-dialog')).toHaveCount(0);
  await waitForUpload(operator);
  expect(await songNamed('Mine')).toBeDefined();
  expect(await songNamed('Theirs')).toBeUndefined();
});

test('warns before signing out loses changes', async () => {
  await api.stop();
  await rename('Mine', 'Only here');
  await operator.getByTestId('account-menu').click();
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByTestId('loss-dialog')).toContainText(
    '1 change has not been uploaded',
  );
  await operator.getByTestId('loss-keep').click();
  await expect(operator.getByTestId('loss-dialog')).toHaveCount(0);
  await expect(operator.getByTestId('library-song-Only here')).toBeVisible();
});

test('warns when it cannot tell whether changes would be lost', async () => {
  // A database written by a newer Pakita is refused, not opened.
  const setVersion = (change: number) => {
    const [file] = globSync(join(userDataDirectory, '**/pakita.sqlite'));
    const database = new Database(file);
    const version = database.pragma('user_version', { simple: true }) as number;
    database.pragma(`user_version = ${version + change}`);
    database.close();
  };
  await application.close();
  setVersion(1000);
  ({ application, operator } = await launchApp(userDataDirectory));
  await operator.getByTestId('account-menu').click();
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByTestId('loss-dialog')).toContainText(
    'Some changes may not have been uploaded',
  );
  await operator.getByTestId('loss-keep').click();

  // Nothing was removed: readable again, it is all there.
  await application.close();
  setVersion(-1000);
  ({ application, operator } = await launchApp(userDataDirectory));
  await expect(operator.getByTestId('library-song-Only here')).toBeVisible();
});

test('uploads first when signing out with the server in reach', async () => {
  await api.start();
  await signInAgainIfAsked();
  await operator.getByTestId('account-menu').click();
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByTestId('sign-in-identifier')).toBeVisible();
  expect(await songNamed('Only here')).toBeDefined();
});
