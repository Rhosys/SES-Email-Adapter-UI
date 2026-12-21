import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import EmailSignalCard from '@/components/EmailSignalCard.vue'
import type { Signal } from '@/types/server'

function inboundSignal(headers: Record<string, string[]>): Signal {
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
      attachments: [],
      headers,
      recipientAddress: 'inbox@example.com',
      workflow: 'conversation',
      spamScore: 0,
    },
  } as Signal
}

async function mountCard(signal: Signal) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/threads/:id', name: 'thread-detail', component: { template: '<div />' } }] })
  await router.push('/threads/thread_1')
  await router.isReady()
  return mount(EmailSignalCard, { props: { signal }, global: { plugins: [createPinia(), router] } })
}

describe('EmailSignalCard — envelope sender from the Return-Path header', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('shows the topmost Return-Path when it differs from the From address', async () => {
    const wrapper = await mountCard(inboundSignal({ 'return-path': ['<bounces@em.sender.org>', '<forged@victim.example>'] }))
    expect(wrapper.text()).toContain('Secured by: bounces@em.sender.org')
    expect(wrapper.text()).not.toContain('forged@victim.example')
  })

  it('shows nothing when the Return-Path is the From address', async () => {
    const wrapper = await mountCard(inboundSignal({ 'return-path': ['<sender@example.com>'] }))
    expect(wrapper.text()).not.toContain('Secured by')
  })

  it('shows nothing when there is no Return-Path', async () => {
    const wrapper = await mountCard(inboundSignal({}))
    expect(wrapper.text()).not.toContain('Secured by')
  })
})
