import {
  _electron as electron,
  type ElectronApplication,
  expect,
  type Page,
} from '@playwright/test';
import { resolve } from 'node:path';

import type { TestApi } from './test-api';

/**
 * The app as `pnpm test:e2e` builds it: into its own folder, never `out/`,
 * which a running `pnpm dev` loads from.
 */
export const BUILT_APP = resolve(__dirname, '../../../out-e2e/main/index.js');

/** Launches the BUILT app (`BUILT_APP`) against the given profile folder. */
export async function launchApp(
  userDataDirectory: string,
): Promise<{ application: ElectronApplication; operator: Page }> {
  const application = await electron.launch({
    args: [BUILT_APP],
    env: {
      ...process.env,
      PAKITA_TEST_USER_DATA_DIRECTORY: userDataDirectory,
      // Never take over the screen of the person running the tests.
      PAKITA_TEST_OFF_SCREEN: '1',
      // Never let a developer's dev-server URL leak into the built-app test.
      ELECTRON_RENDERER_URL: '',
    },
  });
  // A test that ends with something unsaved must still close: quitting
  // answers its own question with "Quit without saving".
  await application.evaluate(({ dialog }) => {
    dialog.showMessageBox = () =>
      Promise.resolve({ response: 1, checkboxChecked: false });
  });
  const operator = await application.firstWindow();
  await operator.waitForLoadState('domcontentloaded');
  return { application, operator };
}

/**
 * Where the system has no keychain (Linux in CI) a restart ends the sign-in.
 * The same person signing in again keeps what they saved.
 */
export async function signInAgainIfAsked(
  operator: Page,
  api: TestApi,
): Promise<void> {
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

/** Waits until everything saved on this laptop has reached the server. */
export async function waitForUpload(operator: Page): Promise<void> {
  await expect
    .poll(() =>
      operator.evaluate(
        async () => (await window.pakita.sync.getStatus()).unsentCount,
      ),
    )
    .toBe(0);
}

/** The projector window, once the app has opened it. */
export async function findProjector(
  application: ElectronApplication,
): Promise<Page> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const projector = application
      .windows()
      .find((window) => window.url().endsWith('/projector.html'));
    if (projector) {
      await projector.waitForLoadState('domcontentloaded');
      return projector;
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  throw new Error('The projector window did not open');
}
