<script setup lang="ts">
import type { Thread } from '@/types/server'
import { useArchiveWithNewSignalCheck } from '@/composables/useThreadQueries'
import { useToast } from '@/composables/useToast'
import logger from '@/lib/logger'
import ThreadRowContent from './ThreadRowContent.vue'
import SwipeableThreadRow from './SwipeableThreadRow.vue'

const props = defineProps<{ thread: Thread; selected: boolean; focused?: boolean }>()
const emit = defineEmits<{ 'toggle-select': [id: string] }>()

const archiveWithNewSignalCheck = useArchiveWithNewSignalCheck()
const { notify } = useToast()

async function archiveThread(close?: () => void) {
  close?.()
  try {
    await archiveWithNewSignalCheck(props.thread.threadId)
  } catch (e) {
    logger.warn({ title: 'Archive failed', threadId: props.thread.threadId, error: e })
    notify('Could not archive this thread — please try again.')
  }
}
</script>

<template>
  <SwipeableThreadRow
    class="thread-row"
    :data-thread-id="thread.threadId"
    @long-press="emit('toggle-select', thread.threadId)"
  >
    <div
      class="group relative flex items-center gap-2 border-b border-ctp-surface1 px-3 py-3.5 transition-colors hover:bg-ctp-surface0 sm:py-2.5"
      :class="[focused && 'ring-1 ring-inset ring-ctp-mauve', selected && 'bg-ctp-surface1']"
      role="row"
    >
      <!-- Checkbox -->
      <div class="shrink-0 opacity-0 transition-opacity group-hover:opacity-100" :class="{ 'opacity-100': selected }">
        <input
          type="checkbox"
          :checked="selected"
          class="h-4 w-4 rounded border-ctp-overlay0 bg-ctp-surface1 accent-ctp-blue"
          :aria-label="`Select thread: ${thread.summary}`"
          @change="emit('toggle-select', thread.threadId)"
        />
      </div>

      <ThreadRowContent :thread="thread" />
    </div>

    <!-- Swipe-to-reveal quick action (mobile) -->
    <template #action="{ close }">
      <button
        class="flex w-28 items-center justify-center gap-1.5 bg-ctp-mauve text-sm font-medium text-ctp-base"
        :aria-label="`Archive thread: ${thread.summary}`"
        @click="archiveThread(close)"
      >
        <svg class="h-4 w-4" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M1.5 2h13l-1 2H2.5L1.5 2zm.5 3h12v9a1 1 0 01-1 1H3a1 1 0 01-1-1V5zm4 2v5h5V7H6z"/>
        </svg>
        Archive
      </button>
    </template>
  </SwipeableThreadRow>
</template>
