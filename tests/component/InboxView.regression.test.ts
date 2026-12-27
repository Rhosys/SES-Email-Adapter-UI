import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { ok, err } from 'neverthrow'
import { createRouter, createMemoryHistory } from 'vue-router'
import InboxView from '@/views/InboxView.vue'
import { useAccountStore } from '@/stores/account'
import { useThreadsStore } from '@/stores/threads'
import { ApiError } from '@/lib/api'
import type { Thread, Account, Signal } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    api: {
      listAccounts: vi.fn(),
      listThreads: vi.fn(),
      patchThread: vi.fn(),
      getThread: vi.fn(),
      getStats: vi.fn(),
      listResources: vi.fn(),
      listSignals: vi.fn(),
    },
  }
})

import { api } from '@/lib/api'

const testAccount: Account = {
  accountId: 'acc_1',
  name: 'Test',
  filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
}

function mockThread(overrides: Partial<Thread> = {}): Thread {
  return {
    threadId: 'thread_1',
    workflow: 'conversation',
    labels: [],
    status: 'active',
    summary: 'Test thread',
    sender: { address: 'sender@example.com' },
    lastSignalAt: '2025-06-01T00:00:00Z',
    createdAt: '2025-06-01T00:00:00Z',
    updatedAt: '2025-06-01T00:00:00Z',
    ...overrides,
  }
}

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: InboxView, name: 'inbox' },
      { path: '/threads/:id', name: 'thread-detail', component: { template: '<div />' } },
      { path: '/stats', name: 'stats', component: { template: '<div />' } },
    ],
  })
}

let pinia: ReturnType<typeof createPinia>

async function mountView(query: Record<string, string> = {}) {
  const router = makeRouter()
  await router.push({ path: '/', query })
  await router.isReady()
  const wrapper = mount(InboxView, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('InboxView — regression gate', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    vi.clearAllMocks()
    useAccountStore().account = testAccount
    vi.mocked(api.listAccounts).mockResolvedValue(ok([testAccount]))
    vi.mocked(api.getStats).mockResolvedValue(ok({ totals: { allowed: 0, quarantined: 0, blocked: 0, aliases: 0 }, daily: [], monthly: [] }))
    vi.mocked(api.listResources).mockResolvedValue(ok({ resources: [], pagination: { cursor: null } }))
    vi.mocked(api.listSignals).mockResolvedValue(ok({ signals: [], pagination: { cursor: null } }))
  })

  it('shows loading skeleton before data arrives', async () => {
    vi.mocked(api.listThreads).mockReturnValue(new Promise(() => {}))
    const router = makeRouter()
    await router.push('/')
    await router.isReady()
    const wrapper = mount(InboxView, { global: { plugins: [pinia, router] } })
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[role="status"][aria-label="Loading inbox…"]').exists()).toBe(true)
  })

  it('renders thread list after load', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' }), mockThread({ threadId: 't2' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()
    expect(wrapper.findAll('[data-thread-id]')).toHaveLength(2)
  })

  it('shows a recent sign-in code above the thread list, while its row keeps the inline panel', async () => {
    const recent = new Date(Date.now() - 60_000).toISOString()
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't_auth', workflow: 'auth', lastSignalAt: recent, createdAt: recent, updatedAt: recent })],
      pagination: { cursor: null },
    }))
    vi.mocked(api.listSignals).mockResolvedValue(ok({
      signals: [{
        signalId: 's1', threadId: 't_auth', source: 'system', status: 'active', type: 'email', createdAt: recent,
        data: {
          receivedAt: recent, summary: 'Code', from: { address: 'a@stripe.com' }, to: [{ address: 'me@example.com' }], cc: [], subject: 'Code',
          body: '', attachments: [], headers: {}, recipientAddress: 'me@example.com', workflow: 'auth',
          workflowData: { authType: 'verification', service: 'Stripe', code: '847291' }, actions: [], spamScore: 0,
        },
      } as Signal],
      pagination: { cursor: null },
    }))

    const wrapper = await mountView()

    const highlight = wrapper.findComponent({ name: 'InboxHighlight' })
    expect(highlight.text()).toContain('Copy code')
    expect(highlight.element.compareDocumentPosition(wrapper.find('[data-thread-id="t_auth"]').element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(wrapper.find('[data-thread-id="t_auth"]').text()).toContain('847 291')
  })

  it('shows empty state when no threads exist', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()
    // The skeleton is held for a minimum duration after loading finishes (useHoldTrue)
    // so a fast resolve doesn't flicker it on/off — wait that out before asserting.
    await new Promise((resolve) => setTimeout(resolve, 120))
    await flushPromises()
    expect(wrapper.findComponent({ name: 'InboxEmpty' }).exists()).toBe(true)
  })

  it('keeps showing the list (no skeleton) while refetching when the view has threads', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()

    vi.mocked(api.listThreads).mockReturnValue(new Promise(() => {}))
    wrapper.findComponent({ name: 'InboxTabBar' }).vm.$emit('change', 'all')
    await flushPromises()

    expect(wrapper.find('[role="status"][aria-label="Loading inbox…"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-thread-id]')).toHaveLength(1)
  })

  it('shows "Checking for new mail" instead of the skeleton when other views have threads but this one is empty', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1', status: 'active' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()

    vi.mocked(api.listThreads).mockReturnValue(new Promise(() => {}))
    wrapper.findComponent({ name: 'InboxTabBar' }).vm.$emit('change', 'archived')
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 120))
    await flushPromises()

    expect(wrapper.find('[role="status"][aria-label="Loading inbox…"]').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'InboxEmpty' }).text()).toContain('Checking for new mail')
  })

  it('shows error banner on fetch failure', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(err(new ApiError(500, 'Server error')))
    const wrapper = await mountView()
    expect(wrapper.findComponent({ name: 'InboxError' }).exists()).toBe(true)
  })

  it('switches tabs and loads different status', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1', status: 'active' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()

    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't2', status: 'archived' })],
      pagination: { cursor: null },
    }))
    wrapper.findComponent({ name: 'InboxTabBar' }).vm.$emit('change', 'archived')
    await flushPromises()

    expect(api.listThreads).toHaveBeenCalledWith('acc_1', expect.objectContaining({ status: 'archived' }))
  })

  it('archive moves thread out of active list (optimistic)', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' }), mockThread({ threadId: 't2' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()
    expect(wrapper.findAll('[data-thread-id]')).toHaveLength(2)

    // Never resolves: the row must leave the list from the optimistic status change alone
    vi.mocked(api.patchThread).mockReturnValue(new Promise(() => {}))
    // The row's archive button is a mobile swipe action; call its handler directly
    const row = wrapper.findAllComponents({ name: 'ActiveThreadRow' })[0]
    ;(row.vm as unknown as { archiveThread: () => void }).archiveThread()
    await flushPromises()
    expect(wrapper.findAll('[data-thread-id]')).toHaveLength(1)
  })

  it('bulk archive removes selected threads', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' }), mockThread({ threadId: 't2' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()

    // Pass this test's pinia: components from earlier tests can still reset the active one
    const store = useThreadsStore(pinia)
    store.selectAll(['t1', 't2'])
    await wrapper.vm.$nextTick()

    vi.mocked(api.patchThread)
      .mockResolvedValueOnce(ok(mockThread({ threadId: 't1', status: 'archived' })))
      .mockResolvedValueOnce(ok(mockThread({ threadId: 't2', status: 'archived' })))
    await wrapper.findComponent({ name: 'BulkActionBar' }).props('archiveAction')()
    await flushPromises()

    expect(wrapper.findAll('[data-thread-id]')).toHaveLength(0)
  })

  it('shows Load more button when cursor is present', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' })],
      pagination: { cursor: 'next_cursor' },
    }))
    const wrapper = await mountView()

    const loadMoreBtn = wrapper.findAll('button').find(b => b.text() === 'Load more')
    expect(loadMoreBtn).toBeTruthy()
  })

  it('refresh button triggers new fetch', async () => {
    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' })],
      pagination: { cursor: null },
    }))
    const wrapper = await mountView()
    vi.clearAllMocks()

    vi.mocked(api.listThreads).mockResolvedValue(ok({
      threads: [mockThread({ threadId: 't1' })],
      pagination: { cursor: null },
    }))
    vi.mocked(api.listSignals).mockResolvedValue(ok({ signals: [], pagination: { cursor: null } }))
    const refreshBtn = wrapper.findAll('button').find(b => b.text().includes('Refresh'))
    if (refreshBtn) {
      await refreshBtn.trigger('click')
      await flushPromises()
      // The backend treats a present `refresh` value as a signal to wake the IMAP/JMAP IDLE
      // listener for the account (see threadsApi.ts) — the button is a no-op without it.
      expect(api.listThreads).toHaveBeenCalledWith('acc_1', expect.objectContaining({ refresh: expect.any(String) }))
    }
  })
})
