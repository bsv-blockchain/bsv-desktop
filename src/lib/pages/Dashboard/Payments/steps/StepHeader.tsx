import React, { forwardRef } from 'react'
import { Box, Button, Typography } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { ChevronBackIcon } from '../../../../components/icons'

/**
 * The top of a step: Back (from the second step on) and the step's heading; where it sits
 * ("Step 2 of 4") is said to screen readers only. The heading takes focus when its step opens, so it is
 * focusable from script only (tabIndex -1) and draws no ring for that.
 */
const StepHeader = forwardRef<HTMLHeadingElement, {
  id: string
  title: string
  step: number
  total: number
  onBack?: () => void
  /** what Back says (default "Back") */
  backLabel?: string
}>(function StepHeader({ id, title, step, total, onBack, backLabel }, ref) {
  const { t } = useTranslation()
  return <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', alignItems: 'center', gap: 1, minHeight: 40 }}>
    <Box sx={{ justifySelf: 'start' }}>
      {onBack && <Button size="small" onClick={onBack} startIcon={<ChevronBackIcon sx={{ fontSize: '16px !important' }} />} aria-keyshortcuts="Escape" sx={{ color: 'text.secondary', minWidth: 0, px: 1, ml: -1, '&:hover': { color: 'text.primary' } }}>{backLabel || t('back_button')}</Button>}
    </Box>
    <Typography ref={ref} id={id} variant="subtitle1" component="h2" tabIndex={-1} sx={{ fontWeight: 600, textAlign: 'center', outline: 'none' }}>
      {title}
      <Box component="span" sx={visuallyHidden}>{`, ${t('paystep_of', { step, total })}`}</Box>
    </Typography>
    {/* An empty third column keeps the heading centred (no step dots: Back and the heading say enough). */}
    <Box />
  </Box>
})

export default StepHeader
