import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAccountStore } from '@/stores/account'

// UI-only log of the user's own recent write actions (sends, RSVPs, archives, …), keyed by
// signal — or by thread for thread-level actions such as archive/unsubscribe. Nothing here is
// sent to the server; it lives in localStorage per account so it survives reloads.

const STORAGE_PREFIX = 'ses:v1:recentActions:'
const MAX_ENTRIES = 20
export const RECENT_WINDOW_MS = 5 * 60 * 1000
const TICK_MS = 15_000

export interface RecentAction {
  /** Set for signal-level actions. */
  signalId?: string
  /** Set whenever known; alone (no signalId) it marks a thread-level action. */
  threadId?: string
  /** Signal subject/title (or thread subject for thread-level actions). */
  title: string
  /** Past-tense action, shown in the badge as "Just <verb>": "Sent", "Archived", … */
  verb: string
  /** Full sentence, shown in the recent-changes list. */
  description: string
  /** ISO timestamp. */
  at: string
}

export type RecentActionInput = Omit<RecentAction, 'at'>

function entryKey(e: Pick<RecentAction, 'signalId' | 'threadId'>): string {
  return e.signalId ? `signal:${e.signalId}` : `thread:${e.threadId ?? ''}`
}

function read(accountId: string): RecentAction[] {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + accountId)
    const parsed: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? (parsed as RecentAction[]) : []
  } catch {
    return []
  }
}

function isLive(e: RecentAction, now: number): boolean {
  return now - new Date(e.at).getTime() < RECENT_WINDOW_MS
}

export const useRecentActionsStore = defineStore('recentActions', () => {
  const accountStore = useAccountStore()
  const entries = ref<RecentAction[]>([])
  const now = ref(Date.now())

  // Ticks `now` only while some entry is still inside the 5-minute badge window, so badges
  // expire on their own without a timer running forever.
  let timer: ReturnType<typeof setInterval> | undefined
  function tick() {
    now.value = Date.now()
    const live = entries.value.some((e) => isLive(e, now.value))
    if (live && !timer) {
      timer = setInterval(tick, TICK_MS)
    } else if (!live && timer) {
      clearInterval(timer)
      timer = undefined
    }
  }

  function load() {
    entries.value = accountStore.accountId ? read(accountStore.accountId) : []
    tick()
  }

  function persist() {
    const accountId = accountStore.accountId
    if (!accountId) return
    try {
      localStorage.setItem(STORAGE_PREFIX + accountId, JSON.stringify(entries.value))
    } catch {
      // Storage full or blocked — the in-memory list still works for this session.
    }
  }

  watch(() => accountStore.accountId, load, { immediate: true })

  // Keep tabs in sync: another tab recording an action updates this one too.
  if (typeof window !== 'undefined') {
    window.addEventListener('storage', (e) => {
      if (accountStore.accountId && e.key === STORAGE_PREFIX + accountStore.accountId) load()
    })
  }

  /** Record an action. One entry per signal (or thread); the newest action replaces older ones. */
  function record(input: RecentActionInput) {
    if (!accountStore.accountId || (!input.signalId && !input.threadId)) return
    const entry: RecentAction = { ...input, at: new Date().toISOString() }
    const key = entryKey(entry)
    entries.value = [entry, ...entries.value.filter((e) => entryKey(e) !== key)].slice(0, MAX_ENTRIES)
    persist()
    tick()
  }

  function clear() {
    entries.value = []
    persist()
    tick()
  }

  /**
   * The most recent action that touched this signal within the last 5 minutes: either an action
   * on the signal itself, or a thread-level action (archive, unsubscribe) on its thread.
   */
  function recentFor(signalId: string | undefined, threadId?: string | null): RecentAction | undefined {
    return entries.value.find((e) => {
      if (!isLive(e, now.value)) return false
      if (signalId && e.signalId === signalId) return true
      return !e.signalId && !!threadId && e.threadId === threadId
    })
  }

  const count = computed(() => entries.value.length)

  return { entries, count, now, record, clear, recentFor, tick }
})
