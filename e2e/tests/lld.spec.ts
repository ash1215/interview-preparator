import { expect, test } from '@playwright/test'
import { E2E_CODE_MARKER } from '../support/scripts'
import { sendChat, startInterview, typeCode } from './helpers'

test.describe('LLD round, multi-file', () => {
  test('adds a file, keeps edits per file, and the interviewer reads the open one', async ({
    page,
  }) => {
    await startInterview(page, 'Low-level design')
    const files = page.getByRole('navigation', { name: 'Files' })
    // The problem is picked at random, so the starter file's name is not fixed. Use the first tab.
    const original = files.getByRole('tab').first()
    await expect(original).toBeVisible()

    // Add a second file. The name must be valid for the language, so use a Java class name.
    await page.getByRole('button', { name: 'New file' }).click()
    await page.getByRole('textbox', { name: 'New file name' }).fill('Spot.java')
    await page.keyboard.press('Enter')
    const added = files.getByRole('tab', { name: 'Spot.java' })
    await expect(added).toBeVisible()
    await expect(added).toHaveAttribute('aria-selected', 'true')

    await typeCode(page, `class Spot { /* ${E2E_CODE_MARKER} */ }\n`)

    // Switch away and back: the edit is kept in its own file.
    await original.click()
    await expect(original).toHaveAttribute('aria-selected', 'true')
    await added.click()
    await expect(page.getByRole('region', { name: 'Code', exact: true })).toContainText(
      E2E_CODE_MARKER,
    )

    await sendChat(page, 'I put the marker in Spot.java.')
    await expect(page.getByText('Code marker seen.')).toBeVisible()
  })
})
