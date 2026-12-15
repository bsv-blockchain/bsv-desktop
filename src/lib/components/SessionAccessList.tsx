/**
 * "Until you lock" on an app's access page: what the app may do right now without anything saved
 * in the wallet, and End now. Two sources, shown as one list:
 *  - "Until I lock" approvals (permissions/sessionGrants.ts), single and grouped;
 *  - the toolbox's own session grants (`listSessionPermissions`: a grouped "Until I lock" before
 *    it is renewed, and data masking approvals).
 * End now forgets both for this app on this profile. Nothing shows when there is nothing.
 */
import { useContext, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Box, Button, Stack, Typography, type SxProps, type Theme } from '@mui/material'
import { WalletContext } from '../WalletContext'
import { blockHost, currentBlockScope } from './permissions/blockedApps'
import { sessionGrants, type SessionEntry } from './permissions/sessionGrants'
import { ResolvedLabel } from './permissions/registry'
import { specialProtocolName } from './permissions/protocolKinds'

type ToolboxSession = { request?: { type?: string; originator?: string; protocolID?: [number, string]; counterparty?: string; basket?: string; certificate?: { certType?: string } } }

function fromToolbox (grant: ToolboxSession): SessionEntry | null {
  const r = grant?.request
  if (r?.type === 'protocol' && Array.isArray(r.protocolID)) return { kind: 'protocol', level: r.protocolID[0], name: String(r.protocolID[1]), counterparty: String(r.counterparty ?? '') }
  if (r?.type === 'basket' && r.basket) return { kind: 'basket', name: r.basket }
  if (r?.type === 'certificate' && r.certificate?.certType) return { kind: 'certificate', name: r.certificate.certType }
  return null
}

const entryKey = (e: SessionEntry) => e.kind === 'protocol' ? `p|${e.level}|${e.name}` : `${e.kind}|${e.name}`

export default function SessionAccessList ({ originator, sx }: { originator: string; sx?: SxProps<Theme> }) {
  const { t } = useTranslation()
  const { managers } = useContext(WalletContext)
  const manager = managers.permissionsManager as any
  const [tick, setTick] = useState(0)
  const host = blockHost(originator)

  useEffect(() => {
    const refresh = () => setTick(n => n + 1)
    const off = sessionGrants.subscribe(refresh)
    // The toolbox's sessions run out on their own; look again now and then.
    const timer = setInterval(refresh, 30_000)
    const events = ['protocol-permissions-changed', 'basket-access-changed', 'cert-access-changed']
    events.forEach(name => window.addEventListener(name, refresh))
    return () => { off(); clearInterval(timer); events.forEach(name => window.removeEventListener(name, refresh)) }
  }, [])

  const entries = useMemo(() => {
    const scope = currentBlockScope()
    const all: SessionEntry[] = [...sessionGrants.entries(host, scope)]
    let toolbox: ToolboxSession[] = []
    try { toolbox = manager?.listSessionPermissions?.() ?? [] } catch { /* an older toolbox */ }
    for (const grant of toolbox) {
      if (blockHost(grant?.request?.originator) !== host) continue
      const entry = fromToolbox(grant)
      if (entry) all.push(entry)
    }
    const seen = new Set<string>()
    return all.filter(e => { const k = entryKey(e); if (seen.has(k)) return false; seen.add(k); return true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [host, manager, tick])

  if (!host || entries.length === 0) return null

  const endNow = () => {
    sessionGrants.forgetApp(host, currentBlockScope())
    try { manager?.revokeSessionPermissions?.(originator) } catch { /* nothing held */ }
    setTick(n => n + 1)
  }

  // Laid out as the page's other lists ("Kept on this computer"): a heading, one line, the rows.
  return (
    <Box component="section" aria-labelledby="session-access-title" sx={sx}>
      <Stack direction="row" alignItems="flex-end" justifyContent="space-between" gap={2} sx={{ mb: 1.5 }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography id="session-access-title" variant="h3" component="h2" sx={{ mb: 0.5, textWrap: 'balance' }}>{t('app_access_session_title')}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ maxWidth: '64ch', textWrap: 'pretty' }}>{t('app_access_session_desc')}</Typography>
        </Box>
        <Button variant="outlined" onClick={endNow} sx={{ flexShrink: 0 }}>{t('app_access_session_end')}</Button>
      </Stack>
      <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, bgcolor: 'background.paper', borderRadius: 4, overflow: 'hidden' }}>
        {entries.map((entry, i) => (
          <Box component="li" key={entryKey(entry)} sx={{ px: 2.5, py: 1.75, typography: 'subtitle1', minWidth: 0, borderTop: i ? theme => `1px solid ${theme.tokens.hairline}` : 'none' }}>
            <ResolvedLabel kind={entry.kind} id={entry.name} level={entry.kind === 'protocol' ? entry.level : undefined}
              fallbackName={entry.kind === 'protocol' ? specialProtocolName(t, entry.name, entry.level) : undefined} />
          </Box>
        ))}
      </Box>
    </Box>
  )
}
