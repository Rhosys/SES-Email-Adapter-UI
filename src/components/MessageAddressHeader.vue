<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import SenderInfoPopup from '@/components/SenderInfoPopup.vue'

// The "From:" / "Alias:" lines shown at the top of every message detail view.
// One component so label spacing and click behaviour are identical everywhere.
// Labels and values are laid out with flex gaps, never template whitespace,
// which Vue's compiler strips between elements on separate lines.
const props = defineProps<{
  senderAddress?: string
  senderName?: string
  aliasAddress?: string
}>()

const accountStore = useAccountStore()
const open = ref<'sender' | 'alias' | null>(null)
const rootRef = ref<HTMLElement | null>(null)

function toggle(which: 'sender' | 'alias') {
  open.value = open.value === which ? null : which
}

function onDocumentClick(e: MouseEvent) {
  if (rootRef.value && !rootRef.value.contains(e.target as Node)) open.value = null
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onUnmounted(() => document.removeEventListener('click', onDocumentClick))

const canConfigure = () => !!(accountStore.accountId && props.senderAddress && props.aliasAddress)
</script>

<template>
  <div ref="rootRef" class="text-sm text-ctp-subtext1">
    <div v-if="senderAddress" class="relative mt-1 flex flex-wrap items-baseline gap-x-1.5" data-testid="from-line">
      <span class="text-ctp-overlay1">From:</span>
      <button
        type="button"
        class="flex cursor-pointer flex-wrap items-baseline gap-x-1.5 text-left hover:text-ctp-mauve hover:underline"
        data-testid="sender-button"
        @click="toggle('sender')"
      >
        <span v-if="senderName" class="font-medium text-ctp-text">{{ senderName }}</span>
        <span>{{ senderName ? `<${senderAddress}>` : senderAddress }}</span>
      </button>
      <div v-if="open === 'sender' && canConfigure()" class="absolute left-0 top-full z-20 mt-1">
        <SenderInfoPopup :sender-address="senderAddress" :alias-address="aliasAddress!" :account-id="accountStore.accountId!" />
      </div>
    </div>
    <div v-if="aliasAddress" class="relative mt-1 flex flex-wrap items-baseline gap-x-1.5" data-testid="alias-line">
      <span class="text-ctp-overlay1">Alias:</span>
      <button
        type="button"
        class="cursor-pointer text-ctp-sapphire hover:underline"
        data-testid="alias-button"
        @click="toggle('alias')"
      >{{ aliasAddress }}</button>
      <div v-if="open === 'alias' && canConfigure()" class="absolute left-0 top-full z-20 mt-1">
        <SenderInfoPopup :sender-address="senderAddress!" :alias-address="aliasAddress" :account-id="accountStore.accountId!" />
      </div>
    </div>
  </div>
</template>
