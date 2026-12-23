import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import WorkflowPanel from '@/components/WorkflowPanel.vue'
import type { Signal, Workflow, AuthData, ConversationData, NoticeData, TestData } from '@/types/server'

function makeSignal(workflow: Workflow, workflowData?: unknown): Signal {
  return {
    signalId: 'sig_1',
    threadId: 'thread_1',
    type: 'email',
    source: 'system',
    status: 'active',
    createdAt: new Date().toISOString(),
    data: {
      receivedAt: new Date().toISOString(),
      summary: 'Test',
      from: { address: 'sender@example.com', name: 'Sender' },
      to: [{ address: 'inbox@example.com' }],
      cc: [],
      subject: 'Test',
      attachments: [],
      headers: {},
      recipientAddress: 'inbox@example.com',
      workflow,
      spamScore: 0,
      workflowData,
    },
  } as Signal
}

describe('WorkflowPanel', () => {
  it('renders nothing when workflowData is absent', () => {
    const wrapper = mount(WorkflowPanel, {
      props: { signal: makeSignal('conversation', undefined) },
    })
    expect(wrapper.html()).toBe('<!--v-if-->')
  })

  it('renders AuthPanel for auth workflow with service name', () => {
    const data: AuthData = {
      authType: 'verification',
      code: '482931',
      service: 'GitHub',
      expiresInMinutes: '10',
    }
    const wrapper = mount(WorkflowPanel, {
      props: { signal: makeSignal('auth', data) },
    })
    expect(wrapper.text()).toContain('GitHub')
    expect(wrapper.text()).toContain('482 931')
  })

  it('renders AuthPanel for auth workflow with only an actionUrl and no code or actions', () => {
    const data: AuthData = {
      authType: 'verification',
      service: 'Notion',
      actionUrl: 'https://www.notion.so/loginmagiclink?token=abc123',
      expiresInMinutes: '5',
    }
    const wrapper = mount(WorkflowPanel, {
      props: { signal: makeSignal('auth', data) },
    })
    expect(wrapper.text()).toContain('Notion')
    const link = wrapper.find('a')
    expect(link.exists()).toBe(true)
    expect(link.attributes('href')).toBe(data.actionUrl)
  })

  it('renders no banner for a conversation workflow (reply needed is a header badge)', () => {
    const data: ConversationData = {
      sentiment: 'neutral',
      requiresReply: true,
    }
    const wrapper = mount(WorkflowPanel, {
      props: { signal: makeSignal('conversation', data) },
    })
    expect(wrapper.text()).not.toContain('Reply needed')
  })

  it('renders nothing for a conversation workflow with no reply needed', () => {
    const data: ConversationData = {
      sentiment: 'neutral',
      requiresReply: false,
    }
    const wrapper = mount(WorkflowPanel, {
      props: { signal: makeSignal('conversation', data) },
    })
    expect(wrapper.html()).toBe('<!--v-if-->')
  })

  it('renders TestPanel for test workflow', () => {
    const data: TestData = { triggeredBy: 'user' }
    const wrapper = mount(WorkflowPanel, {
      props: { signal: makeSignal('test', data) },
    })
    expect(wrapper.text()).toContain('TEST')
    expect(wrapper.text()).toContain('Sent by you')
  })

  describe('notice', () => {
    const notice = (extra: Partial<NoticeData>): NoticeData => ({ noticeType: 'enforcement_action', provider: 'Meetup', ...extra })
    const mountGroup = (entries: NoticeData[]) =>
      mount(WorkflowPanel, { props: { workflowGroup: { workflow: 'notice', entries } } })
    const count = (text: string, needle: string) => text.split(needle).length - 1

    it('renders one card listing every distinct open deadline, each with its link', () => {
      const wrapper = mountGroup([
        notice({ requiresAction: true, actionDeadline: '2999-12-24', actionUrl: 'https://meetup.com/a' }),
        notice({ requiresAction: true, actionDeadline: '2999-12-23', actionUrl: 'https://meetup.com/b' }),
        notice({ requiresAction: true, actionDeadline: '2999-12-24', actionUrl: 'https://meetup.com/c' }),
      ])
      expect(count(wrapper.text(), 'Meetup')).toBe(1)
      expect(wrapper.text()).toContain('Account enforcement')
      expect(count(wrapper.text(), 'Action required')).toBe(2)
      expect(wrapper.findAll('a').map((a) => a.attributes('href'))).toEqual(['https://meetup.com/a', 'https://meetup.com/b'])
    })

    it('prefers a notice still needing action over a newer passive one and drops elapsed deadlines', () => {
      const wrapper = mountGroup([
        notice({ noticeType: 'terms_update', effectiveDate: '2999-01-01' }),
        notice({ requiresAction: true, actionDeadline: '2999-12-24' }),
        notice({ requiresAction: true, actionDeadline: '2020-01-01' }),
      ])
      expect(wrapper.text()).toContain('Account enforcement')
      expect(wrapper.text()).not.toContain('Terms of service update')
      expect(count(wrapper.text(), 'Action required')).toBe(1)
    })

    it('renders nothing when the notices only repeat the sender', () => {
      expect(mountGroup([notice({}), notice({ noticeType: 'other' })]).html()).toBe('<!--v-if-->')
    })
  })
})
