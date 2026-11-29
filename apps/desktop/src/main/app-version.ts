/**
 * This app's version, from its package.json (compiled in by
 * electron.vite.config.ts). Use it, never `app.getVersion()`: an unpackaged
 * run (`pnpm dev`, the end-to-end tests) would report Electron's own version,
 * which the church server's minimum desktop version would then be checked
 * against.
 */
export const APP_VERSION = __PAKITA_VERSION__;
