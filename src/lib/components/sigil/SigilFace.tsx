import { useState } from 'react'
import { Box, useTheme } from '@mui/material'
import Sigil from './Sigil'
import { counterpartyHue, sigilPalette, sigilPointOf } from './sigilModel'

/**
 * Someone's face when there is no photo: the generative sigil for their identity key or address,
 * in a rounded square with a hairline ring (as Activity's rows). `photo` wins when it loads; one that won't load falls back to the sigil. Decorative.
 */
export default function SigilFace({ recipient, kind, size = 40, photo }: { recipient: string; kind: 'identity' | 'address'; size?: number; photo?: string }) {
  const theme = useTheme()
  const [failed, setFailed] = useState<string | undefined>()
  const dark = theme.palette.mode === 'dark'
  const ring = `0 0 0 1px ${dark ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)'}`
  if (photo && failed !== photo) return <Box component="img" src={photo} alt="" aria-hidden="true" onError={() => setFailed(photo)} sx={{ width: size, height: size, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, boxShadow: ring }} />
  const cp = { kind: kind === 'identity' ? 'identityKey' as const : 'address' as const, value: kind === 'identity' ? recipient.toLowerCase() : recipient }
  const palette = sigilPalette(counterpartyHue(cp), dark)
  return <Box aria-hidden="true" sx={{ width: size, height: size, borderRadius: kind === 'identity' ? `${size * 0.2}px` : '50%', overflow: 'hidden', flexShrink: 0, bgcolor: palette.background, boxShadow: ring }}>
    <Sigil point={sigilPointOf(cp)} size={size} foreground={palette.foreground} background={palette.background} />
  </Box>
}
