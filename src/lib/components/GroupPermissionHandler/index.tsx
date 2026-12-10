import { useState, useEffect, useContext } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox, FormControlLabel, Stack, Typography } from '@mui/material'
import { WalletContext, WalletContextValue } from '../../WalletContext'
import { UserContext, UserContextValue } from '../../UserContext'
import { GroupedPermissions } from '@bsv/wallet-toolbox-client'
import PermissionSheet, { GroupList, PermissionActions, PermissionNote, type GroupRow } from '../permissions/PermissionSheet'
import { useAmountFormat, useBlockApp, useMoreRequestCount, usePromptDuration } from '../permissions/hooks'
import { groupGrantArgs } from '../permissions/promptDuration'
import { groupSessionKeys, sessionGrants } from '../permissions/sessionGrants'
import { currentBlockScope } from '../permissions/blockedApps'
import { specialProtocolName, specialProtocolNote } from '../permissions/protocolKinds'
import { isInsecureOrigin, siteLabel } from '../permissions/site'
import { useSiteLookalike } from '../permissions/LookalikeSiteWarning'
import { ResolvedLabel, type RegistryKind } from '../permissions/registry'
import { ApprovalNotes, useSiteHistory } from '../permissions/ApprovalInsights'
import { CardOutlineIcon, FileTrayOutlineIcon, KeyOutlineIcon, PersonCircleOutlineIcon } from '../icons'

interface SpendingAuthorization {
  amount: number;
  enabled?: boolean;
  description?: string;
  // Avoid using index signature with any
  [key: string]: unknown;
}

interface ProtocolPermission {
  protocolID: [number, string];
  counterparty?: string;
  description?: string;
  enabled?: boolean;
  // Avoid using index signature with any
  [key: string]: unknown;
}

interface BasketAccessItem {
  basket: string;
  description?: string;
  enabled?: boolean;
  // Avoid using index signature with any
  [key: string]: unknown;
}

interface CertificateAccessItem {
  type: string;
  fields?: string[];
  verifierPublicKey?: string;
  description?: string;
  enabled?: boolean;
  // Avoid using index signature with any
  [key: string]: unknown;
}

interface GroupPermissions {
  protocolPermissions?: ProtocolPermission[];
  basketAccess?: BasketAccessItem[];
  certificateAccess?: CertificateAccessItem[];
  spendingAuthorization?: SpendingAuthorization;
}

// We use the structure of requests from the wallet context
// Each request contains requestID, originator and groupPermissions

const GroupPermissionHandler = () => {
  const { t } = useTranslation()
  const {
    groupPermissionRequests,
    advanceGroupQueue,
    managers
  } = useContext<WalletContextValue>(WalletContext)

  const {
    groupPermissionModalOpen
  } = useContext<UserContextValue>(UserContext)

  const [originator, setOriginator] = useState('')
  const [requestID, setRequestID] = useState<string | null>(null)
  const [spendingAuthorization, setSpendingAuthorization] = useState<SpendingAuthorization | undefined>(undefined)
  const [protocolPermissions, setProtocolPermissions] = useState<ProtocolPermission[]>([])
  const [basketAccess, setBasketAccess] = useState<BasketAccessItem[]>([])
  const [certificateAccess, setCertificateAccess] = useState<CertificateAccessItem[]>([])
  const [isGranting, setIsGranting] = useState(false)
  const moreCount = useMoreRequestCount()
  const amounts = useAmountFormat()
  const blockApp = useBlockApp()
  const lookalikeOf = useSiteLookalike(groupPermissionModalOpen ? (originator || groupPermissionRequests[0]?.originator) : undefined)
  // "How long?": Until I lock (always the start: nothing on chain, no fee), For 30 days or Always.
  // While the spending limit is ticked only the stored choices show: the toolbox keeps a spending
  // limit as a stored monthly limit whatever is picked (promptDuration.ts).
  const duration = usePromptDuration('group', groupPermissionRequests[0]?.requestID, groupPermissionRequests.length > 0, !!spendingAuthorization?.enabled, spendingAuthorization?.enabled ? undefined : groupPermissionRequests[0]?.originator)

  // Whether this site has asked or been approved before (counted only while actually shown).
  const { history, approve } = useSiteHistory(
    groupPermissionRequests[0]?.originator,
    groupPermissionModalOpen ? groupPermissionRequests[0]?.requestID : undefined
  )

  const handleCancel = async () => {
    // Deny the current group permission request
    if (requestID) {
      try {
        await managers?.permissionsManager.denyGroupedPermission(requestID)
        console.log('Denying group permission for requestID:', requestID)
      } catch (error) {
        console.error('Error denying group permission:', error)
      }
    }

    advanceGroupQueue(requestID ?? undefined)
  }

  const handleGrant = async () => {
    setIsGranting(true)
    try {
      const granted: GroupPermissions = {
        protocolPermissions: [],
        basketAccess: [],
        certificateAccess: []
      }

      if (
        typeof spendingAuthorization === 'object' &&
        spendingAuthorization?.enabled
      ) {
        const spendingAuthCopy = { ...spendingAuthorization }
        delete spendingAuthCopy.enabled
        granted.spendingAuthorization = spendingAuthCopy
      }

      for (const x of protocolPermissions) {
        if (x.enabled) {
          const xCopy = { ...x }
          delete xCopy.enabled
          granted.protocolPermissions.push(xCopy)
        }
      }

      for (const x of basketAccess) {
        if (x.enabled) {
          const xCopy = { ...x }
          delete xCopy.enabled
          granted.basketAccess.push(xCopy)
        }
      }

      for (const x of certificateAccess) {
        if (x.enabled) {
          const xCopy = { ...x }
          delete xCopy.enabled
          granted.certificateAccess.push(xCopy)
        }
      }

      if (requestID) {
        approve(originator || groupPermissionRequests[0]?.originator)
        try {
          const site = originator || groupPermissionRequests[0]?.originator
          await managers?.permissionsManager.grantGroupedPermission({
            requestID,
            granted: granted as GroupedPermissions,
            ...groupGrantArgs(duration.duration)
          })
          // "Until I lock": the same items keep being answered after the toolbox's session ends.
          if (duration.duration === 'session') sessionGrants.add(groupSessionKeys(granted as any, site, currentBlockScope()))
          duration.commit()
          const detail = { op: 'grant-group', originator: site }
          if (granted.protocolPermissions.length) window.dispatchEvent(new CustomEvent('protocol-permissions-changed', { detail }))
          if (granted.basketAccess.length) window.dispatchEvent(new CustomEvent('basket-access-changed', { detail }))
          if (granted.certificateAccess.length) window.dispatchEvent(new CustomEvent('cert-access-changed', { detail }))
          if (granted.spendingAuthorization) window.dispatchEvent(new CustomEvent('spending-authorization-changed', { detail }))
        } catch (error) {
          console.error('Error granting group permission:', error)
        }
      }

      advanceGroupQueue(requestID ?? undefined)
    } finally {
      setIsGranting(false)
    }
  }

  useEffect(() => {
    // Monitor the group permission requests from the wallet context
    if (groupPermissionRequests && groupPermissionRequests.length > 0) {
      // Get the first group permission request
      const currentRequest = groupPermissionRequests[0]

      // Process the current request
      const processRequest = async () => {
        try {
          // Ensure we have proper typing for the current request
          const { requestID, originator, permissions } = currentRequest
          // Use the permissions property from the request as our groupPermissions
          const groupPermissions = permissions || {
            protocolPermissions: [],
            basketAccess: [],
            certificateAccess: []
          }

          // Set the request ID
          setRequestID(requestID)

          // Set the originator
          setOriginator(originator || '')

          // Set protocol permissions
          setProtocolPermissions(
            (groupPermissions?.protocolPermissions)
              ? groupPermissions.protocolPermissions.map(x => ({ ...x, enabled: true }))
              : []
          )

          // Set basket access permissions
          setBasketAccess(
            (groupPermissions?.basketAccess)
              ? groupPermissions.basketAccess.map(x => ({ ...x, enabled: true }))
              : []
          )

          // Set certificate access permissions
          setCertificateAccess(
            (groupPermissions?.certificateAccess)
              ? groupPermissions.certificateAccess.map(x => ({
                ...x,
                enabled: true,
                fields: Array.isArray(x.fields)
                  ? x.fields
                  : x.fields
                    ? Object.keys(x.fields)
                    : []
              }))
              : []
          )

          // Set spending authorization
          setSpendingAuthorization(
            (groupPermissions?.spendingAuthorization)
              ? { ...groupPermissions.spendingAuthorization, enabled: true }
              : undefined
          )
        } catch (e) {
          console.error('Error processing group permission request:', e)
        }
      }

      processRequest()
    } else {
      // Reset the dialog when there are no requests
      setOriginator('')
      setRequestID(null)
      setSpendingAuthorization(undefined)
      setProtocolPermissions([])
      setBasketAccess([])
      setCertificateAccess([])
    }
  }, [groupPermissionRequests, advanceGroupQueue])

  const toggleProtocolPermission = (index: number) => {
    setProtocolPermissions(prevPerms => {
      const newPerms = [...prevPerms]
      if (newPerms[index]) {
        newPerms[index] = { ...newPerms[index], enabled: !newPerms[index].enabled }
      }
      return newPerms
    })
  }

  const toggleCertificateAccess = (index: number) => {
    setCertificateAccess(prevAccess => {
      const newAccess = [...prevAccess]
      if (newAccess[index]) {
        newAccess[index] = {
          ...newAccess[index],
          enabled: !newAccess[index].enabled
        }
      }
      return newAccess
    })
  }

  const toggleBasketAccess = (index: number) => {
    setBasketAccess(prevAccess => {
      const newAccess = [...prevAccess]
      if (newAccess[index]) {
        newAccess[index] = { ...newAccess[index], enabled: !newAccess[index].enabled }
      }
      return newAccess
    })
  }

  const site = siteLabel(originator)
  const insecure = isInsecureOrigin(originator)
  // Sharing details or setting a spending limit starts on "Don't allow"; the rest on Connect.
  const risky = certificateAccess.length > 0 || !!spendingAuthorization

  /** One requested item: its checkbox, named by the item (registry name, icon, raw ID) and its reason (WCAG 1.3.1, 4.1.2). */
  const item = (key: string, checked: boolean | undefined, onToggle: () => void, kind: RegistryKind, id: string, reasonLabel: string, reason?: string, level?: number) => {
    // Transaction labels and data masking read as what they do; the app's reason comes first.
    const special = kind === 'protocol' ? specialProtocolNote(t, id, level) : undefined
    return (
    <FormControlLabel
      key={key}
      sx={{ alignItems: 'flex-start', mx: 0, my: 0.25, '& .MuiFormControlLabel-label': { pt: 1, minWidth: 0 } }}
      control={<Checkbox checked={!!checked} onChange={onToggle} disabled={isGranting} />}
      label={<>
        <Typography component='span' variant='body2' sx={{ display: 'block', fontWeight: 600 }}><ResolvedLabel kind={kind} id={id} level={level} fallbackName={kind === 'protocol' ? specialProtocolName(t, id, level) : undefined} /></Typography>
        {reason && <Typography component='span' variant='caption' color='text.secondary' sx={{ display: 'block', overflowWrap: 'anywhere' }}>{reasonLabel}{reason}</Typography>}
        {special && <Typography component='span' variant='caption' color='text.secondary' sx={{ display: 'block', overflowWrap: 'anywhere' }}>{special}</Typography>}
      </>}
    />
    )
  }

  const certificateFields = [...new Set(certificateAccess.flatMap(x => x.fields ?? []))]
  const rows: GroupRow[] = []
  if (spendingAuthorization) {
    rows.push({
      key: 'spend',
      icon: <CardOutlineIcon />,
      label: t('perm_group_spend', { amount: amounts.text(spendingAuthorization.amount) }),
      content: (
        <FormControlLabel
          sx={{ mx: 0 }}
          control={<Checkbox
            checked={!!spendingAuthorization.enabled}
            onChange={() => setSpendingAuthorization(prev => ({ ...prev, enabled: !prev.enabled }))}
            disabled={isGranting}
          />}
          label={<span>{t('group_spending_authorization_text', { amount: spendingAuthorization.amount })}</span>}
        />
      )
    })
  }
  if (protocolPermissions.length > 0) {
    rows.push({
      key: 'protocols',
      icon: <KeyOutlineIcon />,
      label: t('perm_group_protocols', { count: protocolPermissions.length }),
      content: (
        <Stack>
          <Typography variant='caption' component='p' color='text.secondary'>{t('group_protocol_permissions_description')}</Typography>
          {protocolPermissions.map((x, i) => item(`p${i}`, x.enabled, () => toggleProtocolPermission(i), 'protocol', x.protocolID[1], t('group_protocol_reason_label'), x.description, x.protocolID[0]))}
        </Stack>
      )
    })
  }
  if (basketAccess.length > 0) {
    rows.push({
      key: 'baskets',
      icon: <FileTrayOutlineIcon />,
      label: t('perm_group_baskets', { count: basketAccess.length }),
      content: (
        <Stack>
          <Typography variant='caption' component='p' color='text.secondary'>{t('group_basket_access_description')}</Typography>
          {basketAccess.map((x, i) => item(`b${i}`, x.enabled, () => toggleBasketAccess(i), 'basket', x.basket, t('group_basket_reason_label'), x.description))}
        </Stack>
      )
    })
  }
  if (certificateAccess.length > 0) {
    rows.push({
      key: 'certificates',
      icon: <PersonCircleOutlineIcon />,
      label: certificateFields.length
        ? t('perm_group_details', { fields: certificateFields.join(', ') })
        : t('perm_group_certificates', { count: certificateAccess.length }),
      content: (
        <Stack>
          <Typography variant='caption' component='p' color='text.secondary'>{t('group_certificate_access_description')}</Typography>
          {certificateAccess.map((x, i) => item(`c${i}`, x.enabled, () => toggleCertificateAccess(i), 'certificate', x.type, t('group_certificate_reason_label'), x.description))}
        </Stack>
      )
    })
  }

  return (
    <PermissionSheet
      open={groupPermissionModalOpen && groupPermissionRequests.length > 0}
      onClose={handleCancel} // Escape, the close button and dragging the sheet down all count as "deny all"
      // Not dismissible while the grant is in flight (the buttons are disabled too).
      busy={isGranting}
      originator={originator || groupPermissionRequests[0]?.originator || 'unknown'}
      moreCount={moreCount}
      question={t('perm_q_connect', { site })}
      summaryId='group-permission-summary'
      scope={duration.scope}
      actions={
        <PermissionActions
          denyLabel={t('dont_allow')}
          onDeny={handleCancel}
          primaryLabel={insecure || lookalikeOf ? t('perm_allow_anyway') : t('perm_connect')}
          onPrimary={handleGrant}
          requestKey={requestID ?? undefined}
          denyAutoFocus={risky}
          primaryAutoFocus={!risky}
          deliberate={!!lookalikeOf}
          onBlock={() => void blockApp(originator || groupPermissionRequests[0]?.originator)}
          site={site}
          disabled={isGranting}
          primaryBusy={isGranting}
          busyLabel={t('group_permission_granting_button')}
        />
      }
    >
      {/* Each row opens to the items it covers, each with its own checkbox, all selected to start. */}
      <GroupList key={requestID ?? ''} rows={rows} />
      <PermissionNote>{t('group_permission_intro_text')}</PermissionNote>
      {!spendingAuthorization && <PermissionNote>{t('perm_no_payment')}</PermissionNote>}
      <ApprovalNotes history={history} />
    </PermissionSheet>
  )
}

export default GroupPermissionHandler