import { Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { ShortcutKeys } from '../../../components/shell/Kbd'

/**
 * Raycast's footer: what the keyboard does on a focused app. Visual only; the cards carry
 * aria-keyshortcuts and every action has a button.
 */
export default function KeyHints({ canManage }: { canManage: boolean }) {
  const { t } = useTranslation()
  const hints = [
    { keys: 'enter', label: t('apps_menu_open') },
    ...(canManage ? [{ keys: 'mod+enter', label: t('apps_menu_manage') }, { keys: 'mod+shift+P', label: t('apps_v2_hint_pin') }] : []),
    { keys: 'mod+K', label: t('apps_v2_hint_actions') },
  ]
  return <Stack direction="row" aria-hidden="true" flexWrap="wrap" columnGap={2.5} rowGap={1} sx={{ mt: 3, display: { xs: 'none', md: 'flex' } }}>
    {hints.map(hint => <Stack key={hint.keys} direction="row" alignItems="center" gap={0.75}>
      <ShortcutKeys shortcut={hint.keys} />
      <Typography variant="caption" color="text.secondary">{hint.label}</Typography>
    </Stack>)}
  </Stack>
}
