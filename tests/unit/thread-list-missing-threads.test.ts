import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useQueryClient, type QueryClient } from '@tanstack/vue-query'
import { ok, err } from 'neverthrow'
import { useAccountStore } from '@/stores/account'
import { usePrefetchActiveThreads, useThreadLoader, useThreadMap, useThreads } from '@/composables/useThreadQueries'
import { getCachedThread, updateThreadCache } from '@/lib/threadCache'
import type { Account, Thread, ThreadStatus } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { listThreads: vi.fn(), getThread: vi.fn() } }
})
import { api, ApiError } from '@/lib/api'

const ACC = 'acc_1'
const day = (d: number) => `2026-12-${String(d).padStart(2, '0')}T10:00:00.000Z`

function thread(threadId: string, lastSignalDay: number, overrides: Partial<Thread> = {}): Thread {
  return {
    threadId, subject: threadId, summary: threadId, status: 'active', workflow: 'conversation', labels: [],
    lastSignalAt: day(lastSignalDay), updatedAt: day(lastSignalDay), createdAt: day(1), sender: { address: 'a@example.com' },
    ...overrides,
  }
}

/** The thread as the server has it after it was archived on another device: later updatedAt, same lastSignalAt. */
const archivedElsewhere = (threadId: string, lastSignalDay: number) => thread(threadId, lastSignalDay, { status: 'archived', updatedAt: day(28) })

const page = (threads: Thread[], cursor: string | null = null) => ok({ threads, pagination: { cursor } })

describe('threads cached with a status the server no longer lists them under', () => {
  let queryClient: QueryClient
  let wrapper: VueWrapper | undefined

  beforeEach(() => {
    vi.resetAllMocks()
    setActivePinia(createPinia())
    useAccountStore().account = { accountId: ACC, name: 'Test', filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' }, createdAt: '', updatedAt: '' } as Account
    queryClient = useQueryClient()
  })
  afterEach(() => wrapper?.unmount())

  function mountSetup(setup: () => void) {
    wrapper = mount(defineComponent({ setup() { setup(); return () => h('div') } }))
  }

  function load(tab: ThreadStatus | 'all' = 'active') {
    const status = tab === 'all' ? undefined : tab
    let result!: { loader: ReturnType<typeof useThreadLoader>; shown: () => string[] }
    mountSetup(() => {
      const shown = useThreads(() => status)
      result = { loader: useThreadLoader(() => status), shown: () => shown.value.map((t) => t.threadId) }
    })
    return result
  }

  it('drops a thread from the inbox when it was archived elsewhere since it was cached', async () => {
    updateThreadCache(queryClient, ACC, [thread('kept', 20), thread('gone', 15)])
    vi.mocked(api.listThreads).mockResolvedValue(page([thread('kept', 20)]))
    vi.mocked(api.getThread).mockResolvedValue(ok(archivedElsewhere('gone', 15)))

    const { shown } = load()
    expect(shown()).toEqual(['kept', 'gone'])
    await flushPromises()

    expect(shown()).toEqual(['kept'])
    expect(vi.mocked(api.getThread).mock.calls).toEqual([[ACC, 'gone']])
    expect(getCachedThread(queryClient, ACC, 'gone')?.status).toBe('archived')
  })

  it('removes a missing thread the server no longer has', async () => {
    updateThreadCache(queryClient, ACC, [thread('gone', 15)])
    vi.mocked(api.listThreads).mockResolvedValue(page([]))
    vi.mocked(api.getThread).mockResolvedValue(err(new ApiError(404, 'Not found')))

    load()
    await flushPromises()

    expect(getCachedThread(queryClient, ACC, 'gone')).toBeUndefined()
  })

  it('keeps a missing thread when refetching it fails or says it is still active', async () => {
    updateThreadCache(queryClient, ACC, [thread('unreachable', 16), thread('lagging', 15)])
    vi.mocked(api.listThreads).mockResolvedValue(page([]))
    vi.mocked(api.getThread).mockImplementation(async (_acc, id) => id === 'lagging' ? ok(thread('lagging', 15)) : err(new ApiError(500, 'Boom')))

    const { shown } = load()
    await flushPromises()

    expect(api.getThread).toHaveBeenCalledTimes(2)
    expect(shown()).toEqual(['unreachable', 'lagging'])
  })

  it('checks only the range a page covers, and the older range once its page is loaded', async () => {
    updateThreadCache(queryClient, ACC, [thread('p1-gone', 15), thread('p2-gone', 7), thread('p3-gone', 3)])
    vi.mocked(api.listThreads)
      .mockResolvedValueOnce(page([thread('a', 20), thread('b', 10)], 'cursor-1'))
      .mockResolvedValueOnce(page([thread('c', 9), thread('d', 5)], 'cursor-2'))
      .mockResolvedValueOnce(page([thread('e', 4)]))
    vi.mocked(api.getThread).mockImplementation(async (_acc, id) => ok(archivedElsewhere(id, 15)))
    const refetched = () => vi.mocked(api.getThread).mock.calls.map(([, id]) => id)

    const { loader } = load()
    await flushPromises()
    expect(refetched()).toEqual(['p1-gone'])

    await loader.loadMore()
    await flushPromises()
    expect(refetched()).toEqual(['p1-gone', 'p2-gone'])

    // The last page has no older bound
    await loader.loadMore()
    await flushPromises()
    expect(refetched()).toEqual(['p1-gone', 'p2-gone', 'p3-gone'])
  })

  it('orders threads with the same lastSignalAt by id, as the server does', async () => {
    updateThreadCache(queryClient, ACC, [thread('thr_3', 10), thread('thr_1', 10)])
    vi.mocked(api.listThreads).mockResolvedValue(page([thread('thr_2', 10)], 'cursor-1'))
    vi.mocked(api.getThread).mockResolvedValue(ok(archivedElsewhere('thr_3', 10)))

    load()
    await flushPromises()

    // Newest first: thr_3 precedes thr_2 so belongs on this page; thr_1 comes on the next one.
    expect(vi.mocked(api.getThread).mock.calls).toEqual([[ACC, 'thr_3']])
  })

  it('corrects the Archived tab when a thread was moved back to the inbox elsewhere', async () => {
    updateThreadCache(queryClient, ACC, [thread('back', 15, { status: 'archived' })])
    vi.mocked(api.listThreads).mockResolvedValue(page([]))
    vi.mocked(api.getThread).mockResolvedValue(ok(thread('back', 15, { updatedAt: day(28) })))

    const { shown } = load('archived')
    await flushPromises()

    expect(shown()).toEqual([])
    expect(getCachedThread(queryClient, ACC, 'back')?.status).toBe('active')
  })

  it('does not refetch from the All list, where a missing thread says nothing about its status', async () => {
    updateThreadCache(queryClient, ACC, [thread('older', 3)])
    vi.mocked(api.listThreads).mockResolvedValue(page([thread('a', 20)]))

    load('all')
    await flushPromises()

    expect(api.getThread).not.toHaveBeenCalled()
  })

  it('leaves alone a thread the user moved while the list was in flight', async () => {
    updateThreadCache(queryClient, ACC, [thread('moved', 15, { status: 'archived' })])
    let respond!: (value: ReturnType<typeof page>) => void
    vi.mocked(api.listThreads).mockReturnValue(new Promise((resolve) => { respond = resolve }))

    const { shown } = load()
    updateThreadCache(queryClient, ACC, [{ threadId: 'moved', status: 'active' }])
    respond(page([]))
    await flushPromises()

    expect(api.getThread).not.toHaveBeenCalled()
    expect(shown()).toEqual(['moved'])
  })

  it('shows a snoozed thread that woke up elsewhere', async () => {
    updateThreadCache(queryClient, ACC, [thread('snoozed', 5, { status: 'archived' })])
    vi.mocked(api.listThreads).mockResolvedValue(page([thread('snoozed', 28)]))

    const { shown } = load()
    await flushPromises()

    expect(shown()).toEqual(['snoozed'])
  })

  it('checks every page of the startup prefetch, refetching a thread once when lists overlap', async () => {
    updateThreadCache(queryClient, ACC, [thread('p1-gone', 15), thread('p2-gone', 7)])
    vi.mocked(api.listThreads).mockImplementation(async (_acc, { cursor }) =>
      cursor ? page([thread('c', 9), thread('d', 5)]) : page([thread('a', 20), thread('b', 10)], 'cursor-1'))
    vi.mocked(api.getThread).mockImplementation(async (_acc, id) => ok(archivedElsewhere(id, 15)))

    mountSetup(() => {
      useThreadMap()
      useThreadLoader(() => 'active')
      void usePrefetchActiveThreads().prefetch()
    })
    await flushPromises()

    expect(vi.mocked(api.getThread).mock.calls.map(([, id]) => id).sort()).toEqual(['p1-gone', 'p2-gone'])
  })
})
