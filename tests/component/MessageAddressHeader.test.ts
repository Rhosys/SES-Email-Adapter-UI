import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { ok } from 'neverthrow'
import MessageAddressHeader from '@/components/MessageAddressHeader.vue'
import { useAccountStore } from '@/stores/account'
import { workflowLabel } from '@/lib/workflow-label'
import type { Account } from '@/types/server'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { listAliasSenders: vi.fn(), listAliases: vi.fn() } }
})
import { api } from '@/lib/api'

const account: Account = {
  accountId: 'acc_1',
  name: 'Test',
  filtering: { defaultUnknownSenderPolicy: 'quarantine_hidden' },
  createdAt: '2025-01-01T00:00:00Z',
  updatedAt: '2025-01-01T00:00:00Z',
}

describe('MessageAddressHeader', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const store = useAccountStore()
    store.account = account
    store.accounts = [account]
    vi.mocked(api.listAliasSenders).mockResolvedValue(ok([]))
    vi.mocked(api.listAliases).mockResolvedValue(
      ok([{ alias: 'me@example.com', unknownSenderPolicy: 'allow_all', createdAt: '', updatedAt: '' }]) as never,
    )
  })

  it('keeps a space after every label', () => {
    const w = mount(MessageAddressHeader, {
      props: { senderAddress: 'jonny@x.com', senderName: 'Jonny', aliasAddress: 'me@example.com' },
    })
    // Labels and values are separate flex items with a gap, never whitespace-dependent.
    for (const id of ['from-line', 'alias-line']) {
      const line = w.get(`[data-testid="${id}"]`)
      expect(line.classes()).toContain('flex')
      expect(line.classes().some((c) => c.startsWith('gap'))).toBe(true)
    }
    expect(w.get('[data-testid="from-line"]').text()).toMatch(/^From:\s*Jonny\s*<jonny@x.com>$/)
  })

  it('opens policy popup from the alias, showing the read-only account policy', async () => {
    const w = mount(MessageAddressHeader, {
      props: { senderAddress: 'jonny@x.com', aliasAddress: 'me@example.com' },
      attachTo: document.body,
    })
    await w.get('[data-testid="alias-button"]').trigger('click')
    await flushPromises()
    expect(w.find('#sender-policy').exists()).toBe(true)
    expect(w.find('#alias-policy').exists()).toBe(true)
    const accountPolicy = w.get('[data-testid="account-policy"]')
    expect(accountPolicy.text()).toContain('Quarantine (hidden)')
    expect(accountPolicy.find('select').exists()).toBe(false)
    w.unmount()
  })
})

describe('workflowLabel', () => {
  it('uppercases acronyms and title-cases the rest', () => {
    expect(workflowLabel('crm')).toBe('CRM')
    expect(workflowLabel('travel')).toBe('Travel')
  })
})
