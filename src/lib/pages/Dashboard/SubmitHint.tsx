/**
 * The quiet "⌘↵" (or "Ctrl+↵") a form's primary button shows when Cmd/Ctrl+Enter submits it.
 * Hidden from screen readers: the button says it with `aria-keyshortcuts={submitKeyShortcuts()}`.
 * Never on a button that pays or grants a permission.
 */
import { Box } from '@mui/material'
import { isMacPlatform } from '../../components/shell/shortcuts'

/** The aria-keyshortcuts value for the platform's submit shortcut. */
export const submitKeyShortcuts = (mac = isMacPlatform()) => (mac ? 'Meta+Enter' : 'Control+Enter')

export default function SubmitHint({ mac = isMacPlatform() }: { mac?: boolean }) {
  return <Box component="kbd" aria-hidden="true" sx={{ ml: 1, fontFamily: 'inherit', typography: 'caption', fontWeight: 500, lineHeight: 1, opacity: 0.7, whiteSpace: 'nowrap' }}>{mac ? '⌘↵' : 'Ctrl+↵'}</Box>
}
