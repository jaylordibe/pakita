import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findProjector, launchApp, waitForUpload } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// A mistake noticed in the middle of a service: the song on screen is opened
// where it is shown, without looking for it in the library. Then each slide's
// own tag, and the lyrics as text.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

test.beforeAll(async () => {
  api = await startTestApi();
  const church = `/api/workspaces/${api.workspace.id}`;
  const create = (title: string, lyrics: string) =>
    api.request<{ id: string }>('POST', `${church}/songs`, {
      title,
      sections: [{ key: 'v', kind: 'verse', label: 'Verse', lyrics }],
    });
  const grace = await create('Amazing Grace', 'Amazing grace');
  const maker = await create('Way Maker', 'In our mist\n\nIn this place');
  await api.request('POST', `${church}/playlists`, {
    name: 'Sunday',
    items: [
      { kind: 'song', songId: grace.id },
      { kind: 'song', songId: maker.id },
    ],
  });
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-edit-live-'));
  ({ application, operator } = await launchApp(userDataDirectory));
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(operator.getByTestId('show-entry-1')).toBeVisible();
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

const openSlide = () => operator.locator('[data-thumb][aria-current="true"]');

test('edits a playlist’s song from the grid, at the slide on screen', async () => {
  // Nothing to edit with nothing on screen.
  await expect(operator.getByTestId('live-edit')).toHaveCount(0);
  await operator.getByTestId('show-entry-1').dblclick();
  await operator.getByTestId('live-next').click();
  await operator.getByTestId('song-edit').click();
  await expect(operator.getByTestId('song-title')).toHaveValue('Way Maker');
  await expect(openSlide()).toContainText('In this place');

  // The whole deck stays one click away meanwhile, and the backgrounds.
  await operator.getByTestId('live-slide-1').click();
  await expect(operator.getByTestId('live-preview')).toContainText(
    'In our mist',
  );
  await expect(operator.getByTestId('live-backgrounds')).toBeVisible();

  await operator.getByTestId('editor-slide-0').click();
  await operator.getByTestId('slide-edit-text').click();
  await operator.getByTestId('slide-text').fill('In our midst');
  await operator.getByTestId('slide-edit-text').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('In our mist');
  await operator.getByTestId('song-save').click();
  // Corrected for everyone at once, on the slide that was showing.
  await expect(projector.locator('#slide')).toHaveText('In our midst');
  await expect(operator.getByTestId('live-title')).toContainText('Sunday');
  await expect(operator.getByTestId('go-live')).toHaveCount(0);
  // Back at the playlist's entry, corrected.
  await expect(operator.getByTestId('show-entry-1')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(operator.getByTestId('song-slide-0')).toContainText(
    'In our midst',
  );
});

test('never lets another laptop’s change reach the screen by itself', async () => {
  const church = `/api/workspaces/${api.workspace.id}`;
  await waitForUpload(operator);
  const songs = await api.request<{
    data: Array<{ id: string; title: string }>;
  }>('GET', `${church}/songs`);
  const { id } = songs.data.find((song) => song.title === 'Amazing Grace')!;
  await operator.getByTestId('show-entry-0').dblclick();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  await api.request('PATCH', `${church}/songs/${id}`, {
    sections: [
      { key: 'v', kind: 'verse', label: 'Verse', lyrics: 'Changed elsewhere' },
    ],
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('song-slide-0')).toContainText(
    'Changed elsewhere',
  );
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  await operator.getByTestId('show-entry-1').dblclick();
});

test('edits the song on screen from another page, asking about other edits', async () => {
  await operator.getByTestId('live-next').click();
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByTestId('song-edit').click();
  await operator.getByTestId('song-title').fill('Not saved');
  await operator.getByTestId('live-edit').click();
  await operator.getByTestId('leave-confirm').click();
  await expect(operator.getByTestId('song-title')).toHaveValue('Way Maker');
  await operator.getByRole('button', { name: 'Cancel' }).click();

  await operator.getByTestId('tab-bible').click();
  await operator.getByTestId('live-edit').click();
  await expect(operator.getByTestId('song-title')).toHaveValue('Way Maker');
  await expect(openSlide()).toContainText('In this place');
});

test('tags each slide on its own', async () => {
  const bands = operator.locator('.thumb-part');
  await operator.getByTestId('slide-tag').selectOption('Pre-Chorus');
  await expect(bands).toHaveText(['Verse', 'Pre-Chorus']);
  await operator.getByTestId('slide-part').fill('Pre-Chorus 2');
  await expect(bands).toHaveText(['Verse', 'Pre-Chorus 2']);
  await expect(operator.getByTestId('slide-tag')).toHaveValue('Pre-Chorus');

  // Undo stays in its own slide.
  await operator.getByTestId('editor-slide-0').click();
  await operator.getByTestId('slide-part').focus();
  await operator.keyboard.press('ControlOrMeta+z');
  await expect(bands).toHaveText(['Verse', 'Pre-Chorus 2']);

  await operator.getByTestId('song-save').click();
  await operator.getByTestId('library-song-Way Maker').click();
  await operator.getByTestId('song-edit').click();
  await expect(bands).toHaveText(['Verse', 'Pre-Chorus 2']);
});

test('shows all the lyrics without a tag nobody wrote', async () => {
  await operator.getByTestId('song-edit-all-lyrics').click();
  await expect(operator.getByTestId('song-all-lyrics')).toHaveValue(
    'In our midst\n\n[Pre-Chorus 2]\nIn this place',
  );
  await operator.getByTestId('song-all-lyrics-apply').click();
  await expect(operator.locator('.thumb-part')).toHaveText([
    'Verse',
    'Pre-Chorus 2',
  ]);
  await operator.getByTestId('new-song').click();
  await operator.getByTestId('song-edit-all-lyrics').click();
  await expect(operator.getByTestId('song-all-lyrics')).toHaveValue('');
});
