import { useMemo } from 'react'
import { Box } from '@mui/material'
// Only the `core` entry: the package root brings its own React renderer.
import sigil from '@urbit/sigil-js/core'

/**
 * An Urbit sigil for an @p name, drawn by sigil-js as an SVG string (its own markup, no input of
 * ours but the name and colours). A name it can't draw renders nothing rather than breaking a list.
 */
export default function Sigil({ point, size, foreground, background }: { point: string; size: number; foreground: string; background: string }) {
  const svg = useMemo(() => {
    try { return sigil({ point, size, foreground, background, detail: size < 48 ? 'none' : 'default', space: 'default' }) } catch { return null }
  }, [point, size, foreground, background])
  if (!svg) return null
  return <Box aria-hidden="true" sx={{ width: size, height: size, lineHeight: 0, '& svg': { width: size, height: size } }} dangerouslySetInnerHTML={{ __html: svg }} />
}
