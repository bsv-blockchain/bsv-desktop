/**
 * The macOS window chrome: the app window has no title bar there (electron/main.ts), so the
 * traffic lights sit in the sidebar's top-left corner, like Raycast. The page keeps that corner
 * clear and marks where the window can be dragged. Elsewhere (Windows, Linux, a plain browser)
 * the normal title bar stays and none of this applies.
 */
import { isMacPlatform } from './shortcuts'

/** Running in the desktop app on macOS, with the hidden title bar. */
export const macWindowChrome: boolean = typeof window !== 'undefined' && !!(window as unknown as { electronAPI?: unknown }).electronAPI && isMacPlatform()

/** Room kept clear above the sidebar's content for the traffic lights. */
export const TRAFFIC_LIGHT_INSET = 52

/** Drag the window from here; the controls inside stay clickable. */
export const dragRegion = macWindowChrome
  ? { WebkitAppRegion: 'drag', '& button, & a, & input, & textarea, & select, & [role="button"], & [role="tab"], & [tabindex]': { WebkitAppRegion: 'no-drag' } } as const
  : {}
