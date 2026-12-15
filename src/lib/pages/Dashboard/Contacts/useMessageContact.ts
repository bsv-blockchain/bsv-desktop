/**
 * Contacts' Message action: opens the person's chat in Messages (the one-to-one chat they already
 * have, or a new one), once Messages is running for this profile.
 */
import { useHistory } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { getMessenger, useMessagesSelector } from '../../../services/messaging/messagingStore'
import { toast } from '../../../utils/toast'
import type { Contact } from './contactsModel'

/** Whether Messages is running, so Message can be offered. */
export function useMessagesReady (): boolean {
  return useMessagesSelector((snapshot, messenger) => !!messenger && snapshot.status === 'ready')
}

export function useMessageContact (): (contact: Pick<Contact, 'recipient' | 'kind'>) => Promise<void> {
  const history = useHistory()
  const { t } = useTranslation()
  return async contact => {
    const messenger = getMessenger()
    if (!messenger || contact.kind !== 'identity') { toast.error(t('contacts_message_unavailable')); return }
    try {
      const chat = await messenger.startChat([contact.recipient])
      history.push(`/dashboard/messages?chat=${encodeURIComponent(chat)}`)
    } catch (error) {
      toast.error((error as Error)?.message || t('msg_send_failed'))
    }
  }
}
