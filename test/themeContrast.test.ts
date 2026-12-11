import { describe, expect, it } from 'vitest'
import { colorTokens, type ColorTokens } from '../src/lib/components/themeTokens'

type RGBA = [number, number, number, number]

function parse(color: string): RGBA {
  const hex = color.match(/^#([0-9a-f]{6})$/i)
  if (hex) {
    const n = parseInt(hex[1], 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1]
  }
  const rgba = color.match(/^rgba?\(([^)]+)\)$/)
  if (rgba) {
    const [r, g, b, a = '1'] = rgba[1].split(',').map(s => s.trim())
    return [Number(r), Number(g), Number(b), Number(a)]
  }
  throw new Error(`Unparsed colour ${color}`)
}

/** Composites a possibly translucent colour over an opaque one. */
function over(top: string, bottom: string): RGBA {
  const [r, g, b, a] = parse(top)
  const [R, G, B] = parse(bottom)
  return [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1]
}

function luminance([r, g, b]: RGBA): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrast(fg: string, bg: string): number {
  const a = luminance(over(fg, bg))
  const b = luminance(parse(bg))
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const surfaces: (keyof ColorTokens)[] = ['canvasBase', 'surfaceRaised', 'backgroundElevated']

describe.each(['light', 'dark'] as const)('%s palette', mode => {
  const t = colorTokens[mode]

  it('filled buttons are readable (4.5:1)', () => {
    expect(contrast(t.textOnAccent, t.accent)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['textPrimary', 'textSecondary', 'textTertiary', 'success', 'successAmount', 'error', 'warning', 'info'] as const)(
    '%s text passes 4.5:1 on every surface',
    ink => {
      for (const s of surfaces) expect(contrast(t[ink], t[s]), `${ink} on ${s}`).toBeGreaterThanOrEqual(4.5)
    }
  )

  // The sidebar only carries text and icons (the waiting badge is a filled pill), so it is held
  // to the text inks; status colours are never drawn on it.
  it.each(['textPrimary', 'textSecondary', 'textTertiary'] as const)('%s text passes 4.5:1 on the sidebar', ink => {
    expect(contrast(t[ink], t.sidebar)).toBeGreaterThanOrEqual(4.5)
  })

  it.each(['focusRing', 'controlBorder'] as const)('%s passes 3:1 on every surface (1.4.11)', ui => {
    for (const s of surfaces) expect(contrast(t[ui], t[s]), `${ui} on ${s}`).toBeGreaterThanOrEqual(3)
  })
})
