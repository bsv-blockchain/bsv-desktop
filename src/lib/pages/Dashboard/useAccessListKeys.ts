/**
 * Access lists (apps, protocols, baskets, certificates) from the keyboard: each list is one Tab
 * stop, Up and Down move between its entries, and Enter opens the entry's first link or chip.
 * With `onRevoke`, the ⌘K palette offers "Revoke access for <entry>…" for the entry the keyboard
 * is on (the first one until then). It only opens the list's own confirmation; nothing is revoked
 * until that is confirmed.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { usePageCommands, type Command } from '../../components/shell/commands'
import { RemoveCircleOutlineIcon } from '../../components/icons'
import { useRovingList } from './useRovingList'

export function useAccessListKeys<T>(items: T[], { name, onRevoke }: { name: (item: T) => string; onRevoke?: (item: T) => void }) {
  const { t } = useTranslation()
  const roving = useRovingList(items.length, { manageInner: true })
  const id = useId()
  const current = items[roving.active] as T | undefined
  const label = current === undefined ? '' : name(current)
  usePageCommands(`access-list-${id}`, current !== undefined && onRevoke ? [
    { id: `access.revoke.${id}`, title: t('cmd_access_revoke', { name: label }), section: 'page', icon: RemoveCircleOutlineIcon, keywords: ['remove', 'permission'], perform: () => onRevoke(current) } satisfies Command,
  ] : [], [t, current, label, !!onRevoke])
  return roving
}
