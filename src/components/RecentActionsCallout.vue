<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useRecentActionsStore, type RecentAction } from '@/stores/recentActions'
import { formatRelativeTime } from '@/composables/useFormattedTime'
import PulseDot from '@/components/ui/PulseDot.vue'

// Slim bar at the top of the app listing the user's own recent signal changes; click opens a
// popup with a descriptive entry per signal. Hidden when there is nothing to show.
const recentActions = useRecentActionsStore()
const router = useRouter()

const open = ref(false)
const dialogRef = ref<HTMLDivElement | null>(null)

const latest = computed(() => recentActions.entries[0])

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

onBeforeUnmount(() => document.removeEventListener('keydown', onKeydown))

function goTo(entry: RecentAction) {
  if (!entry.threadId) return
  open.value = false
  void router.push({
    name: 'thread-detail',
    params: { id: entry.threadId },
    ...(entry.signalId ? { query: { signal: entry.signalId } } : {}),
  })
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
      {{ recentActions.count }} recent {{ recentActions.count === 1 ? 'change' : 'changes' }}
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
          <li v-for="entry in recentActions.entries" :key="`${entry.signalId ?? ''}|${entry.threadId ?? ''}`">
            <component
              :is="entry.threadId ? 'button' : 'div'"
              :type="entry.threadId ? 'button' : undefined"
              class="block w-full px-4 py-3 text-left"
              :class="{ 'hover:bg-ctp-surface0': entry.threadId }"
              @click="goTo(entry)"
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
