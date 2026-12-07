/* eslint-disable indent */
/**
 * Trust: the certifiers whose word this wallet takes on who people are, with points each, and
 * the threshold of points that makes someone count as verified.
 *
 * Changes stay on this page until Save. Saving writes the wallet's settings token (wallet-toolbox
 * WalletSettingsManager.set, a LocalKVStore entry in the wallet), which is a small transaction,
 * so the unsaved bar says it costs a fee; a save that changes nothing makes no transaction
 * (WalletService.updateSettings).
 *
 * Presets (Trust/trustPresets.ts): "Use recommended certifiers" adds the shipped defaults that are
 * missing, after showing which; "Reset to default" replaces the list and threshold after a sheet
 * that lists what changes, with Undo, as removing a certifier has.
 */
import { useState, useContext, useEffect, useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, Button, Slider, TextField, LinearProgress, Snackbar, Box, Paper, Stack, InputAdornment } from '@mui/material'
import type { Certifier } from '@bsv/wallet-toolbox-client'
import { makeStyles } from '@mui/styles'
import style from './style.js'

import { toast } from '../../../utils/toast'
import { undoToast } from '../../../utils/undoToast'
import { WalletContext } from '../../../WalletContext.js'
import { DEFAULT_SETTINGS } from '../../../config'
import BottomSheet from '../../../components/BottomSheet'
import { EmptyState } from '../../../components/art/EmptyState'
import { EndorsementsArt } from '../../../components/art/EndorsementsArt'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { addRecommended, missingRecommended, planTrustReset, type TrustDefaults } from './trustPresets'
import { certifierIconUrl } from './certifier'

import TrustedEntity from './TrustedEntity.js'
import arraysOfObjectsAreEqual from '../../../utils/arraysOfObjectsAreEqual.js'
import AddEntityModal from './AddEntityModal.js'
import NavigationConfirmModal from './NavigationConfirmModal.js'
import { AddIcon, RefreshIcon, RibbonOutlineIcon, SearchIcon } from '../../../components/icons'
import { usePageCommands } from '../../../components/shell/commands'
import { ROVING_LIST_SX, useRovingList } from '../useRovingList'
import { expandingSearchSx, useSearchField } from '../useSearchField'

const useStyles = makeStyles((style as any), {
  name: 'Trust'
})

/** The certifiers and threshold BSV Browser ships with (src/lib/config.ts). */
const TRUST_DEFAULTS: TrustDefaults = DEFAULT_SETTINGS.trustSettings

/** One certifier in a preset sheet: icon, name, what it certifies and its points. */
function PresetRow({ certifier, detail }: { certifier: Certifier; detail: string }) {
  return <Box component='li' sx={{ display: 'flex', alignItems: 'center', gap: 1.5, py: 1.25 }}>
    <Box component='img' src={certifierIconUrl(certifier)} alt='' sx={{ width: 36, height: 36, borderRadius: '50%', objectFit: 'cover', flexShrink: 0, bgcolor: theme => theme.tokens.fillTertiary }} />
    <Box sx={{ minWidth: 0, flex: 1 }}>
      <Typography variant='subtitle2'>{certifier.name}</Typography>
      {certifier.description && <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>{certifier.description}</Typography>}
    </Box>
    <Typography variant='caption' color='text.secondary' sx={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{detail}</Typography>
  </Box>
}

/** A titled list in a preset sheet. */
function PresetGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return <Box component='section' aria-labelledby={id} sx={{ mb: 2 }}>
    <Typography id={id} component='h3' variant='overline' sx={{ display: 'block', color: 'text.secondary', fontWeight: 600, letterSpacing: '0.06em' }}>{title}</Typography>
    <Box component='ul' sx={{ listStyle: 'none', p: 0, m: 0 }}>{children}</Box>
  </Box>
}

const Trust = ({ history }) => {
  const { t } = useTranslation()
  const { settings, updateSettings } = useContext(WalletContext)

  // These are some hard-coded defaults, if the user doesn't have any in Settings.
  const [trustLevel, setTrustLevel] = useState(settings.trustSettings.trustLevel || 2)
  const [trustedEntities, setTrustedEntities] = useState(JSON.parse(JSON.stringify(settings.trustSettings.trustedCertifiers)))
  const [search, setSearch] = useState('')
  const [addEntityModalOpen, setAddEntityModalOpen] = useState(false)
  const [settingsLoading, setSettingsLoading] = useState(false)
  const [settingsNeedsUpdate, setSettingsNeedsUpdate] = useState(true)
  const [nextLocation, setNextLocation] = useState(null)
  const [saveModalOpen, setSaveModalOpen] = useState(false)
  const [recommendedOpen, setRecommendedOpen] = useState(false)
  const [resetOpen, setResetOpen] = useState(false)
  const classes = useStyles()
  const totalTrustPoints = trustedEntities.reduce((a, e) => a + e.trust, 0)
  const missing = missingRecommended(trustedEntities, TRUST_DEFAULTS.trustedCertifiers)
  const resetPlan = planTrustReset(trustedEntities, trustLevel, TRUST_DEFAULTS)
  const points = (n: number) => t('trust_entity_trust_level', { trust: n, max: 10 })

  /** Adds the missing recommended certifiers to the unsaved list; Save keeps them. */
  const addRecommendedCertifiers = () => {
    setTrustedEntities(old => addRecommended(old, TRUST_DEFAULTS.trustedCertifiers))
    setRecommendedOpen(false)
    toast.success(t('datetrust_trust_recommended_added'))
  }

  /** Replaces the unsaved list and threshold with the defaults; Undo puts back what was there. */
  const resetToDefault = () => {
    const before = { list: trustedEntities, level: trustLevel }
    setTrustedEntities(resetPlan.next.trustedCertifiers)
    setTrustLevel(resetPlan.next.trustLevel)
    setResetOpen(false)
    document.getElementById('trust-network-heading')?.focus()
    undoToast(t('datetrust_trust_reset_done'), {
      commit: () => {},
      undo: () => { setTrustedEntities(before.list); setTrustLevel(before.level) },
    })
  }

  useEffect(() => {
    if (trustLevel > totalTrustPoints) {
      setTrustLevel(totalTrustPoints)
    }
  }, [totalTrustPoints])

  useEffect(() => {
    setSettingsNeedsUpdate((settings.trustSettings.trustLevel !== trustLevel) || (!arraysOfObjectsAreEqual(settings.trustSettings.trustedCertifiers, trustedEntities)))
  }, [trustedEntities, totalTrustPoints, trustLevel, settings])

  // The one navigation guard (a history holds one prompt at a time): unsaved changes open the
  // save-or-discard dialog below instead of leaving.
  useEffect(() => {
    const unblock = history.block((location) => {
      // Block navigation when saving settings
      if (settingsNeedsUpdate) {
        setNextLocation(location)
        setSaveModalOpen(true)
        return false
      }
      return true
    })
    return () => {
      unblock()
    }
  }, [settingsNeedsUpdate, history])

  const shownTrustedEntities = trustedEntities.filter(x => {
    if (!search) {
      return true
    }
    return x.name.toLowerCase().indexOf(search.toLowerCase()) !== -1 || x.description.toLowerCase().indexOf(search.toLowerCase()) !== -1
  })

  // Up and Down move between providers (one Tab stop for the list); Enter shows or hides a provider's details.
  const roving = useRovingList(shownTrustedEntities.length, { manageInner: true, onActivate: (_index, element) => element.querySelector<HTMLElement>('button[aria-expanded]')?.click() })
  const searchField = useSearchField({ value: search, onChange: setSearch, onDown: roving.focusActive })
  usePageCommands('trust', [
    { id: 'trust.add', title: t('trust_button_add_provider'), section: 'page', icon: AddIcon, keywords: ['certifier', 'provider'], perform: () => setAddEntityModalOpen(true) },
    { id: 'trust.search', title: t('cmd_trust_search'), section: 'page', icon: SearchIcon, shortcut: '/', keywords: ['find'], perform: () => { searchField.inputRef.current?.focus() } },
    ...(missing.length ? [{ id: 'trust.recommended', title: t('datetrust_trust_recommended_button'), section: 'page' as const, icon: RibbonOutlineIcon, keywords: ['certifier', 'default', 'preset'], perform: () => setRecommendedOpen(true) }] : []),
    ...(!resetPlan.same ? [{ id: 'trust.reset', title: t('datetrust_trust_reset_button'), section: 'page' as const, icon: RefreshIcon, keywords: ['certifier', 'default', 'restore'], perform: () => setResetOpen(true) }] : []),
  ], [t, missing.length, resetPlan.same])

  const handleSave = async () => {
    try {
      setSettingsLoading(true)
      // Show a toast progress bar if not using save modal
      if (!saveModalOpen) {
        toast.promise(
          (async () => {
            try {
              await updateSettings(JSON.parse(JSON.stringify({
                ...settings,
                trustSettings: {
                  trustLevel,
                  trustedCertifiers: trustedEntities
                }
              })))
            } catch (e) {
              console.error(e)
              throw e
            }
          })(),
          {
            pending: t('trust_toast_saving'),
            success: t('trust_toast_updated'),
            error: t('trust_toast_error')
          }
        )
      } else {
        await updateSettings(JSON.parse(JSON.stringify({
          ...settings,
          trustSettings: {
            trustLevel,
            trustedCertifiers: trustedEntities
          }
        })))
        toast.success(t('trust_toast_updated'))
      }
      setSettingsNeedsUpdate(false)
    } catch (e) {
      toast.error(e.message)
    } finally {
      setSettingsLoading(false)
    }
  }

  return (
    <div className={classes.root}>
      <Typography variant='h1' color='textPrimary' sx={{ mb: 1 }}>
        {t('trust_page_title')}
      </Typography>
      <Typography variant='body1' color='textSecondary' sx={{ mb: 4, maxWidth: '68ch' }}>
        {t('trust_page_description')}
      </Typography>

      {settingsLoading && (
        <Box sx={{ width: '100%', mb: 2 }}>
          <LinearProgress aria-label={t('trust_toast_saving')} />
        </Box>
      )}

      <Paper component='section' aria-labelledby='trust-threshold-heading' elevation={0} className={classes.section} sx={{ p: 3, bgcolor: 'background.paper' }}>
        <Typography id='trust-threshold-heading' variant='h4' component='h2' sx={{ mb: 1 }}>{t('trust_section_title_threshold')}</Typography>
        <Typography variant='body2' color='textSecondary' sx={{ mb: 2, maxWidth: '68ch' }}>
          {t('trust_threshold_description', { totalTrustPoints, pointLabel: totalTrustPoints === 1 ? t('trust_point_singular') : t('trust_point_plural') })}
        </Typography>
        <Box className={classes.trust_threshold}>
          <Box className={classes.slider_label_grid}>
            <Typography aria-hidden sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}><b>{trustLevel}</b> / {totalTrustPoints}</Typography>
            <Slider
              disabled={totalTrustPoints < 1}
              min={1}
              max={Math.max(1, totalTrustPoints)}
              step={1}
              onChange={(e, v) => setTrustLevel(v as number)}
              value={trustLevel}
              slotProps={{ input: { 'aria-labelledby': 'trust-threshold-heading' } }}
              getAriaValueText={(v) => t('a11y_trust_threshold_value', { value: v, total: totalTrustPoints })}
            />
          </Box>
        </Box>
        {/* What the threshold means, with the numbers it has now. */}
        {totalTrustPoints > 0 && <Typography variant='body2' sx={{ mt: 1.5, maxWidth: '68ch' }}>
          {t('datetrust_trust_threshold_line', { threshold: trustLevel, total: totalTrustPoints })}
        </Typography>}
      </Paper>

      <Paper component='section' aria-labelledby='trust-network-heading' elevation={0} className={classes.section} sx={{ p: 3, bgcolor: 'background.paper', mt: 3 }}>
        <Typography id='trust-network-heading' tabIndex={-1} variant='h4' component='h2' sx={{ mb: 1, '&:focus': { outline: 'none' }, '&:focus-visible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>{t('trust_section_title_network')}</Typography>
        <Typography variant='body2' color='textSecondary' sx={{ mb: 3, maxWidth: '68ch' }}>
          {t('trust_network_description')}
        </Typography>

        {/* UI Controls - Search and Add Buttons */}
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 1.5, mb: 2 }}>
          {/* Search as an icon that opens into the field (see expandingSearchSx), then Add. */}
          <TextField
            size='small'
            value={search}
            onChange={(e => setSearch(e.target.value))}
            placeholder={t('trust_search_placeholder')}
            type='search'
            autoComplete='off'
            sx={expandingSearchSx(320)}
            inputRef={searchField.inputRef}
            slotProps={{
              input: {
                startAdornment: <InputAdornment position='start'><SearchIcon aria-hidden sx={{ fontSize: 20 }} /></InputAdornment>,
                endAdornment: searchField.endAdornment
              },
              htmlInput: { ...searchField.inputProps, 'aria-label': t('trust_search_label') }
            }}
          />
          <Button
            variant='contained'
            color='primary'
            onClick={() => setAddEntityModalOpen(true)}
            startIcon={<AddIcon aria-hidden />}
            sx={{ minWidth: '200px' }}
          >
            {t('trust_button_add_provider')}
          </Button>
        </Box>
        {/* Presets: only when they would change something. */}
        {(missing.length > 0 || !resetPlan.same) && <Stack direction='row' flexWrap='wrap' gap={1} sx={{ mb: 2 }}>
          {missing.length > 0 && <Button onClick={() => setRecommendedOpen(true)} aria-haspopup='dialog' startIcon={<RibbonOutlineIcon aria-hidden />} sx={{ borderRadius: 999, px: 1.75, color: 'text.primary', bgcolor: theme => theme.tokens.fillTertiary, '&:hover': { bgcolor: theme => theme.tokens.fillSecondary } }}>
            {t('datetrust_trust_recommended_button')}
          </Button>}
          {!resetPlan.same && <Button onClick={() => setResetOpen(true)} aria-haspopup='dialog' startIcon={<RefreshIcon aria-hidden />} sx={{ borderRadius: 999, px: 1.75, color: 'text.secondary', '&:hover': { bgcolor: theme => theme.tokens.fillTertiary } }}>
            {t('datetrust_trust_reset_button')}
          </Button>}
        </Stack>}
        {trustedEntities.length === 0
          ? <EmptyState art={<EndorsementsArt />} headingComponent='h3' title={t('datetrust_trust_empty_title')} body={t('datetrust_trust_empty_body')} action={{ label: t('trust_button_add_provider'), onClick: () => setAddEntityModalOpen(true) }} />
          : shownTrustedEntities.length === 0
            ? <Box role='status'><EmptyState art={<NoMatchArt />} headingComponent='h3' title={t('datetrust_trust_no_match', { search: search.trim() })} body={t('datetrust_trust_no_match_body')} action={{ label: t('datetrust_trust_clear_search'), onClick: () => { setSearch(''); searchField.inputRef.current?.focus() } }} /></Box>
            : null}
        <Box flex={1} component='ul' {...roving.containerProps} sx={{ listStyle: 'none', p: 0, m: 0, ...ROVING_LIST_SX, ...(shownTrustedEntities.length ? {} : { display: 'none' }) }} aria-labelledby='trust-network-heading'>
          {shownTrustedEntities.map((entity, i) => (
            <Box component='li' key={`${entity.name}.${entity.description}.${entity.identityKey}`} {...roving.itemProps(i)} aria-label={entity.name} sx={{ borderRadius: 2 }}>
              <TrustedEntity
                entity={entity}
                trustedEntities={trustedEntities}
                setTrustedEntities={setTrustedEntities}
                classes={classes}
                history={history}
              />
            </Box>
          ))}
        </Box>
      </Paper>

      <NavigationConfirmModal
        open={saveModalOpen}
        onConfirm={async () => {
          setSettingsNeedsUpdate(false)
          await handleSave()
          setSaveModalOpen(false)
          history.push(nextLocation.pathname)
        }}
        onCancel={() => {
          setSettingsNeedsUpdate(false)
          // Make sure state updates complete first
          setTimeout(() => {
            history.push(nextLocation.pathname)
          }, 100)
        }}
        loading={settingsLoading}
      >
        {settingsLoading
          ? <div>
            <Typography>{t('trust_dialog_saving_message')}</Typography>
            <LinearProgress aria-label={t('trust_dialog_saving_message')} style={{ paddingTop: '1em' }} />
          </div>
          : t('trust_dialog_unsaved_message')}
      </NavigationConfirmModal>

      {/* Use recommended certifiers: what will be added, before it is. */}
      <BottomSheet open={recommendedOpen} onClose={() => setRecommendedOpen(false)} width='xs' title={t('datetrust_trust_recommended_title')} description={t('datetrust_trust_recommended_body')}
        actions={<>
          <Button size='large' sx={{ flex: 1 }} onClick={() => setRecommendedOpen(false)}>{t('trust_entity_cancel')}</Button>
          <Button size='large' sx={{ flex: 1 }} variant='contained' disabled={!missing.length} onClick={addRecommendedCertifiers}>{t('datetrust_trust_recommended_add')}</Button>
        </>}>
        <Box component='ul' aria-label={t('datetrust_trust_reset_added')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
          {missing.map(certifier => <PresetRow key={certifier.identityKey} certifier={certifier} detail={points(certifier.trust)} />)}
        </Box>
        <Typography variant='caption' color='text.secondary' sx={{ display: 'block', mt: 1.5 }}>{t('datetrust_trust_unsaved_note')}</Typography>
      </BottomSheet>

      {/* Reset to default: everything that changes, then Reset (with Undo after). */}
      <BottomSheet open={resetOpen} onClose={() => setResetOpen(false)} width='xs' title={t('datetrust_trust_reset_title')} description={t('datetrust_trust_reset_body')}
        actions={<>
          <Button size='large' sx={{ flex: 1 }} onClick={() => setResetOpen(false)}>{t('trust_entity_cancel')}</Button>
          <Button size='large' sx={{ flex: 1 }} variant='contained' color='error' onClick={resetToDefault}>{t('datetrust_trust_reset_confirm')}</Button>
        </>}>
        {resetPlan.removed.length > 0 && <PresetGroup title={t('datetrust_trust_reset_removed')}>
          {resetPlan.removed.map(certifier => <PresetRow key={certifier.identityKey} certifier={certifier} detail={points(certifier.trust)} />)}
        </PresetGroup>}
        {resetPlan.added.length > 0 && <PresetGroup title={t('datetrust_trust_reset_added')}>
          {resetPlan.added.map(certifier => <PresetRow key={certifier.identityKey} certifier={certifier} detail={points(certifier.trust)} />)}
        </PresetGroup>}
        {resetPlan.changed.length > 0 && <PresetGroup title={t('datetrust_trust_reset_changed')}>
          {resetPlan.changed.map(({ certifier, from, to }) => <PresetRow key={certifier.identityKey} certifier={certifier} detail={t('datetrust_trust_reset_points_change', { from, to })} />)}
        </PresetGroup>}
        {resetPlan.threshold && <PresetGroup title={t('trust_section_title_threshold')}>
          <Box component='li' sx={{ py: 1 }}><Typography variant='body2'>{t('datetrust_trust_reset_points_change', { from: resetPlan.threshold.from, to: resetPlan.threshold.to })}</Typography></Box>
        </PresetGroup>}
        <Typography variant='caption' color='text.secondary' sx={{ display: 'block' }}>{t('datetrust_trust_unsaved_note')}</Typography>
      </BottomSheet>

      <AddEntityModal
        open={addEntityModalOpen}
        setOpen={setAddEntityModalOpen}
        trustedEntities={trustedEntities}
        setTrustedEntities={setTrustedEntities}
      />

      <Snackbar
        anchorOrigin={{
          vertical: 'bottom',
          horizontal: 'center'
        }}
        open={settingsNeedsUpdate}
        message={t('datetrust_trust_unsaved_fee')}
        action={
          <Button
            disabled={settingsLoading}
            color='secondary' size='small'
            onClick={handleSave}
          >
            {settingsLoading ? t('trust_button_saving') : t('trust_button_save')}
          </Button>
        }
      />
    </div>
  )
}

export default Trust
