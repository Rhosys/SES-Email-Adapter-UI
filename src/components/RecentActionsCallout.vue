<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useQueryClient } from '@tanstack/vue-query'
import { useAccountStore } from '@/stores/account'
import { recentActionKey, useRecentActionsStore } from '@/stores/recentActions'
import { resolveRecentAction, type ResolvedRecentAction } from '@/lib/recentActionDisplay'
import { formatRelativeTime } from '@/composables/useFormattedTime'
import PulseDot from '@/components/ui/PulseDot.vue'

// Slim bar at the top of the app listing the user's own recent signal changes; click opens a
// popup with a descriptive entry per signal. Only the transition comes from the saved entry —
// titles, descriptions and links are rebuilt from the current query cache whenever it changes.
// Entries whose signal or thread is not in the cache are hidden. Hidden when nothing is left.
const recentActions = useRecentActionsStore()
const accountStore = useAccountStore()
const queryClient = useQueryClient()
const router = useRouter()

const open = ref(false)
const dialogRef = ref<HTMLDivElement | null>(null)

// The query cache is not reactive; bump a version on every cache change so the list re-derives.
const cacheVersion = ref(0)
let unsubscribe: (() => void) | undefined
onMounted(() => {
  unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type === 'added' || event.type === 'removed' || event.type === 'updated') cacheVersion.value++
  })
})

function resolve(entry: (typeof recentActions.entries)[number]): ResolvedRecentAction | null {
  const accountId = accountStore.accountId
  return accountId ? resolveRecentAction(queryClient, accountId, entry) : null
}

const items = computed<ResolvedRecentAction[]>(() => {
  void cacheVersion.value
  return recentActions.entries.map(resolve).filter((r): r is ResolvedRecentAction => r !== null)
})

const latest = computed(() => items.value[0])

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault()
    open.value = false
  }
}

watch(open, async (isOpen) => {
  if (isOpen) {
    recentActions.tick()
    await nextTick()
    dialogRef.value?.querySelector<HTMLElement>('button')?.focus()
    document.addEventListener('keydown', onKeydown)
  } else {
    document.removeEventListener('keydown', onKeydown)
  }
})

// Close the popup if its last entry expires or is hidden while it is open.
watch(latest, (value) => { if (!value) open.value = false })

onBeforeUnmount(() => {
  unsubscribe?.()
  document.removeEventListener('keydown', onKeydown)
})

// Resolve again at click time from the current cache — the row may have been rendered from
// state that has since changed (e.g. the signal moved thread or left quarantine).
function goTo(key: string) {
  const entry = recentActions.entries.find((e) => recentActionKey(e) === key)
  const to = entry ? resolve(entry)?.to : null
  if (!to) return
  open.value = false
  void router.push(to)
}

function clearAll() {
  recentActions.clear()
  open.value = false
}
</script>

<template>
  <button
    v-if="latest"
    type="button"
    class="flex w-full shrink-0 items-center gap-2 border-b border-ctp-surface0 bg-ctp-yellow/10 px-4 py-1.5 text-left text-xs text-ctp-subtext1 hover:bg-ctp-yellow/15"
    aria-haspopup="dialog"
    data-testid="recent-actions-callout"
    @click="open = true"
  >
    <span class="text-ctp-yellow"><PulseDot /></span>
    <span class="shrink-0 font-medium text-ctp-text">
      {{ items.length }} recent {{ items.length === 1 ? 'change' : 'changes' }}
    </span>
    <span class="min-w-0 truncate">· {{ latest.verb }}: {{ latest.title }}</span>
    <span class="ml-auto shrink-0 text-ctp-subtext0">View</span>
  </button>

  <Teleport to="body">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions,vuejs-accessibility/click-events-have-key-events -- click-outside-to-close is a mouse enhancement; Escape (handled in script) is the keyboard equivalent -->
    <div
      v-if="open"
      class="fixed inset-0 z-[200] flex items-center justify-center bg-ctp-base/80 p-2 sm:p-4"
      @click.self="open = false"
    >
      <div
        ref="dialogRef"
        role="dialog"
        aria-modal="true"
        aria-labelledby="recent-actions-title"
        class="flex max-h-[80vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-ctp-surface1 bg-ctp-mantle shadow-2xl"
      >
        <div class="flex items-center justify-between border-b border-ctp-surface0 px-4 py-3">
          <h2 id="recent-actions-title" class="text-sm font-semibold text-ctp-text">Your recent changes</h2>
          <div class="flex items-center gap-2">
            <button
              class="rounded-md px-3 py-1.5 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-red"
              @click="clearAll"
            >
              Clear
            </button>
            <button
              class="rounded-md px-3 py-1.5 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-text"
              @click="open = false"
            >
              Close
            </button>
          </div>
        </div>
        <ul class="divide-y divide-ctp-surface0 overflow-y-auto">
          <li v-for="entry in items" :key="entry.key">
            <component
              :is="entry.to ? 'button' : 'div'"
              :type="entry.to ? 'button' : undefined"
              class="block w-full px-4 py-3 text-left"
              :class="{ 'hover:bg-ctp-surface0': entry.to }"
              @click="goTo(entry.key)"
            >
              <div class="flex items-center gap-2">
                <span class="shrink-0 rounded-full bg-ctp-yellow/15 px-2 py-0.5 text-xs font-medium text-ctp-yellow">{{ entry.verb }}</span>
                <span class="min-w-0 flex-1 truncate text-sm font-medium text-ctp-text">{{ entry.title }}</span>
                <span class="shrink-0 text-xs text-ctp-subtext0">{{ formatRelativeTime(entry.at, recentActions.now) }}</span>
              </div>
              <p class="mt-1 text-xs text-ctp-subtext1">{{ entry.description }}</p>
            </component>
          </li>
        </ul>
      </div>
    </div>
  </Teleport>
</template>
