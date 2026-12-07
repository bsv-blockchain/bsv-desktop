/* eslint-disable indent */
import { useState, useContext, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, Button, Slider, TextField, LinearProgress, Snackbar, Box, Paper } from '@mui/material'
import { makeStyles } from '@mui/styles'
import style from './style.js'

import { toast } from '../../../utils/toast'
import { WalletContext } from '../../../WalletContext.js'

import TrustedEntity from './TrustedEntity.js'
import arraysOfObjectsAreEqual from '../../../utils/arraysOfObjectsAreEqual.js'
import AddEntityModal from './AddEntityModal.js'
import NavigationConfirmModal from './NavigationConfirmModal.js'
import { AddIcon, SearchIcon } from '../../../components/icons'
import { usePageCommands } from '../../../components/shell/commands'
import { ROVING_LIST_SX, useRovingList } from '../useRovingList'
import { useSearchField } from '../useSearchField'

const useStyles = makeStyles((style as any), {
  name: 'Trust'
})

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
  const classes = useStyles()
  const totalTrustPoints = trustedEntities.reduce((a, e) => a + e.trust, 0)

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
  ], [t])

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
              min={1}
              max={totalTrustPoints}
              step={1}
              onChange={(e, v) => setTrustLevel(v as number)}
              value={trustLevel}
              slotProps={{ input: { 'aria-labelledby': 'trust-threshold-heading' } }}
              getAriaValueText={(v) => t('a11y_trust_threshold_value', { value: v, total: totalTrustPoints })}
            />
          </Box>
        </Box>
      </Paper>

      <Paper component='section' aria-labelledby='trust-network-heading' elevation={0} className={classes.section} sx={{ p: 3, bgcolor: 'background.paper', mt: 3 }}>
        <Typography id='trust-network-heading' tabIndex={-1} variant='h4' component='h2' sx={{ mb: 1, '&:focus': { outline: 'none' }, '&:focus-visible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing, outlineOffset: 2 } }}>{t('trust_section_title_network')}</Typography>
        <Typography variant='body2' color='textSecondary' sx={{ mb: 3, maxWidth: '68ch' }}>
          {t('trust_network_description')}
        </Typography>

        {/* UI Controls - Search and Add Buttons */}
        <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2, mb: 2 }}>
          <TextField
            value={search}
            onChange={(e => setSearch(e.target.value))}
            label={t('trust_search_label')}
            placeholder={t('trust_search_placeholder')}
            fullWidth
            type='search'
            autoComplete='off'
            sx={{ flex: 1 }}
            inputRef={searchField.inputRef}
            slotProps={{
              input: {
                startAdornment: <SearchIcon aria-hidden color='action' sx={{ mr: 1 }} />,
                endAdornment: searchField.endAdornment
              },
              htmlInput: searchField.inputProps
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
        <Box flex={1} component='ul' {...roving.containerProps} sx={{ listStyle: 'none', p: 0, m: 0, ...ROVING_LIST_SX }} aria-labelledby='trust-network-heading'>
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
        message={t('trust_snackbar_unsaved')}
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
