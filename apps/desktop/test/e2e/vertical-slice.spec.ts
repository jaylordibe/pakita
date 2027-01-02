import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { findProjector, launchApp, waitForUpload } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// Phase 2's acceptance flow, end to end against a real API:
// create a song → save it to the API → synchronise it to the desktop →
// disconnect → present it on the projector, also after a restart offline.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

test.beforeAll(async () => {
  api = await startTestApi();
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-slice-'));
  ({ application, operator } = await launchApp(userDataDirectory));
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

test('connects, signs in and opens its only church without asking', async () => {
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');

  const health = await operator.evaluate(() =>
    window.pakita.database.getHealth(),
  );
  expect(health).toMatchObject({ journalMode: 'wal' });
  expect(health?.schemaVersion).toBe(health?.latestSchemaVersion);

  // The Show workspace's sources column runs the full height under the top
  // bar, as the live column beside it does, however little it holds.
  const heights = await operator.evaluate(() => ({
    content: document.querySelector('.content')!.getBoundingClientRect().height,
    sources: document.querySelector('.sources')!.getBoundingClientRect().height,
  }));
  expect(heights.sources).toBeCloseTo(heights.content, 0);
});

test('creates a song, saved to the API and synchronised back', async () => {
  await operator.getByTestId('new-song').click();
  await operator.getByTestId('song-title').fill('Amazing Grace');
  await operator.getByTestId('song-artist').fill('John Newton');
  // The first slide, typed on the slide; a blank line makes a second.
  await operator.getByTestId('editor-slide-0').click();
  await operator.getByTestId('slide-part').fill('Verse 1');
  await operator.getByTestId('slide-edit-text').click();
  await operator
    .getByTestId('slide-text')
    .fill('Amazing grace, how sweet the sound\n\nThat saved a wretch like me');
  await operator.getByTestId('slide-edit-text').click();
  await expect(operator.getByTestId('editor-slide-1')).toContainText(
    'That saved a wretch like me',
  );
  await operator.getByTestId('song-save').click();

  await expect(
    operator.getByTestId('library-song-Amazing Grace'),
  ).toBeVisible();
  await waitForUpload(operator);
  const songs = await api.request<{ data: Array<{ title: string }> }>(
    'GET',
    `/api/workspaces/${api.workspace.id}/songs`,
  );
  expect(songs.data.map((song) => song.title)).toEqual(['Amazing Grace']);
});

/** Whether anything keeps the display from sleeping (ids count from 0). */
const isDisplayKeptAwake = () =>
  application.evaluate(({ powerSaveBlocker }) =>
    Array.from({ length: 10 }, (_, id) => powerSaveBlocker.isStarted(id)).some(
      Boolean,
    ),
  );

test('presents the song on the projector', async () => {
  await operator.getByTestId('library-song-Amazing Grace').click();
  expect(await isDisplayKeptAwake()).toBe(false);
  await operator.getByTestId('go-live').click();
  await expect.poll(isDisplayKeptAwake).toBe(true);

  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText(
    'Amazing grace, how sweet the sound',
  );
  await operator.keyboard.press('ArrowRight');
  await expect(projector.locator('#slide')).toHaveText(
    'That saved a wretch like me',
  );
  await operator.getByTestId('live-blackout').click();
  await expect(projector.locator('#stage')).toHaveClass(/is-dark/);
  await operator.getByTestId('live-blackout').click();
  await expect(projector.locator('#stage')).not.toHaveClass(/is-dark/);

  // Double-clicking a slide puts that very slide live.
  await operator.getByTestId('song-slide-0').dblclick();
  await expect(projector.locator('#slide')).toHaveText(
    'Amazing grace, how sweet the sound',
  );
  await operator.getByTestId('song-slide-1').dblclick();
  await expect(projector.locator('#slide')).toHaveText(
    'That saved a wretch like me',
  );
});

test('leaves the projector alone when only a display’s work area changes', async () => {
  // Going full screen hides a menu bar, which macOS reports as a display
  // change. Re-placing the window on it toggled full screen again: an
  // endless loop that froze the whole computer.
  const placementCalls = await application.evaluate(
    ({ BrowserWindow, screen }) => {
      const projector = BrowserWindow.getAllWindows().find(
        (window) => window.getTitle() === 'Pakita — projector',
      )!;
      let calls = 0;
      const count =
        <Args extends unknown[]>(original: (...args: Args) => void) =>
        (...args: Args) => {
          calls += 1;
          original(...args);
        };
      projector.setFullScreen = count(projector.setFullScreen.bind(projector));
      projector.setBounds = count(projector.setBounds.bind(projector));
      for (const display of screen.getAllDisplays()) {
        screen.emit('display-metrics-changed', {}, display, ['workArea']);
      }
      return calls;
    },
  );
  expect(placementCalls).toBe(0);
});

test('a projector page that crashes comes back on the same slide', async () => {
  const crashed = await findProjector(application);
  await application.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.getTitle() === 'Pakita — projector')!
      .webContents.forcefullyCrashRenderer();
  });
  await expect
    .poll(() =>
      application
        .windows()
        .some(
          (window) =>
            window !== crashed && window.url().endsWith('/projector.html'),
        ),
    )
    .toBe(true);
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'That saved a wretch like me',
  );
});

test('keeps the presentation in the operator’s hands', async () => {
  const projector = await findProjector(application);
  const slide = projector.locator('#slide');
  await expect(slide).toHaveText('That saved a wretch like me');

  // Presenter keys drive the slides even with a drop-down focused, and the
  // drop-down does not change.
  const arrangement = operator.getByTestId('arrangement-select');
  const arrangementBefore = await arrangement.inputValue();
  await arrangement.focus();
  await operator.keyboard.press('ArrowLeft');
  await expect(slide).toHaveText('Amazing grace, how sweet the sound');
  expect(await arrangement.inputValue()).toBe(arrangementBefore);
  await operator.keyboard.press('ArrowRight');
  await expect(slide).toHaveText('That saved a wretch like me');

  // A slider left focused after a drag does not swallow the next slide.
  const slideSize = operator.getByTestId('slide-size');
  const sizeBefore = await slideSize.inputValue();
  await slideSize.focus();
  await operator.keyboard.press('ArrowLeft');
  await expect(slide).toHaveText('Amazing grace, how sweet the sound');
  expect(await slideSize.inputValue()).toBe(sizeBefore);
  await operator.keyboard.press('ArrowRight');
  await expect(slide).toHaveText('That saved a wretch like me');

  // Choosing a display, then Automatic, never leaves the projector dark.
  const displays = operator.getByTestId('display-select');
  const firstDisplay = await displays
    .locator('option')
    .nth(1)
    .getAttribute('value');
  await displays.selectOption(firstDisplay!);
  await displays.selectOption('');
  await expect(operator.getByTestId('projector-status')).not.toContainText(
    'disconnected',
  );
  const state = await operator.evaluate(() => window.pakita.live.getState());
  expect(state.projector).not.toBe('display-missing');

  // A chosen display that is unplugged is still the choice, and says so.
  await operator.evaluate(() => window.pakita.displays.choose(999_999));
  await expect(displays.locator('option:checked')).toHaveText(
    'Disconnected display',
  );
  await displays.selectOption('');
  await expect(displays.locator('option')).not.toContainText([
    'Disconnected display',
  ]);

  // The account menu works from the keyboard: down opens it on its first
  // item, Escape closes it back onto the avatar.
  // On the first slide, so a stray Next would show.
  await operator.evaluate(() => window.pakita.live.goTo(0));
  const accountMenu = operator.getByTestId('account-menu');
  await accountMenu.focus();
  await operator.keyboard.press('ArrowDown');
  await expect(
    operator.getByRole('menuitem', { name: 'Change church' }),
  ).toBeFocused();
  // Its arrow keys are the menu's: the slide on screen stays.
  const before = (await operator.evaluate(() => window.pakita.live.getState()))
    .index;
  await operator.keyboard.press('ArrowDown');
  expect(
    (await operator.evaluate(() => window.pakita.live.getState())).index,
  ).toBe(before);
  await operator.keyboard.press('Escape');
  await expect(operator.getByRole('menu')).toBeHidden();
  await expect(accountMenu).toBeFocused();
  await operator.evaluate(() => window.pakita.live.goTo(1));

  // Another screen never takes the live controls away.
  // Asked for, the list shows even with one church (it is also where a
  // new church is created).
  await accountMenu.click();
  await operator.getByRole('menuitem', { name: 'Change church' }).click();
  await expect(
    operator.getByTestId(`workspace-${api.workspace.slug}`),
  ).toBeVisible();
  await expect(operator.getByTestId('live-next')).toBeVisible();
  await operator.getByTestId('live-previous').click();
  await expect(slide).toHaveText('Amazing grace, how sweet the sound');
  await operator.getByTestId('live-next').click();
  await expect(slide).toHaveText('That saved a wretch like me');
  await operator.getByRole('button', { name: 'Back to the library' }).click();
  await expect(operator.getByTestId('library-search')).toBeVisible();
});

test('says why signing out is refused while presenting, on any tab', async () => {
  for (const tab of ['bible', 'playlists', 'show']) {
    await operator.getByTestId(`tab-${tab}`).click();
    await expect(operator.getByRole('alert')).toHaveCount(0);
    await operator.getByTestId('account-menu').click();
    await operator.getByTestId('sign-out').click();
    await expect(operator.getByRole('alert')).toHaveText(
      'Stop presenting before signing out.',
    );
  }
  // Still signed in, still presenting.
  const state = await operator.evaluate(() => window.pakita.live.getState());
  expect(state.isLive).toBe(true);
});

test('a synchronisation never replaces what is on the projector', async () => {
  const projector = await findProjector(application);
  const [song] = (
    await api.request<{ data: Array<{ id: string }> }>(
      'GET',
      `/api/workspaces/${api.workspace.id}/songs`,
    )
  ).data;
  await api.request(
    'PATCH',
    `/api/workspaces/${api.workspace.id}/songs/${song!.id}`,
    {
      sections: [
        {
          key: 'v',
          kind: 'verse',
          label: 'Verse 1',
          lyrics: 'Edited on the server',
        },
      ],
    },
  );
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');

  // Still the deck taken when the presentation started.
  await expect(projector.locator('#slide')).toHaveText(
    'That saved a wretch like me',
  );
  const state = await operator.evaluate(() => window.pakita.live.getState());
  expect(state.slides.map((slide) => slide.text)).toEqual([
    'Amazing grace, how sweet the sound',
    'That saved a wretch like me',
  ]);

  // Starting the song again takes the synchronised content.
  await operator.getByTestId('live-stop').click();
  await expect.poll(isDisplayKeptAwake).toBe(false);
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByTestId('go-live').click();
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'Edited on the server',
  );
  await operator.getByTestId('live-stop').click();
});

test('presents offline, and again after restarting offline', async () => {
  await api.stop();

  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Offline');
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByTestId('go-live').click();
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'Edited on the server',
  );

  // The operator's page crashes: it is loaded again, and the presentation
  // never noticed. (Read through the app: Playwright gives up on a crashed page.)
  await application.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((window) => window.getTitle() !== 'Pakita — projector')!
      .webContents.forcefullyCrashRenderer();
  });
  await expect
    .poll(() =>
      application.evaluate(({ BrowserWindow }) => {
        const { webContents } = BrowserWindow.getAllWindows().find(
          (window) => window.getTitle() !== 'Pakita — projector',
        )!;
        return webContents.isCrashed()
          ? false
          : // Asked while the page is being replaced, it fails: not back yet.
            (
              webContents.executeJavaScript(
                `document.querySelector('[data-testid="live-stop"]') !== null`,
              ) as Promise<boolean>
            ).catch(() => false);
      }),
    )
    .toBe(true);
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'Edited on the server',
  );

  // Restart with no server: the app opens straight into the library.
  await application.close();
  ({ application, operator } = await launchApp(userDataDirectory));

  // Put live from elsewhere, with nothing chosen in Show: the grid shows
  // what is live, and the live column holds the backgrounds, not a list.
  await operator.evaluate(async () => {
    const [song] = await window.pakita.library.listSongs('', false);
    await window.pakita.live.start(song!.id, null, 0);
  });
  await expect(operator.getByTestId('song-slide-0')).toHaveAttribute(
    'aria-current',
    'true',
  );
  await expect(operator.getByTestId('live-backgrounds')).toBeVisible();
  await expect(operator.getByTestId('live-slide-0')).toHaveCount(0);
  await operator.getByTestId('live-stop').click();

  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByTestId('go-live').click();
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'Edited on the server',
  );
});

/** The profile's files that hold `text` anywhere in them. */
function filesHolding(text: string): string[] {
  return readdirSync(userDataDirectory, {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path).includes(text));
}

test('refuses to sign out while presenting, then leaves nothing behind', async () => {
  await operator.getByTestId('account-menu').click();
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByRole('alert')).toContainText(
    'Stop presenting before signing out.',
  );
  await expect((await findProjector(application)).locator('#slide')).toHaveText(
    'Edited on the server',
  );
  // The main process refuses it, whichever screen asks.
  expect(
    await operator.evaluate(() =>
      window.pakita.account.signOut().then(
        () => 'signed out',
        (error: Error) => error.message,
      ),
    ),
  ).toContain('Stop presenting before signing out.');

  await operator.getByTestId('live-stop').click();
  const contentFiles = filesHolding('Amazing Grace');
  await operator.getByTestId('account-menu').click();
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByTestId('sign-in-identifier')).toBeVisible();

  // Proof that the search finds content where there is some.
  expect(contentFiles).not.toEqual([]);
  expect(filesHolding('Amazing Grace')).toEqual([]);
  expect(filesHolding('Edited on the server')).toEqual([]);
  expect(filesHolding('/sync/changes')).toEqual([]);
});
