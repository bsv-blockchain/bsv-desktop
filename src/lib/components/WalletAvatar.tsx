import { useEffect, useState } from 'react'
import Avatar from 'boring-avatars'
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

/**
 * A wallet profile's picture: a Boring Avatars "marble" in the profile's colour, its pattern drawn
 * from the profile's name, so the same profile looks the same everywhere (sidebar, profiles sheet,
 * header, Home, Settings, lock screen). Pass `identityKey` where it's known. Decorative: the name is
 * always written beside it.
 */
export default function WalletAvatar({ name, identityKey, size = 32, sx }: { name: string; identityKey?: string | null; size?: number; sx?: SxProps<Theme> }) {
  const color = useProfileColor(identityKey, name)
  return <Box component="span" aria-hidden="true" sx={[{ display: 'inline-flex', width: size, height: size, flexShrink: 0, borderRadius: '50%', overflow: 'hidden' }, ...(Array.isArray(sx) ? sx : [sx])]}>
    <Avatar name={name || 'Wallet'} variant="marble" size={size} title={false} {...(color ? { colors: profileAvatarPalette(color) } : {})} />
  </Box>
}
