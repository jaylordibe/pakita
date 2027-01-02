import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { type AddressInfo, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchApp, signInAgainIfAsked } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// A server that is away, slow or no longer wanted: each screen that needs it
// offers a way on, and what it missed arrives once the server is back.

test.describe.configure({ mode: 'serial' });

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;

test.beforeAll(async () => {
  api = await startTestApi();
  // With a second church, the operator is asked which one to open.
  await api.adminRequest('POST', '/api/workspaces', {
    name: 'North Branch',
    slug: 'north-branch',
    ownerEmail: api.owner.identifier,
  });
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-reconnect-'));
  ({ application, operator } = await launchApp(userDataDirectory));
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

async function signIn(): Promise<void> {
  await operator.getByTestId('sign-in-identifier').fill(api.owner.identifier);
  await operator.getByTestId('sign-in-password').fill(api.owner.password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
}

test('changing server can be thought better of', async () => {
  await operator.getByTestId('server-address').fill(api.origin);
  await expect(operator.getByTestId('server-keep')).toHaveCount(0);
  await operator.getByRole('button', { name: 'Connect' }).click();
  await operator.getByRole('button', { name: 'Change server' }).click();
  await operator.getByTestId('server-keep').click();
  await expect(operator.getByTestId('sign-in-identifier')).toBeVisible();
});

test('a server this app cannot work with never replaces the one in use', async () => {
  const older = createHttpServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(
      JSON.stringify({
        product: 'pakita',
        serverVersion: '0.1.0',
        apiLevel: 1,
        minimumDesktopVersion: '0.1.0',
      }),
    );
  });
  await new Promise<void>((resolve) =>
    older.listen(0, '127.0.0.1', () => resolve()),
  );
  try {
    const { port } = older.address() as AddressInfo;
    await operator.getByRole('button', { name: 'Change server' }).click();
    await operator
      .getByTestId('server-address')
      .fill(`http://127.0.0.1:${port}`);
    await operator.getByRole('button', { name: 'Connect' }).click();
    await expect(operator.getByRole('alert')).toBeVisible();
    await operator.getByTestId('server-keep').click();
    // The next test signs in, which needs the first server.
    expect(
      await operator.evaluate(
        async () => (await window.pakita.app.getState()).serverOrigin,
      ),
    ).toBe(api.origin);
  } finally {
    older.close();
  }
});

test('the church list can be tried again, or left by signing out', async () => {
  await signIn();
  const church = operator.getByTestId('workspace-north-branch');
  await expect(church).toBeVisible();
  const signOutAnswer = application.evaluate(
    ({ net }) =>
      new Promise<number>((resolve) => {
        const straight = net.fetch.bind(net);
        net.fetch = async (input, init) => {
          const answer = await straight(input, init);
          if (new URL(String(input)).pathname === '/api/auth/logout') {
            net.fetch = straight;
            resolve(answer.status);
          }
          return answer;
        };
      }),
  );
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByTestId('sign-in-identifier')).toBeVisible();
  // The app never waits for it, so a refusal would show nowhere else.
  expect(await signOutAnswer).toBe(204);

  // The list itself does not arrive this time.
  await application.evaluate(({ net }) => {
    const straight = net.fetch.bind(net);
    let failuresLeft = 1;
    net.fetch = (input, init) => {
      const { pathname } = new URL(String(input));
      if (pathname === '/api/workspaces' && failuresLeft > 0) {
        failuresLeft -= 1;
        return Promise.reject(new Error('net::ERR_CONNECTION_RESET'));
      }
      return straight(input, init);
    };
  });
  await signIn();
  await expect(operator.getByRole('alert')).toContainText(
    'could not be reached',
  );
  await operator.getByTestId('churches-retry').click();
  await expect(church).toBeVisible();
  await expect(operator.getByRole('alert')).toHaveCount(0);
  await church.click();
  await expect(operator.getByTestId('library-search')).toBeVisible();
  await expect(operator.getByText('North Branch').first()).toBeVisible();
});

test('an app started offline shows the church’s name once the server is back', async () => {
  await application.close();
  await api.stop();
  ({ application, operator } = await launchApp(userDataDirectory));
  await expect(operator.getByTestId('library-search')).toBeVisible();
  // Signed out where the system has no keychain to keep the sign-in.
  await expect(operator.getByTestId('sync-status')).toContainText(
    /Offline|Signed out/,
  );
  await expect(operator.getByText('North Branch')).toHaveCount(0);

  await api.start();
  await signInAgainIfAsked(operator, api);
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByText('North Branch').first()).toBeVisible();
});

test('says which side to update when the server moved on', async () => {
  await application.evaluate(({ net }) => {
    const straight = net.fetch.bind(net);
    net.fetch = async (input, init) => {
      // A feed this app cannot read makes it look at the versions again.
      if (String(input).includes('/sync/changes')) return Response.json({});
      const answer = await straight(input, init);
      if (!String(input).endsWith('/api/public/server-info')) return answer;
      const info = (await answer.json()) as object;
      return Response.json({ ...info, minimumDesktopVersion: '99.0.0' });
    };
  });
  await operator.getByTestId('sync-now').click();
  await expect(operator.getByTestId('sync-status')).toContainText(
    'Update needed',
  );
});

test('opens the library without waiting for a server that never answers', async () => {
  await application.close();
  await api.stop();
  const sockets = new Set<Socket>();
  const silent = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
  });
  await new Promise<void>((resolve) =>
    silent.listen(Number(new URL(api.origin).port), '127.0.0.1', () =>
      resolve(),
    ),
  );
  try {
    ({ application, operator } = await launchApp(userDataDirectory));
    // Far less than a request takes to give up.
    await expect(operator.getByTestId('library-search')).toBeVisible({
      timeout: 5_000,
    });
    await expect.poll(() => sockets.size).toBeGreaterThan(0);
  } finally {
    sockets.forEach((socket) => socket.destroy());
    silent.close();
  }
});
