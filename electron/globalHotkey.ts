/**
 * A keyboard shortcut that opens the tray menu from any app (like 1Password Quick Access or
 * Raycast). Off by default: any default would clash with something on someone's computer.
 *
 * The choices avoid the well-known ones: ⌘Space (Spotlight), ⌥Space (Raycast, Alfred), ⇧⌘Space
 * (1Password Quick Access), ⌃Space (input sources). On Windows and Linux Ctrl+Alt is AltGr on
 * many European keyboards (Ctrl+Alt+W can type a character), so those use Ctrl+Shift+Alt, or
 * Win/Super+Shift. If another app already has the chosen keys, `globalShortcut.register` returns
 * false: the old shortcut stays and Settings says why.
 *
 * Saved under `globalHotkey` in the tray settings file (userData/tray-settings.json), read and
 * merged on every write so the tray's own keys stay.
 */
import fs from 'fs';
import type { BrowserWindow, GlobalShortcut, IpcMain, IpcMainInvokeEvent } from 'electron';

export type HotkeyId = 'off' | 'letter-b' | 'letter-w' | 'extra-b';
export const HOTKEY_IDS: readonly HotkeyId[] = ['off', 'letter-b', 'letter-w', 'extra-b'];
export const SETTINGS_KEY = 'globalHotkey';

export interface HotkeyChoice { id: HotkeyId; accelerator: string | null; label: string }
export interface HotkeyState {
  choice: HotkeyId;
  choices: HotkeyChoice[];
  /** 'taken': the saved or chosen shortcut couldn't be registered (another app has it) */
  error: 'taken' | null;
}
export type HotkeySetResult = HotkeyState & { ok: boolean };

/** The accelerator and how it's written on this platform. */
export function hotkeyChoices(platform: NodeJS.Platform): HotkeyChoice[] {
  if (platform === 'darwin') {
    return [
      { id: 'off', accelerator: null, label: '' },
      { id: 'letter-b', accelerator: 'Control+Alt+B', label: '⌃⌥B' },
      { id: 'letter-w', accelerator: 'Control+Alt+W', label: '⌃⌥W' },
      { id: 'extra-b', accelerator: 'Control+Shift+Command+B', label: '⇧⌃⌘B' },
    ];
  }
  const superName = platform === 'win32' ? 'Win' : 'Super';
  return [
    { id: 'off', accelerator: null, label: '' },
    { id: 'letter-b', accelerator: 'Control+Shift+Alt+B', label: 'Ctrl+Shift+Alt+B' },
    { id: 'letter-w', accelerator: 'Control+Shift+Alt+W', label: 'Ctrl+Shift+Alt+W' },
    { id: 'extra-b', accelerator: 'Super+Shift+B', label: `${superName}+Shift+B` },
  ];
}

export function isHotkeyId(value: unknown): value is HotkeyId {
  return typeof value === 'string' && (HOTKEY_IDS as readonly string[]).includes(value);
}

export interface HotkeyDeps {
  platform: NodeJS.Platform;
  globalShortcut: Pick<GlobalShortcut, 'register' | 'unregister'>;
  settingsFile: string;
  onTrigger: () => void;
}

function readFileSettings(file: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function createHotkeyController(deps: HotkeyDeps) {
  const choices = hotkeyChoices(deps.platform);
  const acceleratorOf = (id: HotkeyId) => choices.find(choice => choice.id === id)?.accelerator ?? null;
  let choice: HotkeyId = 'off';
  /** the accelerator registered now, if any */
  let registered: string | null = null;
  let error: HotkeyState['error'] = null;

  const trigger = () => {
    try { deps.onTrigger(); } catch (err) { console.warn('[hotkey] could not open the menu:', err); }
  };

  const tryRegister = (accelerator: string): boolean => {
    try { return deps.globalShortcut.register(accelerator, trigger) === true; } catch (err) {
      console.warn('[hotkey] register failed:', err);
      return false;
    }
  };

  const release = () => {
    if (!registered) return;
    try { deps.globalShortcut.unregister(registered); } catch { /* already gone */ }
    registered = null;
  };

  const save = (id: HotkeyId) => {
    const current = readFileSettings(deps.settingsFile);
    try { fs.writeFileSync(deps.settingsFile, JSON.stringify({ ...current, [SETTINGS_KEY]: id })); } catch (err) {
      console.warn('[hotkey] could not save the shortcut:', err);
    }
  };

  const state = (): HotkeyState => ({ choice, choices, error });

  return {
    /** At startup: register the saved choice. A failure keeps the choice but marks it taken. */
    start(): HotkeyState {
      const saved = readFileSettings(deps.settingsFile)[SETTINGS_KEY];
      choice = isHotkeyId(saved) ? saved : 'off';
      const accelerator = acceleratorOf(choice);
      error = null;
      if (accelerator) {
        if (tryRegister(accelerator)) registered = accelerator;
        else { error = 'taken'; console.warn(`[hotkey] ${accelerator} is taken by another app`); }
      }
      return state();
    },
    get: state,
    set(next: HotkeyId): HotkeySetResult {
      const accelerator = acceleratorOf(next);
      if (next === choice && (registered === accelerator)) return { ...state(), ok: true };
      const previous = registered;
      release();
      if (accelerator && !tryRegister(accelerator)) {
        // Taken: put the old one back, keep the old choice.
        if (previous && tryRegister(previous)) registered = previous;
        error = 'taken';
        return { ...state(), ok: false };
      }
      registered = accelerator;
      choice = next;
      error = null;
      save(next);
      return { ...state(), ok: true };
    },
    /** On quit. */
    stop(): void { release(); },
  };
}

type Controller = ReturnType<typeof createHotkeyController>;

function fromMainWindow(event: IpcMainInvokeEvent, getMainWindow: () => BrowserWindow | null): boolean {
  const win = getMainWindow();
  return !!win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame;
}

/** `hotkey:get` and `hotkey:set` for Settings → This computer. */
export function registerHotkeyIpc(options: { ipcMain: Pick<IpcMain, 'handle'>; controller: Controller; getMainWindow: () => BrowserWindow | null }): void {
  const { ipcMain, controller, getMainWindow } = options;
  ipcMain.handle('hotkey:get', (event) => {
    if (!fromMainWindow(event, getMainWindow)) throw new Error('Untrusted hotkey caller');
    return controller.get();
  });
  ipcMain.handle('hotkey:set', (event, next: unknown) => {
    if (!fromMainWindow(event, getMainWindow)) throw new Error('Untrusted hotkey caller');
    if (!isHotkeyId(next)) throw new Error('Unknown shortcut');
    return controller.set(next);
  });
}
