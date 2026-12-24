import { describe, it, expect } from 'vitest'
import { isWorkflowEntryVisible } from '@/lib/workflow-visibility'
import type { Workflow, WorkflowData } from '@/types/server'

describe('isWorkflowEntryVisible', () => {
  describe('events', () => {
    it('hides an entry whose eventType is "cancellation"', () => {
      const entry = { eventType: 'cancellation', eventName: 'AWS Community Day' } as WorkflowData
      expect(isWorkflowEntryVisible('events', entry)).toBe(false)
    })

    it('shows an entry for any other eventType', () => {
      const entry = { eventType: 'update', eventName: 'AWS Community Day' } as WorkflowData
      expect(isWorkflowEntryVisible('events', entry)).toBe(true)
    })
  })
  describe('notice', () => {
    it.each([
      ['requiresAction', { requiresAction: true }],
      ['effectiveDate', { effectiveDate: '2026-12-24' }],
      ['referenceNumber', { referenceNumber: 'R-1' }],
      ['failedAddress', { failedAddress: 'x@example.com' }],
      ['bounceReason', { bounceReason: '550 5.1.1' }],
      ['documentUrl', { documentUrl: 'https://example.com' }],
    ])('shows an entry carrying %s', (_field, extra) => {
      expect(isWorkflowEntryVisible('notice', { noticeType: 'other', provider: 'Meetup', ...extra })).toBe(true)
    })

    it('hides an entry with only a provider and type', () => {
      expect(isWorkflowEntryVisible('notice', { noticeType: 'other', provider: 'Meetup', requiresAction: false })).toBe(false)
    })
  })

  it.each(['onboarding', 'unspecified', 'healthcheck', 'brand_new' as Workflow] as const)('hides %s — no panel exists', (workflow) => {
    expect(isWorkflowEntryVisible(workflow, {} as WorkflowData, true)).toBe(false)
  })
})
