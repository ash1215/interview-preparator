import { expect, test, type WebSocketRoute } from '@playwright/test'
import { sendChat, startInterview } from './helpers'

test.describe('session', () => {
  test('a reload catches the conversation back up', async ({ page }) => {
    await startInterview(page, 'DSA / coding')
    await sendChat(page, 'Before the reload.')
    const log = page.getByRole('log', { name: 'Conversation' })
    await expect(log.getByText('Before the reload.')).toBeVisible()
    const replies = await log.getByText(/Reply #\d+/).count()

    await page.reload()
    await expect(page.getByRole('textbox', { name: 'Your message' })).toBeVisible()
    await expect(
      page.getByRole('log', { name: 'Conversation' }).getByText('Before the reload.'),
    ).toBeVisible()
    await expect(
      page.getByRole('log', { name: 'Conversation' }).getByText(/Reply #\d+/),
    ).toHaveCount(replies)
  })

  test('a dropped connection comes back and the next message is answered', async ({ page }) => {
    // Chromium's offline mode leaves an open socket alone, so the drop is made at the socket: the
    // page's connection is closed from the test side, and the app has to reconnect on its own.
    let live: WebSocketRoute | undefined
    await page.routeWebSocket(/\/ws(\?|$)/, (route) => {
      live = route
      route.connectToServer()
    })

    await startInterview(page, 'DSA / coding')
    await sendChat(page, 'Before the drop.')

    if (!live) throw new Error('the interview socket was not routed')
    await live.close({ code: 1011, reason: 'e2e drop' })
    await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toBeVisible()
    await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toHaveCount(0)
    // The transcript comes back with the session, so the earlier message is there again.
    await expect(
      page.getByRole('log', { name: 'Conversation' }).getByText('Before the drop.'),
    ).toBeVisible()

    await sendChat(page, 'After the drop.')
    await expect(
      page.getByRole('log', { name: 'Conversation' }).getByText('After the drop.'),
    ).toBeVisible()
  })

  test('ending an interview produces a report with the scorecard', async ({ page }) => {
    await startInterview(page, 'DSA / coding')
    await sendChat(page, 'I think I am done.')

    page.once('dialog', (dialog) => void dialog.accept())
    await page.getByRole('button', { name: 'End interview' }).click()

    await page.waitForURL(/\/interviews\/[A-Za-z0-9-]+\/report$/)
    await expect(page.getByText('Solid approach and clear communication.')).toBeVisible()
    await expect(page.getByText('Check the empty input')).toBeVisible()
    // The replay lists the turns, so the candidate can step through what happened.
    await expect(page.getByRole('region', { name: 'Replay' })).toBeVisible()
    await expect(page.getByTestId('replay-turn').first()).toBeVisible()
  })
})
