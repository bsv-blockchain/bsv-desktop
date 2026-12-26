/**
 * "Enjoying BSV Browser?": a small card in the corner that asks for a star on GitHub. The star is
 * given in a GitHub window over the app (electron/githubStar.ts), and it says thanks only when
 * GitHub confirmed it. When it asks is decided in utils/starPrompt.ts; it waits for a quiet moment on
 * Home, with no dialog open, and never takes the focus.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Box, Button, IconButton, Paper, Typography } from '@mui/material'
import { keyframes } from '@mui/system'
import { CheckmarkCircleOutlineIcon, CloseIcon, StarOutlineIcon } from '../icons'
import { toast } from '../../utils/toast'
import { noteDayUsed, noteStarPromptAnswered, noteStarPromptShown, OPEN_STAR_EVENT, readStarPrompt, starPromptDue } from '../../utils/starPrompt'

const QUIET_MS = 8000
const THANKS_MS = 6000
const rise = keyframes`from { opacity: 0; transform: translateY(12px) } to { opacity: 1; transform: none }`

type Step = 'ask' | 'waiting' | 'thanks'

export default function StarPrompt({ blocked = false }: { blocked?: boolean }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const onHome = pathname === '/dashboard'
  const [step, setStep] = useState<Step | null>(null)
  const [hovered, setHovered] = useState(false)
  const mounted = useRef(true)
  useEffect(() => { mounted.current = true; noteDayUsed(); return () => { mounted.current = false } }, [])

  // Asked only where the GitHub window exists.
  const api = window.electronAPI?.githubStar
  useEffect(() => {
    if (!api || !onHome || blocked || step) return
    const timer = window.setInterval(() => {
      if (!document.hasFocus() || document.hidden || !navigator.onLine || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], input:focus, textarea:focus, [contenteditable="true"]:focus')) return
      // Not asked if that can't be remembered: it would ask at every launch.
      if (starPromptDue(readStarPrompt()) && noteStarPromptShown()) setStep('ask')
    }, QUIET_MS)
    return () => window.clearInterval(timer)
  }, [api, onHome, blocked, step])
  // It belongs to Home: elsewhere it would sit over someone's work.
  useEffect(() => { if (!onHome || blocked) setStep(s => (s === 'ask' ? null : s)) }, [onHome, blocked])

  const star = useCallback(async () => {
    if (!api) return
    noteStarPromptAnswered()
    setStep('waiting')
    const result = await api.open().catch(() => 'failed' as const)
    if (!mounted.current) return
    if (result === 'failed') {
      setStep(null)
      toast.error(t('star_failed'), { action: { label: t('star_use_browser'), onClick: () => { void api.browser() } } })
      return
    }
    setStep(result === 'starred' ? 'thanks' : null)
  }, [api, t])
  useEffect(() => {
    const open = () => { void star() }
    window.addEventListener(OPEN_STAR_EVENT, open)
    return () => window.removeEventListener(OPEN_STAR_EVENT, open)
  }, [star])
  useEffect(() => {
    if (step !== 'thanks' || hovered) return
    const timer = window.setTimeout(() => setStep(null), THANKS_MS)
    return () => window.clearTimeout(timer)
  }, [step, hovered])

  const dismiss = () => { noteStarPromptAnswered(); setStep(null) }

  return <Box role="status" sx={{ position: 'fixed', right: 24, bottom: 'calc(24px + var(--announcement-height, 0px))', zIndex: theme => theme.zIndex.appBar + 1, width: 'min(380px, calc(100vw - 48px))', pointerEvents: step ? 'auto' : 'none' }}>
    {step && <Paper key={step} data-testid="star-prompt" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)} elevation={0} sx={{
      position: 'relative', p: 2.5, borderRadius: '18px', animation: `${rise} 260ms cubic-bezier(.2,.8,.2,1) both`, '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
      boxShadow: theme => `0 0 0 1px ${theme.tokens.hairline}, ${theme.palette.mode === 'dark' ? '0 16px 40px -8px rgba(0,0,0,.75)' : '0 16px 40px -12px rgba(21,24,30,.28)'}`,
    }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pr: 4 }}>
        {step === 'thanks'
          ? <CheckmarkCircleOutlineIcon aria-hidden="true" sx={{ fontSize: 22, color: theme => theme.tokens.success }} />
          : <StarOutlineIcon aria-hidden="true" sx={{ fontSize: 22, color: '#e3a008' }} />}
        <Typography variant="subtitle1" component="p" sx={{ fontWeight: 600 }}>{t(`star_${step}_title`)}</Typography>
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, textWrap: 'pretty' }}>{t(`star_${step}_body`)}</Typography>
      {step !== 'waiting' && <IconButton size="small" aria-label={t('a11y_dismiss_notification')} onClick={step === 'ask' ? dismiss : () => setStep(null)} sx={{ position: 'absolute', top: 12, insetInlineEnd: 12, color: 'text.secondary' }}><CloseIcon sx={{ fontSize: 16 }} /></IconButton>}
      {step === 'ask' && <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1, mt: 2 }}>
        <Button onClick={dismiss} sx={{ color: 'text.primary' }}>{t('star_dismiss')}</Button>
        <Button variant="contained" onClick={() => void star()}>{t('star_action')}</Button>
      </Box>}
      {step === 'waiting' && <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
        <Button onClick={() => { void api?.browser() }} sx={{ color: 'text.primary' }}>{t('star_use_browser')}</Button>
      </Box>}
    </Paper>}
  </Box>
}
