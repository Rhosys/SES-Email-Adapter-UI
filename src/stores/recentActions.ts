import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAccountStore } from '@/stores/account'

// UI-only log of the user's own recent write actions (sends, RSVPs, archives, …), keyed by
// signal — or by thread for thread-level actions such as archive/unsubscribe. Only the
// transition itself is saved (what was done, to which id, when); titles, links and
// descriptions are derived from the current query cache when displayed. Nothing here is sent to
// the server; it lives in localStorage per account and only for RECENT_WINDOW_MS.

const STORAGE_PREFIX = 'ses:v2:recentActions:'
export const RECENT_WINDOW_MS = 5 * 60 * 1000
const TICK_MS = 15_000

export type RsvpResponse = 'accepted' | 'declined' | 'tentative'

/** Transitions on one signal. Deletions save the title: nothing is left to read it from. */
export type SignalTransition =
  | { action: 'draft_created' }
  | { action: 'draft_edited'; changedFields: string[] }
  | { action: 'draft_discarded'; deletedTitle: string }
  | { action: 'sent'; archived?: boolean; followupAt?: string }
  | { action: 'send_cancelled' }
  | { action: 'rsvp'; response: RsvpResponse }
  | { action: 'released' }
  | { action: 'released_signal' }
  | { action: 'blocked' }
  | { action: 'dismissed' }
  | { action: 'deleted'; deletedTitle: string }
  | { action: 'reprocessed' }

/** Transitions on a whole thread. */
export type ThreadTransition =
  | { action: 'archived'; bulkCount?: number }
  | { action: 'unarchived' }
  | { action: 'unsubscribed'; viaWebsite?: boolean }

export type SignalActionInput = { signalId: string } & SignalTransition
export type ThreadActionInput = { threadId: string } & ThreadTransition
export type RecentActionInput = SignalActionInput | ThreadActionInput
export type RecentAction = RecentActionInput & { at: string }

export function isSignalAction(e: RecentActionInput): e is SignalActionInput {
  return 'signalId' in e
}

export function recentActionKey(e: RecentActionInput): string {
  return isSignalAction(e) ? `signal:${e.signalId}` : `thread:${e.threadId}`
}

function isLive(e: RecentAction, now: number): boolean {
  return now - new Date(e.at).getTime() < RECENT_WINDOW_MS
}

function isWellFormed(e: unknown): e is RecentAction {
  if (!e || typeof e !== 'object') return false
  const r = e as Record<string, unknown>
  return typeof r.action === 'string' && typeof r.at === 'string'
    && (typeof r.signalId === 'string' || typeof r.threadId === 'string')
}

function read(accountId: string): RecentAction[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + accountId)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed.filter(isWellFormed) : []
  } catch {
    return []
  }
}

export const useRecentActionsStore = defineStore('recentActions', () => {
  const accountStore = useAccountStore()
  const stored = ref<RecentAction[]>([])
  const now = ref(Date.now())

  // Ticks `now` only while some entry is still inside the window, so entries and badges expire
  // on their own without a timer running forever.
  let timer: ReturnType<typeof setInterval> | undefined
  function tick() {
    now.value = Date.now()
    const live = stored.value.some((e) => isLive(e, now.value))
    if (live && !timer) {
      timer = setInterval(tick, TICK_MS)
    } else if (!live && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }

  /** Writes back only entries still inside the window, so storage never grows past it. */
  function persist() {
    const accountId = accountStore.accountId
    if (!accountId) return
    const cutoffNow = Date.now()
    stored.value = stored.value.filter((e) => isLive(e, cutoffNow))
    try {
      localStorage.setItem(STORAGE_PREFIX + accountId, JSON.stringify(stored.value))
    } catch {
      // Storage full or blocked — the in-memory list still works for this session.
    }
  }

  function load() {
    stored.value = accountStore.accountId ? read(accountStore.accountId) : []
    persist()
    tick()
  }

  watch(() => accountStore.accountId, load, { immediate: true })

  // Keep tabs in sync: another tab recording an action updates this one too.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (accountStore.accountId && e.key === STORAGE_PREFIX + accountStore.accountId) load()
    })
  }

  /** Entries from the last 5 minutes, newest first. Older ones are filtered out on read too. */
  const entries = computed(() => stored.value.filter((e) => isLive(e, now.value)))

  /** Record a transition. One entry per signal (or thread); the newest replaces older ones. */
  function record(input: RecentActionInput) {
    if (!accountStore.accountId) return
    const entry = { ...input, at: new Date().toISOString() } as RecentAction
    const key = recentActionKey(entry)
    stored.value = [entry, ...stored.value.filter((e) => recentActionKey(e) !== key)]
    persist()
    tick()
  }

  function clear() {
    stored.value = []
    persist()
    tick()
  }

  /**
   * The latest live action that touched this signal: an action on the signal itself, or a
   * thread-level action (archive, unsubscribe) on the thread it is in now.
   */
  function recentFor(signalId: string | undefined, threadId?: string | null): RecentAction | undefined {
    return entries.value.find((e) =>
      isSignalAction(e) ? !!signalId && e.signalId === signalId : !!threadId && e.threadId === threadId,
    )
  }

  return { entries, now, record, clear, recentFor, tick }
})
