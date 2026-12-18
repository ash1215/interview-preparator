import { expect, test } from '@playwright/test'
import { sendChat, startInterview } from './helpers'

test.describe('HLD round, whiteboard', () => {
  test('sends the board picture only once something is drawn', async ({ page }) => {
    await startInterview(page, 'High-level design')
    await expect(page.getByRole('region', { name: 'Whiteboard' })).toBeVisible()

    // Nothing drawn yet: no picture goes to the interviewer.
    await sendChat(page, 'Before I draw, here is my scope.')
    await expect(page.getByText('Picture: no.').last()).toBeVisible()

    // Draw a box on the board (Excalidraw: R selects the rectangle tool, then drag).
    const canvas = page.locator('.excalidraw canvas').first()
    await expect(canvas).toBeVisible()
    const box = await canvas.boundingBox()
    if (!box) throw new Error('whiteboard canvas has no size')
    const x = box.x + box.width / 3
    const y = box.y + box.height / 3
    // A click first gives the board keyboard focus, so the tool shortcut reaches Excalidraw.
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    await page.keyboard.press('r')
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 220, y + 120, { steps: 8 })
    await page.mouse.up()

    await sendChat(page, 'Here is the box for the API service.')
    await expect(page.getByText('Picture: yes.').last()).toBeVisible()
  })
})
