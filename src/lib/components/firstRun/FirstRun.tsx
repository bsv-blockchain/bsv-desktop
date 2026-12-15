import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import { keyframes } from '@emotion/react'
import { useHistory } from 'react-router-dom'
import { useTranslation, Trans } from 'react-i18next'
import IdentifierTerm from '../identifier/IdentifierTerm'
import { Box, Button, Dialog, MenuItem, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material'
import KeyCap from '../shell/KeyCap'
import { visuallyHidden } from '@mui/utils'

import { WalletContext } from '../../WalletContext'
import { useLanguage, languageNames } from '../../i18n/LanguageContext'
import { useTour } from '../tour/TourContext'
import AppLogo from '../AppLogo'
import Celebration from '../Celebration'
import { onOpenFirstRun, takeWalletCreated } from './firstRunStore'
import { MoonOutlineIcon, SunnyOutlineIcon } from '../icons'
import { CurrencyIcon, currencyName } from '../CurrencyIcon'
import { ConnectedAppsArt } from '../art/ConnectedAppsArt'
import { RequestsArt } from '../art/RequestsArt'
import { HealthyArt } from '../art/HealthyArt'
import DriftBackground from '../art/DriftBackground'

const turn = keyframes`from { transform: rotate(0deg) } to { transform: rotate(360deg) }`

type StepKey = 'welcome' | 'apps' | 'pay' | 'backup' | 'setup'

/** One idea per step, then one real choice, the way Raycast and Nexus open. */
const STEPS: StepKey[] = ['welcome', 'apps', 'pay', 'backup', 'setup']
const LAST = STEPS.length - 1
const FADE_MS = 360
const TONAL = { color: 'text.primary', bgcolor: (theme: any) => theme.tokens.fillSecondary, '&:hover': { bgcolor: (theme: any) => theme.tokens.fill } }

/** The picture for each step: the app's own animated illustrations, larger. The last step is its choices. */
const ART: Partial<Record<StepKey, () => JSX.Element>> = {
  apps: () => <ConnectedAppsArt scale={1.35} />,
  pay: () => <RequestsArt scale={1.35} />,
  backup: () => <HealthyArt scale={1.35} />,
}

/** The mark, turning slowly (held still under reduced motion). */
function TurningLogo() {
  return <Box aria-hidden="true" sx={{ width: 120, height: 120, color: 'text.primary', animation: `${turn} 48s linear infinite`, '@media (prefers-reduced-motion: reduce)': { animation: 'none' } }}><AppLogo color="currentColor" /></Box>
}


/**
 * The first-run welcome, full window over the dashboard. Opened by `openFirstRun()`: once by
 * WalletHome for a new wallet, and again from Settings. Escape or Skip closes it at any step.
 */
export default function FirstRunHost() {
  const [open, setOpen] = useState(false)
  // Opened for a wallet just created: its first step celebrates, once.
  const [created, setCreated] = useState(false)
  useEffect(() => onOpenFirstRun(() => { setCreated(takeWalletCreated()); setOpen(true) }), [])
  return open ? <FirstRun created={created} onClose={() => setOpen(false)} /> : null
}

function FirstRun({ onClose, created = false }: { onClose: () => void; created?: boolean }) {
  const { t, i18n } = useTranslation()
  const history = useHistory()
  const tour = useTour()
  const { settings, updateDisplayPreferences } = useContext(WalletContext)
  const { currentLanguage, setCurrentLanguage, supportedLanguages } = useLanguage()
  const [index, setIndex] = useState(0)
  const headings = useRef<(HTMLHeadingElement | null)[]>([])
  const last = index === LAST

  const go = useCallback((next: number) => setIndex(Math.max(0, Math.min(LAST, next))), [])
  // A new step is announced by moving focus to its title (WCAG 2.4.3, 4.1.3).
  useEffect(() => { headings.current[index]?.focus({ preventScroll: true }) }, [index])

  const finish = (then?: () => void) => { onClose(); then?.() }

  // Raycast's keys: Enter (or →) for the next step, ← for the one before, Esc to skip (the dialog's own).
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    const target = event.target as HTMLElement
    // Controls keep their keys (a choice, a menu, a field), and a focused button answers Enter itself.
    if (target.closest('input, textarea, [role="combobox"], [role="listbox"], [role="group"], [role="option"]')) return
    if (event.key === 'Enter' && !target.closest('button, a')) { event.preventDefault(); if (last) finish(() => tour.start()); else go(index + 1) }
    if (event.key === 'ArrowRight' && !last) { event.preventDefault(); go(index + 1) }
    if (event.key === 'ArrowLeft' && index > 0) { event.preventDefault(); go(index - 1) }
  }

  const step = (key: StepKey, at: number) => {
    const active = at === index
    const celebrate = created && key === 'welcome'
    const Art = ART[key]
    return (
      // Every step sits in the same place; the one showing fades in as the last fades out.
      // Hidden steps are out of the tab order and the accessibility tree (visibility).
      <Box key={key} aria-hidden={!active} sx={{
        gridArea: '1 / 1', width: '100%', maxWidth: 600, mx: 'auto', textAlign: 'center',
        opacity: active ? 1 : 0, visibility: active ? 'visible' : 'hidden',
        transform: active ? 'none' : `translateX(${at < index ? -16 : 16}px)`,
        transition: active
          ? `opacity ${FADE_MS}ms ease ${FADE_MS / 3}ms, transform ${FADE_MS}ms cubic-bezier(0.22, 1, 0.36, 1) ${FADE_MS / 3}ms, visibility 0s`
          : `opacity ${FADE_MS * 0.6}ms ease, transform ${FADE_MS}ms ease, visibility 0s linear ${FADE_MS}ms`,
        '@media (prefers-reduced-motion: reduce)': { transform: 'none', transition: `opacity 120ms linear, visibility 0s linear ${active ? 0 : 120}ms` },
      }}>
        {/* The picture: the turning mark, the drawn check for a wallet just made, or the step's illustration. */}
        {key !== 'setup' && <Box aria-hidden="true" sx={{ mx: 'auto', mb: 4, minHeight: 232, display: 'grid', placeItems: 'center' }}>
          {celebrate ? <Celebration size={120} /> : key === 'welcome' ? <TurningLogo /> : Art && active ? <Art /> : Art ? <Box sx={{ width: 338, height: 232 }} /> : null}
        </Box>}
        <Typography ref={(element: HTMLHeadingElement | null) => { headings.current[at] = element }} tabIndex={-1} id={active ? 'first-run-title' : undefined} variant="h1" sx={{ outline: 'none', textWrap: 'balance' }}>
          <Box component="span" sx={visuallyHidden}>{t('first_run_step_of', { step: at + 1, total: STEPS.length })}. </Box>
          {celebrate ? t('first_run_created_title') : t(`first_run_${key}_title`)}
        </Typography>
        <Typography id={active ? 'first-run-body' : undefined} variant="body1" color="text.secondary" sx={{ mt: 1.5, mx: 'auto', maxWidth: '44ch', textWrap: 'balance' }}>
          <Trans i18nKey={`first_run_${key}_body`} components={{ id: <IdentifierTerm about={key === 'pay' ? 'theirs' : 'yours'} /> }} />
        </Typography>

        {key === 'backup' && (
          <Button variant="outlined" onClick={() => finish(() => history.push('/dashboard/settings/backup'))} sx={{ mt: 3 }}>{t('first_run_backup_now')}</Button>
        )}

        {key === 'setup' && (
          <Stack gap={2} sx={{ mt: 4, mx: 'auto', maxWidth: 400, textAlign: 'left' }}>
            <Box>
              <Typography id="first-run-appearance" variant="subtitle2" sx={{ mb: 1 }}>{t('first_run_appearance')}</Typography>
              <ToggleButtonGroup fullWidth exclusive value={settings?.theme?.mode || 'system'} onChange={(_, mode) => mode && updateDisplayPreferences({ theme: mode })} aria-labelledby="first-run-appearance">
                <ToggleButton value="light"><SunnyOutlineIcon aria-hidden="true" sx={{ fontSize: 18, mr: 0.75 }} />{t('first_run_light')}</ToggleButton>
                <ToggleButton value="dark"><MoonOutlineIcon aria-hidden="true" sx={{ fontSize: 18, mr: 0.75 }} />{t('first_run_dark')}</ToggleButton>
                <ToggleButton value="system">{t('first_run_system')}</ToggleButton>
              </ToggleButtonGroup>
            </Box>
            {/* A hairline between how it looks and how it shows amounts. */}
            <Box aria-hidden="true" sx={{ height: '1px', bgcolor: 'divider', mt: 2, mb: 1 }} />
            {/* Each currency with its mark, as in Settings. */}
            <TextField select label={t('first_run_currency')} value={settings?.currency || 'BSV'} onChange={event => updateDisplayPreferences({ currency: event.target.value })}
              SelectProps={{ renderValue: code => <Stack direction="row" alignItems="center" gap={1.25} component="span"><CurrencyIcon code={code as string} size={20} /><span>{code === 'SATS' ? t('first_run_satoshis') : currencyName(code as string, i18n.language)}</span></Stack> }}>
              {['BSV', 'SATS', 'USD', 'EUR', 'GBP'].map(code => <MenuItem key={code} value={code} sx={{ gap: 1.5, py: 1 }}>
                <CurrencyIcon code={code} size={24} />
                <Box component="span" sx={{ flex: 1 }}>{code === 'SATS' ? t('first_run_satoshis') : currencyName(code, i18n.language)}</Box>
                <Box component="span" sx={{ color: 'text.secondary', typography: 'caption' }}>{code === 'SATS' ? 'sats' : code}</Box>
              </MenuItem>)}
            </TextField>
            <TextField select label={t('first_run_language')} value={currentLanguage} onChange={event => setCurrentLanguage(event.target.value)}>
              {supportedLanguages.map(language => <MenuItem key={language} value={language}>{languageNames[language] || language}</MenuItem>)}
            </TextField>
          </Stack>
        )}
      </Box>
    )
  }

  return (
    <Dialog
      fullScreen
      open
      onClose={() => finish()}
      onKeyDown={onKeyDown}
      aria-labelledby="first-run-title"
      aria-describedby="first-run-body"
      PaperProps={{ sx: { bgcolor: 'background.default', backgroundImage: theme => `linear-gradient(180deg, ${theme.tokens.canvasTop} 0%, ${theme.tokens.canvasBase} 60%)` } }}
    >
      <DriftBackground />
      <Stack sx={{ position: 'relative', zIndex: 1, minHeight: '100%', px: { xs: 3, sm: 5 }, py: { xs: 3, sm: 4 } }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ minHeight: 44 }}>
          {/* No wordmark here: on macOS this corner belongs to the window controls (and the first step shows the mark). */}
          <Box />
          {/* Always there: on the last step it's the way in without the tour. */}<Button onClick={() => finish()} sx={{ color: 'text.secondary' }}>{t('first_run_skip')}<KeyCap>esc</KeyCap></Button>
        </Stack>

        {/* The steps, then their buttons centred under them (no pagination: the title says where you are). */}
        <Stack sx={{ flex: 1, justifyContent: 'center', py: 4 }}>
          <Box sx={{ display: 'grid', alignItems: 'center' }}>{STEPS.map(step)}</Box>
          <Stack direction="row" gap={1.5} flexWrap="wrap" justifyContent="center" sx={{ mt: 5 }}>
            {index > 0 && <Button size="large" sx={[TONAL, { minWidth: 120 }]} onClick={() => go(index - 1)} aria-keyshortcuts="ArrowLeft">{t('first_run_back')}<KeyCap>←</KeyCap></Button>}
            {last
              ? <>
                  <Button size="large" variant="contained" sx={{ minWidth: 160 }} onClick={() => finish(() => tour.start())} aria-keyshortcuts="Enter">{t('first_run_show_around')}<KeyCap>↵</KeyCap></Button>
                </>
              : <Button size="large" variant="contained" sx={{ minWidth: 160 }} onClick={() => go(index + 1)} aria-keyshortcuts="Enter ArrowRight">{t('first_run_continue')}<KeyCap>↵</KeyCap></Button>}
          </Stack>
        </Stack>
      </Stack>
    </Dialog>
  )
}
