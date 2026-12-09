import { computed } from 'vue'
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/vue-query'
import { useAccountStore } from '@/stores/account'
import { api } from '@/lib/api'
import { queryKeys } from '@/lib/queryKeys'
import { unwrap } from '@/lib/queryFns'
import { useRecentActionsStore } from '@/stores/recentActions'
import { signalTitle } from '@/lib/signalTitle'
import type { Signal, CreateDraftSignalBody } from '@/types/server'

type InfiniteSignalData = {
  pages: Array<{ signals: Signal[]; pagination: { cursor: string | null } }>
  pageParams: Array<string | undefined>
}

export function useSignalListQuery(threadId: () => string | undefined) {
  const accountStore = useAccountStore()
  const accountId = computed(() => accountStore.accountId)

  const query = useInfiniteQuery({
    queryKey: computed(() => queryKeys.signals.byThread(accountId.value!, threadId()!)),
    queryFn: async ({ pageParam }) =>
      unwrap(await api.listSignals(accountId.value!, threadId()!, { cursor: pageParam, limit: 50 })),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.pagination.cursor ?? undefined,
    enabled: computed(() => !!accountId.value && !!threadId()),
  })

  // A pre-fix backend could serialize an undefined array element as null (unknown signal
  // type with no transform). Such a null may still sit in a client's query cache, so it is
  // filtered here at the read boundary before any consumer dereferences .type/.status.
  const signals = computed<Signal[]>(() =>
    query.data.value?.pages.flatMap(p => p.signals).filter((s): s is Signal => s != null) ?? [],
  )

  const hasMore = computed(() => query.hasNextPage?.value ?? false)

  const latestSignal = computed<Signal | undefined>(() => {
    const all = signals.value
    if (all.length === 0) return undefined
    return all.reduce((latest, s) =>
      s.createdAt > latest.createdAt ? s : latest,
    )
  })

  return { query, signals, hasMore, latestSignal }
}

export function useCreateDraft() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async ({ threadId, body }: { threadId: string; body: CreateDraftSignalBody }) =>
      unwrap(await api.createDraftSignal(accountStore.accountId!, threadId, body)),
    // Splice the server's response — the created draft — in right above the signal
    // it replies to (the list is newest-first, so "above" means earlier in the array)
    // instead of refetching the list.
    onSuccess: (draft, { threadId, body }) => {
      recentActions.record({ signalId: draft.signalId, action: 'draft_created' })
      const accountId = accountStore.accountId!
      queryClient.setQueryData<InfiniteSignalData>(
        queryKeys.signals.byThread(accountId, threadId),
        (old) => {
          if (!old?.pages.length) return old
          const linkedId = body.linkedSignalId
          const pageIndex = linkedId
            ? old.pages.findIndex((page) => page.signals.some((s) => s.signalId === linkedId))
            : -1
          if (pageIndex !== -1) {
            const page = old.pages[pageIndex]!
            const idx = page.signals.findIndex((s) => s.signalId === linkedId)
            const signals = [...page.signals.slice(0, idx), draft, ...page.signals.slice(idx)]
            return {
              ...old,
              pages: old.pages.map((p, i) => (i === pageIndex ? { ...page, signals } : p)),
            }
          }
          // No linked signal to anchor to — put it at the very top (newest position).
          return {
            ...old,
            pages: old.pages.map((page, i) => (i === 0 ? { ...page, signals: [draft, ...page.signals] } : page)),
          }
        },
      )
    },
  })
}

export function useDeleteDraft() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async ({ threadId, signalId }: { threadId: string; signalId: string }) =>
      unwrap(await api.deleteDraftSignal(accountStore.accountId!, threadId, signalId)),
    onMutate: async ({ threadId, signalId }) => {
      const accountId = accountStore.accountId!
      const key = queryKeys.signals.byThread(accountId, threadId)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<InfiniteSignalData>(key)
      const draft = previous?.pages.flatMap((p) => p.signals).find((s) => s?.signalId === signalId)
      queryClient.setQueryData<InfiniteSignalData>(key, (old) => {
        if (!old?.pages) return old
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            signals: page.signals.filter((s) => s.signalId !== signalId),
          })),
        }
      })
      return { previous, key, draft }
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(context.key, context.previous)
      }
    },
    // The optimistic removal above is the whole change — nothing to reconcile on success.
    onSuccess: (_data, { signalId }, context) => {
      recentActions.record({
        signalId,
        action: 'draft_discarded',
        deletedTitle: context?.draft ? signalTitle(context.draft) : '(no subject)',
      })
    },
  })
}

export function useSendSignal() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async ({ threadId, signalId }: { threadId: string; signalId: string }) =>
      unwrap(await api.sendSignal(accountStore.accountId!, threadId, signalId)),
    // Commit the server's response — the now-sent Signal — instead of refetching.
    onSuccess: (signal, { threadId }) => {
      recentActions.record({ signalId: signal.signalId, action: 'sent' })
      const accountId = accountStore.accountId!
      queryClient.setQueryData<InfiniteSignalData>(
        queryKeys.signals.byThread(accountId, threadId),
        (old) => {
          if (!old?.pages) return old
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              signals: page.signals.map((s) => (s.signalId === signal.signalId ? signal : s)),
            })),
          }
        },
      )
    },
  })
}

export function useRsvpSignal() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()
  const recentActions = useRecentActionsStore()

  return useMutation({
    mutationFn: async ({ threadId, signalId, response }: { threadId: string; signalId: string; response: 'accepted' | 'declined' | 'tentative' }) =>
      unwrap(await api.rsvpSignal(accountStore.accountId!, threadId, signalId, response)),
    onMutate: async ({ threadId, signalId, response }) => {
      const accountId = accountStore.accountId!
      const key = queryKeys.signals.byThread(accountId, threadId)
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<InfiniteSignalData>(key)
      // Optimistic update: mark the calendar event signal's attendee rsvpStatus
      queryClient.setQueryData<InfiniteSignalData>(key, (old) => {
        if (!old?.pages) return old
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            signals: page.signals.map((s) => {
              if (s.signalId !== signalId) return s
              if (s.type !== 'calendar_event') return s
              return {
                ...s,
                data: {
                  ...s.data,
                  attendees: s.data.attendees.map((a) => ({ ...a, rsvpStatus: response })),
                },
              }
            }),
          })),
        }
      })
      return { previous, key }
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) {
        queryClient.setQueryData(context.key, context.previous)
      }
    },
    // Commit the server's response — the confirmed rsvpStatus — over the optimistic guess.
    onSuccess: (signal, { threadId, response }) => {
      recentActions.record({ signalId: signal.signalId, action: 'rsvp', response })
      const accountId = accountStore.accountId!
      queryClient.setQueryData<InfiniteSignalData>(
        queryKeys.signals.byThread(accountId, threadId),
        (old) => {
          if (!old?.pages) return old
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              signals: page.signals.map((s) => (s.signalId === signal.signalId ? signal : s)),
            })),
          }
        },
      )
    },
  })
}

export function usePrefetchThreadSignals() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  async function prefetch(threads: Array<{ threadId: string; lastSignalAt: string }>) {
    const accountId = accountStore.accountId
    if (!accountId) return
    await Promise.all(
      threads.map((t) =>
        queryClient.prefetchInfiniteQuery({
          queryKey: queryKeys.signals.byThread(accountId, t.threadId),
          queryFn: async () =>
            unwrap(await api.listSignals(accountId, t.threadId, { limit: 50 })),
          initialPageParam: undefined as string | undefined,
        }),
      ),
    )
  }

  return { prefetch }
}

/**
 * Optimistic cache mutators for signal data. Used by components that need to
 * update or remove a signal in the TanStack Query cache without waiting for
 * a refetch (e.g. PendingSendCard, DraftSignalCard, EmailSignalCard).
 *
 * For reactive signal reads, use `useSignalListQuery(threadId)` directly.
 */
export function useSignalStoreMutator() {
  const queryClient = useQueryClient()
  const accountStore = useAccountStore()

  function updateSignal(threadId: string, signal: Signal) {
    const accountId = accountStore.accountId
    if (!accountId) return
    queryClient.setQueryData<InfiniteSignalData>(
      queryKeys.signals.byThread(accountId, threadId),
      (old) => {
        if (!old?.pages) return old
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            signals: page.signals.map((s) =>
              s.signalId === signal.signalId ? signal : s,
            ),
          })),
        }
      },
    )
  }

  function removeSignal(threadId: string, signalId: string) {
    const accountId = accountStore.accountId
    if (!accountId) return
    queryClient.setQueryData<InfiniteSignalData>(
      queryKeys.signals.byThread(accountId, threadId),
      (old) => {
        if (!old?.pages) return old
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            signals: page.signals.filter((s) => s.signalId !== signalId),
          })),
        }
      },
    )
  }

  return { updateSignal, removeSignal }
}
