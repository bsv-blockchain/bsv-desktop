/**
 * A copy that is a labelled action in its own right ("Copy payment link", "Copy recovery
 * details"), with the same quiet feedback as CopyButton: its icon turns into a check for a
 * moment and "Copied" is said to screen readers. No toast, and the label stays put, so the
 * button doesn't change width under the pointer.
 */
import { useEffect, useRef, useState } from 'react'
import { Box, Button, type ButtonProps } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { CheckmarkIcon, CopyOutlineIcon } from '../../components/icons'
import { toastCopied } from '../../utils/toast'

export default function CopyTextButton({ value, children, onCopied, onFailed, copiedMessage, ...props }: Omit<ButtonProps, 'onClick' | 'value'> & {
  /** the text to copy, or a function that returns it */
  value: string | (() => string | Promise<string>)
  onCopied?: () => void
  /** after a failed copy (already shown as "Couldn't copy") */
  onFailed?: () => void
  /** the toast after copying ("Payment link copied"); "Copied" when not given */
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
      onFailed?.()
    }
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 1500)
  }
  return <>
    <Button {...props} onClick={() => void copy()} startIcon={state === 'copied' ? <CheckmarkIcon sx={{ color: 'success.main' }} /> : <CopyOutlineIcon />}>{children}</Button>
  </>
}
