import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { ok, err } from 'neverthrow'
import { createRouter, createMemoryHistory } from 'vue-router'
import ThreadDetailView from '@/views/ThreadDetailView.vue'
import { useAccountStore } from '@/stores/account'
import { useToast } from '@/composables/useToast'
import type { Thread, Signal } from '@/types/server'
import type { ApiError } from '@/lib/api'

Element.prototype.scrollIntoView = vi.fn()

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    api: {
      getThread: vi.fn(),
      listSignals: vi.fn(),
      patchThread: vi.fn(),
      listAccounts: vi.fn(),
      createDraftSignal: vi.fn(),
      sendSignal: vi.fn(),
      rsvpSignal: vi.fn(),
      deleteDraftSignal: vi.fn(),
      updateDraftSignal: vi.fn(),
      listDomains: vi.fn(),
      listAliases: vi.fn(),
      listExternalExchanges: vi.fn(),
      listResourcesByThread: vi.fn(),
      patchResource: vi.fn(),
      unsubscribeThread: vi.fn(),
    },
  }
})

import { api } from '@/lib/api'

function makeThread(overrides: Partial<Thread> = {}): Thread {
  return {
    threadId: 'thread_1',
    workflow: 'conversation',
    labels: [],
    status: 'active',
    summary: 'Test thread',
    sender: { address: 'sender@example.com' },
    lastSignalAt: '2025-06-01T00:00:00Z',
    createdAt: '2025-06-01T00:00:00Z',
    updatedAt: '2025-06-01T00:00:00Z',
    ...overrides,
  }
}

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/threads/:id', component: ThreadDetailView },
      { path: '/', component: { template: '<div />' } },
      { path: '/settings/email-forwarding', component: { template: '<div />' } },
    ],
  })
}

let pinia: ReturnType<typeof createPinia>

async function mountView(thread: Thread, signals: Signal[] = []) {
  vi.mocked(api.getThread).mockResolvedValue(ok(thread))
  vi.mocked(api.listSignals).mockResolvedValue(ok({ signals, pagination: { cursor: null } }))
  vi.mocked(api.listResourcesByThread).mockResolvedValue(ok({ resources: [], pagination: { cursor: null } }))

  const router = makeRouter()
  await router.push(`/threads/${thread.threadId}`)
  await router.isReady()

  const wrapper = mount(ThreadDetailView, {
    global: { plugins: [pinia, router] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}


function setupAccount() {
  pinia = createPinia()
  setActivePinia(pinia)
  vi.clearAllMocks()
  const accountStore = useAccountStore()
  accountStore.account = {
    accountId: 'acc_1',
    name: 'Test',
    filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
  }
  vi.mocked(api.listAccounts).mockResolvedValue(ok([accountStore.account]))
  useToast().toasts.value = []
}

const findButton = (wrapper: Awaited<ReturnType<typeof mountView>>, text: string) =>
  wrapper.findAll('button').find((b) => b.text().includes(text))

async function openThreadMenu(wrapper: Awaited<ReturnType<typeof mountView>>) {
  await wrapper.find('[aria-label="More actions"]').trigger('click')
}

describe('ThreadDetailView — saving a thread permanently', () => {
  beforeEach(setupAccount)

  describe('an unsaved thread', () => {
    it('shows its expiry and no Saved badge', async () => {
      const wrapper = await mountView(makeThread({ retentionDuration: 'P1Y', createdAt: new Date().toISOString() }))

      expect(wrapper.text()).toContain('Available until')
      expect(findButton(wrapper, 'Saved')).toBeUndefined()
    })

    it('offers "Save thread permanently" in the overflow menu, which saves without asking', async () => {
      const wrapper = await mountView(makeThread({ retentionDuration: 'P1Y' }))
      vi.mocked(api.patchThread).mockResolvedValue(ok(makeThread({ saved: true })))

      await openThreadMenu(wrapper)
      await findButton(wrapper, 'Save thread permanently')!.trigger('click')
      await flushPromises()

      expect(api.patchThread).toHaveBeenCalledWith('acc_1', 'thread_1', { saved: true })
      expect(document.body.querySelector('[role="alertdialog"]')).toBeNull()
    })

    it('swaps to the Saved badge and drops the expiry as soon as it is saved', async () => {
      const wrapper = await mountView(makeThread({ retentionDuration: 'P1Y', createdAt: new Date().toISOString() }))
      vi.mocked(api.patchThread).mockResolvedValue(ok(makeThread({ saved: true })))

      await openThreadMenu(wrapper)
      await findButton(wrapper, 'Save thread permanently')!.trigger('click')
      await flushPromises()

      expect(findButton(wrapper, 'Saved')).toBeDefined()
      expect(wrapper.text()).not.toContain('Available until')
    })

    it('rolls back and tells the user when saving fails', async () => {
      const wrapper = await mountView(makeThread({ retentionDuration: 'P1Y' }))
      vi.mocked(api.patchThread).mockResolvedValue(err({ kind: 'http', status: 500, message: 'boom' } as ApiError))

      await openThreadMenu(wrapper)
      await findButton(wrapper, 'Save thread permanently')!.trigger('click')
      await flushPromises()

      expect(findButton(wrapper, 'Saved')).toBeUndefined()
      expect(useToast().toasts.value.map((t) => t.message).join(' ')).toContain('Could not save this thread')
    })
  })

  describe('a saved thread', () => {
    const saved = () => makeThread({ saved: true })

    it('shows the Saved badge and neither an expiry nor a retention warning', async () => {
      const wrapper = await mountView(saved())

      expect(findButton(wrapper, 'Saved')).toBeDefined()
      expect(wrapper.text()).not.toContain('Available until')
      expect(wrapper.text()).not.toContain('will be deleted in')
    })

    it('does not offer "Save thread permanently" again', async () => {
      const wrapper = await mountView(saved())

      await openThreadMenu(wrapper)

      expect(findButton(wrapper, 'Save thread permanently')).toBeUndefined()
    })

    it('asks before it stops saving when the badge is clicked', async () => {
      const wrapper = await mountView(saved())

      await findButton(wrapper, 'Saved')!.trigger('click')
      await flushPromises()

      const dialog = document.body.querySelector('[role="alertdialog"]')!
      expect(dialog.textContent).toContain('Stop saving this thread?')
      expect(dialog.textContent).toContain('deleted automatically when its retention period expires')
      expect(api.patchThread).not.toHaveBeenCalled()
    })

    it('keeps the thread saved when the user cancels', async () => {
      const wrapper = await mountView(saved())

      await findButton(wrapper, 'Saved')!.trigger('click')
      await flushPromises()
      const cancel = [...document.body.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent?.includes('Cancel'))!
      ;(cancel as HTMLElement).click()
      await flushPromises()

      expect(api.patchThread).not.toHaveBeenCalled()
      expect(findButton(wrapper, 'Saved')).toBeDefined()
    })

    it('stops saving once confirmed, and shows the restored expiry', async () => {
      const wrapper = await mountView(saved())
      vi.mocked(api.patchThread).mockResolvedValue(ok(makeThread({ retentionDuration: 'P27M', createdAt: new Date().toISOString() })))

      await findButton(wrapper, 'Saved')!.trigger('click')
      await flushPromises()
      const confirm = [...document.body.querySelectorAll('[role="alertdialog"] button')].find((b) => b.textContent?.includes('Stop saving'))!
      ;(confirm as HTMLElement).click()
      await flushPromises()

      expect(api.patchThread).toHaveBeenCalledWith('acc_1', 'thread_1', { saved: false })
      expect(findButton(wrapper, 'Saved')).toBeUndefined()
      expect(wrapper.text()).toContain('Available until')
    })
  })
})
