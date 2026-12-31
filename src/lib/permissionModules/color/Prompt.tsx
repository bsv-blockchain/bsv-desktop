/**
 * Consent prompt for the color permission module (BRC-207): `color_send`,
 * `color_signature`, `color_access` and `color_relinquish` (contract §2.5,
 * Revision 3: offline receipts are credited by the host runtime, not prompted).
 *
 * The message is turned into a `ColorConsentView` BEFORE anything is queued.
 * A message the view cannot present faithfully (`InvalidColorRequestError`,
 * or any other failure) is declined without opening a dialog: the user is
 * never asked to approve a figure the wallet could not verify.
 *
 * Prompts are FIFO, so concurrent app calls never replace an unanswered
 * request. A decision is taken once (a double click on Approve is a no-op);
 * closing, Escape and unmounting all answer `false`.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Alert, Box, Chip, Stack, Typography, useMediaQuery } from '@mui/material'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { useTranslation } from 'react-i18next'

import type { PermissionPromptHandler, PermissionPromptProps } from '../types'
import { READ_GRANT_MS } from './consentGate'
import { buildColorConsentView, type ColorConsentView } from './consentView'
import { colorTrial, studioHost } from '../../../../integrations/color-ttn/bridge'
import { colorTokens } from '../../components/themeTokens'
import { createAppTheme } from '../../components/Theme'
import { fontMono } from '../../components/themeTypography'
import PermissionSheet, { PermissionActions, PermissionDetails, PermissionNote } from '../../components/permissions/PermissionSheet'
import { isInsecureOrigin, siteLabel } from '../../components/permissions/site'
import { useSiteLookalike } from '../../components/permissions/LookalikeSiteWarning'

type PendingPrompt = { id: number; signal?: AbortSignal; app: string; view: ColorConsentView; resolve: (allowed: boolean) => void }

/**
 * Builds the view for `message` and hands it to `enqueue` (the dialog queue).
 * Resolves `true` only for an explicit boolean approval. An invalid message
 * resolves `false` without calling `enqueue` and logs one warning naming the
 * offending field; an `enqueue` failure is also a decline.
 */
export async function handleColorPromptMessage (
  message: string,
  enqueue: (view: ColorConsentView) => Promise<boolean>
): Promise<boolean> {
  let view: ColorConsentView
  try {
    view = buildColorConsentView(message)
  } catch (error) {
    // Matched by name, never instanceof across bundles (D22).
    const name = (error as { name?: unknown } | null)?.name
    const text = (error as { message?: unknown } | null)?.message
    console.warn(
      name === 'InvalidColorRequestError'
        ? 'Declined a color consent request the wallet could not verify:'
        : 'Declined a color consent request that could not be displayed:',
      typeof text === 'string' ? text : String(error)
    )
    return false
  }
  try {
    return (await enqueue(view)) === true
  } catch (error) {
    console.error('Color consent prompt failed; the request is declined', error)
    return false
  }
}

const descriptions: Record<Exclude<ColorConsentView['type'], 'color_access'>, string> = {
  color_send: 'This app wants to create a token transaction. Review every asset, output and fee before approving.',
  color_signature: 'This app wants your wallet to sign token inputs of a transaction. Review every asset before approving. This approves these signatures only.',
  color_relinquish: 'This app wants to remove this token holding from your wallet.'
}

const HANDOFF_NOTE = "Your wallet signs the transaction and hands it to the recipient. It's submitted to the overlay after the recipient receives it."

const boxSx = { p: 2, bgcolor: 'action.hover', borderRadius: 3 } as const
// fontMono directly (not theme.fonts): ColorConsentDetails also renders outside the app theme.
const monoSx = { fontFamily: fontMono, overflowWrap: 'anywhere' } as const
const testSats = (value: number) => Math.abs(value).toLocaleString() + (Math.abs(value) === 1 ? ' TTN sat' : ' TTN sats')
const sats = (value: number) => `${value} ${value === 1 ? 'sat' : 'sats'}`

const Row: React.FC<{ label: string; value: React.ReactNode; mono?: boolean; strong?: boolean }> = ({ label, value, mono, strong }) => (
  <Stack direction="row" justifyContent="space-between" spacing={1} useFlexGap flexWrap="wrap">
    <Typography variant="body2" color="text.secondary" sx={{ flexShrink: 0 }}>{label}</Typography>
    <Typography variant={strong ? 'subtitle2' : 'body2'} sx={{ textAlign: 'right', overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums', ...(mono ? monoSx : {}) }}>{value}</Typography>
  </Stack>
)

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <Box sx={boxSx}>
    <Stack spacing={1}>
      {/* Section titles are headings under the dialog title (WCAG 1.3.1, 2.4.6). */}
      <Typography component="h3" variant="h5" sx={{ overflowWrap: 'anywhere' }}>{title}</Typography>
      {children}
    </Stack>
  </Box>
)

/** The prompt body. Presentational, no Dialog, so it renders on the server. */
export const ColorConsentDetails: React.FC<{ view: ColorConsentView }> = ({ view }) => {
  const { t } = useTranslation()
  const { satoshis, access, relinquish, deploy } = view
  // Only collapse the inventory selector. Keep every explicit
  // asset, role and history filter visible without another click.
  const inventory = access?.basket === 'p color assets' && access.labels === undefined &&
    access.assetId === undefined && access.role === undefined
  return (
    <Stack spacing={2.5}>
      <Typography id="color-permission-description" variant="body2" color="text.secondary">
        {view.type === 'color_access' ? t('perm_token_read_time', { minutes: READ_GRANT_MS / 60_000 })
          : colorTrial && view.issuanceCost ? 'These test tokens stay in this wallet.' : descriptions[view.type]}
      </Typography>
      {colorTrial && view.issuanceCost && deploy && <Section title="Fixed supply · TTN">
        <Row label="Added to this wallet" value={deploy.amount.replace(/ base units$/, ' units')} strong />
        <Row label="Wallet debit" value={testSats(view.issuanceCost.debit)} strong />
        <Row label="Network fee" value={testSats(satoshis!.fee)} />
        <Row label="Storage fee" value={testSats(view.issuanceCost.storage)} />
        <Row label="Held with tokens" value={testSats(1)} />
        <Typography variant="caption" color="text.secondary">You can’t increase this supply later.</Typography>
      </Section>}
      {studioHost && view.studioTransfer && <Section title="Recipient · TTN test network">
        <Typography variant="body2" sx={monoSx}>{view.studioTransfer.recipient}</Typography>
        <Row label="Sending" value={view.studioTransfer.units + ' units'} strong />
        <Typography variant="caption" sx={monoSx}>Asset ID · {view.assets[0].assetId}</Typography>
        <Row label={view.studioTransfer.debit < 0 ? 'Wallet credit' : 'Wallet debit'} value={testSats(view.studioTransfer.debit)} strong />
        <Row label="Network fee" value={testSats(satoshis!.fee)} />
        <Row label="Storage fee" value={testSats(view.studioTransfer.storage)} />
        {view.studioTransfer.carrier !== 0 && (
          <Row label={view.studioTransfer.carrier < 0 ? 'Released from tokens' : 'Held with tokens'} value={testSats(view.studioTransfer.carrier)} />
        )}
        <Typography variant="caption" color="text.secondary">
          The wallet verified this key against the funded output. This approval applies once.
          Auto-pay cannot approve token transfers.
        </Typography>
      </Section>}
      {view.handoff && <Alert severity="info">{HANDOFF_NOTE}</Alert>}

      {view.assets.map((asset, index) => (
        <Section key={`${asset.assetId}-${index}`} title={asset.name}>
          {asset.operations.length > 0 && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {asset.operations.map((operation, i) => <Chip key={`${operation}-${i}`} size="small" label={operation} />)}
            </Stack>
          )}
          {asset.lines.map((line, i) => (
            <Row key={`${line.label}-${i}`} label={line.label} value={line.amount} strong={line.label === 'Sending'} />
          ))}
          {asset.authorities.map((authority, i) => (
            <Row key={`${authority.label}-${i}`} label={authority.label} value={String(authority.count)} />
          ))}
          <Typography variant="caption" color="text.secondary" sx={monoSx}>Asset ID: {asset.assetId}</Typography>
        </Section>
      ))}

      {deploy && !view.issuanceCost && (
        <Section title="New token">
          <Row label="Operation" value={deploy.operation} />
          <Row label="Amount" value={deploy.amount} strong />
          <Row label="Kept by this wallet" value={deploy.owned ? 'Yes' : 'No'} />
        </Section>
      )}

      {view.destinations.length > 0 && (
        <Section title="Outputs">
          {view.destinations.map((destination, i) => (
            <Stack key={`${destination.outputIndex}-${i}`} spacing={0.5}>
              <Row label={`Output ${destination.outputIndex}`} value={sats(destination.satoshis)} />
              {destination.token && (
                <>
                  <Row label={destination.token.role === 'authority' ? 'Authority' : 'Tokens'} value={destination.token.amount} />
                  <Typography variant="caption" color="text.secondary" sx={monoSx}>Asset ID: {destination.token.assetId}</Typography>
                </>
              )}
            </Stack>
          ))}
        </Section>
      )}

      {satoshis && !view.issuanceCost && (
        <Section title="Satoshis">
          <Row label="Inputs" value={sats(satoshis.inputs)} />
          <Row label="Outputs" value={sats(satoshis.outputs)} />
          <Row label="Network fee" value={sats(satoshis.fee)} strong />
        </Section>
      )}

      {view.signatures.length > 0 && (
        <Section title={`Signatures released: ${view.signatures.length}`}>
          {view.signatures.map((signature, i) => (
            <Typography key={`${signature.outpoint}-${i}`} variant="caption" sx={monoSx}>
              {`Input ${signature.inputIndex}: ${signature.outpoint} (sighash ${signature.sighashType})`}
            </Typography>
          ))}
        </Section>
      )}

      {view.lockTime !== undefined && view.lockTime !== 0 && (
        <Row label="Lock time" value={String(view.lockTime)} />
      )}

      {inventory ? (
        <PermissionDetails rows={[{ label: t('collect_basket'), value: access.basket, mono: true }]} />
      ) : access && (
        <Section title="Requested access">
          {access.basket !== undefined && <Row label="Basket" value={access.basket} mono />}
          {access.labels !== undefined && <Row label="Labels" value={access.labels.length > 0 ? access.labels.join(', ') : 'none'} mono />}
          {access.role !== undefined && <Row label="Role" value={access.role} />}
          {access.assetId !== undefined && <Typography variant="caption" color="text.secondary" sx={monoSx}>Asset ID: {access.assetId}</Typography>}
        </Section>
      )}

      {relinquish && (
        <Section title="Holding">
          <Row label="Role" value={relinquish.role} />
          <Typography variant="caption" sx={monoSx}>Asset ID: {relinquish.assetId}</Typography>
          <Typography variant="caption" color="text.secondary" sx={monoSx}>Outpoint: {relinquish.outpoint}</Typography>
        </Section>
      )}
    </Stack>
  )
}

/** FIFO prompts keep concurrent app calls from replacing an unanswered request. */
export const ColorPermissionPrompt: React.FC<PermissionPromptProps> = (props) => {
  const { t } = useTranslation()
  const narrow = useMediaQuery('(max-width: 400px)')
  // PermissionPromptHost is outside AppThemeProvider. Keep this portal on the
  // app's colour tokens and honor the host's explicit light/dark preference.
  const theme = useMemo(() => {
    const mode = props.paletteMode === 'dark' ? 'dark' : 'light'
    const t = colorTokens[mode]
    // The app theme; this portal may render without the app's CssBaseline, so it carries the focus ring itself (WCAG 2.4.7).
    return createTheme(createAppTheme(mode), {
      components: {
        MuiButtonBase: { styleOverrides: { root: { '&.Mui-focusVisible': { outline: `3px solid ${t.focusRing}`, outlineOffset: 3 } } } }
      }
    })
  }, [props.paletteMode])
  const callbacks = useRef(props)
  callbacks.current = props
  const mounted = useRef(false)
  const sequence = useRef(0)
  const queue = useRef<PendingPrompt[]>([])
  const current = useRef<PendingPrompt | null>(null)
  const inFlight = useRef<PendingPrompt | null>(null)
  const processing = useRef(false)
  const originallyFocused = useRef<boolean | undefined>(undefined)
  const [active, setActive] = useState<PendingPrompt | null>(null)

  const advance = useCallback(async function next (): Promise<void> {
    if (!mounted.current || current.current || processing.current) return
    processing.current = true
    if (queue.current.length === 0) {
      const restoreFocus = originallyFocused.current === false
      originallyFocused.current = undefined
      try {
        if (restoreFocus) await callbacks.current.onFocusRelinquished()
      } catch (error) {
        console.error('Unable to restore focus after color permission prompt', error)
      } finally {
        processing.current = false
      }
      if (queue.current.length > 0) void next()
      return
    }

    const request = queue.current.shift()!
    inFlight.current = request
    try {
      if (originallyFocused.current === undefined) {
        originallyFocused.current = await callbacks.current.isFocused()
        if (mounted.current && !request.signal?.aborted && !originallyFocused.current) await callbacks.current.onFocusRequested()
      }
    } catch (error) {
      console.error('Unable to focus color permission prompt', error)
    } finally {
      inFlight.current = null
      processing.current = false
    }
    if (!mounted.current || request.signal?.aborted) {
      request.resolve(false)
      if (mounted.current) void next()
      return
    }
    current.current = request
    setActive(request)
  }, [])

  const promptHandler = useCallback<PermissionPromptHandler>((app, message, signal) => {
    if (!mounted.current) return Promise.resolve(false)
    return handleColorPromptMessage(message, view => new Promise<boolean>((resolve) => {
      if (!mounted.current || signal?.aborted) {
        resolve(false)
        return
      }
      const request: PendingPrompt = {
        id: ++sequence.current, app, view, signal,
        resolve: allowed => {
          signal?.removeEventListener('abort', cancel)
          resolve(allowed && !signal?.aborted)
        }
      }
      function cancel () {
        queue.current = queue.current.filter(item => item !== request)
        request.resolve(false)
        if (current.current === request) {
          current.current = null
          setActive(null)
          void advance()
        }
      }
      signal?.addEventListener('abort', cancel, { once: true })
      queue.current.push(request)
      void advance()
    }))
  }, [advance])

  const decide = useCallback((allowed: boolean) => {
    const request = current.current
    if (!request || request !== active) return
    // Cleared before resolving, so a second click on the same dialog is a no-op.
    current.current = null
    setActive(null)
    request.resolve(allowed)
    void advance()
  }, [advance, active])

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      current.current?.resolve(false)
      inFlight.current?.resolve(false)
      queue.current.splice(0).forEach(request => request.resolve(false))
      current.current = null
      if (originallyFocused.current === false) {
        void callbacks.current.onFocusRelinquished().catch(error => console.error('Unable to restore focus', error))
      }
      originallyFocused.current = undefined
    }
  }, [])

  const { id, onRegister, onUnregister } = props
  useEffect(() => {
    onRegister(id, promptHandler)
    return () => onUnregister?.(id)
  }, [id, onRegister, onUnregister, promptHandler])

  // The app's address imitates a known site: "Allow anyway", and only by a click.
  const lookalikeOf = useSiteLookalike(active?.app || undefined)
  if (!active) return null
  const { view } = active
  const site = siteLabel(active.app || 'Unknown app')
  // The grant covers both inventory and token history for this origin.
  const read = view.type === 'color_access'

  // BSV Browser's token prompts: the question, then everything the approval moves. Unlike
  // the browser, the review stays open rather than under Details: every asset, output, fee
  // and released signature is shown before Allow (see the module notes above).
  return (
    <ThemeProvider theme={theme}>
      <PermissionSheet
        // Re-arm the click guard even if React batches a cancel and the next prompt.
        key={active.id}
        open
        // Escape, the close button and dragging the sheet down all answer "deny".
        onClose={() => decide(false)}
        originator={active.app || 'Unknown app'}
        moreCount={queue.current.length}
        question={read ? t('perm_q_token_read', { site }) : t('perm_q_tokens', { site })}
        summaryId="color-permission-summary"
        describedBy="color-permission-description"
        // Show amounts, fees and access scope on both approval surfaces.
        showDetailsInPanel
        details={<Box sx={{ mt: read ? 0.5 : 2 }}><ColorConsentDetails view={view} /></Box>}
        actions={
          <PermissionActions
            denyLabel={read ? t('basket_access_deny_button') : t('dont_allow')}
            onDeny={() => decide(false)}
            hideKeyHints={narrow}
            denyAutoFocus
            primaryLabel={isInsecureOrigin(active.app) || lookalikeOf ? t('perm_allow_anyway') : t('allow')}
            onPrimary={() => decide(true)}
            deliberate={!!lookalikeOf}
          />
        }
      >
        <PermissionNote strong>
          {read ? t('perm_token_read_limit') : view.title}
        </PermissionNote>
      </PermissionSheet>
    </ThemeProvider>
  )
}
