import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, Button, TextField, DialogContentText, LinearProgress, InputAdornment, Box } from '@mui/material'

import CustomDialog from '../../../components/CustomDialog'
import { toast } from '../../../utils/toast'
import validateTrust from '../../../utils/validateTrust'
import { Certifier } from '@bsv/wallet-toolbox-client'
import { buildTrustedCertifier } from './certifier'
import { useSubmitShortcut } from '../../../components/shell/useSubmitShortcut'
import SubmitHint, { submitKeyShortcuts } from '../SubmitHint'
import { ChevronDownIcon, ChevronUpIcon, GlobeOutlineIcon, ImageOutlineIcon, KeyOutlineIcon, PersonIcon, ScanOutlineIcon, ShieldCheckmarkOutlineIcon } from '../../../components/icons'

const AddEntityModal = ({
  open, setOpen, trustedEntities, setTrustedEntities
}: { open: boolean, setOpen: Function, trustedEntities: any, setTrustedEntities: Function }) => {
  const { t } = useTranslation()
  const [domain, setDomain] = useState('')
  const [advanced, setAdvanced] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [icon, setIcon] = useState('')
  const [identityKey, setIdentityKey] = useState('')
  const [fieldsValid, setFieldsValid] = useState(false)
  const [loading, setLoading] = useState(false)
  const [domainError, setDomainError] = useState(null)
  const [nameError, setNameError] = useState(null)
  const [iconError, setIconError] = useState(null)
  const [publicKeyError, setPublicKeyError] = useState(null)

  const handleDomainSubmit = async e => {
    e.preventDefault()
    try {
      if (!domain) {
        return
      }
      setLoading(true)
      const controller = new window.AbortController()
      const id = setTimeout(() => controller.abort(), 15000)
      const url = domain.startsWith('http') ? `${domain}/manifest.json` : `https://${domain}/manifest.json`
      const result = await window.fetch(
        url,
        { signal: controller.signal }
      )
      clearTimeout(id)
      const json = await result.json()
      if (!json.babbage || !json.babbage.trust || typeof json.babbage.trust !== 'object') {
        throw new Error(t('a11y_trust_domain_unsupported'))
      }
      await validateTrust(json.babbage.trust)
      setName(json.babbage.trust.name)
      setDescription(json.babbage.trust.note)
      setIcon(json.babbage.trust.icon)
      setIdentityKey(json.babbage.trust.publicKey)
      setFieldsValid(true)
    } catch (e) {
      setFieldsValid(false)
      let msg = e.message
      if (msg === 'The user aborted a request.') {
        msg = t('trust_add_entity_domain_timeout')
      }
      if (msg === 'Failed to fetch') {
        msg = t('trust_add_entity_domain_fetch_failed')
      }
      setDomainError(msg)
    } finally {
      setLoading(false)
    }
  }

  const handleDirectSubmit = async e => {
    e.preventDefault()
    try {
      setLoading(true)
      await validateTrust({
        name,
        icon,
        publicKey: identityKey
      }, { skipNote: true })
      setDescription(name)
      setFieldsValid(true)
    } catch (e) {
      setFieldsValid(false)
      if (e.field) {
        if (e.field === 'name') {
          setNameError(e.message)
        } else if (e.field === 'icon') {
          setIconError(e.message)
        } else { // public key for anything else
          setPublicKeyError(e.message)
        }
      } else {
        setPublicKeyError(e.message) // Public key for other errors
      }
    } finally {
      setLoading(false)
    }
  }

  const handleTrust = async () => {
    setTrustedEntities((entities: Certifier[]) => {
      if (entities.some(x => x.identityKey === identityKey)) {
        toast.error(t('trust_add_entity_duplicate_key'))
        return entities
      }
      setDomain('')
      setName('')
      setDescription('')
      setIdentityKey('')
      setFieldsValid(false)
      setOpen(false)
      return [buildTrustedCertifier({ name, description, icon, identityKey }), ...entities]
    })
  }

  // Cmd/Ctrl+Enter adds the certifier once it has been checked (it still needs Save on the page).
  useSubmitShortcut(() => { void handleTrust() }, open && fieldsValid && !loading)

  return (
    <CustomDialog
      title={t('trust_add_entity_title')}
      open={open}
      onClose={() => setOpen(false)}
      style={{ minWidth: 'lg' }}
      sheet
      actions={<>
        <Button size='large' sx={{ flex: 1 }} onClick={() => setOpen(false)}>{t('trust_add_entity_cancel')}</Button>
        <Button
          size='large'
          sx={{ flex: 1 }}
          disabled={!fieldsValid}
          variant='contained'
          endIcon={<ShieldCheckmarkOutlineIcon aria-hidden />}
          onClick={handleTrust}
          aria-keyshortcuts={fieldsValid ? submitKeyShortcuts() : undefined}
        >
          {t('trust_add_entity_add_certifier')}
          {fieldsValid && <SubmitHint />}
        </Button>
      </>}
    >
        {!advanced &&
          <Box component='form' onSubmit={handleDomainSubmit} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <DialogContentText>{t('trust_add_entity_domain_prompt')}</DialogContentText>
            <Box sx={{ display: 'flex', justifyContent: 'center' }}>
              <TextField
                label={t('trust_add_entity_domain_label')}
                placeholder='trustedentity.com'
                value={domain}
                onChange={e => {
                  setDomain(e.target.value)
                  setDomainError(null)
                  setFieldsValid(false)
                }}
                fullWidth
                autoComplete='url'
                error={!!domainError}
                helperText={domainError}
                variant='outlined'
                slotProps={{
                  formHelperText: { role: 'alert' },
                  input: {
                    startAdornment: (
                      <InputAdornment position='start'>
                        <GlobeOutlineIcon aria-hidden />
                      </InputAdornment>
                    )
                  }
                }}
              />
            </Box>
            {loading
              ? <LinearProgress aria-label={t('a11y_trust_checking_provider')} />
              : <Box sx={{ display: 'flex', justifyContent: 'center' }}>
                <Button
                  variant='contained'
                  size='large'
                  endIcon={<ScanOutlineIcon aria-hidden />}
                  type='submit'
                  disabled={loading}
                >
                  {t('trust_add_entity_get_details')}
                </Button>
              </Box>}
          </Box>}
        {advanced && (
          <Box component='form' onSubmit={handleDirectSubmit} sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <DialogContentText>{t('trust_add_entity_advanced_prompt')}</DialogContentText>
            <TextField
              label={t('trust_add_entity_name_label')}
              placeholder={t('i18nfix_trust_name_placeholder')}
              value={name}
              onChange={e => {
                setName(e.target.value)
                setNameError(null)
                setFieldsValid(false)
              }}
              fullWidth
              error={!!nameError}
              helperText={nameError}
              variant='outlined'
              slotProps={{
                formHelperText: { role: 'alert' },
                input: {
                  startAdornment: (
                    <InputAdornment position='start'>
                      <PersonIcon aria-hidden />
                    </InputAdornment>
                  )
                }
              }}
            />
            <TextField
              label={t('trust_add_entity_icon_label')}
              placeholder='https://trustedentity.com/icon.png'
              value={icon}
              onChange={e => {
                setIcon(e.target.value)
                setIconError(null)
                setFieldsValid(false)
              }}
              fullWidth
              error={!!iconError}
              helperText={iconError}
              variant='outlined'
              slotProps={{
                formHelperText: { role: 'alert' },
                input: {
                  startAdornment: (
                    <InputAdornment position='start'>
                      <ImageOutlineIcon aria-hidden />
                    </InputAdornment>
                  )
                }
              }}
            />
            <TextField
              label={t('trust_add_entity_public_key_label')}
              placeholder='0295bf1c7842d14babf60daf2c733956c331f9dcb2c79e41f85fd1dda6a3fa4549'
              value={identityKey}
              onChange={e => {
                setIdentityKey(e.target.value)
                setPublicKeyError(null)
                setFieldsValid(false)
              }}
              fullWidth
              autoComplete='off'
              spellCheck={false}
              error={!!publicKeyError}
              helperText={publicKeyError}
              variant='outlined'
              slotProps={{
                formHelperText: { role: 'alert' },
                input: {
                  startAdornment: (
                    <InputAdornment position='start'>
                      <KeyOutlineIcon aria-hidden />
                    </InputAdornment>
                  )
                }
              }}
            />
            {loading
              ? <LinearProgress aria-label={t('a11y_trust_checking_provider')} />
              : <Box sx={{ display: 'flex', justifyContent: 'center' }}>
                <Button
                  variant='contained'
                  size='large'
                  endIcon={<ScanOutlineIcon aria-hidden />}
                  type='submit'
                  disabled={loading}
                >
                  {t('trust_add_entity_validate_details')}
                </Button>
              </Box>}
          </Box>
        )}
        <Button
          sx={{ mt: 2 }}
          onClick={() => setAdvanced(x => !x)}
          aria-expanded={advanced}
          startIcon={!advanced ? <ChevronDownIcon aria-hidden /> : <ChevronUpIcon aria-hidden />}
        >
          {advanced ? t('trust_add_entity_hide_advanced') : t('trust_add_entity_show_advanced')}
        </Button>
        {fieldsValid && (
          <Box role='status' sx={{
            padding: 2,
            backgroundColor: theme => theme.tokens.fillTertiary,
            borderRadius: 3,
            marginTop: 2
          }}>
            <Box sx={{
              display: 'grid',
              gridTemplateColumns: '4em 1fr',
              alignItems: 'center',
              gap: 2,
              padding: 1,
              borderRadius: '6px'
            }}>
              <img src={icon} alt='' style={{ width: '4em', height: '4em', borderRadius: '6px' }} />
              <Box>
                <Typography variant='subtitle1'>{name}</Typography>
                <Typography variant='caption' component='p' color='textSecondary' sx={{ wordBreak: 'break-all', mt: 0.25, fontFamily: theme => theme.fonts.mono }}>{identityKey}</Typography>
              </Box>
            </Box>
            <TextField
              sx={{ mt: 2 }}
              value={description}
              onChange={e => setDescription(e.target.value)}
              label={t('trust_add_entity_description_label')}
              fullWidth
              error={description.length < 5 || description.length > 50}
              helperText={description.length < 5 || description.length > 50 ? t('trust_add_entity_description_error') : null}
              variant='outlined'
              slotProps={{
                formHelperText: { role: 'alert' },
                input: {
                  startAdornment: (
                    <InputAdornment position='start'>
                      <PersonIcon aria-hidden />
                    </InputAdornment>
                  )
                }
              }}
            />
          </Box>
        )}
    </CustomDialog>
  )
}
export default AddEntityModal
