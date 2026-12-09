/**
 * While a copy code is up: the computer may ask, the first time, to let BSV Browser find devices
 * on the network (macOS Local Network) or accept connections (macOS firewall, Windows Defender).
 * One line, said before it happens, so the answer is Allow and the copy can work.
 */
import { Stack, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { InformationCircleOutlineIcon } from '../icons'

const OS = typeof navigator === 'undefined' ? 'other' : /Mac/i.test(navigator.platform) ? 'mac' : /Win/i.test(navigator.platform) ? 'windows' : 'other'

export default function OsPromptHint () {
  const { t } = useTranslation()
  if (OS === 'other') return null
  return (
    <Stack direction="row" gap={1} alignItems="flex-start" sx={{ color: 'text.secondary' }}>
      <InformationCircleOutlineIcon aria-hidden sx={{ fontSize: 18, mt: '1px', flexShrink: 0 }} />
      <Typography variant="body2" color="inherit">{t(OS === 'mac' ? 'copy_os_prompt_mac' : 'copy_os_prompt_windows')}</Typography>
    </Stack>
  )
}
