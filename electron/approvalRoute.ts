/**
 * Where an app's request is answered: in the popup by the tray icon ('panel', approvalPanel.ts) or
 * in the bottom sheet in the app's window ('sheet', as before). Kept free of Electron so it can be
 * tested.
 *
 * The sheet when: the setting is off; the request needs typing (a password, a recovery key);
 * the app's window is already in front; or the desktop can't place a popup (Wayland ignores
 * window positions, so the popup could land anywhere).
 */

export type ApprovalRoute = 'sheet' | 'panel'

/** 'permission' = approve or deny; 'typing' = needs the keyboard (password, recovery key, payment check) */
export type ApprovalKind = 'permission' | 'typing'

export interface ApprovalRouteInput {
  /** Settings → This computer → "Show requests by the menu bar / tray icon" */
  enabled: boolean
  wayland: boolean
  kind: ApprovalKind
  /** the app's window, now */
  window: { exists: boolean; visible: boolean; focused: boolean; minimized: boolean }
}

export function routeApproval (input: ApprovalRouteInput): ApprovalRoute {
  if (!input.enabled || input.wayland || input.kind !== 'permission') return 'sheet'
  const win = input.window
  if (!win.exists) return 'sheet'
  if (win.visible && win.focused && !win.minimized) return 'sheet'
  return 'panel'
}

/** A Linux Wayland session, where windows can't place themselves. */
export function isWaylandSession (platform: NodeJS.Platform, env: Record<string, string | undefined>): boolean {
  if (platform !== 'linux') return false
  return env.XDG_SESSION_TYPE === 'wayland' || !!env.WAYLAND_DISPLAY
}
