import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { QueryClient } from '@tanstack/vue-query'
import { useAccountStore } from '@/stores/account'
import { useRecentActionsStore, RECENT_WINDOW_MS, type RecentAction, type RecentActionInput } from '@/stores/recentActions'
import { resolveRecentAction, recentActionVerb } from '@/lib/recentActionDisplay'
import { queryKeys } from '@/lib/queryKeys'
import { updateThreadCache } from '@/lib/threadCache'
import RecentlyUpdatedBadge from '@/components/RecentlyUpdatedBadge.vue'
import RecentActionsCallout from '@/components/RecentActionsCallout.vue'
import type { Account, Signal, Thread } from '@/types/server'

const push = vi.fn()
vi.mock('vue-router', () => ({ useRouter: () => ({ push }) }))

const testQueryClient = new QueryClient()
vi.mock('@tanstack/vue-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/vue-query')>()
  return { ...actual, useQueryClient: () => testQueryClient }
})

const ACC = 'acc_1'
const STORAGE_KEY = `ses:v2:recentActions:${ACC}`
const account = {
  accountId: ACC,
  name: 'Test',
  filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
} as Account

function email(overrides: { signalId?: string; threadId?: string | null; status?: string; subject?: string; to?: string } = {}): Signal {
  return {
    signalId: overrides.signalId ?? 'sig_1',
    threadId: overrides.threadId === undefined ? 'thr_1' : overrides.threadId,
    type: 'email',
    source: 'user',
    status: overrides.status ?? 'sent',
    createdAt: '2025-01-01T00:00:00Z',
    data: {
      from: { address: 'alice@x.com' },
      to: [{ address: overrides.to ?? 'bob@y.com' }],
      cc: [],
      bcc: [],
      subject: overrides.subject ?? 'Quarterly plan',
      attachments: [],
      sendInitiatedAt: '2025-01-01T00:00:00Z',
    },
  } as unknown as Signal
}

function thread(threadId: string, subject: string, status = 'archived'): Thread {
  return { threadId, subject, summary: '', status, sender: { address: 'news@z.com' } } as unknown as Thread
}

function seedThreadSignals(threadId: string, signals: Signal[]) {
  testQueryClient.setQueryData(queryKeys.signals.byThread(ACC, threadId), {
    pages: [{ signals, pagination: { cursor: null } }],
    pageParams: [undefined],
  })
}

function entry(input: RecentActionInput, at = new Date().toISOString()): RecentAction {
  return { ...input, at } as RecentAction
}

beforeEach(() => {
  localStorage.clear()
  testQueryClient.clear()
  push.mockReset()
  setActivePinia(createPinia())
  useAccountStore().account = account
})

describe('recent actions store', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('saves only the transition, one entry per signal or thread, newest first', () => {
    const store = useRecentActionsStore()
    store.record({ signalId: 'sig_1', action: 'draft_edited', changedFields: ['subject'] })
    store.record({ threadId: 'thr_2', action: 'archived' })
    store.record({ signalId: 'sig_1', action: 'sent' })

    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as Array<Record<string, unknown>>
    expect(saved.map((e) => e.action)).toEqual(['sent', 'archived'])
    expect(Object.keys(saved[0]!).sort()).toEqual(['action', 'at', 'signalId'])
  })

  it('drops entries older than 5 minutes when writing and when reading', () => {
    const old = new Date(Date.now() - RECENT_WINDOW_MS - 1000).toISOString()
    localStorage.setItem(STORAGE_KEY, JSON.stringify([
      entry({ signalId: 'sig_old', action: 'sent' }, old),
      entry({ signalId: 'sig_new', action: 'sent' }),
    ]))

    const store = useRecentActionsStore()
    expect(store.entries.map((e) => 'signalId' in e && e.signalId)).toEqual(['sig_new'])
    // Loading wrote the pruned list back.
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toHaveLength(1)

    vi.advanceTimersByTime(RECENT_WINDOW_MS + 20_000)
    expect(store.entries).toHaveLength(0)

    store.record({ signalId: 'sig_next', action: 'sent' })
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as Array<{ signalId: string }>
    expect(saved.map((e) => e.signalId)).toEqual(['sig_next'])
  })

  it('matches a signal directly, or through a thread-level action on its thread', () => {
    const store = useRecentActionsStore()
    store.record({ signalId: 'sig_a', action: 'sent' })
    store.record({ threadId: 'thr_b', action: 'archived' })

    expect(store.recentFor('sig_a', 'thr_a')?.action).toBe('sent')
    expect(store.recentFor('sig_other', 'thr_b')?.action).toBe('archived')
    expect(store.recentFor('sig_other', 'thr_a')).toBeUndefined()
  })
})

describe('resolveRecentAction — derives everything but the transition from the cache', () => {
  it('uses the current title and recipients, not what they were when the action happened', () => {
    seedThreadSignals('thr_1', [email({ subject: 'Renamed subject', to: 'carol@y.com' })])
    const row = resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_1', action: 'sent', archived: true }))
    expect(row?.title).toBe('Renamed subject')
    expect(row?.description).toBe('Sent the email to carol@y.com and archived the thread.')
    expect(row?.to).toEqual({ name: 'thread-detail', params: { id: 'thr_1' }, query: { signal: 'sig_1' } })
  })

  it('is hidden when the signal is not in the cache', () => {
    expect(resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_missing', action: 'sent' }))).toBeNull()
  })

  it('links a thread-less signal to where its current status puts it', () => {
    testQueryClient.setQueryData([...queryKeys.spam.list(ACC, {}), 'hidden'], {
      pages: [{ signals: [email({ signalId: 'sig_q', threadId: null, status: 'block_hidden' })], pagination: { cursor: null } }],
      pageParams: [undefined],
    })
    const row = resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_q', action: 'dismissed' }))
    expect(row?.to).toEqual({ name: 'spam-detail', params: { id: 'sig_q' } })
  })

  it('describes Allow Sender as releasing all of the sender\'s quarantined email', () => {
    seedThreadSignals('thr_1', [email({ status: 'active' })])
    const row = resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_1', action: 'released' }))
    expect(row?.description).toBe('Allowed alice@x.com, releasing this and their other quarantined email into the inbox.')
  })

  it('describes Allow This Email as releasing only this email, without allowing the sender', () => {
    seedThreadSignals('thr_1', [email({ status: 'active' })])
    const row = resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_1', action: 'released_signal' }))
    expect(row).toMatchObject({ verb: 'Released', description: 'Let this email from alice@x.com into the inbox without allowing the sender.' })
  })

  it('prefers the most recently updated copy when a signal is cached in two places', () => {
    vi.useFakeTimers()
    // A stale thread copy (signals caches are checked first) and a newer quarantine copy, as
    // after a reprocess sends the signal back to quarantine.
    seedThreadSignals('thr_9', [email({ signalId: 'sig_r', threadId: 'thr_9', status: 'active', subject: 'Stale' })])
    vi.advanceTimersByTime(1000)
    testQueryClient.setQueryData([...queryKeys.quarantine.list(ACC, {}), 'visible'], {
      pages: [{ signals: [email({ signalId: 'sig_r', threadId: null, status: 'quarantine_visible', subject: 'Fresh' })], pagination: { cursor: null } }],
      pageParams: [undefined],
    })
    vi.useRealTimers()

    const row = resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_r', action: 'reprocessed' }))
    expect(row?.title).toBe('Fresh')
    expect(row?.to).toEqual({ name: 'quarantine-detail', params: { id: 'sig_r' } })
  })

  it('renders deletions from the saved title, with no link', () => {
    const row = resolveRecentAction(testQueryClient, ACC, entry({ signalId: 'sig_d', action: 'draft_discarded', deletedTitle: 'Re: Plan' }))
    expect(row).toMatchObject({ title: 'Re: Plan', verb: 'Discarded', to: null })
  })

  it('reads thread-level entries from the current thread', () => {
    updateThreadCache(testQueryClient, ACC, [thread('thr_u', 'Weekly digest')])
    const row = resolveRecentAction(testQueryClient, ACC, entry({ threadId: 'thr_u', action: 'unsubscribed', viaWebsite: true }))
    expect(row?.title).toBe('Weekly digest')
    expect(row?.description).toBe('Unsubscribed from news@z.com via the sender’s unsubscribe page and archived the thread.')
  })

  it('names the RSVP answer in the verb', () => {
    expect(recentActionVerb(entry({ signalId: 's', action: 'rsvp', response: 'tentative' }))).toBe('Tentatively accepted')
  })
})

describe('RecentlyUpdatedBadge & RecentActionsCallout', () => {
  it('shows "Just <verb>" only on a recently changed signal', async () => {
    const changed = mount(RecentlyUpdatedBadge, { props: { signalId: 'sig_1', threadId: 'thr_1' } })
    const other = mount(RecentlyUpdatedBadge, { props: { signalId: 'sig_2', threadId: 'thr_9' } })
    expect(changed.find('[data-testid="recently-updated-badge"]').exists()).toBe(false)

    useRecentActionsStore().record({ signalId: 'sig_1', action: 'sent' })
    await nextTick()

    expect(changed.text()).toBe('Just sent')
    expect(other.find('[data-testid="recently-updated-badge"]').exists()).toBe(false)
  })

  it('lists entries from the current cache, follows cache changes, and links to the current location', async () => {
    const wrapper = mount(RecentActionsCallout, { attachTo: document.body })
    useRecentActionsStore().record({ signalId: 'sig_1', action: 'sent' })
    await nextTick()
    // Signal not cached yet: hidden.
    expect(wrapper.find('[data-testid="recent-actions-callout"]').exists()).toBe(false)

    seedThreadSignals('thr_1', [email()])
    await nextTick()
    const callout = wrapper.find('[data-testid="recent-actions-callout"]')
    expect(callout.text()).toContain('1 recent change')
    expect(callout.text()).toContain('Quarterly plan')

    await callout.trigger('click')
    // The signal moves to another thread while the popup is open.
    seedThreadSignals('thr_1', [])
    seedThreadSignals('thr_2', [email({ threadId: 'thr_2', subject: 'Moved' })])
    await nextTick()
    const row = document.body.querySelector<HTMLButtonElement>('[role="dialog"] li button')!
    expect(row.textContent).toContain('Moved')
    row.click()
    expect(push).toHaveBeenCalledWith({ name: 'thread-detail', params: { id: 'thr_2' }, query: { signal: 'sig_1' } })
    wrapper.unmount()
  })
})
