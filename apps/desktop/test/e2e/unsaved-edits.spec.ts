import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { IpcChannel, IpcEvent } from '../../src/shared/ipc-contract';
import { launchApp } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// Work in progress is never lost without asking, and a slow answer from the
// server never lands in something the operator opened meanwhile.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

const inChurch = (path: string) => `/api/workspaces/${api.workspace.id}${path}`;

test.beforeAll(async () => {
  api = await startTestApi();
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-unsaved-'));
  ({ application, operator } = await launchApp(userDataDirectory));
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

/** Tells the window, again and again for half a second, that content changed. */
async function finishSynchronisations(): Promise<void> {
  await application.evaluate(({ BrowserWindow }, channel) => {
    const [window] = BrowserWindow.getAllWindows();
    const sending = setInterval(
      () => window!.webContents.send(channel, null),
      1,
    );
    setTimeout(() => clearInterval(sending), 500);
  }, IpcEvent.contentChanged);
}

/** Holds back the server's answers to requests of this kind. */
async function delayAnswers(
  method: string,
  path: string,
  milliseconds: number,
): Promise<void> {
  await application.evaluate(
    ({ net }, slow) => {
      const holder = net as typeof net & { straight?: typeof net.fetch };
      holder.straight ??= net.fetch.bind(net);
      const straight = holder.straight;
      net.fetch = async (input, init) => {
        const answer = await straight(input, init);
        if (init?.method === slow.method && String(input).includes(slow.path)) {
          await new Promise((resolve) => setTimeout(resolve, slow.wait));
        }
        return answer;
      };
    },
    { method, path, wait: milliseconds },
  );
}

/** A playlist's songs, in order, as the server has them. */
async function songIdsOnServer(playlistName: string): Promise<string[]> {
  const { data } = await api.request<{
    data: Array<{ name: string; items: Array<{ songId: string }> }>;
  }>('GET', inChurch('/playlists'));
  const playlist = data.find(({ name }) => name === playlistName)!;
  return playlist.items.map(({ songId }) => songId);
}

/**
 * From an ended session to the sign-in screen. The app finds out on its own
 * next synchronisation, or on this one, whichever comes first.
 */
async function openSignInAgain(): Promise<void> {
  const signInAgain = operator.getByTestId('sign-in-again');
  await expect(async () => {
    if (!(await signInAgain.isVisible())) {
      await operator.getByTestId('sync-now').click({ timeout: 1_000 });
    }
    await expect(signInAgain).toBeVisible({ timeout: 3_000 });
  }).toPass();
  await signInAgain.click();
}

/** Answers "Quit without saving?", and counts how often it is asked. */
async function answerQuitQuestion(
  answer: 'keep' | 'quit',
): Promise<() => Promise<number>> {
  await application.evaluate(
    ({ app, dialog }, response) => {
      const counted = app as typeof app & { asked: number };
      counted.asked = 0;
      dialog.showMessageBox = () => {
        counted.asked += 1;
        return Promise.resolve({ response, checkboxChecked: false });
      };
    },
    answer === 'quit' ? 1 : 0,
  );
  return () =>
    application.evaluate(
      ({ app }) => (app as typeof app & { asked: number }).asked,
    );
}

async function openMenuItem(name: string): Promise<void> {
  await operator.getByTestId('account-menu').click();
  await operator.getByRole('menuitem', { name }).click();
}

test('signs in', async () => {
  const song = (title: string) => ({
    title,
    sections: [
      { key: 'v1', kind: 'verse', label: 'Verse 1', lyrics: 'First\n\nSecond' },
    ],
  });
  for (const title of ['Amazing Grace', 'Be Thou My Vision', 'Cornerstone']) {
    await api.request('POST', inChurch('/songs'), song(title));
  }
  const { data: songs } = await api.request<{
    data: Array<{ id: string }>;
  }>('GET', inChurch('/songs'));
  const items = songs.map(({ id }) => ({ kind: 'song', songId: id }));
  for (const name of ['Morning', 'Evening']) {
    await api.request('POST', inChurch('/playlists'), { name, items });
  }
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(operator.getByTestId('library-song-Cornerstone')).toBeVisible();
});

test('a song just chosen stays open while synchronisations finish', async () => {
  for (const title of ['Amazing Grace', 'Cornerstone', 'Amazing Grace']) {
    await finishSynchronisations();
    await operator.getByTestId(`library-song-${title}`).click();
    await operator.waitForTimeout(700);
    await expect(operator.getByTestId(`library-song-${title}`)).toHaveAttribute(
      'aria-current',
      'true',
    );
  }
});

test('asks before signing out or changing church loses a song being edited', async () => {
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('song-title').fill('Amazing Grace, edited');

  for (const item of ['Sign out', 'Change church']) {
    await openMenuItem(item);
    await expect(operator.getByTestId('leave-confirm')).toBeVisible();
    await operator.getByRole('button', { name: 'Keep editing' }).click();
    await expect(operator.getByTestId('song-title')).toHaveValue(
      'Amazing Grace, edited',
    );
  }
});

test('asks before closing the window or quitting loses it', async () => {
  const timesAsked = await answerQuitQuestion('keep');
  await application.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.close(),
  );
  await expect.poll(timesAsked).toBe(1);
  await application.evaluate(({ app }) => app.quit());
  await expect.poll(timesAsked).toBe(2);
  await expect(operator.getByTestId('song-title')).toHaveValue(
    'Amazing Grace, edited',
  );
  await answerQuitQuestion('quit');
  await operator.getByTestId('song-save').click();
  await expect(
    operator.getByTestId('library-song-Amazing Grace, edited'),
  ).toBeVisible();
});

test('never applies one version’s lyrics to another', async () => {
  await operator.getByTestId('library-song-Cornerstone').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('song-versions-toggle').click();
  await operator.getByTestId('version-add').click();
  await operator.getByTestId('song-edit-all-lyrics').click();
  await operator.getByTestId('song-all-lyrics').fill('Only this');
  await operator.getByTestId('version-select').selectOption('0');
  await expect(operator.getByTestId('leave-confirm')).toBeVisible();
  // The question is still open: the version shown has not changed.
  await expect(operator.getByTestId('version-select')).toHaveValue('1');
  await operator.getByTestId('leave-confirm').click();
  await expect(operator.getByTestId('version-select')).toHaveValue('0');
  await expect(operator.getByTestId('song-all-lyrics')).toHaveCount(0);
  await expect(operator.getByTestId('editor-slide-1')).toBeVisible();
  await operator.getByRole('button', { name: 'Cancel' }).click();
});

test('saves every quick move, though another playlist is opened meanwhile', async () => {
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Morning').click();
  const first = operator.getByTestId('playlist-entry-0');
  await expect(first).toBeVisible();
  const titleOf = (position: number) =>
    operator
      .getByTestId(`playlist-entry-${position}`)
      .locator('strong')
      .innerText();
  const [one, two, three] = [
    await titleOf(0),
    await titleOf(1),
    await titleOf(2),
  ];

  const [firstId, secondId, thirdId] = await songIdsOnServer('Morning');
  await operator.locator('[data-move="0-down"]').click();
  await operator.locator('[data-move="1-down"]').click();
  await operator.getByTestId('playlist-Evening').click();
  await expect(operator.getByTestId('playlist-name')).toHaveValue('Evening');
  await operator.getByTestId('playlist-Morning').click();
  await expect(operator.getByTestId('playlist-name')).toHaveValue('Morning');
  expect([await titleOf(0), await titleOf(1), await titleOf(2)]).toEqual([
    two,
    three,
    one,
  ]);
  await expect(operator.getByRole('alert')).toHaveCount(0);
  await expect
    .poll(() => songIdsOnServer('Morning'))
    .toEqual([secondId, thirdId, firstId]);
});

test('a playlist just chosen stays open while synchronisations finish', async () => {
  for (const name of ['Morning', 'Evening', 'Morning']) {
    await finishSynchronisations();
    await operator.getByTestId(`playlist-${name}`).click();
    await operator.waitForTimeout(700);
    await expect(operator.getByTestId('playlist-name')).toHaveValue(name);
  }
});

test('loses nothing changed while a playlist is still being saved', async () => {
  // Saving on the laptop is quick, except while it stores a whole Bible.
  await application.evaluate(({ ipcMain }, channel) => {
    type Handler = (...values: unknown[]) => Promise<unknown>;
    const { _invokeHandlers: handlers } = ipcMain as unknown as {
      _invokeHandlers: Map<string, Handler>;
    };
    const straight = handlers.get(channel)!;
    handlers.set(channel, async (...values) => {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return straight(...values);
    });
  }, IpcChannel.playlistsUpdate);
  const [first, second, third] = await songIdsOnServer('Morning');

  // Two moves, and another playlist opened before either is saved.
  await operator.getByTestId('playlist-Morning').click();
  await operator.locator('[data-move="0-down"]').click();
  await operator.locator('[data-move="1-down"]').click();
  await operator.getByTestId('playlist-Evening').click();
  await expect(operator.getByTestId('playlist-name')).toHaveValue('Evening');
  await expect
    .poll(() => songIdsOnServer('Morning'))
    .toEqual([second, third, first]);

  // A name typed while a move is being saved.
  await operator.getByTestId('playlist-Morning').click();
  await expect(operator.getByTestId('playlist-name')).toHaveValue('Morning');
  await operator.locator('[data-move="0-down"]').click();
  await operator.getByTestId('playlist-name').fill('Typed meanwhile');
  await operator.waitForTimeout(1_200);
  await expect(operator.getByTestId('playlist-name')).toHaveValue(
    'Typed meanwhile',
  );
  await operator.getByTestId('playlist-name').fill('Morning');
});

test('asks before leaving loses a name typed for a playlist', async () => {
  await operator.getByTestId('playlist-Evening').click();
  await expect(operator.getByTestId('playlist-name')).toHaveValue('Evening');
  await operator.getByTestId('playlist-name').fill('Not saved');
  for (const leaveBy of ['playlist-Morning', 'playlist-new', 'tab-styles']) {
    await operator.getByTestId(leaveBy).click();
    await expect(operator.getByTestId('leave-confirm')).toBeVisible();
    await operator.getByRole('button', { name: 'Keep editing' }).click();
    await expect(operator.getByTestId('playlist-name')).toHaveValue(
      'Not saved',
    );
  }
  await operator.getByTestId('playlist-name').fill('Evening');
  await operator.getByTestId('tab-styles').click();
  await expect(operator.getByTestId('style-size')).toBeVisible();
});

test('a name saved with a space after it leaves nothing to ask about', async () => {
  await operator.getByTestId('tab-playlists').click();
  await operator.getByTestId('playlist-Evening').click();
  await operator.getByTestId('playlist-name').fill('Vespers ');
  await operator.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(operator.getByText('Playlist saved')).toBeVisible();
  await operator.getByTestId('tab-styles').click();
  await expect(operator.getByTestId('style-size')).toBeVisible();
});

test('keeps edits to one style while another is open, and asks before losing them', async () => {
  const size = operator.getByTestId('style-size');
  await operator.getByTestId('style-item-Songs').click();
  await size.selectOption('150');
  await operator.getByTestId('style-item-Bible').click();
  await expect(size).not.toHaveValue('150');
  // The style open now is as it was saved; the edits are to the other one.
  await operator.getByTestId('tab-backgrounds').click();
  await expect(operator.getByTestId('leave-confirm')).toBeVisible();
  await operator.getByRole('button', { name: 'Keep editing' }).click();

  await operator.getByTestId('style-item-Songs').click();
  await expect(size).toHaveValue('150');
  await operator.getByTestId('style-save').click();
  await expect(operator.getByTestId('style-saved')).toBeVisible();
  // Saved: nothing is left to ask about.
  await operator.getByTestId('tab-backgrounds').click();
  await expect(operator.getByTestId('background-new')).toBeVisible();
});

test('an upload that finishes late never lands in another background', async () => {
  const png = await operator.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 64;
    canvas.height = 36;
    canvas.getContext('2d')!.fillRect(0, 0, 64, 36);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  const file = join(userDataDirectory, 'late.png');
  writeFileSync(file, Buffer.from(png, 'base64'));
  await application.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, file);
  const mediaCount = async () =>
    (await api.request<{ data: unknown[] }>('GET', inChurch('/media'))).data
      .length;

  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-kind-image').check();
  await operator.getByTestId('media-upload-image').click();
  await expect(operator.getByTestId('media-late')).toBeVisible();
  await operator.getByTestId('background-name').fill('Kept');
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-saved')).toBeVisible();

  // Another one's upload is still running when the first is opened again.
  // Held long enough to see it on the server before the app deletes it.
  await delayAnswers('POST', '/media', 6000);
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-kind-image').check();
  await operator.getByTestId('media-upload-image').click();
  await expect(operator.getByTestId('media-upload-image')).toBeDisabled();
  await operator.getByTestId('background-Kept').click();
  await operator.getByTestId('leave-confirm').click();
  // Added on the server, then deleted again: no background shows it.
  await expect.poll(mediaCount).toBe(2);
  await expect.poll(mediaCount, { timeout: 15_000 }).toBe(1);
  // The first is as it was saved, with nothing to ask about.
  await expect(operator.getByTestId('media-late')).toBeVisible();
  await operator.getByTestId('tab-show').click();
  await expect(operator.getByTestId('library-search')).toBeVisible();
});

test('an upload left for another kind leaves nothing to ask about', async () => {
  await operator.getByTestId('tab-backgrounds').click();
  await delayAnswers('POST', '/media', 1500);
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-kind-image').check();
  await operator.getByTestId('media-upload-image').click();
  await expect(operator.getByTestId('media-upload-image')).toBeDisabled();
  await operator.getByTestId('background-kind-solid').check();
  await operator.getByTestId('background-name').fill('Plain');
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-saved')).toBeVisible();
  await operator.getByTestId('tab-show').click();
  await expect(operator.getByTestId('library-search')).toBeVisible();
});

test('keeps the edit through signing in again, to be saved', async () => {
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Cornerstone').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('song-title').fill('Cornerstone, edited');
  // The session ends on the server in the middle of the edit.
  await api.request('POST', '/api/auth/logout-all');
  await openSignInAgain();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(operator.getByTestId('song-title')).toHaveValue(
    'Cornerstone, edited',
  );
  await operator.getByTestId('song-save').click();
  await expect(
    operator.getByTestId('library-song-Cornerstone, edited'),
  ).toBeVisible();
});

test('keeps it too when the email and password were changed, and the server looked at again', async () => {
  await operator.getByTestId('library-song-Cornerstone, edited').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();
  await operator.getByTestId('song-title').fill('Cornerstone, kept');
  // An administrator corrects the email and resets the password: both end
  // the session, and the new password must be replaced first.
  const { id } = await api
    .adminRequest<{
      data: Array<{ id: string }>;
    }>('GET', `/api/users?search=${encodeURIComponent(api.owner.identifier)}`)
    .then(({ data }) => data[0]!);
  const email = `moved-${api.owner.identifier}`;
  const temporaryPassword = 'temporary-horse-battery-2';
  await api.adminRequest('PATCH', `/api/users/${id}`, { email });
  await api.adminRequest('PATCH', `/api/users/${id}/password`, {
    newPassword: temporaryPassword,
  });

  await openSignInAgain();
  await expect(operator.getByTestId('sign-in-unsaved')).toContainText(
    api.owner.identifier,
  );
  await operator.getByRole('button', { name: 'Change server' }).click();
  await operator.getByTestId('server-keep').click();
  // Back in the library, with the edit as it was.
  await expect(operator.getByTestId('song-title')).toHaveValue(
    'Cornerstone, kept',
  );
  await openSignInAgain();
  await operator.getByTestId('sign-in-identifier').fill(email);
  await operator.getByTestId('sign-in-password').fill(temporaryPassword);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  // Signing out from here would lose it.
  await operator.getByRole('button', { name: 'Sign out' }).click();
  await expect(operator.getByTestId('leave-confirm')).toBeVisible();
  await operator.getByRole('button', { name: 'Keep editing' }).click();
  await operator.getByTestId('change-password-current').fill(temporaryPassword);
  for (const field of ['new', 'confirmation']) {
    await operator
      .getByTestId(`change-password-${field}`)
      .fill('chosen-horse-battery-3');
  }
  await operator.getByTestId('change-password-submit').click();
  await expect(operator.getByTestId('song-title')).toHaveValue(
    'Cornerstone, kept',
  );
  await operator.getByTestId('song-save').click();
  await expect(
    operator.getByTestId('library-song-Cornerstone, kept'),
  ).toBeVisible();
});

test('quits without a question when everything is saved', async () => {
  // Asked, it would stay open.
  await answerQuitQuestion('keep');
  const closed = application.waitForEvent('close');
  await application
    .evaluate(({ app }) => app.quit())
    // The app may be gone before it answers.
    .catch(() => undefined);
  await closed;
});
