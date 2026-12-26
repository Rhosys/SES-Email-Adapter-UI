<script setup lang="ts">
import { computed, ref } from 'vue'
import { marked } from 'marked'
import type { CalendarEventSignal } from '@/types/server'
import { useAccountStore } from '@/stores/account'
import { api } from '@/lib/api'
import AsyncButton from '@/components/ui/AsyncButton.vue'
import RecentlyUpdatedBadge from '@/components/RecentlyUpdatedBadge.vue'
import { useRecentActionsStore } from '@/stores/recentActions'

type RsvpResponse = 'accepted' | 'declined' | 'tentative'

const props = defineProps<{ signal: CalendarEventSignal }>()

const emit = defineEmits<{
  'propose-alternative-time': [{ organizer: string; organizerName?: string; title: string; startTime: string; endTime?: string }]
}>()

const accountStore = useAccountStore()
const recentActions = useRecentActionsStore()
const error = ref<string | null>(null)
// Seed from the server-reported prior RSVP (recorded via the dashboard OR a native calendar
// reply), so a prior response shows on load — not only after a local click this session.
const rsvpStatus = ref<RsvpResponse | null>(props.signal.data.rsvpResponse?.decision ?? null)
const showChangeRsvpMenu = ref(false)

const formattedStart = computed(() =>
  new Date(props.signal.data.startTime).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }),
)

const formattedEnd = computed(() => {
  if (!props.signal.data.endTime) return null
  return new Date(props.signal.data.endTime).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  })
})

const isCancelled = computed(() => Boolean(props.signal.data.cancelledAt))

// Organizers such as Meetup write markdown into the plain-text DESCRIPTION; markdown reads as plain
// text too, so every description is rendered as markdown, keeping single line breaks. An HTML
// description the organizer sent (STYLED-DESCRIPTION / X-ALT-DESC) is shown instead when present.
const descriptionDocument = computed(() => {
  const { description, descriptionHtml } = props.signal.data
  const content = descriptionHtml ?? (description ? (marked.parse(description, { breaks: true, async: false }) as string) : '')
  if (!content) return ''
  return `<!doctype html><html><head><meta charset="utf-8"><style>
    body { margin:0; font-family: ui-sans-serif, system-ui, sans-serif; font-size:12px; line-height:1.5; color:#a6adc8; background:transparent; }
    a { color:#89b4fa; }
  </style></head><body>${content}</body></html>`
})

// The server decides RSVP eligibility (scheduling REQUEST with an organizer, not cancelled) and
// exposes it as rsvpable. The card never infers it from the signal type.
const isRsvpable = computed(() => props.signal.data.rsvpable === true)

const previousValues = computed(() => props.signal.data.previousValues)

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

function rsvpAction(response: RsvpResponse) {
  return async () => {
    if (!accountStore.accountId) return
    error.value = null
    const result = await api.rsvpSignal(accountStore.accountId, props.signal.threadId!, props.signal.signalId, response)
    if (result.isOk()) {
      recentActions.record({ signalId: props.signal.signalId, action: 'rsvp', response })
      rsvpStatus.value = response
      showChangeRsvpMenu.value = false
    } else {
      error.value = result.error.message
      throw new Error(result.error.message)
    }
  }
}

function proposeAlternativeTime() {
  showChangeRsvpMenu.value = false
  emit('propose-alternative-time', {
    organizer: props.signal.data.organizer,
    organizerName: props.signal.data.organizerName,
    title: props.signal.data.title,
    startTime: props.signal.data.startTime,
    endTime: props.signal.data.endTime,
  })
}
</script>

<template>
  <div class="rounded-lg border border-ctp-surface1 bg-ctp-mantle p-4">
    <div class="mb-2 flex items-center gap-2">
      <svg class="h-4 w-4 text-ctp-blue" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
        <path d="M4 0v1H2a2 2 0 00-2 2v11a2 2 0 002 2h12a2 2 0 002-2V3a2 2 0 00-2-2h-2V0h-1v1H5V0H4zm-2 5h12v9H2V5z"/>
      </svg>
      <span
        v-if="rsvpStatus === 'accepted' && !isCancelled"
        data-testid="rsvp-accepted-badge"
        class="shrink-0 rounded-full bg-ctp-green/15 px-2 py-0.5 text-xs font-semibold text-ctp-green"
      >Accepted</span>
      <span class="text-sm font-medium text-ctp-text" :class="{ 'line-through text-ctp-subtext0': isCancelled }">{{ signal.data.title }}</span>
      <span
        v-if="isCancelled"
        class="rounded-full bg-ctp-red/15 px-2 py-0.5 text-xs font-semibold uppercase tracking-wide text-ctp-red"
      >
        Cancelled
      </span>
      <RecentlyUpdatedBadge :signal-id="signal.signalId" />
    </div>

    <div class="mb-3 space-y-1 text-sm text-ctp-subtext1">
      <p>
        <span class="text-ctp-subtext0">When:</span>
        <template v-if="previousValues?.startTime">
          <span class="text-xs text-ctp-subtext0 line-through">{{ formatDateTime(previousValues.startTime) }}</span>
          <span class="mx-1 text-ctp-peach">→</span>
        </template>
        <span :class="{ 'line-through text-ctp-subtext0': isCancelled }">
          {{ formattedStart }}
          <template v-if="formattedEnd"> — {{ formattedEnd }}</template>
        </span>
      </p>
      <p v-if="signal.data.location">
        <span class="text-ctp-subtext0">Where:</span>
        <template v-if="previousValues?.location">
          <span class="text-xs text-ctp-subtext0 line-through">{{ previousValues.location }}</span>
          <span class="mx-1 text-ctp-peach">→</span>
        </template>
        <span :class="{ 'line-through text-ctp-subtext0': isCancelled }">{{ signal.data.location }}</span>
      </p>
      <p>
        <span class="text-ctp-subtext0">Organizer:</span> {{ signal.data.organizer || signal.data.organizerName }}
      </p>
      <!-- Organizer-written content: sandboxed without allow-scripts, like the draft preview. -->
      <iframe
        v-if="descriptionDocument"
        :srcdoc="descriptionDocument"
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        class="h-48 w-full rounded border border-ctp-surface1"
        style="border: none"
        title="Event description"
      />
      <p v-if="previousValues" class="text-xs text-ctp-peach">
        This event was updated{{ ' ' }}{{ formatDateTime(previousValues.changedAt) }}.
      </p>
      <a
        v-if="signal.data.url"
        :href="signal.data.url"
        target="_blank"
        rel="noopener noreferrer"
        class="mt-2 inline-flex items-center gap-1 text-xs text-ctp-blue hover:underline"
      >
        View in calendar ↗
      </a>
    </div>

    <!-- Attendees -->
    <div v-if="signal.data.attendees.length > 0" class="mb-3">
      <p class="mb-1 text-xs text-ctp-subtext0">Attendees:</p>
      <div class="flex flex-wrap gap-1">
        <span
          v-for="attendee in signal.data.attendees"
          :key="attendee.address"
          class="rounded-full bg-ctp-surface1 px-2 py-0.5 text-xs text-ctp-subtext1"
          :title="attendee.address"
        >
          {{ attendee.name || attendee.address }}
          <span v-if="attendee.optional" class="text-ctp-subtext0">(optional)</span>
        </span>
      </div>
    </div>

    <!-- Cancelled: no RSVP is possible, just inform. -->
    <div v-if="isCancelled" class="border-t border-ctp-surface1 pt-3">
      <p class="text-xs font-medium text-ctp-red">This event was cancelled by the organizer.</p>
    </div>
    <!-- RSVP -->
    <div v-else-if="rsvpStatus" class="relative border-t border-ctp-surface1 pt-3">
      <p v-if="error" class="mb-2 text-xs text-ctp-red">{{ error }}</p>
      <div class="flex items-center justify-between gap-2">
        <p class="text-xs text-ctp-subtext1">
          You {{ rsvpStatus === 'accepted' ? 'accepted' : rsvpStatus === 'declined' ? 'declined' : 'tentatively accepted' }} this event.
        </p>
        <button
          v-if="isRsvpable"
          type="button"
          class="rounded-md border border-ctp-surface2 px-2 py-1 text-xs font-medium text-ctp-subtext1 hover:bg-ctp-surface0"
          @click="showChangeRsvpMenu = !showChangeRsvpMenu"
        >
          Change RSVP
        </button>
      </div>

      <div
        v-if="showChangeRsvpMenu"
        class="absolute right-0 top-full z-20 mt-1 w-56 rounded-md border border-ctp-surface1 bg-ctp-mantle p-2 shadow-lg"
      >
        <p class="mb-2 px-1 text-xs text-ctp-subtext0">Change your response</p>
        <div class="flex flex-col gap-1">
          <AsyncButton
            v-if="rsvpStatus !== 'accepted'"
            :action="rsvpAction('accepted')"
            class="w-full rounded-md px-2 py-1.5 text-left text-sm text-ctp-green hover:bg-ctp-green/10"
          >
            Accept
          </AsyncButton>
          <AsyncButton
            v-if="rsvpStatus !== 'tentative'"
            :action="rsvpAction('tentative')"
            class="w-full rounded-md px-2 py-1.5 text-left text-sm text-ctp-peach hover:bg-ctp-peach/10"
          >
            Tentative
          </AsyncButton>
          <AsyncButton
            v-if="rsvpStatus !== 'declined'"
            :action="rsvpAction('declined')"
            class="w-full rounded-md px-2 py-1.5 text-left text-sm text-ctp-red hover:bg-ctp-red/10"
          >
            Decline
          </AsyncButton>
          <button
            type="button"
            class="w-full rounded-md px-2 py-1.5 text-left text-sm text-ctp-blue hover:bg-ctp-blue/10"
            @click="proposeAlternativeTime"
          >
            Suggest a different time…
          </button>
        </div>
      </div>
    </div>
    <!-- RSVP buttons only when the server says this event is answerable. -->
    <div v-else-if="isRsvpable" class="border-t border-ctp-surface1 pt-3">
      <p v-if="error" class="mb-2 text-xs text-ctp-red">{{ error }}</p>
      <div class="flex items-center gap-2">
        <AsyncButton
          :action="rsvpAction('accepted')"
          class="rounded-md border border-ctp-green bg-ctp-green/10 px-3 py-1.5 text-sm font-medium text-ctp-green hover:bg-ctp-green hover:text-ctp-base"
        >
          Accept
        </AsyncButton>
        <AsyncButton
          :action="rsvpAction('tentative')"
          class="rounded-md border border-ctp-peach bg-ctp-peach/10 px-3 py-1.5 text-sm font-medium text-ctp-peach hover:bg-ctp-peach hover:text-ctp-base"
        >
          Tentative
        </AsyncButton>
        <AsyncButton
          :action="rsvpAction('declined')"
          class="rounded-md border border-ctp-red bg-ctp-red/10 px-3 py-1.5 text-sm font-medium text-ctp-red hover:bg-ctp-red hover:text-ctp-base"
        >
          Decline
        </AsyncButton>
      </div>
    </div>

  </div>
</template>
