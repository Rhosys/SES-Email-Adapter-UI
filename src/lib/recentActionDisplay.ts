import type { QueryClient } from '@tanstack/vue-query'
import type { RouteLocationRaw } from 'vue-router'
import { queryKeys } from '@/lib/queryKeys'
import { formatRecipients, signalTitle } from '@/lib/signalTitle'
import { isSignalAction, type RecentAction, type RsvpResponse } from '@/stores/recentActions'
import type { Signal, Thread } from '@/types/server'

// Turns a saved transition into what the recent-changes list shows. Only the transition comes
// from the saved entry; the title, link and every detail in the description are read from the
// current query cache, so the list reflects the signal or thread as it is now.

const RSVP_VERB: Record<RsvpResponse, string> = {
  accepted: 'Accepted',
  declined: 'Declined',
  tentative: 'Tentatively accepted',
}

const VERB: Record<Exclude<RecentAction['action'], 'rsvp'>, string> = {
  draft_created: 'Drafted',
  draft_edited: 'Edited',
  draft_discarded: 'Discarded',
  sent: 'Sent',
  send_cancelled: 'Unsent',
  released: 'Released',
  blocked: 'Blocked',
  dismissed: 'Dismissed',
  deleted: 'Deleted',
  reprocessed: 'Reprocessed',
  archived: 'Archived',
  unarchived: 'Unarchived',
  unsubscribed: 'Unsubscribed',
}

/** Past-tense verb for the transition: shown as "Just <verb>" in badges. */
export function recentActionVerb(e: RecentAction): string {
  return e.action === 'rsvp' ? RSVP_VERB[e.response] : VERB[e.action]
}

// ─── Reading the current state from the query cache ──────────────────────────

type SignalPages = { pages?: Array<{ signals?: Array<Signal | null> }> }
type ThreadPages = { pages?: Array<{ threads?: Array<Thread | null> }> }

/**
 * The freshest cached copy of a signal across thread, quarantine and blocked caches. A signal can
 * sit in more than one (e.g. a stale list that has not refetched yet), so the most recently
 * updated query wins.
 */
export function findCachedSignal(queryClient: QueryClient, accountId: string, signalId: string): Signal | undefined {
  let best: { signal: Signal; updatedAt: number } | undefined
  for (const prefix of [queryKeys.signals.all(accountId), queryKeys.quarantine.all(accountId), queryKeys.spam.all(accountId)]) {
    for (const query of queryClient.getQueryCache().findAll({ queryKey: prefix })) {
      const data = query.state.data as SignalPages | undefined
      for (const page of data?.pages ?? []) {
        const signal = page.signals?.find((s) => s?.signalId === signalId)
        if (signal && (!best || query.state.dataUpdatedAt > best.updatedAt)) {
          best = { signal, updatedAt: query.state.dataUpdatedAt }
        }
      }
    }
  }
  return best?.signal
}

/** The freshest cached copy of a thread, from its detail query or any thread list. */
export function findCachedThread(queryClient: QueryClient, accountId: string, threadId: string): Thread | undefined {
  let best: { thread: Thread; updatedAt: number } | undefined
  for (const query of queryClient.getQueryCache().findAll({ queryKey: queryKeys.threads.all(accountId) })) {
    const data = query.state.data as (Thread & ThreadPages) | undefined
    const thread = data?.pages
      ? data.pages.flatMap((p) => p.threads ?? []).find((t) => t?.threadId === threadId)
      : data?.threadId === threadId ? data : undefined
    if (thread && (!best || query.state.dataUpdatedAt > best.updatedAt)) {
      best = { thread, updatedAt: query.state.dataUpdatedAt }
    }
  }
  return best?.thread
}

/**
 * Where the signal lives now: its thread if it has one that still exists, otherwise the
 * quarantine or blocked screen its current status puts it on.
 */
function signalRoute(queryClient: QueryClient, accountId: string, signal: Signal): RouteLocationRaw | null {
  if (signal.threadId) {
    const thread = findCachedThread(queryClient, accountId, signal.threadId)
    if (thread?.status !== 'deleted') {
      return { name: 'thread-detail', params: { id: signal.threadId }, query: { signal: signal.signalId } }
    }
  }
  switch (signal.status) {
    case 'quarantine_visible':
    case 'quarantine_hidden':
      return { name: 'quarantine-detail', params: { id: signal.signalId } }
    case 'block_hidden':
    case 'block_reject':
      return { name: 'spam-detail', params: { id: signal.signalId } }
    default:
      return null
  }
}

// ─── Descriptions ────────────────────────────────────────────────────────────

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function recipientsOf(signal: Signal | undefined): string {
  return formatRecipients(signal?.type === 'email' ? signal.data.to : [])
}

function senderOf(signal: Signal | undefined): string {
  return signal?.type === 'email' ? signal.data.from.address : 'the sender'
}

function describeSignalAction(e: RecentAction, signal: Signal | undefined): string {
  switch (e.action) {
    case 'draft_created': return `Started a new draft to ${recipientsOf(signal)}.`
    case 'draft_edited': return `Saved changes to the draft (${e.changedFields.length ? e.changedFields.join(', ') : 'content'}).`
    case 'draft_discarded': return 'Discarded the draft; it was deleted and never sent.'
    case 'sent': {
      let text = `Sent the email to ${recipientsOf(signal)}`
      if (e.archived) text += ' and archived the thread'
      if (e.followupAt) text += `; follow-up reminder set for ${formatWhen(e.followupAt)}`
      return `${text}.`
    }
    case 'send_cancelled': return 'Cancelled the pending send; the email is back in drafts and was not delivered.'
    case 'rsvp': {
      const event = signal?.type === 'calendar_event' ? signal.data : undefined
      const when = event ? ` for ${formatWhen(event.startTime)}` : ''
      const notified = event?.organizer ? ` and notified ${event.organizer}` : ''
      return `${RSVP_VERB[e.response]} the invitation${when}${notified}.`
    }
    case 'released': return `Allowed ${senderOf(signal)}, releasing this and their other quarantined email into the inbox.`
    case 'blocked': return `Rejected ${senderOf(signal)}; this and future email from them will be blocked.`
    case 'dismissed': return `Dismissed from quarantine without allowing ${senderOf(signal)}; the email is now hidden in Blocked.`
    case 'deleted': return 'Permanently deleted the blocked email.'
    case 'reprocessed': return 'Re-ran classification and rules on this email.'
    default: return ''
  }
}

function describeThreadAction(e: RecentAction, thread: Thread): string {
  switch (e.action) {
    case 'archived': {
      const bulk = e.bulkCount && e.bulkCount > 1 ? ` (bulk archive of ${e.bulkCount} threads)` : ''
      return `Archived the thread and removed it from the inbox${bulk}.`
    }
    case 'unarchived': return 'Moved the thread back to the inbox.'
    case 'unsubscribed': {
      const via = e.viaWebsite ? ' via the sender’s unsubscribe page' : ''
      return `Unsubscribed from ${thread.sender?.address ?? 'the sender'}${via} and archived the thread.`
    }
    default: return ''
  }
}

// ─── Resolution ──────────────────────────────────────────────────────────────

export interface ResolvedRecentAction {
  key: string
  at: string
  title: string
  verb: string
  description: string
  /** Where clicking the entry goes; null when there is nowhere to go (e.g. a deletion). */
  to: RouteLocationRaw | null
}

/**
 * Builds the list row for a saved transition from the current cache. Returns null when the
 * signal or thread is not in the cache — the entry is hidden rather than shown from stale data.
 * Deletions are the exception: they render from the title saved with the transition.
 */
export function resolveRecentAction(queryClient: QueryClient, accountId: string, e: RecentAction): ResolvedRecentAction | null {
  const base = { at: e.at, verb: recentActionVerb(e) }

  if (isSignalAction(e)) {
    const key = `signal:${e.signalId}`
    if (e.action === 'draft_discarded' || e.action === 'deleted') {
      return { ...base, key, title: e.deletedTitle, description: describeSignalAction(e, undefined), to: null }
    }
    const signal = findCachedSignal(queryClient, accountId, e.signalId)
    if (!signal) return null
    return {
      ...base,
      key,
      title: signalTitle(signal),
      description: describeSignalAction(e, signal),
      to: signalRoute(queryClient, accountId, signal),
    }
  }

  const thread = findCachedThread(queryClient, accountId, e.threadId)
  if (!thread) return null
  return {
    ...base,
    key: `thread:${e.threadId}`,
    title: thread.subject || thread.summary || '(no subject)',
    description: describeThreadAction(e, thread),
    to: thread.status === 'deleted' ? null : { name: 'thread-detail', params: { id: thread.threadId } },
  }
}
