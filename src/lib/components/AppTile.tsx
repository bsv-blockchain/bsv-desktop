import { useEffect, useMemo, useState } from 'react'
import { Box, Typography } from '@mui/material'

const bare = (value = '') => value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

/**
 * An app's icon: the listing's icon, else the site's own favicon (from `domain`), else its first
 * letter (also shown while an image loads). Decorative: the name is always shown next to it.
 */
export default function AppTile({ name, icon, domain, size = 44 }: { name: string; icon?: string; domain?: string; size?: number }) {
  const sources = useMemo(() => {
    const host = bare(domain).split('/')[0]
    const favicon = host && /^[a-z0-9.-]+(:\d+)?$/.test(host) ? `https://${host}/favicon.ico` : ''
    return [icon, favicon].filter((source, index, all): source is string => !!source && all.indexOf(source) === index)
  }, [icon, domain])
  const [attempt, setAttempt] = useState(0)
  useEffect(() => setAttempt(0), [sources])
  const src = sources[attempt]
  return <Box aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0, borderRadius: '10px', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center', bgcolor: theme => theme.tokens.surfaceSunken }}>
    <Typography component="span" sx={{ fontSize: '1.125rem', fontWeight: 700, color: 'text.secondary', lineHeight: 1 }}>{(bare(name)[0] ?? '?').toUpperCase()}</Typography>
    {src && <Box component="img" key={src} src={src} onError={() => setAttempt(current => current + 1)} alt="" sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', bgcolor: theme => theme.tokens.surfaceSunken /* a transparent icon doesn't show the letter through */ }} />}
  </Box>
}
