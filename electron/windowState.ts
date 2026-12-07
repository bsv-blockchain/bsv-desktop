/**
 * Remembers the main window's size, position and maximised state between launches, in
 * <userData>/window-state.json.
 *
 * On launch the saved bounds are checked against the displays now attached: if the window
 * would land off screen (its monitor was unplugged, or the resolution changed), it is moved
 * onto the primary display and shrunk to fit. Saves are debounced while the window moves or
 * resizes, and written once more when it closes. The pure parts (parse, clamp) are tested
 * in test/windowState.test.ts.
 */
import fs from 'fs';
import path from 'path';
import type { BrowserWindow } from 'electron';

export interface Rect { x: number; y: number; width: number; height: number }
export interface WindowState { x?: number; y?: number; width: number; height: number; maximized: boolean }

export const DEFAULT_SIZE = { width: 1200, height: 800 };
/** Below this the dashboard's layout stops working well (the compact layout starts at 900px). */
export const MIN_SIZE = { width: 760, height: 560 };
export const WINDOW_STATE_FILE = 'window-state.json';
/** How much of the window must sit on a display to count as visible (enough to grab its title bar). */
const MIN_VISIBLE = { width: 120, height: 60 };

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** A saved state, or null if it's missing or malformed. */
export function parseWindowState(raw: unknown): WindowState | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  if (!finite(value.width) || !finite(value.height) || value.width <= 0 || value.height <= 0) return null;
  const state: WindowState = { width: Math.round(value.width), height: Math.round(value.height), maximized: value.maximized === true };
  if (finite(value.x) && finite(value.y)) { state.x = Math.round(value.x); state.y = Math.round(value.y); }
  return state;
}

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)),
  };
}

/**
 * The bounds to open with: the saved ones if enough of the window is on a display now attached
 * (sized to fit that display), otherwise centred on the primary display. No saved state gives
 * the default size, centred (x and y left out, so the OS places it).
 */
export function resolveWindowState(saved: WindowState | null, workAreas: Rect[], primary: Rect): WindowState {
  const fit = (size: { width: number; height: number }, area: Rect) => ({
    width: Math.max(Math.min(MIN_SIZE.width, area.width), Math.min(size.width, area.width)),
    height: Math.max(Math.min(MIN_SIZE.height, area.height), Math.min(size.height, area.height)),
  });
  if (!saved) {
    const size = fit(DEFAULT_SIZE, primary);
    return { ...size, maximized: false };
  }
  const maximized = saved.maximized;
  if (saved.x !== undefined && saved.y !== undefined) {
    const rect: Rect = { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
    // The display holding most of the window, if any holds enough of it.
    const home = workAreas
      .map(area => ({ area, seen: overlap(rect, area) }))
      .filter(({ seen }) => seen.width >= Math.min(MIN_VISIBLE.width, rect.width) && seen.height >= Math.min(MIN_VISIBLE.height, rect.height))
      .sort((a, b) => b.seen.width * b.seen.height - a.seen.width * a.seen.height)[0]?.area;
    // The title bar must be reachable: the top edge inside the display.
    if (home && rect.y >= home.y && rect.y < home.y + home.height) {
      const size = fit(saved, home);
      return {
        x: Math.min(Math.max(rect.x, home.x), home.x + home.width - size.width),
        y: Math.min(Math.max(rect.y, home.y), home.y + home.height - size.height),
        ...size,
        maximized,
      };
    }
  }
  const size = fit(saved, primary);
  return {
    x: Math.round(primary.x + (primary.width - size.width) / 2),
    y: Math.round(primary.y + (primary.height - size.height) / 2),
    ...size,
    maximized,
  };
}

export function loadWindowState(file: string): WindowState | null {
  try {
    return parseWindowState(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

function writeWindowState(file: string, state: WindowState): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(state));
    fs.renameSync(temp, file);
  } catch (error) {
    console.warn('Could not save the window state:', error);
  }
}

/** Saves the window's state as it changes (debounced) and when it closes. */
export function trackWindowState(win: BrowserWindow, file: string, debounceMs = 500): void {
  let timer: NodeJS.Timeout | null = null;
  const snapshot = (): WindowState | null => {
    if (win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return null;
    // The restored bounds, so un-maximising next time returns to them.
    const bounds = win.getNormalBounds();
    return { ...bounds, maximized: win.isMaximized() };
  };
  const save = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    const state = snapshot();
    if (state) writeWindowState(file, state);
  };
  const schedule = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, debounceMs);
  };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize'] as const) win.on(event as 'resize', schedule);
  win.on('close', save);
  win.on('closed', () => { if (timer) clearTimeout(timer); timer = null; });
}
