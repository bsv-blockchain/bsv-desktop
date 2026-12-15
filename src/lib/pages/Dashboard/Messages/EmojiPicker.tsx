/**
 * The full emoji picker (for reactions, and for the composer): a search field, category tabs
 * (Frequently used first), and every emoji in sections, with the one under the pointer or focus
 * named at the bottom, as in Slack's picker but in BSV Browser's popover style.
 *
 * Keyboard: the search field takes focus; ↓ (or Tab) moves into the grid, arrow keys move in
 * it, Home / End jump to the first and last, Enter picks, Escape closes. Enter in the search
 * field picks the first result.
 *
 * About 1,900 emoji: they're plain buttons styled from the grid (no per-button styles or
 * tooltips), drawn once per search, and only the footer redraws as focus moves.
 */
import { memo, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Box, ButtonBase, InputAdornment, Popover, TextField, Tooltip, Typography } from '@mui/material'
import { useTranslation } from 'react-i18next'
import { EmptyState } from '../../../components/art/EmptyState'
import { NoMatchArt } from '../../../components/art/NoMatchArt'
import { SearchIcon, TimeOutlineIcon } from '../../../components/icons'
import { EMOJI_GROUPS, emojiByGroup, nameOfEmoji, searchEmoji, type EmojiGroup } from '../../../services/messaging/emoji'
import { gridMove } from './messagesModel'
import { useFrequentEmoji } from './useFrequentEmoji'

const COLS = 9
const CELL = 36

/** Each category's tab shows one of its own emoji. */
const TAB_EMOJI: Record<EmojiGroup, string> = { smileys: '😀', people: '👋', nature: '🐻', food: '🍔', travel: '✈️', activities: '⚽', objects: '💡', symbols: '❤️', flags: '🏁' }

interface Section { id: 'frequent' | 'results' | EmojiGroup; label: string; emojis: Array<{ emoji: string; name: string }> }

export interface EmojiPickerProps {
  open: boolean
  onClose: () => void
  onPick: (emoji: string) => void
  anchorEl?: HTMLElement | null
  anchorPosition?: { top: number; left: number }
  /** what the picker is for, for screen readers ("Add reaction") */
  label: string
}

export function EmojiPicker ({ open, onClose, onPick, anchorEl, anchorPosition, label }: EmojiPickerProps) {
  return <Popover open={open && (!!anchorEl || !!anchorPosition)} onClose={onClose}
    anchorEl={anchorEl ?? undefined} anchorReference={anchorEl ? 'anchorEl' : 'anchorPosition'} anchorPosition={anchorPosition}
    anchorOrigin={{ vertical: 'top', horizontal: 'left' }} transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
    slotProps={{ paper: { role: 'dialog', 'aria-label': label, sx: { width: COLS * CELL + 24, borderRadius: 4, overflow: 'hidden', display: 'flex', flexDirection: 'column' } } as any }}>
    {open && <PickerBody onPick={emoji => { onPick(emoji); onClose() }} />}
  </Popover>
}

function PickerBody ({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useTranslation()
  const { frequent, note } = useFrequentEmoji()
  const [query, setQuery] = useState('')
  const [preview, setPreview] = useState<{ emoji: string; name: string } | null>(null)
  const [activeTab, setActiveTab] = useState<Section['id']>('frequent')
  const scroller = useRef<HTMLDivElement | null>(null)
  const groupLabel = (g: EmojiGroup) => t(`msg_emoji_cat_${g}` as 'msg_emoji_cat_smileys')

  // The frequent row is read once when the picker opens, so picking doesn't reshuffle it under the pointer.
  const [frequentAtOpen] = useState(frequent)
  const sections = useMemo<Section[]>(() => {
    const q = query.trim()
    if (q) return [{ id: 'results', label: t('msg_emoji_search'), emojis: searchEmoji(q, 300).map(e => ({ emoji: e.emoji, name: e.name })) }]
    const byGroup = emojiByGroup()
    return [
      { id: 'frequent', label: t('msg_emoji_frequent'), emojis: frequentAtOpen.map(emoji => ({ emoji, name: nameOfEmoji(emoji) ?? emoji })) },
      ...EMOJI_GROUPS.map(g => ({ id: g, label: groupLabel(g), emojis: (byGroup.get(g) ?? []).map(e => ({ emoji: e.emoji, name: e.name })) })),
    ]
  }, [query, frequentAtOpen, t]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = sections.reduce((n, s) => n + s.emojis.length, 0)

  const pick = (emoji: string) => { note(emoji); onPick(emoji) }
  const focusCell = (i: number) => {
    const el = scroller.current?.querySelector<HTMLButtonElement>(`[data-i="${i}"]`)
    if (el) { el.focus(); el.scrollIntoView({ block: 'nearest' }) }
  }
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const i = Number((event.target as HTMLElement).dataset.i)
    if (!Number.isFinite(i)) return
    const next = gridMove(i, event.key, COLS, total)
    if (next === undefined) return
    event.preventDefault()
    focusCell(next)
  }
  const onSearchKey = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' && total) { event.preventDefault(); focusCell(0) }
    if (event.key === 'Enter' && query.trim() && sections[0]?.emojis[0]) { event.preventDefault(); pick(sections[0].emojis[0].emoji) }
  }
  const onCell = (event: MouseEvent<HTMLDivElement>) => {
    const cell = (event.target as HTMLElement).closest<HTMLElement>('[data-emoji]')
    if (cell?.dataset.emoji) pick(cell.dataset.emoji)
  }
  const onHover = (target: EventTarget) => {
    const cell = (target as HTMLElement).closest?.<HTMLElement>('[data-emoji]')
    if (cell?.dataset.emoji) setPreview(p => (p?.emoji === cell.dataset.emoji ? p : { emoji: cell.dataset.emoji!, name: cell.dataset.name ?? '' }))
  }
  const jump = (id: Section['id']) => {
    const el = scroller.current?.querySelector<HTMLElement>(`[data-section="${id}"]`)
    if (el && scroller.current) scroller.current.scrollTop = el.offsetTop - 4
    setActiveTab(id)
  }
  const onScroll = () => {
    const el = scroller.current
    if (!el || query.trim()) return
    let current: Section['id'] = 'frequent'
    for (const node of el.querySelectorAll<HTMLElement>('[data-section]')) if (node.offsetTop - 12 <= el.scrollTop) current = node.dataset.section as Section['id']
    setActiveTab(a => (a === current ? a : current))
  }
  useEffect(() => { if (scroller.current) scroller.current.scrollTop = 0 }, [query])

  const tabs: Array<{ id: Section['id']; label: string; icon: ReactNode }> = [
    { id: 'frequent', label: t('msg_emoji_frequent'), icon: <TimeOutlineIcon sx={{ fontSize: 18 }} /> },
    ...EMOJI_GROUPS.map(g => ({ id: g as Section['id'], label: groupLabel(g), icon: <Box component="span" aria-hidden sx={{ fontSize: 17, lineHeight: 1 }}>{TAB_EMOJI[g]}</Box> })),
  ]

  return <>
    <Box sx={{ p: 1.5, pb: 1 }}>
      <TextField size="small" fullWidth autoFocus value={query} onChange={event => setQuery(event.target.value)} onKeyDown={onSearchKey} placeholder={t('msg_emoji_search')} inputProps={{ 'aria-label': t('msg_emoji_search') }}
        InputProps={{ startAdornment: <InputAdornment position="start"><SearchIcon fontSize="small" /></InputAdornment> }}
        sx={{ '& .MuiOutlinedInput-root': { borderRadius: 999, bgcolor: theme => theme.tokens.fillTertiary, '& fieldset': { border: 'none' } } }} />
    </Box>
    {!query.trim() && <Box role="toolbar" aria-label={t('msg_emoji_categories')} sx={{ display: 'flex', px: 1, pb: 0.5, borderBottom: '1px solid', borderColor: theme => theme.tokens.separator }}>
      {tabs.map(tab => <Tooltip key={tab.id} title={tab.label} disableInteractive>
        <ButtonBase onClick={() => jump(tab.id)} aria-label={tab.label} aria-current={activeTab === tab.id ? 'true' : undefined}
          sx={{ flex: 1, height: 32, borderRadius: 2, color: activeTab === tab.id ? 'text.primary' : 'text.secondary', position: 'relative',
            filter: activeTab === tab.id ? 'none' : 'grayscale(1)', opacity: activeTab === tab.id ? 1 : 0.7,
            '&:hover': { bgcolor: theme => theme.tokens.fillTertiary, filter: 'none', opacity: 1 },
            '&.Mui-focusVisible': { outline: theme => `2px solid ${theme.tokens.focusRing}` },
            '&::after': activeTab === tab.id ? { content: '""', position: 'absolute', bottom: -5, left: '25%', right: '25%', height: 2, borderRadius: 1, bgcolor: 'text.primary' } : {} }}>
          {tab.icon}
        </ButtonBase>
      </Tooltip>)}
    </Box>}
    <Box ref={scroller} onScroll={onScroll} onKeyDown={onGridKey} onClick={onCell} onMouseOver={event => onHover(event.target)} onFocus={event => onHover(event.target)}
      sx={{ height: 300, overflowY: 'auto', px: 1.5, pb: 1, position: 'relative',
        '& .emo': { all: 'unset', boxSizing: 'border-box', width: CELL, height: CELL, display: 'inline-grid', placeItems: 'center', fontSize: 22, lineHeight: 1, borderRadius: '10px', cursor: 'pointer',
          '&:hover': { bgcolor: theme => theme.tokens.fillSecondary }, '&:focus-visible': { outline: theme => `2px solid ${theme.tokens.focusRing}`, outlineOffset: -2, bgcolor: theme => theme.tokens.fillTertiary } } }}>
      {total === 0
        ? <EmptyState compact art={<NoMatchArt scale={0.55} />} title={t('msg_emoji_none')} />
        : <Grid sections={sections} />}
    </Box>
    <Box aria-hidden sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, height: 44, borderTop: '1px solid', borderColor: theme => theme.tokens.separator, bgcolor: theme => theme.tokens.fillTertiary }}>
      {preview
        ? <><Box component="span" sx={{ fontSize: 24, lineHeight: 1 }}>{preview.emoji}</Box><Typography variant="caption" fontWeight={600} noWrap>{preview.name}</Typography></>
        : <Typography variant="caption" color="text.secondary" noWrap>{t('msg_emoji_hint')}</Typography>}
    </Box>
  </>
}

/** The sections: drawn again only when the search changes. */
const Grid = memo(function Grid ({ sections }: { sections: Section[] }) {
  let i = 0
  return <>
    {sections.map(section => section.emojis.length > 0 && <Box key={section.id} data-section={section.id} component="section" aria-label={section.label}>
      <Typography variant="caption" color="text.secondary" fontWeight={700} component="h3" sx={{ position: 'sticky', top: 0, zIndex: 1, py: 0.75, bgcolor: 'background.paper', textTransform: 'uppercase', letterSpacing: '0.04em', fontSize: 11 }}>{section.label}</Typography>
      <Box role="group" aria-label={section.label} sx={{ display: 'grid', gridTemplateColumns: `repeat(${COLS}, ${CELL}px)` }}>
        {section.emojis.map(e => {
          const index = i++
          return <button key={`${section.id}-${e.emoji}`} type="button" className="emo" data-i={index} data-emoji={e.emoji} data-name={e.name} tabIndex={index === 0 ? 0 : -1} aria-label={e.name}>{e.emoji}</button>
        })}
      </Box>
    </Box>)}
  </>
})
