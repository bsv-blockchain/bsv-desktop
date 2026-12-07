import Avatar from 'boring-avatars'
import { Box, type SxProps, type Theme } from '@mui/material'

/**
 * A wallet profile's picture: a Boring Avatars "marble", drawn from the profile's name so the same
 * profile looks the same everywhere (sidebar, profiles sheet, Settings, lock screen). Decorative:
 * the name is always written beside it.
 */
export default function WalletAvatar({ name, size = 32, sx }: { name: string; size?: number; sx?: SxProps<Theme> }) {
  return <Box component="span" aria-hidden="true" sx={[{ display: 'inline-flex', width: size, height: size, flexShrink: 0, borderRadius: '50%', overflow: 'hidden' }, ...(Array.isArray(sx) ? sx : [sx])]}>
    <Avatar name={name || 'Wallet'} variant="marble" size={size} title={false} />
  </Box>
}
