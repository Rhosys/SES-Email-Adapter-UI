import type { EmailAddress, Signal, Thread } from '@/types/server'
import type { RecentActionInput } from '@/stores/recentActions'
import { formatRecipients, signalTitle } from '@/lib/signalTitle'

// Builders for recent-action entries: one single-word verb for the badge, one descriptive
// sentence for the recent-changes list. Kept together so the wording stays consistent.

type SignalRef = { signalId: string; threadId?: string | null; title: string }

function ref(signal: Signal): SignalRef {
  return { signalId: signal.signalId, threadId: signal.threadId, title: signalTitle(signal) }
}

function entry(target: SignalRef, verb: string, description: string): RecentActionInput {
  return {
    signalId: target.signalId,
    ...(target.threadId ? { threadId: target.threadId } : {}),
    title: target.title,
    verb,
    description,
  }
}

function threadEntry(threadId: string, title: string, verb: string, description: string): RecentActionInput {
  return { threadId, title, verb, description }
}

function threadTitle(thread: Pick<Thread, 'subject' | 'summary'> | undefined): string {
  return thread?.subject || thread?.summary || '(no subject)'
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

// ─── Drafts ──────────────────────────────────────────────────────────────────

export function draftCreated(draft: Signal, to: EmailAddress[]): RecentActionInput {
  return entry(ref(draft), 'Drafted', `Started a new draft to ${formatRecipients(to)}.`)
}

export function draftEdited(draft: Signal, changedFields: string[]): RecentActionInput {
  const fields = changedFields.length ? changedFields.join(', ') : 'content'
  return entry(ref(draft), 'Edited', `Saved changes to the draft (${fields}).`)
}

export function draftDiscarded(draft: Signal): RecentActionInput {
  const to = draft.type === 'email' ? draft.data.to : []
  return entry(ref(draft), 'Discarded', `Discarded the draft to ${formatRecipients(to)}.`)
}

export function emailSent(sent: Signal, followUp?: { archived?: boolean; followupAt?: string }): RecentActionInput {
  const to = sent.type === 'email' ? sent.data.to : []
  let description = `Sent the email to ${formatRecipients(to)}`
  if (followUp?.archived) description += ' and archived the thread'
  if (followUp?.followupAt) description += `; follow-up reminder set for ${formatWhen(followUp.followupAt)}`
  return entry(ref(sent), 'Sent', `${description}.`)
}

export function sendCancelled(signal: Signal): RecentActionInput {
  return entry(ref(signal), 'Unsent', 'Cancelled the pending send; the email is back in drafts and was not delivered.')
}

// ─── Calendar ────────────────────────────────────────────────────────────────

const RSVP_VERB = { accepted: 'Accepted', declined: 'Declined', tentative: 'Tentative' } as const

export function rsvpSent(signal: Signal, response: keyof typeof RSVP_VERB): RecentActionInput {
  const when = signal.type === 'calendar_event' ? ` for ${formatWhen(signal.data.startTime)}` : ''
  const organizer = signal.type === 'calendar_event' && signal.data.organizer ? ` and notified ${signal.data.organizer}` : ''
  const answer = response === 'tentative' ? 'Replied "tentative" to' : RSVP_VERB[response]
  return entry(ref(signal), RSVP_VERB[response], `${answer} the invitation${when}${organizer}.`)
}

// ─── Quarantine & blocked ────────────────────────────────────────────────────

function senderOf(signal: Signal): string {
  return signal.type === 'email' ? signal.data.from.address : 'the sender'
}

export function quarantineAllowed(signal: Signal, threadId?: string): RecentActionInput {
  return entry(
    { ...ref(signal), threadId: threadId ?? signal.threadId },
    'Released',
    `Allowed ${senderOf(signal)} — released from quarantine into the inbox, along with other quarantined email from this sender.`,
  )
}

export function quarantineRejected(signal: Signal): RecentActionInput {
  return entry(ref(signal), 'Blocked', `Rejected ${senderOf(signal)} — this and future email from the sender will be blocked.`)
}

export function quarantineDismissed(signal: Signal): RecentActionInput {
  return entry(ref(signal), 'Dismissed', `Dismissed from quarantine without allowing or blocking ${senderOf(signal)}.`)
}

export function blockedDeleted(signal: Signal): RecentActionInput {
  return entry(ref(signal), 'Deleted', `Permanently deleted the blocked email from ${senderOf(signal)}.`)
}

// ─── Processing ──────────────────────────────────────────────────────────────

export function reprocessed(signal: Signal, result?: Signal): RecentActionInput {
  const moved = result?.threadId && result.threadId !== signal.threadId
  return entry(
    { ...ref(signal), threadId: result?.threadId ?? signal.threadId },
    'Reprocessed',
    `Re-ran classification and rules on this email${moved ? ' — it moved to a different thread' : ''}.`,
  )
}

// ─── Thread-level ────────────────────────────────────────────────────────────

export function threadArchived(threadId: string, thread?: Pick<Thread, 'subject' | 'summary'>, bulkCount?: number): RecentActionInput {
  const bulk = bulkCount && bulkCount > 1 ? ` (bulk archive of ${bulkCount} threads)` : ''
  return threadEntry(threadId, threadTitle(thread), 'Archived', `Archived the thread and removed it from the inbox${bulk}.`)
}

export function threadUnarchived(threadId: string, thread?: Pick<Thread, 'subject' | 'summary'>): RecentActionInput {
  return threadEntry(threadId, threadTitle(thread), 'Unarchived', 'Moved the thread back to the inbox.')
}

export function threadUnsubscribed(threadId: string, thread: Pick<Thread, 'subject' | 'summary' | 'sender'> | undefined, url?: string): RecentActionInput {
  const sender = thread?.sender?.address ?? 'the sender'
  const how = url ? ' via the sender’s unsubscribe page' : ''
  return threadEntry(threadId, threadTitle(thread), 'Unsubscribed', `Unsubscribed from ${sender}${how} and archived the thread.`)
}
