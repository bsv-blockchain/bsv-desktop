import IdentifierRow from '../sigil/IdentifierRow'
import { groupedIdentifier, identonym, isIdentifier, personLabel } from '../sigil/identityDisplay'
import React, { useEffect, useId, useRef, useState, type Ref } from 'react'
import { Box, Button, ButtonBase, Stack, Tooltip, Typography } from '@mui/material'
import { keyframes } from '@emotion/react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import AmountDisplay from '../AmountDisplay'
import SigilFace from '../sigil/SigilFace'
import {
  ChevronDownIcon,
  CopyOutlineIcon,
  EllipsisHorizontalIcon,
  LockClosedOutlineIcon,
  PeopleOutlineIcon,
  PersonAddOutlineIcon,
  RefreshOutlineIcon,
  StarOutlineIcon
} from '../icons'
import { RowMenu, useRowMenu, type RowMenuItem } from '../../pages/Dashboard/RowMenu'
import {
  checkPath,
  completed,
  gradient,
  inviteUrl,
  motion,
  outcomeCopy,
  splitShare,
  suggestion,
  type PaymentState
} from './outcomePolicy'

const sweep = keyframes`from { stroke-dashoffset: 252 } to { stroke-dashoffset: 0 }`
const draw = keyframes`from { stroke-dashoffset: 54 } to { stroke-dashoffset: 0 }`
const settle = keyframes`from { transform: translateY(6px); opacity: 0 } to { transform: translateY(0); opacity: 1 }`
const turn = keyframes`to { transform: rotate(360deg) }`
const reduce = '@media (prefers-reduced-motion: reduce)'

const actionSx = { borderRadius: '12px', minHeight: 52, py: 1.5 }

function OutcomeMark({ state }: { state: PaymentState }) {
  const id = 'receipt' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const paint = 'url(#' + id + ')'
  const checking = state === 'confirming'
  return (
    <Box
      aria-hidden="true"
      sx={{
        width: 68,
        height: 68,
        flexShrink: 0,
        color: state === 'failed' ? 'error.main' : checking ? 'text.secondary' : 'warning.main',
        '& .ring': { animation: `${sweep} ${motion.ring}ms ease both` },
        '& .check': { animation: `${draw} ${motion.check}ms ease-out ${motion.ring}ms both` },
        animation: checking ? `${turn} 1400ms linear infinite` : undefined,
        [reduce]: { animation: 'none', '& .ring, & .check': { animation: 'none' } }
      }}
    >
      <svg width="100%" height="100%" viewBox="-8 -8 104 104" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {completed(state) ? (
          <>
            <defs>
              <linearGradient id={id} x1="0%" y1="0%" x2="95%" y2="75%">
                {gradient.map((color, i) => (
                  <stop key={color} offset={i / 3} stopColor={color} />
                ))}
              </linearGradient>
            </defs>
            <circle
              className="ring"
              cx="44"
              cy="44"
              r="40"
              transform="rotate(-90 44 44)"
              stroke={paint}
              strokeWidth="5"
              strokeDasharray="252 252"
            />
            <path className="check" d={checkPath} stroke={paint} strokeWidth="6" strokeDasharray="54 54" />
          </>
        ) : (
          <>
            <circle
              cx="44"
              cy="44"
              r="40"
              stroke="currentColor"
              strokeDasharray={checking ? '172 80' : undefined}
              strokeWidth="4"
            />
            {!checking && (
              <path
                d={
                  state === 'offline'
                    ? 'M44 23V45L57 53'
                    : state === 'failed'
                      ? 'M31 31L57 57M31 57L57 31'
                      : 'M44 25V47 M44 61v1'
                }
                stroke="currentColor"
                strokeWidth="5"
              />
            )}
          </>
        )}
      </svg>
    </Box>
  )
}

export interface OutcomeProps {
  headingRef?: Ref<HTMLHeadingElement>
  state: PaymentState
  amount: number
  recipient?: string
  kind?: 'identity' | 'address'
  name?: string
  photo?: string
  txid?: string
  message?: string
  first?: boolean
  incoming?: boolean
  backup?: boolean
  onSave?: () => void
  onFavourite?: () => Promise<void>
  onSplit?: (amount: number) => void
  onDone: () => void
  onPayAgain?: () => void
  onFeedback?: () => void
}

export default function PaymentOutcome(props: OutcomeProps) {
  const { t, i18n } = useTranslation()
  const {
    state,
    incoming,
    amount,
    recipient,
    name,
    kind,
    photo,
    txid,
    message,
    first,
    onSave,
    onFavourite,
    onSplit,
    onDone,
    onPayAgain
  } = props
  const copy = outcomeCopy(i18n.language)
  const menu = useRowMenu<PaymentState>()
  const [details, setDetails] = useState(false)
  const [splitting, setSplitting] = useState(false)
  const [people, setPeople] = useState(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const [used, setUsed] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const splitHeading = useRef<HTMLSpanElement>(null)
  const share = splitShare(amount, people)
  const success = completed(state)
  const editingSplit = success && splitting && !!share && !!onSplit
  useEffect(() => {
    if (editingSplit) splitHeading.current?.focus()
  }, [editingSplit])
  const action = suggestion(state, {
    backup: props.backup,
    save: !!onSave,
    favourite: !!onFavourite && !used
  })
  const feedback = useRef(props.onFeedback)
  useEffect(() => {
    if (!success || !feedback.current) return
    const delay = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : motion.feedback
    const timer = setTimeout(() => {
      feedback.current?.()
      feedback.current = undefined
    }, delay)
    return () => clearTimeout(timer)
  }, [success])

  const star = async () => {
    setError(false)
    setBusy(true)
    try {
      await onFavourite?.()
      setUsed(true)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  const actions: RowMenuItem[] = []
  if (action === 'save') actions.push({ label: copy.save, icon: <PersonAddOutlineIcon />, onClick: onSave })
  if (action === 'favourite') actions.push({ label: copy.favourite, icon: <StarOutlineIcon />, onClick: star })
  if (success && onSplit && share)
    actions.push({
      label: copy.split,
      icon: <PeopleOutlineIcon />,
      onClick: () => {
        setDetails(false)
        setSplitting(true)
      }
    })
  if (success && first) actions.push({ label: copy.copyInvite, icon: <CopyOutlineIcon />, copy: () => inviteUrl })
  if (success && onPayAgain)
    actions.push({ label: t('payments_v2_recent_title'), icon: <RefreshOutlineIcon />, onClick: onPayAgain })

  const identity = recipient && kind !== 'address' && isIdentifier(recipient) ? recipient : undefined
  const who = identity
    ? personLabel(identity, name)
    : name || (recipient && recipient.slice(0, 10) + '…' + recipient.slice(-8))
  const peer = (
    <Stack direction="row" alignItems="center" gap={1} sx={{ maxWidth: '100%' }}>
      {recipient && <SigilFace recipient={recipient} kind={kind ?? 'identity'} photo={photo} size={36} />}
      <Box sx={{ minWidth: 0, textAlign: 'start' }}>
        <Typography title={identity ? undefined : recipient} noWrap>
          {incoming ? who : t('paystep_sent_to', { name: who })}
        </Typography>
        {details && identity && who !== identonym(identity) && (
          <Typography variant="body2" color="text.secondary" dir="ltr">
            {identonym(identity)}
          </Typography>
        )}
      </Box>
    </Stack>
  )

  return (
    <Stack
      alignItems="center"
      spacing={1.5}
      sx={{ textAlign: 'center', py: 2, mx: 'auto', maxWidth: 360, minWidth: 0 }}
    >
      <OutcomeMark key={state} state={state} />
      <Typography
        component="h2"
        variant="subtitle1"
        ref={props.headingRef}
        tabIndex={-1}
        aria-live="polite"
        id={incoming ? 'payment-arrival-title' : 'paystep-sent-title'}
        sx={{ fontWeight: 600, outline: 'none', textWrap: 'balance' }}
      >
        {first && state === 'sent' ? t('pay_first_sent_title') : copy[state]}
      </Typography>
      <Box
        sx={{
          maxWidth: '100%',
          animation: success ? `${settle} 240ms ease-out 300ms both` : undefined,
          [reduce]: { animation: 'none' }
        }}
      >
        <Typography
          component="div"
          sx={{
            fontSize: 44,
            letterSpacing: '-0.035em',
            lineHeight: 1.15,
            fontWeight: 700,
            overflowWrap: 'anywhere',
            fontVariantNumeric: 'tabular-nums'
          }}
        >
          <AmountDisplay>{amount}</AmountDisplay>
        </Typography>
        <Typography variant="body2" color="text.secondary">
          <AmountDisplay counterpart>{amount}</AmountDisplay>
        </Typography>
      </Box>
      {identity && who ? (
        <Tooltip describeChild title={<span dir="ltr">{groupedIdentifier(identity)}</span>}>
          <ButtonBase
            aria-expanded={details}
            onClick={() => setDetails(!details)}
            disabled={editingSplit}
            sx={{
              maxWidth: '100%',
              minHeight: 44,
              borderRadius: 2,
              '&.Mui-focusVisible': { outline: '2px solid', outlineColor: theme => theme.tokens.focusRing }
            }}
          >
            {peer}
          </ButtonBase>
        </Tooltip>
      ) : who ? (
        peer
      ) : null}
      {message && (
        <Typography variant="body2" color="text.secondary" sx={{ textWrap: 'balance', overflowWrap: 'anywhere' }}>
          {message}
        </Typography>
      )}
      {!success && !incoming && state !== 'failed' && <Typography color="warning.main">{copy.wait}</Typography>}
      {editingSplit ? (
        <Stack spacing={1} alignItems="center" sx={{ width: '100%', pt: 1 }}>
          <Typography component="span" tabIndex={-1} ref={splitHeading} sx={{ outline: 'none' }}>
            {copy.people}
          </Typography>
          <Stack direction="row" alignItems="center" spacing={2}>
            <Button disabled={people <= 2} onClick={() => setPeople(people - 1)}>
              −
            </Button>
            <Typography aria-live="polite">{people}</Typography>
            <Button disabled={people >= amount} onClick={() => setPeople(people + 1)}>
              +
            </Button>
          </Stack>
          <Button fullWidth variant="contained" size="large" sx={actionSx} onClick={() => onSplit(share)}>
            {copy.request} · {share.toLocaleString(i18n.language)} sats
          </Button>
          <Button
            onClick={() => {
              setSplitting(false)
              requestAnimationFrame(() => more.current?.focus())
            }}
          >
            {t('copy_cancel')}
          </Button>
        </Stack>
      ) : (
        <>
          <Stack
            direction="row"
            alignItems="center"
            justifyContent="center"
            flexWrap="wrap"
            gap={0.5}
            sx={{ '& .MuiButton-root': { color: 'text.secondary', minHeight: 44, fontSize: '0.9rem' } }}
          >
            <Button
              aria-expanded={details}
              onClick={() => setDetails(!details)}
              endIcon={<ChevronDownIcon sx={{ transform: details ? 'rotate(180deg)' : 'none' }} />}
            >
              {t('collect_details')}
            </Button>
            {actions.length > 0 && (
              <Button
                ref={more}
                aria-haspopup="menu"
                aria-expanded={!!menu.opened}
                aria-label={t('collect_more_actions')}
                disabled={busy}
                onClick={event => menu.openFrom(state, event.currentTarget)}
                endIcon={<EllipsisHorizontalIcon />}
              >
                {t('activity_v2_hint_more')}
              </Button>
            )}
            <RowMenu menu={menu} label={t('collect_more_actions')} items={() => actions} />
          </Stack>
          {details && (
            <Stack spacing={1} sx={{ width: '100%', overflowWrap: 'anywhere', userSelect: 'text', textAlign: 'start' }}>
              {recipient && (
                <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
                  <Typography variant="caption" fontWeight={600}>
                    {t(identity ? 'contacts_kind_identity_key' : 'contacts_kind_address')}
                  </Typography>
                  {identity ? (
                    <IdentifierRow value={identity} />
                  ) : (
                    <Typography variant="body2" dir="ltr">
                      {recipient}
                    </Typography>
                  )}
                </Box>
              )}
              {txid && (
                <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 1.5 }}>
                  <Typography variant="caption" fontWeight={600}>
                    {t('activity_v2_txid')}
                  </Typography>
                  <IdentifierRow value={txid} transaction />
                </Box>
              )}
              <Button
                component={Link}
                to={txid ? '/dashboard/activity?txid=' + encodeURIComponent(txid) : '/dashboard/activity'}
              >
                {t('paystep_view_activity')}
              </Button>
            </Stack>
          )}
          {error && (
            <Typography role="alert" color="error">
              {t('contacts_save_failed')}
            </Typography>
          )}
          {action === 'backup' && (
            <Button
              variant="outlined"
              fullWidth
              sx={actionSx}
              component={Link}
              to="/dashboard/settings/backup"
              startIcon={<LockClosedOutlineIcon />}
            >
              {copy.backup}
            </Button>
          )}
          <Button variant="contained" size="large" fullWidth onClick={onDone} sx={actionSx}>
            {t('paystep_done')}
          </Button>
        </>
      )}
    </Stack>
  )
}
