<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { RefreshCw } from 'lucide-vue-next'
import { useQuarantineQuery } from '@/composables/useQuarantineQueries'

const props = defineProps<{ tab: 'active' | 'archived' | 'all'; refreshing?: boolean; lastRefreshedAt?: string | null }>()
defineEmits<{ refresh: [] }>()

const { quarantineVisible } = useQuarantineQuery(() => ({
  sender: '',
  after: '',
  before: '',
}))

const messages = {
  active: {
    primary: 'Nothing here. Suspicious.',
    secondary:
      'Either the internet has dried up or your filters are doing an excellent job. New emails will appear here the moment they arrive.',
  },
  archived: {
    primary: 'Archive is empty',
    secondary:
      'You have not banished anything here yet. Conversations you archive leave your inbox but live on \u2014 like exes on social media.',
  },
  all: {
    primary: 'Zero emails. Total silence.',
    secondary:
      'Not a single electron has graced this inbox. Send yourself something \u2014 we will not judge.',
  },
}

const refreshingMessage = {
  primary: 'Checking for new mail\u2026',
  secondary: 'Hang tight while we look for anything new. Emails will show up here as soon as we find them.',
}

const message = computed(() => (props.refreshing ? refreshingMessage : messages[props.tab]))
</script>

<template>
  <div class="py-20 text-center">
    <p class="text-base font-medium text-ctp-text">{{ message.primary }}</p>
    <p class="mx-auto mt-2 max-w-sm text-sm text-ctp-subtext0">{{ message.secondary }}</p>

    <RouterLink
      v-if="tab === 'active' && quarantineVisible.length > 0"
      :to="{ name: 'quarantine' }"
      class="mx-auto mt-4 inline-flex items-center gap-1.5 rounded-full border border-ctp-peach/40 bg-ctp-peach/10 px-3 py-1.5 text-sm text-ctp-peach transition-colors hover:bg-ctp-peach/20"
    >
      {{ quarantineVisible.length }} email{{ quarantineVisible.length === 1 ? '' : 's' }} waiting for your
      review in quarantine →
    </RouterLink>

    <div v-else-if="tab === 'active'" class="mt-4 flex flex-col items-center gap-1.5">
      <button
        :disabled="refreshing"
        class="inline-flex items-center gap-1.5 rounded-full border border-ctp-surface1 px-3 py-1.5 text-sm text-ctp-subtext1 transition-colors hover:border-ctp-blue hover:text-ctp-blue disabled:opacity-50"
        @click="$emit('refresh')"
      >
        <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': refreshing }" aria-hidden="true" />
        Check for new mail
      </button>
      <span v-if="lastRefreshedAt" class="text-xs text-ctp-subtext0">Last checked: {{ lastRefreshedAt }}</span>
    </div>
  </div>
</template>
