<script setup lang="ts">
import { computed, inject } from 'vue'
import { RouterLink } from 'vue-router'
import { useAccountStore } from '@/stores/account'
import { useDraftsStore } from '@/stores/drafts'
import { api } from '@/lib/api'
import type { Signal } from '@/types/server'
import { isEmailSignal } from '@/lib/signal-guards'
import { NOW_KEY } from '@/composables/useRelativeTime'
import { formatRelativeTime } from '@/composables/useFormattedTime'
import AsyncButton from '@/components/ui/AsyncButton.vue'
import RecentlyUpdatedBadge from '@/components/RecentlyUpdatedBadge.vue'
import { useRecentActionsStore } from '@/stores/recentActions'
import { signalTitle } from '@/lib/signalTitle'

const props = defineProps<{
  signal: Signal
  pending: boolean
}>()

const emit = defineEmits<{ discard: [] }>()

const accountStore = useAccountStore()
const draftsStore = useDraftsStore()
const recentActions = useRecentActionsStore()

const now = inject(NOW_KEY)

const emailData = computed(() => (isEmailSignal(props.signal) ? props.signal.data : null))

const timestamp = computed(() => {
  if (!now) return ''
  return formatRelativeTime(props.signal.createdAt, now.value)
})

const toAddress = computed(() => emailData.value?.to?.[0]?.address ?? '')
const subject = computed(() => emailData.value?.subject || 'New draft')
const snippet = computed(() => emailData.value?.body?.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() ?? '')

async function discard() {
  if (!accountStore.accountId || !props.signal.threadId) return
  const result = await api.deleteDraftSignal(accountStore.accountId, props.signal.threadId, props.signal.signalId)
  if (result.isOk()) {
    recentActions.record({ signalId: props.signal.signalId, action: 'draft_discarded', deletedTitle: signalTitle(props.signal) })
  }
  if (props.signal.threadId) draftsStore.removeDraft(props.signal.threadId, props.signal.signalId)
  emit('discard')
}
</script>

<template>
  <div
    class="flex items-start gap-3 border-b border-ctp-surface1 px-4 py-3 transition-colors hover:bg-ctp-surface0"
    :class="{ 'opacity-50': pending }"
    role="listitem"
  >
    <RouterLink
      :to="{ name: 'thread-detail', params: { id: signal.threadId }, query: { signal: signal.signalId } }"
      class="min-w-0 flex-1"
    >
      <div class="flex items-center justify-between gap-2">
        <p class="truncate text-sm font-medium text-ctp-text">
          {{ subject }}
        </p>
        <span class="flex shrink-0 items-center gap-2">
          <RecentlyUpdatedBadge :signal-id="signal.signalId" :thread-id="signal.threadId" />
          <span class="text-xs text-ctp-subtext0">{{ timestamp }}</span>
        </span>
      </div>

      <p v-if="toAddress" class="mt-1 text-xs text-ctp-subtext0">
        <span class="text-ctp-overlay1">To:</span> <span class="text-ctp-sapphire">{{ toAddress }}</span>
      </p>

      <p v-if="snippet" class="mt-0.5 truncate text-sm text-ctp-subtext1">{{ snippet }}</p>
    </RouterLink>

    <AsyncButton
      :action="discard"
      class="shrink-0 text-xs text-ctp-subtext0 hover:text-ctp-red"
    >
      Discard
    </AsyncButton>
  </div>
</template>
