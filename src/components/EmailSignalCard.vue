<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount } from 'vue'
import { useRouter } from 'vue-router'
import type { Attachment, Signal } from '@/types/server'
import { isEmailSignal, isInboundEmailSignal } from '@/lib/signal-guards'
import { useAccountStore } from '@/stores/account'
import { isAdminUser } from '@/stores/admin'
import { useRulesQuery } from '@/composables/useRulesQueries'
import { useSignalStoreMutator } from '@/composables/useSignalQueries'
import { api } from '@/lib/api'
import ActionBadge from '@/components/ActionBadge.vue'
import RecentlyUpdatedBadge from '@/components/RecentlyUpdatedBadge.vue'
import { useRecentActionsStore } from '@/stores/recentActions'
import CopyMenuItem from '@/components/CopyMenuItem.vue'
import OverflowMenu from '@/components/ui/OverflowMenu.vue'
import JsonView from '@/components/ui/JsonView.vue'

const props = withDefaults(defineProps<{ signal: Signal; defaultExpanded?: boolean }>(), { defaultExpanded: true })
const emit = defineEmits<{ reply: []; reprocessed: [] }>()

const router = useRouter()
const accountStore = useAccountStore()
const { rules: rulesList } = useRulesQuery()
const { removeSignal } = useSignalStoreMutator()
const recentActions = useRecentActionsStore()
const expanded = ref(props.defaultExpanded)
const reprocessing = ref(false)
const reprocessError = ref<string | null>(null)
const threadId = computed(() => props.signal.threadId)

const signalMatchedRules = computed(() => {
  if (!isInboundEmailSignal(props.signal)) return []
  return props.signal.data.matchedRules ?? []
})

function ruleFor(ruleId: string) {
  return rulesList.value.find((r) => r.ruleId === ruleId)
}

function showMatchedRules() {
  showMatchedRulesModal.value = true
}

const fromName = computed(() => {
  if (!isEmailSignal(props.signal)) return ''
  return props.signal.data.from.name ?? props.signal.data.from.address
})

const fromAddress = computed(() => {
  if (!isEmailSignal(props.signal)) return ''
  // Only show address separately when there's also a display name
  if (!props.signal.data.from.name) return ''
  return props.signal.data.from.address
})

const hasSpamWarning = computed(() => {
  if (!isInboundEmailSignal(props.signal)) return false
  return (props.signal.data.spamScore ?? 0) > 0.3
})

// A blocked email is stored without its body on purpose: the processor
// short-circuits before persisting htmlBody when a sender/rule policy blocks
// the message (see incoming-email-processor early-block paths). So an empty
// body here is expected, not a rendering failure — surface that to the user
// rather than the generic "(No content)".
const blockedWithheldBody = computed(
  () => props.signal.status === 'block_hidden' || props.signal.status === 'block_reject',
)

const isBcc = computed(() => {
  if (!isInboundEmailSignal(props.signal)) return false
  const alias = props.signal.data.recipientAddress?.toLowerCase()
  if (!alias) return false
  const inTo = props.signal.data.to.some((a) => a.address.toLowerCase() === alias)
  const inCc = props.signal.data.cc.some((a) => a.address.toLowerCase() === alias)
  return !inTo && !inCc
})

const envelopeSender = computed(() => {
  if (!isInboundEmailSignal(props.signal)) return null
  const returnPath = props.signal.data.headers['Return-Path'] ?? props.signal.data.headers['return-path']
  if (!returnPath) return null
  const cleaned = returnPath.replace(/[<>]/g, '').trim()
  if (!isEmailSignal(props.signal)) return cleaned
  // Only show if different from the From address
  if (cleaned.toLowerCase() === props.signal.data.from.address.toLowerCase()) return null
  return cleaned
})

const replyToLabel = computed(() => {
  if (!isEmailSignal(props.signal)) return null
  const rt = props.signal.data.replyTo
  if (!rt) return null
  // Only show if different from from address
  if (rt.address.toLowerCase() === props.signal.data.from.address.toLowerCase()) return null
  return rt.name ? `${rt.name} <${rt.address}>` : rt.address
})

const attachments = computed(() => {
  if (!isEmailSignal(props.signal)) return []
  return props.signal.data.attachments
})

const attachmentCount = computed(() => attachments.value.length)

function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function attachmentIcon(mimeType: string): string {
  if (mimeType.startsWith('image/')) return '🖼️'
  if (mimeType === 'application/pdf') return '📄'
  if (mimeType.startsWith('text/') || mimeType === 'application/json') return '📝'
  if (mimeType.includes('spreadsheet') || mimeType === 'text/csv') return '📊'
  if (mimeType.includes('zip') || mimeType.includes('compressed')) return '🗜️'
  return '📎'
}

type AttachmentPreviewKind = 'image' | 'pdf' | 'none'

// Decide how to preview by content type first, falling back to the filename extension.
// The extension fallback is defensive: messages stored before the backend began recovering
// mislabeled content types can still carry a generic `application/octet-stream` on a real
// PDF/image, and we'd rather render it than show "no preview" for a file that clearly is one.
function attachmentPreviewKind(mimeType: string, filename: string): AttachmentPreviewKind {
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType === 'application/pdf') return 'pdf'

  const ext = filename.toLowerCase().split('.').pop() ?? ''
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg'].includes(ext)) return 'image'
  if (ext === 'pdf') return 'pdf'
  return 'none'
}

const previewAttachment = ref<Attachment | null>(null)
const previewKind = computed<AttachmentPreviewKind>(() =>
  previewAttachment.value
    ? attachmentPreviewKind(previewAttachment.value.mimeType, previewAttachment.value.filename)
    : 'none',
)

function openAttachmentPreview(att: Attachment) {
  if (!att.url) return
  previewAttachment.value = att
}

const subjectLine = computed(() => {
  if (!isEmailSignal(props.signal)) return ''
  return props.signal.data.subject
})

const signalObjectData = ref<Signal | null>(null)
const signalObjectJson = computed(() => (signalObjectData.value ? JSON.stringify(signalObjectData.value, null, 2) : ''))
const showSignalObjectModal = ref(false)
const showOriginalModal = ref(false)
const showMatchedRulesModal = ref(false)
const signalObjectCopied = ref(false)
const originalCopied = ref(false)
const originalEmailSource = ref('')
const originalLoading = ref(false)
const originalError = ref<string | null>(null)
const downloadPending = ref(false)

// Strip base64 attachment payloads for display — replaces long encoded blocks
// with numbered placeholders so the modal stays readable. The full unmodified
// source is preserved in originalEmailSource for download/copy.
const originalEmailDisplay = computed(() => {
  if (!originalEmailSource.value) return ''
  let counter = 0
  return originalEmailSource.value.replace(
    /(Content-Transfer-Encoding:\s*base64\s*\r?\n\r?\n)([\s\S]*?)(?=\r?\n--)/gi,
    (_match, headers: string) => {
      counter++
      return `${headers}[[ ATTACHMENT #${counter} ]]\n`
    },
  )
})
const signalObjectLoading = ref(false)
const signalObjectError = ref<string | null>(null)

const hasOriginalEmail = computed(() => {
  const s = props.signal.status
  return s !== 'report_violation'
})

function viewSignalObject() {
  if (!accountStore.accountId) return
  showSignalObjectModal.value = true
  signalObjectError.value = null

  if (signalObjectData.value) return

  const threadId = props.signal.threadId ?? (props.signal.status === 'block_hidden' || props.signal.status === 'block_reject' ? 'BLOCKED' : 'QUARANTINED')
  signalObjectLoading.value = true
  void api.getSignal(accountStore.accountId, threadId, props.signal.signalId).then((result) => {
    signalObjectLoading.value = false
    if (result.isOk()) {
      signalObjectData.value = result.value
    } else {
      signalObjectError.value = result.error.message
    }
  })
}

function viewOriginalEmail() {
  showOriginalModal.value = true
  originalError.value = null

  if (originalEmailSource.value) return

  if (!accountStore.accountId) return
  const threadId = props.signal.threadId ?? (props.signal.status === 'block_hidden' || props.signal.status === 'block_reject' ? 'BLOCKED' : 'QUARANTINED')
  originalLoading.value = true
  void api.getRawEmailForDisplay(accountStore.accountId, threadId, props.signal.signalId).then((result) => {
    originalLoading.value = false
    if (result.isOk()) {
      originalEmailSource.value = result.value
    } else {
      originalError.value = 'This email cannot be rendered at the moment.'
    }
  })
}

function copySignalObject() {
  if (!signalObjectJson.value) return
  void navigator.clipboard.writeText(signalObjectJson.value).then(() => {
    signalObjectCopied.value = true
    setTimeout(() => { signalObjectCopied.value = false }, 1500)
  })
}

function copyOriginalHtml() {
  if (!originalEmailSource.value) return
  void navigator.clipboard.writeText(originalEmailSource.value).then(() => {
    originalCopied.value = true
    setTimeout(() => { originalCopied.value = false }, 1500)
  })
}

// Downloads the TRUE original email (not the stripped display copy). Fetches its own bytes
// via ?type=original, independent of whether the view modal was opened. The display copy shown
// in the modal is deliberately NOT reused here — it has attachments stripped.
async function downloadOriginalEmail() {
  if (!accountStore.accountId || downloadPending.value) return
  downloadPending.value = true
  originalError.value = null
  const threadId = props.signal.threadId ?? (props.signal.status === 'block_hidden' || props.signal.status === 'block_reject' ? 'BLOCKED' : 'QUARANTINED')
  const result = await api.getOriginalEmailBlob(accountStore.accountId, threadId, props.signal.signalId)
  downloadPending.value = false
  if (result.isErr()) {
    originalError.value = 'The original email could not be downloaded at the moment.'
    return
  }
  const url = URL.createObjectURL(result.value)
  const a = document.createElement('a')
  a.href = url
  const filename = isEmailSignal(props.signal) && props.signal.data.subject
    ? props.signal.data.subject.replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 60) + '.eml'
    : `${props.signal.signalId}.eml`
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

const sentAt = computed(() => {
  if (!isInboundEmailSignal(props.signal)) return ''
  return new Date(props.signal.data.receivedAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
})

async function reprocessSignal() {
  if (!accountStore.accountId || reprocessing.value) return
  const threadId = props.signal.threadId ?? (props.signal.status === 'block_hidden' || props.signal.status === 'block_reject' ? 'BLOCKED' : 'QUARANTINED')
  reprocessing.value = true
  reprocessError.value = null

  const result = await api.reprocessSignal(accountStore.accountId, threadId, props.signal.signalId)

  if (result.isErr()) {
    reprocessing.value = false
    reprocessError.value = result.error.message
    return
  }

  const newSignal = result.value
  const originThreadId = props.signal.threadId
  recentActions.record({ signalId: newSignal.signalId, action: 'reprocessed' })

  // Whenever reprocessing moves the signal off its original thread, drop the stale
  // copy from that thread's cache so the old thread no longer shows it. Threads left
  // with no signals (null lastSignalAt) are hidden by the threads store itself.
  function detachFromOriginThread() {
    if (!originThreadId) return
    removeSignal(originThreadId, props.signal.signalId)
  }

  // Blocked / reported signals don't belong to any thread or quarantine screen the
  // admin can view — send them back to the inbox.
  if (newSignal.status === 'block_hidden' || newSignal.status === 'block_reject' || newSignal.status === 'report_violation') {
    detachFromOriginThread()
    reprocessing.value = false
    emit('reprocessed')
    void router.replace('/')
    return
  }

  // No thread means the signal landed in quarantine. Emit so the parent
  // refetches — navigation is unnecessary because the signalId never changes
  // during reprocess, and same-route pushes are no-ops in Vue Router.
  if (!newSignal.threadId) {
    detachFromOriginThread()
    reprocessing.value = false
    emit('reprocessed')
    return
  }

  if (newSignal.threadId !== originThreadId) {
    detachFromOriginThread()
    reprocessing.value = false
    emit('reprocessed')
    void router.replace(`/threads/${newSignal.threadId}`)
    return
  }

  reprocessing.value = false
  emit('reprocessed')
}

// Best-effort auto-height: works if the browser grants parent access to the
// srcdoc iframe's contentDocument (behaviour varies; fails silently if not).
// The sandbox intentionally omits allow-scripts and allow-same-origin, so this
// may always fall through to the CSS min-height — that is the safe fallback.
function fitHeight(e: Event) {
  const iframe = e.target as HTMLIFrameElement
  try {
    const h = iframe.contentDocument?.documentElement.scrollHeight
    if (h) iframe.style.height = `${h}px`
  } catch (e) {
    // Cross-origin sandbox blocked contentDocument access — keep CSS min-height.
    // This is expected often enough (by design) that it's logged locally only,
    // not through the app logger, to avoid spamming remote logs.
    // eslint-disable-next-line no-console
    console.debug('[EmailSignalCard] iframe auto-height skipped', e)
  }
}

// Wrap the raw email HTML so wide content reflows to the viewport instead of
import { wrapEmailHtml } from '@/lib/emailHtml'

const emailSrcDoc = computed(() => {
  if (!isEmailSignal(props.signal) || !props.signal.data.body) return ''
  return wrapEmailHtml(props.signal.data.body)
})

// --- Email body iframe ---
//
// The iframe is left to the browser's native touch handling: single-finger
// scrolling, link taps, and text selection all work because nothing sits on
// top of it. Pinch-to-zoom is the browser's native page zoom (the app viewport
// permits user scaling), so the email magnifies without any custom gesture
// layer. An earlier version wrapped the iframe in a transparent overlay to run
// a custom pinch/double-tap/swipe system, but that overlay swallowed every
// native touch — the source of the "can't scroll/tap/select" bug — and could
// not be made to pass single-finger touches through while still catching a
// pinch (touches starting inside a sandboxed iframe never reach the parent).
// The backend estimates the body's rendered height (the sandboxed iframe can't
// report its own). It is only a hint: the CSS min-height below stays as the floor,
// and a missing/invalid estimate falls back to the viewport-capped frame. The cap
// mirrors the backend's MAX_ESTIMATED_HEIGHT_PX so a bad value can't blow up the card.
//
// The estimate depends on the frame width (text wraps far more on a phone), so the
// backend sends one per CSS breakpoint. We measure the frame and use the estimate for
// the largest width that still fits it: a mismatch then errs toward spare space rather
// than a clipped email. Before the first measurement the narrowest (tallest) one is used.
const MAX_BODY_HEIGHT_PX = 30_000
const bodyContainer = ref<HTMLElement | null>(null)
const frameWidth = ref(0)
let frameObserver: ResizeObserver | undefined

watch(bodyContainer, (el) => {
  frameObserver?.disconnect()
  frameObserver = undefined
  if (!el) return
  frameWidth.value = el.clientWidth
  if (typeof ResizeObserver === 'undefined') return
  frameObserver = new ResizeObserver(() => {
    frameWidth.value = el.clientWidth
  })
  frameObserver.observe(el)
})
onBeforeUnmount(() => frameObserver?.disconnect())

const bodyHeightEstimate = computed(() => {
  if (!isInboundEmailSignal(props.signal)) return undefined
  const usable = (props.signal.data.bodyHeights ?? [])
    .filter((e) => Number.isFinite(e.width) && Number.isFinite(e.height) && e.width > 0 && e.height > 0)
    .sort((a, b) => a.width - b.width)
  if (usable.length === 0) return undefined
  const fitting = usable.filter((e) => e.width <= frameWidth.value)
  const pick = fitting[fitting.length - 1] ?? usable[0]!
  return Math.min(Math.round(pick.height), MAX_BODY_HEIGHT_PX)
})

const iframeStyle = computed(() => ({
  // Scales with viewport height (capped at 650px) instead of a fixed floor,
  // so the card doesn't dwarf small mobile viewports; dvh accounts for
  // mobile browser chrome that 100vh ignores.
  minHeight: 'min(650px, 60dvh)',
  // With an estimate the frame grows to fit the email and the page scrolls;
  // without one it is capped to the viewport and the email scrolls inside it.
  ...(bodyHeightEstimate.value !== undefined
    ? { height: `${bodyHeightEstimate.value}px` }
    : { maxHeight: 'calc(100dvh - 160px)' }),
  border: 'none',
  display: 'block',
}))
</script>

<template>
  <div class="signal-card rounded-lg border border-ctp-surface1 bg-ctp-mantle transition-colors hover:border-ctp-mauve/50">
    <!-- Card header -->
    <div class="signal-card__header flex items-start gap-3 px-4 py-3 sm:px-5 sm:py-4">
      <button
        class="min-w-0 flex-1 space-y-0.5 rounded-lg px-2 py-1.5 text-left transition-colors sm:space-y-1"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        <div v-if="subjectLine" class="mb-0.5 truncate text-sm font-semibold text-ctp-text sm:mb-1 sm:text-base">{{ subjectLine }}</div>
        <div class="flex items-center gap-2">
          <span class="text-sm"><span class="text-ctp-subtext0">From:</span> <span class="text-ctp-text font-medium">{{ fromName }}</span><span v-if="fromAddress" class="ml-1 text-ctp-subtext0">&lt;{{ fromAddress }}&gt;</span></span>
          <span
            v-if="hasSpamWarning"
            class="text-xs text-ctp-peach"
            title="Higher-than-normal spam score"
            >⚠ Possible spam</span
          >
          <RecentlyUpdatedBadge :signal-id="signal.signalId" />
        </div>
        <div
          v-if="replyToLabel"
          class="flex items-center gap-1 pl-4 text-xs text-ctp-peach"
          title="Sender Requires Alternative Reply To Address"
        >
          <svg class="inline h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 5 V10 a3 3 0 0 0 3 3 H18" />
            <path d="M15 9 l4 4 -4 4" />
          </svg>
          <span class="min-w-0 truncate">{{ replyToLabel }}</span>
        </div>
        <div v-if="isEmailSignal(signal) && signal.data.to.length > 0" class="text-xs">
          <span class="text-ctp-subtext0">To:</span> <span class="text-ctp-text">{{ signal.data.to.map((a) => a.name ?? a.address).join(', ') }}</span>
        </div>
        <div v-if="isEmailSignal(signal) && signal.data.cc.length > 0" class="text-xs">
          <span class="text-ctp-subtext0">CC:</span> <span class="text-ctp-text">{{ signal.data.cc.map((a) => a.name ?? a.address).join(', ') }}</span>
        </div>
        <div v-if="isBcc" class="text-xs font-medium text-ctp-red">
          ⚠ Alias in group DL or BCC
        </div>
        <div v-if="envelopeSender" class="flex items-center gap-1 text-xs text-ctp-subtext0" :title="`Envelope: ${envelopeSender}`"><svg class="inline h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg> 🛡 Secured by: {{ envelopeSender }}</div>
        <div v-if="attachmentCount > 0" class="text-xs text-ctp-subtext0" :title="`${attachmentCount} attachment${attachmentCount > 1 ? 's' : ''}`">📎 {{ attachmentCount }}</div>
        <div class="text-xs text-ctp-subtext0">{{ sentAt }}</div>
      </button>

      <!-- Overflow menu -->
      <OverflowMenu
        class="shrink-0 self-start"
        label="Signal actions"
        sheet-title="Signal actions"
      >
        <CopyMenuItem class="px-4" :value="signal.signalId" label="Signal ID" />
        <CopyMenuItem v-if="threadId" class="px-4" :value="threadId" label="Thread ID" />
        <button
          class="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ctp-subtext1 hover:bg-ctp-surface0 hover:text-ctp-text"
          role="menuitem"
          @click="viewSignalObject"
        >
          Show details
        </button>
        <button
          v-if="signalMatchedRules.length"
          class="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ctp-subtext1 hover:bg-ctp-surface0 hover:text-ctp-text"
          role="menuitem"
          @click="showMatchedRules"
        >
          Show matched rules
        </button>
        <button
          v-if="isAdminUser()"
          :disabled="reprocessing"
          class="flex w-full items-center gap-2 px-4 py-2 text-left text-sm text-ctp-subtext1 hover:bg-ctp-surface0 hover:text-ctp-text disabled:opacity-50"
          role="menuitem"
          @click="reprocessSignal"
        >
          {{ reprocessing ? 'Reprocessing…' : '[Admin] Reprocess' }}
        </button>
      </OverflowMenu>
    </div>

    <!-- Action bar — sits above the body so Reply stays reachable on long emails. Clicking
         anywhere on the bar toggles the body, same as the header (the header button is the
         keyboard/AT path, so the bar itself stays out of the tab order). -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions,vuejs-accessibility/click-events-have-key-events -->
    <div
      v-if="signal.type === 'email'"
      class="signal-card__actions flex cursor-pointer flex-wrap items-center justify-end gap-2 border-t border-ctp-surface0 px-4 py-2 transition-colors hover:bg-ctp-surface0/30 sm:px-5 sm:py-3"
      data-testid="email-action-bar"
      @click="expanded = !expanded"
    >
      <button
        class="flex items-center gap-1.5 rounded-lg border border-ctp-surface1 px-3 py-1.5 text-xs text-ctp-subtext1 hover:border-ctp-mauve hover:text-ctp-mauve"
        @click.stop="$emit('reply')"
      >
        <svg class="h-3.5 w-3.5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M6 3.5L1 8l5 4.5V9.5c4.5 0 7.5 1.5 9 4.5-.5-4.5-3-8-9-8V3.5z"/>
        </svg>
        Reply
      </button>
    </div>

    <!-- Email body -->
    <template v-if="expanded && signal.type === 'email'">
      <div class="signal-card__body border-t border-ctp-surface1">
        <div
          v-if="reprocessing"
          role="status"
          aria-label="Reprocessing email…"
          class="flex min-h-[min(650px,60dvh)] max-h-[calc(100dvh-160px)] flex-col items-center justify-center gap-3 bg-ctp-mantle text-ctp-subtext0"
        >
          <svg class="h-8 w-8 animate-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M21 12a9 9 0 1 1-6.219-8.56" stroke-linecap="round" />
          </svg>
          <span class="text-base font-medium">Reprocessing…</span>
        </div>
        <div
          v-else-if="reprocessError"
          role="alert"
          class="m-4 rounded-lg border border-ctp-red/30 bg-ctp-red/10 px-4 py-3 text-sm text-ctp-red"
        >
          Reprocessing failed: {{ reprocessError }}
        </div>
        <div v-else-if="signal.data.body">
          <!-- Native touch handling: no overlay sits on the iframe, so scroll,
               link taps, text selection and pinch-to-zoom all work directly. -->
          <div
            ref="bodyContainer"
            class="bg-white min-h-[min(650px,60dvh)]"
            :class="bodyHeightEstimate === undefined ? 'overflow-y-auto max-h-[calc(100dvh-160px)]' : ''"
            data-testid="email-body-container"
          >
            <!--
              SECURITY — the sandbox below renders UNTRUSTED email HTML. Do not
              add `allow-scripts` or `allow-same-origin` (enforced by
              EmailSignalCard.sandbox.test.ts). Why each is dangerous here:

              • allow-scripts — lets the email run arbitrary JS in the user's
                session. That alone is an XSS; combined with allow-same-origin it
                also lets the frame delete its own sandbox and fully escape.

              • allow-same-origin — makes this srcdoc frame share the app's
                origin instead of a unique opaque one. Two consequences:
                (1) our cookies are on this domain, and a same-origin frame is
                treated as SAME-SITE, so `SameSite=Lax/Strict` cookies would be
                attached to any request the email triggers (e.g. `<img src>`,
                CSS url()) — a credentialed CSRF vector, no JS required, and
                HttpOnly does not help (the browser still sends the cookie).
                Today the opaque origin is cross-site, so SameSite blocks this.
                (2) it grants the frame access to same-origin storage/DOM (only
                reachable via script, but it removes the second safety net).

              The one feature these would have bought — pinch-to-zoom scoped to
              just the email — is intentionally NOT worth this exposure. Pinch
              uses the browser's native page zoom instead. See PR #47 discussion.
            -->
            <iframe
              :srcdoc="emailSrcDoc"
              sandbox="allow-popups allow-popups-to-escape-sandbox"
              referrerpolicy="no-referrer"
              class="w-full"
              :style="iframeStyle"
              title="Email content"
              @load="fitHeight"
            />
          </div>
        </div>
        <div
          v-else-if="blockedWithheldBody"
          role="note"
          class="m-4 flex items-start gap-2.5 rounded-lg border border-ctp-peach/30 bg-ctp-peach/10 px-4 py-3 text-sm text-ctp-peach"
        >
          <svg class="mt-0.5 h-4 w-4 shrink-0" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M8 6v3m0 2.5h.007M6.7 1.94 1.2 11.5a1.5 1.5 0 0 0 1.3 2.25h11a1.5 1.5 0 0 0 1.3-2.25L9.3 1.94a1.5 1.5 0 0 0-2.6 0Z" />
          </svg>
          <span>The message body was not stored because this email was intentionally blocked. Only the sender, subject, and matched rules are kept for review.</span>
        </div>
        <p v-else class="px-4 py-3 text-sm text-ctp-subtext0">(No content)</p>

        <div v-if="attachments.length > 0" class="flex flex-wrap gap-2 border-t border-ctp-surface0 px-4 py-3 sm:gap-3 sm:px-5 sm:py-4">
          <template v-for="att in attachments" :key="att.url ?? att.filename">
            <button
              v-if="att.url"
              type="button"
              class="flex items-center gap-2 rounded-lg border border-ctp-surface1 px-3 py-1.5 text-xs text-ctp-text hover:border-ctp-mauve"
              @click="openAttachmentPreview(att)"
            >
              <span aria-hidden="true">{{ attachmentIcon(att.mimeType) }}</span>
              <span class="max-w-[180px] truncate" :title="att.filename">{{ att.filename }}</span>
              <span class="text-ctp-subtext0">{{ formatAttachmentSize(att.sizeBytes) }}</span>
            </button>
            <span
              v-else
              class="flex items-center gap-2 rounded-lg border border-dashed border-ctp-surface1 px-3 py-1.5 text-xs text-ctp-subtext0"
              :title="`${att.filename} — unavailable`"
            >
              <span aria-hidden="true">{{ attachmentIcon(att.mimeType) }}</span>
              <span class="max-w-[180px] truncate">{{ att.filename }}</span>
              <span>Unavailable</span>
            </span>
          </template>
        </div>
      </div>
    </template>
  </div>

  <!-- Signal details modal -->
  <Teleport to="body">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions,vuejs-accessibility/click-events-have-key-events -->
    <div v-if="showSignalObjectModal" class="fixed inset-0 z-[200] flex items-center justify-center bg-ctp-base/80 p-2 sm:p-4" @click.self="showSignalObjectModal = false">
      <div class="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-ctp-surface1 bg-ctp-mantle shadow-2xl">
        <div class="flex items-center justify-between border-b border-ctp-surface0 bg-ctp-mantle px-4 py-3">
          <h3 class="text-sm font-semibold text-ctp-text">Signal details</h3>
          <div class="flex items-center gap-2">
            <button
              v-if="hasOriginalEmail && isEmailSignal(signal)"
              class="rounded-md px-3 py-2 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-mauve"
              @click="showSignalObjectModal = false; viewOriginalEmail()"
            >
              View original email
            </button>
            <button
              v-if="signalObjectJson"
              class="rounded-md px-3 py-2 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-mauve"
              @click="copySignalObject"
            >
              {{ signalObjectCopied ? '✓ Copied' : 'Copy' }}
            </button>
            <button class="rounded-md px-3 py-2 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-text" @click="showSignalObjectModal = false">
              Close
            </button>
          </div>
        </div>
        <div v-if="signalObjectLoading" class="flex items-center justify-center p-8">
          <span class="text-sm text-ctp-subtext0">Loading…</span>
        </div>
        <div v-else-if="signalObjectError" class="p-4">
          <span class="text-sm text-ctp-red">{{ signalObjectError }}</span>
        </div>
        <div v-else class="overflow-auto p-4">
          <JsonView :data="signalObjectData" />
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Original email modal — raw source from S3 -->
  <Teleport to="body">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions,vuejs-accessibility/click-events-have-key-events -->
    <div v-if="showOriginalModal" class="fixed inset-0 z-[200] flex items-center justify-center bg-ctp-base/80" @click.self="showOriginalModal = false">
      <div class="relative max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-xl border border-ctp-surface1 bg-ctp-mantle shadow-2xl">
        <div class="flex items-center justify-between border-b border-ctp-surface0 bg-ctp-mantle px-4 py-3">
          <h3 class="text-sm font-semibold text-ctp-text">Original email source</h3>
          <div class="flex items-center gap-2">
            <button
              v-if="originalEmailSource"
              class="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-mauve"
              title="Copy source to clipboard"
              @click="copyOriginalHtml"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </svg>
              {{ originalCopied ? 'Copied' : 'Copy' }}
            </button>
            <button
              class="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-mauve disabled:opacity-50"
              title="Download the original email as a .eml file"
              :disabled="downloadPending"
              @click="downloadOriginalEmail"
            >
              <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              {{ downloadPending ? 'Downloading…' : 'Download' }}
            </button>
            <button
              class="rounded-md px-2.5 py-1.5 text-xs text-ctp-subtext0 hover:bg-ctp-surface0 hover:text-ctp-text"
              @click="showOriginalModal = false"
            >
              Close
            </button>
          </div>
        </div>
        <div v-if="originalLoading" class="flex items-center justify-center p-8">
          <span class="text-sm text-ctp-subtext0">Loading…</span>
        </div>
        <div v-else-if="originalError" class="p-4">
          <span class="text-sm text-ctp-red">{{ originalError }}</span>
        </div>
        <pre v-else class="max-h-[80vh] overflow-auto p-4 font-mono text-xs text-ctp-text break-all whitespace-pre-wrap">{{ originalEmailDisplay }}</pre>
      </div>
    </div>
  </Teleport>

  <!-- Matched rules modal -->
  <Teleport to="body">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions,vuejs-accessibility/click-events-have-key-events -->
    <div v-if="showMatchedRulesModal" class="fixed inset-0 z-[200] flex items-center justify-center bg-ctp-base/80" @click.self="showMatchedRulesModal = false">
      <div class="relative max-h-[80vh] w-full max-w-lg overflow-auto rounded-xl border border-ctp-surface1 bg-ctp-mantle p-4 shadow-2xl">
        <div class="mb-3 flex items-center justify-between">
          <h3 class="text-sm font-semibold text-ctp-text">Matched rules</h3>
          <button class="text-xs text-ctp-subtext0 hover:text-ctp-text" @click="showMatchedRulesModal = false">Close</button>
        </div>
        <div class="divide-y divide-ctp-surface0">
          <div v-for="matched in signalMatchedRules" :key="matched.ruleId" class="py-3">
            <div class="flex flex-wrap items-center gap-2">
              <span class="text-sm font-medium text-ctp-text">
                {{ matched.text ?? ruleFor(matched.ruleId)?.name ?? matched.ruleId }}
              </span>
              <ActionBadge v-for="action in matched.actions" :key="action.type" :type="action.type" />
            </div>
            <div v-if="matched.labelsAdded.length" class="mt-1.5 flex flex-wrap gap-1">
              <span
                v-for="label in matched.labelsAdded"
                :key="label"
                class="rounded bg-ctp-surface1 px-1.5 py-0.5 text-xs text-ctp-subtext1"
              >
                {{ label }}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </Teleport>

  <!-- Attachment preview modal -->
  <Teleport to="body">
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions,vuejs-accessibility/click-events-have-key-events -->
    <div v-if="previewAttachment" class="fixed inset-0 z-[200] flex items-center justify-center bg-ctp-base/80" @click.self="previewAttachment = null">
      <div class="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-ctp-surface1 bg-ctp-mantle shadow-2xl">
        <div class="flex items-center justify-between border-b border-ctp-surface0 bg-ctp-mantle px-4 py-3">
          <h3 class="truncate text-sm font-semibold text-ctp-text" :title="previewAttachment.filename">
            {{ attachmentIcon(previewAttachment.mimeType) }} {{ previewAttachment.filename }}
          </h3>
          <div class="flex shrink-0 items-center gap-3">
            <a
              :href="previewAttachment.url"
              :download="previewAttachment.filename"
              class="rounded-lg bg-ctp-mauve px-3 py-1.5 text-xs font-medium text-ctp-base hover:opacity-90"
            >
              Download
            </a>
            <button class="text-xs text-ctp-subtext0 hover:text-ctp-text" @click="previewAttachment = null">Close</button>
          </div>
        </div>
        <div class="flex-1 overflow-auto bg-ctp-crust">
          <img
            v-if="previewKind === 'image'"
            :src="previewAttachment.url"
            :alt="previewAttachment.filename"
            class="mx-auto max-h-[80vh] max-w-full object-contain"
          />
          <object
            v-else-if="previewKind === 'pdf'"
            :data="previewAttachment.url"
            type="application/pdf"
            :title="previewAttachment.filename"
            class="h-[80vh] w-full"
          >
            <!-- Shown when the browser cannot render the PDF inline (no plugin, blocked, or a
                 still-mislabeled object) — a blank frame would otherwise look like a broken app. -->
            <div class="flex h-[40vh] flex-col items-center justify-center gap-2 text-center text-sm text-ctp-subtext0">
              <span class="text-4xl" aria-hidden="true">📄</span>
              <p>This PDF can't be previewed here.</p>
              <p>{{ formatAttachmentSize(previewAttachment.sizeBytes) }} — use Download to open it.</p>
            </div>
          </object>
          <div v-else class="flex h-[40vh] flex-col items-center justify-center gap-2 text-center text-sm text-ctp-subtext0">
            <span class="text-4xl" aria-hidden="true">{{ attachmentIcon(previewAttachment.mimeType) }}</span>
            <p>No preview available for this file type.</p>
            <p>{{ formatAttachmentSize(previewAttachment.sizeBytes) }} — use Download to save it.</p>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>
