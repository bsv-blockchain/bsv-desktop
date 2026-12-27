import { isIdentifier } from './sigil/identityDisplay'
import { useEffect, useState } from 'react'
import Avatar from 'boring-avatars'
import SigilFace from './sigil/SigilFace'
import { Box, type SxProps, type Theme } from '@mui/material'
import { WALLET_COLOR_CHANGED_EVENT, profileAvatarPalette, readLastOpenProfileColor, readProfileColor, type ProfileColorId } from '../services/walletColors'

/**
 * The profile's colour (services/walletColors.ts), following changes made in Wallet settings.
 * Without a key (the lock screen knows only the name), the colour of the last open profile when the
 * name is its name; otherwise null.
 */
export function useProfileColor(identityKey?: string | null, name?: string | null): ProfileColorId | null {
  const read = () => identityKey ? readProfileColor(identityKey) : (readLastOpenProfileColor(name) || null)
  const [color, setColor] = useState<ProfileColorId | null>(read)
  useEffect(() => {
    setColor(read())
    const changed = () => setColor(read())
    window.addEventListener(WALLET_COLOR_CHANGED_EVENT, changed)
    return () => window.removeEventListener(WALLET_COLOR_CHANGED_EVENT, changed)
  }, [identityKey, name]) // eslint-disable-line react-hooks/exhaustive-deps
  return color
}

// When the lock screen has only a name, keep its existing marble fallback.
export default function WalletAvatar({ name, identityKey, size = 32, sx }: { name: string; identityKey?: string | null; size?: number; sx?: SxProps<Theme> }) {
  const color = useProfileColor(identityKey, name)
  if (identityKey && isIdentifier(identityKey)) return <Box component="span" sx={[{ display: 'inline-flex', flexShrink: 0 }, ...(Array.isArray(sx) ? sx : [sx])]}>
    <SigilFace recipient={identityKey} kind="identity" size={size} />
  </Box>
  return <Box component="span" aria-hidden="true" sx={[{ display: 'inline-flex', width: size, height: size, flexShrink: 0, borderRadius: '50%', overflow: 'hidden' }, ...(Array.isArray(sx) ? sx : [sx])]}>
    <Avatar name={name || 'Wallet'} variant="marble" size={size} title={false} {...(color ? { colors: profileAvatarPalette(color) } : {})} />
  </Box>
}
