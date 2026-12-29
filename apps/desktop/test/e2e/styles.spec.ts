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

// The church's styles against a real API: one made, chosen for a song, seen
// on the projector, made a default, and deleted.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

type SavedStyle = {
  id: string;
  name: string;
  font: string;
  isSongDefault: boolean;
  isBibleDefault: boolean;
};

const url = (resource: string) =>
  `/api/workspaces/${api.workspace.id}/${resource}`;
const list = async <Row>(resource: string) =>
  (await api.request<{ data: Row[] }>('GET', url(resource))).data;
const songStyleId = async (title: string) =>
  (await list<{ title: string; styleId: string | null }>('songs')).find(
    (song) => song.title === title,
  )?.styleId;

async function editSong(title: string): Promise<void> {
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId(`library-song-${title}`).click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
}

test.beforeAll(async () => {
  api = await startTestApi();
  for (const [title, lyrics] of [
    ['Amazing Grace', 'Amazing grace'],
    ['Be Thou My Vision', 'Be thou'],
  ]) {
    await api.request('POST', url('songs'), {
      title,
      sections: [{ key: 'v1', kind: 'verse', label: 'Verse 1', lyrics }],
    });
  }
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-styles-'));
  ({ application, operator } = await launchApp(userDataDirectory));
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    operator.getByTestId('library-song-Be Thou My Vision'),
  ).toBeVisible();
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

test('creates a style beside the ones every church starts with', async () => {
  await operator.getByTestId('tab-styles').click();
  await expect(operator.getByTestId('style-item-Songs')).toContainText('Songs');
  await expect(operator.getByTestId('style-item-Bible')).toBeVisible();

  await operator.getByTestId('style-new').click();
  await expect(operator.getByTestId('style-save')).toBeDisabled();
  await operator.getByTestId('style-name').fill('Choir');
  await operator.getByTestId('style-font').selectOption('condensed');
  // Looking at another style on the way keeps what was typed.
  await operator.getByTestId('style-item-Songs').click();
  await operator.getByTestId('style-new').click();
  await expect(operator.getByTestId('style-name')).toHaveValue('Choir');
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toHaveText('Saved');
  await expect(operator.getByTestId('style-item-Choir')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(operator.getByTestId('style-uses')).toContainText(
    'No song has chosen it',
  );
});

test('gives a song its style, drawn as it is chosen', async () => {
  await editSong('Amazing Grace');
  const picker = operator.getByTestId('song-style');
  await expect(picker.locator('option:checked')).toHaveText('Default · Songs');
  const slide = operator.getByTestId('theme-preview').first();
  await expect(slide).not.toHaveCSS('font-family', /Oswald/);
  await picker.selectOption({ label: 'Choir' });
  await expect(slide).toHaveCSS('font-family', /Oswald/);
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-save')).toHaveCount(0);

  await waitForUpload(operator);
  const choir = (await list<SavedStyle>('styles')).find(
    (style) => style.name === 'Choir',
  )!;
  expect(await songStyleId('Amazing Grace')).toBe(choir.id);
  expect(await songStyleId('Be Thou My Vision')).toBeNull();
});

test('presents each song of a playlist in its own style', async () => {
  for (const title of ['Amazing Grace', 'Be Thou My Vision']) {
    if (title === 'Amazing Grace') {
      await operator.getByTestId('tab-playlists').click();
      await operator.getByTestId('playlist-new').click();
      await operator.getByTestId('playlist-new-name').fill('Sunday');
      await operator.getByTestId('playlist-create').click();
      await expect(operator.getByTestId('playlist-Sunday')).toBeVisible();
      await operator.getByTestId('tab-show').click();
    }
    await operator.getByTestId(`library-song-${title}`).click();
    await expect(operator.getByRole('status')).toHaveCount(0);
    await operator
      .getByTestId('add-to-playlist')
      .selectOption({ label: 'Sunday' });
    await expect(operator.getByRole('status')).toContainText('Added to Sunday');
  }
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday').click();
  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  const stage = projector.locator('#stage');
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  await expect(stage).toHaveCSS('font-family', /Oswald/);
  await operator.getByTestId('live-next').click();
  await expect(projector.locator('#slide')).toHaveText('Be thou');
  await expect(stage).not.toHaveCSS('font-family', /Oswald/);
  await operator.getByTestId('live-previous').click();
  await expect(stage).toHaveCSS('font-family', /Oswald/);

  // Editing the style never changes what is on screen.
  await operator.getByTestId('tab-styles').click();
  await operator.getByTestId('style-item-Choir').click();
  await operator.getByTestId('style-font').selectOption('serif');
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toHaveText('Saved');
  await expect(stage).toHaveCSS('font-family', /Oswald/);
  await operator.getByTestId('live-stop').click();
});

test('makes another style the default for songs', async () => {
  // A default cannot be deleted; a new one is chosen first.
  await operator.getByTestId('style-item-Songs').click();
  await expect(operator.getByTestId('style-delete')).toBeDisabled();
  await operator.getByTestId('style-duplicate').click();
  await expect(operator.getByTestId('style-name')).toHaveValue('Songs copy');
  await operator.getByTestId('style-name').fill('Large');
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toHaveText('Saved');
  await operator.getByTestId('style-make-default-song').click();
  await expect(operator.getByTestId('style-uses')).toContainText(
    'Default for songs',
  );
  await expect(operator.getByTestId('style-delete')).toBeDisabled();

  await operator.getByTestId('style-item-Songs').click();
  await expect(operator.getByTestId('style-delete')).toBeEnabled();
  // Unused, so nothing to ask.
  await operator.getByTestId('style-delete').click();
  await expect(operator.getByTestId('style-item-Songs')).toHaveCount(0);

  await waitForUpload(operator);
  const styles = await list<SavedStyle>('styles');
  expect(styles.map((style) => style.name).sort()).toEqual([
    'Bible',
    'Choir',
    'Large',
  ]);
  expect(
    styles.filter((style) => style.isSongDefault).map((style) => style.name),
  ).toEqual(['Large']);
});

test('says how many songs use a style before deleting it', async () => {
  await operator.getByTestId('style-item-Choir').click();
  await operator.getByTestId('style-delete').click();
  await expect(operator.getByTestId('style-delete-question')).toContainText(
    '1 song uses this style',
  );
  await operator.getByTestId('style-delete-confirm').click();
  await expect(operator.getByTestId('style-item-Choir')).toHaveCount(0);

  await editSong('Amazing Grace');
  await expect(
    operator.getByTestId('song-style').locator('option:checked'),
  ).toHaveText('Default · Large');
  await waitForUpload(operator);
  expect(
    (await list<SavedStyle>('styles')).map((style) => style.name).sort(),
  ).toEqual(['Bible', 'Large']);
});
