<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { RouterLink } from 'vue-router'
import { useThreads, useArchiveWithNewSignalCheck } from '@/composables/useThreadQueries'
import { useSignalListQuery } from '@/composables/useSignalQueries'
import { useClipboard } from '@/composables/useClipboard'
import { useToast } from '@/composables/useToast'
import { isInboundEmailSignal } from '@/lib/signal-guards'
import logger from '@/lib/logger'
import type { AuthData } from '@/types/server'

/**
 * The code or sign-in link the user just asked for, at the top of the inbox, because they are
 * waiting on it and it expires within minutes. Using it archives the thread.
 */

const RECENCY_WINDOW_MS = 15 * 60 * 1000

const activeThreads = useThreads(() => 'active')
const archiveWithNewSignalCheck = useArchiveWithNewSignalCheck()
const { copied, copy } = useClipboard()
const { notify } = useToast()

const archiving = ref(false)
const now = ref(Date.now())
let countdownTimer: ReturnType<typeof setInterval>

onMounted(() => {
  countdownTimer = setInterval(() => { now.value = Date.now() }, 1000)
})
onUnmounted(() => clearInterval(countdownTimer))

const highlightThread = computed(() =>
  activeThreads.value.find((t) =>
    t.workflow === 'auth' && t.lastSignalAt && now.value - new Date(t.lastSignalAt).getTime() < RECENCY_WINDOW_MS,
  ) ?? null,
)

const { latestSignal } = useSignalListQuery(() => highlightThread.value?.threadId)

const inboundData = computed(() =>
  latestSignal.value && isInboundEmailSignal(latestSignal.value) && latestSignal.value.data.workflow === 'auth'
    ? latestSignal.value.data
    : null,
)

// A security alert is not something the user is waiting on, so it stays in its row.
const authData = computed(() => {
  const data = inboundData.value?.workflowData as AuthData | undefined
  return data && data.authType !== 'security_alert' ? data : null
})

const formattedCode = computed(() => {
  const code = authData.value?.code
  if (!code) return null
  if (code.length === 6) return `${code.slice(0, 3)} ${code.slice(3)}`
  return code
})

const linkUrl = computed(() => authData.value?.actionUrl ?? inboundData.value?.actions?.[0]?.url ?? null)

const expiresAt = computed(() => {
  if (!authData.value?.expiresInMinutes || !inboundData.value) return null
  const base = new Date(inboundData.value.receivedAt)
  return new Date(base.getTime() + parseFloat(authData.value.expiresInMinutes) * 60_000)
})

const countdown = computed(() => {
  const expiry = expiresAt.value
  if (!expiry) return { display: '', urgencyLevel: 'safe' as const }
  const ms = expiry.getTime() - now.value
  const seconds = Math.floor(ms / 1000)
  if (seconds <= 0) {
    const agoMinutes = Math.floor(Math.abs(seconds) / 60)
    return { display: agoMinutes > 0 ? `Expired ${agoMinutes}m ago` : 'Expired', urgencyLevel: 'expired' as const }
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 5) return { display: `Expires in ${minutes}m ${seconds % 60}s`, urgencyLevel: 'critical' as const }
  return { display: `Expires in ${minutes}m`, urgencyLevel: minutes < 300 ? 'warning' as const : 'safe' as const }
})

const urgencyClass = computed(() => {
  switch (countdown.value.urgencyLevel) {
    case 'safe': return 'text-ctp-green'
    case 'warning': return 'text-ctp-peach'
    case 'critical': return 'text-ctp-red animate-pulse'
    default: return 'text-ctp-subtext0'
  }
})

const visible = computed(() => !!highlightThread.value && !!authData.value && (!!formattedCode.value || !!linkUrl.value))

async function archiveHighlighted(threadId: string) {
  archiving.value = true
  try {
    await archiveWithNewSignalCheck(threadId)
  } catch (e) {
    logger.warn({ title: 'Archive failed', threadId, error: e })
    notify('Could not archive this thread — please try again.')
  } finally {
    archiving.value = false
  }
}

async function copyCodeAndArchive() {
  if (!authData.value?.code || !highlightThread.value) return
  const threadId = highlightThread.value.threadId
  await copy(authData.value.code)
  await archiveHighlighted(threadId)
}

async function openLinkAndArchive() {
  if (!highlightThread.value) return
  await archiveHighlighted(highlightThread.value.threadId)
}
</script>

<template>
  <div v-if="visible && highlightThread" class="mb-4 rounded-lg border border-ctp-surface0 bg-ctp-mantle p-4">
    <div class="mb-3 flex items-center justify-between">
      <RouterLink
        :to="{ name: 'thread-detail', params: { id: highlightThread.threadId } }"
        class="text-xs text-ctp-subtext0 no-underline hover:text-ctp-text hover:underline"
      >
        {{ highlightThread.sender.name ?? highlightThread.sender.address }} · {{ highlightThread.subject ?? highlightThread.summary }}
      </RouterLink>
      <span v-if="countdown.display" class="text-xs" :class="urgencyClass">{{ countdown.display }}</span>
    </div>

    <div v-if="formattedCode" class="flex items-center gap-3">
      <code class="rounded bg-ctp-surface1 px-3 py-1.5 font-mono text-xl tracking-widest text-ctp-text">
        {{ formattedCode }}
      </code>
      <button
        class="rounded bg-ctp-blue px-3 py-1.5 text-sm font-medium text-ctp-base transition-opacity hover:opacity-90 disabled:opacity-50"
        :disabled="archiving"
        @click="copyCodeAndArchive"
      >
        {{ copied ? '✓ Copied' : 'Copy code' }}
      </button>
    </div>

    <div v-else-if="linkUrl" class="flex items-center gap-3">
      <span class="text-sm font-semibold text-ctp-text">{{ authData?.service }}</span>
      <a
        :href="linkUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="rounded bg-ctp-blue px-3 py-1.5 text-sm font-medium text-ctp-base no-underline transition-opacity hover:opacity-90"
        @click="openLinkAndArchive"
      >Open link</a>
    </div>

    <div class="mt-3 flex justify-end border-t border-ctp-surface0 pt-3">
      <RouterLink
        :to="{ name: 'thread-detail', params: { id: highlightThread.threadId } }"
        class="flex items-center gap-1.5 rounded-lg border border-ctp-surface1 px-3 py-1.5 text-xs text-ctp-subtext1 no-underline hover:border-ctp-mauve hover:text-ctp-mauve"
      >
        Go to thread
        <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M6 3.5L10.5 8 6 12.5l-1-1L8.5 8 5 4.5l1-1z"/>
        </svg>
      </RouterLink>
    </div>
  </div>
</template>
