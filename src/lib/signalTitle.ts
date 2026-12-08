import type { EmailAddress, Signal } from '@/types/server'

/** Human-readable one-line title for any signal, used in the recent-changes list. */
export function signalTitle(signal: Signal): string {
  switch (signal.type) {
    case 'email': return signal.data.subject || '(no subject)'
    case 'calendar_event': return signal.data.title || 'Calendar event'
    case 'deliverability': return `Delivery failure: ${signal.data.subject || '(no subject)'}`
    case 'invalid_rule_function': return `Rule function error: ${signal.data.resourceName}`
    case 'invalid_template_function': return `Template function error: ${signal.data.resourceName}`
    case 'auto_send_blocked': return `Outbound message blocked: ${signal.data.recipientAddress}`
    case 'domain_misconfiguration': return `Domain misconfiguration: ${signal.data.domain}`
    case 'calendar_invite_invalid': return 'Invalid calendar invite'
    default: return 'Signal'
  }
}

/** "a@x.com, b@y.com" — or "no recipients" when empty. */
export function formatRecipients(addresses: ReadonlyArray<EmailAddress> | undefined): string {
  const list = (addresses ?? []).map((a) => a.address).filter(Boolean)
  return list.length ? list.join(', ') : 'no recipients'
}
