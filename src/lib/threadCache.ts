import type { QueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import type { Thread, ThreadListItem } from '@/types/server'

/** Everything the client knows about a thread: list-row fields plus any detail-only fields. */
export type CachedThread = ThreadListItem & Partial<Thread>
export type ThreadMap = Record<string, CachedThread>
export type ThreadPatch = Partial<CachedThread> & { threadId: string }

/**
 * The single write path for thread data. Shallow-merges each patch into the cached thread with
 * the same id, so only the fields in the patch change — a list row never wipes detail-only
 * fields, and a mutation passes only what it changed (e.g. `{ threadId, status }`). A thread not
 * yet cached is added as given. A patch carrying an `updatedAt` older than the cached one is a
 * stale copy (e.g. a listing that has not caught up with a write yet) and is ignored. Returns
 * the map as it was before, for rolling back.
 */
export function updateThreadCache(queryClient: QueryClient, accountId: string, patches: ThreadPatch[]): ThreadMap | undefined {
  const key = queryKeys.threads(accountId)
  const previous = queryClient.getQueryData<ThreadMap>(key)
  const next: ThreadMap = { ...previous }
  for (const patch of patches) {
    const cached = next[patch.threadId]
    if (cached && isOlder(patch.updatedAt, cached.updatedAt)) continue
    next[patch.threadId] = { ...cached, ...patch } as CachedThread
  }
  queryClient.setQueryData(key, next)
  return previous
}

function isOlder(incoming: string | undefined, cached: string | undefined): boolean {
  return !!incoming && !!cached && new Date(incoming).getTime() < new Date(cached).getTime()
}

/**
 * Rolls the given threads back to how they were in `previous` (a map `updateThreadCache`
 * returned), leaving every other thread as it is now.
 */
export function restoreThreads(queryClient: QueryClient, accountId: string, previous: ThreadMap | undefined, threadIds: string[]): void {
  const key = queryKeys.threads(accountId)
  const next: ThreadMap = { ...queryClient.getQueryData<ThreadMap>(key) }
  for (const id of threadIds) {
    const before = previous?.[id]
    if (before) next[id] = before
    else delete next[id]
  }
  queryClient.setQueryData(key, next)
}

/** Forgets threads the server no longer has. */
export function removeThreads(queryClient: QueryClient, accountId: string, threadIds: string[]): void {
  restoreThreads(queryClient, accountId, undefined, threadIds)
}

export function getCachedThread(queryClient: QueryClient, accountId: string, threadId: string): CachedThread | undefined {
  return queryClient.getQueryData<ThreadMap>(queryKeys.threads(accountId))?.[threadId]
}

/**
 * Sentinel/ghost threads are never shown: a null lastSignalAt means its signals were
 * reprocessed away; dates before Y2K are DB placeholders (epoch, etc.).
 */
export function isVisibleThread(thread: CachedThread): boolean {
  if (!thread.lastSignalAt) return false
  return new Date(thread.lastSignalAt).getTime() > new Date('2000-01-01').getTime()
}

/** Newest activity first. */
export function byLastSignalDesc(a: CachedThread, b: CachedThread): number {
  return new Date(b.lastSignalAt ?? 0).getTime() - new Date(a.lastSignalAt ?? 0).getTime()
}
