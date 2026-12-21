<script setup lang="ts">
import type { NoticeData } from '@/types/server'

const props = defineProps<{ data: NoticeData; compact?: boolean }>()

const typeLabel: Record<NoticeData['noticeType'], string> = {
  terms_update: 'Terms of service update',
  privacy_policy: 'Privacy policy update',
  data_processor: 'Data processor update',
  cookie_policy: 'Cookie policy update',
  compliance: 'Compliance notice',
  service_notice: 'Service notice',
  government: 'Government notice',
  account_notification: 'Account notification',
  security_awareness: 'Security awareness',
  bounce: 'Delivery failure',
  enforcement_action: 'Account action',
  other: 'Notice',
}

const effectiveDateLabel = (() => {
  if (!props.data.effectiveDate) return null
  return new Date(props.data.effectiveDate).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
})()

const actionDeadlineLabel = (() => {
  if (!props.data.actionDeadline) return null
  return new Date(props.data.actionDeadline).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
})()
</script>

<template>
  <!-- Compact: single row for inbox thread list -->
  <div v-if="compact" class="flex items-center gap-2 text-xs">
    <span class="shrink-0 text-ctp-subtext0">📋</span>
    <span class="shrink-0 font-medium text-ctp-text">{{ data.provider }}</span>
    <span class="shrink-0 text-ctp-subtext0">{{ typeLabel[data.noticeType] }}</span>
    <span v-if="effectiveDateLabel" class="shrink-0 text-ctp-subtext0">Effective {{ effectiveDateLabel }}</span>
    <a
      v-if="data.documentUrl"
      :href="data.documentUrl"
      target="_blank"
      rel="noopener noreferrer"
      class="ml-auto shrink-0 text-ctp-blue hover:underline"
      @click.stop
    >
      View →
    </a>
  </div>

  <!-- Full: detail view card -->
  <div v-else class="rounded-lg border border-ctp-surface1 bg-ctp-mantle p-4">
    <div class="flex flex-wrap items-center gap-2">
      <span class="text-sm text-ctp-subtext1">{{ data.provider }}</span>
      <span class="text-xs text-ctp-subtext0">{{ typeLabel[data.noticeType] }}</span>
      <span
        v-if="data.requiresAction"
        class="rounded-full border border-ctp-peach px-2 py-0.5 text-xs text-ctp-peach"
      >
        Action needed
      </span>
    </div>

    <p v-if="actionDeadlineLabel" class="mt-1 text-xs font-medium text-ctp-peach">
      Act by {{ actionDeadlineLabel }}
    </p>

    <p v-if="data.failedAddress" class="mt-1 text-xs text-ctp-subtext0">
      Undeliverable to {{ data.failedAddress }}
    </p>
    <p v-if="data.bounceReason" class="mt-1 font-mono text-xs text-ctp-subtext0">
      {{ data.bounceReason }}
    </p>

    <div v-if="data.referenceNumber" class="mt-2">
      <code class="rounded bg-ctp-surface1 px-2 py-0.5 font-mono text-xs text-ctp-text">
        Ref: {{ data.referenceNumber }}
      </code>
    </div>

    <p v-if="effectiveDateLabel" class="mt-1 text-xs text-ctp-subtext0">
      Effective {{ effectiveDateLabel }}
    </p>

    <div v-if="data.documentUrl" class="mt-3">
      <a
        :href="data.documentUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="text-xs text-ctp-blue hover:underline"
      >
        View document →
      </a>
    </div>

    <div v-if="data.actionUrl" class="mt-3">
      <a
        :href="data.actionUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="text-xs text-ctp-blue hover:underline"
      >
        Resolve →
      </a>
    </div>
  </div>
</template>
