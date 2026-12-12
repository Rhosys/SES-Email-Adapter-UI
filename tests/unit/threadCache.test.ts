import { describe, it, expect, beforeEach } from 'vitest'
import { QueryClient } from '@tanstack/vue-query'
import { queryKeys } from '@/lib/queryKeys'
import { getCachedThread, isVisibleThread, restoreThreads, updateThreadCache, type ThreadMap } from '@/lib/threadCache'
import type { Thread } from '@/types/server'

const ACC = 'acc_1'

function thread(id: string, overrides: Partial<Thread> = {}): Thread {
  return {
    threadId: id,
    workflow: 'conversation',
    labels: [],
    status: 'active',
    summary: `thread ${id}`,
    sender: { address: `${id}@example.com` },
    lastSignalAt: '2025-01-01T12:00:00Z',
    createdAt: '2025-01-01T10:00:00Z',
    updatedAt: '2025-01-01T12:00:00Z',
    ...overrides,
  }
}

let qc: QueryClient
beforeEach(() => {
  qc = new QueryClient()
})

describe('updateThreadCache', () => {
  it('adds threads not yet cached', () => {
    updateThreadCache(qc, ACC, [thread('t1'), thread('t2')])
    expect(Object.keys(qc.getQueryData<ThreadMap>(queryKeys.threads(ACC))!)).toEqual(['t1', 't2'])
  })

  it('only changes the fields in the patch, keeping detail-only fields from an earlier write', () => {
    updateThreadCache(qc, ACC, [thread('t1', { recipientAddress: 'me@example.com', subject: 'Detail subject' })])
    // A later list row without the detail-only field
    const { recipientAddress: _omit, ...listRow } = thread('t1', { summary: 'newer summary' })
    updateThreadCache(qc, ACC, [listRow])
    expect(getCachedThread(qc, ACC, 't1')).toMatchObject({ recipientAddress: 'me@example.com', summary: 'newer summary' })
  })

  it('ignores a copy older than the cached one', () => {
    updateThreadCache(qc, ACC, [thread('t1', { status: 'archived', updatedAt: '2025-01-02T00:00:00Z' })])
    updateThreadCache(qc, ACC, [thread('t1', { status: 'active', updatedAt: '2025-01-01T12:00:00Z' })])
    expect(getCachedThread(qc, ACC, 't1')?.status).toBe('archived')
  })

  it('accepts a status-only patch, which moves the thread out of an active-filtered read', () => {
    updateThreadCache(qc, ACC, [thread('t1'), thread('t2')])
    updateThreadCache(qc, ACC, [{ threadId: 't1', status: 'archived', followupAt: '2025-02-01T09:00:00Z' }])
    const active = Object.values(qc.getQueryData<ThreadMap>(queryKeys.threads(ACC))!).filter((t) => t.status === 'active')
    expect(active.map((t) => t.threadId)).toEqual(['t2'])
    expect(getCachedThread(qc, ACC, 't1')).toMatchObject({ summary: 'thread t1', status: 'archived', followupAt: '2025-02-01T09:00:00Z' })
  })
})

describe('restoreThreads', () => {
  it('rolls back only the given threads, keeping later writes to others', () => {
    updateThreadCache(qc, ACC, [thread('t1'), thread('t2')])
    const previous = updateThreadCache(qc, ACC, [{ threadId: 't1', status: 'archived' }, { threadId: 'new', status: 'archived' }])
    updateThreadCache(qc, ACC, [{ threadId: 't2', labels: ['work'] }])

    restoreThreads(qc, ACC, previous, ['t1', 'new'])

    expect(getCachedThread(qc, ACC, 't1')?.status).toBe('active')
    expect(getCachedThread(qc, ACC, 'new')).toBeUndefined()
    expect(getCachedThread(qc, ACC, 't2')?.labels).toEqual(['work'])
  })
})

describe('isVisibleThread', () => {
  it('hides threads with no or placeholder lastSignalAt', () => {
    expect(isVisibleThread(thread('a'))).toBe(true)
    expect(isVisibleThread(thread('b', { lastSignalAt: null }))).toBe(false)
    expect(isVisibleThread(thread('c', { lastSignalAt: '1970-01-01T00:00:00Z' }))).toBe(false)
  })
})
