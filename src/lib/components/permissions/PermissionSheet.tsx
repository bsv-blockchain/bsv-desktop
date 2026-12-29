/**
 * The layout every permission and spending request shares, after BSV Browser's
 * PermissionSheet (@bsv/expo-wallet-toolbox ui/components/ui/PermissionSheet.tsx).
 * Top to bottom:
 *
 *   who is asking  ·  "Not secure" (http:// sites)  ·  the question  ·  the one value that
 *   matters (an amount)  ·  where a payment leaves you  ·  what is asked for (field chips,
 *   a grouped list)  ·  notes (the wallet's description, the site's reason, renewal)  ·
 *   how long it applies  ·  technical details, collapsed  ·  the two buttons, pinned, and
 *   "Don't allow and block" under them.
 *
 * It sits inside BottomSheet. The question is the sheet's heading and its accessible name;
 * the originator row, the warning and the summary block are its description, so opening a
 * prompt announces who is asking and for what.
 *
 * Keyboard: Esc denies (it closes the sheet, which each handler treats as "deny"), ⌘↵ / Ctrl+↵
 * approves, both shown on their buttons. Focus starts on "Don't allow" for payments and
 * prompts that reveal who you are, and on the approve button for the rest.
 *
 * Presentation only: each handler keeps its own grant and deny calls.
 */
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Box, Button, CircularProgress, Collapse, Typography, type DialogProps } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { Img } from '@bsv/uhrp-react'

import BottomSheet from '../BottomSheet'
import ScopeChoice, { type ScopeOption, type ScopeTrust } from './ScopeChoice'
import { useAppIdentity } from '../AppChip/useAppIdentity'
import { ChevronDownIcon, ChevronUpIcon, WarningOutlineIcon } from '../icons'
import AppTile from '../AppTile'
import { isInsecureOrigin, siteLabel } from './site'
import type { AmountParts, SpendContext } from './hooks'
import { usePrimaryGuard } from './primaryGuard'
import KeyCap from '../shell/KeyCap'
import { ariaKeyShortcuts, isMacPlatform, isSubmitShortcut, isTypingTarget } from '../shell/shortcuts'
import { AppTrustWarning, VerifiedBadge, useAppTrust } from './AppTrustBadge'
import { LookalikeSiteWarning, useSiteLookalike } from './LookalikeSiteWarning'
import { InApprovalPanel, PanelOpenButton, PanelPortal, PanelShell } from './ApprovalPanel'
import { countPanelSheet, useApprovalSurface } from './approvalSurface'

const SheetContext = createContext<{ questionId: string }>({ questionId: '' })

/** Focus ring for the custom controls here, so it shows even without the app's CssBaseline. */
const focusRing = { '&:focus-visible': { outline: (theme: any) => `3px solid ${theme.tokens.focusRing}`, outlineOffset: 2 } } as const

// ---------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------

export interface PermissionSheetProps<K extends string = string> {
  open: boolean
  onClose: () => void
  /** while an answer is in flight: no closing by Escape, scrim, handle or close button */
  busy?: boolean
  hideClose?: boolean
  width?: 'xs' | 'sm' | 'md'
  /** the requesting app, as the request names it */
  originator: string
  /** other requests waiting behind this one ("+N more") */
  moreCount?: number
  /** one sentence, e.g. "Pay example.com?": the heading and the sheet's accessible name */
  question: string
  /** id of the summary block (amount, what is asked for, notes): part of the sheet's description */
  summaryId: string
  /** more ids for the sheet's description, after the summary */
  describedBy?: string
  /** the summary block */
  children?: ReactNode
  /** "Just this time" / "Always for this site" style choice, when the request can be granted either way */
  scope?: { options: ScopeOption<K>[]; value: K; onChange: (key: K) => void; variant?: 'rows' | 'pills'; label?: string; hint?: ReactNode; trust?: ScopeTrust | null } | null
  /**
   * Only Escape answers the sheet (with `onClose`, the deny): the scrim, the handle and the
   * close button do nothing. For a payment, which is answered with its own buttons.
   */
  escapeOnly?: boolean
  /** a PermissionDetails, under the scope choice */
  details?: ReactNode
  /** Keep the breakdown visible in the tray when it affects the payment decision. */
  showDetailsInPanel?: boolean
  /** a PermissionActions */
  actions: ReactNode
  DialogProps?: Partial<DialogProps>
}

export default function PermissionSheet<K extends string> ({
  open, onClose, busy = false, hideClose = false, width = 'sm', originator, moreCount = 0,
  question, summaryId, describedBy, children, scope, details, showDetailsInPanel = false, actions, DialogProps, escapeOnly = false,
}: PermissionSheetProps<K>) {
  const baseId = useId()
  const questionId = `${baseId}-question`
  const originId = `${baseId}-origin`
  const warningId = `${baseId}-warning`
  const lookalikeId = `${baseId}-lookalike`
  const insecure = isInsecureOrigin(originator)
  // The site's address imitates one approved before or one in the app directory (lookalikeSite.ts).
  const lookalikeOf = useSiteLookalike(open ? originator : undefined)
  const describedByIds = [originId, lookalikeOf ? lookalikeId : '', insecure ? warningId : '', summaryId, describedBy].filter(Boolean).join(' ')
  // While the app is in the background: the popup by the tray icon (approvalSurface.ts), same content.
  const surface = useApprovalSurface()
  const inPanel = open && surface.mode === 'panel' && !!surface.root

  const content = (
    <SheetContext.Provider value={{ questionId }}>
      {inPanel
        ? (lookalikeOf ? <LookalikeSiteWarning id={lookalikeId} lookalikeOf={lookalikeOf} mismatch={null} /> : null)
        : <OriginatorRow id={originId} originator={originator} moreCount={moreCount} clearClose={!hideClose} lookalikeOf={lookalikeOf} lookalikeId={lookalikeId} />}
      {insecure && <NotSecureWarning id={warningId} />}
      {/* In the popup the question sits in the header, beside the app's icon. */}
      {!inPanel && (
        <Typography id={questionId} component="h2" variant="h4" sx={{ fontWeight: 400, mb: 1.5, overflowWrap: 'anywhere', textWrap: 'balance' }}>
          <SiteInQuestion question={question} site={siteLabel(originator)} />
        </Typography>
      )}
      <Box id={summaryId}>{children}</Box>
      {scope && <ScopeChoice options={scope.options} value={scope.value} onChange={scope.onChange} labelledBy={questionId} disabled={busy} variant={inPanel || scope.options.every(option => !!option.phrase) ? 'menu' : scope.variant} label={scope.label} trust={scope.trust} />}
      {/* Technical details stay in the app unless the decision depends on them. */}
      {!inPanel && scope?.hint && <Typography variant="caption" component="p" color="text.secondary" aria-live="polite" sx={{ mt: 0.75 }}>{scope.hint}</Typography>}
      {(!inPanel || showDetailsInPanel) && details}
    </SheetContext.Provider>
  )

  useEffect(() => {
    if (!inPanel) return
    countPanelSheet(1)
    return () => countPanelSheet(-1)
  }, [inPanel])
  if (inPanel) {
    return (
      <PanelPortal>
        <PanelShell labelledBy={questionId} describedBy={describedByIds} onEscape={onClose} busy={busy} actions={actions}
          header={<PanelOriginator id={originId} questionId={questionId} question={question} originator={originator} moreCount={moreCount} />}>
          {content}
        </PanelShell>
      </PanelPortal>
    )
  }

  return (
    <BottomSheet
      open={open}
      onClose={escapeOnly ? () => {} : onClose}
      busy={busy}
      hideClose={hideClose || escapeOnly}
      width={width}
      labelledBy={questionId}
      actions={actions}
      DialogProps={{
        ...DialogProps,
        ...(escapeOnly ? { onClose: (_event: unknown, reason: string) => { if (reason === 'escapeKeyDown' && !busy) onClose() } } : {}),
        'aria-describedby': describedByIds,
      }}
    >
      {content}
    </BottomSheet>
  )
}

/**
 * The question with the asking site set apart: the site in bold, the words around it regular,
 * so the address is what stands out. Questions without the site show as they are.
 */
function SiteInQuestion ({ question, site }: { question: ReactNode; site: string }) {
  if (typeof question !== 'string' || !site) return <>{question}</>
  const at = question.indexOf(site)
  if (at < 0) return <>{question}</>
  return <>
    {question.slice(0, at)}
    <Box component="span" sx={{ fontWeight: 700, color: 'text.primary' }}>{site}</Box>
    {question.slice(at + site.length)}
  </>
}

/** The id of the sheet's question, for controls that are named by it. */
export const usePermissionSheet = () => useContext(SheetContext)

// ---------------------------------------------------------------------------
// Who is asking
// ---------------------------------------------------------------------------

function OriginatorRow ({ id, originator, moreCount, clearClose, lookalikeOf, lookalikeId }: { id: string; originator: string; moreCount: number; clearClose: boolean; lookalikeOf: string; lookalikeId: string }) {
  const { t } = useTranslation()
  const site = siteLabel(originator)
  const { parsedLabel, appIconImageUrl, hasFavicon, imageError, setImageError } = useAppIdentity(originator || 'unknown')
  const name = parsedLabel || site
  // Verified when the directory's publisher for this exact site is certified; a warning when the
  // app's name claims another site (appTrust.ts). Never blocks: unknown shows nothing.
  const trust = useAppTrust(originator, parsedLabel || undefined)
  return (<>
    <Box id={id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, mb: 2, pr: clearClose ? 5 : 0, minHeight: 40 }}>
      {/* The app's own icon (its manifest) over the site's favicon, else the lettered tile, as elsewhere in the app. */}
      <Box aria-hidden="true" sx={{ position: 'relative', width: 40, height: 40, flexShrink: 0, borderRadius: '10px', overflow: 'hidden' }}>
        <AppTile name={name} domain={site} size={40} />
        {hasFavicon && !imageError && (
          <Box sx={{ position: 'absolute', inset: 0, bgcolor: theme => theme.tokens.surfaceSunken }}>
            <Img src={appIconImageUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setImageError(true)} />
          </Box>
        )}
      </Box>
      <Box sx={{ minWidth: 0, flex: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
          <Typography component="p" sx={{ fontSize: '0.9375rem', fontWeight: 600, letterSpacing: '-0.1px', overflowWrap: 'anywhere' }}>
            {name}
          </Typography>
          {trust.verified && <VerifiedBadge focusable size="small" />}
        </Box>
        {/* The manifest name is the app's own claim; the host it came from is always shown too. */}
        {name !== site && (
          <Typography component="p" variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{site}</Typography>
        )}
      </Box>
      {moreCount > 0 && (
        <Typography component="span" variant="caption" color="text.secondary" sx={{ flexShrink: 0, ml: 1 }}>
          {t('perm_queue_more', { count: moreCount })}
        </Typography>
      )}
    </Box>
    {/* One card, not two: a look-alike address carries the name claim with it. */}
    {lookalikeOf
      ? <LookalikeSiteWarning id={lookalikeId} lookalikeOf={lookalikeOf} mismatch={trust.nameMismatch ?? null} />
      : <AppTrustWarning mismatch={trust.nameMismatch ?? null} sx={{ mb: 2 }} />}
  </>)
}

/**
 * The popup's header: the app's icon beside the question (which names the site), the app's own
 * name over it when it has one, "+N more" under it when more wait. The look-alike and name-claim
 * warnings show in the content.
 */
function PanelOriginator ({ id, questionId, question, originator, moreCount }: { id: string; questionId: string; question: string; originator: string; moreCount: number }) {
  const { t } = useTranslation()
  const site = siteLabel(originator)
  const { parsedLabel, appIconImageUrl, hasFavicon, imageError, setImageError } = useAppIdentity(originator || 'unknown')
  const name = parsedLabel || site
  const trust = useAppTrust(originator, parsedLabel || undefined)
  // The icon floats left and ↗ right, so the question flows beside them and then the full width.
  return (
    <Box sx={{ flex: 1, minWidth: 0, display: 'flow-root' }}>
      <Box aria-hidden="true" sx={{ float: 'left', position: 'relative', width: 36, height: 36, borderRadius: '9px', overflow: 'hidden', mt: '2px', mr: 1.5, mb: 0.5 }}>
        <AppTile name={name} domain={site} size={36} />
        {hasFavicon && !imageError && (
          <Box sx={{ position: 'absolute', inset: 0, bgcolor: theme => theme.tokens.surfaceSunken }}>
            <Img src={appIconImageUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} onError={() => setImageError(true)} />
          </Box>
        )}
      </Box>
      <PanelOpenButton sx={{ float: 'right', mr: -0.75, mt: -0.25, ml: 0.5 }} />
      {(name !== site || trust.verified) && (
        <Box id={id} sx={{ display: 'flex', alignItems: 'center', gap: 0.5, minWidth: 0 }}>
          {name !== site && <Typography component="p" variant="caption" color="text.secondary" sx={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</Typography>}
          {trust.verified && <VerifiedBadge focusable size="small" />}
        </Box>
      )}
      <Typography id={questionId} component="h2" sx={{ fontSize: '1rem', fontWeight: 400, lineHeight: 1.4, overflowWrap: 'anywhere', textWrap: 'pretty' }}>
        <SiteInQuestion question={question} site={site} />
      </Typography>
      {moreCount > 0 && <Typography component="p" variant="caption" color="text.secondary" sx={{ mt: 0.25 }}>{t('perm_queue_more', { count: moreCount })}</Typography>}
    </Box>
  )
}

// ---------------------------------------------------------------------------
// Not secure (http://): essential, so never collapsed
// ---------------------------------------------------------------------------

function NotSecureWarning ({ id }: { id: string }) {
  const { t } = useTranslation()
  return (
    <Box id={id} sx={{
      display: 'flex', gap: 1, p: 1.5, mb: 2, borderRadius: '12px',
      // A light warning tint; the title stays in primary ink, because warning-coloured text
      // on a warning tint falls under 4.5:1 in light mode (WCAG 1.4.3).
      bgcolor: theme => `color-mix(in srgb, ${theme.tokens.warning} 12%, transparent)`,
    }}>
      <WarningOutlineIcon aria-hidden="true" sx={{ fontSize: 18, mt: '2px', color: theme => theme.tokens.warning }} />
      <Box sx={{ flex: 1, minWidth: 0 }}>
        <Typography component="p" variant="body2" sx={{ fontWeight: 700 }}>{t('perm_not_secure_title')}</Typography>
        <Typography component="p" variant="caption" sx={{ mt: '2px', color: 'text.primary' }}>{t('perm_not_secure_body')}</Typography>
      </Box>
    </Box>
  )
}

// ---------------------------------------------------------------------------
// The one value that matters
// ---------------------------------------------------------------------------

/** The amount at display size, unit smaller in secondary ink, the other unit under it. One accessible label. */
export function AmountBlock ({ parts, secondary, suffix }: { parts: AmountParts; secondary?: string; suffix?: string }) {
  // A suffix ("/month") follows the unit, or the figure when there is none ("$5/month").
  const unit = `${parts.unit}${suffix ?? ''}`
  const spaced = parts.unit ? ` ${unit}` : unit
  const label = [`${parts.value}${spaced}`, secondary].filter(Boolean).join(', ')
  return (
    <Box sx={{ mb: 1.5 }}>
      <Box aria-hidden="true">
        <Typography component="p" sx={{
          fontSize: '2.625rem', fontWeight: 700, lineHeight: 44 / 42, letterSpacing: '-1.1px',
          fontVariantNumeric: 'tabular-nums', color: 'text.primary', overflowWrap: 'anywhere',
        }}>
          {parts.value}
          {unit && <Box component="span" sx={{ fontSize: '1.1875rem', fontWeight: 600, letterSpacing: 0, color: 'text.secondary' }}>{spaced}</Box>}
        </Typography>
        {secondary && <Typography component="p" variant="body2" color="text.secondary" sx={{ mt: '2px', fontVariantNumeric: 'tabular-nums' }}>{secondary}</Typography>}
      </Box>
      <Box component="span" sx={visuallyHidden}>{label}</Box>
    </Box>
  )
}

// ---------------------------------------------------------------------------
// Where a payment leaves you
// ---------------------------------------------------------------------------

export function SpendContextBlock ({ context, amount, format }: {
  context: SpendContext | null
  /** the payment; without it there is no "Balance after" row */
  amount?: number
  format: (sats: number) => string
}) {
  const { t } = useTranslation()
  const compact = useContext(InApprovalPanel)
  if (!context || compact) return null
  const hasAllowance = context.limit != null && context.spent != null
  const hasBalance = context.balance != null && amount != null
  if (!hasAllowance && !hasBalance) return null
  const row = { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2 } as const
  const value = { fontWeight: 600, fontVariantNumeric: 'tabular-nums', textAlign: 'right', flexShrink: 1, overflowWrap: 'anywhere' } as const
  return (
    <Box sx={{ borderTop: '1px solid', borderColor: theme => theme.tokens.separator, pt: 1, mb: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
      {hasAllowance && (
        <>
          <Box sx={row}>
            <Typography component="span" variant="caption" color="text.secondary">{t('perm_allowance_label')}</Typography>
            <Typography component="span" variant="caption" sx={{ ...value, color: 'text.primary' }}>
              {t('perm_allowance_used', { spent: format(context.spent!), limit: format(context.limit!) })}
            </Typography>
          </Box>
          {/* Decorative: the row above says the same in words. */}
          <Box aria-hidden="true" sx={{ height: 4, borderRadius: 2, overflow: 'hidden', mb: 0.5, bgcolor: theme => theme.tokens.surfaceSunken }}>
            <Box sx={{ height: 4, borderRadius: 2, width: `${Math.round(context.percent ?? 0)}%`, bgcolor: theme => theme.tokens.info }} />
          </Box>
        </>
      )}
      {hasBalance && (
        <Box sx={row}>
          <Typography component="span" variant="caption" color="text.secondary">{t('perm_balance_after_label')}</Typography>
          {context.balance! >= amount! ? (
            <Typography component="span" variant="caption" sx={{ ...value, color: 'text.primary' }}>
              {t('perm_about', { amount: format(context.balance! - amount!) })}
            </Typography>
          ) : (
            <Typography component="span" variant="caption" sx={{ ...value, color: theme => theme.tokens.error }}>{t('perm_not_enough')}</Typography>
          )}
        </Box>
      )}
    </Box>
  )
}

// ---------------------------------------------------------------------------
// What is asked for
// ---------------------------------------------------------------------------

export function FieldChips ({ fields }: { fields: string[] }) {
  const { t } = useTranslation()
  if (!fields.length) return null
  return (
    <Box component="ul" aria-label={t('requested_fields')} sx={{ listStyle: 'none', p: 0, m: 0, mb: 1.5, display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
      {fields.map(field => (
        <Box component="li" key={field} sx={{
          px: 1.5, py: 0.5, borderRadius: 999,
          bgcolor: theme => theme.tokens.fillSecondary,
        }}>
          <Typography component="span" variant="body2" color="text.primary" sx={{ overflowWrap: 'anywhere' }}>{field}</Typography>
        </Box>
      ))}
    </Box>
  )
}

export interface GroupRow { key: string; icon: ReactNode; label: ReactNode; content?: ReactNode }

/** A filled list of rows (icon, label, chevron) split by inset hairlines; a row with content opens to show it. */
export function GroupList ({ rows }: { rows: GroupRow[] }) {
  const baseId = useId()
  const [open, setOpen] = useState<Set<string>>(new Set())
  if (!rows.length) return null
  const toggle = (key: string) => setOpen(prev => {
    const next = new Set(prev)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })
  const rowSx = { display: 'flex', alignItems: 'center', gap: 1.5, width: '100%', minHeight: 48, px: 1.5, py: 1, textAlign: 'left' } as const
  return (
    <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mb: 1.5, bgcolor: theme => theme.tokens.surfaceSunken, borderRadius: '12px', overflow: 'hidden' }}>
      {rows.map((row, i) => {
        const expanded = open.has(row.key)
        const regionId = `${baseId}-${row.key}`
        const icon = <Box aria-hidden="true" sx={{ display: 'flex', color: 'text.primary', '& svg': { fontSize: 18 } }}>{row.icon}</Box>
        const label = <Typography component="span" variant="body2" sx={{ flex: 1, minWidth: 0, color: 'text.primary', overflowWrap: 'anywhere' }}>{row.label}</Typography>
        return (
          <Box component="li" key={row.key} sx={{ position: 'relative', '&::before': i > 0 ? { content: '""', position: 'absolute', top: 0, left: theme => theme.spacing(1.5), right: 0, height: '1px', bgcolor: 'divider', pointerEvents: 'none' } : undefined }}>
            {row.content ? (
              <>
                <Box component="button" type="button" aria-expanded={expanded} aria-controls={regionId} onClick={() => toggle(row.key)}
                  sx={{ ...rowSx, border: 0, bgcolor: 'transparent', font: 'inherit', color: 'inherit', cursor: 'pointer', '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, ...focusRing, '&:focus-visible': { ...focusRing['&:focus-visible'], outlineOffset: -3 } }}>
                  {icon}{label}
                  {expanded
                    ? <ChevronUpIcon aria-hidden="true" sx={{ fontSize: 14, color: 'text.secondary' }} />
                    : <ChevronDownIcon aria-hidden="true" sx={{ fontSize: 14, color: 'text.secondary' }} />}
                </Box>
                <Box id={regionId} hidden={!expanded} sx={{ px: 1.5, pb: 1, pl: '50px' }}>{expanded && row.content}</Box>
              </>
            ) : (
              <Box sx={rowSx}>{icon}{label}</Box>
            )}
          </Box>
        )
      })}
    </Box>
  )
}

/** A footnote line in secondary ink: the wallet's description, the site's reason, the renewal note. */
/**
 * What the request does, in one card: the wallet's own sentence first, then the app's reason
 * (its own words, quoted). Either may be missing.
 */
export function PermissionSummary ({ children, reason }: { children?: ReactNode; reason?: string }) {
  const { t } = useTranslation()
  const compact = useContext(InApprovalPanel)
  if (compact || (!children && !reason)) return null
  return (
    <Box sx={{ mb: 1, px: 2, py: 1.5, borderRadius: 3, bgcolor: theme => theme.tokens.fillTertiary }}>
      {children && <Typography component="p" variant="body2" sx={{ color: 'text.primary', overflowWrap: 'anywhere', textWrap: 'pretty' }}>{children}</Typography>}
      {reason && <Typography component="p" variant="body2" color="text.secondary" sx={{ mt: children ? 0.5 : 0, overflowWrap: 'anywhere' }}>{t('perm_reason', { reason })}</Typography>}
    </Box>
  )
}

/** A small note. In the popup only the strong ones (what needs attention) show. */
export function PermissionNote ({ children, strong = false }: { children: ReactNode; strong?: boolean }) {
  const compact = useContext(InApprovalPanel)
  if (compact && !strong) return null
  return (
    <Typography component="p" variant="caption" sx={{ mt: 0.5, color: strong ? 'text.primary' : 'text.secondary', fontWeight: strong ? 600 : 400, overflowWrap: 'anywhere' }}>
      {children}
    </Typography>
  )
}

// ---------------------------------------------------------------------------
// Technical details, collapsed
// ---------------------------------------------------------------------------

export interface DetailRow { label: string; value: ReactNode; mono?: boolean }

/** A small "Details" toggle over a card of label/value rows. Starts closed; key it by request to reset. */
export function PermissionDetails ({ rows, children }: { rows: DetailRow[]; children?: ReactNode }) {
  const { t } = useTranslation()
  const regionId = useId()
  const [expanded, setExpanded] = useState(false)
  if (!rows.length && !children) return null
  return (
    <Box sx={{ mt: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'center' }}>
        <Button
          size="small"
          variant="text"
          onClick={() => setExpanded(e => !e)}
          aria-expanded={expanded}
          aria-controls={regionId}
          endIcon={expanded ? <ChevronUpIcon aria-hidden="true" sx={{ fontSize: '12px !important' }} /> : <ChevronDownIcon aria-hidden="true" sx={{ fontSize: '12px !important' }} />}
          sx={{ color: 'text.secondary', minHeight: 44, px: 1.5 }}
        >
          {t('details')}
        </Button>
      </Box>
      <Collapse in={expanded} id={regionId}>
        <Box sx={{
          mt: 1, px: 2, py: 0.5, borderRadius: '14px',
          bgcolor: theme => theme.tokens.fillTertiary,
        }}>
          {rows.length > 0 && (
            <Box component="dl" sx={{ m: 0 }}>
              {rows.map((row, i) => (
                <Box key={`${row.label}-${i}`} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 2, py: 1.25 }}>
                  <Typography component="dt" variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>{row.label}</Typography>
                  <Typography component="dd" variant="caption" sx={{
                    m: 0, fontWeight: 600, color: 'text.primary', textAlign: 'right', minWidth: 0,
                    fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere',
                    ...(row.mono ? { fontFamily: (theme: any) => theme.fonts?.mono } : {}),
                  }}>
                    {row.value}
                  </Typography>
                </Box>
              ))}
            </Box>
          )}
          {children}
        </Box>
      </Collapse>
    </Box>
  )
}

// ---------------------------------------------------------------------------
// The choice, pinned at the bottom
// ---------------------------------------------------------------------------

export interface PermissionActionsProps {
  denyLabel: string
  onDeny: () => void
  primaryLabel: string
  /** a shorter approve label for the popup by the tray icon, where both buttons share 340px (e.g. "Pay" under the amount) */
  compactPrimaryLabel?: string
  /** Keep the full labels visible when shortcuts would crowd them. */
  hideKeyHints?: boolean
  onPrimary: () => void
  /** both buttons, while an answer is in flight */
  disabled?: boolean
  /** the primary is the one in flight: it shows a spinner and `busyLabel` */
  primaryBusy?: boolean
  busyLabel?: string
  /** why approval is not possible; shown under the buttons and tied to the primary */
  blockedReason?: string
  /** "Allow all N from this site", when more of the same request are waiting */
  allowAll?: { count: number; site: string; onClick: () => void } | null
  /** focus the deny button when the sheet opens (and when the next request shows): payments and prompts that reveal who you are */
  denyAutoFocus?: boolean
  /** focus the approve button instead: low-risk prompts */
  primaryAutoFocus?: boolean
  /** "Don't allow and block": deny, and refuse this app's requests from now on */
  onBlock?: (() => void) | null
  /** the app being answered, named in the block button's description */
  site?: string
  /**
   * The request on screen (its requestID). For a moment after it changes, and after the
   * sheet opens, the primary button ignores clicks, so a double-click cannot answer the next
   * request (see primaryGuard.ts). "Don't allow" stays usable.
   */
  requestKey?: string
  /**
   * A warning above (a look-alike site address) asks for a deliberate answer: no ⌘↵ shortcut,
   * and focus starts on "Don't allow", so approving takes a click on the "… anyway" button.
   */
  deliberate?: boolean
}

export function PermissionActions ({
  denyLabel, onDeny, primaryLabel: fullPrimaryLabel, compactPrimaryLabel, hideKeyHints = false, onPrimary, disabled = false, primaryBusy = false, busyLabel,
  blockedReason, allowAll, denyAutoFocus: denyFocus = false, primaryAutoFocus: primaryFocus = false, onBlock, site, requestKey, deliberate = false,
}: PermissionActionsProps) {
  const denyAutoFocus = denyFocus || deliberate
  const primaryAutoFocus = primaryFocus && !deliberate
  const { t } = useTranslation()
  // In the popup: no key hints and the short label, so each button stays on one line.
  const compact = useContext(InApprovalPanel)
  const primaryLabel = compact && compactPrimaryLabel ? compactPrimaryLabel : fullPrimaryLabel
  const baseId = useId()
  const blockedId = `${baseId}-blocked`
  const guardId = `${baseId}-guard`
  const blockHintId = `${baseId}-block-hint`
  const { held, guard } = usePrimaryGuard(requestKey)
  const mac = isMacPlatform()
  const rowRef = useRef<HTMLDivElement | null>(null)
  const denyRef = useRef<HTMLButtonElement | null>(null)
  const primaryRef = useRef<HTMLButtonElement | null>(null)

  // ⌘↵ / Ctrl+↵ approves, as a click on the approve button would: never while it is disabled or
  // held back (primaryGuard), never from a text field, never on a key repeat, and only from
  // inside this sheet, so a shortcut meant for something else can't approve it.
  const canApprove = !disabled && !blockedReason && !deliberate
  const approve = useRef<() => void>(() => {})
  approve.current = guard(onPrimary)
  useEffect(() => {
    if (!canApprove) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || !isSubmitShortcut(event, mac)) return
      // The sheet's modal root (its paper and the container the focus trap may focus), or the popup.
      const sheet = rowRef.current?.closest('.MuiDialog-root, [data-approval-panel]')
      const target = event.target as Node | null
      if (!sheet || !target || !sheet.contains(target) || isTypingTarget(target)) return
      event.preventDefault()
      approve.current()
    }
    // The window the buttons are in: this one, or the approval popup's.
    const view = rowRef.current?.ownerDocument.defaultView ?? window
    view.addEventListener('keydown', onKeyDown)
    return () => view.removeEventListener('keydown', onKeyDown)
  }, [canApprove, mac])

  // Where focus starts, and again when the next request takes this one's place (the sheet stays open).
  useEffect(() => {
    const target = denyAutoFocus ? denyRef.current : primaryAutoFocus ? primaryRef.current : null
    if (!target || target.disabled) return
    const view = target.ownerDocument.defaultView ?? window
    const id = view.requestAnimationFrame(() => target.focus())
    return () => view.cancelAnimationFrame(id)
  }, [requestKey, denyAutoFocus, primaryAutoFocus])
  // Held back with aria-disabled rather than disabled, so a focused button keeps focus.
  const guarded = held && !disabled && !blockedReason
  const primaryDescribedBy = [blockedReason ? blockedId : '', guarded ? guardId : ''].filter(Boolean).join(' ') || undefined
  const disabledLook = { bgcolor: (theme: any) => theme.tokens.fillSecondary, color: (theme: any) => theme.tokens.textDisabled, boxShadow: 'none' }
  const hintId = `${baseId}-allow-all-hint`
  // One line always: a label that still doesn't fit ends in "…" (its full text stays the accessible name).
  const button = { flex: 1, minWidth: 0, minHeight: 52, borderRadius: '14px', px: compact ? 1.5 : 2, fontSize: '0.9375rem', textTransform: 'none', whiteSpace: 'nowrap' } as const
  const oneLine = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 } as const
  return (
    <Box ref={rowRef} sx={{ width: '100%' }}>
      <Box sx={{ display: 'flex', gap: 1.25 }}>
        <Button
          ref={denyRef}
          onClick={onDeny}
          disabled={disabled}
          autoFocus={denyAutoFocus}
          aria-keyshortcuts="Escape"
          disableElevation
          sx={{
            // Filled-tonal, as the theme's secondary buttons: told apart by fill, not an outline.
            ...button, fontWeight: 600, color: 'text.primary',
            bgcolor: theme => theme.tokens.fillSecondary,
            '&:hover': { bgcolor: theme => theme.tokens.fill },
          }}
        >
          <Box component="span" sx={oneLine}>{denyLabel}</Box>
          {!compact && !hideKeyHints && <KeyCap>esc</KeyCap>}
        </Button>
        {/* Accent-filled and the only shadowed element in the sheet, so the confirming action is
            unmistakable without being green: colour there would read as "safe" before it is read. */}
        <Button
          ref={primaryRef}
          onClick={guard(onPrimary)}
          disabled={disabled || !!blockedReason}
          autoFocus={primaryAutoFocus && !denyAutoFocus}
          aria-keyshortcuts={deliberate ? undefined : ariaKeyShortcuts('mod+enter', mac)}
          aria-disabled={guarded || undefined}
          aria-busy={primaryBusy || undefined}
          aria-describedby={primaryDescribedBy}
          disableElevation
          startIcon={primaryBusy ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}
          sx={{
            ...button, fontWeight: 700,
            bgcolor: theme => theme.tokens.accent, color: theme => theme.tokens.textOnAccent,
            boxShadow: '0 8px 14px rgba(0, 0, 0, 0.28)',
            '&:hover': { bgcolor: theme => theme.tokens.accentSecondary, boxShadow: '0 8px 14px rgba(0, 0, 0, 0.28)' },
            '&.Mui-disabled': primaryBusy
              ? { bgcolor: theme => theme.tokens.accent, color: theme => theme.tokens.textOnAccent, opacity: 0.7 }
              : disabledLook,
            ...(guarded ? { ...disabledLook, cursor: 'default', '&:hover': disabledLook } : {}),
          }}
        >
          {primaryBusy && busyLabel ? <Box component="span" sx={oneLine}>{busyLabel}</Box> : <><Box component="span" sx={oneLine}>{primaryLabel}</Box>{!deliberate && !compact && !hideKeyHints && <KeyCap>{mac ? '⌘↵' : 'Ctrl ↵'}</KeyCap>}</>}
        </Button>
      </Box>
      {guarded && <Box component="span" id={guardId} sx={visuallyHidden}>{t('perm_primary_guard_reason')}</Box>}
      {blockedReason && (
        <Typography id={blockedId} component="p" variant="caption" color="text.secondary" sx={{ mt: 1, textAlign: 'center' }}>{blockedReason}</Typography>
      )}
      {allowAll && allowAll.count > 1 && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 1 }}>
          <Button
            variant="text"
            onClick={guard(allowAll.onClick)}
            disabled={disabled}
            aria-disabled={guarded || undefined}
            aria-describedby={guarded ? `${hintId} ${guardId}` : hintId}
            sx={{ minHeight: 44, px: 1.5, fontWeight: 600, color: theme => theme.tokens.info }}
          >
            {t('perm_allow_all', { count: allowAll.count })}
          </Button>
          <Box component="span" id={hintId} sx={visuallyHidden}>{t('perm_allow_all_hint', { site: allowAll.site })}</Box>
        </Box>
      )}
      {onBlock && !compact && (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: allowAll && allowAll.count > 1 ? 0 : 1 }}>
          <Button
            variant="text"
            size="small"
            onClick={onBlock}
            disabled={disabled}
            aria-describedby={blockHintId}
            sx={{ minHeight: 44, px: 1.5, fontWeight: 600, color: 'text.secondary', textTransform: 'none' }}
          >
            {t('prompts_deny_and_block')}
          </Button>
          <Box component="span" id={blockHintId} sx={visuallyHidden}>{t('prompts_deny_and_block_hint', { site: site ?? '' })}</Box>
        </Box>
      )}
    </Box>
  )
}
