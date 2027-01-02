import { test, expect, type Page, type Route } from '@playwright/test'
import { stubAccounts, gotoAuthed } from './helpers/auth'

/**
 * Snoozing a thread archives it and returns to the inbox. The inbox must no longer show it
 * without a reload.
 */

function thread(id: string, status = 'active', extra: object = {}) {
  return {
    threadId: id,
    workflow: 'conversation',
    labels: [],
    status,
    summary: `thread ${id}`,
    sender: { address: `${id}@example.com` },
    lastSignalAt: '2025-01-01T12:00:00Z',
    createdAt: '2025-01-01T10:00:00Z',
    updatedAt: '2025-01-01T12:00:00Z',
    ...extra,
  }
}

/**
 * `listingLags`: the listing keeps returning the pre-snooze copy of the thread, as an
 * eventually consistent index can right after a write.
 */
async function stubApi(page: Page, { listingLags }: { listingLags: boolean }) {
  const threads = { snz_1: thread('snz_1'), keep_1: thread('keep_1') } as Record<string, ReturnType<typeof thread>>
  const listed = listingLags ? { ...threads } : threads
  await page.route('**/accounts/*/threads?*', (route: Route) => {
    const status = new URL(route.request().url()).searchParams.get('status')
    const matching = Object.values(listed).filter((t) => !status || t.status === status)
    return route.fulfill({ json: { threads: matching, pagination: { cursor: null } } })
  })
  await page.route('**/accounts/*/threads/snz_1', (route: Route) => {
    if (route.request().method() === 'PATCH') {
      const body = route.request().postDataJSON() as { status: string; followupAt: string }
      threads.snz_1 = thread('snz_1', body.status, { followupAt: body.followupAt, updatedAt: new Date().toISOString() })
    }
    return route.fulfill({ json: threads.snz_1 })
  })
  await page.route('**/accounts/*/threads/*/signals*', (route: Route) =>
    route.fulfill({ json: { signals: [], pagination: { cursor: null } } }),
  )
}

// Stubbed routes do not see requests a service worker makes in WebKit, and the app's worker
// takes control after the first load, before the thread is opened.
test.use({ serviceWorkers: 'block' })

for (const listingLags of [false, true]) {
  test(`a snoozed thread is gone from the inbox when returning to it${listingLags ? ' (listing lags behind)' : ''}`, async ({ page }) => {
    await stubAccounts(page)
    await stubApi(page, { listingLags })
    await gotoAuthed(page, '/')
    await page.getByText('thread snz_1').filter({ visible: true }).first().click()
    await expect(page).toHaveURL(/\/threads\/snz_1/)

    await page.getByRole('button', { name: 'Snooze' }).filter({ visible: true }).first().click()
    await page.getByRole('button', { name: /Tomorrow morning/ }).filter({ visible: true }).first().click()

    await expect(page).toHaveURL(/\/$|\/\?/)
    await expect(page.getByText('thread keep_1').filter({ visible: true }).first()).toBeVisible()
    await expect(page.getByText('thread snz_1').filter({ visible: true })).toHaveCount(0)
  })
}

test('archiving returns to the inbox at once, while the request is still in flight', async ({ page }) => {
  await stubAccounts(page)
  await stubApi(page, { listingLags: false })
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  await page.route('**/accounts/*/threads/snz_1', async (route: Route) => {
    if (route.request().method() === 'PATCH') await held
    return route.fallback()
  })
  await gotoAuthed(page, '/')
  await page.getByText('thread snz_1').filter({ visible: true }).first().click()
  await expect(page).toHaveURL(/\/threads\/snz_1/)

  const listed = page.waitForResponse(/\/threads\?.*status=active/)
  await page.getByRole('button', { name: 'Archive', exact: true }).filter({ visible: true }).first().click()

  await expect(page).toHaveURL(/\/$|\/\?/)
  await expect(page.getByText('Thread archived').first()).toBeVisible()
  await listed
  await expect(page.getByText('thread keep_1').filter({ visible: true }).first()).toBeVisible()
  await expect(page.locator('[data-thread-id="snz_1"]')).toHaveCount(0)
  release()
})
