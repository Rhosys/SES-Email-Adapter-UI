import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { useAccountStore } from '@/stores/account'
import { useRecentActionsStore, RECENT_WINDOW_MS } from '@/stores/recentActions'
import { emailSent, threadArchived, rsvpSent, draftEdited } from '@/lib/recentActionText'
import RecentlyUpdatedBadge from '@/components/RecentlyUpdatedBadge.vue'
import RecentActionsCallout from '@/components/RecentActionsCallout.vue'
import type { Account, Signal } from '@/types/server'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const account: Account = {
  accountId: 'acc_1',
  name: 'Test',
  filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
} as Account

function outbound(signalId = 'sig_1', threadId = 'thr_1'): Signal {
  return {
    signalId,
    threadId,
    type: 'email',
    source: 'user',
    status: 'sent',
    createdAt: '2025-01-01T00:00:00Z',
    data: {
      from: { address: 'me@x.com' },
      to: [{ address: 'bob@y.com' }],
      cc: [],
      bcc: [],
      subject: 'Quarterly plan',
      attachments: [],
      sendInitiatedAt: '2025-01-01T00:00:00Z',
    },
  } as unknown as Signal
}

function calendar(): Signal {
  return {
    signalId: 'sig_cal',
    threadId: 'thr_cal',
    type: 'calendar_event',
    source: 'system',
    status: 'active',
    createdAt: '2025-01-01T00:00:00Z',
    data: {
      title: 'Standup',
      startTime: '2025-06-02T09:00:00Z',
      organizer: 'boss@x.com',
      attendees: [],
      linkedSignalId: 'sig_email',
      rsvpable: true,
    },
  } as Signal
}

describe('recent actions store', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    useAccountStore().account = account
    vi.useFakeTimers()
  })
  afterEach(() => vi.useRealTimers())

  it('keeps one entry per signal, newest first, and persists per account', () => {
    const store = useRecentActionsStore()
    store.record(draftEdited(outbound(), ['subject']))
    store.record(threadArchived('thr_2', { subject: 'Other', summary: '' }))
    store.record(emailSent(outbound()))

    expect(store.entries.map((e) => e.verb)).toEqual(['Sent', 'Archived'])
    expect(store.entries[0]!.description).toBe('Sent the email to bob@y.com.')
    expect(JSON.parse(localStorage.getItem('ses:v1:recentActions:acc_1')!)).toHaveLength(2)
  })

  it('reloads persisted entries for the account', () => {
    useRecentActionsStore().record(emailSent(outbound()))
    setActivePinia(createPinia())
    useAccountStore().account = account
    expect(useRecentActionsStore().entries[0]!.title).toBe('Quarterly plan')
  })

  it('matches a signal directly, or through a thread-level action on its thread, for 5 minutes', () => {
    const store = useRecentActionsStore()
    store.record(emailSent(outbound('sig_a', 'thr_a')))
    store.record(threadArchived('thr_b'))

    expect(store.recentFor('sig_a', 'thr_a')?.verb).toBe('Sent')
    expect(store.recentFor('sig_other', 'thr_b')?.verb).toBe('Archived')
    expect(store.recentFor('sig_other', 'thr_a')).toBeUndefined()

    vi.advanceTimersByTime(RECENT_WINDOW_MS + 20_000)
    expect(store.recentFor('sig_a', 'thr_a')).toBeUndefined()
    expect(store.entries).toHaveLength(2)
  })

  it('caps the list at 20 entries', () => {
    const store = useRecentActionsStore()
    for (let i = 0; i < 25; i++) store.record(emailSent(outbound(`sig_${i}`)))
    expect(store.entries).toHaveLength(20)
    expect(store.entries[0]!.signalId).toBe('sig_24')
  })

  it('describes RSVPs with a one-word verb and a full sentence', () => {
    const e = rsvpSent(calendar(), 'declined')
    expect(e.verb).toBe('Declined')
    expect(e.title).toBe('Standup')
    expect(e.description).toMatch(/^Declined the invitation for .+ and notified boss@x\.com\.$/)
  })
})

describe('RecentlyUpdatedBadge & RecentActionsCallout', () => {
  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    useAccountStore().account = account
  })

  it('shows "Just <verb>" only on a recently changed signal', async () => {
    const changed = mount(RecentlyUpdatedBadge, { props: { signalId: 'sig_1', threadId: 'thr_1' } })
    const other = mount(RecentlyUpdatedBadge, { props: { signalId: 'sig_2', threadId: 'thr_9' } })
    expect(changed.find('[data-testid="recently-updated-badge"]').exists()).toBe(false)

    useRecentActionsStore().record(emailSent(outbound()))
    await nextTick()

    expect(changed.text()).toBe('Just sent')
    expect(other.find('[data-testid="recently-updated-badge"]').exists()).toBe(false)
  })

  it('callout is hidden when empty and opens a descriptive list', async () => {
    const wrapper = mount(RecentActionsCallout, { attachTo: document.body })
    expect(wrapper.find('[data-testid="recent-actions-callout"]').exists()).toBe(false)

    useRecentActionsStore().record(emailSent(outbound(), { archived: true }))
    await nextTick()
    const callout = wrapper.find('[data-testid="recent-actions-callout"]')
    expect(callout.text()).toContain('1 recent change')

    await callout.trigger('click')
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('Quarterly plan')
    expect(dialog?.textContent).toContain('Sent the email to bob@y.com and archived the thread.')
    wrapper.unmount()
  })
})
