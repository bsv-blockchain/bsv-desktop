/**
 * "Saved for all your devices": a short confirmation once a lasting approval ("For 30 days",
 * "Always") has actually been saved with the wallet (saveErrors.ts), which happens a moment after
 * the prompt closes. It rises from the bottom where the sheet was, draws its check, and fades away.
 * Nothing shows when the save failed: that has its own message ("remembered on this computer").
 *
 * A polite status for screen readers. Reduce motion: no rise, no drawing, only a fade.
 */
import { useEffect, useState } from 'react'
import { Box, Typography, keyframes } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { SAVED_EVERYWHERE_EVENT } from './saveErrors'

const SHOW_MS = 2400

const rise = keyframes`from { opacity: 0; transform: translateY(16px) scale(0.96); } to { opacity: 1; transform: none; }`
const leave = keyframes`from { opacity: 1; } to { opacity: 0; transform: translateY(6px); }`
const fade = keyframes`from { opacity: 0; } to { opacity: 1; }`
const pop = keyframes`from { opacity: 0; transform: scale(0.4); } to { opacity: 1; transform: none; }`
const draw = keyframes`from { stroke-dashoffset: 24; } to { stroke-dashoffset: 0; }`

export default function SavedEverywhereNotice () {
  const { t } = useTranslation()
  const [shown, setShown] = useState(0)
  useEffect(() => {
    const onSaved = () => setShown(Date.now())
    window.addEventListener(SAVED_EVERYWHERE_EVENT, onSaved)
    return () => window.removeEventListener(SAVED_EVERYWHERE_EVENT, onSaved)
  }, [])
  useEffect(() => {
    if (!shown) return
    const timer = setTimeout(() => setShown(0), SHOW_MS)
    return () => clearTimeout(timer)
  }, [shown])

  return (
    <Box role="status" aria-live="polite" sx={{ position: 'fixed', left: 0, right: 0, bottom: 'max(28px, 14vh)', display: 'flex', justifyContent: 'center', pointerEvents: 'none', zIndex: theme => theme.zIndex.snackbar }}>
      {shown > 0 && (
        <Box key={shown} sx={{
          display: 'inline-flex', alignItems: 'center', gap: 1.25, pl: 1, pr: 2.25, py: 1, borderRadius: 999,
          backgroundImage: (th: any) => `linear-gradient(180deg, ${th.tokens.sheetTop} 0%, ${th.tokens.sheetBase} 100%)`,
          boxShadow: theme => `${theme.palette.mode === 'dark' ? 'inset 0 1px 0 rgba(255,255,255,0.07), ' : ''}0 12px 32px rgba(0,0,0,0.28)`,
          animation: `${rise} 420ms cubic-bezier(0.16, 1, 0.3, 1) both, ${leave} 320ms ease-in ${SHOW_MS - 320}ms both`,
          '& [data-pop]': { animation: `${pop} 360ms cubic-bezier(0.34, 1.56, 0.64, 1) 120ms both` },
          '& [data-draw]': { strokeDashoffset: 24, animation: `${draw} 320ms ease-out 360ms forwards` },
          '@media (prefers-reduced-motion: reduce)': {
            animation: `${fade} 160ms ease-out both, ${leave} 200ms ease-in ${SHOW_MS - 200}ms both`,
            '& [data-pop]': { animation: 'none' },
            '& [data-draw]': { animation: 'none', strokeDashoffset: 0 },
          },
        }}>
          {/* A green disc that pops in, then its check draws itself. */}
          <Box aria-hidden="true" data-pop="" sx={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', bgcolor: (th: any) => th.tokens.success ?? th.palette.success.main }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none">
              <path d="M5 12.5l4.5 4.5L19 7.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="24" data-draw="" />
            </svg>
          </Box>
          <Typography component="span" variant="body2" sx={{ fontWeight: 600, color: 'text.primary', whiteSpace: 'nowrap' }}>{t('perm_saved_everywhere')}</Typography>
        </Box>
      )}
    </Box>
  )
}
