<script setup lang="ts">
import type { ConversationData } from '@/types/server'

defineProps<{ data: ConversationData; compact?: boolean }>()
</script>

<template>
  <!-- Compact: single row for inbox thread list -->
  <div v-if="compact" class="flex items-center gap-2 text-xs">
    <span class="shrink-0 text-ctp-subtext0">💬</span>
    <span v-if="data.requiresReply" class="shrink-0 text-ctp-peach">Reply needed</span>
  </div>
</template>
