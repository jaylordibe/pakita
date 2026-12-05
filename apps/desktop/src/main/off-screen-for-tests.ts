import { app, type BrowserWindow } from 'electron';

/**
 * The end-to-end tests drive the app through the DevTools protocol, which
 * needs no window in front of anyone. On a developer's computer the app must
 * not take over the screen they are working on: its windows are made
 * see-through and click-through, are never brought forward or focused (so a
 * key typed elsewhere never lands in a test), never go full screen (a new
 * Space on macOS), and the app keeps out of the Dock. The windows still
 * render, so every test sees exactly what a person would.
 *
 * Set by the tests' launcher (`PAKITA_TEST_OFF_SCREEN`); only unpackaged, so
 * an installed Pakita can never be made invisible.
 */
export function keepTestWindowsOffScreen(): void {
  if (app.isPackaged || process.env.PAKITA_TEST_OFF_SCREEN !== '1') return;
  app.dock?.hide();
  app.on('browser-window-created', (_event, window: BrowserWindow) => {
    window.setOpacity(0);
    window.setIgnoreMouseEvents(true);
    window.show = () => window.showInactive();
    window.focus = () => undefined;
    window.setFullScreen = () => undefined;
  });
}
