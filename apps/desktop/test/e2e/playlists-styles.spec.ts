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

// Phase 4's acceptance flow against a real API: the song style and a
// playlist made on the laptop, the playlist's readiness, and the playlist
// presented as one deck; then the song editor's slides and their styles.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

const song = (title: string, lyrics: string) => ({
  title,
  sections: [{ key: 'v1', kind: 'verse', label: 'Verse 1', lyrics }],
});

test.beforeAll(async () => {
  api = await startTestApi();
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-playlists-'));
  ({ application, operator } = await launchApp(userDataDirectory));
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

test('signs in with two songs in the library', async () => {
  const songsUrl = `/api/workspaces/${api.workspace.id}/songs`;
  await api.request('POST', songsUrl, song('Amazing Grace', 'Amazing grace'));
  await api.request('POST', songsUrl, song('Be Thou My Vision', 'Be thou'));

  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  // The owner's only church opens without asking.
  await expect(
    operator.getByTestId('library-song-Be Thou My Vision'),
  ).toBeVisible();
});

test('offers no Bible import inside a church', async () => {
  // Importing is the server administrator's, on the Server screen; a church
  // owner is never offered it.
  await operator.getByTestId('tab-bible').click();
  await expect(operator.getByTestId('bible-empty')).toBeVisible();
  await expect(operator.getByTestId('bible-import-open')).toHaveCount(0);
});

test('sets the church’s song style, previewed as it will look', async () => {
  // A saved background first: the style shows it.
  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-name').fill('Ocean');
  await operator.getByTestId('background-kind-gradient').check();
  await operator.getByTestId('background-gradient').selectOption('ocean');
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-Ocean')).toContainText(
    'Gradient',
  );

  // Styles: Songs is open first, with nothing to save yet.
  await operator.getByTestId('tab-styles').click();
  await expect(operator.getByTestId('style-item-Songs')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(operator.getByTestId('style-save')).toBeDisabled();
  // Words only: a background is chosen live.
  await expect(operator.getByTestId('style-background')).toHaveCount(0);
  await operator.getByTestId('style-font').selectOption('serif');
  await expect(operator.getByTestId('theme-preview')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toHaveText('Saved');
  await expect(operator.getByTestId('style-save')).toBeDisabled();
  // A change since is not saved, so the note goes; undone, it is as saved.
  await operator.getByTestId('style-font').selectOption('sans');
  await expect(operator.getByTestId('style-saved')).toHaveCount(0);
  await operator.getByTestId('style-revert').click();
  await expect(operator.getByTestId('style-font')).toHaveValue('serif');

  // The Bible has its own, untouched.
  await operator.getByTestId('style-item-Bible').click();
  await expect(operator.getByTestId('style-font')).toHaveValue('sans');
});

test('plans a playlist from the library and shows what is ready', async () => {
  await operator.getByTestId('tab-playlists').click();
  // A button, like New background: never a box that reads as a search.
  await operator.getByTestId('playlist-new').click();
  const name = operator.getByTestId('playlist-new-name');
  await expect(name).toBeFocused();
  // No name, no playlist: the field says why.
  await operator.getByTestId('playlist-create').click();
  expect(
    await name.evaluate(
      (input: HTMLInputElement) => input.validity.valueMissing,
    ),
  ).toBe(true);
  await expect(operator.getByTestId('playlist-new-form')).toBeVisible();
  await name.fill('Sunday service');
  await operator.getByTestId('playlist-create').click();
  await expect(operator.getByTestId('playlist-name')).toHaveValue(
    'Sunday service',
  );

  await operator.getByTestId('tab-show').click();
  for (const title of ['Amazing Grace', 'Be Thou My Vision']) {
    await operator.getByTestId(`library-song-${title}`).click();
    // The note belongs to the song it was added for: another song starts
    // without it.
    await expect(operator.getByRole('status')).toHaveCount(0);
    await operator.getByTestId('add-to-playlist').selectOption({
      label: 'Sunday service',
    });
    await expect(operator.getByRole('status')).toContainText(
      'Added to Sunday service',
    );
  }

  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday service').click();
  await expect(operator.getByTestId('playlist-readiness')).toHaveText(
    '2 of 2 ready on this laptop',
  );

  // The search box finds playlists by name, as songs are found.
  const search = operator.getByTestId('playlist-search');
  await search.fill('evening');
  await expect(operator.getByTestId('playlist-Sunday service')).toHaveCount(0);
  await expect(operator.locator('.list-empty')).toContainText(
    'No playlist matches “evening”',
  );
  await search.fill('SUNDAY');
  await expect(operator.getByTestId('playlist-Sunday service')).toBeVisible();
  await search.fill('');

  // Save says it saved; a change since takes the note away.
  await operator.getByTestId('playlist-date').fill('2026-12-06');
  await operator.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(operator.getByTestId('playlist-saved')).toHaveText(
    'Playlist saved',
  );
  await waitForUpload(operator);
  const saved = await api.request<{
    data: Array<{ name: string; serviceDate: string | null }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/playlists`);
  expect(
    saved.data.find((entry) => entry.name === 'Sunday service')?.serviceDate,
  ).toBe('2026-12-06');
  await operator.getByTestId('playlist-name').fill('Sunday service ');
  await expect(operator.getByTestId('playlist-saved')).toHaveCount(0);
  await operator.getByTestId('playlist-name').fill('Sunday service');
});

test('runs the service from the Show workspace: a click fires only what is live', async () => {
  await operator.getByTestId('tab-show').click();
  // Found by typing part of its name, and opened under the library.
  await operator.getByTestId('show-playlist-search').fill('sun');
  await operator.getByTestId('show-playlist-option-Sunday service').click();
  await expect(operator.getByTestId('show-playlist-name')).toHaveText(
    'Sunday service',
  );

  // An entry's slides, in the grid; browsing puts nothing on screen.
  await operator.getByTestId('show-entry-1').click();
  const slide = operator.getByTestId('song-slide-0');
  await expect(slide).toHaveText(/Be thou/);
  await slide.click();
  await expect(operator.getByTestId('live-title')).toHaveText('Not presenting');
  // A synchronisation refreshes the library song chosen earlier, and never
  // moves the grid off the entry the operator chose.
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  // The refresh reads the song after the status arrives: let it land.
  await operator.waitForTimeout(500);
  await expect(operator.getByTestId('show-entry-1')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(slide).toHaveText(/Be thou/);

  // A double-click presents the playlist from that very slide.
  await slide.dblclick();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Be thou');
  await expect(operator.getByTestId('show-entry-1')).toHaveClass(/live/);
  await expect(slide).toHaveAttribute('aria-current', 'true');

  // Another entry of the live playlist: one click puts it on screen.
  await operator.getByTestId('show-entry-0').click();
  await operator.getByTestId('song-slide-0').click();
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  await expect(operator.getByTestId('show-entry-0')).toHaveClass(/live/);

  // The grid follows what is live from the entry it was showing.
  await operator.getByTestId('live-next').click();
  await expect(projector.locator('#slide')).toHaveText('Be thou');
  await expect(operator.getByTestId('show-entry-1')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await operator.getByTestId('live-stop').click();
});

test('reorders the playlist by dragging, or with the step buttons', async () => {
  const workspaceUrl = `/api/workspaces/${api.workspace.id}`;
  const serverOrder = async () => {
    const playlists = await api.request<{
      data: Array<{ id: string; name: string }>;
    }>('GET', `${workspaceUrl}/playlists`);
    const { id } = playlists.data.find(
      (entry) => entry.name === 'Sunday service',
    )!;
    const playlist = await api.request<{
      items: Array<{ position: number; songId: string | null }>;
    }>('GET', `${workspaceUrl}/playlists/${id}`);
    return [...playlist.items]
      .sort((first, second) => first.position - second.position)
      .map((item) => item.songId);
  };
  const songs = await api.request<{
    data: Array<{ id: string; title: string }>;
  }>('GET', `${workspaceUrl}/songs`);
  const amazingGrace = songs.data.find(
    (entry) => entry.title === 'Amazing Grace',
  )!.id;

  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday service').click();

  // Drag the second entry's grip onto the top half of the first.
  await operator
    .getByTestId('playlist-entry-grip-1')
    .dragTo(operator.getByTestId('playlist-entry-0'), {
      targetPosition: { x: 40, y: 4 },
    });
  await expect(operator.getByTestId('playlist-entry-1')).toContainText(
    'Amazing Grace',
  );

  // Straight away, while that save may still be in flight, the step button
  // moves it back; focus follows the entry it moved, and both saves land.
  const moveUp = operator
    .getByTestId('playlist-entry-1')
    .getByRole('button', { name: 'Move up' });
  await moveUp.focus();
  await operator.keyboard.press('Enter');
  await expect(operator.getByTestId('playlist-entry-0')).toContainText(
    'Amazing Grace',
  );
  await expect(
    operator
      .getByTestId('playlist-entry-0')
      .getByRole('button', { name: 'Move down' }),
  ).toBeFocused();
  await expect.poll(serverOrder).toEqual([amazingGrace, expect.any(String)]);
  await expect(operator.getByRole('alert')).toHaveCount(0);

  // One drag on its own reaches the server too.
  await operator
    .getByTestId('playlist-entry-grip-1')
    .dragTo(operator.getByTestId('playlist-entry-0'), {
      targetPosition: { x: 40, y: 4 },
    });
  await expect.poll(serverOrder).toEqual([expect.any(String), amazingGrace]);
  await operator
    .getByTestId('playlist-entry-0')
    .getByRole('button', { name: 'Move down' })
    .click();
  await expect.poll(serverOrder).toEqual([amazingGrace, expect.any(String)]);
});

test('marks an entry whose song was deleted as not ready', async () => {
  // A song deleted on the server leaves its entry not ready on the laptop.
  const songs = await api.request<{
    data: Array<{ id: string; title: string }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  const removed = songs.data.find(
    (entry) => entry.title === 'Be Thou My Vision',
  )!;
  await api.request(
    'DELETE',
    `/api/workspaces/${api.workspace.id}/songs/${removed.id}`,
  );
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('playlist-readiness')).toHaveText(
    '1 of 2 ready on this laptop',
  );
  await expect(operator.getByTestId('playlist-entry-1')).toContainText(
    'not on this laptop',
  );
});

test('presents the playlist with the song style', async () => {
  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  // On black, until the operator chooses a background live.
  await expect(projector.locator('#stage')).toHaveCSS(
    'background-color',
    'rgb(0, 0, 0)',
  );
  await expect(projector.locator('#stage')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
  // The font itself loaded from the app (no network, within the CSP).
  const loadedFaces = await projector.evaluate(async () =>
    (await document.fonts.load('600 32px Merriweather')).map(
      (face) => `${face.family} ${face.status}`,
    ),
  );
  expect(loadedFaces).toContain('Merriweather loaded');
  // A style with no text box moved fits the text to the whole screen less a
  // 5% margin.
  expect(await textBoxShare(projector)).toEqual({
    left: 5,
    top: 5,
    width: 90,
    height: 90,
  });
  await operator.getByTestId('live-stop').click();
});

/** The projector's text box, in whole percent of its window. */
async function textBoxShare(projector: Page) {
  return projector.evaluate(() => {
    const box = document.getElementById('text-box')!.getBoundingClientRect();
    const share = (value: number, of: number) => Math.round((value / of) * 100);
    return {
      left: share(box.left, window.innerWidth),
      top: share(box.top, window.innerHeight),
      width: share(box.width, window.innerWidth),
      height: share(box.height, window.innerHeight),
    };
  });
}

test('changes the background live, on the same slide, and keeps it through Stop', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/backgrounds`, {
    name: 'Navy',
    kind: 'solid',
    color: '#102030',
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');

  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');

  // The background is a layer of its own, changed alone, from the Show
  // workspace's media bin.
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('live-background-Navy').click();
  await expect(projector.locator('#stage')).toHaveCSS(
    'background-color',
    'rgb(16, 32, 48)',
  );
  await expect(operator.getByTestId('live-background-Navy')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(operator.getByTestId('live-background-Ocean')).toHaveAttribute(
    'aria-pressed',
    'false',
  );
  // The text keeps its style, on the same slide.
  await expect(projector.locator('#stage')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  // The presenter keys work the presentation.
  await operator.keyboard.press('b');
  await expect(projector.locator('#stage')).toHaveClass(/is-dark/);
  await operator.keyboard.press('b');
  await expect(projector.locator('#stage')).not.toHaveClass(/is-dark/);

  // Stopped, it stays chosen, and shows again at the next Go Live.
  await operator.getByTestId('live-stop').click();
  await expect(operator.getByTestId('live-background-Navy')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday service').click();
  await operator.getByTestId('playlist-present').click();
  // Stop closed the projector window; going live opens a new one.
  const reopened = await findProjector(application);
  await expect(reopened.locator('#stage')).toHaveCSS(
    'background-color',
    'rgb(16, 32, 48)',
  );
  // Back to black, which stays too.
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('live-background-clear').click();
  await expect(reopened.locator('#stage')).toHaveCSS(
    'background-color',
    'rgb(0, 0, 0)',
  );
  await operator.getByTestId('live-stop').click();
});

test('places the text in the song style’s text box, set by dragging and from the keyboard', async () => {
  await operator.getByTestId('tab-styles').click();
  await operator.getByTestId('style-item-Songs').click();
  const textBox = operator.getByTestId('style-text-box');
  await expect(textBox).toHaveAttribute('aria-label', /5% from the top/);

  // Drag the top edge down by 60% of the preview: a lower third.
  const preview = (await operator.getByTestId('theme-preview').boundingBox())!;
  const handle = (await operator
    .getByTestId('style-text-box-top')
    .boundingBox())!;
  const handleX = handle.x + handle.width / 2;
  const handleY = handle.y + handle.height / 2;
  await operator.mouse.move(handleX, handleY);
  await operator.mouse.down();
  await operator.mouse.move(handleX, handleY + preview.height * 0.3, {
    steps: 4,
  });
  await operator.mouse.move(handleX, handleY + preview.height * 0.6, {
    steps: 4,
  });
  await operator.mouse.up();
  await expect(textBox).toHaveAttribute(
    'aria-label',
    /65% from the top, 90% wide, 30% high/,
  );

  // From the keyboard: up 5% (Shift), then 1% taller (Alt).
  await textBox.focus();
  await operator.keyboard.press('Shift+ArrowUp');
  await operator.keyboard.press('Alt+ArrowDown');
  await expect(textBox).toHaveAttribute(
    'aria-label',
    /60% from the top, 90% wide, 31% high/,
  );
  await operator.getByTestId('style-valign-bottom').check();
  // The preview draws the same box.
  await expect(
    operator.getByTestId('theme-preview').locator('.preview-box'),
  ).toHaveAttribute('style', /top: 60%.*height: 31%/);
  // ...and its text lands at the bottom of it, sized to fit.
  const [previewBox, previewText] = await Promise.all([
    operator.getByTestId('theme-preview').locator('.preview-box').boundingBox(),
    operator
      .getByTestId('theme-preview')
      .locator('.preview-text')
      .boundingBox(),
  ]);
  expect(previewText!.y).toBeGreaterThanOrEqual(previewBox!.y);
  expect(
    Math.abs(
      previewText!.y +
        previewText!.height -
        (previewBox!.y + previewBox!.height),
    ),
  ).toBeLessThanOrEqual(1);
  expect(previewText!.height).toBeGreaterThan(previewBox!.height * 0.3);
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toBeVisible();

  await waitForUpload(operator);
  const songStyle = await api.request<{ textBox: Record<string, unknown> }>(
    'GET',
    `/api/workspaces/${api.workspace.id}/default-styles/song`,
  );
  expect(songStyle.textBox).toEqual({
    left: 5,
    top: 60,
    width: 90,
    height: 31,
    verticalAlign: 'bottom',
  });

  // The projector fits the text into that box, at its bottom.
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday service').click();
  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  await expect
    .poll(() => textBoxShare(projector))
    .toEqual({ left: 5, top: 60, width: 90, height: 31 });
  const [box, slide] = await Promise.all([
    projector.locator('#text-box').boundingBox(),
    projector.locator('#slide').boundingBox(),
  ]);
  expect(slide!.y).toBeGreaterThanOrEqual(box!.y);
  expect(
    Math.abs(slide!.y + slide!.height - (box!.y + box!.height)),
  ).toBeLessThanOrEqual(1);
  await operator.getByTestId('live-stop').click();
});

test('jumps to a section by its number key, crossfading the text', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Sections',
    sections: [
      { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'Verse one' },
      {
        key: 'ch',
        kind: 'chorus',
        label: 'Chorus',
        lyrics: 'Chorus one\n\nChorus two',
      },
      { key: 'v2', kind: 'verse', label: 'Verse 2', lyrics: 'Verse two' },
    ],
    arrangements: [
      {
        name: 'Default',
        isDefault: true,
        sectionKeys: ['v1', 'ch', 'v2', 'ch'],
      },
    ],
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Sections').click();
  await operator.getByTestId('go-live').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Verse one');

  // Slides: Verse one, Chorus one, Chorus two, Verse two, Chorus one, Chorus
  // two. Each section as sung has a key, on its first slide only.
  for (const [slide, key] of [
    [0, '1'],
    [1, '2'],
    [3, '3'],
    [4, '4'],
  ] as const) {
    await expect(operator.getByTestId(`live-section-key-${slide}`)).toHaveText(
      `Key ${key}`,
    );
  }
  await expect(operator.getByTestId('live-section-key-2')).toHaveCount(0);

  // Record every outgoing text layer the projector adds.
  await projector.evaluate(() => {
    const seen = window as unknown as { fadedOut: number };
    seen.fadedOut = 0;
    new MutationObserver((changes) => {
      for (const change of changes) {
        change.addedNodes.forEach((node) => {
          if ((node as Element).classList?.contains('is-leaving')) {
            seen.fadedOut += 1;
          }
        });
      }
    }).observe(document.getElementById('stage')!, { childList: true });
  });
  await operator.keyboard.press('4');
  // In Show, the grid is the live slide list.
  await expect(operator.getByTestId('song-slide-4')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(projector.locator('#slide')).toHaveText('Chorus one');
  // The text it replaced faded out over it, then went.
  await expect
    .poll(() =>
      projector.evaluate(
        () => (window as unknown as { fadedOut: number }).fadedOut,
      ),
    )
    .toBe(1);
  await expect(projector.locator('.text-box.is-leaving')).toHaveCount(0);
  await operator.keyboard.press('3');
  await expect(projector.locator('#slide')).toHaveText('Verse two');
  await expect(projector.locator('.text-box')).toHaveCount(1);

  // A section key shows hidden text again, like choosing a slide.
  await operator.keyboard.press('t');
  await expect(projector.locator('#slide')).toHaveText('');
  await operator.keyboard.press('2');
  await expect(projector.locator('#slide')).toHaveText('Chorus one');
  await operator.getByTestId('live-stop').click();
});

test('numbers each playlist item’s sections from 1', async () => {
  // The playlist still holds an entry whose song was deleted: adding to it
  // works all the same, and that entry stays, not ready.
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Sections').click();
  await operator
    .getByTestId('add-to-playlist')
    .selectOption({ label: 'Sunday service' });
  await expect(operator.getByRole('status')).toContainText(
    'Added to Sunday service',
  );
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday service').click();
  await expect(operator.getByTestId('playlist-readiness')).toHaveText(
    '2 of 3 ready on this laptop',
  );
  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');

  // The deck: Amazing grace, then Sections' six slides from slide 1. On the
  // second song, its own sections are keys 1–4 and the first song has none.
  await operator.getByTestId('live-slide-5').click();
  await expect(operator.getByTestId('live-section-key-1')).toHaveText('Key 1');
  await expect(operator.getByTestId('live-section-key-5')).toHaveText('Key 4');
  await expect(operator.getByTestId('live-section-key-0')).toHaveCount(0);
  await operator.keyboard.press('1');
  await expect(operator.getByTestId('live-slide-1')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(projector.locator('#slide')).toHaveText('Verse one');
  await operator.getByTestId('live-stop').click();
});

test('gives one slide its own style, drawn live', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Layouts',
    sections: [
      {
        key: 'v1',
        kind: 'verse',
        label: 'Verse 1',
        lyrics: 'First slide\n\nSecond slide',
      },
    ],
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Layouts').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();

  // The second slide, chosen from its tile, moved up from the keyboard
  // (Shift with an arrow: 5% a press) and aligned left.
  await operator.getByTestId('editor-slide-1').click();
  const box = operator.getByTestId('slide-text-box');
  await box.focus();
  for (let press = 0; press < 4; press += 1) {
    await operator.keyboard.press('Shift+ArrowUp');
  }
  await operator.getByTestId('slide-align-left').check();
  // Its own font, size and color; the color then back to the default, and
  // again its own.
  await operator.getByTestId('slide-font').selectOption('condensed');
  await operator.getByTestId('slide-size').selectOption('150');
  await operator.getByTestId('slide-color').fill('#ffcc00');
  await operator.getByTestId('slide-color-default').click();
  await expect(operator.getByTestId('slide-color-default')).toHaveCount(0);
  await operator.getByTestId('slide-color').fill('#ffcc00');
  await expect(operator.getByTestId('editor-slide-1')).toContainText(
    'Own style',
  );
  await expect(operator.getByTestId('editor-slide-0')).not.toContainText(
    'Own style',
  );
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

  await waitForUpload(operator);
  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ slideStyles: unknown[] }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  expect(
    songs.data.find((entry) => entry.title === 'Layouts')?.sections[0]
      ?.slideStyles,
  ).toEqual([
    null,
    {
      font: 'condensed',
      textScale: 150,
      textColor: '#ffcc00',
      // The song style's box (60% down, 31% high), 20% higher.
      textBox: {
        left: 5,
        top: 40,
        width: 90,
        height: 31,
        verticalAlign: 'bottom',
      },
      textAlign: 'left',
    },
  ]);

  // Live, the first slide keeps the song style's box; the second has its own.
  await operator.getByTestId('go-live').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('First slide');
  await expect
    .poll(() => textBoxShare(projector))
    .toEqual({ left: 5, top: 60, width: 90, height: 31 });
  await operator.getByTestId('live-next').click();
  await expect(projector.locator('#slide')).toHaveText('Second slide');
  await expect
    .poll(() => textBoxShare(projector))
    .toEqual({ left: 5, top: 40, width: 90, height: 31 });
  await expect(projector.locator('#stage')).toHaveCSS('text-align', 'left');
  await expect(projector.locator('#stage')).toHaveCSS('font-family', /Oswald/);
  await expect(projector.locator('#stage')).toHaveCSS(
    'color',
    'rgb(255, 204, 0)',
  );
  // The first slide has none of its own: the song style again.
  await operator.getByTestId('live-previous').click();
  await expect(projector.locator('#stage')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );

  // Reset to the default, it follows the song style again.
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('editor-slide-1').click();
  await operator.getByTestId('slide-style-reset').click();
  await expect(operator.getByTestId('editor-slide-1')).not.toContainText(
    'Own style',
  );
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();
  await operator.getByTestId('live-stop').click();
});

test('edits a slide’s words on the slide, and adds and deletes slides', async () => {
  await operator.getByTestId('library-song-Layouts').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();

  // Opened from its tile, the slide's words are typed where they are drawn.
  await operator.getByTestId('editor-slide-0').click();
  await operator.getByTestId('slide-edit-text').click();
  await operator.getByTestId('slide-text').fill('First slide, edited');
  await operator.getByTestId('slide-edit-text').click();
  await expect(operator.getByTestId('slide-text')).toHaveCount(0);
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'First slide, edited',
  );

  // A new slide opens with its words ready to type; Escape leaves it empty.
  await operator.getByTestId('slide-add').click();
  await expect(operator.getByTestId('slide-text')).toBeFocused();
  await operator.keyboard.type('Third slide');
  await operator.keyboard.press('Escape');
  await expect(operator.getByTestId('song-save')).toBeDisabled();
  await operator.getByTestId('slide-edit-text').click();
  await operator.keyboard.type('Third slide');
  await operator.getByTestId('slide-edit-text').click();
  await expect(operator.getByTestId('editor-slide-2')).toContainText(
    'Third slide',
  );

  // Deleted, it is gone; the song is left as it was.
  await operator.getByTestId('slide-delete').click();
  await expect(operator.getByTestId('editor-slide-2')).toHaveCount(0);
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'First slide, edited',
  );
  await operator.getByRole('button', { name: 'Cancel' }).click();
});

test('gives slides shortcut keys, and one press shows that slide', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Keys',
    sections: [
      {
        key: 'v1',
        kind: 'verse',
        label: 'Verse 1',
        lyrics: 'First line\n\nSecond line',
      },
      { key: 'c', kind: 'chorus', label: 'Chorus', lyrics: 'Chorus line' },
    ],
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await operator.getByTestId('library-song-Keys').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();

  // The chorus gets C, in any case.
  await operator.getByTestId('editor-slide-2').click();
  const key = operator.getByTestId('slide-shortcut-key');
  await key.fill('c');
  await key.blur();
  await expect(key).toHaveValue('C');
  // B is Blackout live: refused, and said why.
  await operator.getByTestId('editor-slide-0').click();
  await key.fill('b');
  await key.blur();
  await expect(operator.getByRole('alert')).toContainText('Blackout');
  await expect(key).toHaveValue('');
  // A key shows one slide: given to the verse, it leaves the chorus.
  await key.fill('C');
  await key.blur();
  await expect(operator.getByTestId('editor-slide-key-0')).toHaveText(/C/);
  await expect(operator.getByTestId('editor-slide-key-2')).toHaveCount(0);
  await expect(operator.getByTestId('slide-key-note')).toHaveText(
    'C moved here from slide 3.',
  );
  await operator.getByTestId('editor-slide-2').click();
  await key.fill('x');
  await key.blur();
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

  await waitForUpload(operator);
  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ slideShortcutKeys: Array<string | null> }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  expect(
    songs.data
      .find((entry) => entry.title === 'Keys')!
      .sections.map((section) => section.slideShortcutKeys),
  ).toEqual([['C'], ['X']]);

  // Live, a press shows its slide; the song's own keys replace the numbers.
  await operator.getByTestId('go-live').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('First line');
  await operator.keyboard.press('x');
  await expect(projector.locator('#slide')).toHaveText('Chorus line');
  await operator.keyboard.press('c');
  await expect(projector.locator('#slide')).toHaveText('First line');
  await operator.keyboard.press('2');
  await expect(projector.locator('#slide')).toHaveText('First line');
  await expect(operator.getByTestId('live-section-key-2')).toHaveText(/X/);
  await operator.getByTestId('live-stop').click();
});

test('keeps a key on its own slide when its words come back', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Recurring',
    sections: [
      // The verse's first line comes back mid-verse.
      {
        key: 'v',
        kind: 'verse',
        label: 'Verse',
        lyrics: 'One\n\nTwo\n\nOne\n\nThree',
      },
    ],
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await operator.getByTestId('library-song-Recurring').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();

  const key = operator.getByTestId('slide-shortcut-key');
  await operator.getByTestId('editor-slide-0').click();
  await key.fill('v');
  await key.blur();
  await expect(operator.getByTestId('editor-slide-key-0')).toHaveText(/V/);
  await expect(operator.getByTestId('editor-slide-key-2')).toHaveCount(0);
  // The same words on another slide take a key of their own.
  await operator.getByTestId('editor-slide-2').click();
  await key.fill('w');
  await key.blur();
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

  await waitForUpload(operator);
  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ slideShortcutKeys: Array<string | null> }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  expect(
    songs.data
      .find((entry) => entry.title === 'Recurring')!
      .sections.flatMap((section) => section.slideShortcutKeys)
      .filter((entry) => entry !== null),
  ).toEqual(['V', 'W']);
});

test('says when a song was saved elsewhere meanwhile, and lets the operator choose', async () => {
  const songs = await api.request<{
    data: Array<{ id: string; title: string }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  const songId = songs.data.find((entry) => entry.title === 'Recurring')!.id;
  const saveElsewhere = (newTitle: string) =>
    api.request(
      'PATCH',
      `/api/workspaces/${api.workspace.id}/songs/${songId}`,
      {
        title: newTitle,
      },
    );
  /** Whether this laptop reaches the server; the test always does. */
  const setNetwork = (isOnline: boolean) =>
    application.evaluate(({ session }, isReachable) => {
      session.defaultSession.webRequest.onBeforeRequest(
        isReachable
          ? null
          : (details, callback) =>
              callback({ cancel: details.url.startsWith('http') }),
      );
    }, isOnline);
  const title = operator.getByTestId('song-title');

  // Changed elsewhere before this laptop heard of it: the save is kept, not
  // uploaded over the other, and the operator is asked. Theirs kept.
  await operator.getByTestId('library-song-Recurring').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  // Out of the server's reach meanwhile, or a background synchronisation
  // could bring theirs first.
  await setNetwork(false);
  await saveElsewhere('Recurring (theirs)');
  await title.fill('Recurring (mine)');
  await operator.getByTestId('song-save').click();
  await expect(
    operator.getByTestId('library-song-Recurring (mine)'),
  ).toBeVisible();
  // The attempt that could not reach it has ended before the next.
  await operator.evaluate(async () => {
    await window.pakita.sync.now();
  });
  await setNetwork(true);
  await operator.evaluate(async () => {
    await window.pakita.sync.now();
  });
  await operator.getByTestId('unsent-problems').click();
  await operator.getByTestId('unsent-discard').click();
  await expect(operator.getByTestId('unsent-dialog')).toHaveCount(0);
  await expect(
    operator.getByTestId('library-song-Recurring (theirs)'),
  ).toBeVisible();
  await expect(operator.getByTestId('unsent-problems')).toHaveCount(0);

  // The newer copy arrives while the song is open here: the editor asks at
  // once, the changes still on screen. Mine kept.
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await title.fill('Recurring (mine)');
  await saveElsewhere('Recurring (newer)');
  await operator.getByTestId('sync-now').click();
  await expect(
    operator.getByTestId('library-song-Recurring (newer)'),
  ).toBeVisible();
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-changed-elsewhere')).toBeVisible();
  await expect(title).toHaveValue('Recurring (mine)');
  await operator.getByTestId('song-save-mine').click();
  await expect(
    operator.getByTestId('library-song-Recurring (mine)'),
  ).toBeVisible();
  await waitForUpload(operator);
  const stored = await api.request<{ title: string }>(
    'GET',
    `/api/workspaces/${api.workspace.id}/songs/${songId}`,
  );
  expect(stored.title).toBe('Recurring (mine)');
});

/** The labels of a saved song's default order, as the server holds it. */
async function savedOrder(title: string): Promise<Array<string | undefined>> {
  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ id: string; label: string }>;
      arrangements: Array<{ isDefault: boolean; sectionIds: string[] }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  const saved = songs.data.find((entry) => entry.title === title)!;
  const labelOf = (id: string) =>
    saved.sections.find((section) => section.id === id)?.label;
  return saved.arrangements
    .find((entry) => entry.isDefault)!
    .sectionIds.map(labelOf);
}

test('reorders a song by dragging a slide, and names its part', async () => {
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('slide-add').click();
  await operator.keyboard.type('My chains are gone');
  await operator.getByTestId('slide-edit-text').click();
  // A new slide at the end starts a part of its own, named after its kind,
  // and that name follows its kind.
  await expect(operator.getByTestId('slide-part')).toHaveValue('Verse');
  await operator.getByTestId('slide-kind').selectOption('chorus');
  await expect(operator.getByTestId('slide-part')).toHaveValue('Chorus');
  await expect(operator.getByTestId('editor-slide-1')).toContainText('Chorus');

  // Drop the chorus on the left half of the verse.
  await operator
    .getByTestId('editor-slide-1')
    .dragTo(operator.getByTestId('editor-slide-0'), {
      targetPosition: { x: 4, y: 20 },
    });
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'My chains are gone',
  );
  await operator.getByTestId('song-save').click();
  await expect
    .poll(() => savedOrder('Amazing Grace'))
    .toEqual(['Chorus', 'Verse 1']);
});

test('changes a repeat’s words too, on request, and stores it once', async () => {
  await api.request(
    'POST',
    `/api/workspaces/${api.workspace.id}/songs`,
    song('Holy, Holy, Holy', 'Holy, holy, holy'),
  );
  await operator.getByRole('button', { name: 'Sync now' }).click();
  await operator.getByTestId('library-song-Holy, Holy, Holy').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();

  // Duplicated, the slide is sung twice.
  await operator.getByTestId('editor-slide-0').click();
  await operator.getByTestId('slide-duplicate').click();
  await operator.getByTestId('slide-edit-text').click();
  await operator.getByTestId('slide-text').fill('Holy, holy, holy!');
  await operator.getByTestId('slide-edit-text').click();
  // Its words changed while a copy has the old ones: change it too?
  await operator.getByTestId('slide-change-copies').click();
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'Holy, holy, holy!',
  );
  // Its look changed: offered to the copy too, which then matches it.
  await operator.getByTestId('slide-font').selectOption('rounded');
  await expect(operator.getByTestId('editor-slide-0')).not.toContainText(
    'Own style',
  );
  await operator.getByTestId('slide-change-copies').click();
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'Own style',
  );
  await operator.getByTestId('song-save').click();
  await expect
    .poll(() => savedOrder('Holy, Holy, Holy'))
    .toEqual(['Verse 1', 'Verse 1']);
});
