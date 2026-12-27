import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useQueryClient } from '@tanstack/vue-query'
import { ok } from 'neverthrow'
import InboxHighlight from '@/components/InboxHighlight.vue'
import { useAccountStore } from '@/stores/account'
import { updateThreadCache } from '@/lib/threadCache'
import type { Account, AuthData, Signal, Thread, Workflow, WorkflowData } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { listSignals: vi.fn(), patchThread: vi.fn(), getThread: vi.fn() } }
})
import { api } from '@/lib/api'

const ACC = 'acc_1'

function thread(overrides: Partial<Thread> = {}): Thread {
  const lastSignalAt = new Date(Date.now() - 60_000).toISOString()
  return {
    threadId: 'thr_auth', workflow: 'auth', labels: [], status: 'active', summary: 'Your code', subject: 'Sign in',
    sender: { address: 'no-reply@stripe.com', name: 'Stripe' }, lastSignalAt, createdAt: lastSignalAt, updatedAt: lastSignalAt,
    ...overrides,
  }
}

function signal(workflow: Workflow, workflowData: WorkflowData, actions: Array<{ url: string; text: string | null }> = []): Signal {
  const receivedAt = new Date(Date.now() - 60_000).toISOString()
  return {
    signalId: 'sig_1', threadId: 'thr_auth', source: 'system', status: 'active', type: 'email', createdAt: receivedAt,
    data: {
      receivedAt, summary: 'Your code', from: { address: 'no-reply@stripe.com' }, to: [{ address: 'me@example.com' }], cc: [],
      subject: 'Sign in', body: '', attachments: [], headers: {}, recipientAddress: 'me@example.com',
      workflow, workflowData, actions, spamScore: 0,
    },
  } as Signal
}

const auth = (data: Partial<AuthData>): AuthData => ({ authType: 'verification', service: 'Stripe', ...data })

async function mountHighlight(threads: Thread[], signals: Signal[]) {
  updateThreadCache(useQueryClient(), ACC, threads)
  vi.mocked(api.listSignals).mockResolvedValue(ok({ signals, pagination: { cursor: null } }))
  const wrapper = mount(InboxHighlight, { global: { stubs: { RouterLink: RouterLinkStub } } })
  await flushPromises()
  return wrapper
}

describe('InboxHighlight — the auth email the user is waiting for, at the top of the inbox', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    useAccountStore().account = { accountId: ACC, name: 'Test', filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' }, createdAt: '', updatedAt: '' } as Account
    vi.mocked(api.patchThread).mockResolvedValue(ok(thread({ status: 'archived' })))
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
  })

  it('shows a code large with Copy code, which copies it and archives the thread', async () => {
    const t = thread()
    const wrapper = await mountHighlight([t], [signal('auth', auth({ code: '847291', expiresInMinutes: '10' }))])

    expect(wrapper.find('code').text()).toBe('847 291')
    await wrapper.find('button').trigger('click')
    await flushPromises()

    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('847291')
    expect(api.patchThread).toHaveBeenCalledWith(ACC, 'thr_auth', { status: 'archived' }, { ifUnmodifiedSince: t.lastSignalAt })
  })

  it.each([
    ['a magic link', auth({ actionUrl: 'https://notion.so/magic?token=abc' }), []],
    ['a password reset link from the email actions', auth({ authType: 'password_reset' }), [{ url: 'https://notion.so/magic?token=abc', text: null }]],
  ])('shows %s with Open link, which opens it in a new tab and archives the thread', async (_case, data, actions) => {
    const wrapper = await mountHighlight([thread()], [signal('auth', data, actions)])

    const link = wrapper.find('a[target="_blank"]')
    expect(link.text()).toBe('Open link')
    expect(link.attributes('href')).toBe('https://notion.so/magic?token=abc')
    await link.trigger('click')
    await flushPromises()

    expect(api.patchThread).toHaveBeenCalledWith(ACC, 'thr_auth', { status: 'archived' }, expect.anything())
  })

  it.each([
    ['a security alert', [thread()], [signal('auth', auth({ authType: 'security_alert', actionUrl: 'https://stripe.com/alert' }))]],
    ['an auth email with neither code nor link', [thread()], [signal('auth', auth({}))]],
    ['an auth email older than 15 minutes', [thread({ lastSignalAt: new Date(Date.now() - 16 * 60_000).toISOString() })], [signal('auth', auth({ code: '847291' }))]],
    ['an archived auth thread', [thread({ status: 'archived' })], [signal('auth', auth({ code: '847291' }))]],
    ['a recent thread of another workflow', [thread({ workflow: 'package' })], [signal('package', { packageType: 'out_for_delivery', retailer: 'Acme' })]],
  ])('shows nothing for %s', async (_case, threads, signals) => {
    const wrapper = await mountHighlight(threads, signals)
    expect(wrapper.html()).toBe('<!--v-if-->')
  })
})
