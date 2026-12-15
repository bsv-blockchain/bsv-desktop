import { describe, it, expect } from 'vitest'
import { DEFAULT_SIZE, MIN_SIZE, parseWindowState, resolveWindowState, type Rect } from '../electron/windowState'

const primary: Rect = { x: 0, y: 25, width: 1440, height: 875 }
const right: Rect = { x: 1440, y: 0, width: 1920, height: 1080 }

describe('window state', () => {
  it('parses saved state and rejects bad data', () => {
    expect(parseWindowState({ x: 10.4, y: 20, width: 1000, height: 700, maximized: true })).toEqual({ x: 10, y: 20, width: 1000, height: 700, maximized: true })
    expect(parseWindowState({ width: 1000, height: 700 })).toEqual({ width: 1000, height: 700, maximized: false })
    expect(parseWindowState({ width: 'big', height: 700 })).toBeNull()
    expect(parseWindowState({ width: -1, height: 700 })).toBeNull()
    expect(parseWindowState(null)).toBeNull()
    expect(parseWindowState('x')).toBeNull()
  })

  it('opens at the default size the first time, placed by the OS', () => {
    expect(resolveWindowState(null, [primary], primary)).toEqual({ ...DEFAULT_SIZE, maximized: false })
  })

  it('restores bounds that are on a display', () => {
    const saved = { x: 1600, y: 100, width: 1100, height: 700, maximized: false }
    expect(resolveWindowState(saved, [primary, right], primary)).toEqual(saved)
  })

  it('keeps the maximised flag', () => {
    expect(resolveWindowState({ x: 50, y: 60, width: 1000, height: 700, maximized: true }, [primary], primary).maximized).toBe(true)
  })

  it('moves a window whose monitor is gone onto the primary display, centred', () => {
    const state = resolveWindowState({ x: 1600, y: 100, width: 1100, height: 700, maximized: false }, [primary], primary)
    expect(state).toEqual({ x: 170, y: 113, width: 1100, height: 700, maximized: false })
  })

  it('pulls a window hanging off the edge back on, and shrinks it to fit', () => {
    const state = resolveWindowState({ x: 1300, y: 30, width: 1000, height: 2000, maximized: false }, [primary], primary)
    expect(state.x! + state.width).toBeLessThanOrEqual(primary.x + primary.width)
    expect(state.height).toBe(primary.height)
    expect(state.y).toBe(primary.y)
  })

  it('recovers a window with its title bar above the screen', () => {
    const state = resolveWindowState({ x: 100, y: -400, width: 1000, height: 700, maximized: false }, [primary], primary)
    expect(state.y).toBeGreaterThanOrEqual(primary.y)
  })

  it('never goes below the minimum size (unless the display is smaller)', () => {
    const state = resolveWindowState({ x: 10, y: 30, width: 200, height: 100, maximized: false }, [primary], primary)
    expect(state.width).toBe(MIN_SIZE.width)
    expect(state.height).toBe(MIN_SIZE.height)
    const tiny: Rect = { x: 0, y: 0, width: 640, height: 480 }
    const small = resolveWindowState({ x: 0, y: 0, width: 1200, height: 800, maximized: false }, [tiny], tiny)
    expect(small).toMatchObject({ width: 640, height: 480 })
  })
})
