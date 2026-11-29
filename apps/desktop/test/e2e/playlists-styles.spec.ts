import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findProjector, launchApp } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// Phase 4's acceptance flow against a real API: a theme and a playlist made
// on the laptop, the playlist's readiness, and the playlist presented as one
// themed deck.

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

test('creates the church’s default theme, previewed as it will look', async () => {
  // A saved background first: the theme shows it by default.
  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-name').fill('Ocean');
  await operator.getByTestId('background-kind-gradient').check();
  await operator.getByTestId('background-gradient').selectOption('ocean');
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-Ocean')).toContainText(
    'Gradient',
  );

  await operator.getByTestId('tab-themes').click();
  await operator.getByTestId('theme-new').click();
  await operator.getByTestId('theme-name').fill('Evening');
  await operator
    .getByTestId('theme-default-background')
    .selectOption({ label: 'Ocean' });
  await operator.getByTestId('theme-font').selectOption('serif');
  await operator.getByTestId('theme-default').check();
  await expect(operator.getByTestId('theme-preview')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
  await operator.getByTestId('theme-save').click();
  await expect(operator.getByTestId('theme-Evening')).toContainText(
    '(default)',
  );
  await operator.getByTestId('theme-search').fill('morning');
  await expect(operator.getByTestId('theme-Evening')).toHaveCount(0);
  await operator.getByTestId('theme-search').fill('even');
  await expect(operator.getByTestId('theme-Evening')).toBeVisible();
  // Saved, said where it was saved, and the theme stays open to keep tuning.
  await expect(operator.getByTestId('theme-saved')).toHaveText('Theme saved');
  await expect(operator.getByTestId('theme-name')).toHaveValue('Evening');
  // A change since is not saved, so the note goes.
  await operator.getByTestId('theme-font').selectOption('sans');
  await expect(operator.getByTestId('theme-saved')).toHaveCount(0);
  await operator.getByTestId('theme-font').selectOption('serif');
});

test('plans a playlist from the library and shows what is ready', async () => {
  await operator.getByTestId('tab-playlists').click();
  // A button, like New theme: never a box that reads as a search.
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

test('presents the playlist with the default theme', async () => {
  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  await expect(projector.locator('#stage')).toHaveCSS(
    'background-image',
    /linear-gradient/,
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
  // A theme with no text box set fits the text to the whole screen less a
  // 5% margin, as before text boxes existed.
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

test('switches the theme while live, on the same slide, until Stop', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/backgrounds`, {
    name: 'Navy',
    kind: 'solid',
    color: '#102030',
  });
  await api.request('POST', `/api/workspaces/${api.workspace.id}/themes`, {
    name: 'Plain',
    textColor: '#ffffff',
    font: 'sans',
    textScale: 100,
    textAlign: 'center',
    isDefault: false,
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');

  await operator.getByTestId('playlist-present').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  const themeSelect = operator.getByTestId('live-theme-select');
  // The playlist's theme (the church default) is the one on screen.
  await expect(themeSelect.locator('option:checked')).toHaveText('Evening');

  await themeSelect.selectOption({ label: 'Plain' });
  await expect(projector.locator('#stage')).toHaveCSS('font-family', /Inter/);
  // A theme formats the text only: the background stays as it was.
  await expect(projector.locator('#stage')).toHaveCSS(
    'background-image',
    /linear-gradient/,
  );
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
  await expect(projector.locator('#stage')).toHaveCSS('font-family', /Inter/);
  // The same slide: switching a theme never moves the presentation.
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  // The presenter keys work the presentation, never the theme.
  await operator.keyboard.press('b');
  await expect(projector.locator('#stage')).toHaveClass(/is-dark/);
  await operator.keyboard.press('b');
  await expect(projector.locator('#stage')).not.toHaveClass(/is-dark/);
  await expect(themeSelect.locator('option:checked')).toHaveText('Plain');

  // Until Stop: presenting again uses the playlist's own theme.
  await operator.getByTestId('live-stop').click();
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Sunday service').click();
  await operator.getByTestId('playlist-present').click();
  // Stop closed the projector window; going live opens a new one.
  const reopened = await findProjector(application);
  await expect(reopened.locator('#stage')).toHaveCSS(
    'background-image',
    /linear-gradient/,
  );
  await expect(
    operator.getByTestId('live-theme-select').locator('option:checked'),
  ).toHaveText('Evening');
  await operator.getByTestId('live-stop').click();
});

test('places the text in the theme’s text box, set by dragging and from the keyboard', async () => {
  await operator.getByTestId('tab-themes').click();
  await operator.getByTestId('theme-Evening').click();
  const textBox = operator.getByTestId('theme-text-box');
  await expect(textBox).toHaveAttribute('aria-label', /5% from the top/);

  // Drag the top edge down by 60% of the preview: a lower third.
  const preview = (await operator.getByTestId('theme-preview').boundingBox())!;
  const handle = (await operator
    .getByTestId('theme-text-box-top')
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
  await operator.getByTestId('theme-text-position').selectOption('bottom');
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
  await operator.getByTestId('theme-save').click();
  await expect(operator.getByTestId('theme-save')).toHaveText(/Save theme/);

  const themes = await api.request<{
    data: Array<{ name: string; textBox: Record<string, unknown> }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/themes`);
  expect(
    themes.data.find((theme) => theme.name === 'Evening')?.textBox,
  ).toEqual({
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

test('draws a slide with its own theme, until a theme is chosen live', async () => {
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Sections').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  // The chorus's first slide (the song's second), opened from its tile, in
  // the plain theme.
  await operator.getByTestId('editor-slide-1').click();
  await operator.getByTestId('slide-theme').selectOption({ label: 'Plain' });
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ label: string; slideThemeIds: Array<string | null> }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  const chorus = songs.data
    .find((song) => song.title === 'Sections')!
    .sections.find((section) => section.label === 'Chorus')!;
  expect(chorus.slideThemeIds).toEqual([expect.any(String)]);

  await operator.getByTestId('go-live').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Verse one');
  await expect(projector.locator('#stage')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
  await operator.keyboard.press('2');
  await expect(projector.locator('#slide')).toHaveText('Chorus one');
  await expect(projector.locator('#stage')).toHaveCSS('font-family', /Inter/);
  // Its next slide has no theme of its own: the song's theme again.
  await operator.keyboard.press('ArrowRight');
  await expect(projector.locator('#slide')).toHaveText('Chorus two');
  await expect(projector.locator('#stage')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
  // A theme chosen live draws every slide, slide themes included.
  await operator
    .getByTestId('live-theme-select')
    .selectOption({ label: 'Evening' });
  await operator.keyboard.press('2');
  await expect(projector.locator('#slide')).toHaveText('Chorus one');
  await expect(projector.locator('#stage')).toHaveCSS(
    'font-family',
    /Merriweather/,
  );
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

test('gives one slide its own text box and alignment, drawn live', async () => {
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
  await expect(operator.getByTestId('editor-slide-1')).toContainText(
    'Own layout',
  );
  await expect(operator.getByTestId('editor-slide-0')).not.toContainText(
    'Own layout',
  );
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ slideLayouts: unknown[] }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  expect(
    songs.data.find((entry) => entry.title === 'Layouts')?.sections[0]
      ?.slideLayouts,
  ).toEqual([
    null,
    {
      // The theme's box (Evening: 60% down, 31% high), 20% higher.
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

  // Live, the first slide keeps the theme's box; the second has its own.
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

  // Reset to its theme, it follows the theme again.
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('editor-slide-1').click();
  await operator.getByTestId('slide-layout-reset').click();
  await expect(operator.getByTestId('editor-slide-1')).not.toContainText(
    'Own layout',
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
  await operator.getByTestId('editor-slide-2').click();
  await key.fill('x');
  await key.blur();
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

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
  await operator.getByTestId('song-save').click();
  await expect
    .poll(() => savedOrder('Holy, Holy, Holy'))
    .toEqual(['Verse 1', 'Verse 1']);
});
