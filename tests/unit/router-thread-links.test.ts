import { describe, it, expect } from 'vitest'
import type { RouteLocationNormalizedLoaded } from 'vue-router'
import { router } from '@/router'

/** Where a link lands once its route's redirect, if any, is followed. */
function landing(path: string) {
  const resolved = router.resolve(path)
  const redirect = resolved.matched.at(-1)?.redirect
  if (typeof redirect !== 'function') return resolved
  const to = resolved as unknown as RouteLocationNormalizedLoaded
  return router.resolve(redirect(to, to))
}

// Digest emails already sent link /thread/{id}; they must keep opening the thread.
describe('router — links to a thread', () => {
  it('opens a thread at /threads/:id', () => {
    expect(landing('/threads/thr_1')).toMatchObject({ name: 'thread-detail', params: { id: 'thr_1' } })
  })

  it('opens the same thread from the singular /thread/:id that sent digest emails link to', () => {
    expect(landing('/thread/thr_1')).toMatchObject({ name: 'thread-detail', params: { id: 'thr_1' } })
  })

  it('keeps the query, such as the signal to scroll to, through the redirect', () => {
    expect(landing('/thread/thr_1?signal=sig_1')).toMatchObject({ name: 'thread-detail', query: { signal: 'sig_1' } })
  })
})
