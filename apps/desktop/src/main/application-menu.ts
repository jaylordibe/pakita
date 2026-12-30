import type { MenuItemConstructorOptions } from 'electron';

/**
 * The application menu: Electron's own, without Reload. Reloading the page
 * throws away whatever is being edited and mends nothing for an operator, so
 * only a development run offers it.
 */
export function applicationMenuTemplate({
  isMac,
  isDevelopment,
}: {
  isMac: boolean;
  isDevelopment: boolean;
}): MenuItemConstructorOptions[] {
  return [
    ...(isMac ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        ...(isDevelopment
          ? [{ role: 'reload' as const }, { role: 'forceReload' as const }]
          : []),
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ];
}
