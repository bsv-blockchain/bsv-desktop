import { app, Menu, shell } from 'electron';
import type { BrowserWindow } from 'electron';

interface ApplicationMenuOptions {
  getMainWindow: () => BrowserWindow | null;
}

function focusMainWindow(getMainWindow: () => BrowserWindow | null): BrowserWindow | null {
  const win = getMainWindow();
  if (!win) return null;

  if (win.isMinimized()) {
    win.restore();
  }
  if (!win.isVisible()) {
    win.show();
  }
  win.focus();
  return win;
}

function openNetworkSettings(getMainWindow: () => BrowserWindow | null): void {
  const win = focusMainWindow(getMainWindow);
  win?.webContents.send('network-settings:open');
}

/**
 * A wallet command for the renderer (src/lib/components/shell/KeyboardShortcuts.tsx), which
 * applies the same rules as the in-window shortcut: not while typing in a field (for a press of
 * the accelerator) and never over an open sheet or dialog.
 */
function sendAppCommand(getMainWindow: () => BrowserWindow | null, command: string, event?: Electron.KeyboardEvent): void {
  const win = focusMainWindow(getMainWindow);
  win?.webContents.send('app-command', { command, viaAccelerator: !!event?.triggeredByAccelerator });
}

/**
 * Standard app menu with a discoverable Network Settings entry.
 * Keeps File/Edit/View/Window/Help (and Quit on all platforms) so this is not
 * a regression vs Electron's default menu for users who never open proxy settings.
 */
/** The app's name as shown in menus and the About panel. */
export const DISPLAY_NAME = 'BSV Browser';

export function buildApplicationMenu({ getMainWindow }: ApplicationMenuOptions): void {
  const isMac = process.platform === 'darwin';
  app.setAboutPanelOptions({ applicationName: DISPLAY_NAME });

  const command = (label: string, name: string, accelerator?: string): Electron.MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: (_item, _window, event) => sendAppCommand(getMainWindow, name, event)
  });

  // Cmd/Ctrl+, is the platform's Settings shortcut; network settings keep it with Shift.
  const settingsItem = command('Settings…', 'open-settings', 'CmdOrCtrl+,');
  const networkSettingsItem: Electron.MenuItemConstructorOptions = {
    label: 'Network settings…',
    accelerator: 'CmdOrCtrl+Shift+,',
    click: () => openNetworkSettings(getMainWindow)
  };

  // Cmd/Ctrl+L locks the wallet, also from a text field, but never over an open sheet or dialog.
  const lockItem = command('Lock wallet', 'lock', 'CmdOrCtrl+L');

  // Open the Pay or Get paid form; nothing is sent without the review step.
  const paymentItems: Electron.MenuItemConstructorOptions[] = [
    command('New payment', 'new-payment', 'CmdOrCtrl+N'),
    command('Request payment', 'request-payment', 'CmdOrCtrl+Shift+N'),
    { type: 'separator' }
  ];

  const template: Electron.MenuItemConstructorOptions[] = [
    ...(isMac
      ? [{
          // The name people see. app.name stays the packaged name, which decides where the
          // wallet's data and keychain entry live, so it must not change.
          label: DISPLAY_NAME,
          submenu: [
            { role: 'about' as const, label: `About ${DISPLAY_NAME}` },
            { type: 'separator' as const },
            settingsItem,
            networkSettingsItem,
            { type: 'separator' as const },
            lockItem,
            { type: 'separator' as const },
            { role: 'services' as const },
            { type: 'separator' as const },
            { role: 'hide' as const, label: `Hide ${DISPLAY_NAME}` },
            { role: 'hideOthers' as const },
            { role: 'unhide' as const },
            { type: 'separator' as const },
            { role: 'quit' as const, label: `Quit ${DISPLAY_NAME}` }
          ]
        }]
      : []),
    {
      label: 'File',
      submenu: [
        ...paymentItems,
        ...(isMac ? [] : [settingsItem, networkSettingsItem, { type: 'separator' as const }, lockItem, { type: 'separator' as const }]),
        isMac ? { role: 'close' as const } : { role: 'quit' as const }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac
          ? [
              { role: 'pasteAndMatchStyle' as const },
              { role: 'delete' as const },
              { role: 'selectAll' as const },
              { type: 'separator' as const },
              {
                label: 'Speech',
                submenu: [
                  { role: 'startSpeaking' as const },
                  { role: 'stopSpeaking' as const }
                ]
              }
            ]
          : [
              { role: 'delete' as const },
              { type: 'separator' as const },
              { role: 'selectAll' as const }
            ])
      ]
    },
    {
      label: 'View',
      submenu: [
        // Cmd/Ctrl+K toggles the command palette; it opens even from a text field.
        command('Command palette…', 'palette', 'CmdOrCtrl+K'),
        { type: 'separator' },
        // Cmd/Ctrl+R refreshes the page's wallet data; reloading the window stays on Shift.
        command('Refresh', 'refresh', 'CmdOrCtrl+R'),
        command('Toggle sidebar', 'toggle-sidebar', 'CmdOrCtrl+B'),
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Go',
      submenu: [
        command('Wallet', 'go-wallet', 'CmdOrCtrl+1'),
        command('Payments', 'go-payments', 'CmdOrCtrl+2'),
        command('Messages', 'go-messages', 'CmdOrCtrl+3'),
        command('Contacts', 'go-contacts', 'CmdOrCtrl+4'),
        command('Activity', 'go-activity', 'CmdOrCtrl+5'),
        command('Apps', 'go-apps', 'CmdOrCtrl+6'),
        command('Collectibles', 'go-collectibles', 'CmdOrCtrl+7'),
        command('Settings', 'go-settings', 'CmdOrCtrl+8')
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac
          ? [
              { type: 'separator' as const },
              { role: 'front' as const },
              { type: 'separator' as const },
              { role: 'window' as const }
            ]
          : [
              { role: 'close' as const }
            ])
      ]
    },
    {
      label: 'Help',
      submenu: [
        command('Keyboard shortcuts', 'shortcuts', 'CmdOrCtrl+/'),
        { type: 'separator' },
        {
          label: 'BSV Browser on GitHub',
          click: async () => {
            await shell.openExternal('https://github.com/bsv-blockchain/bsv-desktop');
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
