/**
 * Right-click menus for rows and cards, the desktop form of BSV Browser's long-press menus.
 *
 *   const menu = useRowMenu<WalletAction>()
 *   <Box {...menu.rowProps(action)}>…</Box>
 *   <RowMenu menu={menu} label={t('…')} items={action => [...]} />
 *
 * The menu opens at the pointer on right-click. From the keyboard, Shift+F10 or the
 * ContextMenu key opens it for the focused row (or the row holding focus), and a visible
 * "More" button can open the same menu (`menu.openFrom(item, event.currentTarget)`). Every item
 * must also be reachable on the row itself or through that button: the menu is a shortcut,
 * never the only way. Focus moves into the menu and returns to where it was on close.
 *
 * A copy item doesn't close the menu at once: its icon turns into a check and "Copied" is
 * said to screen readers, then the menu closes, the same quiet feedback as CopyButton.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { toastCopied } from '../../utils/toast'
import { Box, ListItemIcon, ListItemText, Menu, MenuItem } from '@mui/material'
import { visuallyHidden } from '@mui/utils'
import { useTranslation } from 'react-i18next'
import { CheckmarkIcon } from '../../components/icons'
import { isContextMenuKey } from './contextMenuKey'

export interface RowMenuItem {
  label: string
  icon?: ReactNode
  /** run on choose; the menu closes first */
  onClick?: () => void
  /** copy this text instead, with quiet feedback */
  copy?: () => string
  /** a link to open instead (http(s) only, in the system browser) */
  href?: string
  /** destructive (Disconnect…): set apart by a divider, in the error colour, last in the menu */
  danger?: boolean
  /** a divider under this item (between groups), when another item follows */
  dividerAfter?: boolean
  disabled?: boolean
}

type Opened<T> = { item: T; position?: { top: number; left: number }; anchorEl?: HTMLElement }

export function useRowMenu<T>() {
  const [opened, setOpened] = useState<Opened<T> | null>(null)
  const rowProps = useCallback((item: T) => ({
    onContextMenu: (event: MouseEvent<HTMLElement>) => {
      event.preventDefault()
      setOpened({ item, position: { top: event.clientY, left: event.clientX } })
    },
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (!isContextMenuKey(event)) return
      event.preventDefault()
      // at the focused control, so the menu opens beside what the keyboard is on
      const target = (event.target as HTMLElement) ?? event.currentTarget
      const rect = target.getBoundingClientRect()
      setOpened({ item, position: { top: rect.top + Math.min(rect.height, 40), left: rect.left + 16 } })
    },
  }), [])
  const openFrom = useCallback((item: T, anchorEl: HTMLElement) => setOpened({ item, anchorEl }), [])
  const close = useCallback(() => setOpened(null), [])
  return { opened, rowProps, openFrom, close }
}

export function RowMenu<T>({ menu, label, items }: {
  menu: ReturnType<typeof useRowMenu<T>>
  /** what the menu is for, for screen readers: "Actions for Payment received" */
  label: string
  items: (item: T) => RowMenuItem[]
}) {
  const { t } = useTranslation()
  const { opened, close } = menu
  const [copied, setCopied] = useState<number | null>(null)
  const [failed, setFailed] = useState<number | null>(null)
  const [announce, setAnnounce] = useState('')
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => { if (!opened) { setCopied(null); setFailed(null) } }, [opened])
  const list = opened ? items(opened.item) : []

  const choose = async (entry: RowMenuItem, index: number) => {
    if (entry.copy) {
      clearTimeout(timer.current)
      try {
        await navigator.clipboard.writeText(entry.copy())
        setCopied(index); setFailed(null); toastCopied(true, t)
      } catch {
        setFailed(index); setCopied(null); toastCopied(false, t)
      }
      timer.current = setTimeout(() => { close(); setAnnounce('') }, 900)
      return
    }
    close()
    entry.onClick?.()
  }

  return <>
    <Menu
      open={!!opened}
      onClose={close}
      anchorReference={opened?.anchorEl ? 'anchorEl' : 'anchorPosition'}
      anchorEl={opened?.anchorEl}
      anchorPosition={opened?.position}
      MenuListProps={{ 'aria-label': label, dense: true }}
      slotProps={{ paper: { sx: { minWidth: 220 } } }}
    >
      {list.map((entry, index) => (
        <MenuItem
          key={entry.label}
          divider={!!list[index + 1] && ((!!list[index + 1].danger && !entry.danger) || !!entry.dividerAfter)}
          disabled={entry.disabled}
          onClick={() => void choose(entry, index)}
          sx={entry.danger ? { color: 'error.main', '& .MuiListItemIcon-root': { color: 'error.main' } } : undefined}
          {...(entry.href ? { component: 'a', href: entry.href, target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {(entry.icon || copied === index) && <ListItemIcon sx={{ color: copied === index ? 'success.main' : 'inherit' }}>{copied === index ? <CheckmarkIcon fontSize="small" /> : entry.icon}</ListItemIcon>}
          <ListItemText>{copied === index ? t('copy_copied') : failed === index ? t('copy_failed') : entry.label}</ListItemText>
        </MenuItem>
      ))}
    </Menu>
    <Box component="span" role="status" sx={visuallyHidden}>{announce}</Box>
  </>
}
