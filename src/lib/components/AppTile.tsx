import { useEffect, useState } from 'react'
import { Box, Typography } from '@mui/material'

const bare = (value = '') => value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

/** An app's icon, or its first letter while the icon loads or when it fails. Decorative: the name is always shown next to it. */
export default function AppTile({ name, icon, size = 44 }: { name: string; icon?: string; size?: number }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [icon])
  return <Box aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0, borderRadius: '10px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: theme => theme.tokens.surfaceSunken }}>
    <Typography component="span" sx={{ fontSize: '1.125rem', fontWeight: 700, color: 'text.secondary', lineHeight: 1 }}>{(bare(name)[0] ?? '?').toUpperCase()}</Typography>
    {icon && !failed && <Box component="img" src={icon} onError={() => setFailed(true)} alt="" sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', bgcolor: theme => theme.tokens.surfaceSunken /* a transparent icon doesn't show the letter through */ }} />}
  </Box>
}
