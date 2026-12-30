import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { createHash } from 'node:crypto';
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  readdirSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { findProjector, launchApp } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// A background video, end to end against a real API and real S3-compatible
// storage (the test stack's own): uploaded from one laptop straight to
// storage, downloaded and verified by a second, and played by its projector
// under the lyrics, never restarted by a slide change.

test.describe.configure({ mode: 'serial' });

const FIXTURE = resolve(__dirname, '../fixtures/background-loop.webm');
const FIXTURE_SHA256 = createHash('sha256')
  .update(readFileSync(FIXTURE))
  .digest('hex');

let api: TestApi;
const profiles: string[] = [];
const applications: ElectronApplication[] = [];

async function openLaptop(): Promise<{
  application: ElectronApplication;
  operator: Page;
}> {
  const profile = mkdtempSync(join(tmpdir(), 'pakita-media-'));
  profiles.push(profile);
  const laptop = await launchApp(profile);
  applications.push(laptop.application);
  const { operator } = laptop;
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
  await expect(
    operator.getByTestId('library-song-Amazing Grace'),
  ).toBeVisible();
  return laptop;
}

test.beforeAll(async () => {
  api = await startTestApi({ storage: 's3' });
  await api.request('POST', `/api/workspaces/${api.workspace.id}/songs`, {
    title: 'Amazing Grace',
    sections: [
      {
        key: 'v1',
        kind: 'verse',
        label: 'Verse 1',
        lyrics: 'Amazing grace\n\nHow sweet the sound',
      },
    ],
  });
});

test.afterAll(async () => {
  for (const application of applications) await application.close();
  await api?.dispose();
  for (const profile of profiles) {
    rmSync(profile, { recursive: true, force: true });
  }
});

test('uploads a video from one laptop as a saved background', async () => {
  const { application, operator } = await openLaptop();
  // The file dialog is the operating system's; answer it with the fixture.
  await application.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [file],
    })) as typeof dialog.showOpenDialog;
  }, FIXTURE);

  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-new').click();
  // A new background names itself after what it shows, until a name is typed.
  const name = operator.getByTestId('background-name');
  await expect(name).toHaveValue('Black');
  await operator.getByTestId('background-kind-video').check();
  // A video is uploaded for the background: no older one is offered.
  await expect(operator.locator('.media-picker .tile')).toHaveCount(1);
  await operator.getByTestId('media-upload').click();
  const tile = operator.getByTestId('media-background-loop');
  await expect(tile).toContainText('On this laptop', { timeout: 30_000 });
  await expect(name).toHaveValue('background-loop');
  await expect(operator.getByTestId('media-upload')).toContainText(
    'Replace the video',
  );
  await name.fill('Moving');
  // Its still frame, drawn from the local copy, shows in the preview.
  await expect(operator.locator('.preview .poster')).toBeVisible({
    timeout: 15_000,
  });
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-saved')).toBeVisible();
  await expect(operator.getByTestId('background-Moving')).toContainText(
    'Video',
  );

  const media = await api.request<{
    data: Array<{ id: string; sha256: string; contentType: string }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/media`);
  expect(media.data).toEqual([
    expect.objectContaining({
      sha256: FIXTURE_SHA256,
      contentType: 'video/webm',
    }),
  ]);
});

test('a second laptop downloads it and the projector plays it across slides', async () => {
  const { application, operator } = await openLaptop();
  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-Moving').click();
  await expect(operator.getByTestId('media-background-loop')).toContainText(
    'On this laptop',
    { timeout: 30_000 },
  );

  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByTestId('go-live').click();
  const projector = await findProjector(application);
  await expect(projector.locator('#slide')).toHaveText('Amazing grace');
  // Black until the operator chooses a background live.
  await expect(projector.locator('.background-video.is-shown')).toHaveCount(0);
  await operator.getByTestId('live-background-Moving').click();

  const playing = projector.locator('.background-video.is-shown');
  await expect(playing).toHaveCount(1, { timeout: 15_000 });
  await expect(playing).toHaveAttribute(
    'src',
    `pakita-media://files/${FIXTURE_SHA256}.webm`,
  );
  const id = await playing.getAttribute('id');
  const timeOf = () =>
    projector
      .locator(`#${id}`)
      .evaluate((video: HTMLVideoElement) => video.currentTime);
  await expect.poll(timeOf).toBeGreaterThan(0.3);

  // Hiding the text leaves the background playing on.
  await operator.getByTestId('live-hide-text').click();
  await expect(projector.locator('#slide')).toHaveText('');
  await expect(projector.locator('#stage')).not.toHaveClass(/is-dark/);
  const hiddenAt = await timeOf();
  await expect.poll(timeOf).toBeGreaterThan(hiddenAt);
  // A restart would load the video again; its own loop does not. (Its time
  // proves nothing here: the short fixture loops back to 0 on a slow run.)
  await projector.locator(`#${id}`).evaluate((video: HTMLVideoElement) => {
    video.dataset.loads = '0';
    video.addEventListener('loadstart', () => {
      video.dataset.loads = String(Number(video.dataset.loads) + 1);
    });
  });

  // Moving on brings the text back.
  await operator.getByTestId('live-next').click();
  await expect(projector.locator('#slide')).toHaveText('How sweet the sound');
  // The same layer, still playing on from where it was: not restarted.
  await expect(projector.locator('.background-video.is-shown')).toHaveAttribute(
    'id',
    id!,
  );
  await expect(projector.locator(`#${id}`)).toHaveAttribute('data-loads', '0');
  expect(
    await projector
      .locator(`#${id}`)
      .evaluate((video: HTMLVideoElement) => video.paused),
  ).toBe(false);

  // Cleared live: black under the same text; chosen again, it plays.
  await operator.getByTestId('live-background-clear').click();
  await expect(projector.locator('.background-video.is-shown')).toHaveCount(0);
  await expect(projector.locator('#slide')).toHaveText('How sweet the sound');
  await expect(projector.locator('#stage')).toHaveCSS(
    'background-color',
    'rgb(0, 0, 0)',
  );
  await operator.getByTestId('live-background-Moving').click();
  await expect(projector.locator('.background-video.is-shown')).toHaveCount(1, {
    timeout: 15_000,
  });
  await expect(operator.getByTestId('live-background-Moving')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('converts a video larger than 1080p on the laptop before uploading it', async () => {
  const [application] = applications;
  const operator = await application!.firstWindow();
  // A 2560 × 1440 clip, recorded here: no large file in the repository.
  const recorded = await operator.evaluate(
    () =>
      new Promise<number[]>((resolveClip) => {
        const canvas = document.createElement('canvas');
        canvas.width = 2560;
        canvas.height = 1440;
        const context = canvas.getContext('2d')!;
        let frame = 0;
        const timer = setInterval(() => {
          context.fillStyle = `hsl(${(frame += 9) % 360} 70% 50%)`;
          context.fillRect(0, 0, canvas.width, canvas.height);
        }, 33);
        const recorder = new MediaRecorder(canvas.captureStream(30), {
          mimeType: 'video/webm;codecs=vp9',
        });
        const parts: Blob[] = [];
        recorder.ondataavailable = (event) => parts.push(event.data);
        recorder.onstop = async () => {
          clearInterval(timer);
          const bytes = new Uint8Array(await new Blob(parts).arrayBuffer());
          resolveClip(Array.from(bytes));
        };
        recorder.start();
        setTimeout(() => recorder.stop(), 1500);
      }),
  );
  const clip = join(profiles[0]!, 'large-loop.webm');
  writeFileSync(clip, Buffer.from(recorded));
  await application!.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [file],
    })) as typeof dialog.showOpenDialog;
  }, clip);

  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-Moving').click();
  await operator.getByTestId('media-upload').click();
  await expect(operator.getByTestId('media-large-loop')).toContainText(
    'On this laptop',
    { timeout: 60_000 },
  );

  const media = await api.request<{
    data: Array<{
      name: string;
      width: number;
      height: number;
      contentType: string;
    }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/media`);
  expect(media.data.find((video) => video.name === 'large-loop')).toEqual(
    expect.objectContaining({ width: 1920, height: 1080 }),
  );

  // The converted copy is deleted once sent, and as well when sending fails.
  const conversions = () =>
    readdirSync(join(profiles[0]!, 'video-conversions'));
  expect(conversions()).toEqual([]);
  await application!.evaluate(({ net }) => {
    const straight = net.fetch.bind(net);
    net.fetch = (input, init) => {
      if (!String(input).endsWith('/media/uploads')) {
        return straight(input, init);
      }
      net.fetch = straight;
      return Promise.reject(new Error('net::ERR_CONNECTION_RESET'));
    };
  });
  await operator.getByTestId('media-upload').click();
  await expect(operator.getByRole('alert')).toContainText(
    'could not be reached',
    { timeout: 60_000 },
  );
  await expect.poll(conversions).toEqual([]);
});

test('shows a still image as the background, uploaded through the API', async () => {
  const [first, second] = applications;
  const operator = await first!.firstWindow();
  const png = await operator.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 360;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#204060';
    context.fillRect(0, 0, 640, 360);
    return canvas.toDataURL('image/png').split(',')[1]!;
  });
  const file = join(profiles[0]!, 'cross.png');
  writeFileSync(file, Buffer.from(png, 'base64'));
  await first!.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({
      canceled: false,
      filePaths: [path],
    })) as typeof dialog.showOpenDialog;
  }, file);

  // Presenting on this laptop: its own upload arrives anyway. The converted
  // video of the test above was never saved as a background: leaving says so.
  await operator.getByTestId('tab-show').click();
  await operator.getByTestId('leave-confirm').click();
  await operator.getByTestId('library-song-Amazing Grace').click();
  await operator.getByTestId('go-live').click();
  await operator.getByTestId('tab-backgrounds').click();
  await operator.getByTestId('background-new').click();
  await operator.getByTestId('background-kind-image').check();
  // Only the upload is offered: the videos uploaded for other backgrounds
  // are theirs.
  await expect(operator.locator('.media-picker .tile')).toHaveCount(1);
  await operator.getByTestId('media-upload-image').click();
  const tile = operator.getByTestId('media-cross');
  await expect(tile).toContainText('On this laptop', { timeout: 30_000 });
  await expect(operator.getByTestId('background-name')).toHaveValue('cross');
  await operator.getByTestId('background-name').fill('Still');
  await expect(
    operator.getByTestId('background-preview').locator('.poster'),
  ).toBeVisible();
  await operator.getByTestId('background-save').click();
  await expect(operator.getByTestId('background-saved')).toBeVisible();
  await operator.getByTestId('live-stop').click();

  // The other laptop is still presenting from the test above: it waits, and
  // says so, then downloads once the presentation stops.
  const presenter = await second!.firstWindow();
  await presenter.getByTestId('sync-now').click();
  await presenter.getByTestId('tab-backgrounds').click();
  await presenter.getByTestId('background-Still').click();
  await expect(presenter.getByTestId('media-cross')).toContainText(
    'Downloads when the presentation stops',
  );
  await presenter.getByTestId('live-stop').click();
  await expect(presenter.getByTestId('media-cross')).toContainText(
    'On this laptop',
    { timeout: 30_000 },
  );
  await presenter.getByTestId('tab-show').click();
  await presenter.getByTestId('library-song-Amazing Grace').click();
  await presenter.getByTestId('go-live').click();
  const projector = await findProjector(second!);
  // The background chosen live before Stop is still the one shown.
  await expect(projector.locator('.background-video.is-shown')).toHaveCount(1);
  await presenter.getByTestId('live-background-Still').click();
  const image = projector.locator('#background-image');
  await expect(image).toHaveClass(/is-shown/);
  await expect(image).toHaveAttribute(
    'src',
    /^pakita-media:\/\/files\/[0-9a-f]{64}\.png$/,
  );
  await presenter.getByTestId('live-stop').click();
});
