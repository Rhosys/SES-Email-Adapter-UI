import { computed, onScopeDispose, ref, watch } from 'vue'
import { focusManager, onlineManager, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/vue-query'
import { useAccountStore } from '@/stores/account'
import { api, type ApiError } from '@/lib/api'
import { queryKeys } from '@/lib/queryKeys'
import { unwrap } from '@/lib/queryFns'
import {
  byLastSignalDesc,
  getCachedThread,
  isVisibleThread,
  removeThreads,
  restoreThreads,
  updateThreadCache,
  type CachedThread,
  type ThreadMap,
  type ThreadPatch,
} from '@/lib/threadCache'
import { useRecentActionsStore } from '@/stores/recentActions'
import { useConfirmDialog } from '@/composables/useConfirmDialog'
import type { ThreadListItem, ThreadStatus } from '@/types/server'

// ─── Reading ─────────────────────────────────────────────────────────────────

/**
 * Every thread the client has seen, keyed by threadId. Reactive; never fetches by itself —
 * loaders and mutations write into it with updateThreadCache. Callers filter it themselves.
 */
export function useThreadMap() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const accountId = computed(() => accountStore.accountId)

  // Starts from whatever is cached (or empty) and is never stale, so the query never runs its own
  // fetch — a fetch would resolve after, and overwrite, writes made while it was in flight.
  const read = () => queryClient.getQueryData<ThreadMap>(queryKeys.threads(accountId.value!)) ?? {}
  const query = useQuery({
    queryKey: computed(() => queryKeys.threads(accountId.value!)),
    queryFn: read,
    initialData: read,
    enabled: computed(() => !!accountId.value),
    staleTime: Infinity,
  })

  return computed<ThreadMap>(() => query.data.value ?? {})
}

/** Visible threads in the map, optionally limited to one status, newest first. */
export function useThreads(status: () => ThreadStatus | undefined) {
  const map = useThreadMap()
  return computed<CachedThread[]>(() => {
    const s = status()
    return Object.values(map.value)
      .filter((t) => isVisibleThread(t) && (!s || t.status === s))
      .sort(byLastSignalDesc)
  })
}

// ─── Loading lists ───────────────────────────────────────────────────────────

// Per account+status: when page 1 was last fetched, and whether the server said more pages
// exist. Module-level so it outlives the components that load lists — it gates the 5-minute
// focus/reconnect refetch and backs the "50+" style badges. Cursors are not kept here; each
// caller owns its own.
const STALE_MS = 5 * 60 * 1000
const listFetches = ref<Record<string, { fetchedAt: number; hasMore: boolean }>>({})

// Whether this page load has already sent `refresh` (see useThreadLoader).
let pageLoadRefreshSent = false

function listKey(accountId: string, status: ThreadStatus | undefined) {
  return `${accountId}:${status ?? 'all'}`
}

function recordListFetch(accountId: string, status: ThreadStatus | undefined, hasMore: boolean) {
  listFetches.value = { ...listFetches.value, [listKey(accountId, status)]: { fetchedAt: Date.now(), hasMore } }
}

// The server's sort key within a status, newest first (both are compared as strings there too).
const listPosition = (t: Pick<ThreadListItem, 'lastSignalAt' | 'threadId'>) => `${t.lastSignalAt}#${t.threadId}`

const cachedThreads = (queryClient: QueryClient, accountId: string) =>
  queryClient.getQueryData<ThreadMap>(queryKeys.threads(accountId)) ?? {}

// Threads whose status change is still on its way to the server. Until it is answered, anything read
// from the server may predate it, and writing that to the cache would undo the optimistic status.
const pendingStatusChanges = new Set<string>()

async function holdStatus<T>(threadIds: string[], request: Promise<T>): Promise<T> {
  for (const id of threadIds) pendingStatusChanges.add(id)
  try {
    return await request
  } finally {
    for (const id of threadIds) pendingStatusChanges.delete(id)
  }
}

/** Caches threads read from the server, except cached ones with a status change still in flight. */
function cacheFetchedThreads(queryClient: QueryClient, accountId: string, threads: ThreadPatch[]) {
  const cached = cachedThreads(queryClient, accountId)
  updateThreadCache(queryClient, accountId, threads.filter((t) => !cached[t.threadId] || !pendingStatusChanges.has(t.threadId)))
}

const REFETCH_CONCURRENCY = 10
// Several lists load the same page at app start; each missing thread is refetched once.
const refetchingMissing = new Set<string>()

/**
 * Refetches threads a list should have contained but didn't. Being missing doesn't say what
 * happened to a thread (archived or deleted elsewhere, or the listing is lagging), so ask. A thread
 * changed here in the meantime is left as it is; one that can't be fetched is retried by the next list.
 */
async function refetchMissing(queryClient: QueryClient, accountId: string, missing: CachedThread[]) {
  const key = (t: CachedThread) => `${accountId}:${t.threadId}`
  const queue = missing.filter((t) => !refetchingMissing.has(key(t)))
  for (const t of queue) refetchingMissing.add(key(t))

  async function worker() {
    for (let t = queue.shift(); t; t = queue.shift()) {
      try {
        const res = await api.getThread(accountId, t.threadId)
        if (getCachedThread(queryClient, accountId, t.threadId) !== t) continue
        if (res.isOk()) updateThreadCache(queryClient, accountId, [res.value])
        else if (res.error.status === 404) removeThreads(queryClient, accountId, [t.threadId])
      } finally {
        refetchingMissing.delete(key(t))
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(REFETCH_CONCURRENCY, queue.length) }, worker))
}

/**
 * Merges one page of a list into the thread map, then refetches cached threads of that status which
 * fall within the page's range but are not in it. The range runs from the previous page's last
 * thread (`after`, undefined for page 1) to this page's last thread, or has no older end when this is
 * the last page. `before` is the map when the request was sent: threads changed since are skipped.
 * Returns the `after` for the next page.
 */
function mergeListPage(
  queryClient: QueryClient,
  accountId: string,
  status: ThreadStatus | undefined,
  { threads, hasMore, before, after }: { threads: ThreadListItem[]; hasMore: boolean; before: ThreadMap; after: string | undefined },
): string | undefined {
  cacheFetchedThreads(queryClient, accountId, threads)
  const last = threads.at(-1)
  const end = last ? listPosition(last) : after
  // The All list has every status, so a thread missing from it can't have a wrong one.
  if (!status || (hasMore && !last)) return end

  const listed = new Set(threads.map((t) => t.threadId))
  const missing = Object.values(cachedThreads(queryClient, accountId)).filter((t) =>
    t.status === status
    && isVisibleThread(t)
    && !listed.has(t.threadId)
    && !pendingStatusChanges.has(t.threadId)
    && before[t.threadId] === t
    && (!after || listPosition(t) < after)
    && (!hasMore || listPosition(t) > end!))
  void refetchMissing(queryClient, accountId, missing)
  return end
}

/**
 * Loads pages of threads for one status (undefined = every status) into the thread map. The
 * caller owns the cursor: it lives in this instance and is gone when the component unmounts.
 * Page 1 is fetched on creation, on status/account change and on refresh(); focus and reconnect
 * refetch page 1 only when it is older than 5 minutes.
 */
export function useThreadLoader(status: () => ThreadStatus | undefined) {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  const cursor = ref<string | undefined>()
  const hasMore = ref(false)
  const isFetching = ref(false)
  const isFetchingNextPage = ref(false)
  const hasFetched = ref(false)
  const error = ref<ApiError | null>(null)
  // List position of the last thread loaded, where the next page starts.
  let loadedTo: string | undefined
  // A page-1 fetch supersedes any earlier one still in flight (e.g. a fast tab switch).
  let generation = 0

  async function fetchFirstPage(refresh?: string) {
    const accountId = accountStore.accountId
    if (!accountId) return
    const s = status()
    const gen = ++generation
    isFetching.value = true
    const before = cachedThreads(queryClient, accountId)
    const res = await api.listThreads(accountId, { status: s, limit: 50, ...(refresh ? { refresh } : {}) })
    if (gen !== generation) return
    isFetching.value = false
    hasFetched.value = true
    if (res.isErr()) {
      error.value = res.error
      return
    }
    error.value = null
    cursor.value = res.value.pagination.cursor ?? undefined
    hasMore.value = !!cursor.value
    loadedTo = mergeListPage(queryClient, accountId, s, { threads: res.value.threads, hasMore: hasMore.value, before, after: undefined })
    recordListFetch(accountId, s, hasMore.value)
  }

  async function loadMore() {
    const accountId = accountStore.accountId
    if (!accountId || !cursor.value || isFetchingNextPage.value) return
    const gen = generation
    isFetchingNextPage.value = true
    const s = status()
    const before = cachedThreads(queryClient, accountId)
    const res = await api.listThreads(accountId, { status: s, cursor: cursor.value, limit: 50 })
    isFetchingNextPage.value = false
    if (gen !== generation) return
    if (res.isErr()) {
      error.value = res.error
      return
    }
    cursor.value = res.value.pagination.cursor ?? undefined
    hasMore.value = !!cursor.value
    loadedTo = mergeListPage(queryClient, accountId, s, { threads: res.value.threads, hasMore: hasMore.value, before, after: loadedTo })
  }

  // `refresh` tells the backend to wake the account's IMAP/JMAP IDLE listener. Sent on the Refresh
  // button and once per page load, not on remounts, tab switches or background refetches.
  const refresh = () => fetchFirstPage(new Date().toISOString())

  function refetchIfStale() {
    const accountId = accountStore.accountId
    if (!accountId) return
    const last = listFetches.value[listKey(accountId, status())]?.fetchedAt ?? 0
    if (Date.now() - last > STALE_MS) void fetchFirstPage()
  }

  watch(
    [() => accountStore.accountId, status],
    () => {
      if (!pageLoadRefreshSent && accountStore.accountId) {
        pageLoadRefreshSent = true
        void refresh()
      } else {
        void fetchFirstPage()
      }
    },
    { immediate: true },
  )

  const stopFocus = focusManager.subscribe((focused) => { if (focused) refetchIfStale() })
  const stopOnline = onlineManager.subscribe((online) => { if (online) refetchIfStale() })
  onScopeDispose(() => {
    stopFocus()
    stopOnline()
  })

  return { hasMore, isFetching, isFetchingNextPage, hasFetched, error, refresh, loadMore }
}

/** Active-thread count for badges, and whether the server has more active threads than loaded. */
export function useActiveThreadCount() {
  const accountStore = useAccountStore()
  const active = useThreads(() => 'active')
  const count = computed(() => active.value.length)
  const hasMore = computed(() => {
    const accountId = accountStore.accountId
    return !!accountId && !!listFetches.value[listKey(accountId, 'active')]?.hasMore
  })
  return { count, hasMore }
}

// ─── Single thread ───────────────────────────────────────────────────────────

export function useThreadDetailQuery(threadId: () => string | undefined) {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const accountId = computed(() => accountStore.accountId)
  const map = useThreadMap()

  // The thread itself lives in the map; this query only tracks the detail fetch's state.
  const detailQuery = useQuery({
    queryKey: computed(() => queryKeys.threadDetailFetch(accountId.value!, threadId()!)),
    queryFn: async () => {
      const thread = unwrap(await api.getThread(accountId.value!, threadId()!))
      cacheFetchedThreads(queryClient, accountId.value!, [thread])
      return Date.now()
    },
    enabled: computed(() => !!accountId.value && !!threadId()),
  })

  const thread = computed(() => {
    const id = threadId()
    return id ? map.value[id] : undefined
  })

  return { ...detailQuery, thread }
}

// ─── Mutations ───────────────────────────────────────────────────────────────

// Every thread mutation follows the same shape: optimistically merge only the fields it changes,
// roll back just those threads on error, and merge the server's response on success. Lists drop
// or gain the thread by themselves, because callers filter the map by status.

type MutationContext = { accountId: string; previous: ThreadMap | undefined; threadIds: string[] }

function optimistic(queryClient: QueryClient, accountId: string, patches: ThreadPatch[]): MutationContext {
  return { accountId, previous: updateThreadCache(queryClient, accountId, patches), threadIds: patches.map((p) => p.threadId) }
}

function rollback(queryClient: QueryClient, context: MutationContext | undefined) {
  if (context) restoreThreads(queryClient, context.accountId, context.previous, context.threadIds)
}

/** A thread id, or a thread id with the last signal time the user saw (see api.patchThread). */
type ThreadStatusChange = string | { threadId: string; ifUnmodifiedSince?: string | undefined }

const changedThreadId = (change: ThreadStatusChange) => (typeof change === 'string' ? change : change.threadId)

// Shared helper for status mutations (archive, move-to-inbox, delete)
function useThreadStatusMutation(targetStatus: ThreadStatus) {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async (change: ThreadStatusChange) => {
      const ifUnmodifiedSince = typeof change === 'string' ? undefined : change.ifUnmodifiedSince
      const threadId = changedThreadId(change)
      return unwrap(await holdStatus([threadId], api.patchThread(accountStore.accountId!, threadId, { status: targetStatus }, ifUnmodifiedSince ? { ifUnmodifiedSince } : {})))
    },
    onMutate: (change) => optimistic(queryClient, accountStore.accountId!, [{ threadId: changedThreadId(change), status: targetStatus }]),
    onError: (_err, _threadId, context) => rollback(queryClient, context),
    onSuccess: (thread, _threadId, context) => {
      updateThreadCache(queryClient, context.accountId, [thread])
      if (targetStatus === 'archived') recentActions.record({ threadId: thread.threadId, action: 'archived' })
      else if (targetStatus === 'active') recentActions.record({ threadId: thread.threadId, action: 'unarchived' })
    },
  })
}

// Shared helper for bulk status mutations
function useBulkThreadStatusMutation(targetStatus: ThreadStatus) {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async (threadIds: string[]) => {
      const accountId = accountStore.accountId!
      return Promise.all(
        threadIds.map((id) => api.patchThread(accountId, id, { status: targetStatus }).then(unwrap)),
      )
    },
    onMutate: (threadIds) =>
      optimistic(queryClient, accountStore.accountId!, threadIds.map((threadId) => ({ threadId, status: targetStatus }))),
    onError: (_err, _threadIds, context) => rollback(queryClient, context),
    onSuccess: (threads, _threadIds, context) => {
      updateThreadCache(queryClient, context.accountId, threads)
      for (const thread of threads) {
        if (targetStatus === 'active') recentActions.record({ threadId: thread.threadId, action: 'unarchived' })
      }
    },
  })
}

export function useArchiveThread() {
  return useThreadStatusMutation('archived')
}

// Threads an archive was refused for because they got signals the user had not seen. Module-level
// so the inbox rows show the badge whichever component tried the archive.
const threadsWithUnseenSignals = ref(new Set<string>())

/** Flags threads that received new messages after the user last looked, until they are archived. */
export function useThreadsWithUnseenSignals() {
  return {
    mark: (threadId: string) => { threadsWithUnseenSignals.value.add(threadId) },
    has: (threadId: string) => threadsWithUnseenSignals.value.has(threadId),
    clear: (threadId: string) => { threadsWithUnseenSignals.value.delete(threadId) },
    clearAll: () => { threadsWithUnseenSignals.value.clear() },
  }
}

const isNewerSignalsRefusal = (e: unknown) => (e as Partial<ApiError>).status === 412

function useRefetchThread() {
  const queryClient = useQueryClient()
  return async function refetchThread(accountId: string, threadId: string): Promise<void> {
    const result = await api.getThread(accountId, threadId)
    if (result.isOk()) updateThreadCache(queryClient, accountId, [result.value])
    await queryClient.invalidateQueries({ queryKey: queryKeys.signals.byThread(accountId, threadId) })
  }
}

/**
 * Archives a thread only as the user last saw it. When the server reports a newer signal (412),
 * the thread is refetched at once and the user is asked; archiving anyway sends the new last
 * signal time. Resolves `kept` when the user chooses to look at the thread instead.
 */
export function useArchiveWithNewSignalCheck() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const archiveMutation = useArchiveThread()
  const refetchThread = useRefetchThread()
  const unseen = useThreadsWithUnseenSignals()
  const { confirm } = useConfirmDialog()

  return async function archive(threadId: string): Promise<'archived' | 'kept'> {
    const accountId = accountStore.accountId!
    const ifUnmodifiedSince = getCachedThread(queryClient, accountId, threadId)?.lastSignalAt ?? undefined
    try {
      await archiveMutation.mutateAsync({ threadId, ifUnmodifiedSince })
      unseen.clear(threadId)
      return 'archived'
    } catch (e) {
      if (!isNewerSignalsRefusal(e)) throw e
      const refetched = refetchThread(accountId, threadId)
      const archiveAnyway = await confirm({
        title: 'New messages in this thread',
        message: 'This thread received new messages since you last looked at it. Archive it anyway?',
        confirmLabel: 'Archive anyway',
        confirmVariant: 'primary',
      })
      await refetched
      if (archiveAnyway) return archive(threadId)
      unseen.mark(threadId)
      return 'kept'
    }
  }
}

/**
 * Bulk archive that never asks: threads with signals the user has not seen stay in the inbox,
 * are refetched, and are flagged so the row shows a "New message" badge.
 */
export function useBulkArchiveWithNewSignalCheck() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()
  const refetchThread = useRefetchThread()
  const unseen = useThreadsWithUnseenSignals()

  return async function bulkArchive(threadIds: string[]): Promise<{ archived: string[]; kept: string[] }> {
    const accountId = accountStore.accountId!
    const lastSeen = new Map(threadIds.map((id) => [id, getCachedThread(queryClient, accountId, id)?.lastSignalAt ?? undefined]))
    const context = optimistic(queryClient, accountId, threadIds.map((threadId) => ({ threadId, status: 'archived' as const })))
    const results = await holdStatus(threadIds, Promise.all(threadIds.map(async (threadId) => {
      const ifUnmodifiedSince = lastSeen.get(threadId)
      return { threadId, result: await api.patchThread(accountId, threadId, { status: 'archived' }, ifUnmodifiedSince ? { ifUnmodifiedSince } : {}) }
    })))

    const archivedThreads = results.flatMap(({ result }) => (result.isOk() ? [result.value] : []))
    const failed = results.filter(({ result }) => result.isErr())
    restoreThreads(queryClient, accountId, context.previous, failed.map(({ threadId }) => threadId))
    updateThreadCache(queryClient, accountId, archivedThreads)
    for (const thread of archivedThreads) {
      unseen.clear(thread.threadId)
      recentActions.record({ threadId: thread.threadId, action: 'archived', bulkCount: archivedThreads.length })
    }

    const kept = failed.filter(({ result }) => result.isErr() && isNewerSignalsRefusal(result.error)).map(({ threadId }) => threadId)
    for (const threadId of kept) unseen.mark(threadId)
    await Promise.all(kept.map((threadId) => refetchThread(accountId, threadId)))

    const otherFailure = failed.find(({ threadId }) => !kept.includes(threadId))
    if (otherFailure?.result.isErr()) throw otherFailure.result.error
    return { archived: archivedThreads.map((t) => t.threadId), kept }
  }
}

export function useMoveToInbox() {
  return useThreadStatusMutation('active')
}

export function useDeleteThread() {
  return useThreadStatusMutation('deleted')
}

export function useBulkMoveToInbox() {
  return useBulkThreadStatusMutation('active')
}

export function useBulkLabel() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  function withLabel(accountId: string, threadId: string, label: string): string[] {
    const current = getCachedThread(queryClient, accountId, threadId)?.labels ?? []
    return current.includes(label) ? current : [...current, label]
  }

  return useMutation({
    mutationFn: async ({ threadIds, label }: { threadIds: string[]; label: string }) => {
      const accountId = accountStore.accountId!
      return Promise.all(
        threadIds.map((id) => api.patchThread(accountId, id, { labels: withLabel(accountId, id, label) }).then(unwrap)),
      )
    },
    onMutate: ({ threadIds, label }) => {
      const accountId = accountStore.accountId!
      return optimistic(queryClient, accountId, threadIds.map((threadId) => ({ threadId, labels: withLabel(accountId, threadId, label) })))
    },
    onError: (_err, _vars, context) => rollback(queryClient, context),
    onSuccess: (threads, _vars, context) => updateThreadCache(queryClient, context.accountId, threads),
  })
}

export function useLabelThread() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  return useMutation({
    mutationFn: async ({ threadId, labels }: { threadId: string; labels: string[] }) =>
      unwrap(await api.patchThread(accountStore.accountId!, threadId, { labels })),
    onMutate: ({ threadId, labels }) => optimistic(queryClient, accountStore.accountId!, [{ threadId, labels }]),
    onError: (_err, _vars, context) => rollback(queryClient, context),
    onSuccess: (thread, _vars, context) => updateThreadCache(queryClient, context.accountId, [thread]),
  })
}

// One save/unsave request per thread at a time. The backend applies each request in full (attachments,
// signals, then the thread) before answering, so overlapping toggles for the same thread would interleave.
const pendingSaves = new Map<string, Promise<unknown>>()

// Saving pins a thread permanently; unsaving puts it back on the account's retention. Saved threads carry
// no retentionDuration, so saving clears it optimistically; on unsave the server's response supplies it.
// The UI shows the new state straight away and keeps the request in flight behind it.
export function useSetThreadSaved() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  return useMutation({
    mutationFn: async ({ threadId, saved }: { threadId: string; saved: boolean }) => {
      const previous = pendingSaves.get(threadId) ?? Promise.resolve()
      const run = previous.catch(() => undefined).then(() => api.patchThread(accountStore.accountId!, threadId, { saved }))
      pendingSaves.set(threadId, run)
      try {
        return unwrap(await run)
      } finally {
        if (pendingSaves.get(threadId) === run) pendingSaves.delete(threadId)
      }
    },
    onMutate: ({ threadId, saved }) =>
      optimistic(queryClient, accountStore.accountId!, [{ threadId, saved, ...(saved ? { retentionDuration: undefined } : {}) }]),
    onError: (_err, _vars, context) => rollback(queryClient, context),
    onSuccess: (thread, { threadId }, context) => {
      // A later toggle is still queued behind this one: its optimistic state is what the user sees, so
      // this (older) response must not overwrite it.
      if (pendingSaves.has(threadId)) return
      updateThreadCache(queryClient, context.accountId, [thread])
    },
  })
}

export function useSnoozeThread() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  return useMutation({
    // Snoozing archives the thread (leaves the active list) and sets the followup wake-up time.
    // Sending status explicitly keeps the client correct independent of backend defaulting.
    mutationFn: async ({ threadId, followupAt }: { threadId: string; followupAt: string }) =>
      unwrap(await holdStatus([threadId], api.patchThread(accountStore.accountId!, threadId, { status: 'archived', followupAt }))),
    onMutate: ({ threadId, followupAt }) =>
      optimistic(queryClient, accountStore.accountId!, [{ threadId, status: 'archived', followupAt }]),
    onError: (_err, _vars, context) => rollback(queryClient, context),
    onSuccess: (thread, _vars, context) => updateThreadCache(queryClient, context.accountId, [thread]),
  })
}

// Unsubscribing also archives the thread server-side (confirmed in the calling UI's copy). The
// response carries no thread, so the archive is applied to the cache once it succeeds.
export function useUnsubscribeThread() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async (threadId: string) =>
      unwrap(await api.unsubscribeThread(accountStore.accountId!, threadId)),
    onSuccess: (data, threadId) => {
      recentActions.record({ threadId, action: 'unsubscribed', viaWebsite: !!data.url })
      updateThreadCache(queryClient, accountStore.accountId!, [{ threadId, status: 'archived' }])
    },
  })
}

/** Warms the map with the first few pages of active threads at app start. */
export function usePrefetchActiveThreads() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  async function prefetch() {
    const accountId = accountStore.accountId
    if (!accountId) return

    let cursor: string | undefined
    let after: string | undefined
    for (let i = 0; i < 3; i++) {
      const before = cachedThreads(queryClient, accountId)
      const page = await unwrap(await api.listThreads(accountId, { status: 'active', limit: 50, cursor }))
      cursor = page.pagination.cursor ?? undefined
      after = mergeListPage(queryClient, accountId, 'active', { threads: page.threads, hasMore: !!cursor, before, after })
      if (!cursor) break
    }
    recordListFetch(accountId, 'active', !!cursor)
  }

  return { prefetch }
}
