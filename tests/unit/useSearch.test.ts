import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { QueryClient } from '@tanstack/vue-query'
import { ok } from 'neverthrow'
import { useAccountStore } from '@/stores/account'
import { useSearch, type UseSearchReturn } from '@/composables/useSearch'
import { queryKeys } from '@/lib/queryKeys'
import { updateThreadCache } from '@/lib/threadCache'
import type { Account, Rule, Thread } from '@/types/server'

const testQueryClient = new QueryClient()
vi.mock('@tanstack/vue-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tanstack/vue-query')>()
  return { ...actual, useQueryClient: () => testQueryClient }
})

vi.mock('@/lib/api', () => ({
  api: { listThreads: vi.fn(), listAliases: vi.fn(), listRules: vi.fn(), listTemplates: vi.fn() },
}))
import { api } from '@/lib/api'

const ACC = 'acc_1'

function thread(threadId: string, overrides: Partial<Thread> = {}): Thread {
  return {
    threadId, subject: 'Quarterly plan', summary: 'Planning', status: 'active', workflow: 'conversation', labels: [],
    lastSignalAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', createdAt: '2026-12-01T00:00:00Z',
    sender: { address: 'alice@example.com' }, recipientAddress: 'me@warrenparad.net',
    ...overrides,
  } as unknown as Thread
}

function mountSearch(): UseSearchReturn {
  let search!: UseSearchReturn
  mount(defineComponent({ setup() { search = useSearch({ mode: 'full' }); return () => h('div') } }))
  return search
}

/** Lets the debounce fire and the search start, without settling the API calls. */
async function startSearch(search: UseSearchReturn, q: string) {
  search.query.value = q
  await nextTick()
  vi.advanceTimersByTime(300)
  await nextTick()
}

describe('useSearch — cached results first, then the API', () => {
  let resolveThreads: (threads: Thread[]) => void

  beforeEach(() => {
    vi.useFakeTimers()
    setActivePinia(createPinia())
    testQueryClient.clear()
    useAccountStore().account = { accountId: ACC, name: 'Test', filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' }, createdAt: '', updatedAt: '' } as Account
    vi.mocked(api.listThreads).mockImplementation(() => new Promise((resolve) => { resolveThreads = (threads) => resolve(ok({ threads, pagination: { cursor: null } })) }))
    vi.mocked(api.listAliases).mockResolvedValue(ok([]))
    vi.mocked(api.listRules).mockResolvedValue(ok([]))
    vi.mocked(api.listTemplates).mockResolvedValue(ok([]))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows cached threads matching the subject, summary, sender or alias while the API is still searching', async () => {
    updateThreadCache(testQueryClient, ACC, [
      thread('thr_alias', { recipientAddress: 'meetup@warrenparad.net', lastSignalAt: '2026-12-03T00:00:00Z' }),
      thread('thr_sender', { sender: { address: 'info@meetup.com' }, lastSignalAt: '2026-12-02T00:00:00Z' }),
      thread('thr_subject', { subject: 'Your Meetup RSVP', lastSignalAt: '2026-12-01T00:00:00Z' }),
      thread('thr_other'),
      thread('thr_ghost', { subject: 'Meetup', lastSignalAt: null as unknown as string }),
    ])
    const search = mountSearch()

    await startSearch(search, 'meetup')

    expect(search.loading.value).toBe(true)
    expect(search.results.value.threads.map((t) => t.threadId)).toEqual(['thr_alias', 'thr_sender', 'thr_subject'])
  })

  it('shows cached rules matching the query while the API is still searching', async () => {
    testQueryClient.setQueryData<Rule[]>(queryKeys.rules.all(ACC), [{ ruleId: 'rule_1', name: 'Meetup to calendar', condition: '{}' } as Rule, { ruleId: 'rule_2', name: 'Bank', condition: '{}' } as Rule])
    const search = mountSearch()

    await startSearch(search, 'meetup')

    expect(search.results.value.rules.map((r) => r.ruleId)).toEqual(['rule_1'])
  })

  it('then lists the API results in their order, followed by cached matches the API did not return, each once', async () => {
    updateThreadCache(testQueryClient, ACC, [thread('thr_cached', { subject: 'Meetup' }), thread('thr_both', { subject: 'Meetup' })])
    const search = mountSearch()
    await startSearch(search, 'meetup')

    resolveThreads([thread('thr_api'), thread('thr_both', { subject: 'Meetup' })])
    await vi.runAllTimersAsync()

    expect(search.loading.value).toBe(false)
    expect(search.results.value.threads.map((t) => t.threadId)).toEqual(['thr_api', 'thr_both', 'thr_cached'])
  })
})
