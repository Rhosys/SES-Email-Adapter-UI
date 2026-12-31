/**
 * Server-side mock handler — used by the Vite dev server middleware.
 * No service worker, no MSW, no browser registration.
 * Just matches URL patterns and returns mock JSON.
 */
import type { Thread } from '@/types/server'
import { mockAccounts } from './data/accounts'
import { mockThreads } from './data/threads'
import { mockSignals } from './data/signals'
import { mockRules } from './data/rules'
import { mockLabels } from './data/labels'
import { mockAliases } from './data/aliases'
import { mockExchanges } from './data/exchanges'
import { mockDomains } from './data/domains'
import { mockTemplates } from './data/templates'
import { mockTeamMembers } from './data/team'
import { mockQuarantinedSignalsVisible, mockQuarantinedSignalsHidden } from './data/quarantine'
import { mockDraftSignals } from './data/drafts'
import { mockViews } from './data/views'
import { mockForwardingTargets } from './data/forwarding'
import { mockAuditEvents } from './data/audit'
import { mockBilling } from './data/billing'
import { mockResources } from './data/resources'

import { mockSenders } from './data/senders'

interface MockResponse {
  status: number
  body: unknown
}

function match(pattern: string, url: string): Record<string, string> | null {
  const patternParts = pattern.split('/')
  const urlParts = url.split('?')[0].split('/')
  if (patternParts.length !== urlParts.length) return null
  const params: Record<string, string> = {}
  for (let i = 0; i < patternParts.length; i++) {
    if (patternParts[i].startsWith(':')) {
      params[patternParts[i].slice(1)] = urlParts[i]
    } else if (patternParts[i] !== urlParts[i]) {
      return null
    }
  }
  return params
}

export async function handleMockRequest(method: string, url: string, body?: unknown): Promise<MockResponse | null> {
  if (method === 'OPTIONS') return { status: 204, body: '' }

  // GET /accounts
  if (method === 'GET' && match('/accounts', url)) {
    return { status: 200, body: { accounts: mockAccounts } }
  }

  // POST /accounts
  if (method === 'POST' && match('/accounts', url)) {
    return { status: 201, body: mockAccounts[0] }
  }

  // GET /accounts/:accountId
  let params = match('/accounts/:accountId', url)
  if (method === 'GET' && params) {
    const account = mockAccounts.find((a) => a.accountId === params!.accountId)
    return account ? { status: 200, body: account } : { status: 404, body: { title: 'Not found' } }
  }

  // PATCH /accounts/:accountId
  if (method === 'PATCH' && match('/accounts/:accountId', url)) {
    return { status: 200, body: mockAccounts[0] }
  }

  // GET /accounts/:accountId/threads
  if (method === 'GET' && match('/accounts/:accountId/threads', url)) {
    const qs = url.split('?')[1] ?? ''
    const statusParam = new URLSearchParams(qs).get('status')
    const filtered = statusParam ? mockThreads.filter(a => a.status === statusParam) : mockThreads
    return { status: 200, body: { threads: filtered, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/threads/:threadId
  params = match('/accounts/:accountId/threads/:threadId', url)
  if (method === 'GET' && params) {
    const thread = mockThreads.find((a) => a.threadId === params!.threadId) ?? mockThreads[0]
    return { status: 200, body: thread }
  }

  // PATCH /accounts/:accountId/threads/:threadId
  params = match('/accounts/:accountId/threads/:threadId', url)
  if (method === 'PATCH' && params) {
    const thread = mockThreads.find((a) => a.threadId === params!.threadId)
    if (!thread) return { status: 404, body: { title: 'Not found' } }
    const patchBody = (body ?? {}) as { status?: Thread['status']; labels?: string[]; followupAt?: string; saved?: boolean }
    if (patchBody.status !== undefined) thread.status = patchBody.status
    if (patchBody.labels !== undefined) thread.labels = patchBody.labels
    if (patchBody.followupAt !== undefined) thread.followupAt = patchBody.followupAt
    if (patchBody.status === 'deleted') thread.deletedAt = new Date().toISOString()
    // Mirrors the API: a saved thread has no retentionDuration; unsaving restores one.
    if (patchBody.saved === true) {
      thread.saved = true
      delete thread.retentionDuration
    } else if (patchBody.saved === false) {
      delete thread.saved
      thread.retentionDuration = 'P6M'
    }
    thread.updatedAt = new Date().toISOString()
    return { status: 200, body: thread }
  }

  // GET /accounts/:accountId/threads/:threadId/signals
  if (method === 'GET' && match('/accounts/:accountId/threads/:threadId/signals', url)) {
    const threadParams = match('/accounts/:accountId/threads/:threadId/signals', url)!
    const threadSignals = mockSignals[threadParams.threadId] ?? []
    return { status: 200, body: { signals: threadSignals, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/signals (quarantine)
  if (method === 'GET' && match('/accounts/:accountId/signals', url)) {
    const urlObj = new URL(url, 'http://localhost')
    const status = urlObj.searchParams.get('status')
    if (status === 'quarantine_hidden') {
      return { status: 200, body: { signals: mockQuarantinedSignalsHidden, pagination: { cursor: null } } }
    }
    if (status === 'draft') {
      return { status: 200, body: { signals: mockDraftSignals, pagination: { cursor: null } } }
    }
    return { status: 200, body: { signals: mockQuarantinedSignalsVisible, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/rules
  if (method === 'GET' && match('/accounts/:accountId/rules', url)) {
    return { status: 200, body: { rules: mockRules, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/labels
  if (method === 'GET' && match('/accounts/:accountId/labels', url)) {
    return { status: 200, body: { labels: mockLabels, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/aliases/:address/senders
  if (method === 'GET' && match('/accounts/:accountId/aliases/:address/senders', url)) {
    const senderParams = match('/accounts/:accountId/aliases/:address/senders', url)!
    const address = decodeURIComponent(senderParams.address)
    const senders = mockSenders[address] ?? []
    return { status: 200, body: { senders } }
  }

  // PUT /accounts/:accountId/aliases/:address/senders/:domain
  if (method === 'PUT' && match('/accounts/:accountId/aliases/:address/senders/:domain', url)) {
    const putParams = match('/accounts/:accountId/aliases/:address/senders/:domain', url)!
    const address = decodeURIComponent(putParams.address)
    const senderDomain = decodeURIComponent(putParams.domain)
    const senders = mockSenders[address] ?? []
    const existing = senders.find((s) => s.sender === senderDomain)
    return { status: 200, body: existing ?? { alias: address, sender: senderDomain, policy: 'allow', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } }
  }

  // GET /accounts/:accountId/aliases
  if (method === 'GET' && match('/accounts/:accountId/aliases', url)) {
    return { status: 200, body: { aliases: mockAliases, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/external-exchanges
  if (method === 'GET' && match('/accounts/:accountId/external-exchanges', url)) {
    return { status: 200, body: { exchanges: mockExchanges, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/domains
  if (method === 'GET' && match('/accounts/:accountId/domains', url)) {
    return { status: 200, body: { domains: mockDomains, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/templates
  if (method === 'GET' && match('/accounts/:accountId/templates', url)) {
    return { status: 200, body: { templates: mockTemplates, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/users
  if (method === 'GET' && match('/accounts/:accountId/users', url)) {
    return { status: 200, body: { users: mockTeamMembers, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/views
  if (method === 'GET' && match('/accounts/:accountId/views', url)) {
    return { status: 200, body: { views: mockViews, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/forwarding-addresses
  if (method === 'GET' && match('/accounts/:accountId/forwarding-addresses', url)) {
    return { status: 200, body: { forwardingTargets: mockForwardingTargets, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/audit
  if (method === 'GET' && match('/accounts/:accountId/audit', url)) {
    return { status: 200, body: { events: mockAuditEvents, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/billing
  if (method === 'GET' && match('/accounts/:accountId/billing', url)) {
    return { status: 200, body: mockBilling }
  }

  // GET /accounts/:accountId/stats
  if (method === 'GET' && match('/accounts/:accountId/stats', url)) {
    return { status: 200, body: {
      totals: { allowed: 142, quarantined: 18, blocked: 37, aliases: 5 },
      daily: [
        { date: '2026-06-22', allowed: 8, quarantined: 1, blocked: 2 },
        { date: '2026-06-23', allowed: 12, quarantined: 3, blocked: 4 },
        { date: '2026-06-24', allowed: 6, quarantined: 0, blocked: 1 },
      ],
      monthly: [
        { date: '2026-04', allowed: 38, quarantined: 5, blocked: 10 },
        { date: '2026-05', allowed: 52, quarantined: 7, blocked: 14 },
        { date: '2026-06', allowed: 52, quarantined: 6, blocked: 13 },
      ],
    }}
  }

  // GET /accounts/:accountId/threads/:threadId/resources
  params = match('/accounts/:accountId/threads/:threadId/resources', url)
  if (method === 'GET' && params) {
    const threadResources = mockResources.filter((r) => r.threadId === params!.threadId)
    return { status: 200, body: { resources: threadResources, pagination: { cursor: null } } }
  }

  // GET /accounts/:accountId/resources/:resourceId
  params = match('/accounts/:accountId/resources/:resourceId', url)
  if (method === 'GET' && params) {
    const resource = mockResources.find((r) => r.resourceId === params!.resourceId)
    return resource ? { status: 200, body: resource } : { status: 404, body: { title: 'Not found' } }
  }

  // PATCH /accounts/:accountId/resources/:resourceId
  params = match('/accounts/:accountId/resources/:resourceId', url)
  if (method === 'PATCH' && params) {
    const resource = mockResources.find((r) => r.resourceId === params!.resourceId)
    if (!resource) return { status: 404, body: { title: 'Not found' } }
    const patchBody = (body ?? {}) as { status?: 'active' | 'complete' }
    if (patchBody.status) {
      resource.status = patchBody.status
      resource.resolvedAt = patchBody.status === 'complete' ? new Date().toISOString() : undefined
      resource.updatedAt = new Date().toISOString()
    }
    return { status: 200, body: resource }
  }

  // GET /accounts/:accountId/resources
  if (method === 'GET' && match('/accounts/:accountId/resources', url)) {
    const urlObj = new URL(url, 'http://localhost')
    const workflow = urlObj.searchParams.get('workflow')
    const status = urlObj.searchParams.get('status')
    const filtered = mockResources.filter((r) =>
      r.status !== 'suggested' && (!workflow || r.workflow === workflow) && (!status || r.status === status),
    )
    return { status: 200, body: { resources: filtered, pagination: { cursor: null } } }
  }

  // POST /accounts/:accountId/signals/:signalId/quarantineResponse
  if (method === 'POST' && url.includes('/quarantineResponse')) {
    const allSignals = Object.values(mockSignals).flat()
    return { status: 200, body: allSignals[0] ?? { signalId: 'sig_1', status: 'block_reject' } }
  }

  // POST /accounts/:accountId/threads/:threadId/signals — create draft
  if (method === 'POST' && match('/accounts/:accountId/threads/:threadId/signals', url)) {
    const draftParams = match('/accounts/:accountId/threads/:threadId/signals', url)!
    // Echo what the client sent (from/to/subject), the way the backend does — the
    // composer seeds the reply's From from the alias the thread arrived on.
    const draftBody = (body ?? {}) as { from?: { address: string }; to?: unknown[]; subject?: string; body?: string }
    return { status: 201, body: {
      signalId: 'sig_draft_' + Date.now(),
      threadId: draftParams.threadId,
      source: 'user',
      status: 'draft',
      type: 'email',
      createdAt: new Date().toISOString(),
      data: {
        from: draftBody.from ?? { address: 'you@demo.catchmail.app' },
        to: draftBody.to ?? [],
        cc: [],
        bcc: [],
        subject: draftBody.subject ?? '',
        body: draftBody.body ?? '',
        attachments: [],
        sendInitiatedAt: '',
      },
    }}
  }

  // GET /healthcheck — admin health check validation
  if (method === 'GET' && match('/healthcheck', url)) {
    return {
      status: 200,
      body: {
        status: 'fail',
        checkedDate: '2026-07-08',
        checkedAt: new Date().toISOString(),
        checks: [
          { id: 'thread-created', label: 'Healthcheck thread created', status: 'pass' },
          { id: 'workflow-classified', label: 'Classified as healthcheck workflow', status: 'pass' },
          { id: 'embedding-indexed', label: 'Embedding indexed for search', status: 'fail', detail: 'No embedding found in the search index for this thread.' },
        ],
      },
    }
  }

  // POST catch-all for mutation endpoints
  if (method === 'POST') {
    if (url.includes('/rules')) return { status: 201, body: mockRules[0] }
    if (url.includes('/labels')) return { status: 201, body: mockLabels[0] }
    if (url.includes('/aliases')) return { status: 201, body: mockAliases[0] }
    if (url.includes('/domains')) return { status: 201, body: mockDomains[0] }
    if (url.includes('/templates')) return { status: 201, body: mockTemplates[0] }
    if (url.includes('/users')) return { status: 201, body: mockTeamMembers[0] }
    if (url.includes('/forwarding-addresses')) return { status: 201, body: mockForwardingTargets[0] }
    if (url.includes('/signals')) return { status: 200, body: Object.values(mockSignals).flat()[0] }
    if (url.includes('/billing')) return { status: 200, body: { url: 'https://example.com' } }
  }

  // PATCH catch-all
  if (method === 'PATCH') {
    if (url.includes('/rules/')) {
      const ruleId = url.split('/rules/')[1]?.split('?')[0]
      const rule = mockRules.find(r => r.ruleId === ruleId) ?? mockRules[0]
      return { status: 200, body: rule }
    }
    if (url.includes('/labels/')) return { status: 200, body: mockLabels[0] }
    if (url.includes('/aliases/')) {
      const address = decodeURIComponent(url.split('/aliases/')[1]?.split('?')[0]?.split('/')[0] ?? '')
      const found = mockAliases.find(a => a.alias === address) ?? mockAliases[0]
      return { status: 200, body: found }
    }
    if (url.includes('/domains/')) return { status: 200, body: mockDomains[0] }
    if (url.includes('/signals/')) return { status: 200, body: Object.values(mockSignals).flat()[0] }
    if (url.includes('/users/')) return { status: 200, body: mockTeamMembers[0] }
    return { status: 200, body: mockAccounts[0] }
  }

  // PUT catch-all
  if (method === 'PUT') {
    if (url.includes('/templates/')) return { status: 200, body: mockTemplates[0] }
    return { status: 200, body: {} }
  }

  // DELETE catch-all
  if (method === 'DELETE') {
    return { status: 204, body: '' }
  }

  return null
}
