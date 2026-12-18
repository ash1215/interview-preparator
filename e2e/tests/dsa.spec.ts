import { expect, test } from '@playwright/test'
import { E2E_CODE_MARKER } from '../support/scripts'
import { sendChat, startInterview, typeCode } from './helpers'

test.describe('DSA round', () => {
  test('starts, runs code, and the interviewer sees the code the candidate wrote', async ({
    page,
  }) => {
    await startInterview(page, 'DSA / coding')
    await expect(
      page.getByRole('heading', { level: 1, name: 'DSA / coding interview' }),
    ).toBeVisible()

    // The opening turn from the scripted interviewer arrives first. (The turn number counts every
    // interview in this run, so only the shape is checked.)
    await expect(
      page.getByRole('log', { name: 'Conversation' }).getByText(/Reply #\d+\./),
    ).toBeVisible()

    await typeCode(page, `print("${E2E_CODE_MARKER}")\n`)
    await page.getByRole('button', { name: 'Run', exact: true }).click()
    await expect(page.getByRole('region', { name: 'Console' }).getByText('42')).toBeVisible()

    await sendChat(page, 'Here is my first attempt.')
    await expect(page.getByText('Code marker seen.')).toBeVisible()
  })
})
