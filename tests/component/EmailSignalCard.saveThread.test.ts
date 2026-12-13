import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { ok } from 'neverthrow'
import { createRouter, createMemoryHistory } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import EmailSignalCard from '@/components/EmailSignalCard.vue'
import { useAccountStore } from '@/stores/account'
import { queryKeys } from '@/lib/queryKeys'
import type { Signal, Thread } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { ...actual.api, patchThread: vi.fn() } }
})

import { api } from '@/lib/api'

function mockEmailSignal(overrides: Partial<Signal> = {}): Signal {
  return {
    signalId: 'sig_1',
    threadId: 'thread_1',
    type: 'email',
    source: 'system',
    status: 'active',
    createdAt: '2025-01-01T12:00:00Z',
    data: {
      receivedAt: '2025-01-01T12:00:00Z',
      summary: 'Test',
      from: { address: 'sender@example.com', name: 'Sender' },
      to: [{ address: 'inbox@example.com' }],
      cc: [],
      subject: 'Test subject',
      body: '<p>Hello</p>',
      attachments: [],
      headers: {},
      recipientAddress: 'inbox@example.com',
      workflow: 'conversation',
      spamScore: 0,
    },
    ...overrides,
  } as Signal
}

function makeThread(overrides: Partial<Thread> = {}): Thread {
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

let pinia: ReturnType<typeof createPinia>

async function mountCard(signal: Signal, thread?: Thread) {
  if (thread) useQueryClient().setQueryData(queryKeys.threads('acc_1'), { [thread.threadId]: thread })

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/threads/:id', name: 'thread-detail', component: { template: '<div />' } }],
  })
  await router.push('/threads/thread_1')
  await router.isReady()

  const wrapper = mount(EmailSignalCard, { props: { signal }, global: { plugins: [pinia, router] }, attachTo: document.body })
  await wrapper.find('[aria-label="Signal actions"]').trigger('click')
  return wrapper
}

const saveItem = (wrapper: Awaited<ReturnType<typeof mountCard>>) =>
  wrapper.findAll('button').find((b) => b.text().includes('Save thread permanently'))

describe('EmailSignalCard — save thread permanently', () => {
  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    vi.clearAllMocks()
    useAccountStore().account = {
      accountId: 'acc_1',
      name: 'Test',
      filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
    }
  })

  it('saves the whole thread (not just the signal) from the signal menu', async () => {
    vi.mocked(api.patchThread).mockResolvedValue(ok(makeThread({ saved: true })))
    const wrapper = await mountCard(mockEmailSignal(), makeThread())

    await saveItem(wrapper)!.trigger('click')
    await flushPromises()

    expect(api.patchThread).toHaveBeenCalledWith('acc_1', 'thread_1', { saved: true })
  })

  it('is hidden once the thread is saved', async () => {
    const wrapper = await mountCard(mockEmailSignal(), makeThread({ saved: true }))

    expect(saveItem(wrapper)).toBeUndefined()
  })

  it('is hidden for a signal that belongs to no thread (quarantined)', async () => {
    const wrapper = await mountCard(mockEmailSignal({ threadId: undefined }))

    expect(saveItem(wrapper)).toBeUndefined()
  })
})
