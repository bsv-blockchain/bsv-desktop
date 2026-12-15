/**
 * The device's own permission settings, opened from the app where a permission is missing:
 * Local Network and the firewall (copying with a phone), the camera (the QR scanner),
 * notifications. Only these panes, by name: the page can't open an arbitrary URL through here.
 * Also the camera's access state, so the scanner can explain before or after macOS/Windows asks.
 */
import os from 'node:os';
import { shell, systemPreferences, type IpcMain, type IpcMainInvokeEvent } from 'electron';

export type SettingsPane = 'local-network' | 'firewall' | 'camera' | 'notifications';

/** macOS 13 (Ventura, Darwin 22) moved the firewall into Network settings. */
const macVentura = (): boolean => Number(os.release().split('.')[0]) >= 22;

export function settingsUrl (pane: SettingsPane, platform: NodeJS.Platform = process.platform): string | null {
  if (platform === 'darwin') {
    switch (pane) {
      case 'local-network': return 'x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork';
      case 'camera': return 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera';
      case 'notifications': return 'x-apple.systempreferences:com.apple.preference.notifications';
      case 'firewall': return macVentura() ? 'x-apple.systempreferences:com.apple.Network-Settings.extension?Firewall' : 'x-apple.systempreferences:com.apple.preference.security?Firewall';
    }
  }
  if (platform === 'win32') {
    switch (pane) {
      case 'camera': return 'ms-settings:privacy-webcam';
      case 'notifications': return 'ms-settings:notifications';
      case 'local-network':
      case 'firewall': return 'windowsdefender://network';
    }
  }
  return null; // Linux: no standard settings app to point at
}

const PANES: readonly string[] = ['local-network', 'firewall', 'camera', 'notifications'];

export function registerSystemSettingsIpc (ipcMain: Pick<IpcMain, 'handle'>, isTrusted: (event: IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle('system:open-settings', async (event, pane: unknown) => {
    if (!isTrusted(event) || typeof pane !== 'string' || !PANES.includes(pane)) return false;
    const url = settingsUrl(pane as SettingsPane);
    if (!url) return false;
    try { await shell.openExternal(url); return true; } catch { return false; }
  });
  ipcMain.handle('system:camera-access', (event) => {
    if (!isTrusted(event)) return 'unknown';
    if (process.platform !== 'darwin' && process.platform !== 'win32') return 'unknown';
    try { return systemPreferences.getMediaAccessStatus('camera'); } catch { return 'unknown'; }
  });
}
