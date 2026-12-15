/**
 * Something on this screen couldn't load: the error picture, what didn't load, and Try again,
 * which re-runs the load. For whole regions that would otherwise be empty; inline field errors
 * and toasts stay as they are. The message is announced when it appears.
 */
import type { ElementType } from 'react'
import { Box } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../components/art/EmptyState'
import { ErrorArt } from '../../components/art/ErrorArt'

export default function LoadFailed({ title, body, onRetry, compact = false, headingComponent = 'h3' }: {
  title: string
  body?: string
  onRetry: () => void
  compact?: boolean
  headingComponent?: ElementType
}) {
  const { t } = useTranslation()
  return (
    <Box role="alert">
      <EmptyState art={<ErrorArt scale={compact ? 0.75 : undefined} />} compact={compact} headingComponent={headingComponent} title={title} body={body} action={{ label: t('try_again'), onClick: onRetry }} />
    </Box>
  )
}
