import { describe, it, expect, vi, beforeEach } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useQueryClient, type QueryClient } from '@tanstack/vue-query'
import { ok, err } from 'neverthrow'
import { useAccountStore } from '@/stores/account'
import { useArchiveWithNewSignalCheck, useBulkArchiveWithNewSignalCheck, useThreadLoader, useThreadMap, useThreadsWithUnseenSignals } from '@/composables/useThreadQueries'
import { useConfirmDialog } from '@/composables/useConfirmDialog'
import { getCachedThread, updateThreadCache } from '@/lib/threadCache'
import type { Account, Thread } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { patchThread: vi.fn(), getThread: vi.fn(), listThreads: vi.fn() } }
})
import { api, ApiError } from '@/lib/api'

const ACC = 'acc_1'
const SEEN = '2026-12-01T10:00:00Z'
const NEWER = '2026-12-01T11:00:00Z'

function thread(overrides: Partial<Thread> = {}): Thread {
  return {
    threadId: 'thr_1', subject: 'Plan', summary: 'Plan', status: 'active', workflow: 'conversation', labels: [],
    lastSignalAt: SEEN, updatedAt: SEEN, createdAt: SEEN, sender: { address: 'a@example.com' }, recipientAddress: 'me@example.com',
    ...overrides,
  } as unknown as Thread
}

const newerSignals = () => err(new ApiError(412, 'The thread has signals newer than If-Unmodified-Since (THREAD_HAS_NEWER_SIGNALS) [412]'))

// tests/setup.ts installs the per-test QueryClient that both this test and the composable use.
function mountComposable<T>(useComposable: () => T): T {
  let composable!: T
  // useThreadMap keeps the thread cache observed, as any screen showing threads does.
  mount(defineComponent({ setup() { useThreadMap(); composable = useComposable(); return () => h('div') } }))
  return composable
}

const mountArchive = () => mountComposable(useArchiveWithNewSignalCheck)

describe('useArchiveWithNewSignalCheck — archiving a thread only as the user last saw it', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    useAccountStore().account = { accountId: ACC, name: 'Test', filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' }, createdAt: '', updatedAt: '' } as Account
    queryClient = useQueryClient()
    updateThreadCache(queryClient, ACC, [thread()])
  })

  it('sends the last signal time the user saw as If-Unmodified-Since, and archives', async () => {
    vi.mocked(api.patchThread).mockResolvedValue(ok(thread({ status: 'archived' })))

    const outcome = await mountArchive()('thr_1')

    expect(outcome).toBe('archived')
    expect(api.patchThread).toHaveBeenCalledWith(ACC, 'thr_1', { status: 'archived' }, { ifUnmodifiedSince: SEEN })
  })

  it('on 412, refetches the thread at once and asks the user; archiving anyway sends the new last signal time', async () => {
    vi.mocked(api.patchThread).mockResolvedValueOnce(newerSignals()).mockResolvedValueOnce(ok(thread({ status: 'archived', lastSignalAt: NEWER })))
    vi.mocked(api.getThread).mockResolvedValue(ok(thread({ lastSignalAt: NEWER, updatedAt: NEWER })))
    const dialog = useConfirmDialog()

    const outcome = mountArchive()('thr_1')
    await flushPromises()

    expect(dialog.dialogOpen.value).toBe(true)
    expect(dialog.dialogOptions.value.confirmLabel).toBe('Archive anyway')
    expect(api.getThread).toHaveBeenCalledWith(ACC, 'thr_1')
    dialog.onConfirm()

    expect(await outcome).toBe('archived')
    expect(api.patchThread).toHaveBeenLastCalledWith(ACC, 'thr_1', { status: 'archived' }, { ifUnmodifiedSince: NEWER })
  })

  it('on 412, keeping the thread sends nothing more and leaves it active with the new signal', async () => {
    vi.mocked(api.patchThread).mockResolvedValueOnce(newerSignals())
    vi.mocked(api.getThread).mockResolvedValue(ok(thread({ lastSignalAt: NEWER, updatedAt: NEWER })))
    const dialog = useConfirmDialog()

    const outcome = mountArchive()('thr_1')
    await flushPromises()
    dialog.onCancel()

    expect(await outcome).toBe('kept')
    await nextTick()
    expect(api.patchThread).toHaveBeenCalledTimes(1)
    expect(getCachedThread(queryClient, ACC, 'thr_1')).toMatchObject({ status: 'active', lastSignalAt: NEWER })
  })
})

describe('archiving from the inbox — threads that got new signals are flagged', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
    useAccountStore().account = { accountId: ACC, name: 'Test', filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' }, createdAt: '', updatedAt: '' } as Account
    queryClient = useQueryClient()
    useThreadsWithUnseenSignals().clearAll()
  })

  const mountBulk = () => mountComposable(useBulkArchiveWithNewSignalCheck)

  it('bulk archive sends each thread its last seen signal time; refused threads stay active, are refetched and flagged', async () => {
    updateThreadCache(queryClient, ACC, [thread({ threadId: 'thr_a' }), thread({ threadId: 'thr_b', lastSignalAt: '2026-12-01T09:00:00Z', updatedAt: '2026-12-01T09:00:00Z' })])
    vi.mocked(api.patchThread).mockImplementation(async (_acc, threadId) => threadId === 'thr_b' ? newerSignals() : ok(thread({ threadId, status: 'archived' })))
    vi.mocked(api.getThread).mockResolvedValue(ok(thread({ threadId: 'thr_b', lastSignalAt: NEWER, updatedAt: NEWER })))

    const outcome = await mountBulk()(['thr_a', 'thr_b'])

    expect(outcome).toEqual({ archived: ['thr_a'], kept: ['thr_b'] })
    expect(api.patchThread).toHaveBeenCalledWith(ACC, 'thr_a', { status: 'archived' }, { ifUnmodifiedSince: SEEN })
    expect(api.patchThread).toHaveBeenCalledWith(ACC, 'thr_b', { status: 'archived' }, { ifUnmodifiedSince: '2026-12-01T09:00:00Z' })
    await nextTick()
    expect(getCachedThread(queryClient, ACC, 'thr_a')).toMatchObject({ status: 'archived' })
    expect(getCachedThread(queryClient, ACC, 'thr_b')).toMatchObject({ status: 'active', lastSignalAt: NEWER })
    expect(useThreadsWithUnseenSignals().has('thr_b')).toBe(true)
    expect(useThreadsWithUnseenSignals().has('thr_a')).toBe(false)
  })

  it('a list loaded while the archive is in flight does not bring the thread back', async () => {
    updateThreadCache(queryClient, ACC, [thread()])
    let respond!: (result: Awaited<ReturnType<typeof api.patchThread>>) => void
    vi.mocked(api.patchThread).mockReturnValueOnce(new Promise((resolve) => { respond = resolve }) as never)
    vi.mocked(api.listThreads).mockResolvedValue(ok({ threads: [thread()], pagination: { cursor: null } }) as never)

    const outcome = mountBulk()(['thr_1'])
    mountComposable(() => useThreadLoader(() => 'active'))
    await flushPromises()

    expect(api.listThreads).toHaveBeenCalled()
    expect(getCachedThread(queryClient, ACC, 'thr_1')).toMatchObject({ status: 'archived' })
    respond(ok(thread({ status: 'archived' })))
    await outcome
  })

  it('a single archive the user decides against flags the thread too', async () => {
    updateThreadCache(queryClient, ACC, [thread()])
    vi.mocked(api.patchThread).mockResolvedValueOnce(newerSignals())
    vi.mocked(api.getThread).mockResolvedValue(ok(thread({ lastSignalAt: NEWER, updatedAt: NEWER })))
    const dialog = useConfirmDialog()

    const outcome = mountArchive()('thr_1')
    await flushPromises()
    dialog.onCancel()

    expect(await outcome).toBe('kept')
    expect(useThreadsWithUnseenSignals().has('thr_1')).toBe(true)
  })

  it('a flagged thread that is then archived is no longer flagged', async () => {
    updateThreadCache(queryClient, ACC, [thread()])
    useThreadsWithUnseenSignals().mark('thr_1')
    vi.mocked(api.patchThread).mockResolvedValue(ok(thread({ status: 'archived' })))

    await mountArchive()('thr_1')

    expect(useThreadsWithUnseenSignals().has('thr_1')).toBe(false)
  })
})
