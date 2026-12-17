import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import EmailSignalCard from '@/components/EmailSignalCard.vue'
import { useAccountStore } from '@/stores/account'
import type { Signal } from '@/types/server'

function mockEmailSignal(bodyHeight?: number): Signal {
  return {
    signalId: 'sig_1',
    threadId: 'thread_1',
    type: 'email',
    source: 'system',
    status: 'active',
    createdAt: '2025-01-01T12:00:00Z',
    data: {
      receivedAt: '2025-01-01T12:00:00Z',
      summary: 'Test',
      from: { address: 'sender@example.com', name: 'Sender' },
      to: [{ address: 'inbox@example.com' }],
      cc: [],
      subject: 'Test subject',
      body: '<p>Hello</p>',
      ...(bodyHeight !== undefined ? { bodyHeight } : {}),
      attachments: [],
      headers: {},
      recipientAddress: 'inbox@example.com',
      workflow: 'conversation',
      spamScore: 0,
    },
  } as Signal
}

function mountCard(bodyHeight?: number) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/threads/:id', name: 'thread-detail', component: { template: '<div />' } }],
  })
  return mount(EmailSignalCard, {
    props: { signal: mockEmailSignal(bodyHeight), defaultExpanded: true },
    global: { plugins: [createPinia(), router] },
  })
}

describe('EmailSignalCard — body height', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useAccountStore().account = {
      accountId: 'acc_1',
      name: 'Test',
      filtering: { defaultUnknownSenderPolicy: 'quarantine_visible' },
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
    }
  })

  it('sizes the iframe to the estimate and keeps the viewport-based minimum', () => {
    const style = mountCard(4200).find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('height: 4200px')
    expect(style).toContain('min-height: min(650px, 60dvh)')
    expect(style).not.toContain('max-height')
  })

  it('lets the page scroll instead of the wrapper when an estimate is present', () => {
    const cls = mountCard(4200).find('[data-testid="email-body-container"]').classes()
    expect(cls).not.toContain('overflow-y-auto')
    expect(cls.some((c) => c.startsWith('max-h-'))).toBe(false)
  })

  it('falls back to the viewport-capped frame without an estimate', () => {
    const wrapper = mountCard()
    const style = wrapper.find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('max-height: calc(100dvh - 160px)')
    expect(style).not.toMatch(/(^|;\s*)height:/)
    expect(wrapper.find('[data-testid="email-body-container"]').classes()).toContain('overflow-y-auto')
  })

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY])('ignores an invalid estimate (%s)', (bad) => {
    const style = mountCard(bad).find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('max-height: calc(100dvh - 160px)')
  })

  it('caps an absurd estimate', () => {
    const style = mountCard(10_000_000).find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('height: 30000px')
  })
})

describe('EmailSignalCard — action bar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders above the email body', () => {
    const wrapper = mountCard(1000)
    const html = wrapper.html()
    expect(html.indexOf('data-testid="email-action-bar"')).toBeGreaterThan(-1)
    expect(html.indexOf('data-testid="email-action-bar"')).toBeLessThan(html.indexOf('data-testid="email-body-container"'))
  })

  it('collapses and expands the body when the bar is clicked', async () => {
    const wrapper = mountCard(1000)
    expect(wrapper.find('iframe').exists()).toBe(true)
    await wrapper.find('[data-testid="email-action-bar"]').trigger('click')
    expect(wrapper.find('iframe').exists()).toBe(false)
    await wrapper.find('[data-testid="email-action-bar"]').trigger('click')
    expect(wrapper.find('iframe').exists()).toBe(true)
  })

  it('Reply emits reply without toggling the body', async () => {
    const wrapper = mountCard(1000)
    await wrapper.find('[data-testid="email-action-bar"] button').trigger('click')
    expect(wrapper.emitted('reply')).toHaveLength(1)
    expect(wrapper.find('iframe').exists()).toBe(true)
  })

  it('stays visible when the body is collapsed', async () => {
    const wrapper = mountCard(1000)
    await wrapper.find('[data-testid="email-action-bar"]').trigger('click')
    expect(wrapper.find('[data-testid="email-action-bar"] button').exists()).toBe(true)
  })
})
