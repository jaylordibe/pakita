import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchApp, waitForUpload } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// A new song from pasted lyrics, the way an operator makes one: Paste song
// straight into the editor, Review back to the preview, saved to the church.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

const LYRICS = [
  '[Verse 1]',
  'Line one',
  'Line two',
  'Line three',
  'Line four',
  'Line five',
  'Line six',
  '',
  '[Chorus]',
  'Sing the chorus',
  'Sing it again',
  '',
  '[Verse 2]',
  'Second verse',
  '',
  '[Chorus]',
  '',
  'CCLI Song # 1234567',
].join('\r\n');

async function putOnClipboard(text: string): Promise<void> {
  await application.evaluate(
    ({ clipboard }, value) => clipboard.writeText(value),
    text,
  );
}

test.beforeAll(async () => {
  api = await startTestApi();
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-paste-'));
  ({ application, operator } = await launchApp(userDataDirectory));
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

test('says so when the server answers from another address', async () => {
  // Every request is sent elsewhere: the app never follows it.
  const redirecting = createServer((_request, response) => {
    response.writeHead(302, { Location: 'https://elsewhere.invalid/' });
    response.end();
  });
  await new Promise<void>((resolve) =>
    redirecting.listen(0, '127.0.0.1', resolve),
  );
  try {
    const { port } = redirecting.address() as AddressInfo;
    await operator
      .getByTestId('server-address')
      .fill(`http://127.0.0.1:${port}`);
    await operator.getByRole('button', { name: 'Connect' }).click();
    await expect(operator.getByRole('alert')).toContainText(
      'The church server answered from another address.',
    );
  } finally {
    redirecting.closeAllConnections();
    await new Promise((resolve) => redirecting.close(resolve));
  }
});

test('signs in', async () => {
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
});

test('makes a song from the clipboard in one click', async () => {
  await putOnClipboard(LYRICS);
  await operator.getByTestId('paste-song').click();
  // Straight into the editor, the song already read, the paste a click away.
  await expect(operator.getByTestId('song-import-review')).toBeVisible();
  // Every slide, in the order it is sung.
  for (const position of [0, 1, 2, 3, 4]) {
    await expect(
      operator.getByTestId(`editor-slide-${position}`),
    ).toBeVisible();
  }
  // The licence line is listed, never lost.
  await expect(operator.getByTestId('song-import-set-aside')).toHaveText(
    /1 line not imported as lyrics/,
  );
});

test('goes back to the preview with the same lyrics, and recounts them', async () => {
  await operator.getByTestId('song-import-review').click();
  const text = operator.getByTestId('lyrics-paste-text');
  await expect(text).toHaveValue(LYRICS.replaceAll('\r\n', '\n'));
  const summary = operator.getByTestId('lyrics-paste-summary');
  // Verse 1's six lines share two slides evenly; the chorus is sung twice.
  await expect(summary).toHaveText('3 sections · 5 slides live');
  await expect(operator.getByTestId('lyrics-paste-entry-3')).toContainText(
    'Chorussung again',
  );
  await expect(operator.getByTestId('lyrics-paste-notices')).toContainText(
    'CCLI Song # 1234567',
  );

  await operator.getByTestId('lines-per-slide-6').check();
  await expect(summary).toHaveText('3 sections · 4 slides live');
  await operator.getByTestId('lines-per-slide-2').check();
  await expect(summary).toHaveText('3 sections · 6 slides live');
  await operator.getByTestId('lines-per-slide-4').check();
  await expect(summary).toHaveText('3 sections · 5 slides live');

  // The keyboard and the button paste into the box too.
  await text.fill('');
  await expect(operator.getByTestId('lyrics-paste-continue')).toBeDisabled();
  await text.focus();
  await operator.keyboard.press('ControlOrMeta+V');
  await expect(text).toHaveValue(LYRICS.replaceAll('\r\n', '\n'));
  await text.fill('');
  await operator.getByTestId('lyrics-paste-clipboard').click();
  await expect(text).toHaveValue(LYRICS.replaceAll('\r\n', '\n'));
});

test('opens the editor with what was read, and saves to this church', async () => {
  await operator.getByTestId('lyrics-paste-continue').click();
  // Every slide, in the order it is sung.
  for (const position of [0, 1, 2, 3, 4]) {
    await expect(
      operator.getByTestId(`editor-slide-${position}`),
    ).toBeVisible();
  }
  await expect(operator.getByTestId('editor-slide-5')).toHaveCount(0);

  await operator.getByTestId('song-title').fill('Pasted Song');
  // Each slide is named on its own; neighbours of one name are one part.
  for (const position of [0, 1]) {
    await operator.getByTestId(`editor-slide-${position}`).click();
    await operator.getByTestId('slide-part').fill('Opening verse');
  }
  // Changed since it was read: going back asks first.
  await operator.getByTestId('song-import-review').click();
  await expect(operator.getByTestId('leave-confirm')).toBeVisible();
  await operator.getByRole('button', { name: 'Keep editing' }).click();
  // Leaving another way asks too: another New song keeps the changes until
  // the operator says otherwise.
  await operator.getByTestId('new-song').click();
  await expect(operator.getByTestId('leave-confirm')).toBeVisible();
  await operator.getByRole('button', { name: 'Keep editing' }).click();
  await expect(operator.getByTestId('song-title')).toHaveValue('Pasted Song');
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('library-song-Pasted Song')).toBeVisible();

  await waitForUpload(operator);
  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ id: string; label: string; lyrics: string }>;
      arrangements: Array<{ isDefault: boolean; sectionIds: string[] }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  const saved = songs.data.find((song) => song.title === 'Pasted Song')!;
  expect(
    saved.sections.map(({ label, lyrics }) => ({ label, lyrics })),
  ).toEqual([
    {
      label: 'Opening verse',
      lyrics:
        'Line one\nLine two\nLine three\n\nLine four\nLine five\nLine six',
    },
    { label: 'Chorus', lyrics: 'Sing the chorus\nSing it again' },
    { label: 'Verse 2', lyrics: 'Second verse' },
  ]);
  const labelOf = (id: string) =>
    saved.sections.find((section) => section.id === id)?.label;
  expect(
    saved.arrangements
      .find((entry) => entry.isDefault)!
      .sectionIds.map(labelOf),
  ).toEqual(['Opening verse', 'Chorus', 'Verse 2', 'Chorus']);
});

test('remembers the slide size on this laptop for the next paste', async () => {
  await putOnClipboard(LYRICS);
  await operator.getByTestId('paste-song').click();
  await operator.getByTestId('song-import-review').click();
  await operator.getByTestId('lines-per-slide-2').check();
  await operator.getByRole('button', { name: 'Cancel' }).click();

  await operator.getByTestId('paste-song').click();
  await expect(operator.getByTestId('editor-slide-5')).toBeVisible();
  await expect(operator.getByTestId('editor-slide-6')).toHaveCount(0);
  await operator.getByTestId('song-import-review').click();
  await operator.getByTestId('lines-per-slide-4').check();
  await operator.getByRole('button', { name: 'Cancel' }).click();
});

test('says so when the clipboard has no text, and opens nothing', async () => {
  await putOnClipboard('');
  await operator.getByTestId('paste-song').click();
  await expect(operator.getByRole('alert')).toContainText(
    'The clipboard has no text. Copy the lyrics first.',
  );
  await expect(operator.getByTestId('song-title')).toHaveCount(0);
});

test('starts a blank song in one click', async () => {
  await operator.getByTestId('new-song').click();
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'No words yet',
  );
  await expect(operator.getByTestId('song-title')).toHaveValue('');
  await expect(operator.getByTestId('song-import-review')).toHaveCount(0);
  await operator.getByRole('button', { name: 'Cancel' }).click();
});

test('opens a fresh editor for every new song, and says why a paste failed', async () => {
  await putOnClipboard(LYRICS);
  await operator.getByTestId('paste-song').click();
  await expect(operator.getByTestId('song-import-review')).toBeVisible();
  // Unchanged since it was read: New song opens a blank editor of its own.
  await operator.getByTestId('new-song').click();
  await expect(operator.getByTestId('song-import-review')).toHaveCount(0);
  await expect(operator.getByTestId('editor-slide-0')).toContainText(
    'No words yet',
  );
  // With the editor open, an empty clipboard still says why nothing came.
  await putOnClipboard('');
  await operator.getByTestId('paste-song').click();
  await expect(operator.getByRole('alert')).toContainText(
    'The clipboard has no text. Copy the lyrics first.',
  );
  await operator.getByRole('button', { name: 'Cancel' }).click();
});

test('keeps the stanza breaks a web page shows but its text copy loses', async () => {
  // Shaped like Google's lyrics panel: a block per stanza, spaced by style
  // alone, so the plain-text copy runs every line together.
  const stanzas = [
    ['First verse, line one', 'First verse, line two'],
    ['Chorus line one', 'Chorus line two'],
    ['Second verse, line one', 'Second verse, line two'],
    ['Chorus line one', 'Chorus line two'],
  ];
  const html = `<meta charset='utf-8'>${stanzas
    .map(
      (lines) =>
        `<div class="ujudUb" style="margin-bottom: 12px">${lines
          .map((line) => `<span>${line}</span>`)
          .join('<br aria-hidden="true">')}</div>`,
    )
    .join('')}`;
  await application.evaluate(
    ({ clipboard, ClipboardItem }, copy) =>
      clipboard.write([
        new ClipboardItem({ 'text/plain': copy.text, 'text/html': copy.html }),
      ]),
    { text: stanzas.flat().join('\n'), html },
  );
  const expected = stanzas.map((lines) => lines.join('\n')).join('\n\n');

  // Paste song reads the breaks back from the HTML copy.
  await operator.getByTestId('paste-song').click();
  await expect(operator.getByTestId('editor-slide-3')).toBeVisible();
  await expect(operator.getByTestId('editor-slide-4')).toHaveCount(0);
  await operator.getByTestId('song-import-review').click();
  const text = operator.getByTestId('lyrics-paste-text');
  await expect(text).toHaveValue(expected);
  await text.fill('');
  await text.focus();
  await operator.keyboard.press('ControlOrMeta+V');
  await expect(text).toHaveValue(expected);
  await expect(operator.getByTestId('lyrics-paste-summary')).toHaveText(
    '3 sections · 4 slides live',
  );

  await text.fill('');
  await operator.getByTestId('lyrics-paste-clipboard').click();
  await expect(text).toHaveValue(expected);
});

test('edits a saved song’s lyrics as text, a blank line starting each slide', async () => {
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Whole Song',
    sections: [
      { key: 'v', kind: 'verse', label: 'Verse 1', lyrics: 'One\nTwo' },
      { key: 'c', kind: 'chorus', label: 'Chorus', lyrics: 'Sing' },
    ],
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await operator.getByTestId('library-song-Whole Song').click();
  await operator.getByRole('button', { name: 'Edit', exact: true }).click();

  await operator.getByTestId('song-edit-all-lyrics').click();
  const text = operator.getByTestId('song-all-lyrics');
  await expect(text).toHaveValue('[Verse 1]\nOne\nTwo\n\n[Chorus]\nSing');
  // Nothing is saved while the text is unapplied.
  await expect(operator.getByTestId('song-save')).toBeDisabled();
  await text.fill('[Verse 1]\nOne\n\nTwo\n\n[Chorus]\nSing');
  await expect(operator.getByTestId('song-all-lyrics-summary')).toHaveText(
    '2 parts · 3 slides',
  );
  await operator.getByTestId('song-all-lyrics-apply').click();
  await expect(operator.getByTestId('editor-slide-2')).toContainText('Sing');
  await operator.getByTestId('song-save').click();
  await expect(operator.getByTestId('song-slide-0')).toBeVisible();

  await waitForUpload(operator);
  const songs = await api.request<{
    data: Array<{
      title: string;
      sections: Array<{ label: string; lyrics: string }>;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/songs`);
  expect(
    songs.data
      .find((song) => song.title === 'Whole Song')!
      .sections.map(({ label, lyrics }) => ({ label, lyrics })),
  ).toEqual([
    { label: 'Verse 1', lyrics: 'One\n\nTwo' },
    { label: 'Chorus', lyrics: 'Sing' },
  ]);
});
