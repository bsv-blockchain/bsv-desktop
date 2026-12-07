/* eslint-disable indent */
/* eslint-disable react/prop-types */
import { useState, useContext, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography, Box, Paper, Button } from '@mui/material'
import Grid2 from '@mui/material/Grid2'
import { makeStyles } from '@mui/styles'
import style from './style.js'

import { WalletContext } from '../../../WalletContext.js'
import { ProtoWallet, VerifiableCertificate } from '@bsv/sdk'
import CertificateCard from './CertificateCard.js'
import YouCard from './YouCard'
import { EmptyState } from '../../../components/art/EmptyState'
import { CertificatesArt } from '../../../components/art/CertificatesArt'
import { CopyOutlineIcon, EyeOutlineIcon, KeyOutlineIcon } from '../../../components/icons'
import { usePageCommands, type Command } from '../../../components/shell/commands'
import { copyFromCommand } from '../copyCommand'
import CopyButton from '../../../components/CopyButton'
import { SkeletonBlock, SkeletonCard, SkeletonRegion } from '../../../components/Skeleton'
import LoadFailed from '../LoadFailed'
import { createServices } from '../../../services/createServices'
import { checkRevocationOnce, isNotRevocable, type RevocationServices, type RevocationStatus } from './certificateStatus'

const useStyles = makeStyles((style as any), {
  name: 'MyIdentity'
})

const MyIdentity = () => {
  const { t } = useTranslation()
  const { managers, network, chain, networkSettings, adminOriginator, activeProfile, loginType } = useContext(WalletContext)
  const isDirectKey = loginType === 'direct-key'

  const [search, setSearch] = useState('')
  const [addPopularSigniaCertifiersModalOpen, setAddPopularSigniaCertifiersModalOpen] = useState(false)
  const [certificates, setCertificates] = useState([])
  const [primaryIdentityKey, setPrimaryIdentityKey] = useState('...')
  const [privilegedIdentityKey, setPrivilegedIdentityKey] = useState('...')
  /** the certificate list is being read (cached certificates, if any, show meanwhile) */
  const [certsLoading, setCertsLoading] = useState(true)
  const [certsError, setCertsError] = useState(false)
  /** bumped by Try again, to read the certificates once more */
  const [attempt, setAttempt] = useState(0)
  const classes = useStyles()

  // Whether each certificate's certifier has revoked it: looked up once per session (certificateStatus.ts),
  // in the background and capped at 3 s each. Only "revoked" is shown; a failed look says nothing.
  const [revocation, setRevocation] = useState<Record<string, RevocationStatus>>({})
  const revocationServices = useMemo(() => {
    try { return createServices(chain, undefined, networkSettings?.[chain]) as unknown as RevocationServices } catch { return null }
  }, [chain, networkSettings])
  useEffect(() => {
    if (!revocationServices) return
    let alive = true
    for (const cert of certificates) {
      const outpoint = cert?.revocationOutpoint
      if (!outpoint || isNotRevocable(outpoint)) continue
      void checkRevocationOnce(revocationServices, chain, outpoint).then(status => {
        if (alive) setRevocation(current => current[outpoint] === status ? current : { ...current, [outpoint]: status })
      })
    }
    return () => { alive = false }
  }, [certificates, revocationServices, chain])

  useEffect(() => {
    if (typeof adminOriginator === 'string') {
      if(!isDirectKey && !activeProfile)
      {
        return
      }
      const profileId = activeProfile?.id ?? 'direct-key'
      console.log("AP", profileId)
      const cacheKey = `provenCertificates_${profileId}`
      // A read still running for the profile that was open, or a page that has gone, changes nothing.
      let alive = true

      const getProvenCertificates = async () => {
        setCertsLoading(true)
        setCertsError(false)
        try {
        // Attempt to load the proven certificates from cache
        const cachedProvenCerts = window.localStorage.getItem(cacheKey)
        // Another profile's certificates never stay up while this one's are read.
        setCertificates(cachedProvenCerts ? JSON.parse(cachedProvenCerts) : [])

        // Find and prove certificates if not in cache
        const certs = await managers.permissionsManager.listCertificates({
          certifiers: [],
          types: [],
          limit: 100
        }, adminOriginator)
        const provenCerts = []
        if (certs && certs.certificates && certs.certificates.length > 0) {
          for (const certificate of certs.certificates) {
            try {
              const fieldsToReveal = Object.keys(certificate.fields)
              const proof = await managers.permissionsManager.proveCertificate({
                certificate,
                fieldsToReveal,
                verifier: '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798' // anyone public key
              }, adminOriginator)
              const decrypted = await (new VerifiableCertificate(
                certificate.type,
                certificate.serialNumber,
                certificate.subject,
                certificate.certifier,
                certificate.revocationOutpoint,
                certificate.fields,
                proof.keyringForVerifier,
                certificate.signature
              )).decryptFields(new ProtoWallet('anyone'))
              provenCerts.push({
                ...certificate,
                decryptedFields: decrypted
              })
            } catch (e) {
              console.error(e)
            }
          }
          if (provenCerts.length > 0 && alive) {
            setCertificates(provenCerts)
            window.localStorage.setItem(cacheKey, JSON.stringify(provenCerts))
          }
        }
        } catch (e) {
          console.error('[MyIdentity] Certificates failed to load:', e)
          if (alive) setCertsError(true)
        } finally {
          if (alive) setCertsLoading(false)
        }
      }

      getProvenCertificates()

      // Set primary identity key
      const setIdentityKey = async () => {
        const { publicKey: identityKey } = await managers.permissionsManager.getPublicKey({ identityKey: true }, adminOriginator)
        if (alive) setPrimaryIdentityKey(identityKey)
      }

      setIdentityKey().catch(e => console.error('[MyIdentity] Identity key failed to load:', e))
      return () => { alive = false }
    }
  }, [setCertificates, setPrimaryIdentityKey, adminOriginator, activeProfile, isDirectKey, attempt])

  const handleRevealPrivilegedKey = async () => {
    const { publicKey } = await managers.permissionsManager.getPublicKey({
      identityKey: true,
      privileged: true,
      privilegedReason: t('identity_button_privileged_key_reason')
    }, adminOriginator)
    setPrivilegedIdentityKey(publicKey)
  }

  // A certificate removed from this wallet (relinquished) leaves the list and this profile's cache.
  const handleCertificateRevoke = (removed: { serialNumber?: string } | string) => {
    const serialNumber = typeof removed === 'string' ? removed : removed?.serialNumber
    setCertificates(prevCertificates => {
      const updatedCertificates = prevCertificates.filter(cert =>
        cert.serialNumber !== serialNumber
      )

      // Update this profile's cached certificates (the key the page reads on open)
      window.localStorage.setItem(`provenCertificates_${activeProfile?.id ?? 'direct-key'}`, JSON.stringify(updatedCertificates))

      return updatedCertificates
    })
  }

  // From the ⌘K palette: copy the identity keys once they have loaded.
  const keyReady = (key: string) => !!key && key !== '...'
  usePageCommands('identity', [
    ...(keyReady(primaryIdentityKey) ? [{ id: 'identity.copy-key', title: t('cmd_identity_copy_key'), section: 'page', icon: CopyOutlineIcon, keywords: ['public key', 'identity'], perform: () => void copyFromCommand(primaryIdentityKey, t) } satisfies Command] : []),
    ...(keyReady(privilegedIdentityKey) ? [{ id: 'identity.copy-privileged-key', title: t('a11y_identity_copy_privileged_key'), section: 'page', icon: KeyOutlineIcon, perform: () => void copyFromCommand(privilegedIdentityKey, t) } satisfies Command] : []),
  ], [t, primaryIdentityKey, privilegedIdentityKey])

  const shownCertificates = certificates.filter(x => {
    if (!search) {
      return true
    }
    // filter...
    return false
    // return x.name.toLowerCase().indexOf(search.toLowerCase()) !== -1 || x.note.toLowerCase().indexOf(search.toLowerCase()) !== -1
  })

  return (
    <div className={classes.root}>
      <Typography variant="h1" color="textPrimary" sx={{ mb: 1 }}>
        {network === 'testnet' ? t('identity_page_title_testnet') : t('identity_page_title_mainnet')}
      </Typography>
      <Typography variant="body1" color="textSecondary" sx={{ mb: 4, maxWidth: '68ch' }}>
        {t('identity_page_description')}
      </Typography>

      <YouCard identityKey={primaryIdentityKey} />

      {/* The privileged key, for apps that ask for it explicitly: tucked away, revealed on request. */}
          {!isDirectKey && (
            <Box component="details" sx={{ mb: 3, px: 3, py: 2, borderRadius: 4, bgcolor: 'background.paper', '& > summary': { cursor: 'pointer', typography: 'subtitle2', color: 'text.secondary', listStyle: 'revert' } }}>
            <Typography component="summary">{t('identity_privileged_summary')}</Typography>
            <Box sx={{ mt: 1.5 }}>
            <>
              <Typography variant="subtitle2" color="textSecondary" sx={{ mb: 1 }}>
                {t('identity_label_privileged_key')}
              </Typography>
              <Box sx={{ display: 'flex', alignItems: 'center' }}>
                {privilegedIdentityKey === '...' ? (
                  <Button
                    variant="outlined"
                    startIcon={<EyeOutlineIcon aria-hidden />}
                    onClick={handleRevealPrivilegedKey}
                    size="small"
                    sx={{ mr: 1 }}
                  >
                    {t('identity_button_reveal_key')}
                  </Button>
                ) : (
                  <>
                    <Typography
                      variant="body2"
                      sx={{
                        fontFamily: theme => theme.fonts.mono,
                        bgcolor: 'action.hover',
                        py: 1,
                        px: 2,
                        borderRadius: 1,
                        flexGrow: 1,
                        minWidth: 0,
                        wordBreak: 'break-all'
                      }}
                    >
                      {privilegedIdentityKey}
                    </Typography>
                    <CopyButton value={privilegedIdentityKey} label={t('a11y_identity_copy_privileged_key')} sx={{ ml: 1 }} />
                  </>
                )}
              </Box>
            </>
            </Box>
            </Box>
          )}

      <Paper component="section" aria-labelledby="identity-certificates-heading" elevation={0} className={classes.section} sx={{ p: 3, bgcolor: 'background.paper' }}>
        <Typography id="identity-certificates-heading" variant="h4" component="h2" sx={{ mb: 1 }}>
          {t('identity_section_title_certificates')}
        </Typography>
        <Typography variant="body2" color="textSecondary" sx={{ mb: 3, maxWidth: '68ch' }}>
          {t('identity_section_description_certificates')}
        </Typography>

        {/* Skeletons only while nothing is showing yet; cached certificates stay up while the list refreshes. */}
        {certificates.length === 0 && certsLoading ? (
          <SkeletonRegion label={t('identity_loading_certificates')}>
            <Grid2 container spacing={2} columns={{ xs: 1, sm: 1, md: 1, lg: 2 }}>
              {[0, 1].map(i => <Grid2 key={i} size={1}><SkeletonCard /></Grid2>)}
            </Grid2>
          </SkeletonRegion>
        ) : certificates.length === 0 && certsError ? (
          <LoadFailed compact title={t('identity_certificates_load_failed')} onRetry={() => setAttempt(n => n + 1)} />
        ) : (
          <>
            <Grid2 container spacing={2} columns={{ xs: 1, sm: 1, md: 1, lg: 2 }}>
              {shownCertificates.map((cert) => (
                <Grid2 key={cert.serialNumber} size={1}>
                  <CertificateCard certificate={cert} canRevoke={true} onRevoke={handleCertificateRevoke} revoked={revocation[cert.revocationOutpoint] === 'revoked'} />
                </Grid2>
              ))}
            </Grid2>

            {shownCertificates.length === 0 && (
              <EmptyState compact art={<CertificatesArt />} title={t('empty_certificates_title')} body={t('empty_certificates_body')} headingComponent="h3" action={{ label: t('identity_get_certified'), to: '/dashboard/apps?tab=discover&search=certif' }} />
            )}
          </>
        )}
      </Paper>
    </div>
  )
}

export default MyIdentity
