// Shared steps for the suite. Each one uses what a user sees (labels, roles, text), not CSS classes.
import { expect, type Page } from '@playwright/test'

export type RoundTab = 'DSA / coding' | 'Low-level design' | 'High-level design'

/** Opens the home page, picks a round, starts it with the defaults, and waits for the chat. */
export async function startInterview(page: Page, round: RoundTab): Promise<string> {
  await page.goto('/')
  await page.getByRole('tab', { name: round }).click()
  await page.getByRole('button', { name: 'Start interview' }).click()
  await page.waitForURL(/\/interviews\/[A-Za-z0-9-]+$/)
  await expect(page.getByRole('textbox', { name: 'Your message' })).toBeVisible()
  return new URL(page.url()).pathname.split('/').pop() ?? ''
}

/**
 * Sends a typed message and waits until the candidate's text is in the chat and a new scripted
 * reply has arrived after it. The count is read only once the chat has settled, so a reconnect that
 * is still re-filling the transcript cannot make the "before" number too low.
 */
export async function sendChat(page: Page, text: string): Promise<void> {
  const log = page.getByRole('log', { name: 'Conversation' })
  const replies = log.getByText(/Reply #\d+/)
  await expect(page.getByRole('textbox', { name: 'Your message' })).toBeEnabled()
  const before = await replies.count()
  await page.getByRole('textbox', { name: 'Your message' }).fill(text)
  await page.getByRole('button', { name: 'Send' }).click()
  await expect(log.getByText(text)).toBeVisible()
  await expect.poll(() => replies.count()).toBeGreaterThan(before)
}

/** Puts `code` in the Monaco editor without its auto-closing and auto-complete. */
export async function typeCode(page: Page, code: string): Promise<void> {
  const editor = page.locator('.monaco-editor .view-lines').first()
  await editor.click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.insertText(code)
}
