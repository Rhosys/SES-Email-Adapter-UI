<script setup lang="ts">
import { ref, onMounted, onUnmounted } from 'vue'
import { useToast, type ToastItem } from '@/composables/useToast'

const { toasts, undo, dismiss } = useToast()

// Tick every 250 ms to keep the ring and countdown text live.
const _tick = ref(0)
let tickInterval: ReturnType<typeof setInterval> | null = null
onMounted(() => { tickInterval = setInterval(() => { _tick.value++ }, 250) })
onUnmounted(() => { if (tickInterval) clearInterval(tickInterval) })

const R = 30
const CIRCUM = 2 * Math.PI * R  // ≈ 188.5

function remaining(toast: ToastItem): number {
  void _tick.value  // reactive dependency
  return Math.max(0, toast.undoMs - (Date.now() - toast.startedAt))
}

function fraction(toast: ToastItem): number {
  return remaining(toast) / toast.undoMs
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return '0s'
  const s = Math.ceil(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}
</script>

<template>
  <Teleport to="body">
    <div
      class="pointer-events-none fixed bottom-3 right-3 z-[200] flex flex-col gap-3 sm:bottom-6 sm:right-6"
      role="region"
      aria-live="polite"
      aria-atomic="false"
      aria-label="Action notifications"
    >
      <TransitionGroup name="toast">
        <template v-for="toast in toasts" :key="toast.id">
        <!-- Compact, non-interactive confirmation (e.g. "Copied to clipboard") -->
        <div
          v-if="toast.type === 'info'"
          role="status"
          class="pointer-events-auto flex items-center gap-2 rounded-full border border-ctp-surface1 bg-ctp-mantle px-4 py-2.5 text-sm text-ctp-text shadow-2xl"
        >
          <svg v-if="toast.tone === 'error'" class="h-4 w-4 shrink-0 text-ctp-red" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18" />
            <line x1="6" y1="6" x2="18" y2="18" />
          </svg>
          <svg v-else class="h-4 w-4 shrink-0 text-ctp-green" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          {{ toast.message }}
        </div>

        <div
          v-else
          role="status"
          class="pointer-events-auto flex w-[48rem] max-w-[calc(100vw-1.5rem)] items-center gap-3 rounded-3xl border border-ctp-surface1 bg-ctp-mantle p-4 shadow-2xl sm:max-w-[calc(100vw-3rem)] sm:gap-5 sm:px-8 sm:py-7"
        >
          <!-- Countdown ring -->
          <div class="shrink-0">
            <svg
              class="h-10 w-10 sm:h-[72px] sm:w-[72px]"
              viewBox="0 0 72 72"
              aria-hidden="true"
              overflow="visible"
            >
              <!-- Track -->
              <circle
                cx="36"
                cy="36"
                :r="R"
                fill="none"
                stroke-width="5"
                style="stroke: var(--color-ctp-surface1)"
              />
              <!-- Draining indicator -->
              <circle
                cx="36"
                cy="36"
                :r="R"
                fill="none"
                stroke-width="5"
                stroke-linecap="round"
                :stroke-dasharray="CIRCUM"
                :stroke-dashoffset="CIRCUM * (1 - fraction(toast))"
                style="
                  stroke: var(--color-ctp-mauve);
                  transform: rotate(-90deg);
                  transform-origin: 36px 36px;
                  transition: stroke-dashoffset 0.25s linear;
                "
              />
              <!-- Countdown text -->
              <text
                x="36"
                y="36"
                text-anchor="middle"
                dominant-baseline="central"
                :font-size="remaining(toast) >= 60_000 ? 10 : 13"
                font-family="ui-monospace, monospace"
                style="fill: var(--color-ctp-subtext0)"
              >
                {{ formatRemaining(remaining(toast)) }}
              </text>
            </svg>
          </div>

          <!-- Message -->
          <div class="min-w-0 flex-1">
            <p class="text-base font-semibold text-ctp-text sm:text-xl">{{ toast.message }}</p>
            <p v-if="toast.submessage" class="mt-1 truncate text-sm text-ctp-subtext0 sm:text-base">
              {{ toast.submessage }}
            </p>
          </div>

          <!-- Actions -->
          <div class="flex shrink-0 items-center gap-1 sm:gap-3">
            <button
              class="rounded-xl bg-ctp-mauve px-4 py-2 text-base font-semibold text-ctp-base transition-opacity hover:opacity-90 active:scale-95 sm:px-6 sm:py-3 sm:text-lg"
              @click="undo(toast.id)"
            >
              {{ toast.undoLabel }}
            </button>
            <!-- ✕ only on undo-type toasts; deferred toasts commit on dismiss so we omit it -->
            <button
              v-if="toast.type === 'undo'"
              class="flex h-8 w-8 items-center justify-center rounded-xl text-ctp-subtext0 transition-colors hover:bg-ctp-surface0 hover:text-ctp-text sm:h-10 sm:w-10"
              aria-label="Dismiss"
              @click="dismiss(toast.id)"
            >
              <svg class="h-5 w-5" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                <path d="M2.146 2.854a.5.5 0 11.708-.708L8 7.293l5.146-5.147a.5.5 0 01.708.708L8.707 8l5.147 5.146a.5.5 0 01-.708.708L8 8.707l-5.146 5.147a.5.5 0 01-.708-.708L7.293 8 2.146 2.854z"/>
              </svg>
            </button>
          </div>
        </div>
        </template>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
.toast-enter-active {
  transition: all 280ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
.toast-leave-active {
  transition: all 200ms ease;
}
.toast-enter-from {
  opacity: 0;
  transform: translateY(16px) scale(0.95);
}
.toast-leave-to {
  opacity: 0;
  transform: translateY(8px) scale(0.97);
}
</style>
