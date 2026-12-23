import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { setActivePinia, createPinia } from 'pinia'
import { ok, err, type Result } from 'neverthrow'
import { useQueryClient } from '@tanstack/vue-query'
import { useSetThreadSaved } from '@/composables/useThreadQueries'
import { useAccountStore } from '@/stores/account'
import { queryKeys } from '@/lib/queryKeys'
import type { Thread } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { ...actual.api, patchThread: vi.fn() } }
})

import { api, ApiError } from '@/lib/api'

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
    retentionDuration: 'P1Y',
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => { resolve = r })
  return { promise, resolve }
}

function mountComposable() {
  let mutation!: ReturnType<typeof useSetThreadSaved>
  let queryClient!: ReturnType<typeof useQueryClient>
  mount(defineComponent({
    setup() {
      mutation = useSetThreadSaved()
      queryClient = useQueryClient()
      return () => null
    },
  }))
  // The shared test QueryClient has gcTime 0, which would drop an observer-less thread map between awaits.
  queryClient.setQueryDefaults(queryKeys.threads('acc_1'), { gcTime: Infinity })
  return { mutation, queryClient }
}

const cachedThread = (qc: ReturnType<typeof useQueryClient>) =>
  qc.getQueryData<Record<string, Thread>>(queryKeys.threads('acc_1'))?.['thread_1']

describe('useSetThreadSaved', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useAccountStore().account = {
      accountId: 'acc_1',
      name: 'Test',
      filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
    }
  })

  it('shows the new state immediately, while the request is still in flight', async () => {
    const first = deferred<Result<Thread, ApiError>>()
    vi.mocked(api.patchThread).mockReturnValue(first.promise as never)
    const { mutation, queryClient } = mountComposable()
    queryClient.setQueryData(queryKeys.threads('acc_1'), { thread_1: makeThread() })

    mutation.mutate({ threadId: 'thread_1', saved: true })
    await flushPromises()

    expect(cachedThread(queryClient)?.saved).toBe(true)
    expect(cachedThread(queryClient)?.retentionDuration).toBeUndefined()
    expect(api.patchThread).toHaveBeenCalledWith('acc_1', 'thread_1', { saved: true })

    first.resolve(ok(makeThread({ saved: true, retentionDuration: undefined, updatedAt: '2025-06-02T00:00:00Z' })))
    await flushPromises()
    expect(cachedThread(queryClient)?.saved).toBe(true)
  })

  it('sends rapid toggles for one thread one at a time, in order', async () => {
    const first = deferred<Result<Thread, ApiError>>()
    const second = deferred<Result<Thread, ApiError>>()
    vi.mocked(api.patchThread).mockReturnValueOnce(first.promise as never).mockReturnValueOnce(second.promise as never)
    const { mutation, queryClient } = mountComposable()
    queryClient.setQueryData(queryKeys.threads('acc_1'), { thread_1: makeThread() })

    mutation.mutate({ threadId: 'thread_1', saved: true })
    await flushPromises()
    mutation.mutate({ threadId: 'thread_1', saved: false })
    await flushPromises()

    // The second request has not been sent: the first is still being applied by the backend.
    expect(api.patchThread).toHaveBeenCalledTimes(1)
    // ...but the user already sees their latest choice.
    expect(cachedThread(queryClient)?.saved).toBe(false)

    first.resolve(ok(makeThread({ saved: true, retentionDuration: undefined, updatedAt: '2025-06-02T00:00:00Z' })))
    await flushPromises()

    expect(api.patchThread).toHaveBeenCalledTimes(2)
    expect(vi.mocked(api.patchThread).mock.calls.map((c) => c[2])).toEqual([{ saved: true }, { saved: false }])
    // The older response did not overwrite what the user chose next.
    expect(cachedThread(queryClient)?.saved).toBe(false)

    second.resolve(ok(makeThread({ retentionDuration: 'P27M', updatedAt: '2025-06-03T00:00:00Z' })))
    await flushPromises()
    expect(cachedThread(queryClient)?.saved).toBeFalsy()
    expect(cachedThread(queryClient)?.retentionDuration).toBe('P27M')
  })

  it('does not hold back toggles on different threads', async () => {
    const one = deferred<Result<Thread, ApiError>>()
    const two = deferred<Result<Thread, ApiError>>()
    vi.mocked(api.patchThread).mockReturnValueOnce(one.promise as never).mockReturnValueOnce(two.promise as never)
    const { mutation, queryClient } = mountComposable()
    queryClient.setQueryData(queryKeys.threads('acc_1'), { thread_1: makeThread(), thread_2: makeThread({ threadId: 'thread_2' }) })

    mutation.mutate({ threadId: 'thread_1', saved: true })
    mutation.mutate({ threadId: 'thread_2', saved: true })
    await flushPromises()

    expect(api.patchThread).toHaveBeenCalledTimes(2)

    // Leave nothing pending: the in-flight map is module state shared with the other tests.
    one.resolve(ok(makeThread({ saved: true })))
    two.resolve(ok(makeThread({ threadId: 'thread_2', saved: true })))
    await flushPromises()
  })

  it('rolls back, and the next toggle still goes out, after a failed request', async () => {
    vi.mocked(api.patchThread)
      .mockResolvedValueOnce(err(new ApiError(500, 'boom')))
      .mockResolvedValueOnce(ok(makeThread({ saved: true, retentionDuration: undefined })))
    const { mutation, queryClient } = mountComposable()
    queryClient.setQueryData(queryKeys.threads('acc_1'), { thread_1: makeThread() })

    mutation.mutate({ threadId: 'thread_1', saved: true }, { onError: () => undefined })
    await flushPromises()
    expect(cachedThread(queryClient)?.saved).toBeFalsy()
    expect(cachedThread(queryClient)?.retentionDuration).toBe('P1Y')

    mutation.mutate({ threadId: 'thread_1', saved: true })
    await flushPromises()
    expect(api.patchThread).toHaveBeenCalledTimes(2)
    expect(cachedThread(queryClient)?.saved).toBe(true)
  })
})
