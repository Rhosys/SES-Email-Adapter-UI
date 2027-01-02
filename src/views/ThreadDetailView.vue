<script setup lang="ts">
import { onMounted, onUnmounted, computed, ref, nextTick, watch } from 'vue'
import { useRoute, useRouter, RouterLink } from 'vue-router'
import { useAccountStore } from '@/stores/account'
import { useThreadDetailQuery, useBulkArchiveWithNewSignalCheck, useMoveToInbox, useDeleteThread, useLabelThread, useSnoozeThread, useUnsubscribeThread, useSetThreadSaved } from '@/composables/useThreadQueries'
import { useSignalListQuery, useCreateDraft as useCreateDraftMutation } from '@/composables/useSignalQueries'
import { useToast } from '@/composables/useToast'
import { useDeferredHide } from '@/composables/useDeferredHide'
import { useConfirmDialog } from '@/composables/useConfirmDialog'
import { isInboundEmailSignal } from '@/lib/signal-guards'
import { DateTime } from 'luxon'
import { retentionExpiresAt } from '@/lib/retention'
import { groupByBodyFingerprint } from '@/lib/dedup'
import { aggregateWorkflowPanels } from '@/lib/workflow-aggregator'
import { workflowMatchesResource } from '@/lib/resource-match'
import { groupHasVisibleEntries } from '@/lib/workflow-visibility'
import { useThreadResourcesQuery } from '@/composables/useResourceQueries'
import { visibleLabels, findLabelMeta } from '@/lib/labels'
import { useLabelsQuery } from '@/composables/useLabelsQueries'
import { api } from '@/lib/api'
import logger from '@/lib/logger'
import RecentlyUpdatedBadge from '@/components/RecentlyUpdatedBadge.vue'
import WorkflowPanel from '@/components/WorkflowPanel.vue'
import UnsubscribePanel from '@/components/panels/UnsubscribePanel.vue'
import ThreadResources from '@/components/ThreadResources.vue'
import SignalRenderer from '@/components/SignalRenderer.vue'
import DraftSignalCard from '@/components/DraftSignalCard.vue'
import PendingSendCard from '@/components/PendingSendCard.vue'
import AsyncButton from '@/components/ui/AsyncButton.vue'
import ConfirmDialog from '@/components/ui/ConfirmDialog.vue'
import CopyMenuItem from '@/components/CopyMenuItem.vue'
import OverflowMenu from '@/components/ui/OverflowMenu.vue'
import SnoozeMenu from '@/components/SnoozeMenu.vue'
import MessageAddressHeader from '@/components/MessageAddressHeader.vue'
import { workflowLabel } from '@/lib/workflow-label'

const route = useRoute()
const router = useRouter()
const accountStore = useAccountStore()
const { labels } = useLabelsQuery()
const { showUndo, notify } = useToast()
const { hideWithDefer } = useDeferredHide()
const { dialogOpen, dialogOptions, confirm: confirmAction, onConfirm, onCancel } = useConfirmDialog()

const updating = ref(false)

const archiveUnlessNewSignals = useBulkArchiveWithNewSignalCheck()
const moveToInboxMutation = useMoveToInbox()
const deleteMutation = useDeleteThread()
const labelMutation = useLabelThread()
const snoozeMutation = useSnoozeThread()
const unsubscribeMutation = useUnsubscribeThread()
const setSavedMutation = useSetThreadSaved()

const threadId = computed(() => route.params.id as string)

// Signals from TanStack Query
const { query: signalQuery, signals: signalItems, hasMore, latestSignal } = useSignalListQuery(() => threadId.value)
const createDraftMutation = useCreateDraftMutation()

// Thread detail from TanStack Query
const { thread: threadFromQuery, isLoading: threadIsLoading, error: threadError } = useThreadDetailQuery(() => threadId.value)

const thread = computed(() => threadFromQuery.value)

const snoozedAnnotation = computed(() => {
  const t = thread.value
  if (!t?.followupAt || t.status !== 'active') return null
  const followup = new Date(t.followupAt)
  const formatted = followup.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  if (followup.getTime() > Date.now()) {
    return `This thread is snoozed and will resurface at ${formatted}`
  }
  return `This thread was snoozed and resurfaced at ${formatted}`
})

const dedupedSignals = computed(() => groupByBodyFingerprint(signalItems.value))

// Resources for this thread — shared by the resource panel and the workflow-panel
// suppression below, so a workflow entry already surfaced as a resource is hidden.
const { resources: threadResources } = useThreadResourcesQuery(() => threadId.value)

const workflowGroups = computed(() => {
  const groups = aggregateWorkflowPanels(dedupedSignals.value)
  const resources = threadResources.value
  // Reply-needed is shown as a badge in the header; the conversation panel has no content of its own.
  const shown = groups.filter((group) => group.workflow !== 'conversation')
  if (resources.length === 0) return shown
  return shown
    .map((group) => ({
      ...group,
      entries: group.entries.filter((entry) => !workflowMatchesResource(group.workflow, entry, resources)),
    }))
    .filter((group) => group.entries.length > 0)
})

const hasVisibleWorkflowPanel = computed(() => workflowGroups.value.some((group) => groupHasVisibleEntries(group)))

const firstVisibleWorkflowIndex = computed(() => workflowGroups.value.findIndex((group) => groupHasVisibleEntries(group)))

// Sender domain to block, derived from the thread's denormalised sender address
const senderDomain = computed(() => {
  const sender = thread.value?.sender?.address
  const at = sender?.lastIndexOf('@') ?? -1
  return at >= 0 ? sender!.slice(at + 1) : null
})

const availableUntil = computed(() => {
  if (thread.value?.saved || !thread.value?.retentionDuration) return null
  return retentionExpiresAt(thread.value.createdAt, thread.value.retentionDuration)
})

const showRetentionWarning = computed(() => {
  if (!availableUntil.value) return false
  const expiryDate = new Date(availableUntil.value)
  const daysUntil = (expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24)
  return daysUntil <= 30
})

const retentionMessage = computed(() => {
  if (!availableUntil.value) return ''
  const expiryDate = new Date(availableUntil.value)
  const daysUntil = Math.round((expiryDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))
  if (daysUntil < 0) return `This thread was deleted ${Math.abs(daysUntil)} day${Math.abs(daysUntil) === 1 ? '' : 's'} ago`
  return `This thread will be deleted in ${daysUntil} day${daysUntil === 1 ? '' : 's'}`
})

// ── IntersectionObserver for scroll preservation ──────────────────────────────
const signalListRef = ref<HTMLElement | null>(null)
let observer: IntersectionObserver | null = null
let topVisibleSignalId: string | null = null

function observeSignals() {
  if (!signalListRef.value || typeof IntersectionObserver === 'undefined') return
  observer?.disconnect()
  observer = new IntersectionObserver(
    (entries) => {
      let topEntry: IntersectionObserverEntry | null = null
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        if (!topEntry || entry.boundingClientRect.top < topEntry.boundingClientRect.top) {
          topEntry = entry
        }
      }
      if (topEntry) {
        topVisibleSignalId = topEntry.target.getAttribute('data-signal-id')
      }
    },
    { root: document.getElementById('main-content'), threshold: 0.1 },
  )
  const cards = signalListRef.value.querySelectorAll('[data-signal-id]')
  cards.forEach((el) => observer!.observe(el))
}

function scrollToPreserved() {
  if (!topVisibleSignalId || !signalListRef.value) return

  // Only auto-scroll if the preserved signal arrived within the last 30 minutes
  const signal = signalItems.value.find(s => s.signalId === topVisibleSignalId)
  if (signal) {
    const ts = isInboundEmailSignal(signal) ? signal.data.receivedAt : signal.createdAt
    if (DateTime.fromISO(ts).diffNow().negate().as('minutes') > 30) return
  }

  const el = signalListRef.value.querySelector(`[data-signal-id="${topVisibleSignalId}"]`)
  if (el) {
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
}

watch(dedupedSignals, async () => {
  await nextTick()
  observeSignals()
  scrollToPreserved()
}, { flush: 'post' })

// Arriving from the Drafts nav (?signal=<id>) should jump straight to that draft
// instead of leaving the thread scrolled to the top.
watch(
  () => [dedupedSignals.value, route.query.signal as string | undefined] as const,
  ([, signalId]) => {
    if (signalId && signalItems.value.some((s) => s.signalId === signalId)) {
      void scrollToDraft(signalId)
    }
  },
  { immediate: true },
)

// A background refetch failure after signals have already loaded doesn't get the
// full-page error banner (that would unmount an in-progress draft) — surface it as
// a toast instead so the failure isn't silently swallowed.
watch(() => signalQuery.error.value, (err, prevErr) => {
  if (err && !prevErr && signalItems.value.length > 0) {
    notify(`Couldn't refresh messages — ${err.message}`)
  }
})

onMounted(() => {
  nextTick().then(() => observeSignals())
})

onUnmounted(() => {
  observer?.disconnect()
})

function onDraftDiscard() {
  void signalQuery.refetch()
}

function onDraftSent() {
  void signalQuery.refetch()
}

async function onSignalReprocessed() {
  await signalQuery.refetch()
  if (signalItems.value.length === 0) {
    void router.push('/')
  }
}

/**
 * Returns to the inbox with an undo toast straight away, while `request` runs in the background. It
 * resolves whether the thread left the inbox. A failure is only logged: the thread's optimistic
 * status is rolled back, so it shows up in the inbox again.
 */
function leaveThread(message: string, request: Promise<boolean>, submessage?: string) {
  const id = threadId.value
  const returnPath = route.fullPath
  const settled = request.catch((e: unknown) => {
    logger.warn({ title: `${message} optimistically, but the request failed`, threadId: id, error: e })
    return false
  })
  showUndo(
    message,
    async () => {
      void router.push(returnPath)
      // Sent only after the first request is answered, so the server can't apply the two out of order.
      if (!(await settled)) return
      try {
        await moveToInboxMutation.mutateAsync(id)
      } catch (e) {
        logger.warn({ title: 'Undo failed: could not move thread back to inbox', threadId: id, error: e })
      }
    },
    8_000,
    { submessage },
  )
  return router.push('/')
}

// Never asks: if the thread got messages the user hasn't seen, it stays in the inbox with a badge.
async function archive() {
  const id = threadId.value
  const request = archiveUnlessNewSignals([id]).then(({ archived }) => archived.includes(id))
  await leaveThread('Thread archived', request, thread.value?.summary?.slice(0, 70))
}

function snooze(isoTime: string) {
  const request = snoozeMutation.mutateAsync({ threadId: threadId.value, followupAt: isoTime }).then(() => true)
  void leaveThread('Thread snoozed', request)
}

async function unsubscribe() {
  const confirmed = await confirmAction({
    title: 'Unsubscribe',
    message: 'Unsubscribe from this sender and archive the thread?',
    confirmLabel: 'Unsubscribe',
    confirmVariant: 'danger',
  })
  if (!confirmed) return
  unsubscribeMutation.mutate(threadId.value, {
    onSuccess: (data) => {
      void router.push('/')
      if (data.url) window.open(data.url, '_blank', 'noopener,noreferrer')
    },
  })
}

const hasUnsubscribe = computed(() =>
  signalItems.value.some((s) => isInboundEmailSignal(s) && s.data.unsubscribe),
)

const canUnsubscribe = computed(() => hasUnsubscribe.value)

function saveThreadPermanently() {
  setSavedMutation.mutate(
    { threadId: threadId.value, saved: true },
    { onError: () => { notify('Could not save this thread — please try again.') } },
  )
}

async function stopSavingThread() {
  const confirmed = await confirmAction({
    title: 'Stop saving this thread?',
    message: 'This thread will no longer be saved permanently, and will be deleted automatically when its retention period expires.',
    confirmLabel: 'Stop saving',
    confirmVariant: 'danger',
  })
  if (!confirmed) return
  setSavedMutation.mutate(
    { threadId: threadId.value, saved: false },
    { onError: () => { notify('Could not update this thread — please try again.') } },
  )
}

async function deleteThread() {
  const confirmed = await confirmAction({
    title: 'Delete thread',
    message: 'Permanently delete this thread and all its messages? This cannot be undone.',
    confirmLabel: 'Delete',
    confirmVariant: 'danger',
  })
  if (!confirmed) return
  const id = threadId.value
  hideWithDefer(
    id,
    'Thread deleted',
    async () => {
      deleteMutation.mutate(id)
    },
    8_000,
    { undoLabel: 'Undo' },
  )
  void router.push('/')
}

async function blockSender() {
  const domain = senderDomain.value
  const alias = thread.value?.recipientAddress
  if (!domain || !alias) return
  const confirmed = await confirmAction({
    title: 'Block sender',
    message: `Block all future emails from @${domain} to ${alias} and delete this thread? This cannot be undone.`,
    confirmLabel: 'Block & delete',
    confirmVariant: 'danger',
  })
  if (!confirmed) return
  const accountId = accountStore.accountId
  if (accountId) {
    const result = await api.updateAliasSender(accountId, alias, domain, { policy: 'block_reject' })
    if (result.isErr()) return
  }
  const id = threadId.value
  hideWithDefer(
    id,
    'Sender blocked, thread deleted',
    async () => {
      deleteMutation.mutate(id)
    },
    8_000,
    { undoLabel: 'Undo' },
  )
  void router.push('/')
}

async function loadMore() {
  await signalQuery.fetchNextPage()
}

const primaryBadgeLabel = computed(() => {
  if (!thread.value) return ''
  if (thread.value.status === 'deleted') return 'Deleted'
  if (thread.value.status === 'archived') return 'Archived'
  return 'Active'
})

const replyNeeded = computed(() => {
  const latest = latestSignal.value
  return !!latest && isInboundEmailSignal(latest) && latest.data.workflow === 'conversation' && !!latest.data.workflowData && 'requiresReply' in latest.data.workflowData && !!latest.data.workflowData.requiresReply
})

const muteUrl = computed(() => {
  const latest = latestSignal.value
  if (!latest || !isInboundEmailSignal(latest) || latest.data.workflow !== 'conversation' || !latest.data.workflowData) return undefined
  return 'muteUrl' in latest.data.workflowData ? latest.data.workflowData.muteUrl : undefined
})

const primaryBadgeClass = computed(() => {
  switch (primaryBadgeLabel.value) {
    case 'Deleted': return 'bg-ctp-red/20 text-ctp-red'
    case 'Archived': return 'bg-ctp-surface1 text-ctp-subtext0'
    default: return 'bg-ctp-green/20 text-ctp-green'
  }
})

function moveToInbox() {
  return moveToInboxMutation.mutateAsync(threadId.value).then(() => {
    void signalQuery.refetch()
  })
}

async function scrollToDraft(signalId: string) {
  await nextTick()
  document.getElementById(`draft-${signalId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
}

async function startDraft() {
  const existingDraft = signalItems.value.find((s) => s.status === 'draft')
  if (existingDraft) {
    await scrollToDraft(existingDraft.signalId)
    return
  }

  // Derive reply context from existing signals
  const existing = signalItems.value
  const replyTo = existing.find((s) => s.status !== 'draft') ?? existing[0]

  let fromAddress = ''
  let toAddresses: { address: string }[] = []
  let replySubject = ''

  if (replyTo && replyTo.type === 'email' && 'recipientAddress' in replyTo.data) {
    const data = replyTo.data as { from: { address: string }; to: { address: string }[]; cc: { address: string }[]; recipientAddress: string; subject: string }
    const alias = data.recipientAddress?.toLowerCase() ?? ''
    fromAddress = data.recipientAddress ?? ''
    const allRecipients = [
      { address: data.from.address },
      ...data.to,
      ...data.cc,
    ]
    const seen = new Set<string>()
    toAddresses = allRecipients.filter((a) => {
      const lower = a.address.toLowerCase()
      if (lower === alias || seen.has(lower)) return false
      seen.add(lower)
      return true
    })
    const subj = data.subject ?? ''
    replySubject = /^re:\s/i.test(subj) ? subj : `Re: ${subj}`
  }

  createDraftMutation.mutate(
    {
      threadId: threadId.value,
      body: {
        from: { address: fromAddress },
        to: toAddresses,
        subject: replySubject,
        ...(replyTo ? { linkedSignalId: replyTo.signalId } : {}),
      },
    },
    {
      onSuccess: (newSignal) => { void scrollToDraft(newSignal.signalId) },
      onError: () => { notify('Could not start a reply — please try again.') },
    },
  )
}

function proposeAlternativeTime(event: { organizer: string; organizerName?: string; title: string; startTime: string; endTime?: string }) {
  const existingDraft = signalItems.value.find((s) => s.status === 'draft')
  if (existingDraft) {
    void scrollToDraft(existingDraft.signalId)
    return
  }

  // The alias that received the invite is the address we reply from — the same one used
  // to relay the RSVP itself, so the organizer keeps seeing the masked alias, not the
  // user's real mailbox.
  const emailWithAlias = signalItems.value.find((s) => s.type === 'email' && 'recipientAddress' in s.data)
  const fromAddress = emailWithAlias && 'recipientAddress' in emailWithAlias.data ? (emailWithAlias.data as { recipientAddress: string }).recipientAddress : ''

  const currentWhen = new Date(event.startTime).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  const textBody = `Hi${event.organizerName ? ` ${event.organizerName}` : ''},\n\nCould we find a different time for "${event.title}"? The current time (${currentWhen}) doesn't work for me — here are some times that would:\n\n- \n- \n\nLet me know what works best.\n`

  createDraftMutation.mutate(
    {
      threadId: threadId.value,
      body: {
        from: { address: fromAddress },
        to: [{ address: event.organizer, ...(event.organizerName ? { name: event.organizerName } : {}) }],
        subject: /^re:\s/i.test(event.title) ? event.title : `Re: ${event.title}`,
        body: textBody,
      },
    },
    {
      onSuccess: (newSignal) => { void scrollToDraft(newSignal.signalId) },
      onError: () => { notify('Could not start a reply — please try again.') },
    },
  )
}

function labelMeta(label: string) {
  return findLabelMeta(labels.value, label)
}

async function removeLabel(label: string) {
  const confirmed = await confirmAction({
    title: 'Remove label',
    message: `Remove "${label}" from this thread?`,
    confirmLabel: 'Remove',
    confirmVariant: 'danger',
  })
  if (!confirmed) return
  if (!thread.value) return
  const currentLabels = thread.value.labels.filter((l) => l !== label)
  labelMutation.mutate({ threadId: threadId.value, labels: currentLabels })
}
</script>

<template>
  <div class="thread-detail mx-auto flex min-h-full max-w-[1200px] flex-col px-4 py-6">
    <!-- Top bar: Back link + actions -->
    <div class="mb-4 flex items-center justify-between gap-4">
      <RouterLink
        to="/"
        class="inline-flex items-center gap-1 text-sm text-ctp-subtext0 hover:text-ctp-text"
      >
        ← Back to inbox
      </RouterLink>

      <div v-if="thread" class="flex items-center gap-2">
        <SnoozeMenu v-if="thread.status === 'active'" @snooze="snooze" />
        <AsyncButton
          v-if="thread.status === 'active'"
          :action="archive"
          class="btn hover:border-ctp-red hover:text-ctp-red"
        >
          <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M1.5 2h13l-1 2H2.5L1.5 2zm.5 3h12v9a1 1 0 01-1 1H3a1 1 0 01-1-1V5zm4 2v5h5V7H6z"/>
          </svg>
          Archive
        </AsyncButton>
        <AsyncButton
          v-if="thread.status === 'archived' || thread.status === 'deleted'"
          :action="moveToInbox"
          class="btn hover:border-ctp-green hover:text-ctp-green"
        >
          <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <g transform="rotate(90 8 8)"><path d="M8 1a1 1 0 011 1v5.586l1.293-1.293a1 1 0 111.414 1.414l-3 3a1 1 0 01-1.414 0l-3-3a1 1 0 011.414-1.414L7 7.586V2a1 1 0 011-1zM2 10a1 1 0 011 1v2h10v-2a1 1 0 112 0v3a1 1 0 01-1 1H2a1 1 0 01-1-1v-3a1 1 0 011-1z"/></g>
          </svg>
          Inbox
        </AsyncButton>

        <!-- Overflow menu -->
        <OverflowMenu
          v-if="thread.status !== 'deleted'"
          label="More actions"
          menu-width-class="w-56"
          sheet-title="Thread actions"
          trigger-class="flex h-8 w-8 items-center justify-center rounded border border-ctp-surface1 text-ctp-subtext1 hover:border-ctp-overlay0 hover:text-ctp-text"
        >
          <CopyMenuItem class="px-3" :value="threadId" label="Thread ID" />
          <button
            v-if="!thread.saved"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ctp-subtext1 hover:bg-ctp-surface0 hover:text-ctp-text"
            @click="saveThreadPermanently()"
          >
            <span aria-hidden="true">📌</span>
            Save thread permanently
          </button>
          <button
            v-if="senderDomain && thread.recipientAddress"
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ctp-red hover:bg-ctp-surface0"
            @click="blockSender()"
          >
            <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M4.5 4.5l7 7"/></svg>
            Block sender
          </button>
          <button
            type="button"
            role="menuitem"
            class="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ctp-red hover:bg-ctp-surface0"
            @click="deleteThread()"
          >
            <svg class="h-4 w-4" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h12M5.333 4V2.667a1.333 1.333 0 011.334-1.334h2.666a1.333 1.333 0 011.334 1.334V4m2 0v9.333a1.333 1.333 0 01-1.334 1.334H4.667a1.333 1.333 0 01-1.334-1.334V4h9.334z"/></svg>
            Delete thread
          </button>
        </OverflowMenu>
      </div>
    </div>

    <!-- Loading — shown only while the thread itself is still unknown; once we
         have a thread (from cache or a fresh fetch), render it immediately and
         let the signals section below show its own nested loading state. -->
    <div
      v-if="!thread && (threadIsLoading || signalQuery.isLoading.value)"
      role="status"
      aria-label="Loading thread…"
      class="animate-pulse"
    >
      <div class="mb-6 space-y-2">
        <div class="h-6 w-2/3 rounded bg-ctp-surface1" />
        <div class="h-3 w-32 rounded bg-ctp-surface1" />
      </div>
      <div class="space-y-4">
        <div v-for="i in 3" :key="i" class="rounded-lg border border-ctp-surface0 bg-ctp-mantle p-4">
          <div class="mb-3 flex items-center gap-2">
            <div class="h-3 w-28 rounded bg-ctp-surface1" />
            <div class="ml-auto h-3 w-16 rounded bg-ctp-surface1" />
          </div>
          <div class="space-y-2">
            <div class="h-4 w-full rounded bg-ctp-surface1" />
            <div class="h-4 rounded bg-ctp-surface1" :style="{ width: `${60 + i * 12}%` }" />
          </div>
        </div>
      </div>
    </div>

    <!-- Error — only takes over the page when the thread never loaded;
         a background refetch failure after a successful load shouldn't unmount
         an in-progress reply draft. -->
    <div
      v-else-if="!thread && (threadError || (signalQuery.error.value && signalItems.length === 0))"
      role="alert"
      class="rounded-lg border border-ctp-red bg-ctp-red/10 px-4 py-3 text-sm text-ctp-red"
    >
      {{ threadError?.message || signalQuery.error.value?.message }}
    </div>

    <template v-else-if="thread">
      <!-- Thread header -->
      <div class="mb-6">
        <!-- Line 1: Primary badge + Summary (multiline allowed) -->
        <!-- Mobile: full-width narrow alert bar -->
        <div
          class="-mx-4 mb-3 border-y border-ctp-surface0 px-4 py-1.5 text-xs font-medium sm:hidden"
          :class="primaryBadgeClass"
          data-testid="primary-status-bar"
        >{{ primaryBadgeLabel }}</div>
        <div class="flex items-start gap-2">
          <span class="mt-0.5 hidden shrink-0 rounded-full px-2 py-0.5 text-xs font-medium sm:inline" :class="primaryBadgeClass">{{ primaryBadgeLabel }}</span>
          <h1 class="text-lg font-semibold text-ctp-text">{{ thread.summary }}</h1>
        </div>
        <!-- Line 2: From / Alias -->
        <MessageAddressHeader
          :sender-address="thread.sender.address"
          :sender-name="thread.sender.name"
          :alias-address="thread.recipientAddress"
        />
        <!-- Line 4: Secondary badges (workflow, signal count, labels) -->
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          <button
            v-if="thread.saved"
            type="button"
            class="cursor-pointer rounded-full bg-ctp-green/15 px-2 py-0.5 text-xs font-medium text-ctp-green hover:bg-ctp-green/25"
            title="Saved permanently — click to stop saving"
            @click="stopSavingThread()"
          >
            📌 Saved
          </button>
          <span
            v-if="replyNeeded"
            class="rounded-full border border-ctp-peach px-2 py-0.5 text-xs text-ctp-peach"
          >Reply needed</span>
          <RecentlyUpdatedBadge :thread-id="threadId" />
          <span class="rounded-full bg-ctp-surface0 px-2 py-0.5 text-xs text-ctp-subtext0">{{ workflowLabel(thread.workflow) }}</span>
          <span
            v-if="dedupedSignals.length > 0"
            class="rounded-full px-2 py-0.5 text-xs font-medium"
            :class="primaryBadgeClass"
          >
            {{ dedupedSignals.length }}{{ hasMore ? '+' : '' }} Signal{{ dedupedSignals.length === 1 && !hasMore ? '' : 's' }}
          </span>
          <button
            v-for="label in visibleLabels(thread.labels)"
            :key="label"
            class="flex items-center gap-1 cursor-pointer rounded-full bg-ctp-surface1 px-2 py-0.5 text-xs text-ctp-subtext1 hover:opacity-70"
            @click="removeLabel(label)"
          >
            <span
              v-if="labelMeta(label)"
              class="h-2 w-2 shrink-0 rounded-full"
              :style="{ backgroundColor: labelMeta(label)!.color }"
            />
            {{ labelMeta(label)?.name ?? label }}
          </button>
          <span v-if="updating" class="inline-flex items-center gap-1.5 rounded-full bg-ctp-blue/15 px-2 py-0.5 text-xs font-medium text-ctp-blue">
            <svg class="h-3 w-3 animate-spin" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <circle cx="8" cy="8" r="6" stroke="currentColor" stroke-width="2" stroke-dasharray="28" stroke-dashoffset="8" stroke-linecap="round" />
            </svg>
            Updating
          </span>
        </div>
        <div v-if="thread.status === 'deleted' && thread.deletedAt" class="mt-2 text-xs text-ctp-subtext0">
          Deleted on {{ new Date(thread.deletedAt).toLocaleDateString(undefined, { dateStyle: 'medium' }) }}
        </div>
      </div>

      <!-- Retention: always-visible expiry date -->
      <RouterLink
        v-if="availableUntil"
        to="/settings/email-forwarding"
        class="mb-2 block cursor-pointer text-xs text-ctp-subtext0 no-underline hover:text-ctp-text hover:underline"
      >
        Available until {{ availableUntil }}
      </RouterLink>

      <!-- Retention warning (≤30 days) -->
      <RouterLink
        v-if="showRetentionWarning"
        to="/settings/email-forwarding"
        class="mb-4 block cursor-pointer rounded-lg border border-ctp-peach/30 bg-ctp-peach/10 px-4 py-2 text-xs text-ctp-peach no-underline hover:bg-ctp-peach/15"
      >
        ⚠ {{ retentionMessage }}
      </RouterLink>

      <!-- Workflow panels (stacked, grouped by type) — the unsubscribe and mute actions,
           when available, are attached to the first visible panel only, so they never repeat
           across multiple workflow panels on the same thread. -->
      <div v-if="hasVisibleWorkflowPanel" class="mb-3 space-y-3">
        <WorkflowPanel
          v-for="(group, i) in workflowGroups"
          :key="group.workflow"
          :workflow-group="group"
          :unsubscribe-action="canUnsubscribe && i === firstVisibleWorkflowIndex ? unsubscribe : undefined"
          :mute-url="i === firstVisibleWorkflowIndex ? muteUrl : undefined"
        />
      </div>

      <!-- No workflow panel to attach them to, but unsubscribe or mute is available -->
      <div v-else-if="canUnsubscribe || muteUrl" class="mb-6">
        <UnsubscribePanel :action="canUnsubscribe ? unsubscribe : undefined" :mute-url="muteUrl" />
      </div>

      <div v-if="snoozedAnnotation" class="mx-4 mb-3 rounded-lg border border-ctp-yellow/30 bg-ctp-yellow/5 px-3 py-2 text-sm text-ctp-yellow">
        {{ snoozedAnnotation }}
      </div>

      <!-- Resources associated with this thread -->
      <ThreadResources :resources="threadResources" />

      <!-- Signal thread — newest first, received + draft signals -->
      <div
        v-if="signalQuery.isLoading.value && dedupedSignals.length === 0"
        role="status"
        aria-label="Loading signals…"
        class="animate-pulse space-y-4"
      >
        <div v-for="i in 3" :key="i" class="rounded-lg border border-ctp-surface0 bg-ctp-mantle p-4">
          <div class="mb-3 flex items-center gap-2">
            <div class="h-3 w-28 rounded bg-ctp-surface1" />
            <div class="ml-auto h-3 w-16 rounded bg-ctp-surface1" />
          </div>
          <div class="space-y-2">
            <div class="h-4 w-full rounded bg-ctp-surface1" />
            <div class="h-4 rounded bg-ctp-surface1" :style="{ width: `${60 + i * 12}%` }" />
          </div>
        </div>
      </div>
      <div
        v-else-if="signalQuery.error.value && dedupedSignals.length === 0"
        role="alert"
        class="rounded-lg border border-ctp-red bg-ctp-red/10 px-4 py-3 text-sm text-ctp-red"
      >
        {{ signalQuery.error.value?.message }}
      </div>
      <div v-else-if="dedupedSignals.length > 0" ref="signalListRef" class="space-y-4">
        <template v-for="(group, index) in dedupedSignals" :key="group.signal.signalId">
          <div :data-signal-id="group.signal.signalId">
            <DraftSignalCard
              v-if="group.signal.status === 'draft'"
              :id="`draft-${group.signal.signalId}`"
              :signal="group.signal"
              @discard="onDraftDiscard"
              @sent="onDraftSent"
            />
            <PendingSendCard
              v-else-if="group.signal.status === 'pending_send'"
              :signal="group.signal"
              @cancelled="onDraftDiscard"
            />
            <SignalRenderer
              v-else
              :signal="group.signal"
              :default-expanded="index === 0"
              @reply="startDraft"
              @reprocessed="onSignalReprocessed"
              @propose-alternative-time="proposeAlternativeTime"
            />
          </div>
        </template>
      </div>
      <div v-else class="py-12 text-center">
        <p class="text-sm font-medium text-ctp-text">No signals yet</p>
        <p class="mx-auto mt-1 max-w-sm text-xs text-ctp-subtext0">
          This thread has no recorded messages or events yet.
        </p>
      </div>

      <!-- Load earlier (older) signals — they sort to the bottom -->
      <div v-if="hasMore" class="mt-4">
        <button
          class="text-sm text-ctp-subtext0 hover:text-ctp-text"
          :disabled="signalQuery.isFetchingNextPage.value"
          @click="loadMore"
        >
          {{ signalQuery.isFetchingNextPage.value ? 'Loading…' : 'Load earlier messages' }}
        </button>
      </div>
    </template>

    <ConfirmDialog
      :open="dialogOpen"
      :title="dialogOptions.title"
      :message="dialogOptions.message"
      :confirm-label="dialogOptions.confirmLabel"
      :confirm-variant="dialogOptions.confirmVariant"
      @confirm="onConfirm"
      @cancel="onCancel"
    />
  </div>
</template>
