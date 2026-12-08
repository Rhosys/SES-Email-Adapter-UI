<script setup lang="ts">
import { computed } from 'vue'
import { useRecentActionsStore } from '@/stores/recentActions'

// "✨ <Verb>" pill shown on a signal the user changed in the last 5 minutes.
const props = defineProps<{ signalId?: string; threadId?: string | null }>()

const recentActions = useRecentActionsStore()
const action = computed(() => recentActions.recentFor(props.signalId, props.threadId))
</script>

<template>
  <span
    v-if="action"
    class="inline-flex shrink-0 items-center gap-1 rounded-full bg-ctp-yellow/15 px-2 py-0.5 text-xs font-medium text-ctp-yellow"
    :title="action.description"
    data-testid="recently-updated-badge"
  >
    <span aria-hidden="true">✨</span>{{ action.verb }}
  </span>
</template>
