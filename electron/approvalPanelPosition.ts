/**
 * Where the approval popup goes (approvalPanel.ts), worked out without Electron so it can be
 * tested: next to the tray icon when its position is known, else in the corner where the
 * system's own notifications appear.
 *
 * - macOS: centred under the menu bar icon, just below the menu bar.
 * - Windows: against the taskbar, beside the icon (above it when the taskbar is at the bottom).
 * - Linux: below the icon when it sits in a top bar, above it in a bottom panel.
 * - No usable icon position (no tray, hidden behind the notch or in the Windows overflow, most
 *   Linux desktops): top right of the work area on macOS and Linux, bottom right on Windows.
 *
 * Always inside the display's work area, with a margin; taller content scrolls in the popup.
 */

export interface Rect { x: number; y: number; width: number; height: number }

export interface PanelPlacement {
  platform: NodeJS.Platform
  /** what the popup wants: its fixed width and its content's natural height */
  size: { width: number; height: number }
  /** the tray icon, as Tray.getBounds() reports it; null when there is none */
  tray: Rect | null
  /** the display the icon is on (or the one under the pointer when there is no icon) */
  display: { bounds: Rect; workArea: Rect }
}

/** space kept between the popup and the screen edge or taskbar */
export const PANEL_MARGIN = 12
/** space between the menu bar and the popup on macOS */
export const MENU_BAR_GAP = 6

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), Math.max(min, max))

/** A tray position worth using: has a size and lies on the display (macOS reports a hidden icon off screen or as zero). */
export function usableTrayBounds (tray: Rect | null, display: { bounds: Rect }): tray is Rect {
  if (!tray || !(tray.width > 0) || !(tray.height > 0)) return false
  const { bounds } = display
  const cx = tray.x + tray.width / 2
  const cy = tray.y + tray.height / 2
  return cx >= bounds.x && cx <= bounds.x + bounds.width && cy >= bounds.y && cy <= bounds.y + bounds.height
}

/**
 * Which edge the taskbar (or menu bar, or panel) takes, from what the work area leaves out of the
 * display; null when nothing is reserved (an auto-hiding taskbar).
 */
export function reservedEdge (display: { bounds: Rect; workArea: Rect }): 'top' | 'bottom' | 'left' | 'right' | null {
  const { bounds: b, workArea: w } = display
  const gaps = {
    top: w.y - b.y,
    bottom: (b.y + b.height) - (w.y + w.height),
    left: w.x - b.x,
    right: (b.x + b.width) - (w.x + w.width),
  }
  let best: keyof typeof gaps | null = null
  for (const edge of Object.keys(gaps) as (keyof typeof gaps)[]) {
    if (gaps[edge] > 0 && (best === null || gaps[edge] > gaps[best])) best = edge
  }
  return best
}

/** The popup's bounds on screen. */
export function panelBounds ({ platform, size, tray, display }: PanelPlacement): Rect {
  const wa = display.workArea
  const width = Math.min(Math.round(size.width), wa.width - PANEL_MARGIN * 2)
  const height = Math.max(1, Math.min(Math.round(size.height), wa.height - PANEL_MARGIN * 2))
  const minX = wa.x + PANEL_MARGIN
  const maxX = wa.x + wa.width - width - PANEL_MARGIN
  const minY = wa.y + PANEL_MARGIN
  const maxY = wa.y + wa.height - height - PANEL_MARGIN
  const at = (x: number, y: number): Rect => ({ x: Math.round(clamp(x, minX, maxX)), y: Math.round(clamp(y, minY, maxY)), width, height })

  if (!usableTrayBounds(tray, display)) {
    // Where notifications appear: bottom right on Windows, top right elsewhere.
    return platform === 'win32' ? at(maxX, maxY) : at(maxX, minY)
  }

  const centreX = tray.x + tray.width / 2 - width / 2
  const centreY = tray.y + tray.height / 2 - height / 2

  if (platform === 'darwin') {
    // Just under the menu bar, centred on the icon; clamp keeps it on screen near the edges.
    const y = Math.max(tray.y + tray.height, wa.y) + MENU_BAR_GAP
    return { ...at(centreX, y), y: Math.round(clamp(y, wa.y, maxY)) }
  }

  // Windows and Linux: against the bar the icon sits in.
  let edge = reservedEdge(display)
  if (!edge) {
    // An auto-hiding bar reserves nothing: go by which half of the screen the icon is in.
    const b = display.bounds
    edge = tray.y + tray.height / 2 > b.y + b.height / 2 ? 'bottom' : 'top'
  }
  switch (edge) {
    case 'top': return at(centreX, minY)
    case 'left': return at(minX, centreY)
    case 'right': return at(maxX, centreY)
    default: return at(centreX, maxY)
  }
}
