import { useEffect, useMemo, useState } from 'react'
import Avatar from 'boring-avatars'
import { Box, Typography } from '@mui/material'

import { defaultProfileColor, profileAvatarPalette } from '../services/walletColors'
import { iconFailed, rememberIconFailure } from '../utils/iconFailures'

const bare = (value = '') => value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/\/+$/, '')

/**
 * An app's icon: the listing's icon, else the site's own favicon (from `domain`), else a tile in
 * the style of the wallet profiles' pictures: a marble in one of the profile colours (picked from
 * the app's name, so an app always gets the same one) with its first letter in white on top. The
 * tile also shows while an image loads. Decorative: the name is always shown next to it.
 */
export default function AppTile({ name, icon, domain, size = 44 }: { name: string; icon?: string; domain?: string; size?: number }) {
  const sources = useMemo(() => {
    const host = bare(domain).split('/')[0]
    const favicon = host && /^[a-z0-9.-]+(:\d+)?$/.test(host) ? `https://${host}/favicon.ico` : ''
    // One that failed lately (a site without a favicon) isn't asked for again: the tile shows instead.
    return [icon, favicon].filter((source, index, all): source is string => !!source && all.indexOf(source) === index && !iconFailed(source))
  }, [icon, domain])
  const [attempt, setAttempt] = useState(0)
  const [loaded, setLoaded] = useState(false)
  useEffect(() => { setAttempt(0); setLoaded(false) }, [sources])
  const src = sources[attempt]
  const seed = bare(name) || bare(domain) || 'app'
  const palette = useMemo(() => profileAvatarPalette(defaultProfileColor(seed)), [seed])
  return <Box aria-hidden="true" sx={{ position: 'relative', width: size, height: size, flexShrink: 0, borderRadius: `${Math.round(size * 0.23)}px`, overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
    <Box sx={{ position: 'absolute', inset: 0, display: 'flex', '& svg': { width: '100%', height: '100%' } }}>
      <Avatar name={seed} variant="marble" size={size} square title={false} colors={palette} />
    </Box>
    <Typography component="span" sx={{ position: 'relative', fontSize: Math.round(size * 0.44), fontWeight: 700, color: '#fff', lineHeight: 1, textShadow: '0 1px 2px rgba(0,0,0,0.35), 0 2px 8px rgba(0,0,0,0.25)' }}>{(bare(name)[0] ?? '?').toUpperCase()}</Typography>
    {src && <Box component="img" key={src} src={src} onLoad={() => setLoaded(true)} onError={() => { rememberIconFailure(src); setLoaded(false); setAttempt(current => current + 1) }} alt=""
      sx={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: loaded ? 1 : 0, transition: 'opacity 150ms ease', bgcolor: theme => theme.tokens.surfaceSunken /* a transparent icon doesn't show the tile through */ }} />}
  </Box>
}
