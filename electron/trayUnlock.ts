/**
 * Unlock with Touch ID from the tray menu, without opening the lock screen first.
 *
 * Main runs the same biometric unlock the lock screen asks for (vault.unlockWithBiometrics: the
 * same rate limit and failure count), then tells the page with `vault:unlocked-externally`;
 * VaultGate then finishes exactly as after its own Touch ID button (reads the secrets, opens the
 * wallet). The event goes before the window shows, so the lock screen doesn't open its own
 * Touch ID prompt on focus.
 *
 * macOS only: Windows Hello and Linux biometrics aren't wired (biometric.ts).
 */
import type { BrowserWindow } from 'electron';

export const UNLOCKED_EXTERNALLY_CHANNEL = 'vault:unlocked-externally';

type VaultResult = { ok: true } | { ok: false; error: string };

export interface TrayUnlockDeps {
  platform: NodeJS.Platform;
  hasVaultFile: () => boolean;
  isUnlocked: () => boolean;
  /** the vault has a biometric wrap ('se' among its unlock methods) */
  biometricsEnrolled: () => boolean;
  biometricsAvailable: () => boolean;
  unlockWithBiometrics: () => Promise<VaultResult>;
  /** shows the window (from the tray, or Dock-hidden) and returns it */
  showWindow: () => BrowserWindow | null;
  getWindow: () => BrowserWindow | null;
}

/** One biometric unlock at a time, whoever asks (the lock screen or the tray): a second caller joins the first. */
let inFlight: Promise<VaultResult> | null = null;
export function sharedBiometricUnlock(unlock: () => Promise<VaultResult>): Promise<VaultResult> {
  if (!inFlight) {
    inFlight = unlock().finally(() => { inFlight = null; });
  }
  return inFlight;
}

export function createTrayUnlock(deps: TrayUnlockDeps) {
  const can = (): boolean => {
    try {
      return deps.platform === 'darwin'
        && deps.hasVaultFile()
        && !deps.isUnlocked()
        && deps.biometricsEnrolled()
        && deps.biometricsAvailable();
    } catch (error) {
      console.warn('[tray-unlock] check failed:', error);
      return false;
    }
  };

  /** `show: false` leaves the window where it is (the approval popup unlocks for a waiting request). */
  const unlock = async ({ show = true }: { show?: boolean } = {}): Promise<boolean> => {
    if (!can()) return false;
    const result = await sharedBiometricUnlock(deps.unlockWithBiometrics);
    if (!result.ok) {
      // Cancelled, didn't match or rate-limited (counted like on the lock screen). The window stays
      // as it was: after a cancel the person didn't ask for it; the tray can offer Open.
      if ('error' in result) console.log('[tray-unlock] not unlocked:', result.error);
      return false;
    }
    // Tell the page first (see above), then bring the window up.
    const win = deps.getWindow();
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(UNLOCKED_EXTERNALLY_CHANNEL);
    if (show) deps.showWindow();
    return true;
  };

  return { canUnlockFromTray: async () => can(), unlockFromTray: () => unlock(), unlockInBackground: () => unlock({ show: false }) };
}

let configured: Promise<ReturnType<typeof createTrayUnlock> | null> = Promise.resolve(null);

/** The real wiring (main.ts calls it at startup); the vault and tray are loaded lazily. */
export function configureTrayUnlock(options: { getMainWindow: () => BrowserWindow | null }): void {
  configured = Promise.all([import('./vault.js'), import('./biometric.js'), import('./tray.js')]).then(([vault, biometric, tray]) => createTrayUnlock({
    platform: process.platform,
    hasVaultFile: vault.hasVaultFile,
    isUnlocked: vault.isUnlocked,
    biometricsEnrolled: () => vault.status().methods.includes('se'),
    biometricsAvailable: biometric.biometricsAvailable,
    unlockWithBiometrics: () => vault.unlockWithBiometrics(),
    showWindow: () => tray.showMainWindow(),
    getWindow: options.getMainWindow,
  })).catch((error) => {
    console.error('[tray-unlock] setup failed:', error);
    return null;
  });
}

/** macOS, a vault that's locked, Touch ID set up and usable now. False before main.ts configured it. */
export async function canUnlockFromTray(): Promise<boolean> {
  const unlocker = await configured;
  return unlocker ? unlocker.canUnlockFromTray() : false;
}

/** Touch ID, then the wallet opens as if unlocked on the lock screen. False when not possible, cancelled or failed. */
export async function unlockFromTray(): Promise<boolean> {
  const unlocker = await configured;
  return unlocker ? unlocker.unlockFromTray() : false;
}

/** Touch ID, then the wallet opens without bringing its window forward (the approval popup). */
export async function unlockInBackground(): Promise<boolean> {
  const unlocker = await configured;
  return unlocker ? unlocker.unlockInBackground() : false;
}
