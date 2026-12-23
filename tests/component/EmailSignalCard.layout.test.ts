import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import EmailSignalCard from '@/components/EmailSignalCard.vue'
import { useAccountStore } from '@/stores/account'
import type { Signal } from '@/types/server'

function mockEmailSignal(bodyHeights?: Array<{ width: number; height: number }>): Signal {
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
      ...(bodyHeights !== undefined ? { bodyHeights } : {}),
      attachments: [],
      headers: {},
      recipientAddress: 'inbox@example.com',
      workflow: 'conversation',
      spamScore: 0,
    },
  } as Signal
}

function mountCard(bodyHeights?: Array<{ width: number; height: number }>) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/threads/:id', name: 'thread-detail', component: { template: '<div />' } }],
  })
  return mount(EmailSignalCard, {
    props: { signal: mockEmailSignal(bodyHeights), defaultExpanded: true },
    global: { plugins: [createPinia(), router] },
  })
}

const est = (height: number) => [{ width: 360, height }]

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
    const style = mountCard(est(4200)).find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('height: 4200px')
    expect(style).toContain('min-height: min(650px, 60dvh)')
    expect(style).not.toContain('max-height')
  })

  it('lets the page scroll instead of the wrapper when an estimate is present', () => {
    const cls = mountCard(est(4200)).find('[data-testid="email-body-container"]').classes()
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
    const style = mountCard(est(bad)).find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('max-height: calc(100dvh - 160px)')
  })

  it('caps an absurd estimate', () => {
    const style = mountCard(est(10_000_000)).find('iframe[title="Email content"]').attributes('style') ?? ''
    expect(style).toContain('height: 30000px')
  })
})

describe('EmailSignalCard — width-dependent estimates', () => {
  const widths = [
    { width: 360, height: 3000 },
    { width: 640, height: 2000 },
    { width: 768, height: 1500 },
    { width: 1024, height: 1200 },
  ]

  beforeEach(() => {
    setActivePinia(createPinia())
  })

  // The card measures its frame after mounting, so the stub has to outlive the first update.
  async function mountAtWidth(frame: number, heights = widths) {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => frame })
    try {
      const wrapper = mountCard(heights)
      await flushPromises()
      return wrapper
    } finally {
      if (original) Object.defineProperty(HTMLElement.prototype, 'clientWidth', original)
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth
    }
  }

  const frameHeight = (w: ReturnType<typeof mountCard>) => w.find('iframe[title="Email content"]').attributes('style') ?? ''

  it.each([
    [320, '3000px'], // narrower than every estimate: use the narrowest (tallest)
    [360, '3000px'],
    [700, '2000px'], // between 640 and 768: the largest width that still fits
    [768, '1500px'],
    [1168, '1200px'], // wider than every estimate: use the widest
  ])('frame %ipx uses the %s estimate', async (frame, expected) => {
    expect(frameHeight(await mountAtWidth(frame))).toContain(`height: ${expected}`)
  })

  it('sorts unordered estimates before picking', async () => {
    expect(frameHeight(await mountAtWidth(700, [...widths].reverse()))).toContain('height: 2000px')
  })

  it('uses the narrowest estimate before the frame has been measured', async () => {
    expect(frameHeight(await mountAtWidth(0))).toContain('height: 3000px')
  })

  it('skips invalid entries and falls back when none are usable', async () => {
    const style = frameHeight(await mountAtWidth(700, [{ width: 640, height: 0 }, { width: Number.NaN, height: 500 }]))
    expect(style).toContain('max-height: calc(100dvh - 160px)')
  })
})

describe('EmailSignalCard — action bar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('renders above the email body', () => {
    const wrapper = mountCard(est(1000))
    const html = wrapper.html()
    expect(html.indexOf('data-testid="email-action-bar"')).toBeGreaterThan(-1)
    expect(html.indexOf('data-testid="email-action-bar"')).toBeLessThan(html.indexOf('data-testid="email-body-container"'))
  })

  it('collapses and expands the body when the bar is clicked', async () => {
    const wrapper = mountCard(est(1000))
    expect(wrapper.find('iframe').exists()).toBe(true)
    await wrapper.find('[data-testid="email-action-bar"]').trigger('click')
    expect(wrapper.find('iframe').exists()).toBe(false)
    await wrapper.find('[data-testid="email-action-bar"]').trigger('click')
    expect(wrapper.find('iframe').exists()).toBe(true)
  })

  it('Reply emits reply without toggling the body', async () => {
    const wrapper = mountCard(est(1000))
    await wrapper.find('[data-testid="email-action-bar"] button').trigger('click')
    expect(wrapper.emitted('reply')).toHaveLength(1)
    expect(wrapper.find('iframe').exists()).toBe(true)
  })

  it('stays visible when the body is collapsed', async () => {
    const wrapper = mountCard(est(1000))
    await wrapper.find('[data-testid="email-action-bar"]').trigger('click')
    expect(wrapper.find('[data-testid="email-action-bar"] button').exists()).toBe(true)
  })
})
