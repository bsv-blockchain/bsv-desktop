/**
 * One way to copy, everywhere: an icon button whose copy icon turns into a check for a moment
 * after copying, and a toast that says so (announced to screen readers, WCAG 4.1.3). A failed
 * copy gets a toast too.
 *
 * The button keeps focus and stays enabled, so it can be pressed again.
 */
import { useEffect, useRef, useState } from 'react'
import { IconButton, Tooltip, type IconButtonProps } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { CheckmarkIcon, CopyOutlineIcon } from './icons'
import { toastCopied } from '../utils/toast'

export default function CopyButton({ value, label, size = 'small', onCopied, sx, copiedMessage }: {
  /** the text to copy, or a function that returns it */
  value: string | (() => string | Promise<string>)
  /** what is copied, for the button's name: "Copy identifier" */
  label: string
  size?: IconButtonProps['size']
  onCopied?: () => void
  sx?: IconButtonProps['sx']
  /** the toast after copying ("Identity key copied"); "Copied" when not given */
  copiedMessage?: string
}) {
  const { t } = useTranslation()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])

  const copy = async () => {
    try {
      const text = typeof value === 'function' ? await value() : value
      await navigator.clipboard.writeText(text)
      setState('copied')
      toastCopied(true, t, copiedMessage)
      onCopied?.()
    } catch {
      setState('failed')
      toastCopied(false, t)
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 1500)
  }

  return (
    <>
      {/* The toast says it was copied (and the check shows it); the tooltip keeps naming the button. */}
      <Tooltip title={label}>
        <IconButton size={size} onClick={copy} aria-label={label} sx={sx}>
          {state === 'copied'
            ? <CheckmarkIcon fontSize="inherit" sx={{ color: 'success.main', fontSize: size === 'small' ? 18 : 22 }} />
            : <CopyOutlineIcon fontSize="inherit" sx={{ fontSize: size === 'small' ? 18 : 22 }} />}
        </IconButton>
      </Tooltip>
    </>
  )
}
